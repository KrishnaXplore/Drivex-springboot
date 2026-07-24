# Phase 4: Asynchronous Polish (RabbitMQ & Redis)

You have provided an excellent enterprise-grade blueprint for event-driven processing! We are pivoting from the API Gateway to implementing **Message Queues (RabbitMQ)** and **Caching (Redis)** to handle post-upload tasks asynchronously without slowing down the client.

## Proposed Changes

### 1. Infrastructure Updates
#### [MODIFY] [docker-compose.yml](file:///Users/kapalekrishnashivaji/Documents/MyProjects_resume/DriveX/docker-compose.yml)
- Add `rabbitmq:3-management-alpine` on ports `5672` (AMQP) and `15672` (Management UI).
- Add `redis:7-alpine` on port `6379`.

### 2. The Worker Service (Event Consumer)
#### [NEW] [worker-service/package.json](file:///Users/kapalekrishnashivaji/Documents/MyProjects_resume/DriveX/worker-service/package.json)
- Initialize the package and install dependencies: `amqplib`, `ioredis`, `jimp`, `winston`, `dotenv`.
#### [NEW] [worker-service/src/server.js](file:///Users/kapalekrishnashivaji/Documents/MyProjects_resume/DriveX/worker-service/src/server.js)
- Implement the RabbitMQ connection, Dead Letter Queue (DLQ) topology, and the consumer function to process `file.uploaded` events (storage metrics update and mock thumbnail generation).

### 3. File Service (Event Publisher)
#### [MODIFY] [file-service/services/file.service.js](file:///Users/kapalekrishnashivaji/Documents/MyProjects_resume/DriveX/file-service/services/file.service.js)
- Add `amqplib` to publish a `file.uploaded` message to the `storage.events` exchange immediately after successfully committing a file to the Metadata service. This triggers the Worker service asynchronously.

### 4. Metadata Service (Cache Invalidation)
#### [MODIFY] [metadata-service/services/metadata.service.js](file:///Users/kapalekrishnashivaji/Documents/MyProjects_resume/DriveX/metadata-service/services/metadata.service.js)
- Install `ioredis`.
- Implement Redis cache invalidation (`await redis.del(cacheKey)`) inside the file creation and commit logic to prevent stale folder listings.

## Open Questions

> [!NOTE]
> **RabbitMQ Publisher in File Service**
> Your blueprint provided the Consumer code (the Worker) and the Redis code (Metadata Service). To make this fully functional end-to-end, I will also write the Publisher code inside the `file-service` so it actually fires the `file.uploaded` event into RabbitMQ. Does that sound good?

## Verification Plan
1. Run `docker-compose up -d` to spin up Redis and RabbitMQ.
2. Start the `worker-service`.
3. Perform a test file upload through the `file-service`.
4. Verify the `worker-service` receives the event and logs the atomic Redis increment.
5. Verify the `metadata-service` successfully invalidates the cache when a file is committed.
