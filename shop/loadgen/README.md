# loadgen

Load generator of the test shop: fake customers who keep buying.
It gives the Commander live traffic to watch. Without orders, "0% errors" means nothing.

Node.js, no packages (only the built-in `fetch`).

## What it does

1. At start it reads the catalog once: `GET /products` from inventory (tries again until it works).
2. Every 0.5–2 s (random) a new customer sends `POST /orders` to orders:
   a random `customerId` 1–100, a random product, `qty` 1 (80%) or 2 (20%).
3. It does **not** wait for the answer before the next customer, like real customers.
   So during a failure the traffic stays the same, and the errors are easy to see.
   Safety limit: not more than 50 orders waiting at once.
4. About 2% of requests are wrong on purpose: no `qty` (→ `400`) or a product
   that does not exist (→ `404`). The shop must answer them, not break.
5. Every 10 s it prints a report:

```
[loadgen] last 10s: 8 answers | 201:6 402:1 409:1 | avg 32 ms, max 78 ms | waiting now: 0
```

`no answer` = orders did not answer in 15 s, `cannot connect` = orders is down.

## What the failures look like in the report

| Failure | Report |
| --- | --- |
| #1 payments slow (`POST /chaos/slow` on payments) | many `504`, avg about 5000 ms, "waiting now" grows |
| #2 `docker stop inventory-db` | almost all `502`, answers stay fast |

## Settings

| Variable | Default | Meaning |
| --- | --- | --- |
| `ORDERS_URL` | `http://localhost:3000` | where orders is |
| `INVENTORY_URL` | `http://localhost:3001` | where to read the catalog |
| `MIN_DELAY_MS` / `MAX_DELAY_MS` | `500` / `2000` | pause between two customers |
| `BAD_REQUEST_RATE` | `0.02` | share of wrong requests |

## Run

It starts with the whole shop: `docker compose up --build`.

```bash
docker compose logs -f loadgen   # watch the reports
docker compose stop loadgen      # pause the traffic
docker compose start loadgen     # go on
```

On your computer, with the shop running: `npm start`.
