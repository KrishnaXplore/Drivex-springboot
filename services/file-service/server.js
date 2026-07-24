require('dotenv').config();
const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const rateLimit = require('express-rate-limit');
const client = require('prom-client');
const logger = require('./utils/logger');
const errorMiddleware = require('./middlewares/error.middleware');
const fileRoutes = require('./routes/file.routes');

const app = express();
const PORT = process.env.PORT || 8082;

// ── Prometheus metrics ────────────────────────────────────────────────────────
const register = new client.Registry();
client.collectDefaultMetrics({ register, prefix: 'nodejs_' });

const httpRequestDuration = new client.Histogram({
  name: 'http_request_duration_seconds',
  help: 'HTTP request duration in seconds',
  labelNames: ['method', 'route', 'status_code', 'job'],
  buckets: [0.005, 0.01, 0.05, 0.1, 0.3, 0.5, 1, 2, 5],
  registers: [register],
});

const uploadCounter = new client.Counter({
  name: 'file_uploads_total_count',
  help: 'Total number of file uploads initiated',
  registers: [register],
});

const downloadCounter = new client.Counter({
  name: 'file_downloads_total',
  help: 'Total number of file download URL requests',
  registers: [register],
});

const uploadBytesCounter = new client.Counter({
  name: 'file_upload_bytes_total',
  help: 'Total bytes successfully uploaded to S3',
  registers: [register],
});

// Export so routes can increment it
app.locals.uploadBytesCounter = uploadBytesCounter;

const inProgressRequests = new client.Gauge({
  name: 'http_requests_in_progress',
  help: 'Number of HTTP requests currently in progress',
  labelNames: ['job'],
  registers: [register],
});

const normalizePath = (path) => {
  return path
    .replace(/\/[0-9a-f-]{8,}/gi, '/:id')
    .replace(/\/\d+/g, '/:id')
    .split('?')[0];
};

app.use((req, res, next) => {
  inProgressRequests.inc({ job: 'file-service' });
  const end = httpRequestDuration.startTimer();
  if (req.method === 'POST' && req.path.includes('/upload/init')) uploadCounter.inc();
  if (req.method === 'GET' && req.path.includes('/download/')) downloadCounter.inc();
  res.on('finish', () => {
    inProgressRequests.dec({ job: 'file-service' });
    end({ method: req.method, route: normalizePath(req.path), status_code: String(res.statusCode), job: 'file-service' });
  });
  next();
});

// ── Health & Metrics endpoints ────────────────────────────────────────────────
app.get('/health', (req, res) => {
  res.json({ status: 'ok', service: 'file-service', uptime: process.uptime() });
});

app.get('/metrics', async (req, res) => {
  res.set('Content-Type', register.contentType);
  res.end(await register.metrics());
});

// ── Middlewares ───────────────────────────────────────────────────────────────
app.use(helmet());
app.use(cors());
app.use(express.json());

const apiLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 100,
  message: 'Too many requests, please try again later.'
});
app.use('/files', apiLimiter);
app.use('/files', fileRoutes);

app.use(errorMiddleware);

const server = app.listen(PORT, () => {
  logger.info(`File Service running on port ${PORT}`);
});

const shutdown = () => {
  logger.info('SIGTERM/SIGINT received: closing File Service');
  server.close(() => {
    logger.info('HTTP server closed');
    process.exit(0);
  });
};
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
