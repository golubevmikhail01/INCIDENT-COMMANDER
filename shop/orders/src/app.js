const express = require('express');
const ordersRouter = require('./routes/orders');
const healthRouter = require('./routes/health');

const app = express();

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
app.use('/orders', ordersRouter);

app.use((req, res) => {
  res.status(404).json({ error: 'not found' });
});

// Last stop for errors. Bad JSON in the body → 400, anything else → 500.
app.use((err, req, res, next) => {
  if (err.type === 'entity.parse.failed') {
    return res.status(400).json({ error: 'body is not valid JSON' });
  }
  console.error(err);
  res.status(500).json({ error: 'internal error' });
});

module.exports = app;
