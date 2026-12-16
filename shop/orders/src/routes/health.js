const express = require('express');
const { isDbUp } = require('../db');
const { VERSION } = require('../version');

const router = express.Router();

// "Am I alive, and can I do my job?"
// 200 = everything works. 503 = the service runs, but something it needs is down.
// No answer at all = the service itself is down.
// Failure #3 (bad release) is NOT visible here on purpose, like a real bug in the code:
// the service and its database are fine, only orders fail. "version" helps to spot a release.
router.get('/', (req, res) => {
  const mongo = isDbUp() ? 'up' : 'down';
  const ok = mongo === 'up';

  res.status(ok ? 200 : 503).json({
    service: 'orders',
    version: VERSION,
    status: ok ? 'ok' : 'degraded',
    checks: { mongo },
    uptimeSeconds: Math.round(process.uptime()),
  });
});

module.exports = router;
