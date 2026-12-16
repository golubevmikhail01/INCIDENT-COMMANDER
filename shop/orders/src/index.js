const app = require('./app');
const { connectWithRetry, mongoose } = require('./db');
const { VERSION, BUG_MODE } = require('./version');

const PORT = Number(process.env.PORT) || 3000;
const MONGO_URL = process.env.MONGO_URL;

if (!MONGO_URL) {
  console.error('MONGO_URL is not set. Copy .env.example to .env and add your connection string.');
  process.exit(1);
}

const server = app.listen(PORT, () => {
  console.log(`[orders] version ${VERSION} listening on port ${PORT}`);
  if (BUG_MODE) console.log('[orders] BUG_MODE is on: about 30% of new orders will fail (failure #3)');
});

// Start the HTTP server first, then connect. Until the database is ready,
// /health answers 503 and /orders answers 503.
connectWithRetry(MONGO_URL);

// "docker stop" sends SIGTERM. Close nicely instead of being killed after 10 s.
function shutdown(signal) {
  console.log(`[orders] ${signal} received, shutting down`);
  server.close(async () => {
    await mongoose.disconnect();
    process.exit(0);
  });
}
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
