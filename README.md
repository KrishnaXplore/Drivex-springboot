# DriveX — Cloud Storage Microservices Platform

DriveX is a distributed, Google Drive-inspired cloud storage platform built on **Spring Boot 3.3.5 (Java 21)**, **Spring Cloud** (**Eureka Service Discovery**, **Spring Cloud Gateway**, **OpenFeign**, **Resilience4j**), **PostgreSQL** (database-per-service), **Redis**, **RabbitMQ** (with Dead-Letter Queuing), **MinIO / AWS S3**, **Prometheus + Grafana**, and a **React 19 + Vite** frontend.

---

## Table of Contents

1. [System Architecture](#system-architecture)
2. [Microservices & Infrastructure Inventory](#microservices--infrastructure-inventory)
3. [Gateway, Security & Zero-Trust Internal Auth](#gateway-security--zero-trust-internal-auth)
4. [Service-by-Service Deep Dive & API Reference](#service-by-service-deep-dive--api-reference)
5. [Core Distributed Workflows](#core-distributed-workflows)
6. [Database Schemas (Database-per-Service Isolation)](#database-schemas-database-per-service-isolation)
7. [Frontend Architecture (`client/`)](#frontend-architecture-client)
8. [Observability & Monitoring](#observability--monitoring)
9. [Running on Minikube (Kubernetes + MinIO)](#running-on-minikube-kubernetes--minio)
10. [Running with Docker Compose (AWS S3 / Cloud VM)](#running-with-docker-compose-aws-s3--cloud-vm)
11. [Testing & Verification](#testing--verification)
12. [Project Structure](#project-structure)

---

## System Architecture

```
                        ┌─────────────────────────────────────────┐
                        │     React 19 + Vite SPA (Nginx :80)     │
                        │  Auth · Drive Browser · Sharing UI      │
                        └────────────────────┬────────────────────┘
                                             │ HTTP /api/*
                                             ▼
┌─────────────────────────────────────────────────────────────────────────────────┐
│                       api-gateway (:8000 · Spring Cloud Gateway)                │
│  RateLimitGlobalFilter (200 req / 15 min / IP) -> JwtAuthGlobalFilter (HMAC)    │
│  Strips Authorization, injects X-User-Id + X-Api-Key, resolves lb:// via Eureka │
└──────────┬──────────────────────┬───────────────────────┬───────────────────────┘
           │                      │                       │
           ▼                      ▼                       ▼
  ┌─────────────────┐   ┌───────────────────┐   ┌───────────────────┐
  │  auth-service   │   │ metadata-service  │   │   file-service    │
  │     (:8080)     │   │      (:8081)      │   │      (:8082)      │
  └────────┬────────┘   └─────┬──────┬──────┘   └───┬──────┬────────┘
           │                  │      │              │      │
           ▼                  │      │   OpenFeign  │      │ S3 / MinIO SDK
    ┌─────────────┐           │      │◄─────────────┤      ▼ (Presigned PUT/GET)
    │   auth_db   │           │      │  +Resilience4j   ┌───────────────┐
    │ (PG :5432)  │           │      │              │   │  MinIO / S3   │
    └─────────────┘           ▼      │              │   └───────────────┘
                       ┌────────────┐│              │
                       │metadata_db ││              │   ┌───────────────────┐
                       │ (PG :5433) ││              │   │  sharing-service  │
                       └────────────┘│              │   │      (:8084)      │
                                     ▼              │   └────┬─────────┬────┘
                              ┌─────────────┐       │        │         │ OpenFeign
                              │ Redis :6379 │       │        │         └─► metadata-service
                              └─────────────┘       │        ▼
                                                    │ ┌──────────────┐
                                                    │ │  sharing_db  │
                                                    │ │  (PG :5434)  │
                                                    │ └──────────────┘
           ┌────────────────────────────────────────┘
           │ Publishes: file.uploaded, folder.deleted
           ▼
┌─────────────────────────────┐       ┌───────────────────────────────┐
│  RabbitMQ (:5672 / :15672)  │──────►│       worker-service          │
│  Exchange: storage.events   │       │           (:8083)             │
│  Queue: file.processing.q   │       │  Folder S3 cleanup + image    │
│  DLX/DLQ: storage.events.dlx│       │  pipeline + DLQ rejection     │
└─────────────────────────────┘       └───────────────────────────────┘

All services register & discover via eureka-server (:8761).
```

---

## Microservices & Infrastructure Inventory

### Spring Boot Microservices (`services/`)

| Module | Port | Role | Primary Dependencies |
| :--- | :---: | :--- | :--- |
| **`eureka-server`** | `8761` | Service registry (`enable-self-preservation: false`, `eviction-interval-timer-in-ms: 5000`) | Spring Cloud Netflix Eureka Server, Actuator |
| **`api-gateway`** | `8000` | Edge router, CORS, IP rate limiter, JWT verifier, Eureka load balancing (`lb://`) | Spring Cloud Gateway (WebFlux), JJWT, Eureka Client |
| **`auth-service`** | `8080` | User registration, login, BCrypt hashing, JWT access/refresh tokens | Spring Data JPA, Spring Security Crypto, PostgreSQL (`auth_db`) |
| **`metadata-service`** | `8081` | Folder tree, file metadata (`staging`/`committed`), trigram search, quota accounting | Spring Data JPA, Redis (`StringRedisTemplate`), RabbitMQ, PostgreSQL (`metadata_db`) |
| **`file-service`** | `8082` | SHA-256 deduplication check, multipart presigned URLs, S3/MinIO object I/O | MinIO/S3 SDK, OpenFeign (`feign-hc5`), Resilience4j, Micrometer, RabbitMQ |
| **`worker-service`** | `8083` | Async background consumer for `file.uploaded` & `folder.deleted` storage cleanup | Spring AMQP (`prefetch: 5`), MinIO/S3 SDK, DLQ |
| **`sharing-service`** | `8084` | Public share token creation/lookup, user-to-user ACLs, permissions, expiry, revocation | Spring Data JPA, OpenFeign, Resilience4j, PostgreSQL (`sharing_db`) |

### Backing Infrastructure

| Component | Port(s) | Purpose |
| :--- | :---: | :--- |
| **`auth-db`** (PostgreSQL 15) | `5432` | Dedicated credential store (`auth_db`) |
| **`metadata-db`** (PostgreSQL 15) | `5433` (host) / `5432` (container) | Dedicated file/folder store (`metadata_db`) with `pg_trgm` |
| **`sharing-db`** (PostgreSQL 15) | `5434` (host) / `5432` (container) | Dedicated sharing permissions store (`sharing_db`) |
| **`cache-layer`** (Redis 7 Alpine) | `6379` | Folder listing cache (`1h` TTL) and per-user `storage_used` counter cache |
| **`message-broker`** (RabbitMQ 3 Management) | `5672`, `15672`, `15692` | `storage.events` topic exchange, durable queues, DLX/DLQ, Prometheus metrics |
| **`minio` / AWS S3** | `9000`, `9001` (MinIO) | Object binary storage (MinIO locally on Minikube; AWS S3 in Compose/EC2) |
| **`prometheus` + `grafana` + exporters** | `9090`, `3001`, `9091` | Scrape `/actuator/prometheus`, cAdvisor, Node, Redis, and Postgres exporters |

---

## Gateway, Security & Zero-Trust Internal Auth

All client traffic enters through `api-gateway` on port **`8000`**, which executes two global filters before routing:

1. **`RateLimitGlobalFilter` (Order `-200`)**
   - In-memory sliding-window rate limiter keyed by client IP (`X-Forwarded-For` fallback to remote socket address).
   - Enforces **`200` requests per `15 minutes` per IP** (`429 Too Many Requests` JSON error when exceeded; skips `/health` and `/actuator/**`).

2. **`JwtAuthGlobalFilter`**
   - **Public paths:** `OPTIONS` preflight, `/health`, `/actuator/**`, and `/api/auth/**` bypass bearer validation (still injects `X-Api-Key` for `/api/auth/**`).
   - **Protected paths (`/api/metadata/**`, `/api/files/**`, `/api/sharing/**`):**
     - Requires `Authorization: Bearer <token>`.
     - Validates HMAC-SHA256 JWT signature (normalizing secret to `>= 32` bytes for JJWT compatibility) and checks the `userId` claim.
     - Strips the incoming `Authorization` header and injects **`X-User-Id`** and **`X-Api-Key`** headers downstream.

3. **Downstream `InternalAuthFilter`**
   - `metadata-service`, `file-service`, and `sharing-service` reject unauthenticated direct calls that lack a valid `X-Api-Key` / `X-User-Id`, ensuring internal service-to-service (OpenFeign) and gateway traffic share a uniform trust boundary.

4. **Gateway Route Rewrite Rules**
   - `/api/auth/**` → `lb://auth-service` (`/auth/**`)
   - `/api/metadata/**` → `lb://metadata-service` (`/metadata/**`)
   - `/api/files/**` → `lb://file-service` (`/files/**`)
   - `/api/sharing/**` → `lb://sharing-service` (`/sharing/**`)

---

## Service-by-Service Deep Dive & API Reference

### 1. `auth-service` (`:8080`)
Handles account creation and stateless token issuance against `auth_db`:
- `POST /api/auth/register` — Registers user with BCrypt-hashed password (`201 Created`).
- `POST /api/auth/login` — Verifies credentials and issues `accessToken` + `refreshToken`.
- `POST /api/auth/refresh` — Exchanges a valid refresh token for a fresh access token.
- `GET /api/auth/verify` — Verifies a Bearer token and returns user claims.
- `GET /health` — Service health probe.

### 2. `metadata-service` (`:8081`)
Manages folders, file records, quota tracking, and Redis caching against `metadata_db`:
- `GET /api/metadata/storage` — Returns `storageUsed` bytes for the current user (cached in Redis).
- `GET /api/metadata/files/search?q=&page=1&limit=50` — Trigram (`pg_trgm` GIN index) filename search.
- `GET /api/metadata/files/hash/{hash}` — Looks up an existing `committed` file by SHA-256 hash for deduplication.
- `GET /api/metadata/files/{id}` — Fetches committed file metadata scoped to `owner` (`userId`).
- `POST /api/metadata/files` — Creates a file record in `staging` status (`201 Created`).
- `PATCH /api/metadata/files/{id}/commit` — Atomically transitions `staging` → `committed` using native SQL enum casting, invalidates folder cache, and updates quota on unique storage keys.
- `DELETE /api/metadata/files/{id}` — Deletes file metadata and updates storage usage.
- `GET /api/metadata/folders/{folderId}/files` — Lists committed files in `root` or folder ID (cached `1h` in Redis).
- `POST /api/metadata/folders` — Creates a root or nested folder (`201 Created`).
- `GET /api/metadata/folders/{parentId}/subfolders` — Lists child folders under `root` or folder ID.
- `DELETE /api/metadata/folders/{id}` — Deletes folder recursively (PostgreSQL `ON DELETE CASCADE`) and publishes a **`folder.deleted`** event to RabbitMQ (`storage.events`) containing orphaned `storageKeys` for async cleanup.

### 3. `file-service` (`:8082`)
Coordinates direct-to-object-storage uploads/downloads without streaming large file payloads through the Java backend:
- `POST /api/files/upload/init`
  1. Checks `metadata-service` via OpenFeign (`getFileByHash`) for an existing committed file with the same SHA-256 `contentHash`.
  2. **Deduplication hit:** Immediately clones metadata, commits it, emits `file.uploaded`, and skips object transfer (`deduplicated: true`).
  3. **New content:** Generates storage key `user_<id>/<uuid>_<name>`, opens an S3/MinIO multipart upload, clamps chunk size between **5 MB** and **50 MB**, issues presigned part URLs, and creates a `staging` metadata record.
- `POST /api/files/upload/complete` — Completes multipart upload in S3/MinIO, calls `PATCH /metadata/files/{id}/commit` via OpenFeign (`feign-hc5` HTTP client for `PATCH`), and publishes **`file.uploaded`** to RabbitMQ.
- `POST /api/files/upload/abort` — Aborts an in-progress multipart upload in S3/MinIO.
- `POST /api/files/upload/refresh-urls` — Re-generates presigned part URLs for interrupted/long uploads.
- `POST /api/files/upload/list-parts` — Lists already uploaded multipart ETags/parts for pause & resume.
- `GET /api/files/download/{fileId}` — Verifies ownership via `metadata-service` and returns a presigned S3/MinIO `GET` URL.

**Resilience4j Fault Tolerance (`MetadataClientFallbackFactory`):**
- Uses Spring Cloud OpenFeign with `spring.cloud.openfeign.circuitbreaker.enabled: true` and `10s` `timelimiter` timeout.
- Preserves normal `404 Not Found` (`FeignException.NotFound`) responses so SHA-256 deduplication misses continue cleanly.
- If `metadata-service` is down or the circuit opens, returns `503 Service Unavailable` (`"Metadata service is temporarily unavailable; please retry shortly."`) instead of cascading failures.

### 4. `worker-service` (`:8083`)
Stateless RabbitMQ consumer (`prefetch: 5`, `default-requeue-rejected: false`):
- Declares durable topic exchange **`storage.events`** and durable queue **`file.processing.queue`** bound to routing keys **`file.uploaded`** and **`folder.deleted`**.
- Declares dead-letter exchange **`storage.events.dlx`** and durable dead-letter queue **`file.processing.dlq`** (`x-dead-letter-routing-key: file.failed`).
- On `folder.deleted`: deletes all associated object keys from S3/MinIO via `StorageCleanupService`.
- On `file.uploaded`: inspects `mimeType` and triggers the image/file processing pipeline.
- On processing exceptions: wraps and throws `AmqpRejectAndDontRequeueException` so poison messages route cleanly to `file.processing.dlq`.

### 5. `sharing-service` (`:8084`)
Dedicated microservice with its own `sharing_db` database and OpenFeign integration:
- `POST /api/sharing/shares` — Creates a share (`VIEW` or `EDIT`, optional `expiresAt` `OffsetDateTime`). Validates file ownership against `metadata-service` via OpenFeign when `resourceType == "file"`. Automatically generates a 32-char UUID `shareToken` for public links (`sharedWithUserId == null`).
- `GET /api/sharing/shares/shared-with-me` — Lists resources shared with the logged-in user.
- `GET /api/sharing/shares/by-me` — Lists shares created by the logged-in user.
- `GET /api/sharing/links/{token}` — Resolves a share token (`404` if missing, `410 Gone` if expired).
- `DELETE /api/sharing/shares/{id}` — Revokes a share owned by the current user.

---

## Core Distributed Workflows

### Resumable Multipart Upload + Instant Deduplication
1. Client hashes the file in the browser (`SHA-256`) and calls `POST /api/files/upload/init`.
2. `file-service` checks `metadata-service` (`GET /metadata/files/hash/{hash}`) via OpenFeign:
   - If found, metadata is created + committed immediately and `file.uploaded` is emitted — **zero bytes transferred**.
   - Otherwise, `file-service` starts an S3/MinIO multipart upload, stores a `staging` record in `metadata-service`, and returns presigned part URLs (`5 MB`–`50 MB` parts).
3. Client uploads parts directly to MinIO/S3 in parallel (supporting pause, resume via `list-parts`, and URL refresh via `refresh-urls`).
4. Client calls `POST /api/files/upload/complete` → `file-service` commits the multipart upload on S3/MinIO, commits the metadata row (`PATCH /metadata/files/{id}/commit`), and publishes `file.uploaded` to RabbitMQ (`storage.events`).

### Cascading Folder Deletion & Async Object Cleanup
1. Client calls `DELETE /api/metadata/folders/{id}`.
2. `metadata-service` collects descendant `storage_key` values, deletes the folder tree from `metadata_db`, clears Redis cache, and publishes `folder.deleted` with `storageKeys` to RabbitMQ.
3. `worker-service` asynchronously removes the objects from MinIO/S3 without blocking the HTTP response.

---

## Database Schemas (Database-per-Service Isolation)

Initialized via `init-scripts/`:

| Database | Init Script | Tables & Indexes |
| :--- | :--- | :--- |
| **`auth_db`** | `init-scripts/01-init.sql` | `users (id, email UNIQUE, password_hash, created_at)` |
| **`metadata_db`** | `init-scripts/metadata/02-init-metadata-db.sql` | `file_status` enum (`staging`, `committed`); `folders (id, user_id, name, parent_id FK CASCADE, created_at)`; `files (id, user_id, folder_id FK CASCADE, name, size_bytes, mime_type, content_hash, storage_key, status, created_at)`; indexes on `user_id`, `folder_id`, `parent_id`, `content_hash`, and GIN trigram index `idx_files_name_trgm` (`pg_trgm`) |
| **`sharing_db`** | `init-scripts/sharing/03-init-sharing-db.sql` | `shares (id, resource_type, resource_id, owner_id, shared_with_user_id, share_token UNIQUE, permission, expires_at, created_at)` + indexes on `owner_id`, `shared_with_user_id`, `share_token` |

Hibernate uses `ddl-auto: none` in all JPA services so schemas stay strictly controlled by the SQL init scripts.

---

## Frontend Architecture (`client/`)

Built with **React 19**, **React Router 7**, **Axios**, **Lucide Icons**, **Tailwind CSS v4**, and **Vite 8**:
- **API Clients (`client/src/api/`):**
  - `axios.js` — Automatically attaches Bearer `accessToken` and handles `401` token refresh queueing via `/api/auth/refresh`.
  - `auth.js`, `metadata.js`, `file.js`, `sharing.js` — Typed wrappers for every microservice endpoint.
- **Upload Hook (`client/src/hooks/useUploader.js`):** Supports multi-file concurrent uploads, live speed/progress tracking, pause/resume, and cancellation.
- **Pages & Components (`client/src/pages/`, `client/src/components/`):**
  - `Login.jsx` & `Signup.jsx` with reusable `PasswordField.jsx` visibility toggle.
  - `Dashboard.jsx` — Folder navigation breadcrumbs, search bar, preview modal (images/video/audio/PDF), context menus, storage usage view, and User ID badge.
  - `ShareModal.jsx` & `SharingView.jsx` — Generate public share links or user-ID shares (`VIEW`/`EDIT`, expiry presets), copy `/?shareToken=...` links, resolve tokens (`Shared with me` / `My shares`), and revoke active shares.
- **Proxying:**
  - Development (`client/vite.config.js`): proxies `/api` to `http://localhost:8000`.
  - Production (`client/nginx.conf`): serves static bundle from `/var/www/html/drivex` on port `80` and proxies `/api/` to `http://127.0.0.1:8000/api/`.

---

## Observability & Monitoring

Configured in `monitoring/prometheus.yml` (5s scrape interval) and `docker-compose.yml`:
- **Spring Boot Actuator & Micrometer:** Exposes `/actuator/health`, `/actuator/info`, and `/actuator/prometheus` across `api-gateway`, `auth-service`, `metadata-service`, `file-service`, and `sharing-service`.
- **Custom Business Metrics (`FileController`):**
  - `file_uploads_total_count`
  - `file_downloads_total`
  - `file_upload_bytes_total`
- **Infrastructure Exporters:** `cadvisor` (`:9091`), `node-exporter` (`:9100`), `redis-exporter` (`:9121`), `postgres-exporter-auth`, `postgres-exporter-metadata` (`:9187`), and RabbitMQ Prometheus plugin (`:15692`).
- **Dashboards:** Prometheus (`:9090`) and provisioned Grafana (`:3001`).

---

## Running on Minikube (Kubernetes + MinIO)

### 1. Deploy Everything in One Command
```bash
chmod +x deploy/k8s/deploy-minikube.sh
./deploy/k8s/deploy-minikube.sh
```

Verify pods and deployments in the `drivex` namespace:
```bash
kubectl get deployments -n drivex
kubectl get pods -n drivex
```

### 2. Expose Local Endpoints & Start Frontend
```bash
kubectl port-forward svc/api-gateway 8000:8000 -n drivex
kubectl port-forward svc/minio 9000:9000 -n drivex
kubectl port-forward svc/eureka-server 8761:8761 -n drivex
```

In `client/`:
```bash
npm install
npm run dev
```
- **Web App:** `http://localhost:5173`
- **Eureka Dashboard:** `http://localhost:8761`
- **Kubernetes GUI Dashboard:** `minikube dashboard` (select namespace `drivex`)

### 3. Resilience & Scaling Demo
Scale down an individual service while the rest of DriveX keeps running:
```bash
# Scale metadata-service down (file-service triggers Resilience4j 503 fallback; auth/sharing remain UP)
kubectl scale deployment metadata-service --replicas=0 -n drivex

# Restore metadata-service
kubectl scale deployment metadata-service --replicas=1 -n drivex
```

---

## Running with Docker Compose (AWS S3 / Cloud VM)

### Environment Variables (`.env`)
Create a `.env` file in the repository root (never commit secrets):

| Variable | Description |
| :--- | :--- |
| `DB_USER`, `DB_PASSWORD` | PostgreSQL credentials across `auth_db`, `metadata_db`, `sharing_db` |
| `JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET` | HMAC-SHA256 signing secrets (`auth-service` and `api-gateway`) |
| `INTERNAL_API_KEY` | Shared internal key validated by downstream `InternalAuthFilter` |
| `RABBITMQ_USER`, `RABBITMQ_PASSWORD` | RabbitMQ broker credentials |
| `AWS_REGION`, `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY`, `S3_BUCKET_NAME` | Object storage credentials (`S3_ENDPOINT` / `S3_PUBLIC_ENDPOINT` optional for MinIO) |
| `GF_SECURITY_ADMIN_USER`, `GF_SECURITY_ADMIN_PASSWORD` | Grafana admin credentials |

### Start Backend Stack & Build Frontend
```bash
docker compose up -d --build
```

Build production frontend assets:
```bash
cd client
npm install
npm run build
```

---

## Testing & Verification

### Backend Unit Tests (JUnit 5 + Mockito)
Run the multi-module Maven test suite across `services/`:
```bash
mvn -B -f services/pom.xml test
```
Included test suites:
- `api-gateway`: `JwtAuthGlobalFilterTest`
- `auth-service`: `AuthServiceTest`
- `metadata-service`: `MetadataServiceTest`
- `file-service`: `FileServiceTest`
- `worker-service`: `StorageEventListenerTest`
- `sharing-service`: `SharingServiceTest`

### Frontend Lint & Bundle Verification
```bash
npm --prefix client run lint
npm --prefix client run build
```

---

## Project Structure

```
DriveX/
├── client/                         # React 19 + Vite frontend & Nginx config
│   ├── src/
│   │   ├── api/                    # axios, auth, metadata, file, sharing clients
│   │   ├── components/             # PasswordField, ProtectedRoute, ShareModal, SharingView
│   │   ├── context/                # AuthContext
│   │   ├── hooks/                  # useUploader (multipart chunked upload state)
│   │   └── pages/                  # Login, Signup, Dashboard
│   ├── nginx.conf
│   └── vite.config.js
├── deploy/k8s/                     # Minikube manifests (00..04), Dockerfile.runtime, deploy script
├── init-scripts/                   # PostgreSQL SQL schemas (auth_db, metadata_db, sharing_db)
├── monitoring/                     # Prometheus & Grafana provisioning configs
├── services/                       # Maven multi-module Spring Boot 3.3.5 microservices
│   ├── pom.xml
│   ├── eureka-server/
│   ├── api-gateway/
│   ├── auth-service/
│   ├── metadata-service/
│   ├── file-service/
│   ├── worker-service/
│   └── sharing-service/
├── docker-compose.yml              # Full containerized stack + monitoring
└── README.md
```
