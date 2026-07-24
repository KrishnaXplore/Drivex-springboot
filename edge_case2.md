# DriveX — Additional Hidden Edge Cases (Second Code Audit)

Edge cases found by a fresh deep read of the code that are **not** already covered in
`EDGE_CASES.md` or `EDGE_CASES2.md`. Each entry names the file, what actually happens,
and what should happen. A few entries also **correct** claims in the earlier docs that
don't match the current code.

> **Status legend:** ✅ **Resolved** — fixed in code, with the fix summarised under the entry.
> ⏳ **Open** — not yet addressed (deferred as a design decision or lower priority).
>
> **Resolved in this pass:** 1.1, 2.1, 2.2, 3.1, 3.2, 4.1, 4.2, and the metadata-service
> "Redis-down → 500" path noted in 6.1. Everything else remains **Open** (see the Summary table).
> The fixes were chosen as the genuine production-level set: functional breakage (1.1, 4.1, 4.2,
> Redis-down), data loss (3.1), and correctness of the storage counter via **reference counting**
> (2.1, 2.2). The remaining items are hardening / known limitations, good to be able to *speak to*.

---

## 1. Upload Correctness (most serious)

### 1.1 Adaptive client chunk size silently corrupts / breaks any upload > 20 MB (Critical) — ✅ RESOLVED
- **Files:** `client/src/hooks/useUploader.js` (`getAdaptiveChunkSize`, upload loop) vs `services/file-service/services/file.service.js:initUpload`
- **What happens:** The server pre-generates presigned part URLs assuming a **fixed 5 MB** part size:
  `numChunks = Math.ceil(sizeBytes / 5MB)`. The client, however, starts at 5 MB and then **switches
  chunk size adaptively** (up to 50 MB) after the first batch:
  `if (batchStart === 0 && measuredSpeed > 0) chunkSize = getAdaptiveChunkSize(measuredSpeed)`.
  After the switch, the client computes `chunkStart = i * chunkSize` with the *new* size while
  `totalParts` is still the 5 MB count.
  - Example — 100 MB file on a fast link: server issues 20 URLs (5 MB each). Client uploads parts 1–4
    at 5 MB (bytes 0–20 MB), then bumps `chunkSize` to 50 MB. Part 5 now reads
    `file.slice(4 * 50MB, 5 * 50MB)` = `slice(200MB, 250MB)` → an **empty blob**. Every remaining part
    is empty. Bytes 20 MB–100 MB are **never uploaded**, and S3 rejects zero-byte non-final parts.
  - Net effect: uploads of anything larger than `CHUNK_CONCURRENCY * 5MB` (≈20 MB) either fail at
    `CompleteMultipartUpload` or produce a truncated/corrupt object.
- **Should happen:** The part size is a contract between client and server. Either (a) the server tells the
  client the exact `chunkSize` and part count and the client never deviates, or (b) the client decides the
  chunk size *up front* (before init) and sends it so the server issues the matching number of URLs.
  Adapting mid-upload is incompatible with pre-signed fixed-size parts.
