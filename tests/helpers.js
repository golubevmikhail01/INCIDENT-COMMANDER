// Small helpers for the shop tests: HTTP calls, Docker commands, SQL in the inventory database.

const { execFileSync } = require('node:child_process');

const ORDERS = 'http://localhost:3000';
const INVENTORY = 'http://localhost:3001';
const PAYMENTS = 'http://localhost:8000';

// HTTP call. Returns { status, body }. body is parsed JSON (or text if it is not JSON).
async function api(method, url, body, { raw } = {}) {
  const res = await fetch(url, {
    method,
    headers: body === undefined ? {} : { 'content-type': 'application/json' },
    body: body === undefined ? undefined : raw ? body : JSON.stringify(body),
    signal: AbortSignal.timeout(20000),
  });
  const text = await res.text();
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    parsed = text;
  }
  return { status: res.status, body: parsed };
}

const post = (url, body, options) => api('POST', url, body, options);
const get = (url) => api('GET', url);

function docker(...args) {
  return execFileSync('docker', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
}

function isRunning(container) {
  try {
    return docker('inspect', '-f', '{{.State.Running}}', container) === 'true';
  } catch {
    return false; // no such container
  }
}

// Runs SQL inside the inventory-db container (no password needed there).
function sql(query) {
  return docker('exec', 'inventory-db', 'psql', '-U', 'inventory', '-d', 'inventory', '-v', 'ON_ERROR_STOP=1', '-tA', '-c', query);
}

async function stockOf(productId) {
  const { body } = await get(`${INVENTORY}/products`);
  const product = body.find((p) => p.id === productId);
  return product ? product.stock : undefined;
}

// Waits until check() returns true, or fails after timeoutMs.
async function waitFor(check, timeoutMs, what) {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    try {
      if (await check()) return;
    } catch {
      // not ready yet
    }
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  throw new Error(`timed out waiting for ${what}`);
}

module.exports = { ORDERS, INVENTORY, PAYMENTS, api, post, get, docker, isRunning, sql, stockOf, waitFor };
