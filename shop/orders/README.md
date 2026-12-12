# orders

Main service of the test shop. Takes an order, saves it to MongoDB and pays
for it through the payments service. Inventory is not called yet.

## Endpoints

| Method | Path | What it does |
| --- | --- | --- |
| `GET` | `/health` | `200` = all good, `503` = running but MongoDB is down |
| `POST` | `/orders` | Body: `{ "customerId": 42, "productId": "TSHIRT-01", "qty": 2 }` → see below |
| `GET` | `/orders/:id` | One order, or `404` |

Answers of `POST /orders`:

| Code | When | Order status |
| --- | --- | --- |
| `201` | payment approved | `paid` |
| `400` | bad body (for example, no `qty`) | not saved |
| `402` | the bank declined (a normal answer, not a breakdown) | `failed` |
| `502` | payments cannot be reached or gave a strange answer | `failed` |
| `504` | payments did not answer in 5 s (failure #1) | `failed` |
| `503` | MongoDB is down | not saved |

The price is a temporary one for now: 49.90 for every product
(`TEMP_PRICE_CENTS` in `src/routes/orders.js`). Real prices will come from inventory.
Money is kept in cents (`amount: 9980` = 99.80).

If MongoDB is down, `/orders` answers `503` right away. The service keeps
running and connects again by itself when the database is back.

## Run on your computer

```bash
cp .env.example .env    # MongoDB from compose, or your Atlas string
npm install
npm run dev             # restarts on every code change
```

Start payments too (see `../payments/README.md`), on port 8000.

## Run in Docker

The easy way is the whole shop at once, from the project root:

```bash
docker compose up --build
```

It starts MongoDB, payments and orders. Inside the compose network the
services find each other by name: orders uses `mongodb://orders-db:27017` and
`http://payments:8000` (inside a container `localhost` is the container itself).

## Try it

```bash
curl localhost:3000/health
curl -X POST localhost:3000/orders -H 'content-type: application/json' \
  -d '{"customerId":42,"productId":"TSHIRT-01","qty":2}'
curl localhost:3000/orders/<id from the answer above>
```
