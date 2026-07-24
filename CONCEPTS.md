# DriveX — Concepts, Tools & Technologies

A reference document mapping every OS, System Design, Networking, and DBMS concept used in DriveX to the actual code where it appears.

---

## Table of Contents

1. [Operating System Concepts](#1-operating-system-concepts)
2. [System Design Concepts](#2-system-design-concepts)
3. [Networking Concepts](#3-networking-concepts)
4. [DBMS Concepts](#4-dbms-concepts)
5. [Security](#5-security)
6. [Observability & Monitoring](#6-observability--monitoring)
7. [Tools & Libraries](#7-tools--libraries)

---

## 1. Operating System Concepts

### 1.1 Process Signals & Graceful Shutdown
**What:** When a container is stopped, Docker sends `SIGTERM` to the process. The application catches this signal, stops accepting new requests, finishes in-flight work, closes DB connections, then exits cleanly.

**Why it matters:** Without this, a forced kill can corrupt in-flight uploads or leave DB connections dangling.

**Where in code:**
```js
// services/auth-service/server.js
const shutdown = () => {
  server.close(() => {
    db.pool.end(() => process.exit(0));
  });
};
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
```
All 5 services implement this pattern.

---

### 1.2 Environment Variables & Configuration Management
**What:** Sensitive config (secrets, DB URLs, API keys) is never hardcoded. It lives in `.env` and is injected into processes at runtime via `dotenv`.

**Why it matters:** Separates configuration from code. Same Docker image runs in dev and production with different `.env` files.

**Where in code:** Every service starts with `require('dotenv').config()`. `docker-compose.yml` reads `.env` via `${VAR}` substitution.

---

### 1.3 Concurrency & Non-blocking I/O
**What:** Node.js uses a single-threaded event loop with non-blocking I/O. All DB queries, S3 calls, and HTTP requests are async — the thread never blocks waiting.

**Why it matters:** A single Node.js process handles thousands of concurrent connections without spawning new threads per request.

**Where in code:** Every `async/await` call in every service — `await s3Client.send(...)`, `await axios.post(...)`, `await pool.query(...)`.

---

### 1.4 Inter-Process Communication (IPC)
**What:** Services communicate via two IPC mechanisms — synchronous HTTP (for request/response) and asynchronous AMQP (for fire-and-forget events).

**Where in code:**
- HTTP: `axios.post(METADATA_URL, ...)` in `file.service.js`
- AMQP: `rabbitmq.publishEvent('file.uploaded', payload)` in `file.service.js`

---

### 1.5 Resource Isolation & Limits
**What:** Each Docker container has hard CPU and memory limits, preventing one noisy service from starving others.

**Where in code:**
```yaml
# docker-compose.yml
deploy:
  resources:
    limits:
      cpus: '1.0'
      memory: 512M
```

---

### 1.6 File Chunking
**What:** Large files are split into 5MB chunks before upload. Each chunk is sent as an independent part to S3.

**Why it matters:** Enables resumable uploads, parallel chunk transfer, and avoids timeout on large files. Memory usage stays constant regardless of file size.

**Where in code:**
```js
// services/file-service/services/file.service.js
const CHUNK_SIZE = 5 * 1024 * 1024; // 5MB
const numChunks = Math.ceil(sizeBytes / CHUNK_SIZE) || 1;
```

---

## 2. System Design Concepts

### 2.1 Microservices Architecture
**What:** The application is split into 5 independent services, each owning its own data and responsibility:

| Service | Responsibility | Port |
|---------|---------------|------|
| api-gateway | Routing, JWT verification, rate limiting | 8000 |
| auth-service | Register, login, token refresh | 8080 |
| metadata-service | File/folder records in PostgreSQL | 8081 |
| file-service | S3 multipart uploads, presigned URLs | 8082 |
| worker-service | Async thumbnail generation, storage metrics | — |

**Why it matters:** Each service can be scaled, deployed, and restarted independently. A crash in worker-service doesn't affect uploads.

---

### 2.2 API Gateway Pattern
**What:** All client requests hit a single entry point (port 8000). The gateway verifies the JWT, injects internal headers, and proxies the request to the correct downstream service.

**Why it matters:** Clients talk to one URL. Internal services are never exposed to the internet. Auth is enforced in one place.

**Where in code:**
```js
// services/api-gateway/server.js
app.use('/api/files', verifyToken, createProxyMiddleware({
  target: process.env.FILE_SERVICE_URL,
  pathRewrite: { '^/api/files': '/files' },
  onProxyReq: (proxyReq, req) => {
    proxyReq.setHeader('X-Api-Key', INTERNAL_API_KEY);
    proxyReq.setHeader('X-User-Id', req.user.userId);
  }
}));
```

---

### 2.3 Zero-Trust Internal Security
**What:** Even though services run on the same Docker network, every internal service-to-service call requires a shared `INTERNAL_API_KEY` header. Services reject requests missing this key.

**Why it matters:** If any container is compromised, attackers can't call internal APIs without the key.

**Where in code:**
```js
// services/metadata-service/middlewares/auth.middleware.js
const apiKey = req.headers['x-api-key'];
if (apiKey !== process.env.INTERNAL_API_KEY) {
  return res.status(403).json({ error: 'Forbidden' });
}
```

---

### 2.4 Content-Addressed Storage & Deduplication
**What:** Before uploading, the client computes a SHA-256 hash of the file content. The server checks if this hash already exists in the DB. If yes, the file is "deduplicated" — a new metadata record is created pointing to the existing S3 object, with zero bytes transferred.

**Why it matters:** If 100 users upload the same 1GB file, it is stored only once in S3. Storage cost drops by 99%.

**Where in code:**
```js
// services/file-service/services/file.service.js
const response = await axios.get(`${METADATA_URL}/metadata/files/hash/${contentHash}`);
if (existingFile && existingFile.storage_key) {
  // Point new record to existing S3 object — no upload needed
  return { deduplicated: true, file: commitRes.data };
}
```

---

### 2.5 Multipart Upload with Presigned URLs
**What:** S3 uploads happen in 3 steps:
1. Server creates a multipart upload session in S3, gets temporary presigned PUT URLs per chunk
2. Browser uploads each chunk **directly to S3** using those URLs — bytes never touch the server
3. Server tells S3 to merge chunks into the final object

**Why it matters:** Server CPU/bandwidth is not consumed by file data. S3 handles the heavy lifting. Supports files of any size.

**Where in code:**
```js
// services/file-service/services/file.service.js
const createUploadCmd = new CreateMultipartUploadCommand({ Bucket, Key: storageKey });
const url = await getSignedUrl(publicS3Client, uploadPartCmd, { expiresIn: 3600 });
```

---

### 2.6 Event-Driven Architecture & Message Queue
**What:** After a file upload completes, the file-service publishes a `file.uploaded` event to RabbitMQ. The worker-service consumes it asynchronously — updating Redis storage counters and generating thumbnails — without blocking the upload response.

**Why it matters:** The user gets an immediate response. Heavy post-processing work runs in the background without slowing down the upload API.

**Where in code:**
```js
// services/file-service/services/file.service.js
await rabbitmq.publishEvent('file.uploaded', { fileId, ownerId, sizeBytes, mimeType, objectKey });

// services/worker-service/src/server.js
channel.consume(MAIN_QUEUE, async (msg) => {
  await redis.hincrby(`user:${ownerId}:metadata`, 'storage_used', sizeBytes);
});
```

---

### 2.7 Dead Letter Queue (DLQ)
**What:** If the worker-service fails to process a message (throws an error), RabbitMQ automatically routes the message to a Dead Letter Exchange (DLX) instead of losing it. Failed messages accumulate in a DLQ for inspection and retry.

**Why it matters:** No silent data loss on processing failures. Failed jobs can be replayed.

**Where in code:**
```js
// services/worker-service/src/server.js
await channel.assertQueue(MAIN_QUEUE, {
  durable: true,
  arguments: { 'x-dead-letter-exchange': DLX_EXCHANGE }
});
channel.nack(msg, false, false); // send to DLQ on failure
```

---

### 2.8 Staging / Commit Pattern (Two-Phase Write)
**What:** When an upload starts, the file is recorded in the DB with status `staging`. Only after S3 confirms all chunks are merged does the server mark it `committed`. Staging files are invisible to users.

**Why it matters:** Prevents half-uploaded files from appearing in the UI. If the user closes the browser mid-upload, the staging record is cleaned up later.

**Where in code:**
```sql
-- init-scripts/metadata/02-init-metadata-db.sql
CREATE TYPE file_status AS ENUM ('staging', 'committed');
```
```js
// After S3 completes:
await axios.patch(`${METADATA_URL}/metadata/files/${fileId}/commit`, {});
```

---

### 2.9 Caching with Redis
**What:** User storage usage counters are stored in Redis using atomic `HINCRBY` operations. Redis reads are microseconds vs milliseconds for PostgreSQL.

**Why it matters:** Storage usage is read on every dashboard load. Redis serves this without hitting the DB.

**Where in code:**
```js
// services/worker-service/src/server.js
await redis.hincrby(`user:${ownerId}:metadata`, 'storage_used', sizeBytes);
```

---

### 2.10 Database-per-Service Pattern
**What:** Auth data (users, passwords) lives in `auth_db`. File/folder metadata lives in `metadata_db`. Two completely separate PostgreSQL instances.

**Why it matters:** Services are truly independent. The metadata-service can be migrated to a different DB engine without touching auth. No shared schema = no coupling.

---

### 2.11 Token Refresh Pattern
**What:** On login, the client receives a short-lived access token (1h) and a long-lived refresh token (7d). When the access token expires and an API call returns 401, the client silently calls `/auth/refresh`, gets a new access token, and retries the original request — all transparent to the user.

**Where in code:**
```js
// client/src/api/axios.js
if (error.response?.status === 401 && !originalRequest._retry) {
  const res = await axios.post('/api/auth/refresh', { refreshToken });
  localStorage.setItem('accessToken', res.data.accessToken);
  return api(originalRequest); // retry with new token
}
```

---

## 3. Networking Concepts

### 3.1 Reverse Proxy
**What:** The API Gateway acts as a reverse proxy — the client only knows about `localhost:8000`. Internal service URLs (`auth-service:8080`, `metadata-service:8081`) are completely hidden.

**Where in code:** `http-proxy-middleware` in `services/api-gateway/server.js`

---

### 3.2 Docker Internal DNS
**What:** Docker Compose creates a private network. Services discover each other by container name (e.g., `http://metadata-service:8081`) without IP addresses. Docker's embedded DNS resolves these names.

**Where in code:**
```yaml
# docker-compose.yml
AUTH_SERVICE_URL=http://auth-service:8080
METADATA_SERVICE_URL=http://metadata-service:8081
```

---

### 3.3 AMQP (Advanced Message Queuing Protocol)
**What:** RabbitMQ uses AMQP — a binary protocol for reliable message delivery with acknowledgements, persistence, and routing via exchanges.

**Key concepts used:**
- **Topic Exchange** — routes messages by routing key pattern (`file.uploaded`)
- **Durable queues** — survive broker restart
- **Prefetch** — limits how many unacknowledged messages a consumer holds (`channel.prefetch(5)`)
- **Manual ACK/NACK** — consumer explicitly confirms processing success or failure

**Where in code:** `services/worker-service/src/server.js`

---

### 3.4 HMAC-Signed Presigned URLs
**What:** Presigned URLs are S3 URLs with an embedded HMAC-SHA256 signature. They grant temporary, scoped access (only PUT to one specific S3 key, expiring in 1 hour) without exposing AWS credentials to the browser.

**Why it matters:** The browser can upload directly to S3 without any proxy, and the URL can't be tampered with or reused after expiry.

**Where in code:**
```js
const url = await getSignedUrl(publicS3Client, uploadPartCmd, { expiresIn: 3600 });
```

---

### 3.5 Rate Limiting
**What:** Every service limits requests per IP — 100-200 requests per 15-minute window. Requests over the limit receive a `429 Too Many Requests` response.

**Why it matters:** Prevents brute-force attacks on `/auth/login` and abuse of the upload API.

**Where in code:** `express-rate-limit` in every service's `server.js`

---

### 3.6 HTTP Security Headers
**What:** Helmet.js sets a suite of HTTP headers that protect against common web attacks: `X-Content-Type-Options`, `X-Frame-Options`, `Strict-Transport-Security`, `Content-Security-Policy`, etc.

**Where in code:** `app.use(helmet())` in every service.

---

### 3.7 CORS (Cross-Origin Resource Sharing)
**What:** Browsers block cross-origin requests by default. In development, Vite proxies `/api` to `localhost:8000`, so CORS is never hit. In production, an NGINX reverse proxy would serve both the app and API from the same origin.

**Where in code:** `vite.config.js` proxy config, `app.use(cors())` on all services.

---

### 3.8 Health Checks & Service Dependencies
**What:** Docker waits for downstream services to be healthy before starting dependents. PostgreSQL healthcheck: `pg_isready`. RabbitMQ: `rabbitmq-diagnostics ping`. App services: `GET /health`.

**Where in code:**
```yaml
# docker-compose.yml
depends_on:
  auth-db:
    condition: service_healthy
healthcheck:
  test: ["CMD-SHELL", "pg_isready -U admin -d auth_db"]
```

---

## 4. DBMS Concepts

### 4.1 Connection Pooling
**What:** Instead of opening a new DB connection per request (expensive — TCP handshake + auth), a pool of connections is kept open and reused.

**Why it matters:** PostgreSQL supports ~100 connections by default. Without pooling, a spike of 200 requests would crash the DB.

**Where in code:**
```js
// services/auth-service/config/db.js
const { Pool } = require('pg');
const pool = new Pool({ connectionString: process.env.DB_URL });
```

---

### 4.2 ENUM Types
**What:** File status is a PostgreSQL native ENUM, not a plain string. The DB rejects any value outside `('staging', 'committed')`.

**Why it matters:** Data integrity enforced at the DB level, not just the application level.

**Where in code:**
```sql
-- init-scripts/metadata/02-init-metadata-db.sql
CREATE TYPE file_status AS ENUM ('staging', 'committed');
ALTER TABLE files ADD COLUMN status file_status DEFAULT 'staging';
```

---

### 4.3 Indexing Strategies
**What:** Strategic indexes speed up the most common queries:

| Index | Column | Purpose |
|-------|--------|---------|
| Primary Key | `id` | Auto-created, O(log n) row lookup |
| Foreign Key Index | `user_id`, `folder_id` | Fast "list files for user X" |
| Hash Index | `content_hash` | O(1) deduplication lookup |
| GIN Trigram Index | `name` | Fast `LIKE '%search%'` queries |

**Where in code:**
```sql
-- init-scripts/metadata/02-init-metadata-db.sql
CREATE INDEX idx_files_content_hash ON files(content_hash);
CREATE INDEX idx_files_name_trgm ON files USING GIN (name gin_trgm_ops);
```

---

### 4.4 Foreign Key Constraints with CASCADE
**What:** The folders table is self-referential (`parent_id` → `id`). `ON DELETE CASCADE` means deleting a folder automatically deletes all its children recursively.

**Where in code:**
```sql
parent_id INTEGER REFERENCES folders(id) ON DELETE CASCADE
```

---

### 4.5 GIN Index & pg_trgm Extension (Full-Text Search)
**What:** `pg_trgm` breaks strings into 3-character trigrams and indexes them with GIN (Generalized Inverted Index). This makes `ILIKE '%search%'` queries fast even on large tables.

**Where in code:**
```sql
CREATE EXTENSION IF NOT EXISTS pg_trgm;
CREATE INDEX idx_files_name_trgm ON files USING GIN (name gin_trgm_ops);
```

---

### 4.6 Timestamp with Time Zone
**What:** All timestamps are stored as `TIMESTAMP WITH TIME ZONE`, not plain `TIMESTAMP`. This avoids bugs when servers are in different timezones.

**Where in code:**
```sql
created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
```

---

### 4.7 Atomic Operations in Redis
**What:** `HINCRBY` increments a hash field atomically. Even if 100 concurrent uploads complete simultaneously, each byte count is added exactly once — no race condition.

**Where in code:**
```js
// services/worker-service/src/server.js
await redis.hincrby(`user:${ownerId}:metadata`, 'storage_used', sizeBytes);
```

---

### 4.8 Redis Persistence (AOF)
**What:** Redis is configured with `--appendonly yes` — every write operation is appended to a log file. On restart, Redis replays the log to restore state.

**Why it matters:** Without this, a Redis restart loses all cached data.

**Where in code:**
```yaml
# docker-compose.yml
command: redis-server --appendonly yes
```

---

## 5. Security

### 5.1 Password Hashing with bcrypt
**What:** Passwords are never stored in plaintext. bcrypt applies a salt + work factor of 10 rounds before storing the hash. Even if the DB is leaked, passwords can't be reversed.

**Where in code:**
```js
const passwordHash = await bcrypt.hash(password, 10);
const isValid = await bcrypt.compare(password, user.password_hash);
```

---

### 5.2 JWT — Access + Refresh Token Pattern
**What:**
- **Access token** (1h): sent with every API request in `Authorization: Bearer <token>`
- **Refresh token** (7d): stored in localStorage, used only to get a new access token

**Why two tokens:** Short-lived access tokens limit exposure if stolen. Long-lived refresh tokens keep users logged in without re-entering credentials.

**Where in code:** `services/auth-service/services/auth.service.js`

---

### 5.3 SHA-256 Content Hashing
**What:** The browser computes a SHA-256 hash of the file before upload using the Web Crypto API. This hash is used for deduplication and integrity verification.

**Where in code:**
```js
// client/src/utils/crypto.js
const hashBuffer = await crypto.subtle.digest('SHA-256', buffer);
```

---

### 5.4 Non-Root Container User
**What:** All Docker containers run as `USER node` instead of root. If a container is compromised, the attacker has limited OS privileges.

**Where in code:** Every `Dockerfile` ends with `USER node`.

---

## 6. Observability & Monitoring

### 6.1 RED Method Metrics (Rate, Errors, Duration)
**What:** Every service tracks:
- **Rate** — requests per second
- **Errors** — 4xx/5xx response counts
- **Duration** — histogram of request latency (P50, P95, P99)

**Where in code:** `prom-client` Histogram + Gauge in every `server.js`

---

### 6.2 Prometheus Pull Model
**What:** Prometheus scrapes `/metrics` from each service every 5 seconds. Services don't push metrics — Prometheus pulls them.

**Why it matters:** If a service dies, Prometheus detects it (scrape fails). No metrics are lost during bursts.

**Where in code:** `monitoring/prometheus.yml` — 10 scrape targets.

---

### 6.3 Structured JSON Logging
**What:** All logs are emitted as JSON objects with `level`, `message`, `timestamp`, and context fields — not plain text strings.

**Why it matters:** JSON logs can be parsed, filtered, and aggregated by log management systems (e.g., ELK stack, CloudWatch).

**Where in code:** `winston` logger in every service.

---

### 6.4 Exporters (Black-Box Monitoring)
**What:** Third-party services (PostgreSQL, Redis, RabbitMQ) don't expose Prometheus metrics natively. Exporters are sidecar processes that query these services and translate their metrics into Prometheus format.

**Exporters running:**
- `postgres-exporter` × 2 (one per DB)
- `redis-exporter`
- `node-exporter` (host OS metrics)
- `cadvisor` (container metrics)

---

## 7. Tools & Libraries

| Tool / Library | Category | Purpose |
|----------------|----------|---------|
| **Docker** | Infrastructure | Container runtime |
| **Docker Compose** | Infrastructure | Multi-container orchestration |
| **AWS S3** | Object Storage | Scalable file storage |
| **PostgreSQL 15** | Database | Relational data (users, files, folders) |
| **Redis 7** | Cache / KV Store | Storage counters, caching |
| **RabbitMQ 3** | Message Broker | Async event queue |
| **Prometheus** | Monitoring | Metrics collection & alerting |
| **Grafana** | Monitoring | Metrics visualization (54 panels) |
| **cAdvisor** | Monitoring | Container resource metrics |
| **Node Exporter** | Monitoring | Host OS metrics |
| **Express.js** | Backend | HTTP server framework |
| **http-proxy-middleware** | Backend | Reverse proxy in API Gateway |
| **prom-client** | Backend | Prometheus metrics for Node.js |
| **jsonwebtoken** | Backend | JWT sign & verify |
| **bcrypt** | Backend | Password hashing |
| **axios** | Backend / Frontend | HTTP client |
| **amqplib** | Backend | RabbitMQ AMQP client |
| **ioredis** | Backend | Redis client |
| **@aws-sdk/client-s3** | Backend | AWS S3 multipart uploads |
| **@aws-sdk/s3-request-presigner** | Backend | Presigned URL generation |
| **winston** | Backend | Structured JSON logger |
| **helmet** | Backend | HTTP security headers |
| **express-rate-limit** | Backend | Request rate limiting |
| **zod** | Backend | Input validation / schema |
| **dotenv** | Backend | Environment variable loading |
| **React 19** | Frontend | UI framework |
| **Vite** | Frontend | Build tool & dev server |
| **Tailwind CSS 4** | Frontend | Utility-first CSS |
| **Web Crypto API** | Frontend | SHA-256 file hashing in browser |
| **AbortController** | Frontend | Cancel in-flight HTTP requests |
