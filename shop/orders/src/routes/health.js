const express = require('express');
const { isDbUp } = require('../db');

const router = express.Router();

// "Am I alive, and can I do my job?"
// 200 = everything works. 503 = the service runs, but something it needs is down.
// No answer at all = the service itself is down.
// Later: add checks for inventory and payments here.
router.get('/', (req, res) => {
  const mongo = isDbUp() ? 'up' : 'down';
  const ok = mongo === 'up';

  res.status(ok ? 200 : 503).json({
    service: 'orders',
    status: ok ? 'ok' : 'degraded',
    checks: { mongo },
    uptimeSeconds: Math.round(process.uptime()),
  });
});

module.exports = router;
