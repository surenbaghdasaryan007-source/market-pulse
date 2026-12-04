/* Shared navigation and keyboard semantics for every Market Pulse workspace. */
(function () {
  const paths = {
    overview: "M3 3h7v7H3z M14 3h7v7h-7z M3 14h7v7H3z M14 14h7v7h-7z",
    charts:
      "M5 3v18 M2 8h6v7H2z M13 2v20 M10 5h6v8h-6z M21 3v18 M18 12h6v5h-6z",
    depth: "M3 6h18 M3 12h13 M3 18h8",
    news: "M4 3h16v18H4z M8 7h8 M8 11h8 M8 15h5",
    calendar: "M4 5h16v16H4z M8 2v6 M16 2v6 M4 10h16",
    star: "m12 3 2.8 5.7 6.2.9-4.5 4.4 1.1 6.2-5.6-3-5.6 3 1.1-6.2L3 9.6l6.2-.9z",
  };
  const icon = (name) =>
    `<svg viewBox="0 0 26 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round" aria-hidden="true"><path d="${paths[name]}"/></svg>`;
  let aside = document.querySelector(".sidebar");
  if (!aside) {
    const app = document.createElement("div");
    app.className = "app";
    const main = document.createElement("div");
    main.className = "main page-shell";
    for (const node of [...document.body.children])
      if (
        node.tagName !== "SCRIPT" &&
        node.tagName !== "LINK" &&
        !node.classList.contains("skip-link")
      )
        main.append(node);
    aside = document.createElement("aside");
    aside.className = "sidebar";
    aside.innerHTML =
      '<a class="brand" href="/"><span class="brand-mark">✳</span><span>market<span class="brand-light">pulse</span><small>ANALYTICS TERMINAL</small></span></a><div class="side-label">РАБОЧЕЕ ПРОСТРАНСТВО</div><nav aria-label="Основная навигация"><a class="nav-item" href="/">Обзор рынка</a><a class="nav-item" href="/liquidity">Ликвидность</a><a class="nav-item" href="/news">Новости</a></nav><div class="sidebar-bottom"><div class="side-footer"><span class="avatar">M</span><span><strong>Market Pulse</strong><small>Рынок в деталях</small></span></div></div>';
    app.append(aside, main);
    document.body.prepend(app);
    const toggle = document.createElement("button");
    toggle.className = "shell-menu square-btn";
    toggle.setAttribute("aria-label", "Свернуть боковое меню");
    toggle.setAttribute("aria-expanded", "true");
    toggle.textContent = "☰";
    main.querySelector("header")?.prepend(toggle);
    toggle.addEventListener("click", () => {
      document.body.classList.toggle("sidebar-collapsed");
      toggle.setAttribute(
        "aria-expanded",
        String(!document.body.classList.contains("sidebar-collapsed")),
      );
      try {
        localStorage.setItem(
          "mp-sidebar-collapsed",
          document.body.classList.contains("sidebar-collapsed") ? "1" : "0",
        );
      } catch {}
    });
  }
  try{if(location.pathname==='/alerts'||JSON.parse(localStorage.getItem('mp-alerts')||'[]').some(r=>r.enabled!==false)){const script=document.createElement('script');script.src='/alerts-runtime.js';document.head.append(script)}}catch{}
  const pulseMark =
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2 12h5l3-7 4 14 3-7h5"/></svg>';
  aside.querySelector(".brand-mark").innerHTML = pulseMark;
  aside.querySelector(".brand small").textContent = "ANALYTICS TERMINAL";
  const pageBrand = document.querySelector(".news-page-brand");
  if (pageBrand)
    pageBrand.innerHTML =
      '<span class="brand-mark">' +
      pulseMark +
      "</span><span><strong>market</strong>pulse</span>";
  const nav = aside.querySelector("nav"), current = location.pathname;
  function buildNav() {
    const model=window.MPNav;if(!model)return;
    let pinned=[],closed=[];
    try{pinned=JSON.parse(localStorage.getItem('mp-pinned-sections')||'[]');closed=JSON.parse(localStorage.getItem('mp-closed-categories')||'[]')}catch{}
    const navIcon=(id)=>icon(paths[id]?id:id==='liquidity'?'depth':id==='favorites'?'star':id==='calendar'?'calendar':'charts');
    const item=([id,label,href],pin=true)=>`<div class="nav-row"><a class="nav-item ${id==='charts'?'nav-charts':''} ${(location.pathname+location.hash===href || href===current && !location.hash)?'active':''}" href="${href}" ${(href===current&&!location.hash)?'aria-current="page"':''}>${navIcon(id)}<span>${label}</span></a>${pin?`<button class="nav-pin" data-pin="${id}" aria-label="Закрепить ${label}" aria-pressed="${pinned.includes(id)}">☆</button>`:''}</div>`;
    const legacyFavorite=nav.querySelector("#sideFavorites");
    nav.innerHTML=`<div class="nav-pinned">${model.items.filter(i=>pinned.includes(i[0])).map(i=>item(i,false)).join('')}</div>`+model.groups.map(([title,items],i)=>`<details class="nav-category" data-category="${i}" ${closed.includes(i)?'':'open'}><summary>${title}</summary>${items.map(x=>item(x)).join('')}</details>`).join('');
    if(legacyFavorite){const a=nav.querySelector('a[href="/?favorites=1"]');if(a)a.replaceWith(legacyFavorite)}
    nav.querySelectorAll('[data-pin]').forEach(b=>b.onclick=()=>{const id=b.dataset.pin;pinned=pinned.includes(id)?pinned.filter(x=>x!==id):[...pinned,id];localStorage.setItem('mp-pinned-sections',JSON.stringify(pinned));buildNav()});
    nav.querySelectorAll('details').forEach(d=>d.ontoggle=()=>{closed=[...nav.querySelectorAll('details:not([open])')].map(x=>Number(x.dataset.category));localStorage.setItem('mp-closed-categories',JSON.stringify(closed))});
  }
  function search(){
    if(!window.MPNav)return;
    let dialog=document.querySelector('#commandPalette');
    if(!dialog){dialog=document.createElement('dialog');dialog.id='commandPalette';dialog.className='search-dialog';dialog.innerHTML='<button type="button" aria-label="Закрыть поиск">×</button><h2>Быстрый переход</h2><input aria-label="Поиск актива или инструмента" placeholder="BTC, ликвидность, журнал…"><div class="search-results"></div>';document.body.append(dialog);dialog.querySelector('button').onclick=()=>dialog.close();const input=dialog.querySelector('input');const render=()=>{const q=input.value.toLowerCase();const list=[...MPNav.items.map(i=>[i[1],i[2]]),...MPNav.assets.map(a=>[a,'/charts?exchange=kraken&symbol='+a+'USD'])];dialog.querySelector('.search-results').replaceChildren(...list.filter(x=>x[0].toLowerCase().includes(q)).map(([label,href])=>{const a=document.createElement('a');a.href=href;a.textContent=label;return a}))};input.oninput=render;render()}
    dialog.showModal();dialog.querySelector('input').focus();
  }
  document.addEventListener('keydown',e=>{if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='k'){e.preventDefault();search()}});
  document.querySelector('#globalSearch')?.addEventListener('click',search);
  const loadTools=()=>{if(!document.querySelector('script[src="/workspace-tools.js"]')){const s=document.createElement('script');s.src='/workspace-tools.js';document.head.append(s)}};
  if(window.MPNav){buildNav();loadTools()}else{const script=document.createElement('script');script.src='/navigation.js';script.onload=()=>{buildNav();loadTools()};document.head.append(script)}
  if(!document.querySelector('link[href="/expansion.css"]')){const css=document.createElement('link');css.rel='stylesheet';css.href='/expansion.css';document.head.append(css)}
  if (current !== "/") {
    document
      .querySelector("#sideFavorites")
      ?.addEventListener("click", () => (location.href = "/?favorites=1"));
    document
      .querySelectorAll("[data-side]")
      .forEach((b) =>
        b.addEventListener(
          "click",
          () =>
            (location.href =
              "/?category=" + encodeURIComponent(b.dataset.side)),
        ),
      );
  }
  const mobile = document.querySelector(".mobile-nav");
  if (mobile && !mobile.querySelector('[href="/charts"]')) {
    const a = document.createElement("a");
    a.href = "/charts";
    a.textContent = "Графики";
    mobile.querySelector("a")?.after(a);
  }
  if (current === "/news" || current === "/liquidity") {
    const header = document.querySelector(".news-page-header"),
      mobileNav = document.createElement("nav");
    mobileNav.className = "terminal-mobile-nav";
    mobileNav.setAttribute("aria-label", "Разделы");
    mobileNav.innerHTML =
      '<a href="/">Обзор</a><a href="/charts">Графики</a><a href="/liquidity">Ликвидность</a><a href="/news">Новости</a>';
    header?.after(mobileNav);
  }
  try {
    document.body.classList.toggle(
      "sidebar-collapsed",
      localStorage.getItem("mp-sidebar-collapsed") === "1",
    );
  } catch {}
  document.querySelectorAll("button").forEach((b) => {
    if (!b.type) b.type = "button";
  });
})();
