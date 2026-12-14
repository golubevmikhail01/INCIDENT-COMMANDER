// Client for the inventory service.

const { postJson, ServiceError } = require('./http');

const INVENTORY_URL = process.env.INVENTORY_URL || 'http://localhost:3001';

// Takes the items from the stock for this order.
// Returns { price } or { outOfStock: true } or { notFound: true }.
// Throws ServiceError if inventory did not answer properly (for example, its database is down).
async function reserve(order) {
  const { status, body } = await postJson('inventory', `${INVENTORY_URL}/reserve`, {
    orderId: order.id,
    productId: order.productId,
    qty: order.qty,
  });

  if (status === 201 || status === 200) return { price: body.price };
  if (status === 409 && body.error === 'out of stock') return { outOfStock: true };
  if (status === 404) return { notFound: true };
  throw new ServiceError('inventory', 'unavailable', `inventory answered ${status}: ${JSON.stringify(body)}`);
}

// Gives the items back after a failed payment. Never throws: the order has failed
// anyway, so a problem here is only logged.
async function release(order) {
  try {
    const { status, body } = await postJson('inventory', `${INVENTORY_URL}/release`, { orderId: order.id });
    if (status !== 200) {
      console.log(`[inventory] release of order ${order.id} failed: ${status} ${JSON.stringify(body)}`);
    }
  } catch (err) {
    console.log(`[inventory] release of order ${order.id} failed: ${err.message}`);
  }
}

module.exports = { reserve, release };
