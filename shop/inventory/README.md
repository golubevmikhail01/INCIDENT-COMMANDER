# inventory

Stock of the test shop. Node.js + Express, PostgreSQL.
Keeps products, prices and stock, and reserves items for orders.

## Endpoints

| Method | Path | What it does |
| --- | --- | --- |
| `GET` | `/health` | `200` = all good, `503` = PostgreSQL cannot be reached |
| `GET` | `/products` | All products with `price` (agorot) and `stock` |
| `POST` | `/reserve` | Body: `{ "orderId": "abc", "productId": "1004", "qty": 2 }` → see below |
| `POST` | `/release` | Body: `{ "orderId": "abc" }` → give the items back |

Answers of `/reserve`:
- `201` — reserved, the answer has `price` and `stockLeft`;
- `200` — the same request again (`"replayed": true`), the stock does not change;
- `404` — no such product;
- `409` — out of stock, or the `orderId` was already used for a different reservation;
- `400` — bad body; `503` — the database is down.

Answers of `/release`: `200` with `"released": true`, or `"released": false` if
it was released before (nothing changes); `404` if there is no reservation.

## How the race for the last item is solved

Two buyers want the last item at the same moment. Checking the stock and
lowering it is **one** query, so the database lets only one of them through:

```sql
UPDATE products SET stock = stock - $2
WHERE id = $1 AND stock >= $2
```

If no row was changed, the item is out of stock. On top of that, `stock` has
`CHECK (stock >= 0)`, so a negative stock is impossible even with a bug in the code.

Tested: 10 parallel orders of a product with stock 1 → one `201`, nine `409`.

## Reservations

Every reservation is a row in the `reservations` table (key: `orderId`). It is
saved in the same transaction as the stock change, so both happen or neither.
Because of this row, a repeated `/reserve` or `/release` cannot change the stock twice.

## Supplier delivery

Every 60 s each product is topped up to its starting stock (column `restock_to`),
with one query: `UPDATE products SET stock = restock_to WHERE stock < restock_to`.
Without it, the load generator would empty the stock in a few minutes.
Products with stock 1–3 still run out between deliveries, so the race for the
last item keeps happening in live traffic.

If the database is down (failure #2), the delivery is skipped and logged.
`RESTOCK_INTERVAL_SECONDS` changes the interval, `0` turns it off.

## Products

The list is in `db/init.sql` (20 products, prices in agorot: `54900` = 549 ₪).
PostgreSQL runs this file only when the database is empty.

The database lives inside the container, without a volume:
- `docker stop inventory-db` / `docker start inventory-db` (failure #2) keeps the data;
- `docker compose down` + `up` starts again with the full stock from `init.sql`.

## Run

Whole shop, from the project root (needs `.env` there, see `.env.example`):

```bash
docker compose up --build
```

Only this service, on your computer:

```bash
docker compose up -d inventory-db   # from the project root
cp .env.example .env                # put the password from the root .env into DATABASE_URL
npm install
npm run dev
```

The password is in a `.env` file only to keep it out of Git. For a real shop
it would come from a secret store, not from a file.

## Try it

```bash
curl localhost:3001/products
curl -X POST localhost:3001/reserve -H 'content-type: application/json' \
  -d '{"orderId":"t1","productId":"1004","qty":2}'
curl -X POST localhost:3001/release -H 'content-type: application/json' -d '{"orderId":"t1"}'
docker stop inventory-db && curl localhost:3001/health   # failure #2 → 503
docker start inventory-db
```
