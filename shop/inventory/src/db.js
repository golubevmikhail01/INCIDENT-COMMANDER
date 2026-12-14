const { Pool } = require('pg');

// A pool keeps a few open connections and gives one to each query.
// If the database is down, a query fails after 3 s instead of hanging.
const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  connectionTimeoutMillis: 3000,
  query_timeout: 5000,
});

// Without this, an idle connection that breaks (database stopped) would crash the process.
pool.on('error', (err) => console.log(`[db] idle connection error: ${err.message}`));

async function isDbUp() {
  try {
    await pool.query('SELECT 1');
    return true;
  } catch {
    return false;
  }
}

// Runs fn(client) inside BEGIN … COMMIT. Any error → ROLLBACK, as if nothing happened.
async function inTransaction(fn) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

// True if the error means "cannot talk to the database" (not a bug in our SQL).
function isConnectionError(err) {
  const networkCodes = ['ECONNREFUSED', 'ENOTFOUND', 'EAI_AGAIN', 'ETIMEDOUT', 'ECONNRESET', 'EHOSTUNREACH'];
  return (
    networkCodes.includes(err.code) ||
    String(err.code).startsWith('08') || // PostgreSQL "connection exception" errors
    err.code === '57P01' || // the database is shutting down
    /timeout|Connection terminated/i.test(err.message)
  );
}

module.exports = { pool, isDbUp, inTransaction, isConnectionError };
