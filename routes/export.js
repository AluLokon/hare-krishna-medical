const router = require('express').Router();
const ExcelJS = require('exceljs');
const pool = require('../db');
const { adminAuth } = require('./admin');
const day = c => `(${c}::timestamptz AT TIME ZONE 'Asia/Kolkata')`;

router.get('/', adminAuth, async (req, res, next) => {
  const { from, to } = req.query;
  const valid = d => /^\d{4}-\d{2}-\d{2}$/.test(d) && !isNaN(Date.parse(d));
  if (!valid(from) || !valid(to) || from > to) return res.status(400).json({ error: 'Choose a valid date range' });
  try {
    const range = [from, to];
    const orders = (await pool.query(`SELECT order_code, to_char(${day('created_at')},'YYYY-MM-DD HH24:MI') AS date,
      customer_name, phone, address, items, total, status, payment_method, prescription_status, admin_note
      FROM orders WHERE ${day('created_at')}::date BETWEEN $1 AND $2 ORDER BY created_at`, range)).rows;
    const customers = (await pool.query(`SELECT name, phone, email, address, to_char(${day('created_at')},'YYYY-MM-DD HH24:MI') AS joined
      FROM customers WHERE ${day('created_at')}::date BETWEEN $1 AND $2 ORDER BY created_at`, range)).rows;
    const book = new ExcelJS.Workbook();
    const sheet = (name, heads, rows) => {
      const s = book.addWorksheet(name, { views: [{ state: 'frozen', ySplit: 1 }] });
      s.columns = heads.map(h => ({ header: h, width: ['Address', 'Medicine', 'Medicines'].includes(h) ? 45 : h.length > 16 ? 32 : 18 }));
      s.addRows(rows); s.columns.forEach(c => c.alignment = { wrapText: true, vertical: 'top' }); s.getRow(1).font = { bold: true };
    };
    const list = o => typeof o.items === 'string' ? JSON.parse(o.items) : o.items || [];
    const live = orders.filter(o => o.status !== 'cancelled');
    sheet('Orders', ['Order ID', 'Date', 'Customer', 'Phone', 'Address', 'Medicines', 'Total', 'Status', 'Payment', 'Prescription', 'Note'],
      orders.map(o => [o.order_code, o.date, o.customer_name, o.phone, o.address, list(o).map(i => `${i.name} x ${i.qty}`).join(', '), Number(o.total), o.status, o.payment_method, o.prescription_status, o.admin_note]));
    sheet('Summary', ['From', 'To', 'Orders', 'Cancelled', 'Order value (not cancelled)', 'New customers'],
      [[from, to, orders.length, orders.length - live.length, live.reduce((s, o) => s + Number(o.total), 0), customers.length]]);
    sheet('Items', ['Order ID', 'Date', 'Status', 'Medicine', 'Qty', 'Price', 'Amount'],
      orders.flatMap(o => list(o).map(i =>
        [o.order_code, o.date, o.status, i.name, Number(i.qty), Number(i.price), Number(i.qty) * Number(i.price)])));
    sheet('New customers', ['Name', 'Phone', 'Email', 'Address', 'Joined'], customers.map(c => [c.name, c.phone, c.email, c.address, c.joined]));
    res.set({ 'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'Content-Disposition': `attachment; filename="sitaram-${from}-to-${to}.xlsx"`, 'Cache-Control': 'no-store' });
    res.send(Buffer.from(await book.xlsx.writeBuffer()));
  } catch (e) { next(e); }
});
module.exports = router;