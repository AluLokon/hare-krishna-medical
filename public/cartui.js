// Add to Cart → choose quantity → View Cart. The cart is also kept after a page refresh.
(function () {
  const KEY = 'savedCart';
  let ready = false;

  function decorate() {
    document.querySelectorAll('#productsGrid .product-card').forEach((card, i) => {
      const p = currentDisplayed[i], foot = card.querySelector('.product-footer');
      if (!p || !foot || p.stock === 0) return;
      const picker = () => {
        const s = document.createElement('select');
        s.className = 'qty-select';
        s.setAttribute('aria-label', 'Quantity of ' + p.name);
        const max = Math.max(cart[p.id] || 0, Math.min(Number(p.stock) || 10, 10));
        s.add(new Option(cart[p.id] ? 'Remove' : 'Select quantity', 0));
        for (let n = 1; n <= max; n++) s.add(new Option('Qty ' + n, n));
        s.value = cart[p.id] || 0;
        s.onchange = () => {
          const n = Number(s.value);
          medicineCache[p.id] = p;
          if (n) cart[p.id] = n; else delete cart[p.id];
          renderProducts(currentDisplayed);
          updateCartBar();
        };
        return s;
      };
      foot.querySelector('.add-btn, .qty-control')?.remove();
      if (cart[p.id]) return foot.append(picker());
      const b = document.createElement('button');
      b.className = 'add-full';
      b.textContent = 'Add to Cart';
      b.onclick = () => { const s = picker(); b.replaceWith(s); s.focus(); try { s.showPicker(); } catch (e) {} };
      foot.append(b);
    });
  }

  const render = renderProducts;
  renderProducts = function () { render.apply(this, arguments); decorate(); };

  // Header Cart icon with a red item count
  const head = document.createElement('button');
  head.className = 'head-cart cart-icon';
  head.innerHTML = '<span class="ci"><svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="9" cy="20" r="1.5"/><circle cx="18" cy="20" r="1.5"/><path d="M2 3h3l2.5 12h11L21 7H6"/></svg><b hidden></b></span> Cart';
  head.onclick = () => Object.keys(cart).length ? openCart() : alert('Your cart is empty');
  document.querySelector('.header-inner').append(head);

  const update = updateCartBar;
  updateCartBar = function () {
    update.apply(this, arguments);
    const count = Object.values(cart).reduce((a, b) => a + b, 0);
    const badge = head.querySelector('b');
    badge.hidden = !count;
    badge.textContent = count > 99 ? '99+' : count;
    const banner = document.getElementById('deliveryBanner');
    if (banner && !banner.querySelector('span')) banner.innerHTML = '<span>' + banner.innerHTML + '</span>';
    if (ready) localStorage.setItem(KEY, JSON.stringify(cart));
  };

  (async function restore() {
    let saved = {};
    try { saved = JSON.parse(localStorage.getItem(KEY)) || {}; } catch (e) {}
    const ids = Object.keys(saved);
    if (ids.length) {
      const res = await fetch('/api/medicines/byids?ids=' + ids.join(',')).catch(() => null);
      if (!res?.ok) return;
      for (const m of await res.json()) {
        const n = Math.min(saved[m.id], m.stock);
        if (n > 0 && !cart[m.id]) { medicineCache[m.id] = m; cart[m.id] = n; }
      }
    }
    ready = true;
    updateCartBar();
    renderProducts(currentDisplayed);
  })();
  decorate();
})();
