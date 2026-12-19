// "Supplier delivery": every N seconds each product is topped up to its starting stock.
// Without it, the load generator would empty the stock in a few minutes and every order
// would get "out of stock".

const { pool } = require('./db');
const { lastRestock } = require('./metrics');

function startRestock(intervalSeconds) {
  if (!intervalSeconds) {
    console.log('[restock] off (RESTOCK_INTERVAL_SECONDS=0)');
    return () => {};
  }

  let running = false; // do not start a new delivery while the last one is still waiting for the database

  const timer = setInterval(async () => {
    if (running) return;
    running = true;
    try {
      // One query: the database tops up every product that is below its level.
      const { rowCount } = await pool.query(
        'UPDATE products SET stock = restock_to WHERE stock < restock_to'
      );
      lastRestock.setToCurrentTime(); // the supplier came and the database answered
      if (rowCount > 0) console.log(`[restock] supplier delivery: ${rowCount} products topped up`);
    } catch (err) {
      // Database down (failure #2): skip this delivery, try again next time.
      console.log(`[restock] skipped, database unavailable: ${err.message}`);
    } finally {
      running = false;
    }
  }, intervalSeconds * 1000);

  console.log(`[restock] supplier delivery every ${intervalSeconds} s`);
  return () => clearInterval(timer);
}

module.exports = { startRestock };
