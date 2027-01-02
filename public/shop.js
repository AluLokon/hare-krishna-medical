// Category listing page (#shop / #shop=Category), menu bar, search suggestions, footer
(async function () {
  const $ = s => document.querySelector(s);
  const el = (tag, cls, html) => { const e = document.createElement(tag); if (cls) e.className = cls; if (html) e.innerHTML = html; return e; };
  const wa = t => 'https://wa.me/917846870485?text=' + encodeURIComponent(t);
  const PER = 12;
  let all = [];
  try { all = await (await fetch('/api/medicines')).json(); } catch (e) { return; }
  const cats = [...new Set(all.map(m => m.category).filter(Boolean))].sort();
  const pretty = c => c.charAt(0).toUpperCase() + c.slice(1);
  const main = $('.main-content'), grid = $('#productsGrid');

  // Menu bar
  const menu = el('nav', 'shop-menu', '<a href="#shop">Medicines</a><div class="drop"><button type="button">Shop by Categories ▾</button><div></div></div><a href="#shop">Healthcare Products</a><a href="#offers">Offers</a><a href="/track.html">Track Order</a><a href="#contact">Contact Us</a>');
  const drop = menu.querySelector('.drop');
  cats.forEach(c => { const a = el('a'); a.href = '#shop=' + encodeURIComponent(c); a.textContent = pretty(c); drop.lastChild.append(a); });
  drop.firstChild.onclick = () => drop.classList.toggle('open');
  drop.onclick = e => { if (e.target.tagName === 'A') drop.classList.remove('open'); };
  $('.cat-nav-wrap').before(menu);

  // Search suggestions from real product names
  const list = el('datalist'); list.id = 'medNames';
  all.forEach(m => list.append(new Option(m.name)));
  document.body.append(list); $('#searchInput').setAttribute('list', 'medNames');

  // Three columns
  const page = el('section', 'shop', `<div class="crumbs"></div><aside class="shop-left"></aside>
    <div class="shop-mid"><h1></h1><p></p>
      <div class="filters">
        <select id="fSort" aria-label="Sort"><option value="">Sort</option><option value="low">Price: low to high</option><option value="high">Price: high to low</option><option value="name">Name A–Z</option></select>
        <select id="fBrand" aria-label="Brand"></select>
        <select id="fPrice" aria-label="Price"><option value="">Price</option><option value="0-100">Under ₹100</option><option value="100-300">₹100 to ₹300</option><option value="300-1000000">₹300 and above</option></select>
        <label><input type="checkbox" id="fStock"> In stock</label><button type="button" id="fClear">Clear</button>
      </div><h2></h2><div class="slot"></div><div class="pages"></div></div>
    <aside class="shop-right">
      <div class="box"><b id="sideCount"></b><button type="button" class="solid" id="sideCart">View Cart</button></div>
      <div class="box"><b>Want to know more?</b><a href="#faq">Delivery and order help</a></div>
      <div class="box"><b>Found a problem?</b><a href="${wa('Hello, I want to report a problem on your website: ')}">Report a Problem</a></div>
      <div class="box"><b>Need Help?</b><p>Talk to the store.</p><a class="line" href="tel:7846870485">Call 78468 70485</a><a class="line" href="${wa('Hello, I need help with an order')}">WhatsApp</a></div>
      <div class="box">🚚 Home delivery<br>💵 Cash on delivery<br>📋 Prescription check for Rx medicines</div>
    </aside>`);
  main.prepend(page);
  const q = s => page.querySelector(s);

  [['', 'All Medicines'], ...cats.map(c => [c, pretty(c)])].forEach(([c, label]) => {
    const a = el('a', '', `<img src="/img/medicines.webp" alt=""><span></span>`);
    a.href = c ? '#shop=' + encodeURIComponent(c) : '#shop';
    a.dataset.cat = c; a.lastChild.textContent = label;
    const pic = new Image();
    pic.onload = () => { a.firstChild.src = pic.src; };
    if (c) pic.src = `/img/k-${c.toLowerCase().replace(/[^a-z]+/g, '-')}.webp`;
    q('.shop-left').append(a);
  });

  // Filtering, sorting and pagination wrap the normal product renderer
  let full = [], no = 1;
  const draw = renderProducts;
  const shopping = () => document.body.classList.contains('shop-on');
  function show() {
    const b = q('#fBrand').value, [lo, hi] = (q('#fPrice').value || '0-1000000').split('-').map(Number), s = q('#fSort').value;
    const rows = full.filter(m => (!b || m.brand === b) && +m.price >= lo && +m.price < hi && (!q('#fStock').checked || m.stock > 0));
    if (s) rows.sort((x, y) => s === 'name' ? x.name.localeCompare(y.name) : (s === 'low' ? 1 : -1) * (x.price - y.price));
    const total = Math.max(1, Math.ceil(rows.length / PER));
    no = Math.min(no, total);
    q('h2').textContent = rows.length + (rows.length === 1 ? ' product' : ' products');
    draw(rows.slice((no - 1) * PER, no * PER));
    const pages = q('.pages'); pages.textContent = '';
    if (total < 2) return;
    const add = (text, n, off) => {
      const btn = el('button'); btn.type = 'button'; btn.textContent = text; btn.disabled = off;
      if (n === no && +text === n) btn.className = 'on';
      btn.onclick = () => { no = n; show(); q('h1').scrollIntoView(); };
      pages.append(btn);
    };
    add('‹', no - 1, no === 1);
    const start = Math.max(1, Math.min(no - 2, total - 4));
    for (let n = start; n <= Math.min(total, start + 4); n++) add(String(n), n, false);
    add('›', no + 1, no === total);
  }
  renderProducts = function (items) {
    if (!shopping()) return draw(items);
    if (items !== currentDisplayed) { full = items.slice(); no = 1; }
    show();
  };
  ['#fSort', '#fBrand', '#fPrice', '#fStock'].forEach(s => q(s).onchange = () => { no = 1; show(); });
  q('#fClear').onclick = () => { ['#fSort', '#fBrand', '#fPrice'].forEach(s => q(s).value = ''); q('#fStock').checked = false; no = 1; show(); };
  q('#sideCart').onclick = () => Object.keys(cart).length ? openCart() : alert('Your cart is empty');
  const update = updateCartBar;
  updateCartBar = function () {
    update.apply(this, arguments);
    const n = Object.values(cart).reduce((a, b) => a + b, 0);
    q('#sideCount').textContent = n + (n === 1 ? ' item in cart' : ' items in cart');
  };
  updateCartBar();

  const home = { parent: grid.parentNode, next: grid.nextSibling };
  function route() {
    const h = decodeURIComponent(location.hash);
    if (h === '#offers') return $('.banners').scrollIntoView();
    if (h === '#faq' || h === '#contact') { document.body.classList.remove('shop-on'); home.parent.insertBefore(grid, home.next); return (h === '#faq' ? $('.info') : $('footer')).scrollIntoView(); }
    const m = h.match(/^#shop(?:=(.*))?$/);
    if (!m) {
      if (shopping()) { document.body.classList.remove('shop-on'); home.parent.insertBefore(grid, home.next); loadMedicines(); }
      return;
    }
    const cat = m[1] || '', title = cat ? pretty(cat) : 'All Medicines';
    document.body.classList.add('shop-on');
    q('.slot').append(grid);
    q('.crumbs').innerHTML = '<a href="#">Home</a> › <a href="#shop">All Categories</a> › <b></b>';
    q('.crumbs b').textContent = title;
    q('h1').textContent = title;
    q('.shop-mid p').textContent = `Order ${cat ? title.toLowerCase() : 'medicines'} from Sitaram Medical Store, Digapahandi.`;
    page.querySelectorAll('.shop-left a').forEach(a => a.classList.toggle('on', a.dataset.cat === cat));
    const items = all.filter(x => !cat || x.category === cat);
    const brand = q('#fBrand'); brand.textContent = ''; brand.add(new Option('Brand', ''));
    [...new Set(items.map(x => x.brand).filter(Boolean))].sort().forEach(b => brand.add(new Option(b)));
    ['#fSort', '#fPrice'].forEach(s => q(s).value = ''); q('#fStock').checked = false;
    items.forEach(x => medicineCache[x.id] = x);
    full = items; no = 1; show(); scrollTo(0, 0);
  }
  addEventListener('hashchange', route);
  $('#searchInput').addEventListener('input', () => { if (shopping()) q('h1').textContent = 'Search results'; });
  route();

  const col = (t, links) => `<div><strong>${t}</strong>${links.map(([n, h]) => `<a href="${h}">${n}</a>`).join('')}</div>`;
  $('footer').innerHTML = `<div class="foot">
    <div><strong>Sitaram Medical Store</strong><p>Chemist &amp; Druggist<br>Old Bus Stand, Opp. of Jio Mart, Digapahandi-761012, Ganjam, Odisha<br>Mon–Sat 8am–9pm · Sun 9am–1pm</p><a href="tel:7846870485">78468 70485</a><a href="tel:8898870485">88988 70485</a></div>
    ${col('Our Services', [['Order Medicines', '#shop'], ['Send Prescription', wa('Hello, I am sending my prescription')], ['Track Order', '/track.html'], ['My Account', '/account.html']])}
    ${col('Categories', [['All Medicines', '#shop'], ...cats.slice(0, 6).map(c => [pretty(c), '#shop=' + encodeURIComponent(c)])])}
    ${col('Customer Support', [['FAQs', '#faq'], ['WhatsApp Support', wa('Hello, I need help')], ['Report a Problem', wa('I want to report a problem: ')]])}
  </div><div class="footer-bottom">Payment: Cash on delivery · Online payment<br>© 2027 Sitaram Medical Store</div>`;
})();
