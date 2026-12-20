# Test Shop — Service Design

**Theme:** a sportswear store.

> The shop is not the product. It is the "patient" for the Incident Commander.
> Its job is to run, break in clear ways, and get fixed. The shop has no user
> interface, only an API. The "customer" is the load generator.

## 1. What happens when someone buys something

```
Load generator: POST /orders { customerId, productId, qty }
   → ORDERS gets the order and creates an idempotency key
       → INVENTORY: "reserve this item"      (no stock → order is rejected)
       → PAYMENTS: "charge money, here is the key"
                                              (payment failed → INVENTORY: "release the item")
   → ORDERS: "order placed" (or an error)
```

## 2. Services

| Service | Language | Storage | Job |
| --- | --- | --- | --- |
| **orders** | Node.js + Express | MongoDB | Main service: takes the order and calls the others |
| **inventory** | Node.js + Express | PostgreSQL | Keeps stock levels, reserves items |
| **payments** | Python (FastAPI) | SQLite (a file inside the container) | Fake payment system, remembers used keys |

How services call each other:

```
load-generator ──► orders ──┬──► inventory ──► inventory-db (Postgres)
                    │       └──► payments  ──► SQLite
                    └──► orders-db (MongoDB)
```

Total containers: 3 services + MongoDB + PostgreSQL + load generator = 6.

### Endpoints (minimum)

**orders**
- `POST /orders` — place an order
- `GET /orders/:id` — get one order
- `GET /health` — "I am alive" + status of what it depends on (MongoDB, inventory, payments)

**inventory**
- `GET /products` — list of products with stock
- `POST /reserve` — reserve `qty` of product `productId`
- `POST /release` — undo a reservation (if payment failed)
- `GET /health` — "I am alive" + is the database reachable

**payments**
- `POST /pay` — `{ orderId, amount, idempotencyKey }`; fake result: about 95% success, about 5% "bank declined"
- `GET /health`

## 3. Two engineering problems

### 3.1 Race for the last item

Two people buy the same item at the same time, and only 1 is left. Only one
of them should get it. The other one gets "out of stock".

Hint: checking the stock and lowering it must not be two separate queries
("read stock → if > 0, lower it"). A second buyer can slip in between them.
It must be **one atomic operation** in the database. Look up how to run
`UPDATE … WHERE stock >= qty` and check how many rows were changed.
How to test: the load generator sends 10 parallel purchases of an item with
stock 1.

### 3.2 Double charge (idempotency key)

`orders` creates a unique `idempotencyKey` (UUID) for every order.
`payments` remembers used keys. If the same key comes again, money is **not**
charged twice; payments returns the result of the first payment.
How to test: send the same `/pay` request twice.

## 4. Three failures

Each failure must be different in nature, so the Commander has something to
tell apart (L2) and something to suggest (L3).

| # | Failure | How to cause it | What you see (→ L1/L2) | How to fix it (→ L3/L4) |
| :-: | --- | --- | --- | --- |
| 1 | **Payments is slow / not answering** | `POST /chaos/slow` on payments (10 s delay) | Orders wait and fail on timeout; `payments /health` is alive but slow | Restart payments |
| 2 | **Inventory lost its database** | `docker stop inventory-db` | Errors in orders **and** inventory; `inventory /health` says "database unreachable" | Start the **database** again, not inventory |
| 3 | **Bad orders release** | Release `1.1` of the orders image (built with `BUG_MODE=1`) → about 30% of new orders get 500 | Errors only in orders, all dependencies are healthy | Roll back the release (a restart will **not** help) |

Why these three are good:

- **#2 is the main test for L2.** Everything turns red, but the cause is at the
  bottom of the chain. The Commander must see that inventory is a victim and
  the database is the real cause.
- **#3 is a fair trap.** If the system suggests "restart", the outcome check
  (§10 of the spec) shows the errors are still there. This leads straight to
  the demo of automatic level demotion.
- **#1 is a candidate for L5.** It can be undone, it can be checked (`/health`
  is fast again), and it happens often, so it can earn a policy.

## 5. What we do NOT build, on purpose

- A shop user interface (buttons, product cards) — not needed.
- Sign-up and user accounts — orders just carry a `customerId`.
- Delivery — adds nothing to LORM, but a lot of logic.

## 6. Possible extras (only if there is time left)

- **delivery** — a 4th service in a simple form (no stores, no transfers):
  `orders` calls it after payment. Adds one more link to the chain.
- **accounts** — checks that the `customerId` exists.

## 7. Decisions

