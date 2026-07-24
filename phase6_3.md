# Phase 6.3: The Core Uploader Engine (The Brains)

This is the most mathematically and architecturally complex part of the frontend. We are building an enterprise-grade file uploading engine that can handle gigabytes of data without freezing the browser.

## The Algorithm (`useUploader.js`)

When a user drops a file, the hook performs the following sequence:

### 1. Browser-Side Cryptographic Hashing
Before we send *any* data to the backend, we read the file using a `FileReader` as an `ArrayBuffer` and pass it through the native Web Crypto API (`crypto.subtle.digest('SHA-256')`).
- **Why?** This gives us a unique fingerprint for the file. If two users upload the exact same 1GB movie, the hashes will match, and the backend will just create a database link instead of re-uploading the 1GB file (Deduplication).

### 2. Initialization Call
We send the `contentHash`, `sizeBytes`, and `name` to our backend `/api/files/upload/init`.
- The backend talks to MinIO and generates **Presigned S3 URLs** for each 5MB chunk.

### 3. Byte Slicing (Chunking)
Using the native Javascript `File.slice(start, end)` method, we chop the large file into 5MB byte arrays directly in the browser's RAM.
- **Why?** If we tried to load a 2GB file into memory all at once, Google Chrome would crash. Slicing it means we only hold 5MB in memory at a time.

### 4. Parallel Transmission
We use `Promise.all` to upload these 5MB chunks concurrently directly to MinIO using the Presigned URLs.
- **Security:** We bypass the Node.js backend entirely, meaning our servers never get bogged down holding massive network buffers.
- **Speed:** By uploading 4 or 5 chunks at the same time, we maximize the user's internet bandwidth.

### 5. Commit
Once all chunks return an `ETag` (success signature) from MinIO, we send those tags to `/api/files/upload/complete`. MinIO then stitches the chunks back together into the original file.
