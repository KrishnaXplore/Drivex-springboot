# DriveX — Hidden Edge Cases (Discovered via Code Audit)

These are bugs, race conditions, and security issues found by deep code inspection that are **not** in EDGE_CASES.md.

---

## 1. Security

### 1.1 Cross-user IDOR via deduplication (Critical)
- **File:** `services/file-service/services/file.service.js` → `services/metadata-service/models/file.model.js`
- **What happens:** `findByHash` queries `WHERE content_hash = $1 AND status = 'committed'` — no `user_id` filter. When User B uploads the same file as User A, the dedup check finds User A's file and assigns User A's `storage_key` to User B's record. Both users now point to the same S3 object. If User A deletes their file, User B's download breaks. If User A's file is corrupt, User B gets corrupt data.
- **Should happen:** Either dedup only within the same user (`AND user_id = $2`), or implement reference counting so shared storage keys are only deleted when count reaches 0.

### 1.2 Upload to any folder regardless of ownership (Critical)
- **File:** `services/file-service/services/file.service.js:initUpload`
- **What happens:** `folderId` from the client is passed directly to metadata-service without verifying it belongs to the authenticated user. User A can upload files into User B's folder by supplying User B's folder ID in the request body.
- **Should happen:** Before creating the staging file, validate: `SELECT 1 FROM folders WHERE id = $folderId AND user_id = $userId`. Return 403 if not found.

### 1.3 CORS wildcard — all origins allowed (High)
- **File:** `services/api-gateway/server.js`
- **What happens:** `app.use(cors())` with no options defaults to `Access-Control-Allow-Origin: *`. A malicious website can make cross-origin requests on behalf of a logged-in user (CSRF-style attack).
- **Should happen:** `app.use(cors({ origin: process.env.ALLOWED_ORIGINS?.split(',') || ['http://localhost:3000'], credentials: true }))`

### 1.4 JWT secret has a hardcoded fallback in production (Low)
- **File:** `services/auth-service/services/auth.service.js:6-7`
- **What happens:** `const JWT_ACCESS_SECRET = process.env.JWT_ACCESS_SECRET || 'dev_access_secret'`. If the env var is accidentally missing in production, the service starts silently with a well-known public default. An attacker who knows this default can forge any JWT.
- **Should happen:** Fail fast on startup: `if (!process.env.JWT_ACCESS_SECRET) { logger.error('JWT_ACCESS_SECRET not set'); process.exit(1); }`. Same for `JWT_REFRESH_SECRET`.

### 1.5 Missing `user_id` validation in metadata auth middleware (Medium)
- **File:** `services/metadata-service/middlewares/auth.middleware.js`
- **What happens:** `req.user = { id: parseInt(userId, 10) }` — if `X-User-Id` header is a non-numeric string (e.g. `'abc'`), `parseInt` returns `NaN`. DB queries then run `WHERE user_id = NaN`, which PostgreSQL coerces to NULL — returning zero rows (safe by accident, but not intentional).
- **Should happen:** `if (!Number.isInteger(Number(userId)) || Number(userId) <= 0) return res.status(400).json({ error: 'Invalid user id' })`.

---

## 2. Infrastructure & Reliability

### 2.1 Redis down → every API request returns 500 (High)
- **File:** `services/api-gateway/middlewares/auth.middleware.js`
- **What happens:** The blocklist check `await redis.get(...)` has no `try/catch`. If Redis is momentarily unreachable, the unhandled error propagates and every authenticated request returns 500. The entire application goes down while Redis is down.
- **Should happen:** Wrap in try/catch. If Redis is unreachable, log a warning and skip the blocklist check (fail open on availability, not security). The JWT signature check is still enforced.

### 2.2 `folder.deleted` event can be silently lost on process crash (Medium)
- **File:** `services/metadata-service/services/metadata.service.js`
- **What happens:** `rabbitmq.publishEvent('folder.deleted', ...).catch(() => {})` — the publish is fire-and-forget. If the process crashes between the DB delete (which succeeds) and the RabbitMQ publish, the event is never sent. S3 objects become permanently orphaned with no way to recover.
- **Should happen:** Use a transactional outbox pattern — write the event to a DB table inside the same transaction as the folder delete. A separate background job publishes from the outbox. Or at minimum, await the publish and fail the folder delete if it cannot be queued.

### 2.3 RabbitMQ channel reuse after connection error (Medium)
- **File:** `services/file-service/config/rabbitmq.js`, `services/metadata-service/config/rabbitmq.js`
- **What happens:** `getChannel()` caches the channel in memory. If the RabbitMQ connection drops (network blip), the `connection.on('error')` handler sets `channel = null`. The next `publishEvent` call correctly calls `getChannel()` again — but if the connection closed unexpectedly without firing the error event, the stale channel reference is reused and `ch.publish()` throws with no retry logic.
- **Should happen:** Wrap `ch.publish()` in try/catch, reset channel to null on failure, and retry the connection with exponential backoff.

---

## 3. Performance & Data Integrity

### 3.1 Recursive folder CTE has no depth limit — DoS vector (High)
- **File:** `services/metadata-service/models/folder.model.js:getFileStorageKeysInFolder`
- **What happens:** The `WITH RECURSIVE folder_tree AS (...)` query has no recursion depth limit. A user can create a 10,000-level folder nesting. Deleting any ancestor triggers this query, which can run for minutes, holding a DB connection and blocking other users.
- **Should happen:** Enforce max folder depth at `createFolder` time (e.g. 20 levels). Add `WHERE depth < 50` guard to the recursive CTE as a safety net.

