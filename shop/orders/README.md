# orders

Main service of the test shop. Takes orders and saves them to MongoDB.
For now it does not call inventory or payments yet.

## Endpoints

| Method | Path | What it does |
| --- | --- | --- |
| `GET` | `/health` | `200` = all good, `503` = running but MongoDB is down |
| `POST` | `/orders` | Body: `{ "customerId": 42, "productId": "TSHIRT-01", "qty": 2 }` → `201` + the new order |
| `GET` | `/orders/:id` | One order, or `404` |

If MongoDB is down, `/orders` answers `503` right away. The service keeps
running and connects again by itself when the database is back.

## Run on your computer

```bash
cp .env.example .env    # then put your Atlas connection string in .env
npm install
npm run dev             # restarts on every code change
```

## Run in Docker

```bash
docker build -t shop-orders .
docker run --rm -p 3000:3000 --env-file .env shop-orders
```

## Try it

```bash
curl localhost:3000/health
curl -X POST localhost:3000/orders -H 'content-type: application/json' \
  -d '{"customerId":42,"productId":"TSHIRT-01","qty":2}'
curl localhost:3000/orders/<id from the answer above>
```
