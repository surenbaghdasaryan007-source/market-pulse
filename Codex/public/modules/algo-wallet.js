import { esc, fmt, row, table } from "/workbench.js";
export function walletPanel(host) {
  host.innerHTML =
    '<form class="tool-toolbar"><label>Публичный адрес Hyperliquid <input placeholder="0x…" pattern="0x[0-9a-fA-F]{40}" required size="42"></label><button>Наблюдать</button></form><p class="tool-status" role="status">Введите адрес для подписки на официальные TWAP States и Slice Fills.</p><h2>TWAP States · данные биржи</h2><div data-states></div><h2>Подтверждённые TWAP Slice Fills</h2><div data-fills></div>';
  const form = host.querySelector("form"),
    status = host.querySelector("[role=status]");
  let socket,
    timer,
    ping,
    stopped = false,
    user = "",
    retry = 0,
    states = [],
    fills = new Map();
  function render() {
    host.querySelector("[data-states]").innerHTML = table(
      [
        "TWAP ID",
        "Актив",
        "Сторона",
        "Исполнено, base",
        "Исполнено, USD",
        "Начало",
      ],
      states.map(([id, v]) =>
        row([
          esc(id),
          esc(v.coin),
          v.side === "B" ? "Buy" : "Sell",
          fmt(v.executedSz, 8),
          fmt(v.executedNtl),
          esc(new Date(v.timestamp).toLocaleString()),
        ]),
      ),
    );
    host.querySelector("[data-fills]").innerHTML = table(
      ["TWAP ID", "Актив", "Сторона", "Цена", "Размер", "Время"],
      [...fills.values()]
        .sort((a, b) => b.fill.time - a.fill.time)
        .slice(0, 100)
        .map(({ twapId, fill: v }) =>
          row([
            esc(twapId),
            esc(v.coin),
            v.side === "B" ? "Buy" : "Sell",
            fmt(v.px, 8),
            fmt(v.sz, 8),
            esc(new Date(v.time).toLocaleString()),
          ]),
        ),
    );
  }
  function close() {
    clearTimeout(timer);
    clearInterval(ping);
    const ws = socket;
    socket = null;
    if (ws && ws.readyState < 2) ws.close();
  }
  function open() {
    close();
    if (!user || stopped || document.hidden) return;
    status.textContent = "Подключение · " + user;
    const ws = (socket = new WebSocket("wss://api.hyperliquid.xyz/ws"));
    ws.onopen = () => {
      if (ws !== socket) return;
      for (const subscription of [
        { type: "twapStates", user, dex: "" },
        { type: "userTwapSliceFills", user },
      ])
        ws.send(JSON.stringify({ method: "subscribe", subscription }));
      ping = setInterval(() => {
        if (ws.readyState === 1) ws.send(JSON.stringify({ method: "ping" }));
      }, 25000);
    };
    ws.onmessage = ({ data }) => {
      if (ws !== socket) return;
      try {
        const d = JSON.parse(data);
        if (d.channel === "error") {
          status.textContent = "Ошибка подписки · " + String(d.data);
          return;
        }
        if (d.data?.user?.toLowerCase() !== user) return;
        if (d.channel === "twapStates") states = d.data.states || [];
        else if (d.channel === "userTwapSliceFills") {
          for (const f of d.data.twapSliceFills || [])
            fills.set([f.twapId, f.fill.tid, f.fill.hash].join(":"), f);
        } else return;
        while (fills.size > 500) fills.delete(fills.keys().next().value);
        retry = 0;
        status.textContent =
          "LIVE · Hyperliquid · " + new Date().toLocaleTimeString();
        render();
      } catch {
        status.textContent = "Некорректный ответ Hyperliquid";
      }
    };
    ws.onerror = () => ws.close();
    ws.onclose = () => {
      if (ws !== socket) return;
      clearInterval(ping);
      status.textContent =
        "OFFLINE · последняя полученная выборка · переподключение";
      timer = setTimeout(
        open,
        Math.min(60000, 1500 * 2 ** Math.min(6, retry++)),
      );
    };
  }
  form.onsubmit = (e) => {
    e.preventDefault();
    const a = form.querySelector("input").value.trim().toLowerCase();
    if (!/^0x[a-f0-9]{40}$/.test(a)) return;
    user = a;
    states = [];
    fills.clear();
    render();
    open();
  };
  const visibility = () => {
    if (document.hidden) {
      close();
      status.textContent = "Приостановлено";
    } else open();
  };
  document.addEventListener("visibilitychange", visibility);
  render();
  return () => {
    stopped = true;
    close();
    document.removeEventListener("visibilitychange", visibility);
  };
}
