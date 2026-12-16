// Integration tests for the test shop. They talk to the real running services.
// Before: docker compose up -d   Run: npm test
//
// Isolation:
// - the tests use their own products TEST-… (added before, removed after). The supplier never
//   restocks them, and the load generator does not know them (it reads the catalog only at start);
// - the load generator is paused during the tests and started again after (if it was running).

const { describe, test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const h = require('./helpers');

const { ORDERS, INVENTORY, PAYMENTS, post, get } = h;
const PRICE = 1000; // 10 ₪ in agorot

let loadgenWasRunning = false;

function cleanUpTestData() {
  h.sql("DELETE FROM reservations WHERE product_id LIKE 'TEST-%'; DELETE FROM products WHERE id LIKE 'TEST-%';");
}

before(async () => {
  for (const url of [ORDERS, INVENTORY, PAYMENTS]) {
    const res = await get(`${url}/health`).catch(() => null);
    if (!res || res.status !== 200) {
      throw new Error(`${url}/health is not 200. Start the shop first: docker compose up -d`);
    }
  }

  loadgenWasRunning = h.isRunning('loadgen');
  if (loadgenWasRunning) h.docker('stop', 'loadgen');

  cleanUpTestData(); // leftovers of an earlier run that was stopped halfway
  h.sql(`INSERT INTO products (id, name, price, stock, restock_to) VALUES
    ('TEST-RACE',  'Test product: race',          ${PRICE},  1, 0),
    ('TEST-ORDER', 'Test product: orders',        ${PRICE}, 50, 0),
    ('TEST-STOCK', 'Test product: reservations',  ${PRICE}, 10, 0),
    ('TEST-CHAOS', 'Test product: failures',      ${PRICE}, 10, 0);`);
});

after(async () => {
  // Undo the failures, even if a test stopped in the middle.
  await post(`${PAYMENTS}/chaos/reset`).catch(() => {});
  if (!h.isRunning('inventory-db')) h.docker('start', 'inventory-db');
  await h.waitFor(async () => (await get(`${INVENTORY}/health`)).status === 200, 30000, 'inventory to be healthy');

  cleanUpTestData();
  if (loadgenWasRunning) h.docker('start', 'loadgen');
});

describe('health', () => {
  test('all three services answer 200, orders shows its version', async () => {
    const orders = await get(`${ORDERS}/health`);
    assert.equal(orders.status, 200);
    assert.equal(orders.body.service, 'orders');
    assert.ok(orders.body.version, 'orders /health has a version');

    assert.equal((await get(`${INVENTORY}/health`)).body.checks.postgres, 'up');
    assert.equal((await get(`${PAYMENTS}/health`)).body.checks.sqlite, 'up');
  });
});

describe('inventory', () => {
  test('race for the last item: 10 parallel reservations, stock 1 → exactly one wins', async () => {
    const results = await Promise.all(
      Array.from({ length: 10 }, () =>
        post(`${INVENTORY}/reserve`, { orderId: `race-${randomUUID()}`, productId: 'TEST-RACE', qty: 1 })
      )
    );
    const codes = results.map((r) => r.status).sort();
    assert.deepEqual(codes, [201, 409, 409, 409, 409, 409, 409, 409, 409, 409]);
    assert.equal(await h.stockOf('TEST-RACE'), 0);
  });

  test('the same /reserve twice changes the stock only once', async () => {
    const orderId = `res-${randomUUID()}`;
    const first = await post(`${INVENTORY}/reserve`, { orderId, productId: 'TEST-STOCK', qty: 2 });
    assert.equal(first.status, 201);
    assert.equal(first.body.price, PRICE);
    assert.equal(await h.stockOf('TEST-STOCK'), 8);

    const again = await post(`${INVENTORY}/reserve`, { orderId, productId: 'TEST-STOCK', qty: 2 });
    assert.equal(again.status, 200);
    assert.equal(again.body.replayed, true);
    assert.equal(await h.stockOf('TEST-STOCK'), 8);

    const different = await post(`${INVENTORY}/reserve`, { orderId, productId: 'TEST-STOCK', qty: 3 });
    assert.equal(different.status, 409, 'same orderId with another qty is refused');

    // /release gives the items back once; a second call changes nothing.
    const released = await post(`${INVENTORY}/release`, { orderId });
    assert.deepEqual([released.status, released.body.released], [200, true]);
    assert.equal(await h.stockOf('TEST-STOCK'), 10);

    const releasedAgain = await post(`${INVENTORY}/release`, { orderId });
    assert.deepEqual([releasedAgain.status, releasedAgain.body.released], [200, false]);
    assert.equal(await h.stockOf('TEST-STOCK'), 10);
  });

  test('wrong requests: unknown product 404, qty 0 → 400, unknown reservation 404', async () => {
    const id = `bad-${randomUUID()}`;
    assert.equal((await post(`${INVENTORY}/reserve`, { orderId: id, productId: 'NO-SUCH', qty: 1 })).status, 404);
    assert.equal((await post(`${INVENTORY}/reserve`, { orderId: id, productId: 'TEST-STOCK', qty: 0 })).status, 400);
    assert.equal((await post(`${INVENTORY}/release`, { orderId: id })).status, 404);
  });
});

describe('payments', () => {
  test('the same idempotency key twice → one payment, the second answer is a replay', async () => {
    const pay = { orderId: `pay-${randomUUID()}`, amount: PRICE, idempotencyKey: randomUUID() };
    const first = await post(`${PAYMENTS}/pay`, pay);
    const second = await post(`${PAYMENTS}/pay`, pay);
    assert.equal(first.status, 200);
    assert.equal(first.body.replayed, false);
    assert.equal(second.body.replayed, true);
    assert.equal(second.body.status, first.body.status);
    assert.equal(second.body.createdAt, first.body.createdAt, 'the same payment, not a new one');

    const otherAmount = await post(`${PAYMENTS}/pay`, { ...pay, amount: PRICE + 1 });
    assert.equal(otherAmount.status, 409, 'the key cannot be used for a different payment');
  });

  test('10 parallel payments with one key → exactly one real payment', async () => {
    const pay = { orderId: `par-${randomUUID()}`, amount: PRICE, idempotencyKey: randomUUID() };
    const results = await Promise.all(Array.from({ length: 10 }, () => post(`${PAYMENTS}/pay`, pay)));
    assert.ok(results.every((r) => r.status === 200));
    assert.equal(results.filter((r) => r.body.replayed === false).length, 1);
    assert.equal(new Set(results.map((r) => r.body.createdAt)).size, 1);
  });

  test('bad body → 422', async () => {
    const res = await post(`${PAYMENTS}/pay`, { orderId: 'x', amount: -5, idempotencyKey: 'k' });
    assert.equal(res.status, 422);
  });
});

describe('orders', () => {
  test('an order goes through: reserved, paid (or declined and given back)', async () => {
    const before = await h.stockOf('TEST-ORDER');
    const res = await post(`${ORDERS}/orders`, { customerId: 999, productId: 'TEST-ORDER', qty: 2 });

    // The fake bank declines about 5% of payments, so both answers are correct.
    if (res.status === 201) {
      assert.equal(res.body.status, 'paid');
      assert.equal(res.body.amount, 2 * PRICE, 'price comes from inventory');
      assert.equal(await h.stockOf('TEST-ORDER'), before - 2);
    } else {
      assert.equal(res.status, 402, `expected 201 or 402, got ${res.status}`);
      assert.equal(res.body.order.status, 'failed');
      assert.equal(await h.stockOf('TEST-ORDER'), before, 'declined → items given back');
    }

    const id = res.status === 201 ? res.body._id : res.body.order._id;
    const saved = await get(`${ORDERS}/orders/${id}`);
    assert.equal(saved.status, 200);
    assert.equal(saved.body.status, res.status === 201 ? 'paid' : 'failed');
  });

  test('out of stock → 409, nothing taken', async () => {
    const before = await h.stockOf('TEST-ORDER');
    const res = await post(`${ORDERS}/orders`, { customerId: 999, productId: 'TEST-ORDER', qty: 1000 });
    assert.equal(res.status, 409);
    assert.equal(res.body.order.status, 'failed');
    assert.equal(await h.stockOf('TEST-ORDER'), before);
  });

  test('wrong requests: no qty → 400, unknown product → 404, not JSON → 400, bad id → 400', async () => {
    assert.equal((await post(`${ORDERS}/orders`, { customerId: 999, productId: 'TEST-ORDER' })).status, 400);
    assert.equal((await post(`${ORDERS}/orders`, { customerId: 999, productId: 'NO-SUCH', qty: 1 })).status, 404);
    assert.equal((await post(`${ORDERS}/orders`, '{not json', { raw: true })).status, 400);
    assert.equal((await get(`${ORDERS}/orders/not-an-id`)).status, 400);
  });
});

describe('failures', () => {
  test('#1 payments slow → orders answers 504 after ~5 s and gives the items back', { timeout: 30000 }, async () => {
    const before = await h.stockOf('TEST-CHAOS');
    await post(`${PAYMENTS}/chaos/slow`);
    try {
      const start = Date.now();
      const res = await post(`${ORDERS}/orders`, { customerId: 999, productId: 'TEST-CHAOS', qty: 1 });
      const seconds = (Date.now() - start) / 1000;

      assert.equal(res.status, 504);
      assert.ok(seconds >= 4.5 && seconds < 8, `took ${seconds} s, expected about 5`);
      assert.equal(res.body.order.status, 'failed');
      assert.equal(await h.stockOf('TEST-CHAOS'), before, 'items given back');
    } finally {
      await post(`${PAYMENTS}/chaos/reset`);
    }
  });

  test('#2 inventory database down → inventory 503, orders 502; back after start', { timeout: 60000 }, async () => {
    h.docker('stop', 'inventory-db');
    try {
      await h.waitFor(async () => (await get(`${INVENTORY}/health`)).status === 503, 15000, 'inventory /health 503');
      const health = await get(`${INVENTORY}/health`);
      assert.equal(health.body.checks.postgres, 'down');

      const res = await post(`${ORDERS}/orders`, { customerId: 999, productId: 'TEST-CHAOS', qty: 1 });
      assert.equal(res.status, 502);

      assert.equal((await get(`${ORDERS}/health`)).status, 200, 'orders itself is fine');
    } finally {
      h.docker('start', 'inventory-db');
    }
    await h.waitFor(async () => (await get(`${INVENTORY}/health`)).status === 200, 30000, 'inventory /health 200');
    assert.equal(await h.stockOf('TEST-CHAOS'), 10, 'data survives docker stop / start');
  });
});
