import {
  content,
  ctx,
  esc,
  fmt,
  table,
  row,
  store,
  link,
  api,
  script,
  actions,
} from "/workbench.js";
import { core, universe, download } from "./pro-shared.js";
function asset(a) {
  return { asset: a, note: "", level: null, color: "#64748b" };
}
function valid(input) {
  if (!Array.isArray(input) || !input.length || input.length > 20)
    throw new Error("1–20 списков");
  return input.map((l) => {
    if (
      typeof l.name !== "string" ||
      !Array.isArray(l.assets) ||
      l.assets.length > 5
    )
      throw new Error("Неверный список");
    return {
      name: l.name.slice(0, 60),
      assets: [
        ...new Map(
          l.assets.map((a) => {
            if (!MPNav.assets.includes(a.asset))
              throw new Error("Неподдерживаемый актив");
            return [
              a.asset,
              {
                asset: a.asset,
                note: String(a.note || "").slice(0, 1000),
                level:
                  Number.isFinite(+a.level) && +a.level > 0 ? +a.level : null,
                color: /^#[a-f0-9]{6}$/i.test(a.color) ? a.color : "#64748b",
              },
            ];
          }),
        ).values(),
      ],
    };
  });
}
export async function mount() {
  const c = await core();
  await script("/chart-engine.js");
  await MPChart.load();
  let lists;
  try {
    lists = valid(store.get("watchlists", null));
  } catch {
    lists = [
      {
        name: "Основной",
        assets: store
          .get("favorite-assets", ["BTC", "ETH"])
          .filter((a) => MPNav.assets.includes(a))
          .map(asset),
      },
    ];
  }
  let selected = 0,
    data = [],
    derivatives = null,
    chart = null,
    loading = false;
  function save() {
    store.set("watchlists", lists);
  }
  function render() {
    save();
    content.innerHTML = `<div class="tool-toolbar"><label>Список <select id="list">${lists.map((l, i) => `<option value="${i}" ${selected === i ? "selected" : ""}>${esc(l.name)}</option>`).join("")}</select></label><button id="create">Создать</button><button id="rename">Переименовать</button><button id="delete" ${lists.length === 1 ? "disabled" : ""}>Удалить</button><button id="export">Экспорт</button><label>Импорт <input id="import" type="file" accept="application/json"></label></div><div class="tool-toolbar"><label>Актив <select id="addAsset">${MPNav.assets.map((a) => `<option>${a}</option>`).join("")}</select></label><button id="add">Добавить</button><button id="sync">Добавить избранное сайта</button><button id="refresh" ${loading ? "disabled" : ""}>Обновить</button><label>Сортировка <select id="sort"><option value="price">Цена</option><option value="volume">Объём</option><option value="volatility">ATR %</option><option value="oi">OI USD · Hyperliquid</option><option value="funding">Funding · Hyperliquid</option></select></label></div><div id="listRows"></div><div id="preview" class="tool-chart" hidden></div><p class="tool-note">Покрытие: 5 ликвидных активов. Цена/объём/ATR — выбранная spot-биржа, OI/Funding — отдельные Hyperliquid USDC perpetual данные, с явной маркировкой. Ликвидации не сортируются: полного исторического покрытия нет. При выборе актива ссылки сохраняют биржу и интервал. Заметки/уровни/метки хранятся только на этом устройстве.</p>`;
    const el = (s) => content.querySelector(s);
    function rows() {
      const sort = el("#sort").value,
        items = lists[selected].assets
          .map((a) => {
            const d = data.find((x) => x.asset === a.asset),
              closed = d?.candles?.filter(
                (v) => v.time + c.TF[ctx.timeframe] <= Date.now() / 1000,
              ),
              v = closed?.at(-1),
              perp = derivatives?.rows?.find((r) => r.asset === a.asset);
            return {
              ...a,
              d,
              price: v?.close,
              volume: v?.volume,
              volatility: closed
                ? c.volatility(closed, c.TF[ctx.timeframe]).atrPct
                : null,
              oi: perp?.oi > 0 ? perp.oi * perp.price : null,
              funding: perp?.funding * 100,
            };
          })
          .sort((a, b) => (b[sort] ?? -Infinity) - (a[sort] ?? -Infinity));
      el("#listRows").innerHTML = table(
        [
          "Актив",
          "Цена",
          "Объём base",
          "ATR %",
          "OI USD (HL)",
          "Funding %/1h (HL)",
          "Уровень",
          "Заметка / метка",
          "Действия",
          "Источник",
        ],
        items.map((a) =>
          row([
            `<button data-preview="${a.asset}">${a.asset} ⌁</button>`,
            fmt(a.price),
            fmt(a.volume),
            fmt(a.volatility),
            fmt(a.oi),
            fmt(a.funding, 5),
            `<input data-level="${a.asset}" type="number" min="0" step="any" value="${a.level ?? ""}" aria-label="Ценовой уровень ${a.asset}">`,
            `<input data-note="${a.asset}" value="${esc(a.note)}" maxlength="1000" aria-label="Заметка ${a.asset}"><input data-color="${a.asset}" type="color" value="${a.color}" aria-label="Метка ${a.asset}">`,
            actions(a.asset) +
              ` <button data-remove="${a.asset}">Удалить</button>`,
            esc(
              a.d?.error ||
                (!a.d
                  ? "Загрузка"
                  : `REST ${ctx.exchange} · ${new Date(a.d.fetchedAt).toLocaleTimeString()}`),
            ),
          ]),
        ),
      );
      for (const k of ["level", "note", "color"])
        content.querySelectorAll("[data-" + k + "]").forEach(
          (input) =>
            (input.onchange = () => {
              const a = lists[selected].assets.find(
                (a) => a.asset === input.dataset[k],
              );
              a[k] =
                k === "level"
                  ? +input.value > 0
                    ? +input.value
                    : null
                  : input.value;
              save();
            }),
        );
      content.querySelectorAll("[data-remove]").forEach(
        (b) =>
          (b.onclick = () => {
            lists[selected].assets = lists[selected].assets.filter(
              (a) => a.asset !== b.dataset.remove,
            );
            rows();
            save();
          }),
      );
      content.querySelectorAll("[data-preview]").forEach(
        (b) =>
          (b.onclick = () => {
            const d = data.find((x) => x.asset === b.dataset.preview);
            if (!d?.candles) return;
            chart?.destroy();
            el("#preview").hidden = false;
            chart = MPChart.create(el("#preview"), {
              area: true,
              overview: true,
            });
            chart.setData(d.candles);
          }),
      );
    }
    el("#list").onchange = (e) => {
      selected = +e.target.value;
      chart?.destroy();
      render();
    };
    el("#create").onclick = () => {
      if (lists.length >= 20) return alert("Лимит 20");
      const name = prompt("Название списка");
      if (name?.trim()) {
        lists.push({ name: name.slice(0, 60), assets: [] });
        selected = lists.length - 1;
        render();
      }
    };
    el("#rename").onclick = () => {
      const n = prompt("Название", lists[selected].name);
      if (n?.trim()) {
        lists[selected].name = n.slice(0, 60);
        render();
      }
    };
    el("#delete").onclick = () => {
      lists.splice(selected, 1);
      selected = 0;
      render();
    };
    el("#add").onclick = () => {
      const a = el("#addAsset").value;
      if (!lists[selected].assets.some((x) => x.asset === a))
        lists[selected].assets.push(asset(a));
      rows();
      save();
    };
    el("#sync").onclick = () => {
      for (const a of store.get("favorite-assets", []))
        if (
          MPNav.assets.includes(a) &&
          !lists[selected].assets.some((x) => x.asset === a)
        )
          lists[selected].assets.push(asset(a));
      rows();
      save();
    };
    el("#sort").onchange = rows;
    el("#export").onclick = () =>
      download("market-pulse-watchlists.json", { version: 1, lists });
    el("#import").onchange = async (e) => {
      try {
        const f = e.target.files[0];
        if (!f || f.size > 1000000) throw new Error("Лимит 1МБ");
        const d = JSON.parse(await f.text());
        if (d.version !== 1) throw new Error("Версия");
        lists = valid(d.lists);
        selected = 0;
        render();
      } catch (e) {
        alert(e.message);
      }
    };
    el("#refresh").onclick = load;
    rows();
  }
  async function load() {
    if (loading) return;
    loading = true;
    content.querySelector("#refresh")?.setAttribute("disabled", "");
    const [a, b] = await Promise.allSettled([
      universe(),
      api("/api/lab/derivatives"),
    ]);
    data =
      a.status === "fulfilled"
        ? a.value
        : MPNav.assets.map((asset) => ({ asset, error: a.reason.message }));
    derivatives = b.status === "fulfilled" ? b.value : null;
    loading = false;
    chart?.destroy();
    render();
  }
  const catalogList = document.createElement("section");
  catalogList.className = "tool-panel";
  catalogList.innerHTML = '<h2>Пары из общего каталога</h2><button type="button">Добавить любую пару</button><p class="tool-status" role="status"></p><div data-catalog-watch></div>';
  content.after(catalogList);
  let extra = store.get("catalog-watchlist",[]);
  if (!Array.isArray(extra)) extra=[];
  extra=extra.map(p=>MPNav.pair(p?.venue,p?.product)).filter(Boolean).slice(0,100);
  const format = () => {
    const host = catalogList.querySelector("[data-catalog-watch]");
    host.replaceChildren();
    for(const pair of extra) {
      const item=document.createElement("p"), link=document.createElement("a"), remove=document.createElement("button");
      link.href=MPNav.pairHref("/charts",pair,{timeframe:ctx.timeframe});
      link.textContent=pair.product+" · "+pair.venue;
      remove.textContent="Убрать";remove.type="button";
      remove.onclick=()=>{extra=extra.filter(x=>x!==pair);store.set("catalog-watchlist",extra);format();};
      item.append(link," ",remove);host.append(item);
    }
  };
  catalogList.querySelector("button").onclick=()=>window.MPMarketPicker.open({
    onPick(pair){
      const status=catalogList.querySelector('[role="status"]');
      if(extra.some(x=>x.venue===pair.venue&&x.product===pair.product)){status.textContent="Пара уже в списке.";return;}
      if(extra.length>=100){status.textContent="В списке уже 100 пар.";return;}
      extra.push(pair);store.set("catalog-watchlist",extra);format();
      status.textContent="Добавлена "+pair.product+" · "+pair.venue;
    }
  });
  format();
  render();
  await load();
  addEventListener("pagehide", () => chart?.destroy(), { once: true });
}
