const express = require('express');
const stockRouter = require('./routes/stock');
const healthRouter = require('./routes/health');
const { isConnectionError } = require('./db');
const { countRequests, metricsHandler, mountedAt } = require('./metrics');

const app = express();

// For Prometheus. Before the logger, so its calls every few seconds do not fill the log.
app.get('/metrics', metricsHandler);

// Count every answer for http_requests_total and http_request_duration_seconds.
// Before express.json, so a body that is not JSON (400) is counted too.
app.use(countRequests);

app.use(express.json());

// One log line per request: method, path, status, time.
app.use((req, res, next) => {
  const start = Date.now();
  res.on('finish', () => {
    console.log(`${req.method} ${req.originalUrl} ${res.statusCode} ${Date.now() - start}ms`);
  });
  next();
});

app.use('/health', healthRouter);
app.use('/', mountedAt(''), stockRouter); // /products, /reserve, /release

app.use((req, res) => {
  res.status(404).json({ error: 'not found' });
});

// Last stop for errors. Bad JSON → 400, database down → 503, anything else → 500.
app.use((err, req, res, next) => {
  if (err.type === 'entity.parse.failed') {
    return res.status(400).json({ error: 'body is not valid JSON' });
  }
  if (isConnectionError(err)) {
    console.log(`[db] ${err.message}`);
    return res.status(503).json({ error: 'database unavailable' });
  }
  console.error(err);
  res.status(500).json({ error: 'internal error' });
});

module.exports = app;
