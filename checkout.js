// Server-side cart checks: the browser's prices and totals are never trusted
function cleanItems(items) {
  if (!Array.isArray(items) || !items.length || items.length > 50) return null;
  const m = new Map();
  for (const i of items) {
    const id = Number(i?.id), qty = Number(i?.qty);
    if (!Number.isInteger(id) || id < 1 || !Number.isInteger(qty) || qty < 1 || qty > 100) return null;
    m.set(id, (m.get(id) || 0) + qty);
  }
  return [...m].sort((a, b) => a[0] - b[0]).map(([id, qty]) => ({ id, qty }));
}
async function priceCart(db, clean) {
  const r = await db.query('SELECT id, name, price, requires_rx FROM medicines WHERE id = ANY($1)', [clean.map(i => i.id)]);
  let paise = 0; const rx = [];
  const items = clean.map(i => {
    const m = r.rows.find(x => x.id === i.id);
    if (!m) return null;
    paise += Math.round(Number(m.price) * 100) * i.qty;
    if (m.requires_rx) rx.push(m.name);
    return { id: i.id, name: m.name, qty: i.qty, price: Number(m.price) };
  });
  return items.includes(null) ? null : { items, paise, total: paise / 100, rx };
}
const cartKey = items => items.map(i => i.id + ':' + i.qty).join(',');
module.exports = { cleanItems, priceCart, cartKey };
