const amqp = require('amqplib');
const winston = require('winston');

const logger = winston.createLogger({
  level: 'info',
  format: winston.format.combine(winston.format.timestamp(), winston.format.json()),
  transports: [new winston.transports.Console()]
});

const RABBITMQ_URL = process.env.RABBITMQ_URL || 'amqp://admin:secret@localhost:5672';
const MAIN_EXCHANGE = 'storage.events';

let channel = null;
let connection = null;

async function getChannel() {
  if (channel) return channel;
  
  try {
    connection = await amqp.connect(RABBITMQ_URL);
    channel = await connection.createChannel();
    await channel.assertExchange(MAIN_EXCHANGE, 'topic', { durable: true });
    
    logger.info('✅ Persistent RabbitMQ channel established');
    
    connection.on('error', (err) => {
      logger.error('RabbitMQ connection error', err);
      channel = null;
    });
    
    connection.on('close', () => {
      logger.info('RabbitMQ connection closed');
      channel = null;
    });

    return channel;
  } catch (error) {
    logger.error('Failed to connect to RabbitMQ', error);
    throw error;
  }
}

async function publishEvent(routingKey, payload) {
  const ch = await getChannel();
  ch.publish(MAIN_EXCHANGE, routingKey, Buffer.from(JSON.stringify(payload)));
}

module.exports = {
  getChannel,
  publishEvent
};
