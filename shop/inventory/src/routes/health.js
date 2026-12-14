const express = require('express');
const { isDbUp } = require('../db');

const router = express.Router();

// 200 = everything works. 503 = the service runs, but PostgreSQL cannot be reached.
router.get('/', async (req, res) => {
  const postgres = (await isDbUp()) ? 'up' : 'down';
  const ok = postgres === 'up';

  res.status(ok ? 200 : 503).json({
    service: 'inventory',
    status: ok ? 'ok' : 'degraded',
    checks: { postgres },
    uptimeSeconds: Math.round(process.uptime()),
  });
});

module.exports = router;
