# DriveX: FAANG-Grade Architecture & Interview Preparation

This document outlines the architectural decisions, design patterns, and production-level features implemented in **DriveX**. Use this as a cheat sheet to confidently discuss your project during System Design and Backend Engineering interviews.

---

## 1. High-Level System Architecture

**DriveX** is designed as a highly scalable **Microservices Architecture**. Instead of building a monolithic application where all code lives in one place, the system is broken down into small, independent services that communicate with each other.

### Why Microservices?
- **Scalability**: If the file upload service gets heavy traffic, it can be scaled independently of the authentication service.
- **Fault Tolerance**: If the metadata service crashes, users can still log in and generate new tokens.
- **Data Isolation**: Each service has its own dedicated PostgreSQL database. The Auth Service cannot accidentally corrupt Metadata tables.

### Services Built So Far
1. **Auth Service**: Handles user registration, bcrypt password hashing, and issues stateless JWT tokens (Access & Refresh tokens).
2. **Metadata Service**: Acts as the "file system" map. It tracks folder hierarchies, file names, file statuses (`staging` vs `committed`), and chunk metadata.

---

## 2. Design Patterns & Code Structure

Both microservices follow the **Controller-Service-Repository Pattern**. This strictly enforces the **Single Responsibility Principle (SRP)**.

- **Controllers**: Act as the "Traffic Cops". They only extract data from the HTTP request (`req.body`, `req.params`), pass it to the service, and return the HTTP response (`res.status`).
- **Services (Business Logic)**: The "Brain". This is where data is processed, business rules are enforced, and external APIs are called.
- **Repository / Config (Data Layer)**: The "Storage". Handles raw SQL execution and interacts securely with the database via parameterized queries to prevent SQL Injection.

*Interview Talking Point*: "I decoupled my business logic from my HTTP layer so that if I ever wanted to swap out Express.js for a gRPC server or Fastify, my core business logic (`services/`) wouldn't need to change at all."

---

## 3. Database Design & Optimization

Each service uses **PostgreSQL**, but the tables and indexes are heavily optimized.

### Metadata Schema
- **Self-Referencing Tables**: The `folders` table uses a `parent_id` foreign key that references its own `id`. This perfectly models infinite folder nesting (like a real file system).
- **Two-Phase Commits (Staging vs Committed)**: Files are initially created as `staging`. They are only flipped to `committed` once the physical bytes are successfully uploaded to storage. This prevents "ghost files" in the UI if an upload fails halfway.

### Database Indexing (Crucial for Interviews)
- **B-Tree Indexes**: Added to Foreign Keys (`user_id`, `folder_id`) to ensure that queries fetching a user's files execute in `O(log N)` time instead of `O(N)` full-table scans.
- **GIN Indexes & Trigrams (`pg_trgm`)**: Implemented on the `files.name` column. Standard `ILIKE '%query%'` text searches cannot use standard indexes and are forced to scan every row. By enabling the `pg_trgm` extension and using a Generalized Inverted Index (GIN), partial text searches execute in milliseconds even with millions of rows.

---

## 4. Production & Enterprise Features

To elevate the code from a "startup prototype" to a "FAANG-level" service, several critical layers of middleware and infrastructure were added:

### Security (Zero-Trust)
- **Helmet.js**: Automatically secures HTTP headers against common web vulnerabilities (like XSS and Clickjacking).
- **Express Rate Limiting**: Throttles IPs to a maximum number of requests per window (e.g., 100 requests per 15 mins) to mitigate brute-force attacks and DDoS attempts.
- **Internal API Keys**: The Metadata service doesn't blindly trust `X-User-Id` headers. It mandates a shared internal `X-Api-Key` to verify that the request legally passed through our internal API Gateway.
- **Least-Privileged Containers**: The Dockerfiles switch from the `root` user to the restricted `node` user before executing the server, mitigating the blast radius of container escapes.

### Reliability & Observability
- **Centralized Error Handling**: Unhandled exceptions are caught by a global middleware. This ensures stack traces are *never* leaked to the client in production, returning sanitized JSON instead.
- **Winston Structured Logging**: Replaced `console.log` with Winston to output JSON-formatted logs. In a real cluster (like Kubernetes), these JSON logs are easily ingested by Datadog or Splunk for monitoring.
- **Graceful Shutdowns**: The Node.js processes listen for `SIGTERM` and `SIGINT` signals from Docker/Kubernetes. Instead of crashing mid-request, the server stops accepting new connections, finishes current requests, and safely closes the PostgreSQL connection pool (`pool.end()`).

### Performance & Correctness
- **Zod Validation**: Payloads are strictly validated against schemas *before* hitting the controller. This catches bad emails or missing fields instantly.
- **API Pagination**: The `list` and `search` endpoints enforce `limit` and `offset` variables. This ensures that querying a folder with 10,000 files won't crash the Node server via Out-Of-Memory (OOM) errors or freeze the client's browser.
