const express = require('express');
const { mongoose, isDbUp } = require('../db');
const Order = require('../models/order');
const { pay, PaymentsError } = require('../payments');

const router = express.Router();

// No database = no orders. Answer 503 at once instead of hanging.
router.use((req, res, next) => {
  if (!isDbUp()) {
    return res.status(503).json({ error: 'database unavailable' });
  }
  next();
});

// TODO (inventory day): take the real price from inventory instead of this one.
const TEMP_PRICE_CENTS = 4990;

// Place an order: save it, then pay for it.
// Answers: 201 paid · 402 bank declined · 504 payments too slow · 502 payments not reachable.
router.post('/', async (req, res) => {
  const { customerId, productId, qty } = req.body ?? {};
  const order = new Order({ customerId, productId, qty });
  // Use order.qty, not qty: Mongoose has already turned "2" into 2 here.
  if (Number.isInteger(order.qty)) {
    order.amount = order.qty * TEMP_PRICE_CENTS;
  }
  try {
    await order.save();
  } catch (err) {
    if (err instanceof mongoose.Error.ValidationError) {
      return res.status(400).json({ error: err.message });
    }
    throw err; // Express 5 sends it to the error handler in app.js
  }

  try {
    const result = await pay(order);
    order.status = result === 'approved' ? 'paid' : 'failed';
    await order.save();
    if (result === 'approved') {
      return res.status(201).json(order);
    }
    // Declined is a normal business answer, not a breakdown of our system.
    return res.status(402).json({ error: 'payment declined', order });
  } catch (err) {
    if (!(err instanceof PaymentsError)) throw err;
    console.log(`[payments] ${err.message}`);
    order.status = 'failed';
    await order.save();
    const code = err.kind === 'timeout' ? 504 : 502;
    return res.status(code).json({ error: err.message, order });
  }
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
