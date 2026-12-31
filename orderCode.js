// orderCode.js — public 6-character hex order codes (e.g. 7F3A9C)
// The numeric orders.id stays internal; customers only ever see order_code.
const pool = require('./db');

async function ensureOrderCodes() {
  await pool.query(`ALTER TABLE orders ADD COLUMN IF NOT EXISTS order_code VARCHAR(12)`);

  // Give every existing order a code
  await pool.query(
    `UPDATE orders SET order_code = upper(substr(md5(random()::text || id::text), 1, 6)) WHERE order_code IS NULL`
  );

  // Fix the (very unlikely) duplicates before adding the unique index
  for (let i = 0; i < 3; i++) {
    await pool.query(
      `UPDATE orders SET order_code = upper(substr(md5(random()::text || id::text || 'x'), 1, 6))
       WHERE id IN (
         SELECT id FROM (
           SELECT id, row_number() OVER (PARTITION BY order_code ORDER BY id) AS rn FROM orders
         ) t WHERE rn > 1
       )`
    );
  }

  await pool.query(`CREATE UNIQUE INDEX IF NOT EXISTS orders_order_code_key ON orders(order_code)`);

  // New orders (from orders.js AND payment.js) automatically get a code
  await pool.query(
    `ALTER TABLE orders ALTER COLUMN order_code
     SET DEFAULT upper(substr(md5(random()::text || clock_timestamp()::text), 1, 6))`
  );
  console.log('[orderCode] ready');
}

module.exports = { ensureOrderCodes };
