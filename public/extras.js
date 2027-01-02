function reorder(list) { localStorage.setItem('reorder', list); location.href = '/'; }
(async function () {
  const bar = document.createElement('div');
  bar.style.cssText = 'position:fixed;right:10px;bottom:140px;z-index:50;display:grid;gap:8px';
  for (const [href, icon, label] of [['tel:+917846870485', '📞', 'Call the store'], ['https://wa.me/917846870485', '💬', 'WhatsApp the store']]) {
    const a = document.createElement('a');
    a.href = href; a.textContent = icon; a.title = label; a.setAttribute('aria-label', label);
    a.style.cssText = 'width:44px;height:44px;border-radius:50%;background:#0f6b3a;display:grid;place-items:center;font-size:20px;text-decoration:none';
    bar.append(a);
  }
  document.body.append(bar);

  const list = localStorage.getItem('reorder');
  if (!list || typeof updateCartBar !== 'function') return;
  const want = list.split(',').map(x => x.split(':').map(Number));
  const res = await fetch('/api/medicines/byids?ids=' + want.map(w => w[0]).join(','));
  if (!res.ok) return;
  localStorage.removeItem('reorder');
  const meds = await res.json();
  let short = false;
  for (const [id, qty] of want) {
    const m = meds.find(x => x.id === id), n = Math.min(qty, m?.stock || 0);
    if (n < qty) short = true;
    if (n > 0) { medicineCache[id] = m; cart[id] = n; }
  }
  updateCartBar();
  if (short) alert('Some medicines are out of stock or have less stock now. Please check your cart.');
  if (Object.keys(cart).length) openCart();
})();
