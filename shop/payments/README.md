# payments

Fake bank of the test shop. Python + FastAPI, SQLite.

- About 95% of payments are approved, about 5% are declined (`DECLINE_RATE`, default `0.05`).
- Every payment has an **idempotency key**. The same key again = no new charge,
  the answer of the first payment comes back with `"replayed": true`.
- The key is the primary key of the SQLite table, so even two requests at the
  same moment cannot save it twice.

## Endpoints

| Method | Path | What it does |
| --- | --- | --- |
| `GET` | `/health` | `200` = all good, `503` = SQLite does not work |
| `POST` | `/pay` | Body: `{ "orderId": "abc", "amount": 4990, "idempotencyKey": "uuid" }` → `200` + `"status": "approved"` or `"declined"` |
| `POST` | `/chaos/slow` | Failure #1: every request waits 10 s. Body `{ "seconds": 3 }` is optional |
| `POST` | `/chaos/reset` | Turn the delay off. A restart of the service also turns it off |

`amount` is in cents, a whole number (`4990` = 49.90). Whole numbers have no
rounding problems like `0.1 + 0.2`.

Other answers of `/pay`:
- `409` — the key was already used for a different order or amount (a bug in the caller);
- `422` — bad body (for example, `amount` is not a positive whole number).

## Metrics

`GET /metrics` shows the metrics for Prometheus (`curl localhost:8000/metrics`).
Names and labels: `docs/metrics.md`, the same as in orders and inventory.
Code: `app/metrics.py`, library `prometheus_client`.

| Metric | What it counts |
| --- | --- |
| `http_requests_total` | answers by version, method, route, status |
| `http_request_duration_seconds` | how long the answers took (histogram) |
| `dependency_up{dependency="sqlite"}` | SQLite reachable: 1 or 0 |
| `app_info` | running version (always 1) |
| `payments_total` | payments by result: `approved`, `declined`, `replayed` |

Plus the standard Python process metrics. Calls to `/metrics` and `/health` are not counted.

The counting middleware is added **after** `slow_down` in `main.py`. In FastAPI the middleware
added last is the outer one, so the count sees the whole time, also the 10 s chaos delay.

Status `499`: the caller gave up before the answer. In failure #1 orders waits only 5 s, so
most payments end as `499` with a duration of about 10 s.

## Run on your computer

```bash
python3 -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
uvicorn app.main:app --reload --port 8000   # --reload restarts on every code change
```

Docs made by FastAPI: http://localhost:8000/docs

The SQLite file is `payments.sqlite` in this folder (`DB_PATH` changes it).

## Run in Docker

The easy way is the whole shop at once, from the project root:

```bash
docker compose up --build
```

The SQLite file lives inside the container, so it is gone after the container
is removed. That is fine for a fake bank.

With `/chaos/slow` on, `/health` takes 10 s, longer than the 5 s limit of the
Docker health check, so after about 30 s `docker compose ps` shows payments as
`unhealthy`. Docker does not restart it by itself: fixing it is the
Commander's job.

## Try it

```bash
curl localhost:8000/health
curl -X POST localhost:8000/pay -H 'content-type: application/json' \
  -d '{"orderId":"o1","amount":4990,"idempotencyKey":"k1"}'
# Same command again → "replayed": true, no second charge
curl -X POST localhost:8000/chaos/slow
curl localhost:8000/health        # now takes 10 s
curl -X POST localhost:8000/chaos/reset
```
