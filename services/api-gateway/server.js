require('dotenv').config();
const express = require('express');
const { createProxyMiddleware } = require('http-proxy-middleware');
const helmet = require('helmet');
const cors = require('cors');
const rateLimit = require('express-rate-limit');
const winston = require('winston');
const client = require('prom-client');
const verifyToken = require('./middlewares/auth.middleware');

const app = express();
const PORT = process.env.PORT || 8000;
const INTERNAL_API_KEY = process.env.INTERNAL_API_KEY;

// Logger
const logger = winston.createLogger({
  level: 'info',
  format: winston.format.combine(winston.format.timestamp(), winston.format.json()),
  transports: [new winston.transports.Console()]
});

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

const inProgressRequests = new client.Gauge({
  name: 'http_requests_in_progress',
  help: 'Number of HTTP requests currently in progress',
  labelNames: ['job'],
  registers: [register],
});

// Normalize path to avoid high-cardinality labels (/api/files/abc123 → /api/files/:id)
const normalizePath = (path) => {
  return path
    .replace(/\/[0-9a-f-]{8,}/gi, '/:id')   // UUIDs
    .replace(/\/\d+/g, '/:id')               // numeric IDs
    .split('?')[0];                           // strip query string
};

app.use((req, res, next) => {
  inProgressRequests.inc({ job: 'api-gateway' });
  const end = httpRequestDuration.startTimer();
  res.on('finish', () => {
    inProgressRequests.dec({ job: 'api-gateway' });
    end({ method: req.method, route: normalizePath(req.path), status_code: String(res.statusCode), job: 'api-gateway' });
  });
  next();
});

// ── Security & Middlewares ────────────────────────────────────────────────────
app.use(helmet());
app.use(cors());

const limiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 200,
  message: { error: 'Too many requests, please try again later.' }
});
app.use(limiter);

// ── Health & Metrics endpoints (no auth) ─────────────────────────────────────
app.get('/health', (req, res) => {
  res.json({ status: 'ok', service: 'api-gateway', uptime: process.uptime() });
});

app.get('/metrics', async (req, res) => {
  res.set('Content-Type', register.contentType);
  res.end(await register.metrics());
});

// ── Proxy helpers ─────────────────────────────────────────────────────────────
const onProxyReq = (proxyReq, req, res) => {
  proxyReq.setHeader('X-Api-Key', INTERNAL_API_KEY);
  if (req.user) {
    proxyReq.setHeader('X-User-Id', req.user.userId);
  }
  proxyReq.removeHeader('Authorization');
};

// ── Routes ────────────────────────────────────────────────────────────────────
app.use('/api/auth', createProxyMiddleware({
  target: process.env.AUTH_SERVICE_URL || 'http://auth-service:8080',
  changeOrigin: true,
  pathRewrite: { '^/api/auth': '/auth' },
  onProxyReq,
  logger: console,
}));

app.use('/api/metadata', verifyToken, createProxyMiddleware({
  target: process.env.METADATA_SERVICE_URL || 'http://metadata-service:8081',
  changeOrigin: true,
  pathRewrite: { '^/api/metadata': '/metadata' },
  onProxyReq,
  logger: console,
}));

app.use('/api/files', verifyToken, createProxyMiddleware({
  target: process.env.FILE_SERVICE_URL || 'http://file-service:8082',
  changeOrigin: true,
  pathRewrite: { '^/api/files': '/files' },
  onProxyReq,
  logger: console,
}));

app.use((req, res) => {
  res.status(404).json({ error: 'API Endpoint Not Found in Gateway' });
});

const server = app.listen(PORT, () => {
  logger.info(`API Gateway running on port ${PORT}`);
});

const shutdown = () => {
  logger.info('SIGTERM/SIGINT received: closing API Gateway');
  server.close(() => {
    logger.info('HTTP server closed');
    process.exit(0);
  });
};
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
