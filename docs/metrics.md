# Metrics

What each shop service shows on `GET /metrics`, so Prometheus can collect it.
This is level L1 (observation) of the Commander: numbers that can be compared with a threshold.

Agreed on 18.12.2026. Thresholds measured on the live shop on 21.12.2026.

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
| #1 payments slow | `dependency_requests_total{target="payments", outcome="timeout"}` grows | orders `504`, orders answers in about 5 s; `up{job="payments"} == 0` (see the trap below) |
| #2 inventory-db down | `dependency_up{service="inventory", dependency="postgres"} == 0` | orders `502`, `outcome="unavailable"` for inventory; last restock gets old |
| #3 bad release | orders `500` share about 0.3 with `version="1.1"` | all `dependency_up == 1`, all dependency calls `ok`; `app_info` changed 1.0 → 1.1 |
| payments down | `up{job="payments"} == 0` (built into Prometheus) | orders `502`, `outcome="unavailable"` for payments |

**Trap: slow payments looks like dead payments.** In failure #1 payments delays *every* answer
by 10 s, `/metrics` too. Prometheus waits only 5 s, so `up` becomes 0 and the durations of
payments disappear. "p95 of payments" never shows this failure. The difference is visible only
from the side of orders: `timeout` = slow, `unavailable` = down.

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

Measured on the live shop on 21.12.2026: each failure was caused, watched for 1.5–2.5 minutes, fixed,
and watched for 2 more minutes. "Normal" is about 14 hours of data before that.

### Rules for every check

1. **Window: 1 minute.** The shop has about 0.75 requests per second, so about 45 per window.
2. **Alarm = 3 checks in a row** over the threshold, one check every 5 s.
3. **Not enough traffic is not "normal".** The share of 5xx counts only with **30 or more requests**
   in the window. Fewer than 30, or no row at all = state "no data", look at `up` first.
4. **0 errors is written as 0.** Prometheus gives an empty answer if a service never had a 5xx.
   `or 0 * ...` in the query turns it into 0, but only when there is traffic.

Why 30: when the Mac wakes up, orders loses MongoDB for a moment and answers a few `503`.
There is almost no traffic in the window yet, so 3 errors looked like 20–75%, for about 50 s.
"3 in a row" does not stop this, because one error stays in the window for a minute.
Checked on the same history: 16 false alarms without the limit, 4 with 20 requests, **0 with 30**.

### Queries

**Q1. Share of 5xx**, by service and version (the general "something is wrong"):

```promql
(
  (
    sum by (service, version) (rate(http_requests_total{status=~"5.."}[1m]))
    or
    0 * sum by (service, version) (rate(http_requests_total[1m]))
  )
  /
  (sum by (service, version) (rate(http_requests_total[1m])) > 0)
)
and
(sum by (service, version) (increase(http_requests_total[1m])) >= 30)
```

**Q2. Share of `500` only**: the same query with `status="500"`. Only a bug in the code gives
`500`; broken dependencies give `502`, `503`, `504`.

```promql
(
  (
    sum by (service, version) (rate(http_requests_total{status="500"}[1m]))
    or
    0 * sum by (service, version) (rate(http_requests_total[1m]))
  )
  /
  (sum by (service, version) (rate(http_requests_total[1m])) > 0)
)
and
(sum by (service, version) (increase(http_requests_total[1m])) >= 30)
```

**Q3. Share of calls from orders that ended with a timeout**, by target:

```promql
(
  sum by (target) (rate(dependency_requests_total{outcome="timeout"}[1m]))
  or
  0 * sum by (target) (rate(dependency_requests_total[1m]))
)
/
(sum by (target) (rate(dependency_requests_total[1m])) > 0)
```

**Q4. Share of calls from orders that ended as unavailable**, by target:

```promql
(
  sum by (target) (rate(dependency_requests_total{outcome="unavailable"}[1m]))
  or
  0 * sum by (target) (rate(dependency_requests_total[1m]))
)
/
(sum by (target) (rate(dependency_requests_total[1m])) > 0)
```

**Q5. Own database:** `dependency_up`. **Q6. Service answers Prometheus:** `up`.

**Q7. p95 duration of orders**, in seconds:

```promql
histogram_quantile(0.95,
  sum by (service, le) (rate(http_request_duration_seconds_bucket{service="orders"}[1m])))
```

### Numbers

"Alarm" = seconds from the failure to the third bad check. "Quiet" = seconds from the fix until
the query is back under the threshold. One run per failure, so read them as ±5 s or more.

| Query | Normal | Alarm if | Failure: value | Alarm | Quiet |
| --- | --- | --- | --- | --- | --- |
| Q1 share of 5xx | 0 | > 0.1 | #1: 1.0; #2: 1.0 (orders and inventory); #3: about 0.3; payments down: 0.98 | 20–27 s (#3: 62 s) | 50–59 s (#3: 22 s) |
| Q2 share of `500` | 0 | > 0.1 | #3: about 0.3, `version="1.1"` | 62 s | 22 s |
| Q3 timeouts | 0 | > 0.1 | #1: 1.0, `target="payments"` | 24 s | 54 s |
| Q4 unavailable | 0 | > 0.1 | #2: 1.0, `target="inventory"`; payments down: 1.0, `target="payments"` | 20–22 s | 52–55 s |
| Q5 `dependency_up` | 1 | == 0 | #2: 0, `postgres` | 17 s | 7 s |
| Q6 `up` | 1 | == 0 | #1 **and** payments down: 0 | 14–15 s | 5–9 s |
| Q7 p95 of orders | 0.04 s, short jumps up to 0.8 s | > 1 s | #1: 7.4 s | 24 s | 59 s |

- #3 is the slowest to notice: a new version starts with an empty window and needs about 40 s
  to collect 30 requests. After the rollback the row of `1.1` drops below 30 requests and
  disappears, so it goes quiet earlier than the last error leaves the window.
- Q7 shows 7.4 s, but the real answer time is about 5 s: Prometheus only knows "between 5 and
  7.5 s" (the bucket) and guesses inside it.
- `up{job="orders"}` is 0 for one check during a release (orders restarts). One check is not an alarm.
- Time since the last restock is not used for alarms: it jumps after the computer sleeps.

### From queries to the cause

Every failure raises Q1 for orders, so Q1 only says "there is an incident". The others say which one:

| Failure | Q2 `500` | Q3 timeout | Q4 unavailable | Q5 database | Q6 `up` |
| --- | :-: | :-: | :-: | :-: | :-: |
| #1 payments slow | – | **payments** | – | – | payments |
| #2 inventory-db down | – | – | **inventory** | **postgres** | – |
| #3 bad release | **orders 1.1** | – | – | – | – |
| payments down | – | – | **payments** | – | **payments** |

### Is it fixed?

A fix is confirmed when all three are true:

1. the queries of this failure are quiet for 3 checks in a row;
2. Q1 has a row for orders again (30 or more requests) and it is under 0.1: "no data" is not a success;
3. orders are paid: `sum(rate(orders_total{status="paid"}[1m])) > 0` (normal about 0.64).
   In #3 it stays above 0 (about 0.5) even when broken, so it never proves a fix alone.

Wait **at least 75 s** after the fix before the verdict: the errors from before the fix stay in the
1-minute window. Checking earlier would call a good fix a failure.