- [x] inventory is written in **Node.js** (07.12.2026).
- [x] Timeout from orders to payments: **5 seconds** (shorter than the 10 s
      delay of failure #1, so that failure shows up as order timeouts).
- [x] Product list: 20 sportswear products, prices in ₪, five of them with
      stock 1–3 for the race test (`shop/inventory/db/init.sql`, 14.12.2026).
- [x] Inventory keeps a `reservations` table, so a repeated `/reserve` or
      `/release` never changes the stock twice (14.12.2026).
- [x] If the payment fails for any reason (declined, timeout, payments down),
      orders gives the items back. Simplification on purpose: after a timeout the
      money may have been taken, but failure #1 must not empty the stock (14.12.2026).
- [x] Inventory stock starts fresh on every `docker compose up` (no volume);
      orders in MongoDB are kept (14.12.2026).
- [x] Money is kept in whole agorot / cents everywhere (12.12.2026).
- [x] Supplier delivery: every 60 s inventory tops each product up to its
      starting stock, so the load generator never empties the shop (15.12.2026).
- [x] Load generator (`shop/loadgen`, Node.js): a new customer every 0.5–2 s,
      does not wait for answers, ~2% wrong requests (400 / 404), catalog from
      `GET /products` at start, report every 10 s (15.12.2026).
- [x] Failure #3: two real images, `shop-orders:1.0` (good) and `shop-orders:1.1`
      (bug baked in at build time). Restart keeps 1.1; only a rollback to 1.0 fixes it.
      orders `/health` stays green and shows `"version"` (16.12.2026).
- [x] How to cause, see and fix each failure: `docs/chaos.md` (16.12.2026).
- [x] Metric names and labels for all services: `docs/metrics.md` (18.12.2026).
- [x] orders metrics with `@prometheus-io/client`: `prom-client` is deprecated on npm and
      moved to the Prometheus team under this name, same API. The metrics code is copied into
      inventory, not shared: two services, about 100 lines, a shared folder would make the
      Docker builds harder (18.12.2026).
- [x] inventory metrics: same common code as orders, plus `dependency_up{postgres}`
      (`SELECT 1` at the moment Prometheus asks), reservations by result, time of the last
      delivery. `/health` shows `"version"` too (19.12.2026).
- [x] payments metrics with `prometheus_client`, same names as Node.js. The counter is the
      outer middleware, so it sees the 10 s chaos delay. A request the caller gave up on is
      counted as `499`, not as the `400` that FastAPI makes for a body it could not read
      (20.12.2026).
- [x] Prometheus in Docker Compose: `prom/prometheus:v3.17.0`, one job per service, read every
      5 s, no `depends_on` (a service that is down must show as `up == 0`), no data volume
      (tmpfs with mode 1777, because Prometheus runs as user `nobody`), port only on
      127.0.0.1 (20.12.2026).
- [x] Integration tests in `tests/` (node:test, against the running shop): own
      `TEST-…` products, load generator paused, failures #1 and #2 included (16.12.2026).

---

## Appendix. First version of the design (07.12.2026)

The original text, to show how the design changed (useful for
`docs/journal.md` and for the defense).

```
1. Warehouse manager (own database)
2. Payment service (no database needed)
3. Accounts service (own database)
4. Delivery handler (own database with available stores and their addresses; also uses the warehouse database through the warehouse manager)

1. The product card shows the stock level by calling the warehouse manager; the product is updated after every new purchase. The warehouse manager keeps stock levels in its database. If 2 people add the same item to their carts at the same time and only 1 is left, the first one to go to payment gets the item; the second one must lose the option to pay right away and see a message that the item is out of stock.
2. Payment service — called exactly once when the pay button is pressed. There must be no repeated payment request, and payment must never happen twice. To prevent this, a unique code can be created for each purchase that works only once.
3. Personal account service — a user cannot order without signing up and logging in.
4. Delivery service — if the user picks store pickup, the service asks the warehouse manager whether the store has the item; if the store does not have it but the warehouse does, the delivery service sends the item from the warehouse to that store. If the user picks home delivery, the delivery service checks stock with the warehouse manager and also checks that delivery to the given address is possible and the address is correct.

Possible failures:
1. The payment service does not send a payment success confirmation
2. The warehouse manager cannot connect to its database
3. The personal account service does not save the new password to the database

What changed and why:
- Added the orders service — without it, the browser would build the call chain, not the services.
- Delivery and accounts moved to extras — a lot of logic, little value for the Commander.
- The password failure was replaced: it is a code bug, it does not show in metrics, and a restart does not fix it.
- Payments got storage — idempotency keys have to be remembered somewhere.
```
