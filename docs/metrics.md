# Metrics

What each shop service shows on `GET /metrics`, so Prometheus can collect it.
This is level L1 (observation) of the Commander: numbers that can be compared with a threshold.

Agreed on 18.12.2026. Code: week 2, days 2–4. Thresholds: day 6.

## Prometheus

Runs in Docker Compose next to the shop (`prometheus` container, image `prom/prometheus:v3.17.0`).
Config: `prometheus/prometheus.yml`. Web page: http://localhost:9090 (only from this computer).

- It reads `/metrics` of `orders:3000`, `inventory:3001`, `payments:8000` every **5 s**
  and waits at most 5 s for an answer.
- **One job per service:** `job="orders"`, `"inventory"`, `"payments"` — the same names as our
  `service` label.
- **`up{job="..."}`** is added by Prometheus itself: 1 = `/metrics` answered, 0 = it did not.
  Checked: `docker stop payments` → `up{job="payments"} == 0` within one scrape (≤ 5 s).
- **No history between runs:** the data is in tmpfs, every `docker compose up` starts empty.
- The Commander will ask through the HTTP API: `GET /api/v1/query?query=...`.

## Rules for all services

- **Same names and labels everywhere.** orders and inventory are Node.js (`@prometheus-io/client`, the official new name of `prom-client`),
  payments is Python (`prometheus_client`), but from outside they look the same. Then the
  Commander asks every service the same question.
- **Every metric has the label `service`** (`orders`, `inventory`, `payments`).
  Prometheus also adds `job` and `instance` by itself; we do not rely on them.
- **`route` is the path template**, not the real path: `/orders/:id`, never
  `/orders/675a…`. Otherwise every order makes a new time series ("high cardinality").
  Unknown paths (404 from the router) are written as `route="other"`. An answer from a
  router middleware (orders: `503` "database unavailable") gets the router path, `/orders`.
  A body that is not JSON is refused before routing, so it is `other` too.
  Express forgets the router path when an error (500) leaves the router, so each router is
  mounted with `mountedAt('/orders')`, which keeps the path in `req.mountPath`.
- **`/metrics` and `/health` are not counted.** Prometheus calls `/metrics` every few seconds
  and Docker calls `/health` every 10 s; counting them would hide the real traffic.
- **`status`** is the exact HTTP code as text: `"201"`, `"409"`, `"500"`.
  Special case: `"499"` = the caller gave up before the answer ("client closed request",
  the same code as in nginx). Only payments shows it: in failure #1 orders stops waiting
  after 5 s, while payments sleeps 10 s.
  **`method`** is upper case: `GET`, `POST`.
- Units in the name: seconds (`_seconds`), counters end with `_total` (Prometheus naming rules).

### payments is Python

payments uses `prometheus_client` and looks the same from outside, with three small differences:

- `service="payments"` is written in every metric by hand: the Python library has no default labels;
- the standard process metrics (`process_cpu_seconds_total`, memory, `python_gc_*`) have no
  `service` label; Prometheus tells the services apart by its own `job` label;
- numbers are printed as `33.0`, not `33`. For Prometheus this is the same.

The extra `_created` series of the Python library are turned off.

## Technical metrics (RED + dependencies)

RED = **R**ate (how many requests), **E**rrors (how many failed), **D**uration (how long).

| Metric | Type | Labels | Services | What it answers |
| --- | --- | --- | --- | --- |
| `http_requests_total` | counter | `service, version, method, route, status` | all | R and E: how many requests, with which result |
| `http_request_duration_seconds` | histogram | `service, version, method, route` | all | D: how long the answers took |
| `dependency_requests_total` | counter | `service, target, outcome` | orders | how calls to other services ended |
| `dependency_up` | gauge (1/0) | `service, dependency` | all | is my own database reachable right now |
| `app_info` | gauge (always 1) | `service, version` | all | which version is running |

### `version`

The same version as in `/health` (`1.0`, `1.1`, `dev`). It is a label on the request metrics too,
so the Commander can ask directly "error rate of version 1.1", not only guess from the time.
A version changes rarely, so it adds almost no time series. payments and inventory have no
releases yet: they show `1.0`.

### `dependency_requests_total`

Only orders calls other services. `target`: `inventory`, `payments`.

| `outcome` | When |
| --- | --- |
| `ok` | the service answered 2xx or 4xx (business answers like "out of stock" or "unknown product" are 4xx) |
| `timeout` | no answer in 5 s |
| `unavailable` | could not connect, or the service answered 5xx |
| `error` | it answered, but not with JSON |

A bank decline is `ok` too: payments answers `200` with `"status": "declined"`.

### `dependency_up`

| service | dependency | Same check as |
| --- | --- | --- |
| orders | `mongo` | `/health` → `checks.mongo` |
| inventory | `postgres` | `/health` → `checks.postgres` |
| payments | `sqlite` | `/health` → `checks.sqlite` |

### Histogram buckets

The same buckets in all services, in seconds:

```
0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 7.5, 10, 15
```

Normal answers take about 20 ms. During failure #1 orders answers in about 5 s and payments
in about 10 s, so there are buckets right around 5 and 10.

## Business metrics

| Metric | Type | Labels | Service | Values |
| --- | --- | --- | --- | --- |
| `orders_total` | counter | `service, status` | orders | `status`: `paid`, `failed` |
| `payments_total` | counter | `service, result` | payments | `result`: `approved`, `declined`, `replayed` |
| `inventory_reservations_total` | counter | `service, result` | inventory | `result`: `reserved`, `out_of_stock` |
| `inventory_last_restock_timestamp_seconds` | gauge | `service` | inventory | Unix time of the last successful supplier delivery |

Why: they tell normal "bad news" from a failure. About 5% `declined` and some `out_of_stock`
are normal life of a shop, not an incident. And after a fix, `orders_total{status="paid"}`
growing again is the proof that the fix worked (outcome verification).

## Which failure shows where

| Failure | Main signal | Supporting signals |
| --- | --- | --- |
| #1 payments slow | duration of payments near 10 s, of orders near 5 s | `dependency_requests_total{target="payments", outcome="timeout"}` grows; orders `504` |
| #2 inventory-db down | `dependency_up{service="inventory", dependency="postgres"} == 0` | orders `502`, `outcome="unavailable"` for inventory; last restock gets old |
| #3 bad release | orders `500` share about 0.3 with `version="1.1"` | all `dependency_up == 1`, all dependency calls `ok`; `app_info` changed 1.0 → 1.1 |
| any service down | `up{job="..."} == 0` (built into Prometheus) | — |

## PromQL examples

Requests per second, by service:

```promql
sum by (service) (rate(http_requests_total[1m]))
```

Share of 5xx answers in the last minute, by service and version:

```promql
sum by (service, version) (rate(http_requests_total{status=~"5.."}[1m]))
  /
sum by (service, version) (rate(http_requests_total[1m]))
```

95% of answers are faster than (seconds):

```promql
histogram_quantile(0.95,
  sum by (service, le) (rate(http_request_duration_seconds_bucket[1m])))
```

Calls from orders that did not end well:

```promql
sum by (target, outcome) (rate(dependency_requests_total{outcome!="ok"}[1m]))
```

Seconds since the last supplier delivery:

```promql
time() - inventory_last_restock_timestamp_seconds
```

## Thresholds

To be filled on day 6, after checking each failure on the live shop:
"normal — less than X, failure — more than Y".

| Query | Normal | Failure |
| --- | --- | --- |
| share of 5xx (orders) | — | — |
| p95 duration (orders, payments) | — | — |
| `dependency_up` | 1 | 0 |
| `up` | 1 | 0 |
