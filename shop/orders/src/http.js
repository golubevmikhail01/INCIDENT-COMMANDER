// One place for "send JSON to another service and wait at most 5 s".
// Used by payments.js and inventory.js.

const TIMEOUT_MS = 5000; // shorter than the 10 s chaos delay, so failure #1 shows up as timeouts

// Error with a "kind", so the route can pick the right HTTP code.
// kind: "timeout" (no answer in 5 s) or "unavailable" (cannot connect or a strange answer).
class ServiceError extends Error {
  constructor(service, kind, message) {
    super(message);
    this.service = service;
    this.kind = kind;
  }
}

// Returns { status, body }. Throws ServiceError if there is no proper JSON answer.
// It does not judge the status code: the caller decides what 404 or 409 means.
async function postJson(service, url, data) {
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(data),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    const body = await res.json(); // reading the body is also covered by the timeout
    return { status: res.status, body };
  } catch (err) {
    if (err.name === 'TimeoutError') {
      throw new ServiceError(service, 'timeout', `${service} did not answer in ${TIMEOUT_MS / 1000} s`);
    }
    throw new ServiceError(service, 'unavailable', `cannot reach ${service}: ${err.cause?.code ?? err.message}`);
  }
}

module.exports = { postJson, ServiceError };
