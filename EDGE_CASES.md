# DriveX — Edge Cases

Every known edge case in the current application — what happens today vs what should happen in production.

---

## 1. Upload Edge Cases

### 1.1 Zero-byte file
- **What happens:** `numChunks = Math.ceil(0 / 5MB) || 1` — creates 1 chunk of 0 bytes, S3 rejects it (minimum part size is 5MB except the last part)
- **Should happen:** Reject at client before initiating upload — `if (file.size === 0) return error`

### 1.2 File size exactly at 5MB boundary
- **What happens:** `Math.ceil(5242880 / 5242880) = 1` — treated as 1 chunk, works correctly
- **Status:** Handled ✅

### 1.3 Two users upload the same file simultaneously
- **What happens:** Both pass the dedup check (hash not in DB yet), both create separate S3 multipart uploads, both complete — S3 stores the file **twice** under different keys, metadata has two records with the same hash
- **Should happen:** Distributed lock on content hash during upload initiation

### 1.4 Same user uploads same file twice simultaneously
- **What happens:** Same as above — duplicate S3 objects
- **Should happen:** Lock or idempotency key per (userId, contentHash)

### 1.5 Browser closed mid-upload
- **What happens:** S3 multipart upload is created but never completed. AWS charges for incomplete multipart uploads stored in S3. Metadata record stays in `staging` forever
- **Should happen:** S3 lifecycle rule to auto-abort incomplete multipart uploads after 24h. A cleanup job to delete `staging` records older than 1 hour

### 1.6 Presigned URL expires during upload
- **What happens:** Presigned URLs expire in 1 hour. A very large file (5GB at slow speed) could hit this limit — the PUT to S3 returns `403 Forbidden`, upload silently fails at that chunk
- **Should happen:** Generate URLs with longer expiry for large files, or regenerate URLs on retry

### 1.7 File name with special characters
- **What happens:** Storage key becomes `user_8/uuid_résumé (final) 🎉.pdf` — S3 accepts this but URLs become malformed without proper encoding
- **Should happen:** `encodeURIComponent` on filename in storage key, already partially done in `ResponseContentDisposition`

### 1.8 Extremely long file name (> 255 chars)
- **What happens:** PostgreSQL `name VARCHAR(255)` silently truncates or throws an error depending on strict mode
- **Should happen:** Validate max length at API level before DB insert

### 1.9 Upload to a folder deleted mid-upload
- **What happens:** Init upload registers `folderId`. If folder is deleted between init and complete, the commit still succeeds — file ends up in a ghost folder that no longer exists
- **Should happen:** Validate folder existence at commit time, or use DB foreign key constraint

### 1.10 Duplicate file name in the same folder
- **What happens:** Allowed — two files named `report.pdf` can exist in the same folder
- **Should happen:** Either auto-rename (`report (1).pdf`) or warn the user

### 1.11 Client reports wrong file size
- **What happens:** `sizeBytes` comes from the client — a malicious client could send `sizeBytes: 999999999999` for a 1KB file, inflating storage metrics in Redis
- **Should happen:** Derive actual size from S3 object metadata after upload completes, not from client-reported value

### 1.12 Upload 50 files simultaneously
- **What happens:** 50 concurrent `CreateMultipartUploadCommand` calls hit S3, 50 concurrent DB inserts, memory spikes in file-service
- **Should happen:** Throttle concurrent uploads on the client (max 3-5 at a time), queue the rest

---

## 2. Authentication Edge Cases

### 2.1 Refresh token used after user is deleted
- **What happens:** Refresh token is still valid (signed JWT), user gets a new access token and continues using the app even though their account is deleted
- **Should happen:** Token revocation list in Redis, or check user existence on refresh

### 2.2 Two simultaneous refresh token requests
- **What happens:** Both requests send the same refresh token, both succeed, two new access tokens are issued — no reuse detection
- **Should happen:** Rotate refresh tokens on use (issue new refresh token each time), invalidate old one

