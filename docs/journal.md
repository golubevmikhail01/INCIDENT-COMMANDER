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

## 12.12.2026, part 2
- docker-compose.yml in the project root: the whole shop starts with one command,
  docker compose up --build. Containers: orders-db (MongoDB 8.0), payments, orders.
- MongoDB moved from Atlas to a container. Reason: the demo must not depend on the internet.
  Data is kept in a Docker volume, so orders survive docker compose down / up.
  The port is open only on 127.0.0.1, so I can look at the data in Compass.
- Every container has a health check, so docker compose ps shows healthy / unhealthy.
  orders starts only after orders-db and payments are healthy.
- Fixed container names (orders, payments, orders-db): the Commander will restart and stop
  containers by name.
- restart: unless-stopped: a crashed container comes back by itself, a container stopped by hand
  stays stopped (needed for failure #2, docker stop inventory-db).
- Checked: order is "paid" and saved in the MongoDB container; chaos on → 504 after 5 s;
  docker restart payments removes the delay; with chaos on, payments becomes "unhealthy"
  after about 30 s. Docker does not restart it by itself: that is the Commander's job.
- Lesson: compose creates the network itself, and service names work as host names,
  so "docker network create" and long "docker run" commands are not needed any more.

## 14.12.2026
- Inventory service: Node.js + Express + PostgreSQL. GET /products, POST /reserve, POST /release,
  GET /health, Dockerfile. 20 sportswear products from my list, prices in agorot (54900 = 549 ₪).
- Race for the last item: checking and lowering the stock is one query,
  UPDATE ... WHERE stock >= qty. If no row changed, the item is out of stock.
  The table also has CHECK (stock >= 0), so a negative stock is impossible.
  Tested: 10 parallel orders of an item with stock 1 → one 201, nine 409.
- Reservations table (key: orderId), saved in the same transaction as the stock change.
  A repeated /reserve or /release does not change the stock twice.
- Orders now: save order → reserve in inventory → pay → "paid". The price comes from inventory.
  If the payment fails for any reason, the items go back to the stock.
  New answers: 404 no such product, 409 out of stock.
- Shared code for "POST JSON with a 5 s timeout" moved to orders/src/http.js
  (used by the payments and inventory clients).
- Decisions: give the items back even after a payments timeout (simplification, so failure #1
  does not empty the stock); inventory stock starts fresh on every docker compose up (no volume),
  orders in MongoDB are kept; the database password is in .env in the project root.
- Checked failure #2: docker stop inventory-db → inventory /health 503 "postgres: down",
  orders answer 502, but orders /health is still 200. docker start inventory-db → all works again.
- Problem: MongoDB and PostgreSQL images made a new empty Docker volume on every start.
  Fix: tmpfs for the folders we do not use (/data/configdb, /var/lib/postgresql/data).
- Lesson: the database must do "check and change" in one step. Two steps in the code
  (read the stock, then lower it) let a second buyer slip in between.

## 15.12.2026
- Load generator (shop/loadgen): Node.js, no packages, its own container in compose.
  Reads the catalog once (GET /products), then a new customer every 0.5–2 s sends POST /orders:
  customerId 1–100, qty 1 (80%) or 2 (20%), about 2% wrong requests (400 / 404).
- It does not wait for the answer before the next customer, like real customers. So during a
  failure the traffic stays the same and the errors are easy to see. Safety limit: 50 waiting orders.
- Report every 10 s: answers by status code, average and max time, orders still waiting.
- Supplier delivery in inventory: every 60 s each product is topped up to its starting stock
  (new column restock_to) with one UPDATE. Without it the shop would be empty in ~2 minutes and
  every order would get 409. Items with stock 1–3 still run out between deliveries.
  If the database is down, the delivery is skipped and logged.
- Checked: normal traffic ~0.8 orders/s, mostly 201 with some 402 and 409.
  Failure #1 (chaos slow) → the report is full of 504, avg ~5000 ms.
  Failure #2 (docker stop inventory-db) → almost all 502, the delivery is skipped.
- Pause the traffic: docker compose stop loadgen; go on: docker compose start loadgen.
- Done so far: 3 services, 3 databases, load generator, failures #1 and #2 work.
- Lesson: a load generator that waits for each answer hides a slow service: during failure #1 it
  would send one order every 6 s and the problem would look like "few customers", not "errors".

## 16.12.2026
- Failure #3 "bad release of orders": two real images, shop-orders:1.0 (good) and
  shop-orders:1.1 (bad). The version and the bug switch are baked into the image as build args,
  so a restart starts the same bad code. In 1.1 about 30% of new orders fail with 500.
- The bug fires at the very start of POST /orders, before anything is saved or reserved,
  so failed orders leave nothing in the databases (checked: 0 orders stuck in "created").
- orders /health stays green on purpose, like a real bug in the code, but now shows "version".
  The version is also in the first log line.
- Release: ORDERS_VERSION=1.1 ORDERS_BUG_MODE=1 docker compose up -d --build orders.
  Rollback: docker compose up -d orders (1.0 is the default).
- Checked with live traffic: release 1.1 → 500s in every loadgen report; docker restart orders →
  still 1.1, still 500s, Docker says "healthy"; rollback → version 1.0, no more 500s.
- Wrote docs/chaos.md: how to cause, see and fix all three failures, and how to tell them apart
  (504 / 502 / 500, answer time, which /health is red, orders version).
- Renamed src/release.js to src/version.js, so it is not confused with release() that gives
  items back to the stock.
- All 3 failures work and are described.
- Lesson: "restart" and "rollback" are different fixes. A restart runs the same image again;
  only a different image changes the code. This is the trap the Commander must not fall into.

## 16.12.2026, part 2
- Integration tests in tests/: Node.js built-in test runner (node:test), no packages, no mocks.
  They call the real running shop. Run: docker compose up -d, then cd tests && npm test (~8 s).
- 12 tests: health of all services; race for the last item (10 parallel /reserve, stock 1 →
  exactly one 201); repeated /reserve and /release; payment idempotency (same key twice, and
  10 parallel payments with one key → one real payment); full order with the price from
  inventory; out of stock 409; wrong requests 400 / 404 / 422; failures #1 (504, items given
  back) and #2 (inventory 503, orders 502, data kept after docker start).
