import "/trade-history.js";
import {
  content,
  ctx,
  qualified,
  api,
  esc,
  fmt,
  table,
  row,
  store,
  script,
} from "/workbench.js";
export async function mount() {
  await script("/whale-core.js");
  await script("/data-client.js");
  let addresses = store
      .get("whale-wallets", [])
      .filter((x) => /^0x[a-fA-F0-9]{40}$/.test(x))
      .slice(0, 8),
    states = store.get("whale-states", {}),
    changes = store.get("whale-changes", []),
    timer = null;
  content.innerHTML = `<div class="tool-panel"><h2>Публичные позиции конкретных кошельков · Hyperliquid</h2><div class="tool-toolbar"><label>Адрес EVM <input id="walletAddress" placeholder="0x…" maxlength="42" size="44"></label><button id="addWallet">Наблюдать / ☆</button><button id="discoverWallets">Найти адреса в последних сделках</button><label>Позиция от USDC <input id="walletMin" type="number" min="0" value="${store.get("whale-min", 100000)}"></label><button id="refreshWallets">Обновить</button></div><p id="walletStatus" class="tool-status"></p><div id="walletCandidates"></div><div id="wallets"></div></div><h2>Изменения между снимками</h2><div id="walletChanges"></div><h2>Анонимные крупные исполнения · ${esc(ctx.asset)}</h2><div class="tool-toolbar"><label>Биржа <select id="whaleTradeVenue"><option>kraken</option><option>hyperliquid</option><option>binance</option><option>bybit</option></select></label><label>От суммы котировки <input id="whaleTradeMin" type="number" min="0" value="100000"></label></div><div id="whaleTrades"></div><p class="tool-note">Отслеживаются только выбранные публичные адреса, максимум 8, по 3 запроса одновременно раз в 30с. Размер позиции — публичный снимок Hyperliquid; изменения обнаруживаются между снимками и могут пропустить промежуточные сделки. Анонимная лента не связывается с кошельками. Это не все киты рынка. Избранное и история изменений хранятся только в этом браузере.</p>`;
  if(qualified && ctx.venue!=="hyperliquid:perp"){
    document.querySelector("#discoverWallets").disabled=true;
    document.querySelector("#walletCandidates").textContent="Биржа не раскрывает адреса участников этих сделок. Ручной список относится только к публичным адресам Hyperliquid.";
  }
  const renderChanges = () =>
    (document.querySelector("#walletChanges").innerHTML = table(
      ["Время", "Адрес", "Актив", "Событие", "Было", "Стало"],
      changes
        .slice(-100)
        .reverse()
        .map((c) =>
          row([
            new Date(c.time).toLocaleString(),
            esc(c.address.slice(0, 8) + "…"),
            esc(c.asset),
            esc(c.type),
            fmt(c.old, 5),
            fmt(c.next, 5),
          ]),
        ),
    ));
  async function refresh() {
    const min = +document.querySelector("#walletMin").value;
    store.set("whale-min", min);
    document.querySelector("#walletStatus").textContent = "REST · обновление…";
    const results = [];
    for (let i = 0; i < addresses.length; i += 3)
      results.push(
        ...(await Promise.allSettled(
          addresses.slice(i, i + 3).map(async (address) => {
            const d = await api("/api/lab/wallet?address=" + address);
            const next = WhaleCore.positions(d.state);
            if (states[address])
              changes.push(
                ...WhaleCore.changes(states[address], next).map((c) => ({
                  ...c,
                  address,
                  time: d.time,
                })),
              );
            states[address] = next;
            return { d, positions: next, address };
          }),
        )),
      );
    changes = changes.slice(-300);
    store.set("whale-states", states);
    store.set("whale-changes", changes);
    document.querySelector("#walletStatus").textContent =
      `REST · Hyperliquid · ${new Date().toLocaleTimeString()} · адресов ${addresses.length}`;
    document.querySelector("#wallets").innerHTML =
      results
        .map((r, i) =>
          r.status === "rejected"
            ? `<p class="tool-error">${esc(addresses[i])}: OFFLINE · ${esc(r.reason.message)}</p>`
            : `<details class="tool-panel" open><summary>${esc(r.value.address)} <button data-remove="${r.value.address}">Убрать</button></summary>${table(
                [
                  "Актив",
                  "Long/Short",
                  "Размер",
                  "≈ USDC",
                  "Вход",
                  "Ликвидация",
                  "uPnL",
                  "Плечо",
                ],
                r.value.positions
                  .filter((p) => p.value !== null && p.value >= min)
                  .map((p) =>
                    row([
                      esc(p.asset),
                      p.side,
                      fmt(p.size, 5),
                      fmt(p.value),
                      fmt(p.entry),
                      fmt(p.liquidation),
                      fmt(p.pnl),
                      fmt(p.leverage),
                    ]),
                  ),
              )}<details><summary>Доступные исполнения кошелька</summary>${
                r.value.d.fills === null
                  ? "<p>OFFLINE · история исполнений недоступна</p>"
                  : table(
                      [
                        "Время",
                        "Актив",
                        "Направление",
                        "Цена",
                        "Размер",
                        "Комиссия",
                      ],
                      r.value.d.fills
                        .slice(0, 50)
                        .map((f) =>
                          row([
                            new Date(f.time).toLocaleString(),
                            esc(f.coin),
                            esc(f.dir),
                            fmt(+f.px),
                            fmt(+f.sz, 5),
                            fmt(+f.fee, 5),
                          ]),
                        ),
                    )
              }</details></details>`,
        )
        .join("") ||
      '<p class="tool-note">Добавьте публичный адрес или найдите адреса в недавних сделках. Готового списка «всех китов» нет.</p>';
    document.querySelectorAll("[data-remove]").forEach(
      (b) =>
        (b.onclick = () => {
          addresses = addresses.filter((x) => x !== b.dataset.remove);
          delete states[b.dataset.remove];
          store.set("whale-wallets", addresses);
          refresh();
        }),
    );
    renderChanges();
  }
  document.querySelector("#addWallet").onclick = () => {
    const address = document
      .querySelector("#walletAddress")
      .value.trim()
      .toLowerCase();
    if (!/^0x[a-f0-9]{40}$/.test(address)) {
      document.querySelector("#walletStatus").textContent = "Неверный адрес";
      return;
    }
    if (addresses.length >= 8 && !addresses.includes(address)) {
      document.querySelector("#walletStatus").textContent = "Лимит 8 адресов";
      return;
    }
    addresses = [...new Set([...addresses, address])];
    store.set("whale-wallets", addresses);
    refresh();
  };
  document.querySelector("#discoverWallets").onclick = async () => {
    try {
      const params=qualified?{venue:ctx.venue,product:ctx.product}:{asset:ctx.asset};
      const d = await api("/api/lab/whale-candidates?" + new URLSearchParams(params));
      const wrap = document.querySelector("#walletCandidates");
      wrap.replaceChildren();
      for (const a of d.addresses) {
        const b = document.createElement("button");
        b.textContent = a;
        b.onclick = () => {
          document.querySelector("#walletAddress").value = a;
        };
        wrap.append(b);
      }
      if (!d.addresses.length)
        wrap.textContent = "В полученной выборке нет публичных адресов.";
    } catch (e) {
      document.querySelector("#walletStatus").textContent =
        "OFFLINE · " + e.message;
    }
  };
  document.querySelector("#refreshWallets").onclick = document.querySelector(
    "#walletMin",
  ).onchange = refresh;
  refresh();
  timer = setInterval(()=>{if(!document.hidden)refresh();}, 30000);
  let stop = null,
    rows = [];
  const setHistory=MPTradeHistory.mount(document.querySelector("#whaleTrades"));
  function tradeRender() {
    const min = +document.querySelector("#whaleTradeMin").value;
    setHistory(qualified?{venue:ctx.venue,product:ctx.product}:MPTradeHistory.legacy(document.querySelector("#whaleTradeVenue").value,ctx.asset),min);
    document.querySelector("#whaleTrades").innerHTML = table(
      ["Время", "Биржа", "Агрессор", "Цена", "Размер", "≈ котировка"],
      rows
        .filter((t) => t.price * t.size >= min)
        .slice(-50)
        .reverse()
        .map((t) =>
          row([
            new Date(t.time).toLocaleTimeString(),
            esc(t.exchange),
            esc(t.side),
            fmt(t.price),
            fmt(t.size, 5),
            fmt(t.price * t.size),
          ]),
        ),
    );
  }
  function subscribe() {
    stop?.();
    rows = [];
    tradeRender();
    stop = MPData.subscribe(
      {
        exchange: document.querySelector("#whaleTradeVenue").value,
        asset: ctx.asset,
        kind: "trades",
      },
      (d) => {
        rows = d.rows || [];
        tradeRender();
      },
    );
  }
  const tradeVenue=document.querySelector("#whaleTradeVenue");
  let poll=null, polling=false;
  async function refreshTape(){
    if(polling || document.hidden)return;
    polling=true;
    const status=document.querySelector("#whaleTradeStatus");
    try {
      const d=await api("/api/lab/tape?"+new URLSearchParams({venue:ctx.venue,product:ctx.product}));
      rows=d.rows.map(r=>({...r,exchange:ctx.venue}));
      status.textContent="Последние исполнения · снимок · "+(d.quote || "")+" · "+new Date(d.at).toLocaleTimeString();
      tradeRender();
    }catch(e){
      status.textContent=(rows.length?"Последний доступный снимок · ":"Лента недоступна · ")+e.message;
    }finally{polling=false;}
  }
  if(qualified){
    const status=document.createElement("p");
    status.id="whaleTradeStatus";status.className="tool-status";status.textContent="Запрашиваем исполнения выбранной пары…";
    document.querySelector("#whaleTrades").before(status);
    tradeVenue.replaceChildren(new Option(ctx.venue,ctx.venue));
    tradeVenue.disabled=true;
    tradeRender();refreshTape();
    poll=setInterval(refreshTape,15000);
  }else{
    tradeVenue.onchange=subscribe;
    subscribe();
  }
  document.querySelector("#whaleTradeMin").oninput=tradeRender;
  addEventListener(
    "pagehide",
    () => {
      clearInterval(timer);clearInterval(poll);
      stop?.();
    },
    { once: true },
  );
}
