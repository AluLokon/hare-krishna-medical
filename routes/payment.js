const express = require('express');
const router = express.Router();
const Razorpay = require('razorpay');
const crypto = require('crypto');
const pool = require('../db');
const verifyToken = require('../middleware');
const jwtLib = require('jsonwebtoken');
const { cleanItems, priceCart, cartKey } = require('../checkout');
const { validatePrescription } = require('../rxValidate');

// Customers must be logged in to pay / order
function requireCustomer(req, res, next) {
  try {
    const h = req.headers['authorization'];
    if (h && h.startsWith('Bearer ')) {
      req.customerAuth = jwtLib.verify(h.split(' ')[1], process.env.JWT_SECRET);
      return next();
    }
  } catch (e) {}
  return res.status(401).json({ error: 'Please log in to place your order.', login_required: true });
}

// Initialize Razorpay
const razorpay = new Razorpay({
  key_id: process.env.RAZORPAY_KEY_ID,
  key_secret: process.env.RAZORPAY_KEY_SECRET
});

// POST /api/payment/create
// Creates a Razorpay order — amount calculated from DATABASE not frontend
router.post('/create', requireCustomer, async (req, res) => {
  const clean = cleanItems(req.body.items);
  if (!clean) return res.status(400).json({ error: 'Invalid cart or quantity' });
  try {
    const priced = await priceCart(pool, clean);
    if (!priced) return res.status(400).json({ error: 'Medicine not found' });
    if (priced.rx.length && !req.body.has_prescription) return res.status(400).json({ error: 'Please upload a prescription for: ' + priced.rx.join(', ') });
    const order = await razorpay.orders.create({ amount: priced.paise, currency: 'INR', receipt: `receipt_${Date.now()}`,
      notes: { cart: cartKey(clean).slice(0, 250), customer: String(req.customerAuth.id) } });
    res.json({ success: true, razorpay_order_id: order.id, amount: priced.paise, amount_inr: priced.total, currency: 'INR',
      key_id: process.env.RAZORPAY_KEY_ID, verified_items: priced.items });
  } catch (err) {
    console.error('Razorpay order creation failed:', err);
    res.status(500).json({ error: 'Failed to create payment order' });
  }
});

// POST /api/payment/verify
// Verifies Razorpay signature and saves payment to database
router.post('/verify', requireCustomer, async (req, res) => {
  const {
    razorpay_order_id,
    razorpay_payment_id,
    razorpay_signature,
    order_data  // full order details from frontend
  } = req.body;

  // ── Step 1: Verify signature ──
  const body = razorpay_order_id + '|' + razorpay_payment_id;
  const expectedSignature = crypto
    .createHmac('sha256', process.env.RAZORPAY_KEY_SECRET)
    .update(body)
    .digest('hex');

  if (expectedSignature !== razorpay_signature) {
    return res.status(400).json({
      success: false,
      error: 'Payment verification failed. Invalid signature.'
    });
  }

  // ── Step 2: Signature valid — now save order to database ──
  const {
    customer_name, phone, email, address,
    prescription
  } = order_data;
  const clean = cleanItems(order_data.items);
  if (!clean) return res.status(400).json({ success: false, error: 'Invalid cart' });
  let paid;
  try { paid = await razorpay.orders.fetch(razorpay_order_id); }
  catch (e) { return res.status(502).json({ success: false, error: 'Could not confirm payment. Call the store.' }); }
  if (paid.notes?.cart !== cartKey(clean).slice(0, 250) || paid.notes?.customer !== String(req.customerAuth.id)) {
    return res.status(400).json({ success: false, error: 'Cart does not match the payment. Call the store.' });
  }

  if (prescription) {
    const rxCheckResult = validatePrescription(prescription);
    if (!rxCheckResult.ok) {
      return res.status(400).json({ success: false, error: rxCheckResult.error });
    }
  }

  const client = await pool.connect();

  try {
    await client.query('BEGIN');

    await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [razorpay_order_id]);
    const used = await client.query('SELECT 1 FROM orders WHERE razorpay_order_id = $1', [razorpay_order_id]);
    const priced = await priceCart(client, clean);
    if (used.rows.length || !priced || (priced.rx.length && !prescription)) {
      await client.query('ROLLBACK');
      return res.status(400).json({ success: false, error: 'Order could not be saved (already used, or prescription missing). Call the store.' });
    }
    const { items } = priced;
    const rxMedicines = priced.rx;
    const total = paid.amount / 100;

    // Check stock and decrement
    for (const item of items) {
      const stockResult = await client.query(
        'SELECT stock, name FROM medicines WHERE id = $1 FOR UPDATE',
        [item.id]
      );
      const currentStock = stockResult.rows[0].stock;
      const medicineName = stockResult.rows[0].name;

      if (currentStock < item.qty) {
        await client.query('ROLLBACK');
        return res.status(400).json({
          error: `Only ${currentStock} units of "${medicineName}" available.`
        });
      }

      await client.query(
        'UPDATE medicines SET stock = stock - $1 WHERE id = $2',
        [item.qty, item.id]
      );
    }

    // Get customer_id if logged in
    let customer_id = null;
    try {
      const authHeader = req.headers['authorization'];
      if (authHeader && authHeader.startsWith('Bearer ')) {
        const token = authHeader.split(' ')[1];
        const jwt = require('jsonwebtoken');
        const decoded = jwt.verify(token, process.env.JWT_SECRET);
        customer_id = decoded.id;
      }
    } catch (e) {}

    // Set prescription status
    const hasRx = rxMedicines.length > 0;
    const prescription_status = hasRx ? 'pending_approval' : null;

    // Save order with payment details
    const orderResult = await client.query(
      `INSERT INTO orders
        (customer_name, phone, address, items, total, prescription,
         status, customer_id, prescription_status,
         payment_method, payment_status,
         razorpay_order_id, razorpay_payment_id, razorpay_signature)
       VALUES ($1,$2,$3,$4,$5,$6,'pending',$7,$8,'online','paid',$9,$10,$11)
       RETURNING id, order_code`,
      [
        customer_name,
        phone,
        address || '',
        JSON.stringify(items),
        total.toFixed(2),
        prescription || null,
        customer_id,
        prescription_status,
        razorpay_order_id,
        razorpay_payment_id,
        razorpay_signature
      ]
    );

    await client.query('COMMIT');
                          
    const orderId = orderResult.rows[0].order_code || orderResult.rows[0].id;
    global.__lastOrderId = Math.max(global.__lastOrderId || 0, orderResult.rows[0].id);

    // Send emails
    const { sendOrderConfirmation, sendAdminNotification } = require('../email');
    if (email) sendOrderConfirmation(email, customer_name, orderId, items, total);
    sendAdminNotification(orderId, customer_name, phone, items, total);

    res.json({
      success: true,
      order_id: orderId,
      payment_status: 'paid',
      has_rx: hasRx
    });

  } catch (err) {
    await client.query('ROLLBACK');
    console.error('Order save after payment failed:', err);
    res.status(500).json({ error: 'Payment verified but order save failed. Call store immediately.' });
  } finally {
    client.release();
  }
});

module.exports = router;