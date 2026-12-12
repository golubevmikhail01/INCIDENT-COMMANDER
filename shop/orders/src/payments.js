// Client for the payments service.

const PAYMENTS_URL = process.env.PAYMENTS_URL || 'http://localhost:8000';
const TIMEOUT_MS = 5000; // shorter than the 10 s chaos delay, so failure #1 shows up as timeouts

// Error with a "kind", so the route can pick the right HTTP code.
// kind: "timeout" (no answer in 5 s) or "unavailable" (cannot connect or a bad answer).
class PaymentsError extends Error {
  constructor(kind, message) {
    super(message);
    this.kind = kind;
  }
}

// Returns "approved" or "declined". Throws PaymentsError if payments did not answer properly.
async function pay(order) {
  let res;
  let body;
  try {
    res = await fetch(`${PAYMENTS_URL}/pay`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        orderId: order.id,
        amount: order.amount,
        idempotencyKey: order.idempotencyKey,
      }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    body = await res.json(); // reading the body is also covered by the timeout
  } catch (err) {
    if (err.name === 'TimeoutError') {
      throw new PaymentsError('timeout', `payments did not answer in ${TIMEOUT_MS / 1000} s`);
    }
    throw new PaymentsError('unavailable', `cannot reach payments: ${err.cause?.code ?? err.message}`);
  }

  if (!res.ok || !['approved', 'declined'].includes(body.status)) {
    throw new PaymentsError('unavailable', `payments answered ${res.status}: ${JSON.stringify(body)}`);
  }
  return body.status;
}

module.exports = { pay, PaymentsError };
