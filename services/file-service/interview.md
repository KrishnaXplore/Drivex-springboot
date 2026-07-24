# Interview Preparation: File Service (The Core Upload Engine)

## Architecture Overview
The File Service is a lightweight, high-throughput orchestration layer designed to handle massive file uploads (e.g., 10GB+ videos) without crashing our Node.js servers. It acts as a secure broker between the client and Amazon S3 (MinIO).

## Key Interview Questions & Answers

### 1. Why didn't you just upload files through Node.js using Multer?
**Answer:** "If you pipe a 10GB file through a Node.js backend using Multer, the server has to hold massive amounts of data in memory or write it to a temporary disk before forwarding it to S3. This creates a severe bottleneck. Under heavy traffic, Node.js will run out of memory (OOM Error) and crash. 

To solve this, I implemented the **Direct-to-S3 Pre-signed URL pattern**. The File Service generates a secure AWS 'ticket' (a pre-signed URL) and gives it to the client. The client uploads the heavy bytes *directly* to S3, bypassing our backend entirely. This means our Node server uses practically zero RAM, no matter how big the file is."

### 2. How do you handle a user's laptop dying in the middle of a 10GB upload?
**Answer:** "I implemented **Multipart Uploads** combined with a **Two-Phase Commit**. 
Instead of uploading one 10GB stream, the system mathematically chunks the file into exactly 5MB parts. 
If the laptop dies at 99%, the first 99% of chunks are safely resting in S3. The file stays in a `staging` status in our database, making it invisible to the user's drive UI. When the laptop turns back on, the client simply resumes the final 1% chunk. Once all chunks are uploaded, the File Service tells S3 to merge them, and we flip the database status to `committed`."

### 3. How do you prevent users from uploading the same viral video 1,000 times and wasting your storage costs?
**Answer:** "I built a **Zero-Cost Deduplication Engine**. 
Before the File Service issues an upload ticket, it requires a SHA-256 `content_hash` of the file. It queries the Metadata Service to see if that hash already exists. 
If it does, we skip the S3 upload entirely. We instantly create a new metadata record pointing to the original file's `storage_key` in S3. This saves massive amounts of AWS egress costs, storage space, and user bandwidth."

### 4. What happens to the files that get abandoned in the `staging` status?
**Answer:** "In a true production environment, I would set up a Garbage Collection Cron Job. It would run every midnight, find any database row stuck in `staging` for more than 24 hours, delete the row, and send an `AbortMultipartUpload` command to S3 to wipe out the orphaned chunks."

### 5. Why didn't you use Content-Defined Chunking (CDC) for Delta Syncs?
**Answer:** "While CDC (like Dropbox uses) is brilliant for updating a single word in a 100MB file without re-uploading the whole thing, it introduces massive complexity. It requires a custom desktop client (like C++ or Electron) to calculate Rabin Fingerprint sliding-window hashes without freezing the browser thread. It also requires extreme Garbage Collection logic (Reference Counting). For this architecture, Fixed-Size 5MB chunking with File-Level deduplication provided the absolute best balance of reliability, speed, and engineering cost."
