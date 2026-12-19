const express = require('express');
const { pool, inTransaction } = require('../db');
const { reservationsTotal } = require('../metrics');

const router = express.Router();

class OutOfStock extends Error {}

const FOREIGN_KEY_VIOLATION = '23503'; // PostgreSQL error code: the product id does not exist

// List of all products with price and stock.
router.get('/products', async (req, res) => {
  const { rows } = await pool.query('SELECT id, name, price, stock FROM products ORDER BY id');
  res.json(rows);
});

// Reserve qty items of a product for an order.
// 201 reserved · 200 same request again · 404 no such product · 409 out of stock.
router.post('/reserve', async (req, res) => {
  const { orderId, productId, qty } = req.body ?? {};
  const error = checkReserveBody(orderId, productId, qty);
  if (error) return res.status(400).json({ error });

  let result;
  try {
    result = await inTransaction(async (client) => {
      // 1. Remember the reservation. If this order already has one, do nothing.
      const inserted = await client.query(
        `INSERT INTO reservations (order_id, product_id, qty) VALUES ($1, $2, $3)
         ON CONFLICT (order_id) DO NOTHING`,
        [orderId, productId, qty]
      );
      if (inserted.rowCount === 0) {
        const { rows } = await client.query(
          `SELECT r.product_id, r.qty, r.status, p.price, p.stock
           FROM reservations r JOIN products p ON p.id = r.product_id
           WHERE r.order_id = $1`,
          [orderId]
        );
        return { old: rows[0] };
      }

      // 2. Take the items from the stock. Check and change in ONE query:
      //    two buyers cannot both get the last item, the database lets only one through.
      const updated = await client.query(
        `UPDATE products SET stock = stock - $2
         WHERE id = $1 AND stock >= $2
         RETURNING price, stock`,
        [productId, qty]
      );
      if (updated.rowCount === 0) throw new OutOfStock(); // ROLLBACK also removes the reservation row
      return { price: updated.rows[0].price, stockLeft: updated.rows[0].stock };
    });
  } catch (err) {
    if (err instanceof OutOfStock) {
      reservationsTotal.inc({ result: 'out_of_stock' });
      return res.status(409).json({ error: 'out of stock' });
    }
    if (err.code === FOREIGN_KEY_VIOLATION) return res.status(404).json({ error: 'product not found' });
    throw err; // Express 5 sends it to the error handler in app.js
  }

  if (result.old) return answerForOld(res, result.old, { orderId, productId, qty });

  reservationsTotal.inc({ result: 'reserved' });
  res.status(201).json({ orderId, productId, qty, price: result.price, stockLeft: result.stockLeft, replayed: false });
});

// The order already has a reservation: answer like the first time, change nothing.
function answerForOld(res, old, req) {
  if (old.product_id !== req.productId || old.qty !== req.qty) {
    return res.status(409).json({ error: 'orderId was already used for a different reservation' });
  }
  if (old.status === 'released') {
    return res.status(409).json({ error: 'reservation was already released' });
  }
  res.status(200).json({ ...req, price: old.price, stockLeft: old.stock, replayed: true });
}

// Give the items back (the payment failed).
// 200 released · 200 with released:false if it was released before · 404 no reservation.
router.post('/release', async (req, res) => {
  const { orderId } = req.body ?? {};
  if (typeof orderId !== 'string' || orderId === '') {
    return res.status(400).json({ error: 'orderId must be a non-empty string' });
  }

  const released = await inTransaction(async (client) => {
    // Only a "reserved" row can become "released", so a second call finds nothing to do.
    const { rows } = await client.query(
      `UPDATE reservations SET status = 'released', updated_at = now()
       WHERE order_id = $1 AND status = 'reserved'
       RETURNING product_id, qty`,
      [orderId]
    );
    if (rows.length === 0) return false;
    await client.query('UPDATE products SET stock = stock + $2 WHERE id = $1', [rows[0].product_id, rows[0].qty]);
    return true;
  });

  if (released) return res.json({ orderId, released: true });

  const { rowCount } = await pool.query('SELECT 1 FROM reservations WHERE order_id = $1', [orderId]);
  if (rowCount === 0) return res.status(404).json({ error: 'reservation not found' });
  res.json({ orderId, released: false }); // it was released before, nothing changed
});

function checkReserveBody(orderId, productId, qty) {
  if (typeof orderId !== 'string' || orderId === '') return 'orderId must be a non-empty string';
  if (typeof productId !== 'string' || productId === '') return 'productId must be a non-empty string';
  if (!Number.isInteger(qty) || qty < 1) return 'qty must be a whole number, 1 or more';
  return null;
}

module.exports = router;
