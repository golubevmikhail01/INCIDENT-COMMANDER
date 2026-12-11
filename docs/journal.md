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
