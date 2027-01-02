(function () {
  const $ = s => document.querySelector(s);
  const go = s => $(s)?.scrollIntoView({ behavior: 'smooth' });

  // Health concern pictures: add public/img/c-<name>.webp to replace an icon
  const cards = [...document.querySelectorAll('.condition-card')];
  cards.forEach(c => {
    const key = (c.getAttribute('onclick') || '').match(/'(\w+)'/)?.[1], icon = c.querySelector('.cond-icon');
    if (!key || !icon) return;
    const img = new Image();
    img.alt = ''; img.className = 'cond-img';
    img.onload = () => icon.replaceWith(img);
    img.src = `/img/c-${key}.webp`;
  });
  if (cards.length > 6) {
    const more = document.createElement('button');
    more.className = 'more-btn';
    let open = false;
    const draw = () => { cards.slice(6).forEach(c => c.style.display = open ? '' : 'none'); more.textContent = open ? 'Show fewer' : 'View all concerns'; };
    more.onclick = () => { open = !open; draw(); };
    $('.conditions-grid').after(more); draw();
  }

  // Shop by category, built from the categories in the database
  const nav = $('#catNav'), grid = $('.conditions-grid');
  const wrap = document.createElement('section');
  wrap.innerHTML = '<div class="section-header"><h2>Shop by Category</h2></div><div class="cat-tiles"></div>';
  grid.closest('.main-content').querySelector('.banners').before(wrap);
  const build = () => {
    const box = wrap.querySelector('.cat-tiles');
    box.textContent = '';
    [...nav.querySelectorAll('.nav-btn')].slice(1).forEach(btn => {
      const t = document.createElement('button');
      t.textContent = btn.textContent;
      t.onclick = () => { btn.click(); setTimeout(() => go('.products'), 300); };
      box.append(t);
    });
    wrap.hidden = !box.children.length;
  };
  new MutationObserver(build).observe(nav, { childList: true });
  build();

  // Offers shortcut
  const offers = document.createElement('button');
  offers.className = 'head-cart offers'; offers.textContent = '🏷️ Offers';
  offers.onclick = () => go('.banners');
  $('.header-inner').append(offers);
})();
