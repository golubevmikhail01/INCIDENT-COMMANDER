// Metrics for Prometheus: GET /metrics shows them as text.
// Names and labels follow docs/metrics.md and are the same in every shop service.
//
// The top part ("common") is a copy of shop/orders/src/metrics.js. Only SERVICE and
// the part "inventory only" at the bottom are different. Change both files together.

const client = require('@prometheus-io/client');
const { VERSION } = require('./version');
const { isDbUp } = require('./db');

// ---------- common ----------

const SERVICE = 'inventory';

const register = new client.Registry();

// Every metric gets service="inventory", also the standard ones below.
register.setDefaultLabels({ service: SERVICE });

// Standard metrics of the Node.js process: memory, CPU, event loop.
client.collectDefaultMetrics({ register });

// Normal answers take about 20 ms. Failure #1: orders waits 5 s, payments 10 s.
const BUCKETS = [0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 7.5, 10, 15];

const httpRequests = new client.Counter({
  name: 'http_requests_total',
  help: 'HTTP requests, by result',
  labelNames: ['version', 'method', 'route', 'status'],
  registers: [register],
});

const httpDuration = new client.Histogram({
  name: 'http_request_duration_seconds',
  help: 'How long the answers took, in seconds',
  labelNames: ['version', 'method', 'route'],
  buckets: BUCKETS,
  registers: [register],
});

// Always 1. The label says which version runs.
const appInfo = new client.Gauge({
  name: 'app_info',
  help: 'Running version of the service (the value is always 1)',
  labelNames: ['version'],
  registers: [register],
});
appInfo.set({ version: VERSION }, 1);

// These calls are not counted: Prometheus and Docker call them all the time.
const NOT_COUNTED = ['/metrics', '/health'];

// Put in front of a router: app.use('/', mountedAt(''), stockRouter).
// Express forgets req.baseUrl when an error leaves the router (a 500), so we keep it ourselves.
function mountedAt(path) {
  return (req, res, next) => {
    req.mountPath = path;
    next();
  };
}

// The path template, never the real path: "/orders/:id", not "/orders/675a…".
// Otherwise every order would make a new time series.
function routeOf(req) {
  if (req.route) {
    const path = (req.mountPath ?? '') + req.route.path;
    return path.length > 1 && path.endsWith('/') ? path.slice(0, -1) : path; // "/orders/" → "/orders"
  }
  // No route: an answer from a router middleware (like "database unavailable")
  // gets the router path; otherwise it is an unknown path or a bad body.
  return req.mountPath || 'other'; // '' = router mounted at "/", nothing matched
}

// Middleware: one count and one duration for every answer.
function countRequests(req, res, next) {
  if (NOT_COUNTED.includes(req.path)) return next();

  const stopTimer = httpDuration.startTimer();
  // "finish" = the answer was sent. Only now Express knows the route and the status.
  res.on('finish', () => {
    const labels = { version: VERSION, method: req.method, route: routeOf(req) };
    stopTimer(labels);
    httpRequests.inc({ ...labels, status: String(res.statusCode) });
  });
  next();
}

// GET /metrics
async function metricsHandler(req, res) {
  res.set('Content-Type', register.contentType);
  res.send(await register.metrics());
}

// ---------- inventory only ----------

// Checked at the moment Prometheus asks: the same SELECT 1 as /health.
// While the database is down this takes up to 3 s (connection timeout); Prometheus waits 10 s.
new client.Gauge({
  name: 'dependency_up',
  help: 'Is the own database reachable (1) or not (0)',
  labelNames: ['dependency'],
  registers: [register],
  async collect() {
    this.set({ dependency: 'postgres' }, (await isDbUp()) ? 1 : 0);
  },
});

// New reservations only (201). The same orderId again is not counted.
const reservationsTotal = new client.Counter({
  name: 'inventory_reservations_total',
  help: 'Reservations by result',
  labelNames: ['result'],
  registers: [register],
});

// Unix time of the last supplier delivery that reached the database.
// During failure #2 it stops moving.
const lastRestock = new client.Gauge({
  name: 'inventory_last_restock_timestamp_seconds',
  help: 'Unix time of the last successful supplier delivery',
  registers: [register],
});

module.exports = { countRequests, metricsHandler, mountedAt, reservationsTotal, lastRestock };
