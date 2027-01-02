const router = require('express').Router();
const fs = require('fs');
const path = require('path');
const rateLimit = require('express-rate-limit');
const pool = require('../db');
const { verifyCustomer } = require('./customers');

const streams = new Map(); // customer id -> open responses (single server instance)
const migrate = () => pool.query(fs.readFileSync(path.join(__dirname, '../migrations/001_notifications.sql'), 'utf8'));

router.use(rateLimit({ windowMs: 15 * 60 * 1000, max: 600 }), verifyCustomer, (req, res, next) => {
  if (!Number.isInteger(req.customer.id)) return res.status(403).json({ error: 'Customer login required' });
  res.set('Cache-Control', 'no-store');
  next();
});

router.get('/', async (req, res) => {
  const r = await pool.query(
    `SELECT n.id, n.notification_type, n.message, n.created_at, o.order_code, COUNT(*) OVER() AS unread
     FROM notifications n JOIN orders o ON o.id = n.order_id
     WHERE n.customer_id = $1 AND n.is_read = FALSE ORDER BY n.created_at DESC, n.id DESC LIMIT 50`, [req.customer.id]);
  res.json({ unread: Number(r.rows[0]?.unread || 0), items: r.rows.map(({ unread, ...n }) => n) });
});

router.post('/read', async (req, res) => {
  const ids = Array.isArray(req.body?.ids) ? req.body.ids.map(String).filter(i => /^\d{1,15}$/.test(i)).slice(0, 50) : [];
  if (!ids.length) return res.status(400).json({ error: 'No notification ids' });
  await pool.query('UPDATE notifications SET is_read = TRUE WHERE customer_id = $1 AND id = ANY($2::bigint[])', [req.customer.id, ids]);
  res.json({ success: true });
});

// Live signal. Holds no database connection and runs no queries while idle.
router.get('/stream', (req, res) => {
  const id = req.customer.id;
  const set = streams.get(id) || new Set();
  if (set.size >= 5) return res.status(429).end();
  streams.set(id, set.add(res));
  res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', 'X-Accel-Buffering': 'no' });
  res.write(': connected\n\n');
  const beat = setInterval(() => res.write(': ping\n\n'), 25000);
  const end = setTimeout(() => res.end(), 30 * 60 * 1000);
  res.on('close', () => { clearInterval(beat); clearTimeout(end); set.delete(res); if (!set.size) streams.delete(id); });
});

async function signal(orderId) {
  if (!streams.size) return;
  const r = await pool.query('SELECT customer_id FROM orders WHERE id = $1', [orderId]);
  for (const res of streams.get(r.rows[0]?.customer_id) || []) res.write('data: update\n\n');
}

// After any successful order PATCH, nudge that order's customer
function watch(req, res, next) {
  if (req.method === 'PATCH') res.on('finish', () => {
    const id = req.originalUrl.match(/orders\/(\d+)\//)?.[1];
    if (id && res.statusCode < 300) signal(id).catch(e => console.error('notify:', e.message));
  });
  next();
}

module.exports = { router, migrate, watch };
