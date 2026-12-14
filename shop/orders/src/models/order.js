const { randomUUID } = require('node:crypto');
const { mongoose } = require('../db');

const orderSchema = new mongoose.Schema(
  {
    customerId: { type: Number, required: true, min: 1 },
    // String, so it works with both "1" and codes like "TSHIRT-01"
    productId: { type: String, required: true, trim: true },
    qty: {
      type: Number,
      required: true,
      min: 1,
      validate: { validator: Number.isInteger, message: 'qty must be a whole number' },
    },
    // Price of the whole order in agorot (qty × price from inventory). Whole numbers,
    // no float rounding. Set by the server, not by the client. Empty until the items
    // are reserved, so it is not "required".
    amount: { type: Number, min: 1 },
    // "paid" after payments says yes, "failed" if the stock or the payment fails
    status: { type: String, enum: ['created', 'paid', 'failed'], default: 'created' },
    // Sent to payments, so the same order is never charged twice
    idempotencyKey: { type: String, default: () => randomUUID(), unique: true },
  },
  { timestamps: true } // adds createdAt and updatedAt
);

module.exports = mongoose.model('Order', orderSchema);
