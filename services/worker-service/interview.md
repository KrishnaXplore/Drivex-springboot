# Interview Preparation: Worker Service (Event-Driven Polish)

## Architecture Overview
The Worker Service is an asynchronous background consumer. It implements an **Event-Driven Architecture (EDA)** using RabbitMQ (Message Broker) and Redis (In-Memory Cache). This completely decouples heavy processing from the user's primary request path.

## Key Interview Questions & Answers

### 1. Why did you use RabbitMQ instead of just processing the data in the File Service?
**Answer:** "Heavy computational tasks (like generating image thumbnails or crunching storage analytics) block the Node.js event loop. If I put that logic inside the upload request, the user's browser would hang for 5 seconds waiting for a response. 
By using RabbitMQ, I **decoupled** the compute. The File Service simply fires a `file.uploaded` event into the queue and instantly returns a `200 OK` to the user in less than 100ms. The Worker Service picks up the message and does the heavy lifting silently in the background."

### 2. What happens if a user uploads a corrupted image and your thumbnail generator crashes?
**Answer:** "In a poorly designed system, a crash would either take down the worker node entirely, or the message would retry infinitely, clogging up the queue (a poison pill). 
To solve this, I designed a **Dead Letter Queue (DLQ)** topology in RabbitMQ. If the Worker Service fails to process a message, it issues a `nack` (Negative Acknowledge) without requeuing. RabbitMQ immediately routes that broken payload into a separate `file.processing.dlq`. The worker survives, instantly moves to the next user's file, and engineers can debug the DLQ later without impacting system uptime."

### 3. How do you prevent Race Conditions when 5 users upload files to the same account at the exact same millisecond?
**Answer:** "When the Worker Service updates the user's storage limits, it uses Redis. Specifically, I used the Redis `hincrby` command. 
This command is mathematically **Atomic**. Even if 10,000 requests hit Redis at the exact same millisecond, Redis queues them internally on its single thread and increments the storage counter flawlessly without losing a single byte to a race condition."

### 4. Why RabbitMQ over Kafka?
**Answer:** "Kafka is designed for massive event streaming, event sourcing, and log aggregation where you need to replay events from the past. 
For this project, I needed a traditional Task Queue with advanced routing, instant acknowledgments, and native Dead Letter Queue (DLQ) support for failed jobs. RabbitMQ handles complex routing (Topic Exchanges) and individual message acknowledgments much more elegantly out-of-the-box than Kafka."
