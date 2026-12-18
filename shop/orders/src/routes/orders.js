const express = require('express');
const { mongoose, isDbUp } = require('../db');
const Order = require('../models/order');
const { pay } = require('../payments');
const { reserve, release } = require('../inventory');
const { ServiceError } = require('../http');
const { maybeHitReleaseBug } = require('../version');
const { ordersTotal } = require('../metrics');

const router = express.Router();

// No database = no orders. Answer 503 at once instead of hanging.
router.use((req, res, next) => {
  if (!isDbUp()) {
    return res.status(503).json({ error: 'database unavailable' });
  }
  next();
});

// Place an order: save it → reserve the items → pay → done.
// If the payment fails, the items go back to the stock.
//
// Answers: 201 paid · 400 bad body · 404 no such product · 409 out of stock ·
// 402 bank declined · 504 a service was too slow · 502 a service is not reachable.
router.post('/', async (req, res) => {
  maybeHitReleaseBug(); // failure #3: only in release 1.1, does nothing otherwise
  const { customerId, productId, qty } = req.body ?? {};
  const order = new Order({ customerId, productId, qty });
  try {
    await order.save();
  } catch (err) {
    if (err instanceof mongoose.Error.ValidationError) {
      return res.status(400).json({ error: err.message });
    }
    throw err; // Express 5 sends it to the error handler in app.js
  }

  // Small helper: mark the order as failed and answer.
  const fail = async (code, error) => {
    order.status = 'failed';
    await order.save();
    ordersTotal.inc({ status: 'failed' });
    return res.status(code).json({ error, order });
  };

  // 1. Reserve the items. The price comes from inventory, not from the client.
  let reservation;
  try {
    reservation = await reserve(order);
  } catch (err) {
    if (!(err instanceof ServiceError)) throw err;
    console.log(`[inventory] ${err.message}`);
    return fail(err.kind === 'timeout' ? 504 : 502, err.message);
  }
  if (reservation.notFound) return fail(404, 'product not found');
  if (reservation.outOfStock) return fail(409, 'out of stock');

  order.amount = order.qty * reservation.price;
  await order.save();

  // 2. Pay. Any failure → give the items back.
  let result;
  try {
    result = await pay(order);
  } catch (err) {
    if (!(err instanceof ServiceError)) throw err;
    console.log(`[payments] ${err.message}`);
    // Simplification: after a timeout the money may have been taken, but we still
    // give the items back, so failure #1 does not empty the stock.
    await release(order);
    return fail(err.kind === 'timeout' ? 504 : 502, err.message);
  }

  if (result === 'declined') {
    await release(order);
    // Declined is a normal business answer, not a breakdown of our system.
    return fail(402, 'payment declined');
  }

  order.status = 'paid';
  await order.save();
  ordersTotal.inc({ status: 'paid' });
  res.status(201).json(order);
});

// Get one order by its id.
router.get('/:id', async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id)) {
    return res.status(400).json({ error: 'invalid order id' });
  }
  const order = await Order.findById(req.params.id);
  if (!order) {
    return res.status(404).json({ error: 'order not found' });
  }
  res.json(order);
});

module.exports = router;
