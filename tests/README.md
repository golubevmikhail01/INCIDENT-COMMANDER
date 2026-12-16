# tests

Integration tests for the test shop. They call the real running services,
no mocks. Node.js built-in test runner (`node:test`), no packages.

## Run

```bash
docker compose up -d     # from the project root: the shop must be running
cd tests
npm test
```

About 8 seconds, 12 tests. Exit code `0` = all passed.

## What is tested

| Area | Test |
| --- | --- |
| health | all three services answer `200`, orders shows its `version` |
| inventory | **race for the last item**: 10 parallel `/reserve`, stock 1 → exactly one `201`, nine `409` |
| inventory | the same `/reserve` twice changes the stock once; `/release` gives items back once |
| inventory | unknown product `404`, `qty: 0` → `400`, unknown reservation `404` |
| payments | the same idempotency key twice → one payment, the second is a replay; another amount → `409` |
| payments | 10 parallel payments with one key → exactly one real payment |
| payments | bad body → `422` |
| orders | an order goes through: `201` paid with the price from inventory (or `402` and items given back) |
| orders | out of stock → `409`, nothing taken |
| orders | no `qty` → `400`, unknown product → `404`, not JSON → `400`, bad id → `400` |
| failure #1 | payments slow → orders `504` after about 5 s, items given back |
| failure #2 | `docker stop inventory-db` → inventory `503`, orders `502`; after start all works, data kept |

Failure #3 (bad release) is not tested here: it needs a new image build. See `docs/chaos.md`.

## How the tests stay independent

- **Own products.** Before the tests, `TEST-…` products are added straight into the
  inventory database (`docker exec inventory-db psql …`). The supplier never restocks them
  (`restock_to = 0`), and the load generator does not know them (it reads the catalog only
  at start). After the tests they are removed.
- **Load generator paused.** If `loadgen` is running, the tests stop it and start it again at
  the end. If it was stopped before, it stays stopped.
- **Failures undone.** At the end the tests always call `/chaos/reset` and start
  `inventory-db`, even if a test stopped halfway.
- **Random bank declines.** The fake bank declines about 5% of payments, so the order test
  accepts both `201` and `402` and checks the right result for each.

The tests need Docker on the same computer (for `docker exec` / `stop` / `start`).
