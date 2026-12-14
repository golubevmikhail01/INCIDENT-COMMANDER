# orders

Main service of the test shop. Takes an order, saves it to MongoDB, reserves
the items in inventory and pays through payments.

```
save order → inventory /reserve → payments /pay → status "paid"
                  (payment failed → inventory /release, status "failed")
```

## Endpoints

| Method | Path | What it does |
| --- | --- | --- |
| `GET` | `/health` | `200` = all good, `503` = running but MongoDB is down |
| `POST` | `/orders` | Body: `{ "customerId": 42, "productId": "1004", "qty": 2 }` → see below |
| `GET` | `/orders/:id` | One order, or `404` |

Answers of `POST /orders`:

| Code | When | Order status |
| --- | --- | --- |
| `201` | reserved and paid | `paid` |
| `400` | bad body (for example, no `qty`) | not saved |
| `404` | no such product in inventory | `failed` |
| `409` | out of stock | `failed` |
| `402` | the bank declined (a normal answer, not a breakdown) | `failed`, items given back |
| `502` | inventory or payments cannot be reached or gave a strange answer | `failed`, items given back |
| `504` | inventory or payments did not answer in 5 s (failure #1) | `failed`, items given back |
| `503` | MongoDB is down | not saved |

The price comes from inventory (`amount` = `qty` × price, in agorot:
`99900` = 999 ₪). The client never sends a price.

Simplification: after a payments timeout the money may have been taken, but the
items are still given back. A real shop would check with the bank first; here
it keeps the stock from running out during failure #1.

If MongoDB is down, `/orders` answers `503` right away. The service keeps
running and connects again by itself when the database is back.

## Run on your computer

```bash
cp .env.example .env    # MongoDB from compose, or your Atlas string
npm install
npm run dev             # restarts on every code change
```

Start the other services too, for example: `docker compose up -d payments inventory`
from the project root.

## Run in Docker

The easy way is the whole shop at once, from the project root:

```bash
docker compose up --build
```

It starts MongoDB, PostgreSQL, inventory, payments and orders. Inside the
compose network the services find each other by name: orders uses
`mongodb://orders-db:27017`, `http://inventory:3001` and `http://payments:8000`
(inside a container `localhost` is the container itself).

## Try it

```bash
curl localhost:3000/health
curl -X POST localhost:3000/orders -H 'content-type: application/json' \
  -d '{"customerId":42,"productId":"1004","qty":2}'
curl localhost:3000/orders/<id from the answer above>
```
