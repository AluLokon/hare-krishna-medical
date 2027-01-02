(function () {
  const token = localStorage.getItem('customerToken');
  const onTrack = !!document.getElementById('myOrders');
  let ctrl, timer, wait = 5000;
  const seen = new Set();

  // Log in / log out happens without a reload on some pages
  setInterval(() => { if (localStorage.getItem('customerToken') !== token) location.reload(); }, 2000);
  if (!token) return;
  const auth = { Authorization: 'Bearer ' + token };

  function badge(n) {
    document.querySelectorAll('a[href$="track.html"]').forEach(a => {
      const host = a.querySelector('.nav-icon, span') || a;
      let b = host.querySelector('.n-badge');
      if (!b) { b = document.createElement('b'); b.className = 'n-badge'; host.style.position = 'relative'; host.appendChild(b); }
      b.textContent = n > 99 ? '99+' : n;
      b.hidden = !n;
    });
  }

  const observer = new IntersectionObserver(entries => entries.forEach(e => {
    clearTimeout(e.target._t);
    if (e.isIntersecting) e.target._t = setTimeout(() => markRead(e.target), 1500);
  }), { threshold: 0.8 });

  async function markRead(el) {
    if (document.hidden) return;
    const r = await fetch('/api/notifications/read', { method: 'POST', headers: { ...auth, 'Content-Type': 'application/json' }, body: JSON.stringify({ ids: [el.dataset.id] }) });
    if (!r.ok) return;
    observer.unobserve(el); el.classList.add('read'); refresh();
  }

  function show(items) {
    let box = document.getElementById('updates');
    if (!box) { box = document.createElement('section'); box.id = 'updates'; document.getElementById('myOrders').before(box); }
    items.slice().reverse().forEach(n => {
      if (seen.has(n.id)) return;
      seen.add(n.id);
      const el = document.createElement('div');
      el.className = 'update'; el.dataset.id = n.id;
      const h = document.createElement('strong'), p = document.createElement('p'), t = document.createElement('small');
      h.textContent = (n.notification_type === 'message' ? 'Message about order #' : 'Order #') + n.order_code;
      p.textContent = n.message;
      t.textContent = new Date(n.created_at).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' });
      el.append(h, p, t); box.prepend(el); observer.observe(el);
    });
  }

  async function refresh() {
    const r = await fetch('/api/notifications', { headers: auth });
    if (!r.ok) return;
    const d = await r.json();
    badge(d.unread);
    if (onTrack) show(d.items);
  }

  // Re-check visible-but-unread items when the tab comes back
  function rearm() { document.querySelectorAll('.update:not(.read)').forEach(el => { observer.unobserve(el); observer.observe(el); }); }

  async function connect() {
    clearTimeout(timer); ctrl?.abort();
    if (document.hidden) return;
    const mine = ctrl = new AbortController();
    try {
      const r = await fetch('/api/notifications/stream', { headers: auth, signal: mine.signal });
      if (r.status === 401 || r.status === 403) return;
      if (!r.ok) throw new Error();
      wait = 5000;
      await refresh();
      const reader = r.body.getReader(), dec = new TextDecoder();
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        if (dec.decode(value).includes('data:')) {
          await refresh();
          if (onTrack && typeof loadMyOrders === 'function') loadMyOrders();
        }
      }
    } catch (e) {}
    if (mine.signal.aborted) return;
    timer = setTimeout(connect, wait); wait = Math.min(wait * 2, 60000);
  }

  document.addEventListener('visibilitychange', () => { if (document.hidden) { clearTimeout(timer); ctrl?.abort(); } else { connect(); rearm(); } });
  connect();
})();
