# Interview Preparation: Metadata Service

## Architecture Overview
The Metadata Service is the core "file system map" for the DriveX platform. It tracks the logical structure of folders, files, and their physical `storage_key` mapping, but does *not* handle physical bytes.

## Key Interview Questions & Answers

### 1. Why PostgreSQL instead of a NoSQL database like MongoDB?
**Answer:** "A file storage system is inherently relational. Folders belong to Users, and Files belong to Folders. This requires strict ACID compliance and Foreign Key constraints to ensure data integrity. 
If a User deletes a Folder, PostgreSQL's `ON DELETE CASCADE` instantly wipes out all sub-folders and file references. In MongoDB, you have to write complex, slow application-level code to recursively delete nested documents, which often leads to orphaned 'ghost' files."

### 2. How did you optimize searching for files among millions of records?
**Answer:** "Standard databases crash when millions of users perform partial text searches (like searching for `report` in `2026_annual_report.pdf`) because it forces a Full Table Scan.
I solved this by installing the `pg_trgm` (Trigram) extension in PostgreSQL and creating a Generalized Inverted Index (GIN) on the file name column. This transforms `ILIKE '%query%'` text searches into highly optimized index lookups, keeping query times under 10 milliseconds even at scale."

### 3. How does the system load a folder with 100,000 files without crashing?
**Answer:** "First, the database queries enforce strict **Pagination** (`LIMIT` and `OFFSET`) so Node.js never tries to load 100,000 objects into memory at once, which prevents V8 Garbage Collection crashes (OOM Errors).
Second, I implemented **Redis Caching**. Instead of hitting the database every time a user opens a folder, the array of files is cached in Redis memory. Folder reads now respond in less than 1 millisecond."

### 4. If you cache folder contents in Redis, how do you prevent users from seeing stale data after they upload a new file?
**Answer:** "I implemented an **Invalidate-on-Write** strategy. 
Whenever a user uploads, renames, or deletes a file, the system instantly executes `redis.del()` for that specific folder's cache key (e.g., `folder:123:contents`). 
The next time the user requests that folder, the cache misses, the system fetches the fresh data directly from PostgreSQL, and then writes that new fresh data back into Redis. This guarantees absolute consistency while keeping 99% of read operations blazingly fast."

### 5. How do you prevent internal microservices from being spoofed?
**Answer:** "I implemented a **Zero-Trust Architecture**. Our microservices don't trust anyone. The Metadata service uses a strict `X-Api-Key` middleware. Only internal services (like the File Service or the future API Gateway) that possess the secure backend token are allowed to issue commands, preventing internal network spoofing."
