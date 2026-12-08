/* Market Pulse shell: theme, liquid glass, segmented controls, command palette, motion. Shared by every page. */
(() => {
  const root = document.documentElement;
  const media = window.matchMedia('(prefers-color-scheme: dark)');
  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)');
  const gsap = window.gsap;
  const MP = window.MP = window.MP || {};
  MP.reducedMotion = () => reduced.matches;

  /* ---------- Theme ---------- */
  const storedTheme = () => { try { return localStorage.getItem('mp-theme') || 'system'; } catch { return 'system'; } };
  const resolve = pref => pref === 'system' ? (media.matches ? 'dark' : 'light') : pref;
  MP.theme = () => root.dataset.theme || resolve(storedTheme());
  function applyTheme(pref, origin) {
    const next = resolve(pref);
    const commit = () => {
      root.dataset.theme = next;
      root.dataset.themePref = pref;
      root.style.colorScheme = next;
      const meta = document.querySelector('meta[name="theme-color"]');
      if (meta) meta.content = next === 'dark' ? '#0a0a0c' : '#f5f5f7';
      document.querySelectorAll('[data-theme-choice]').forEach(btn => {
        const on = btn.dataset.themeChoice === pref;
        btn.setAttribute('aria-checked', String(on));
        btn.classList.toggle('active', on);
      });
      document.querySelectorAll('.segmented').forEach(syncThumb);
    };
    const changed = root.dataset.theme && root.dataset.theme !== next;
    if (changed && origin && document.startViewTransition && !reduced.matches) {
      const r = origin.getBoundingClientRect();
      const x = r.left + r.width / 2, y = r.top + r.height / 2;
      const radius = Math.hypot(Math.max(x, innerWidth - x), Math.max(y, innerHeight - y));
      const transition = document.startViewTransition(commit);
      transition.ready.then(() => {
        root.animate({ clipPath:[`circle(0px at ${x}px ${y}px)`, `circle(${radius}px at ${x}px ${y}px)`] },
          { duration:620, easing:'cubic-bezier(.2,.8,.2,1)', pseudoElement:'::view-transition-new(root)' });
      }).catch(() => {});
    } else commit();
    if (changed) window.dispatchEvent(new CustomEvent('mp:themechange', { detail:{ theme:next } }));
  }
  MP.setTheme = (pref, origin) => {
    try { localStorage.setItem('mp-theme', pref); } catch {}
    applyTheme(pref, origin);
  };
  applyTheme(storedTheme());
  media.addEventListener('change', () => { if (storedTheme() === 'system') applyTheme('system'); });
  document.addEventListener('click', event => {
    const btn = event.target.closest('[data-theme-choice]');
    if (btn) MP.setTheme(btn.dataset.themeChoice, btn);
    const cycle = event.target.closest('[data-theme-cycle]');
    if (cycle) MP.setTheme(MP.theme() === 'dark' ? 'light' : 'dark', cycle);
  });

  /* ---------- Liquid glass refraction (Chromium supports SVG filters in backdrop-filter) ---------- */
  const chromium = !!navigator.userAgentData?.brands?.some(b => /Chromium/.test(b.brand));
  if (chromium && !reduced.matches) {
    // A smooth displacement map: edges bend the backdrop more than the centre, like a lens.
    const size = 128;
    const canvas = document.createElement('canvas'); canvas.width = canvas.height = size;
    const ctx = canvas.getContext('2d');
    const img = ctx.createImageData(size, size);
    for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
      const nx = x / (size - 1) * 2 - 1, ny = y / (size - 1) * 2 - 1;
      const edge = Math.pow(Math.max(Math.abs(nx), Math.abs(ny)), 3);
      const i = (y * size + x) * 4;
      img.data[i] = 128 + nx * edge * 127; img.data[i + 1] = 128 + ny * edge * 127; img.data[i + 2] = 128; img.data[i + 3] = 255;
    }
    ctx.putImageData(img, 0, 0);
    const ns = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(ns, 'svg');
    svg.setAttribute('aria-hidden', 'true'); svg.setAttribute('width', '0'); svg.setAttribute('height', '0');
    svg.style.position = 'absolute';
    svg.innerHTML = `<filter id="mp-lens" x="0" y="0" width="100%" height="100%" color-interpolation-filters="sRGB">
      <feImage href="${canvas.toDataURL()}" preserveAspectRatio="none" result="map"/>
      <feDisplacementMap in="SourceGraphic" in2="map" scale="38" xChannelSelector="R" yChannelSelector="G"/></filter>`;
    document.body.prepend(svg);
    root.classList.add('lg-refract');
  }

  /* ---------- Segmented controls with a liquid thumb ---------- */
  const thumbTargets = new WeakMap();
  function syncThumb(group, animate) {
    const thumb = group.querySelector('.segmented-thumb');
    const active = group.querySelector('.active, [aria-checked="true"], [aria-selected="true"]');
    if (!thumb) return;
    if (!active || active.offsetParent === null) {
      thumbTargets.delete(thumb);
      gsap?.killTweensOf(thumb);
      thumb.style.opacity = '0'; return;
    }
    const g = group.getBoundingClientRect(), a = active.getBoundingClientRect();
    if (!g.width) return;
    const target = { x:a.left - g.left, y:a.top - g.top, width:a.width, height:a.height, opacity:1 };
    const previous = thumbTargets.get(thumb);
    if (animate && previous && Object.keys(target).every(key => previous[key] === target[key])) return;
    thumbTargets.set(thumb, target);
    if (gsap && animate && !reduced.matches && thumb.dataset.ready) {
      gsap.killTweensOf(thumb);
      gsap.to(thumb, { ...target, duration:.55, ease:'elastic.out(1,.78)' });
      gsap.fromTo(thumb, { scaleY:1 }, { scaleY:.86, duration:.12, yoyo:true, repeat:1, ease:'power2.out' });
    } else if (gsap) { gsap.killTweensOf(thumb); gsap.set(thumb, { ...target, scaleY:1 }); }
    else Object.assign(thumb.style, { transform:`translate(${target.x}px,${target.y}px)`, width:`${target.width}px`, height:`${target.height}px`, opacity:'1' });
    thumb.dataset.ready = '1';
  }
  MP.syncSegmented = (scope = document, animate = true) => scope.querySelectorAll('.segmented').forEach(g => syncThumb(g, animate));
  function prepareSegmented() {
    document.querySelectorAll('.segmented').forEach(group => {
      if (!group.querySelector('.segmented-thumb')) {
        const thumb = document.createElement('span');
        thumb.className = 'segmented-thumb'; thumb.setAttribute('aria-hidden', 'true');
        group.prepend(thumb);
      }
      if (!group.dataset.bound) {
        group.dataset.bound = '1';
        new MutationObserver(records => {
          if (records.some(record => record.target.getAttribute(record.attributeName) !== record.oldValue)) syncThumb(group, true);
        }).observe(group, { subtree:true, attributes:true, attributeOldValue:true, attributeFilter:['class', 'aria-checked', 'aria-selected'] });
      }
      syncThumb(group, false);
    });
  }
  prepareSegmented();
  let resizeFrame = null;
  addEventListener('resize', () => {
    if (resizeFrame !== null) return;
    resizeFrame = requestAnimationFrame(() => { resizeFrame = null; MP.syncSegmented(document, false); });
  });
  document.fonts?.ready.then(() => MP.syncSegmented(document, false));

  /* ---------- Sidebar collapse ---------- */
  const toggle = document.getElementById('sidebarToggle');
  if (toggle) {
    const sync = () => {
      const collapsed = document.body.classList.contains('sidebar-collapsed');
      toggle.setAttribute('aria-expanded', String(!collapsed));
      toggle.setAttribute('aria-label', collapsed ? 'Открыть боковое меню' : 'Свернуть боковое меню');
    };
    try { document.body.classList.toggle('sidebar-collapsed', localStorage.getItem('mp-sidebar-collapsed') === '1'); } catch {}
    sync();
    toggle.addEventListener('click', () => {
      document.body.classList.toggle('sidebar-collapsed'); sync();
      try { localStorage.setItem('mp-sidebar-collapsed', document.body.classList.contains('sidebar-collapsed') ? '1' : '0'); } catch {}
      setTimeout(() => MP.syncSegmented(document, false), 320);
    });
  }

  /* ---------- Favourites count on pages without the screener ---------- */
  const fav = document.getElementById('favCount');
  if (fav && !document.getElementById('rows')) {
    try { const saved = JSON.parse(localStorage.getItem('mp-favorites') || '[]'); fav.textContent = Array.isArray(saved) ? saved.length : 0; } catch {}
  }

  /* ---------- UTC clock ---------- */
  const clock = document.querySelector('#terminalClock b');
  if (clock) {
    const fmt = new Intl.DateTimeFormat('ru-RU', { hour:'2-digit', minute:'2-digit', second:'2-digit', timeZone:'UTC', hourCycle:'h23' });
    const tick = () => { clock.textContent = fmt.format(new Date()); };
    let clockTimer = null;
    function syncClock() {
      clearInterval(clockTimer); clockTimer = null;
      if (document.hidden) return;
      tick(); clockTimer = setInterval(tick, 1000);
    }
    document.addEventListener('visibilitychange', syncClock);
    syncClock();
  }

  /* ---------- Motion helpers ---------- */
  MP.reveal = (targets, opts = {}) => {
    if (!gsap || reduced.matches) return;
    const list = gsap.utils.toArray(targets);
    if (!list.length) return;
    gsap.from(list, { opacity:0, y:opts.y ?? 14, duration:opts.duration ?? .7, ease:'power3.out', stagger:opts.stagger ?? .06, delay:opts.delay ?? 0, clearProps:'opacity,transform' });
  };
  MP.revealOnScroll = selector => {
    const items = [...document.querySelectorAll(selector)];
    if (!gsap || reduced.matches || !('IntersectionObserver' in window)) return;
    items.forEach(el => { el.style.opacity = '0'; el.style.transform = 'translateY(18px)'; });
    const io = new IntersectionObserver(entries => entries.forEach(entry => {
      if (!entry.isIntersecting) return;
      io.unobserve(entry.target);
      gsap.to(entry.target, { opacity:1, y:0, duration:.8, ease:'power3.out', clearProps:'opacity,transform' });
    }), { rootMargin:'0px 0px -8% 0px' });
    items.forEach(el => io.observe(el));
  };
  MP.countTo = (el, to, format) => {
    if (!el || !Number.isFinite(to)) return;
    const from = Number(el.dataset.value);
    el.dataset.value = String(to);
    if (!gsap || reduced.matches || !Number.isFinite(from) || from === to) { el.textContent = format(to); return; }
    const obj = { v:from };
    gsap.to(obj, { v:to, duration:.9, ease:'power2.out', onUpdate:() => { el.textContent = format(obj.v); }, onComplete:() => { el.textContent = format(to); } });
  };

  /* ---------- Command palette (⌘K) ---------- */
  const providers = [];
  MP.palette = { register: fn => providers.push(fn), open: () => openPalette() };
  const baseCommands = () => [
    { group:'Страницы', label:'Обзор рынка', hint:'Скринер', icon:'grid', run:() => { location.href = '/'; } },
    ...[
      ['Графики','/charts'], ['Market Radar','/radar'], ['Smart Money Scanner','/structure'],
      ['Арбитраж','/arbitrage'], ['Ликвидации','/liquidations'], ['Order Flow','/orderflow'],
      ['Whale Tracker','/whales'], ['Multichart','/multichart'], ['Уведомления','/alerts'],
      ['Торговый журнал','/journal'], ['AI Intelligence','/intelligence'], ['Настройки','/settings']
    ].map(([label, href]) => ({ group:'Терминал', label, hint:'Аналитика', icon:'chart', run:() => { location.href = href; } })),
    { group:'Страницы', label:'Ликвидность и стакан', hint:'Order book', icon:'depth', run:() => { location.href = '/liquidity'; } },
    { group:'Страницы', label:'Новости', hint:'Мировая лента', icon:'news', run:() => { location.href = '/news'; } },
    { group:'Страницы', label:'Экономический календарь', hint:'События недели', icon:'calendar', run:() => { location.href = '/news#calendar'; } },
    { group:'Оформление', label:'Светлая тема', hint:'Тема', icon:'sun', run:() => MP.setTheme('light') },
    { group:'Оформление', label:'Тёмная тема', hint:'Тема', icon:'moon', run:() => MP.setTheme('dark') },
    { group:'Оформление', label:'Как в системе', hint:'Тема', icon:'auto', run:() => MP.setTheme('system') }
  ];
  let dialog, input, list, items = [], cursor = 0, lastFocus = null;
  const icons = {
    grid:'<path d="M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z"/>',
    depth:'<path d="M3 6h18M6 12h12M9 18h6"/>',
    news:'<path d="M4 5h16v14H4zM8 9h8M8 13h8M8 17h5"/>',
    calendar:'<path d="M4 6h16v14H4zM4 10h16M8 3v5M16 3v5"/>',
    sun:'<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M2 12h2M20 12h2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/>',
    moon:'<path d="M20 14.5A8 8 0 1 1 9.5 4a6.5 6.5 0 0 0 10.5 10.5z"/>',
    auto:'<circle cx="12" cy="12" r="8"/><path d="M12 4v16" />',
    coin:'<circle cx="12" cy="12" r="8"/><path d="M9.5 9h4a1.5 1.5 0 0 1 0 3h-4h4.5a1.5 1.5 0 0 1 0 3h-4.5M11 7.5v9"/>',
    chart:'<path d="M4 18l5-6 4 3 7-9"/>',
    action:'<path d="M5 12h14M13 6l6 6-6 6"/>'
  };
  const svgIcon = name => `<svg viewBox="0 0 24 24" aria-hidden="true">${icons[name] || icons.action}</svg>`;
  const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[c]));
  function build() {
    dialog = document.createElement('div');
    dialog.className = 'palette-backdrop';
    dialog.hidden = true;
    dialog.innerHTML = `<div class="palette glass" role="dialog" aria-modal="true" aria-label="Быстрый переход">
      <div class="palette-field"><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="M20 20l-4-4"/></svg>
      <input type="text" placeholder="Инструмент, страница или действие…" autocomplete="off" spellcheck="false" aria-label="Поиск команды" role="combobox" aria-expanded="true" aria-controls="paletteList"><kbd>esc</kbd></div>
      <div class="palette-list" id="paletteList" role="listbox"></div></div>`;
    document.body.append(dialog);
    input = dialog.querySelector('input'); list = dialog.querySelector('.palette-list');
    dialog.addEventListener('mousedown', e => { if (e.target === dialog) closePalette(); });
    input.addEventListener('input', () => { cursor = 0; renderPalette(); });
    input.addEventListener('keydown', e => {
      if (e.key === 'ArrowDown') { e.preventDefault(); cursor = Math.min(items.length - 1, cursor + 1); paint(); }
      else if (e.key === 'ArrowUp') { e.preventDefault(); cursor = Math.max(0, cursor - 1); paint(); }
      else if (e.key === 'Enter') { e.preventDefault(); choose(items[cursor]); }
      else if (e.key === 'Escape') { e.preventDefault(); closePalette(); }
      else if (e.key === 'Tab') e.preventDefault();
    });
    list.addEventListener('click', e => { const el = e.target.closest('[data-index]'); if (el) choose(items[Number(el.dataset.index)]); });
    list.addEventListener('mousemove', e => { const el = e.target.closest('[data-index]'); if (el && Number(el.dataset.index) !== cursor) { cursor = Number(el.dataset.index); paint(); } });
  }
  function renderPalette() {
    const q = input.value.trim().toLowerCase();
    const all = [...providers.flatMap(fn => { try { return fn() || []; } catch { return []; } }), ...baseCommands()];
    const scored = all.map(item => {
      const hay = `${item.label} ${item.hint || ''} ${item.keywords || ''}`.toLowerCase();
      if (!q) return { item, score:item.group === 'Страницы' ? 2 : item.group === 'Инструменты' ? 1 : 0 };
      const idx = hay.indexOf(q);
      if (idx < 0) return null;
      return { item, score:(item.label.toLowerCase().startsWith(q) ? 10 : 0) + (idx === 0 ? 5 : 0) - idx / 100 };
    }).filter(Boolean).sort((a, b) => b.score - a.score).slice(0, q ? 12 : 9).map(x => x.item);
    items = scored;
    let group = '';
    list.innerHTML = items.length ? items.map((item, i) => {
      const head = item.group !== group ? `<div class="palette-group">${esc(group = item.group)}</div>` : '';
      return `${head}<div class="palette-item" role="option" id="pal-${i}" data-index="${i}" aria-selected="${i === cursor}">
        <span class="palette-icon">${item.logo ? `<img src="${esc(item.logo)}" alt="" width="20" height="20">` : svgIcon(item.icon)}</span>
        <span class="palette-label">${esc(item.label)}</span>${item.meta ? `<span class="palette-meta ${esc(item.metaTone || '')}">${esc(item.meta)}</span>` : ''}
        <span class="palette-hint">${esc(item.hint || '')}</span></div>`;
    }).join('') : '<div class="palette-empty">Ничего не найдено</div>';
    paint();
  }
  function paint() {
    list.querySelectorAll('[data-index]').forEach(el => el.setAttribute('aria-selected', String(Number(el.dataset.index) === cursor)));
    const active = list.querySelector(`[data-index="${cursor}"]`);
    input.setAttribute('aria-activedescendant', active ? active.id : '');
    active?.scrollIntoView({ block:'nearest' });
  }
  function choose(item) { if (!item) return; closePalette(); setTimeout(() => item.run(), 0); }
  function openPalette() {
    if (!dialog) build();
    if (!dialog.hidden) return;
    lastFocus = document.activeElement;
    dialog.hidden = false; input.value = ''; cursor = 0; renderPalette();
    document.body.classList.add('palette-open');
    input.focus();
    if (gsap && !reduced.matches) {
      gsap.fromTo(dialog, { opacity:0 }, { opacity:1, duration:.18 });
      gsap.fromTo(dialog.querySelector('.palette'), { opacity:0, scale:.96, y:-8 }, { opacity:1, scale:1, y:0, duration:.32, ease:'back.out(1.6)' });
    }
  }
  function closePalette() {
    if (!dialog || dialog.hidden) return;
    dialog.hidden = true; document.body.classList.remove('palette-open');
    lastFocus?.focus?.();
  }
  document.addEventListener('keydown', e => {
    if (e.key.toLowerCase() === 'k' && (e.metaKey || e.ctrlKey) && !e.altKey) { e.preventDefault(); dialog && !dialog.hidden ? closePalette() : openPalette(); }
  });
  document.addEventListener('click', e => { if (e.target.closest('[data-open-palette]')) openPalette(); });
  const mac = /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);
  document.querySelectorAll('[data-mod-key]').forEach(el => { el.textContent = mac ? '⌘' : 'Ctrl'; });

  /* ---------- Page entrance ---------- */
  MP.reveal('.reveal', { stagger:.05 });
})();