- Isolation: the tests add their own TEST-… products straight into PostgreSQL (docker exec psql),
  with no supplier delivery, and remove them at the end. The load generator is paused during
  the tests and started again after. Failures are always undone at the end, even after a crash.
- The fake bank declines ~5% of payments, so the order test accepts 201 or 402 and checks
  the right result for each (paid and stock lower, or failed and stock back).
- Checked: 4 runs in a row, 12/12 each time, no test rows left; clear error and exit code 1
  when the shop is not running.
- Failure #3 is not in the tests: it needs a new image build (see docs/chaos.md).
- Lesson: tests against a live system must control everything that can change the data at the
  same time (load generator, supplier delivery, random bank declines), or they fail at random.

## 18.12.2026
- Learned how Prometheus works: it comes to every service by itself (pull) and reads
  GET /metrics every few seconds, then keeps the numbers with their time (time series).
- Metric types: counter (only grows: requests, errors), gauge (up and down: "database is
  reachable"), histogram (answer times in buckets, gives "95% of answers are faster than X").
- PromQL basics: rate() turns a counter into "per second", sum by (...) adds up the labels we
  do not need, histogram_quantile() reads the buckets. Main query: share of 5xx in the last minute.
- Wrote docs/metrics.md (RED: Rate, Errors, Duration). Same names and labels in all three
  services: http_requests_total, http_request_duration_seconds, dependency_requests_total,
  dependency_up, app_info. Business metrics: orders_total, payments_total,
  inventory_reservations_total, inventory_last_restock_timestamp_seconds.
- Decisions: "version" is a label on request metrics, so the Commander can ask "error rate of
  version 1.1" directly; route is the path template (/orders/:id), not the real path;
  /metrics and /health are not counted; same histogram buckets everywhere, with 5 and 10 s
  for failure #1. Thresholds come later, after checking each failure on the live shop.
- Lesson: /health checks the conditions for work (process alive, database connected), metrics
  show the result of the work. A bug in the code breaks the result and not the conditions,
  so failure #3 is visible only in metrics.

## 18.12.2026, part 2
- orders shows metrics on GET /metrics (src/metrics.js): http_requests_total,
  http_request_duration_seconds, dependency_requests_total, dependency_up{mongo}, app_info,
  orders_total, plus the standard Node.js process metrics (memory, CPU, event loop).
- Library: npm says prom-client is deprecated and moved to the Prometheus team as
  @prometheus-io/client, same API. Tested our code with it first, then switched.
- Requests are counted in one middleware on res "finish": only then Express knows the route
  and the status. route is the template (/orders/:id), never the real id.
- All calls to inventory and payments go through postJson, so dependency_requests_total
  (ok / timeout / unavailable / error) is counted in one place.
- dependency_up uses collect(): the value is read at the moment Prometheus asks.
- /metrics is before the logger, so Prometheus calls do not fill the log; /metrics and
  /health are not counted.
- Checked on the live shop: #1 → 504 and payments "timeout", answers in the 5–7.5 s bucket;
  #2 → 502 and inventory "unavailable"; #3 → version="1.1" with status 500, app_info 1.1;
  MongoDB stopped → dependency_up 0. Tests still 12/12.
- Bugs found by the live check: after a 500 the route was "/" instead of "/orders" (Express
  forgets the router path when an error leaves the router) → mountedAt('/orders') keeps it;
  a body that is not JSON was not counted → the counter now runs before express.json.
- Lesson: check metrics in every failure, not only in normal traffic. Both bugs were
  invisible while everything worked.

## 19.12.2026
- inventory shows metrics on GET /metrics: the same request metrics as orders, plus
  dependency_up{postgres}, inventory_reservations_total (reserved / out_of_stock) and
  inventory_last_restock_timestamp_seconds.
- The common part of src/metrics.js is a copy of the orders file; only the service name differs.
  Copy, not a shared folder: two services, simple Docker builds. Both files must change together.
- dependency_up{postgres} runs SELECT 1 in an async collect(), at the moment Prometheus asks.
  orders does not need this: it already knows the MongoDB state.
- Only new reservations (201) are counted; the same orderId again is not.
  The delivery time is set when the supplier query reached the database.
- inventory got src/version.js and APP_VERSION in the Dockerfile: /health and the metrics show
  version 1.0, like orders.
- Fixed in both copies: a router mounted at "/" has an empty mount path, so an unknown path was
  route="" instead of "other".
- Checked failure #2: dependency_up{postgres} 0 at once, 503 answers grow, the delivery time
  stops moving, /metrics still answers in ~20 ms. After docker start: 1 again. Tests 12/12.

## 20.12.2026
- payments shows metrics on GET /metrics with prometheus_client (Python): http_requests_total,
  http_request_duration_seconds, dependency_up{sqlite}, app_info, payments_total
  (approved / declined / replayed), plus the standard Python process metrics.
- Same names, labels and buckets as orders and inventory. Differences of the Python library:
  no default labels, so service="payments" is written in every metric; the extra "_created"
  series are turned off; numbers look like 33.0 instead of 33 (the same for Prometheus).
- dependency_up uses set_function(): like collect() in Node.js, read when Prometheus asks.
- Middleware order matters: in FastAPI the middleware added last is the outer one. The counter
  is added after slow_down, so it sees the whole 10 s chaos delay.
- Checked failure #1: payments answers land in the 10–15 s bucket, orders shows 504 and
  "timeout". Tests 12/12.
- Found during the check: 100 answers "400" that nobody sent. orders gives up after 5 s,
  payments wakes up after 10 s and FastAPI cannot read the body of a gone client, so it makes
  a 400. Proved it with curl -m 2 against a 4 s delay. Now such a request is counted as 499
  "client closed request" (nginx code), a real bad body is still 422.
- Lesson: a wrong status in the metrics is worse than no metric: the Commander would think
  somebody sends bad requests, while in fact payments is slow.

## 20.12.2026, part 2
- Prometheus runs in Docker Compose: prom/prometheus:v3.17.0, port only on 127.0.0.1:9090,
  config in prometheus/prometheus.yml (checked with promtool: valid).
- It reads /metrics of orders, inventory and payments every 5 s, one job per service, so
  up{job="payments"} == 0 reads as "payments does not answer at all".
- No depends_on on purpose: a service that is down must be seen as up == 0, Prometheus must not
  wait for it. No data volume: every "up" starts with empty history.
- First start failed with "permission denied": Prometheus runs as user nobody, and the tmpfs
  folder belonged to root. Fixed with tmpfs mode 1777.
- Checked: all 3 targets up (scrape 5–15 ms); requests per second, p95 and dependency_up
  work through the HTTP API (/api/v1/query); docker stop payments → up 0 within one scrape,
  start → 1 again in 4 s; down/up leaves no unused volumes. Tests 12/12.
- Noticed: "share of 5xx" returns no row for payments at all, because it never had a 5xx.
  An empty answer is not 0; the Commander must tell them apart. To solve with the queries
  and thresholds.

## 21.12.2026
- Queries and thresholds for every failure are in docs/metrics.md: 7 queries (share of 5xx,
  share of 500, timeouts and "unavailable" from orders, dependency_up, up, p95 of orders),
  a table "which queries light up → which failure", and when a fix counts as confirmed.
- Rules: 1-minute window, alarm after 3 checks in a row (one check every 5 s), an empty answer
  is 0 only when there is traffic, and the share of 5xx counts only with 30+ requests in the window.
- Checked on the live shop: caused failures #1, #2, #3 and "payments down" one by one, then
  fixed them. Each failure was noticed in 17–62 s, and the queries went quiet 5–59 s after the
  fix. Normal values come from about 14 hours of history. Tests 12/12.
- Surprise 1: slow payments looks like dead payments. It delays /metrics too, Prometheus gives
  up after 5 s, so up == 0 and its durations disappear. Only orders tells them apart:
  timeout = slow, unavailable = down.
- Surprise 2: when the Mac wakes up, orders loses MongoDB for a moment and answers a few 503.
  With little traffic in the window this looked like 20–75% errors. "3 in a row" did not help;
  the limit of 30 requests did: 16 false alarms on the history before, 0 after.
- Lesson: a fix must be checked not earlier than 75 s after it, otherwise old errors in the
  window make a good fix look failed.

## 25.12.2026
- chaos.sh: short buttons to break the shop and to put it back. slow-payments, stop-inventory-db,
  bad-release, stop-payments, heal, status. Works from any folder. For people (tests, demo);
  the Commander does not use it.
- heal fixes everything at once and is safe to run again: restarts payments (not /chaos/reset,
  the same fix the Commander will use), starts stopped containers, rolls orders back to 1.0,
  unpauses loadgen, and waits until all services are healthy (docker compose up --wait).
  It ignores ORDERS_VERSION set in the shell, so it always goes back to 1.0.
- status shows the containers and /health of every service with a 3 s limit, so slow payments
  is shown as "no answer in 3 s".
- Checked every button on the live shop: bad-release gives version 1.1 and 9 of 30 orders with 500;
  heal works even with payments stopped, loadgen paused and ORDERS_VERSION=1.1 in the shell. Tests 12/12.
- Found: "docker compose up --build orders" also rebuilds inventory and payments (orders depends
  on them). Added --no-deps: the bad release touches only orders, about 7 s.
- The first bad-release took 3.5 minutes: a first build after some days. Before the demo,
  press every button once.
- docs/chaos.md starts with the buttons now; CLAUDE.md lists chaos.sh.

## 25.12.2026, summary
Covers 16.12–25.12.2026.

Done:
- The shop has all three failures (#1 slow payments, #2 inventory database down, #3 bad release
  of orders), described in docs/chaos.md, and buttons for them in chaos.sh.
- Integration tests: 12 tests against the running shop, failures #1 and #2 included.
- Metrics on /metrics in all three services, same names and labels in Node.js and Python
  (docs/metrics.md): requests, errors, durations, dependency_up, app_info with version,
  calls from orders by outcome, business counters.
- Prometheus in Docker Compose reads all services every 5 s.
- Queries and thresholds for every failure, measured on the live shop: each failure is noticed
  in 17–62 s, and a table tells the three failures apart.
- So level L1 (observation) has everything it needs: the Commander only has to ask these queries.

Learned:
- A wrong number in the metrics is worse than no number (the false 400 in payments, now 499).
- Slow payments looks like dead payments to Prometheus; only the side of orders tells them apart.
- With little traffic a few errors look like a big share; a minimum of 30 requests stops false alarms.
- A fix can be judged only after the old errors leave the window (75 s).

Plan: this part was planned for 13–19.12, so it ended about 6 days late. There is a buffer in January.

Next: the skeleton of the whole Commander chain on one failure: read the queries from Prometheus,
open an incident, explain it, suggest a fix, run it after approval, check the result, write the audit log.
