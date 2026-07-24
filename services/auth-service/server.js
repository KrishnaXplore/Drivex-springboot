require('dotenv').config();
const express = require('express');
const helmet = require('helmet');
const cors = require('cors');
const rateLimit = require('express-rate-limit');
const client = require('prom-client');
const authRoutes = require('./routes/auth.routes');
const errorMiddleware = require('./middlewares/error.middleware');
const logger = require('./utils/logger');
const db = require('./config/db');

const app = express();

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

const normalizePath = (path) =>
  path.replace(/\/[0-9a-f-]{8,}/gi, '/:id').replace(/\/\d+/g, '/:id').split('?')[0];

app.use((req, res, next) => {
  inProgressRequests.inc({ job: 'auth-service' });
  const end = httpRequestDuration.startTimer();
  res.on('finish', () => {
    inProgressRequests.dec({ job: 'auth-service' });
    end({ method: req.method, route: normalizePath(req.path), status_code: String(res.statusCode), job: 'auth-service' });
  });
  next();
});

// ── Health & Metrics endpoints (no auth) ─────────────────────────────────────
app.get('/health', (req, res) => {
  res.json({ status: 'ok', service: 'auth-service', uptime: process.uptime() });
});

app.get('/metrics', async (req, res) => {
  res.set('Content-Type', register.contentType);
  res.end(await register.metrics());
});

// Security Middlewares
app.use(helmet());
app.use(cors());

// Rate Limiting (100 requests per 15 minutes)
const limiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 100,
  message: { error: 'Too many requests from this IP, please try again later.' }
});
app.use(limiter);

// Body parser
app.use(express.json());

// Mount routes
app.use('/auth', authRoutes);

// Centralized Error Handling Middleware (must be last)
app.use(errorMiddleware);

// Start the microservice
const PORT = process.env.PORT || 8080;
const server = app.listen(PORT, () => {
  logger.info(`Auth Service running on port ${PORT}`);
});

// Graceful Shutdown
const shutdown = () => {
  logger.info('SIGTERM/SIGINT signal received: closing HTTP server');
  server.close(() => {
    logger.info('HTTP server closed');
    db.pool.end(() => {
      logger.info('Postgres pool closed');
      process.exit(0);
    });
  });
};

process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
