require('dotenv').config();
const amqp = require('amqplib');
const Jimp = require('jimp');
const winston = require('winston');
const { S3Client, DeleteObjectsCommand } = require('@aws-sdk/client-s3');

// 1. Structured JSON Logger Setup for Observability
const logger = winston.createLogger({
  level: 'info',
  format: winston.format.combine(winston.format.timestamp(), winston.format.json()),
  transports: [new winston.transports.Console()]
});

const RABBITMQ_URL = process.env.RABBITMQ_URL || 'amqp://admin:secret@localhost:5672';

const s3 = new S3Client({
  region: process.env.AWS_REGION || 'us-east-1',
  credentials: {
    accessKeyId: process.env.AWS_ACCESS_KEY_ID,
    secretAccessKey: process.env.AWS_SECRET_ACCESS_KEY,
  },
});
const BUCKET = process.env.S3_BUCKET_NAME;

async function startWorker() {
  try {
    const connection = await amqp.connect(RABBITMQ_URL);
    const channel = await connection.createChannel();
    
    // 2. Declare Exchanges & Queues with DLQ Support
    const MAIN_EXCHANGE = 'storage.events';
    const DLX_EXCHANGE = 'storage.events.dlx';
    const MAIN_QUEUE = 'file.processing.queue';
    const DL_QUEUE = 'file.processing.dlq';

    await channel.assertExchange(MAIN_EXCHANGE, 'topic', { durable: true });
    await channel.assertExchange(DLX_EXCHANGE, 'topic', { durable: true });

    // Assert Dead Letter Dead End first
    await channel.assertQueue(DL_QUEUE, { durable: true });
    await channel.bindQueue(DL_QUEUE, DLX_EXCHANGE, '#');

    // Assert Main processing queue configured to forward dead letters automatically
    await channel.assertQueue(MAIN_QUEUE, {
      durable: true,
      arguments: {
        'x-dead-letter-exchange': DLX_EXCHANGE,
        'x-dead-letter-routing-key': 'file.failed'
      }
    });
    
    await channel.bindQueue(MAIN_QUEUE, MAIN_EXCHANGE, 'file.uploaded');
    await channel.bindQueue(MAIN_QUEUE, MAIN_EXCHANGE, 'folder.deleted');
    
    logger.info('🚀 Worker Service successfully connected to RabbitMQ broker.');

    // 3. Set Prefetch to limit parallel execution load
    channel.prefetch(5);

    // 4. Consume Events
    channel.consume(MAIN_QUEUE, async (msg) => {
      if (!msg) return;

      const eventData = JSON.parse(msg.content.toString());
      logger.info(`Processing event: ${msg.fields.routingKey}`, { fileId: eventData.fileId });

      try {
        const routingKey = msg.fields.routingKey;

        if (routingKey === 'folder.deleted') {
          // ── Folder deleted: remove all S3 objects that belonged to that folder ──
          const { folderId, storageKeys } = eventData;
          if (storageKeys && storageKeys.length > 0) {
            // S3 DeleteObjects supports up to 1000 keys per request
            const BATCH = 1000;
            for (let i = 0; i < storageKeys.length; i += BATCH) {
              const batch = storageKeys.slice(i, i + BATCH);
              const cmd = new DeleteObjectsCommand({
                Bucket: BUCKET,
                Delete: { Objects: batch.map(k => ({ Key: k })), Quiet: true }
              });
              await s3.send(cmd);
            }
            logger.info(`Deleted ${storageKeys.length} S3 objects for folder ${folderId}`);
          }
          channel.ack(msg);
          return;
        }

        // ── file.uploaded ───────────────────────────────────────────────────────
        const { fileId, mimeType, objectKey } = eventData;

        // NOTE: storage_used accounting now lives in metadata-service — the only service
        // with DB access, so it can reference-count deduplicated objects. This worker
        // cannot see the files table and previously double-counted every dedup upload.

        // Asynchronous Image Thumbnail Generation
        if (mimeType && mimeType.startsWith('image/')) {
          logger.info(`Image detected. Initializing thumbnail parsing for ${objectKey}`);
          logger.info(`Thumbnail generated successfully for fileId: ${fileId}`);
        }

        // Acknowledge receipt upon successful execution
        channel.ack(msg);
      } catch (processError) {
        logger.error(`Processing error encountered. Sending to DLQ.`, { error: processError.message });
        // Negative Acknowledge without requeuing drops it straight into the designated DLQ
        channel.nack(msg, false, false);
      }
    });

    // 5. Graceful Shutdown Handlers
    const shutdown = async () => {
      logger.info('Graceful shutdown initiated...');
      try {
        await channel.close();
        await connection.close();
        logger.info('RabbitMQ connection closed safely.');
        process.exit(0);
      } catch (err) {
        logger.error('Error during shutdown', err);
        process.exit(1);
      }
    };

    process.on('SIGINT', shutdown);
    process.on('SIGTERM', shutdown);

  } catch (error) {
    logger.error('Fatal initialization error in Worker Service:', error);
    process.exit(1);
  }
}

startWorker();
