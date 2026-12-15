// Load generator: fake customers who keep buying in the shop.
// It gives the Commander live traffic to watch: without orders, "0% errors" means nothing.

const ORDERS_URL = process.env.ORDERS_URL || 'http://localhost:3000';
const INVENTORY_URL = process.env.INVENTORY_URL || 'http://localhost:3001';
const MIN_DELAY_MS = Number(process.env.MIN_DELAY_MS ?? 500); // pause between two customers…
const MAX_DELAY_MS = Number(process.env.MAX_DELAY_MS ?? 2000); // …is random, from MIN to MAX
const BAD_REQUEST_RATE = Number(process.env.BAD_REQUEST_RATE ?? 0.02); // share of wrong requests
const MAX_IN_FLIGHT = 50; // safety limit: never more than 50 orders waiting at once
const REQUEST_TIMEOUT_MS = 15000; // longer than the 5 s of orders, so we see its 504, not our own timeout
const REPORT_EVERY_MS = 10000;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const randomInt = (min, max) => min + Math.floor(Math.random() * (max - min + 1));

// ---------- catalog ----------

// Like a customer who looks at the shop window first. Only at start: after that
// the load generator talks only to orders, as a real customer would.
async function loadCatalog() {
  while (true) {
    try {
      const res = await fetch(`${INVENTORY_URL}/products`, { signal: AbortSignal.timeout(5000) });
      const products = await res.json();
      if (res.ok && Array.isArray(products) && products.length > 0) {
        console.log(`[loadgen] catalog: ${products.length} products`);
        return products.map((p) => p.id);
      }
      console.log(`[loadgen] catalog not ready: ${res.status}`);
    } catch (err) {
      console.log(`[loadgen] catalog not ready: ${err.cause?.code ?? err.message}`);
    }
    await sleep(3000);
  }
}

// ---------- one order ----------

function makeOrder(productIds) {
  const customerId = randomInt(1, 100);
  const productId = productIds[randomInt(0, productIds.length - 1)];
  const qty = Math.random() < 0.8 ? 1 : 2;

  if (Math.random() < BAD_REQUEST_RATE) {
    // A customer who makes a mistake: the shop must answer 400 / 404, not break.
    return Math.random() < 0.5
      ? { customerId, productId } // no qty → 400
      : { customerId, productId: '9999', qty }; // no such product → 404
  }
  return { customerId, productId, qty };
}

let inFlight = 0;

async function sendOrder(body) {
  inFlight++;
  const start = Date.now();
  let result;
  try {
    const res = await fetch(`${ORDERS_URL}/orders`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
    await res.arrayBuffer(); // read the body to the end, so the time includes it
    result = String(res.status);
  } catch (err) {
    result = err.name === 'TimeoutError' ? 'no answer' : 'cannot connect';
  } finally {
    inFlight--;
  }
  record(result, Date.now() - start);
}

// ---------- report every 10 s ----------

let stats = newStats();

function newStats() {
  return { total: 0, byResult: {}, totalMs: 0, maxMs: 0, skipped: 0 };
}

function record(result, ms) {
  stats.total++;
  stats.byResult[result] = (stats.byResult[result] ?? 0) + 1;
  stats.totalMs += ms;
  stats.maxMs = Math.max(stats.maxMs, ms);
}

function report() {
  const s = stats;
  stats = newStats();
  const results = Object.keys(s.byResult)
    .sort()
    .map((k) => `${k}:${s.byResult[k]}`)
    .join(' ');
  const avg = s.total ? Math.round(s.totalMs / s.total) : 0;
  const skipped = s.skipped ? ` | skipped (too many waiting): ${s.skipped}` : '';
  console.log(
    `[loadgen] last ${REPORT_EVERY_MS / 1000}s: ${s.total} answers | ${results || '-'} | ` +
      `avg ${avg} ms, max ${s.maxMs} ms | waiting now: ${inFlight}${skipped}`
  );
}

// ---------- main loop ----------

async function main() {
  console.log(`[loadgen] orders: ${ORDERS_URL}, pause ${MIN_DELAY_MS}–${MAX_DELAY_MS} ms`);
  const productIds = await loadCatalog();
  setInterval(report, REPORT_EVERY_MS);

  // A new customer every 0.5–2 s. We do NOT wait for the answer before the next one:
  // real customers do not wait for each other, so during a failure the traffic stays the same.
  while (true) {
    await sleep(randomInt(MIN_DELAY_MS, MAX_DELAY_MS));
    if (inFlight >= MAX_IN_FLIGHT) {
      stats.skipped++;
      continue;
    }
    sendOrder(makeOrder(productIds)); // no await on purpose
  }
}

// "docker stop" sends SIGTERM: print the last report and exit at once.
function shutdown(signal) {
  console.log(`[loadgen] ${signal} received, stopping`);
  report();
  process.exit(0);
}
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);

main();
