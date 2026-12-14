// Client for the payments service.

const { postJson, ServiceError } = require('./http');

const PAYMENTS_URL = process.env.PAYMENTS_URL || 'http://localhost:8000';

// Returns "approved" or "declined". Throws ServiceError if payments did not answer properly.
async function pay(order) {
  const { status, body } = await postJson('payments', `${PAYMENTS_URL}/pay`, {
    orderId: order.id,
    amount: order.amount,
    idempotencyKey: order.idempotencyKey,
  });

  if (status !== 200 || !['approved', 'declined'].includes(body.status)) {
    throw new ServiceError('payments', 'unavailable', `payments answered ${status}: ${JSON.stringify(body)}`);
  }
  return body.status;
}

module.exports = { pay };
