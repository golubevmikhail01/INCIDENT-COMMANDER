# Chaos: the three failures

How to break the shop on purpose, what you see, and how to fix it.
This is the base for the Commander: "what you see" becomes diagnosis rules (L1/L2),
"how to fix" becomes recommendations and actions (L3/L4/L5).

All commands run from the project root, with the shop running (`docker compose up -d`).
Watch the traffic in another tab: `docker compose logs -f loadgen`.

## Buttons

The short way: `./chaos.sh <button>` (works from any folder). It is for people: tests and the demo.
The Commander does not use it, it must find and fix the failure by itself.

| Button | What it does |
| --- | --- |
| `./chaos.sh slow-payments` | failure #1 |
| `./chaos.sh stop-inventory-db` | failure #2 |
| `./chaos.sh bad-release` | failure #3 (builds and restarts only orders, about 10 s) |
| `./chaos.sh stop-payments` | payments stopped completely (no number: not one of the three, but measured in metrics.md) |
| `./chaos.sh heal` | puts everything back: restarts payments, starts stopped containers, rolls orders back to `1.0`, unpauses loadgen; waits until all are healthy |
| `./chaos.sh status` | containers, and `/health` of every service (3 s limit, so slow payments shows "no answer in 3 s") |

`heal` fixes everything at once and is safe to run again. It removes the delay of payments with a
restart, not with `/chaos/reset`: the same fix the Commander will use.
`heal` ignores `ORDERS_VERSION` set in your shell, so it always goes back to `1.0`.

The long commands below say what each button does inside.

| # | Failure | Cause it | Fix | Restart helps? |
| :-: | --- | --- | --- | :-: |
| 1 | payments is slow | `curl -X POST localhost:8000/chaos/slow` | `docker restart payments` | yes |
| 2 | inventory lost its database | `docker stop inventory-db` | `docker start inventory-db` | only the **database** |
| 3 | bad release of orders | `ORDERS_VERSION=1.1 ORDERS_BUG_MODE=1 docker compose up -d --build orders` | `docker compose up -d orders` (rollback to 1.0) | **no** |

## 1. payments is slow

Every answer of payments waits 10 s. orders waits only 5 s, then gives up.

**What you see:**
- loadgen report: almost all `504`, avg about 5000 ms, "waiting now" grows;
- orders log: `[payments] payments did not answer in 5 s`;
- `curl localhost:8000/health` answers `200`, but after 10 s;
- `docker compose ps`: payments becomes `unhealthy` after about 30 s;
- inventory and both databases are fine. Items go back to the stock after each failed payment.

**Fix:** `docker restart payments`. The delay lives only in memory, so a restart removes it.
(`curl -X POST localhost:8000/chaos/reset` also works, but that is "cheating": a real
slow service has no such switch.)

**Why this failure:** a fix that can be undone and checked (`/health` is fast again),
and it happens often → a good candidate for L5 (a written policy).

## 2. inventory lost its database

PostgreSQL of inventory is stopped. inventory itself keeps running.

**What you see:**
- loadgen report: almost all `502`, answers stay fast (about 20 ms);
- orders log: `[inventory] inventory answered 503 ...`;
- `curl localhost:3001/health` → `503`, `"postgres": "down"`;
- `curl localhost:3000/health` → `200`: orders itself is fine;
- inventory log: `[restock] skipped, database unavailable`.

**Fix:** `docker start inventory-db`. Data is kept (stop / start does not delete it).
Restarting **inventory** does not help: the cause is one step lower, in the database.

**Why this failure:** the main test for L2. Errors show up in orders and inventory,
but both are victims; the real cause is at the bottom of the chain.

## 3. bad release of orders

A new image of orders, version `1.1`, has a bug: about 30% of new orders fail with `500`.
The version and the bug are baked into the image, so a restart starts the same bad code.

**What you see:**
- loadgen report: about 30% `500`, the rest normal; answers stay fast;
- orders log: `Error: simulated bug in release 1.1` with a stack trace;
- `curl localhost:3000/health` → `200` with `"version": "1.1"`. Health is green on purpose,
  like a real bug in the code: the service and its database are fine;
- `docker compose ps`: orders stays `healthy`;
- inventory, payments and both databases are fine.

**Fix:** roll back to `1.0`: `docker compose up -d orders`.
`/health` shows `"version": "1.0"` again, and the `500` stop.

**Restart does not help:** `docker restart orders` keeps image `1.1`, the errors stay.
This is the trap for the Commander: if it suggests "restart", the outcome check shows
the errors are still there → the action failed → its level goes down (auto-demotion).

**Why this failure:** a rollback is undoable but risky, so it stays at L4 (a human
approves every time). And the only signal is the error rate, not `/health`.

Careful: any `docker compose up -d` without `ORDERS_VERSION=1.1` also rolls orders back
to `1.0`, because `1.0` is the default.

## How to tell them apart

| | #1 payments slow | #2 inventory-db down | #3 bad release |
| --- | --- | --- | --- |
| Main error in orders | `504` | `502` | `500` |
| Answer time | about 5 s | fast | fast |
| Red `/health` | payments slow | inventory `503` | none |
| Healthy dependencies | inventory, dbs | payments, orders-db | all |
| orders `version` | 1.0 | 1.0 | **1.1** |