### 2.3 JWT with tampered payload
- **What happens:** `jwt.verify()` throws `JsonWebTokenError` — caught and returns 401 ✅
- **Status:** Handled ✅

### 2.4 Login with SQL injection in email
- **What happens:** `pool.query('SELECT * FROM users WHERE email = $1', [email])` — parameterized query, injection is impossible ✅
- **Status:** Handled ✅

### 2.5 Brute force login attempts
- **What happens:** Rate limiter allows 100 requests per 15 minutes per IP. An attacker with multiple IPs can still try thousands of passwords
- **Should happen:** Account lockout after N failed attempts, CAPTCHA after 5 failures

### 2.6 Access token used after logout
- **What happens:** JWTs are stateless — logout only removes the token from localStorage. If someone copied the token before logout, it remains valid until expiry (1 hour)
- **Should happen:** Token blocklist in Redis on logout

---

## 3. File & Folder Management Edge Cases

### 3.1 Delete a folder containing 10,000 files
- **What happens:** PostgreSQL `ON DELETE CASCADE` handles the folder hierarchy, but S3 objects are NOT deleted — they become orphaned in S3 (storage is wasted, you're still billed)
- **Should happen:** On folder delete, publish a `folder.deleted` event → worker-service deletes S3 objects in batches

### 3.2 Delete a deduplicated file
- **What happens:** File A and File B share the same `storage_key` (deduplication). User deletes File A — metadata record is deleted but the S3 object remains. User deletes File B — S3 object is again not deleted
- **Should happen:** Reference counting on `storage_key`. Only delete S3 object when count reaches 0

### 3.3 Download a staging (incomplete) file
- **What happens:** A `staging` file has a `storage_key` but no actual S3 object yet. `GetObjectCommand` would return `NoSuchKey` from S3
- **Should happen:** Metadata service should filter out `staging` files from all read endpoints

### 3.4 Deeply nested folders (100 levels)
- **What happens:** No depth limit — 100-level nesting is allowed. Breadcrumb UI would overflow
- **Should happen:** Enforce max folder depth (e.g., 20 levels)

### 3.5 Move file to its own parent folder
- **What happens:** Not implemented yet — no move endpoint
- **Status:** Feature missing

---

## 4. Deduplication Edge Cases

### 4.1 Hash collision (SHA-256)
- **What happens:** Astronomically unlikely (1 in 2^256) but theoretically two different files produce the same hash — the second file gets the first file's content
- **Should happen:** Accept this theoretical risk (SHA-256 is collision-resistant enough for practical purposes)

### 4.2 File modified after hash is computed but before upload
- **What happens:** Client computes hash of file v1, user modifies the file while upload is pending, upload sends file v2 bytes — hash in DB doesn't match actual content
- **Should happen:** Recompute hash from the actual uploaded bytes using S3's ETag (MD5) for verification

### 4.3 Dedup check race condition
- **What happens:** User A and User B compute the same hash, both get 404 from dedup check simultaneously, both upload the full file, S3 has the object twice
- **Should happen:** Distributed lock (Redis `SET NX`) on content hash

---

## 5. Infrastructure Edge Cases

### 5.1 Redis goes down during upload
- **What happens:** Worker-service can't update storage counters. `HINCRBY` throws, message is NACK'd to DLQ. Upload itself succeeds (Redis not in critical path for uploads)
- **Status:** Non-critical path — upload still works ✅, but storage metrics are stale

### 5.2 RabbitMQ goes down during upload
- **What happens:** `rabbitmq.publishEvent()` is wrapped in try/catch — failure is logged but upload still returns success. No thumbnail generation, no storage counter update
- **Status:** Partially handled ✅ — upload works, async processing is lost

### 5.3 metadata-service goes down during upload complete
- **What happens:** S3 multipart is completed (bytes are in S3), but metadata commit fails — file is in S3 but invisible to the user. S3 storage is wasted
- **Should happen:** Retry logic on commit, or a reconciliation job that checks S3 vs metadata

### 5.4 S3 access key revoked mid-session
- **What happens:** Next upload attempt to S3 returns `403 InvalidAccessKeyId` — file-service logs the error, client gets 500
- **Should happen:** Better error message to the client, alerting to the ops team

### 5.5 PostgreSQL disk full
- **What happens:** DB writes fail with `ENOSPC` — inserts throw, errors propagate to API as 500
- **Should happen:** Disk usage alerts in Grafana (node-exporter tracks this), auto-scale storage

### 5.6 Prometheus scrape causes load spike
- **What happens:** Prometheus hits `/metrics` every 5 seconds on all services — this is 10 HTTP requests/5s = 2 req/s of monitoring overhead. Under high load this adds up
- **Should happen:** Increase scrape interval to 15-30s for production

---

## 6. Concurrency Edge Cases

### 6.1 File deleted while being downloaded
- **What happens:** Download generates a presigned GET URL (valid 1h). Even if the file is deleted from metadata, the presigned URL still works until it expires — S3 object may or may not be deleted
- **Status:** Download still works for 1 hour after deletion ✅ (acceptable behavior)

### 6.2 Multiple tabs open simultaneously
- **What happens:** Two browser tabs share the same `accessToken` in localStorage. Both can make API calls fine. If one tab refreshes the token, the other tab's token is now stale but will trigger another refresh automatically
- **Status:** Handled by the refresh interceptor ✅

### 6.3 Concurrent folder creation with same name
- **What happens:** Two requests to create folder "Photos" simultaneously — both succeed, user ends up with two "Photos" folders
- **Should happen:** Unique constraint on `(name, parent_id, user_id)` in PostgreSQL

---

## 7. Client-Side Edge Cases

### 7.1 User selects 1000 files at once
- **What happens:** `Promise.allSettled` fires 1000 concurrent uploads — browser becomes unresponsive, S3 rate limits kick in, most fail
- **Should happen:** Queue uploads with a concurrency limit of 3-5

### 7.2 Upload on slow/unstable connection
- **What happens:** Chunk PUT to S3 hangs indefinitely — no timeout on `axios.put`
- **Should happen:** Set `timeout` on S3 PUT requests, retry failed chunks up to 3 times

### 7.3 File hash computation on 10GB file
- **What happens:** `SHA-256` via Web Crypto API reads the entire file into memory as `ArrayBuffer` — `await file.arrayBuffer()` on a 10GB file crashes the browser tab (out of memory)
- **Should happen:** Stream-based hashing in chunks using `ReadableStream`

### 7.4 Cancel mid-upload leaves S3 multipart open
- **What happens:** `AbortController` cancels the current chunk PUT. The S3 multipart upload is created but never completed or aborted — AWS charges for incomplete multipart data indefinitely
- **Should happen:** On cancel, call `AbortMultipartUploadCommand` to clean up S3

### 7.5 Search bar (currently non-functional)
- **What happens:** Typing in the search bar does nothing — no API call is made
- **Status:** Feature missing

---

## 8. Security Edge Cases

### 8.1 IDOR (Insecure Direct Object Reference)
- **What happens:** User A requests `GET /files/download/123` where file 123 belongs to User B. The metadata-service receives `X-User-Id: A` but may return file 123's metadata without checking ownership
- **Should happen:** Every file/folder query must filter by `user_id = X-User-Id`

### 8.2 Malicious file upload (e.g., malware)
- **What happens:** DriveX accepts any file type — an `.exe` or `.sh` is uploaded and stored in S3
- **Should happen:** Virus scanning (AWS GuardDuty, ClamAV) on upload, or at minimum block dangerous extensions

### 8.3 Presigned URL shared externally
- **What happens:** Presigned GET URLs are valid for 1 hour. User can share this URL with anyone — no authentication required to download
- **Should happen:** For private files, presigned URLs should be single-use or IP-restricted (S3 doesn't support this natively — would need a proxy)
