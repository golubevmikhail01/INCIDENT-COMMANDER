const express = require('express');
const { mongoose, isDbUp } = require('../db');
const Order = require('../models/order');

const router = express.Router();

// No database = no orders. Answer 503 at once instead of hanging.
router.use((req, res, next) => {
  if (!isDbUp()) {
    return res.status(503).json({ error: 'database unavailable' });
  }
  next();
});

// Place an order.
// For now it only saves the order. Calls to inventory and payments come later.
router.post('/', async (req, res) => {
  const { customerId, productId, qty } = req.body ?? {};
  try {
    const order = await Order.create({ customerId, productId, qty });
    res.status(201).json(order);
  } catch (err) {
    if (err instanceof mongoose.Error.ValidationError) {
      return res.status(400).json({ error: err.message });
    }
    throw err; // Express 5 sends it to the error handler in app.js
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
