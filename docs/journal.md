# Journal

## 06.12.2026
- Read the LORM spec (SPEC.md v2.0.2) and the example policy.
- Designed the test shop: a sportswear store with no UI, only an API.
- First design had 4 services (warehouse, payments, accounts, delivery). After review it became 3:
  orders (Node.js + MongoDB) → inventory (Node.js + PostgreSQL) and payments (Python + SQLite).
- Picked 3 failures: payments slow, inventory database down, bad orders release.
- Decisions: orders → payments timeout is 5 s; each service has its own database.
- Created the Git repo with folders shop/, commander/, docs/ and wrote docs/Shop.md.
- Lesson: the shop is a "patient" for the Commander, not a real store. Delivery, accounts and UI
  add a lot of work but nothing to the demo. A failure must be visible in metrics and fixable by
  an action (restart, rollback); a code bug like "password is not saved" is not a good failure.

## 11.12.2026
- Orders service: Express + Mongoose, /health, POST /orders, GET /orders/:id, Dockerfile.
- Connected to MongoDB Atlas.
- Problem: Docker --env-file keeps quotes in values, so MONGO_URL="..." broke the connection. Fix: no quotes in .env.

## 12.12.2026
- Payments service: Python + FastAPI + SQLite. GET /health, POST /pay, Dockerfile.
  About 95% of payments are approved, about 5% are declined.
- Idempotency key: it is the primary key of the SQLite table. The same key again returns the
  first result ("replayed": true) and charges nothing. Same key with another order or amount → 409.
  Tested: 10 parallel requests with one key → exactly 1 row in the database.
- Chaos for failure #1: POST /chaos/slow makes every answer 10 s slower, POST /chaos/reset or a
  restart turns it off.
- Orders now pays for every order through payments, with a 5 s timeout.
  Answers: 201 paid, 402 bank declined, 504 payments too slow, 502 payments not reachable.
- Decisions: money is kept in cents (whole numbers, no rounding errors). A temporary price of
  49.90 is used until inventory gives real prices. A declined payment is 402, not 5xx: it is a
  normal answer, not a breakdown, so the Commander will not count it as an error.
- Containers find each other through a Docker network ("shop") by container name:
  orders calls http://payments:8000. Inside a container, localhost is the container itself.
- Bug found: with "qty": "2" (a string) the amount was lost. Fix: compute the amount after
  Mongoose turns the string into a number.
- Lesson: the HTTP status code is not in the response body. curl shows it with -i or -w.
- Checked in Docker with Atlas: order status "paid", 504 with chaos on.