### 3.2 Folder listing cache ignores pagination parameters (Medium)
- **File:** `services/metadata-service/services/metadata.service.js:listFilesInFolder`
- **What happens:** Cache key is `user:{id}:folder:{id}:contents` — no `limit` or `offset` included. Page 1 (offset=0) result is cached. Any request for page 2 (offset=50) hits Redis, gets page 1's data back, and returns the wrong files silently.
- **Should happen:** Include `limit` and `offset` in the cache key: `user:${userId}:folder:${fId}:limit:${limit}:offset:${offset}:contents`. Or avoid caching paginated results entirely.

### 3.3 Offset-based pagination breaks when files are deleted mid-browse (Medium)
- **File:** `services/metadata-service/models/file.model.js:listRootFiles / listFolderFiles`
- **What happens:** User fetches page 1 (rows 1–50). Another user deletes file #25. User fetches page 2 using `OFFSET 50` — the entire result set has shifted, so file #51 (now #50) is skipped and file #76 appears on both pages.
- **Should happen:** Use cursor-based pagination: `WHERE created_at < $lastSeenCursor ORDER BY created_at DESC LIMIT $limit`. Stable across deletes.

### 3.4 Missing composite database indexes — slow queries at scale (Medium)
- **File:** `init-scripts/metadata/01-init-metadata-db.sql` (or similar)
- **What happens:** All real queries filter on multiple columns (`user_id + status`, `user_id + folder_id + status`) but only single-column indexes exist. PostgreSQL uses `idx_files_user_id` then filters by status in-memory — slow for users with thousands of files.
- **Should happen:**
  ```sql
  CREATE INDEX idx_files_user_status ON files(user_id, status);
  CREATE INDEX idx_files_user_folder_status ON files(user_id, folder_id, status);
  ```

### 3.5 No JSON request body size limit — memory exhaustion DoS (Medium)
- **File:** All services — `app.use(express.json())` with no size limit
- **What happens:** A client can POST a 500 MB JSON body (e.g. a massive `parts` array to `POST /upload/complete`). Express buffers the entire body in memory before parsing, causing memory exhaustion in the service container.
- **Should happen:** `app.use(express.json({ limit: '1mb' }))` on all services.

### 3.6 No per-endpoint rate limits on expensive search/list queries (Medium)
- **File:** `services/metadata-service/server.js`
- **What happens:** The 200 req/15 min global rate limit is shared across all endpoints. A single user can exhaust the entire budget with search queries (full GIN trgm scans), locking out all other users from every API endpoint.
- **Should happen:** Add stricter per-route rate limits on `GET /files/search` and `GET /folders/:id/files` (e.g. 30 req/min).

---

## 4. Minor / Code Quality

### 4.1 JWT_SECRET env var name mismatch between services (Low)
- **File:** `services/api-gateway/middlewares/auth.middleware.js` vs `services/auth-service/services/auth.service.js`
- **What happens:** The gateway reads `process.env.JWT_SECRET`; the auth service signs with `process.env.JWT_ACCESS_SECRET`. This works only because `docker-compose.yml` maps both to `${JWT_ACCESS_SECRET}`. Any other deployment (Kubernetes, raw Docker) must know to set two different names to the same value — a hidden foot-gun with no documentation.
- **Should happen:** Standardize both services to use `JWT_ACCESS_SECRET`.

### 4.2 Dead code in ETag parsing (Low)
- **File:** `client/src/api/file.js`
- **What happens:** `const etag = response.headers.etag || response.headers.ETag` — axios normalizes all response header names to lowercase. `response.headers.ETag` is always `undefined`. The `||` branch is dead code and misleads future developers.
- **Should happen:** `const etag = response.headers.etag;`

### 4.3 Duplicate email registration returns unclear error (Low)
- **File:** `services/auth-service/controllers/auth.controller.js`
- **What happens:** When registering with an already-taken email, the DB unique constraint fires and the error middleware returns 409. But the response body says `"Resource already exists"` — no mention of which field is duplicated. The client gets no actionable message.
- **Should happen:** Catch `err.code === '23505'` in the auth controller specifically and return `{ error: 'An account with this email already exists' }`.

---

## Summary

| # | Issue | Severity |
|---|-------|----------|
| 1.1 | Cross-user IDOR via dedup (shared storage_key) | Critical |
| 1.2 | Upload into any user's folder | Critical |
| 1.3 | CORS wildcard | High |
| 2.1 | Redis down → all requests return 500 | High |
| 3.1 | Recursive CTE with no depth limit (DoS) | High |
| 1.4 | JWT secret fallback in production | Low → High |
| 1.5 | `parseInt(NaN)` on userId in middleware | Medium |
| 2.2 | `folder.deleted` event lost on crash | Medium |
| 2.3 | Stale RabbitMQ channel after error | Medium |
| 3.2 | Folder listing cache ignores pagination | Medium |
| 3.3 | Offset pagination breaks on delete | Medium |
| 3.4 | Missing composite DB indexes | Medium |
| 3.5 | No JSON body size limit | Medium |
| 3.6 | No per-endpoint rate limits | Medium |
| 4.1 | JWT_SECRET env var name mismatch | Low |
| 4.2 | Dead ETag fallback code | Low |
| 4.3 | Unclear duplicate email error | Low |
