# System Design & Architecture Q&A (Interview Cheat Sheet)

This document contains detailed "Why did you choose X over Y?" questions that interviewers frequently ask during System Design and Backend Engineering rounds. Use this to defend your architectural decisions for the DriveX project.

---

## 1. Architectural Patterns

### Q: Why did you choose a Microservices architecture instead of a Monolith?
**A:** I chose Microservices for **independent scalability and fault isolation**. 
In a Google Drive clone, uploading large files is extremely CPU and I/O intensive, whereas Authentication is very lightweight but requires high availability. If I used a Monolith and a surge of users started uploading 10GB 4K videos, it could crash the entire server, preventing new users from even logging in. By decoupling `auth-service` and `metadata-service` (and soon the `storage-service`), I can allocate more servers strictly to the bottlenecked service without wasting resources on the others.

### Q: Why did you use the Controller-Service-Repository pattern instead of writing everything in `server.js`?
**A:** To enforce the **Single Responsibility Principle (SRP)** and ensure testability. 
If I write SQL queries directly inside my Express routes, my business logic is tightly coupled to both the HTTP framework and the Database. By abstracting it:
- **Controllers** only care about HTTP (`req/res`).
- **Services** only care about business rules (e.g., "Is this file allowed to be committed?").
- **Repositories** only care about raw SQL.
This means if I want to swap Express.js for gRPC tomorrow, I don't have to touch a single line of my core business logic or SQL.

---

## 2. Database Decisions

### Q: Why did you use PostgreSQL (Relational) instead of MongoDB (NoSQL) for the Metadata Service?
**A:** A file system inherently relies on strong relational integrity. Files belong to folders, and folders belong to parent folders. PostgreSQL allows us to enforce **Foreign Key constraints** (e.g., `ON DELETE CASCADE`), ensuring that if a user deletes a parent folder, the database automatically cleans up all child files and sub-folders at the engine level. Doing this in MongoDB would require complex, manual application-level code to prevent orphaned records. Furthermore, Postgres's ACID compliance ensures data consistency during critical file operations.

### Q: Why PostgreSQL specifically instead of MySQL?
**A:** While both are excellent relational databases, PostgreSQL offers a few distinct advantages for a modern file-storage platform:
1. **Advanced Extensions:** PostgreSQL supports powerful extensions natively. I specifically utilized the `pg_trgm` extension to build a highly optimized Generalized Inverted Index (GIN) for lightning-fast partial text searches on file names. MySQL's full-text search is less flexible for partial, middle-of-the-word wildcard matches.
2. **JSONB Support:** If DriveX ever needs to store custom, unstructured metadata for files (like EXIF data for images), Postgres's `JSONB` data type allows us to index and query JSON fields efficiently, giving us the best of both SQL and NoSQL worlds.
3. **Stricter Compliance:** PostgreSQL is traditionally stricter about data integrity and schema enforcement, which prevents silent data truncation errors that historically plagued default MySQL configurations.

### Q: Why did you deploy separate Postgres databases for the Auth and Metadata services? Why not use one big database?
**A:** This is a core tenet of microservices: **Database-per-service pattern**.
If both services share the same database, they become tightly coupled at the data layer. A developer working on Auth might accidentally lock a table needed by Metadata. By isolating them into `auth-db` and `metadata-db`, we ensure that a catastrophic failure, schema migration, or lock in the Metadata database does not bring down the Auth system.

### Q: How did you optimize the File Search endpoint? Why not just use a standard B-Tree index?
**A:** Standard B-Tree indexes are incredibly fast for exact matches (`WHERE id = 5`), but they are useless for partial text searches (`WHERE name ILIKE '%report%'`). Without a specialized index, Postgres is forced to do a **Full Table Scan**, checking every single row, which would crash the system at a million rows. 
To solve this, I installed the `pg_trgm` extension and added a **GIN (Generalized Inverted Index)**. This breaks file names down into trigrams (3-letter chunks) and allows Postgres to perform partial string matches in milliseconds.

---

## 3. Authentication & Security

### Q: Why did you choose JWT (Stateless) over traditional Session Cookies + Redis (Stateful)?
**A:** I chose JWTs to allow for **infinite horizontal scaling without distributed state**. 
If I used Sessions, I would have to store every active session in a Redis cluster. Every microservice would have to query Redis on every single request to see if the user is authenticated, creating a massive bottleneck. With JWTs, the token itself cryptographically proves the user's identity. Any microservice (or API Gateway) can verify the signature using the public secret instantly, entirely in-memory, without making any network calls to a database.

### Q: Why did you decouple JWT verification from the Metadata Service, instead relying on `X-User-Id` and `X-Api-Key`?
**A:** If the Metadata service had to verify the JWT, it would need access to the JWT Secret. This violates the principle of least privilege, as only the Auth Service should know about passwords and cryptographic secrets. 
Instead, I designed the architecture for an **API Gateway**. The Gateway sits at the edge of the network, verifies the JWT, and then forwards the request to the Metadata service, injecting the `X-User-Id` header. To prevent malicious users from bypassing the gateway and sending fake `X-User-Id` headers directly to the microservice, I implemented an `X-Api-Key` zero-trust middleware. The Metadata service will reject any request that doesn't contain the internal, shared secret key.

---

## 4. Engineering Edge Cases

### Q: Why do you create a file record with a `staging` status first? Why not just upload the file to S3 and then create the database record?
**A:** This is to prevent **Orphaned Files (Storage Leaks)** and ensure consistency. 
If we upload 5GB of bytes to S3 first, and then the Node.js server crashes before it can write the SQL record, we now have 5GB of garbage data in our storage bucket that the database doesn't know about, costing us money forever. 
Instead, we use a **Two-Phase Commit pattern**:
1. We create the SQL record in `staging` status.
2. We upload the bytes to S3.
3. If successful, we update the SQL record to `committed`.
If the upload fails or the server crashes, we have a cron job that periodically deletes `staging` records older than 24 hours, safely keeping our database and storage perfectly synchronized.

### Q: Why did you implement Pagination?
**A:** If a user navigates to a folder with 50,000 files, querying and returning all 50,000 rows in a single JSON response would consume hundreds of megabytes of RAM. If 10 users do this simultaneously, the Node V8 Garbage Collector will freeze, and the server will crash with an Out-Of-Memory (OOM) exception. Pagination (`LIMIT` and `OFFSET`) ensures bounded resource consumption regardless of dataset size.
