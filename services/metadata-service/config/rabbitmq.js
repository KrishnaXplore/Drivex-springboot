const amqp = require('amqplib');

const RABBITMQ_URL = process.env.RABBITMQ_URL || 'amqp://admin:secret@localhost:5672';
const MAIN_EXCHANGE = 'storage.events';

let channel = null;
let connection = null;

async function getChannel() {
  if (channel) return channel;
  connection = await amqp.connect(RABBITMQ_URL);
  channel = await connection.createChannel();
  await channel.assertExchange(MAIN_EXCHANGE, 'topic', { durable: true });
  connection.on('error', () => { channel = null; });
  connection.on('close', () => { channel = null; });
  return channel;
}

async function publishEvent(routingKey, payload) {
  const ch = await getChannel();
  ch.publish(MAIN_EXCHANGE, routingKey, Buffer.from(JSON.stringify(payload)));
}

module.exports = { publishEvent };