- **✅ Fix (option b):** The mid-upload `getAdaptiveChunkSize` resize was removed. The client now calls
  `pickChunkSize(file.size)` **once** before init and sends `chunkSize` in the init request; `initUpload`
  echoes that value (clamped to S3's 5–50 MB bounds with identical math on both sides) to pre-sign the
  matching number of part URLs. Client part boundaries and server URLs can no longer desync.
  Files: `client/src/hooks/useUploader.js`, `services/file-service/services/file.service.js`,
  `services/file-service/controllers/file.controller.js`, `services/file-service/validators/file.validator.js`.

### 1.2 `sizeBytes` and `mimeType` validation disagree between the two services
- **Files:** `services/file-service/validators/file.validator.js` (`initUploadSchema`) vs `services/metadata-service/validators/metadata.validator.js` (`fileSchema`)
- **What happens:** file-service accepts `sizeBytes: z.number().int().nonnegative()` (0 allowed) and
  `mimeType` **optional**. metadata-service requires `sizeBytes: z.number().positive()` (0 rejected) and
  `mimeType: z.string().min(1)` (required). So a request that passes the file-service gate — e.g. a
  **zero-byte file**, or one with no `mimeType` — sails through `initUpload`, creates an S3 multipart
  upload, then **fails validation at `POST /metadata/files`** with a 400. The client sees a confusing
  downstream error and an orphaned S3 multipart session is left behind.
- **Should happen:** Keep the two schemas in sync (single shared schema), and reject zero-byte / missing
  mimeType at the edge before any S3 work is done. (Related to `EDGE_CASES.md` 1.1, but the mechanism here
  is a *validation contract mismatch between services*, not S3's part-size rule.)

---

## 2. Storage Accounting (Redis `storage_used` counter)

> **Design decision for 2.1 + 2.2:** accounting was moved out of the worker (which has no DB access and so
> could not tell a fresh object from a deduplicated one) into **metadata-service**, which owns the `files`
> table. The counter is now **per-user reference-counted**: a user's usage = the sum of `size_bytes` over each
> *distinct* `storage_key` they hold a committed file for. A read endpoint `GET /api/metadata/storage` was
> added; it self-heals from the DB (`computeStorageUsed`) when the Redis counter is cold.

### 2.1 Deleting a file never decrements `storage_used` (High) — ✅ RESOLVED
- **Files:** `services/metadata-service/services/metadata.service.js:deleteFile`, `services/worker-service/src/server.js`
- **What happens:** On upload the worker does `HINCRBY user:{id}:metadata storage_used +sizeBytes`.
  On delete, `deleteFile` only removes the DB row and clears the folder cache — it publishes **no event**.
  The counter only ever grows. A user who uploads and deletes the same 1 GB file repeatedly shows an
  ever-increasing "storage used" that never reflects reality; any quota built on it would eventually
  (and permanently) lock the user out.
- **Should happen:** On file delete (and folder delete), publish an event so the worker does a matching
  `HINCRBY ... -sizeBytes` (guarded so it can't go negative), or recompute usage from the DB.
- **✅ Fix:** `deleteFile` and `deleteFolder` now decrement `storage_used` when the user drops their **last**
  committed reference to an object (`countUserCommittedRefs` / `filterUserUnreferencedKeys`), clamped at zero.
  Deleting one of two dedup copies frees nothing; deleting the last one frees the bytes.
  Files: `services/metadata-service/services/metadata.service.js`, `services/metadata-service/models/file.model.js`,
  `services/metadata-service/models/folder.model.js`.

### 2.2 Deduplicated uploads double-count `storage_used` (Medium) — ✅ RESOLVED
- **Files:** `services/file-service/services/file.service.js:initUpload` (dedup branch → `_publishFileEvent`), `services/worker-service/src/server.js`
- **What happens:** When a file is deduplicated, no new bytes land in S3 — the new record just points at the
  existing `storage_key`. But the dedup branch still calls `_publishFileEvent('file.uploaded', ...)`, so the
  worker increments `storage_used` by the full size **again**. Storage accounting over-reports for every
  deduplicated copy, the opposite of what dedup is supposed to achieve.
- **Should happen:** Don't count deduplicated copies toward physical storage (or track logical vs physical
  usage separately with reference counting).
- **✅ Fix:** `commitFile` now increments only on the user's **first** committed reference to a `storage_key`
  (`countUserCommittedRefs === 1`); deduplicated copies add nothing. The worker's unconditional `HINCRBY`
  was removed (and with it the worker's now-unused Redis connection).
  Files: `services/metadata-service/services/metadata.service.js`, `services/worker-service/src/server.js`.

### 2.3 `storage_used` counter is fed a client-controlled size — ⏳ OPEN
- **Files:** `services/file-service/controllers/file.controller.js:completeUpload`, worker `HINCRBY`
- **What happens:** Both the Grafana `uploadBytesCounter.inc(file.size_bytes)` and the worker's
  `HINCRBY` use `size_bytes`, which ultimately originates from the client-reported `sizeBytes`
  (never verified against the real S3 object). A client can report a tiny size to dodge a quota, or a huge
  size to poison dashboards. (`EDGE_CASES.md` 1.11 flags the metric inflation; this adds that the same
  unverified number also drives the **worker's persistent Redis counter and the Prometheus byte counter**,
  not just an in-memory metric.)
- **Should happen:** Derive the authoritative size from the S3 object (`HeadObject` after complete).
- **⏳ Still open (by design):** the counter is now *reference-correct*, but the size it counts still comes from
  the client-reported `sizeBytes`. Closing this needs an S3 `HeadObject` at commit to substitute the real
  object size — a file-service change deliberately left out of the reference-counting pass.

---

## 3. Deletion + Deduplication Interaction

### 3.1 Folder delete can delete an S3 object still referenced by another file (High) — ✅ RESOLVED
- **Files:** `services/metadata-service/services/metadata.service.js:deleteFolder` → `folder.model.js:getFileStorageKeysInFolder` → `services/worker-service/src/server.js` (`folder.deleted` handler `DeleteObjectsCommand`)
- **What happens:** Folder delete collects **every `storage_key`** under the folder tree and the worker
  hard-deletes those S3 objects. But because dedup makes multiple `files` rows share one `storage_key`,
  a file inside the deleted folder may share its object with a file **outside** the folder (or owned by
  another user). Deleting the folder wipes the shared S3 object, silently breaking the surviving file's
  downloads (`NoSuchKey`). This is the folder-cascade version of `EDGE_CASES.md` 3.2 and it's worse,
  because one folder delete can corrupt many unrelated files in one batch.
- **Should happen:** Reference-count `storage_key`; only issue the S3 delete when the count hits zero.
- **✅ Fix:** After the cascade delete, `deleteFolder` calls `FileModel.filterUnreferencedKeys(...)` and asks
  the worker to delete only the S3 objects that **no surviving file** references (global reference count).
  Deduplicated/shared objects are preserved.
  Files: `services/metadata-service/services/metadata.service.js`, `services/metadata-service/models/file.model.js`.

### 3.2 `getFileStorageKeysInFolder` ignores `user_id` — ✅ RESOLVED
- **File:** `services/metadata-service/models/folder.model.js:getFileStorageKeysInFolder`
- **What happens:** The recursive CTE keys only on `folderId` — no `user_id` filter anywhere in the query.
  Ownership is enforced only by the *separate* `deleteFolder` call afterward. The collection step itself
  is cross-tenant; it's currently safe only because folder IDs aren't cross-linked between users, and it
  runs before the ownership check. Any future bug that reorders these, or any shared/linked-folder feature,
  turns this into a cross-user data-destruction path.
- **Should happen:** Filter the CTE by `user_id`, and/or verify folder ownership *before* collecting keys.
- **✅ Fix:** `getFileStorageKeysInFolder(folderId, userId)` now scopes the recursive CTE **root** to the owner
  (`WHERE id = $1 AND user_id = $2`) and adds a `depth < 100` guard against pathological nesting.
  File: `services/metadata-service/models/folder.model.js`.

---

## 4. Pagination & Query Safety

### 4.1 Negative `page` produces a negative SQL `OFFSET` → 500 (Medium) — ✅ RESOLVED
- **File:** `services/metadata-service/controllers/metadata.controller.js:listFilesInFolder` / `searchFiles`
- **What happens:** `page = parseInt(req.query.page, 10) || 1`. `?page=-3` parses to `-3` (truthy, so the
  `|| 1` fallback doesn't fire), giving `offset = (-3 - 1) * limit = -200`. PostgreSQL rejects a negative
  `OFFSET` and the request 500s. `?page=abc` is fine (NaN → falls back to 1), but any negative integer breaks.
- **Should happen:** Clamp `page` to `>= 1` and `offset` to `>= 0`.
- **✅ Fix:** `page = Math.max(1, parseInt(...) || 1)` in both `listFilesInFolder` and `searchFiles`.
  File: `services/metadata-service/controllers/metadata.controller.js`.

### 4.2 No upper bound on `limit` (Medium) — ✅ RESOLVED
- **File:** same as 4.1
- **What happens:** `limit = parseInt(req.query.limit, 10) || 50` has no ceiling. `?limit=100000000` runs an
  unbounded `SELECT ... LIMIT 100000000`, loading a huge result set into memory and (via the caching path)
  attempting to `JSON.stringify` it into Redis. A cheap DoS.
- **Should happen:** Cap `limit` (e.g. `Math.min(limit, 100)`).
- **✅ Fix:** `limit = Math.min(100, Math.max(1, parseInt(...) || 50))` in both handlers.
  File: `services/metadata-service/controllers/metadata.controller.js`.

### 4.3 Cache invalidation uses a key that the paginated writer never writes
- **File:** `services/metadata-service/services/metadata.service.js` (`commitFile`/`deleteFile` vs `listFilesInFolder`)
- **What happens:** This is the flip side of `EDGE_CASES2.md` 3.2. Even if you fix the read cache to include
  `limit`/`offset` in its key, `commitFile` and `deleteFile` invalidate only the single un-paginated key
  `user:{id}:folder:{fId}:contents`. Any per-page cache entries would become **immortal stale data** because
  nothing deletes them. The read and write sides must agree on the exact key scheme.
- **Should happen:** Use a consistent, invalidatable key scheme (e.g. a per-folder version stamp) so a
  commit/delete invalidates *all* pages at once.

---

## 5. Upload-Session Endpoints (IDOR / missing validation)

### 5.1 `refresh-urls`, `abort`, `list-parts` have no ownership check and no input validation (Medium/High)
- **Files:** `services/file-service/routes/file.routes.js`, `controllers/file.controller.js`, `services/file.service.js`
- **What happens:** `POST /upload/abort`, `/upload/refresh-urls`, `/upload/list-parts` take a client-supplied
  `storageKey` (and `uploadId`) and act on it directly — no `validate(...)` middleware and no check that the
  key belongs to the caller. In particular `refreshUploadUrls` will mint fresh presigned **PUT** URLs for
  *any* `storageKey` string. A user who learns or guesses another user's `storage_key`
  (`user_<id>/<uuid>_<name>`) can obtain write URLs into that key, or abort someone else's in-flight upload.
  The random UUID makes this hard, but the endpoints grant capability purely on a client-supplied string
  with zero authorization.
- **Should happen:** Validate the body with zod, and verify the `storageKey` starts with the caller's
  `user_<userId>/` prefix (or look the session up in a table keyed by user) before acting.

---

## 6. Auth / Session — corrections & gaps

### 6.1 CORRECTION: there is **no** token blocklist and **no** logout endpoint anywhere — ⚠️ PARTIALLY RESOLVED
- **Files:** `services/api-gateway/middlewares/auth.middleware.js`, `services/auth-service/routes/auth.routes.js`
- **What happens:** `EDGE_CASES2.md` 2.1 claims the gateway auth middleware does a Redis blocklist check
  (`await redis.get(...)`) with no try/catch. **The current gateway middleware imports no Redis at all** —
  it only does a local `jwt.verify`. There is also no `/logout` route in `auth.routes.js`. So:
  - `EDGE_CASES2.md` 2.1 ("Redis down → every API request 500" at the gateway) does **not** apply as written.
  - The real "Redis down breaks the request path" is in **metadata-service** (`listFilesInFolder`/`commitFile`
    `await redis.get/set/del` with no try/catch) — a Redis outage 500s all list/commit/delete traffic there.
  - `EDGE_CASES.md` 8.6 / 2.6 ("access token valid after logout") is actually *stronger* than stated: there is
    no server-side logout or revocation at all, so a leaked access token is valid for its full 1 h lifetime
    no matter what.
- **Should happen:** Point the "Redis down → 500" finding at metadata-service and wrap those calls in
  try/catch (fail open on cache). If revocation is a requirement, add a real logout + blocklist.
- **✅ Fixed (the Redis-down half):** `listFilesInFolder`, `commitFile`, and `deleteFile` in metadata-service now
  wrap every `redis.get/set/del` in try/catch and fail open — a Redis outage serves reads from the DB and skips
  cache writes instead of 500-ing. File: `services/metadata-service/services/metadata.service.js`.
- **⏳ Still open (the revocation half):** there is still no server-side logout / token blocklist; a leaked access
  token remains valid for its full 1 h lifetime.

### 6.2 `/api/auth/refresh` is unauthenticated and unthrottled → refresh-token brute force / abuse (Medium)
- **Files:** `services/api-gateway/server.js` (auth routes proxied *before* `verifyToken`), `services/auth-service`
- **What happens:** The `/api/auth/*` proxy sits in front of `verifyToken`, so `refresh` is public (correctly,
  it must be). But refresh tokens live 7 days, are never rotated (`EDGE_CASES.md` 2.2) and there's no
  per-account throttle — only the shared global IP limiter. Combined with no revocation (6.1), a stolen refresh
  token is a 7-day skeleton key that also can't be cut off.
- **Should happen:** Rotate refresh tokens on use, add reuse detection, and allow server-side revocation.

---

## 7. Infrastructure / Config

### 7.1 Rate limiters have no `trust proxy` → per-IP limiting is wrong behind the gateway/LB (Medium)
- **Files:** `services/api-gateway/server.js`, `services/file-service/server.js`, (and metadata-service)
- **What happens:** `express-rate-limit` keys on `req.ip`, and no service calls `app.set('trust proxy', ...)`.
  The downstream services (file/metadata) sit behind the api-gateway, so from their perspective **every**
  request arrives from the gateway's single IP — the per-IP limit becomes a *global* limit shared by all users
  (one abuser locks out everyone). If the gateway itself is ever placed behind a load balancer, `req.ip`
  becomes the LB address and `X-Forwarded-For` is trusted implicitly nowhere, making the limit both wrong and
  spoofable.
- **Should happen:** Set `trust proxy` appropriately and rate-limit downstream services by the authenticated
  `X-User-Id`, not IP.

### 7.2 `inline` content-disposition on download enables stored-XSS on the storage origin (Low/Medium)
- **File:** `services/file-service/services/file.service.js:getDownloadUrl`
- **What happens:** Download URLs are generated with `ResponseContentDisposition: 'inline; ...'`. Uploading an
  `.html` or `.svg` and opening its download URL renders it in the browser. Because DriveX accepts any file
  type (`EDGE_CASES.md` 8.2), this is a stored-XSS primitive. It executes in the **S3/MinIO** origin rather
  than the app origin, so it can't directly read app tokens, but it's still an attacker-controlled script served
  under your storage domain (cookie theft for that domain, phishing, etc.).
- **Should happen:** Use `attachment` disposition for untrusted types, or serve downloads from an isolated
  origin, or set a restrictive `Content-Security-Policy`/`X-Content-Type-Options: nosniff`.

### 7.3 Presigned URLs (with signatures) are persisted to `localStorage` (Low)
- **File:** `client/src/hooks/useUploader.js:saveSession`
- **What happens:** The resume feature stores the full `presignedUrls` array in `localStorage`. Presigned URLs
  embed the AWS signature/credential-scope in the query string. Any XSS on the app can read `localStorage` and
  exfiltrate live upload URLs (write access to the user's storage keys until the URLs expire).
- **Should happen:** Store only the `uploadId`/`storageKey`/part list and re-mint URLs on resume via
  `refresh-urls` (which already exists), rather than persisting signed URLs.

---

## 8. Minor / Data Integrity

### 8.1 `folder_id` foreign key is validated by DB but not surfaced as a clean error
- **Files:** `services/metadata-service/models/file.model.js:createFile`, `init-scripts/metadata/02-init-metadata-db.sql`
- **What happens:** `files.folder_id` has `REFERENCES folders(id)`. If the client sends a `folderId` that
  doesn't exist (or was deleted between init and create), the insert throws a raw FK violation (`23503`) that
  becomes a generic 500 rather than a clear "folder not found." (Ties into `EDGE_CASES.md` 1.9, but that entry
  claims the commit "still succeeds into a ghost folder" — with this FK, the *insert* actually fails; the real
  gap is the unhelpful error, plus there is still no ownership check per `EDGE_CASES2.md` 1.2.)
- **Should happen:** Validate folder existence + ownership up front and return 404/403.

### 8.2 Filenames are not trimmed or sanitized; folder names are only trimmed
- **Files:** `services/metadata-service/controllers/metadata.controller.js:createFolder` vs `createFile` path
- **What happens:** Folder creation does `name.trim()` and rejects blank names. File creation applies no such
  trimming — a name of `"   "` or one with leading/trailing whitespace or control characters is accepted and
  flows into the S3 `storage_key`. (`EDGE_CASES.md` 1.7 covers special characters in the key; this is about the
  inconsistent, missing normalization between files and folders.)
- **Should happen:** Normalize/validate filenames the same way as folder names.

### 8.3 `searchFiles` LIKE-wildcard injection
- **File:** `services/metadata-service/models/file.model.js:searchFiles`
- **What happens:** The query is parameterized (no SQL injection), but the user's `q` is wrapped as
  `%${query}%` **without escaping** `%`, `_`, or `\`. A search for `%` matches everything; `_` matches any
  single char. Not a security hole, but it makes search behave unexpectedly and lets a user force a full-table
  wildcard scan (pairs badly with 4.2's unbounded `limit`).
- **Should happen:** Escape LIKE metacharacters in the user input before interpolating.

---

## Summary

| # | Issue | Severity | Status |
|---|-------|----------|--------|
| 1.1 | Adaptive client chunk size vs server 5 MB parts → corrupt/broken uploads >20 MB | Critical | ✅ Resolved |
| 1.2 | Zero-byte / missing-mimeType passes file-service, fails metadata-service | Medium | ⏳ Open |
| 2.1 | File delete never decrements Redis `storage_used` | High | ✅ Resolved |
| 2.2 | Deduplicated uploads double-count `storage_used` | Medium | ✅ Resolved |
| 2.3 | Persistent storage counter fed unverified client size | Medium | ⏳ Open |
| 3.1 | Folder delete removes S3 object shared via dedup | High | ✅ Resolved |
| 3.2 | `getFileStorageKeysInFolder` CTE ignores `user_id` | Medium | ✅ Resolved |
| 4.1 | Negative `page` → negative SQL OFFSET → 500 | Medium | ✅ Resolved |
| 4.2 | No upper bound on `limit` (DoS) | Medium | ✅ Resolved |
| 4.3 | Cache invalidation key won't match paginated cache keys | Medium | ⏳ Open |
| 5.1 | `refresh-urls`/`abort`/`list-parts` no auth check, no validation (IDOR) | High | ⏳ Open |
| 6.1 | **Correction:** no blocklist / no logout exists; real "Redis-down 500" is in metadata-service | Info/High | ⚠️ Partial (Redis-down fixed; revocation open) |
| 6.2 | Refresh token: no rotation, no revocation, no per-account throttle | Medium | ⏳ Open |
| 7.1 | Rate limiters have no `trust proxy` → wrong keying behind gateway/LB | Medium | ⏳ Open |
| 7.2 | `inline` disposition → stored XSS on storage origin | Low/Med | ⏳ Open |
| 7.3 | Signed presigned URLs persisted in `localStorage` | Low | ⏳ Open |
| 8.1 | FK violation on bad `folderId` → opaque 500 | Low | ⏳ Open |
| 8.2 | Filenames not trimmed/normalized (folders are) | Low | ⏳ Open |
| 8.3 | Unescaped LIKE wildcards in search | Low | ⏳ Open |
