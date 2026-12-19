const app = require('./app');
const { VERSION } = require('./version');
const { pool } = require('./db');
const { startRestock } = require('./restock');

const PORT = Number(process.env.PORT) || 3001;
const RESTOCK_INTERVAL_SECONDS = Number(process.env.RESTOCK_INTERVAL_SECONDS ?? 60);

if (!process.env.DATABASE_URL) {
  console.error('DATABASE_URL is not set. Copy .env.example to .env and fill it in.');
  process.exit(1);
}

// No need to wait for the database here: the pool connects on the first query.
// Until PostgreSQL is ready, /health answers 503.
const server = app.listen(PORT, () => {
  console.log(`[inventory] version ${VERSION} listening on port ${PORT}`);
});

const stopRestock = startRestock(RESTOCK_INTERVAL_SECONDS);

// "docker stop" sends SIGTERM. Close nicely instead of being killed after 10 s.
function shutdown(signal) {
  console.log(`[inventory] ${signal} received, shutting down`);
  stopRestock();
  server.close(async () => {
    await pool.end();
    process.exit(0);
  });
}
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
