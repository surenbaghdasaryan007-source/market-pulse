/* One cancellable feed per chart. REST is the recovery source, never another exchange. */
(function () {
  const intervals = {
    "1m": 1,
    "5m": 5,
    "15m": 15,
    "30m": 30,
    "1H": 60,
    "4H": 240,
    "12H": 720,
    "1D": 1440,
    "1W": 10080,
  };
  function start({ exchange, symbol, timeframe, onData, onStatus }) {
    let stopped = false,
      socket = null,
      retry = null,
      poll = null,
      controller = null,
      rows = [],
      lastLive = 0,
      attempt = 0,
      fetching = false,
      renderTimer = null;
    const valid = (c) =>
      Object.values(c).every(Number.isFinite) &&
      c.time > 0 &&
      Number.isInteger(c.time) &&
      c.low > 0 &&
      c.volume >= 0 &&
      c.high >= Math.max(c.open, c.close, c.low) &&
      c.low <= Math.min(c.open, c.close);
    let previousStatus = "";
    const status = (kind, text) => {
      if (!stopped && previousStatus !== kind + text) {
        previousStatus = kind + text;
        onStatus(kind, text);
      }
    };
    const render = (data, meta) => {
      try {
        onData(data, meta);
        return true;
      } catch (e) {
        console.error("Chart rendering failed:", e);
        status("error", "Ошибка построения графика. Обновите страницу.");
        return false;
      }
    };
    async function refresh() {
      if (stopped || fetching || document.hidden) return;
      fetching = true;
      controller = new AbortController();
      try {
        const r = await fetch(
          `/api/chart?${new URLSearchParams({ exchange, symbol, timeframe })}`,
          {
            signal: AbortSignal.any([
              controller.signal,
              AbortSignal.timeout(16000),
            ]),
          },
        );
        const data = await r.json();
        if (!r.ok) throw new Error(data.error || "Источник недоступен");
        if (
          !Array.isArray(data.candles) ||
          !data.candles.length ||
          !data.candles.every(valid)
        )
          throw new Error("Биржа не вернула корректную историю");
        if (stopped) return;
        if (Date.now() - lastLive > 30000) {
          rows = data.candles;
          if (render(rows, data))
            status(
              "snapshot",
              `Снимок · ${new Date(data.fetchedAt).toLocaleTimeString("ru-RU")}`,
            );
        }
        if (!socket) connect();
      } catch (e) {
        if (!stopped && !controller.signal.aborted) {
          status(
            "error",
            rows.length ? "Нет связи · показан последний снимок" : e.message,
          );
        }
      } finally {
        fetching = false;
      }
    }
    function update(c) {
      if (stopped || !valid(c)) return;
      const last = rows.at(-1);
      if (!last || c.time < last.time) return;
      if (c.time === last.time) rows[rows.length - 1] = c;
      else rows.push(c);
      rows = rows.slice(-600);
      lastLive = Date.now();
      attempt = 0;
      if (!renderTimer)
        renderTimer = setTimeout(() => {
          renderTimer = null;
          if (!stopped) {
            if (render(rows, { exchange, symbol, timeframe }))
              status("live", "WebSocket · прямой поток");
          }
        }, 250);
    }
    function connect() {
      if (
        stopped ||
        document.hidden ||
        socket ||
        (exchange === "kraken" && timeframe === "12H")
      )
        return;
      const n = intervals[timeframe],
        binTF =
          { "1H": "1h", "4H": "4h", "12H": "12h", "1D": "1d", "1W": "1w" }[
            timeframe
          ] || timeframe,
        byTF = { "1D": "D", "1W": "W" }[timeframe] || String(n);
      try {
        socket = new WebSocket(
          exchange === "binance"
            ? `wss://stream.binance.com:9443/ws/${symbol.toLowerCase()}@kline_${binTF}`
            : exchange === "bybit"
              ? "wss://stream.bybit.com/v5/public/spot"
              : "wss://ws.kraken.com/v2",
        );
      } catch {
        retry = setTimeout(connect, 15000);
        return;
      }
      const ws = socket;
      ws.onopen = () => {
        if (exchange === "bybit")
          ws.send(
            JSON.stringify({
              op: "subscribe",
              args: [`kline.${byTF}.${symbol}`],
            }),
          );
        if (exchange === "kraken")
          ws.send(
            JSON.stringify({
              method: "subscribe",
              params: {
                channel: "ohlc",
                symbol: [symbol.replace(/USD$/, "/USD")],
                interval: n,
                snapshot: true,
              },
            }),
          );
      };
      ws.onmessage = (e) => {
        try {
          const d = JSON.parse(e.data);
          let c;
          if (exchange === "binance" && d.k?.s === symbol) {
            const k = d.k;
            c = {
              time: k.t / 1000,
              open: +k.o,
              high: +k.h,
              low: +k.l,
              close: +k.c,
              volume: +k.v,
            };
          } else if (
            exchange === "bybit" &&
            d.topic === `kline.${byTF}.${symbol}`
          ) {
            for (const k of d.data || [])
              update({
                time: k.start / 1000,
                open: +k.open,
                high: +k.high,
                low: +k.low,
                close: +k.close,
                volume: +k.volume,
              });
          } else if (exchange === "kraken" && d.channel === "ohlc") {
            for (const k of d.data || [])
              if (k.symbol === symbol.replace(/USD$/, "/USD"))
                update({
                  time: Date.parse(k.interval_begin) / 1000,
                  open: +k.open,
                  high: +k.high,
                  low: +k.low,
                  close: +k.close,
                  volume: +k.volume,
                });
          }
          if (c) update(c);
          if (d.success === false || (d.ret_msg && d.success === false))
            ws.close();
        } catch {
          /* Ignore heartbeats and malformed packets. */
        }
      };
      ws.onerror = () => ws.close();
      ws.onclose = () => {
        if (socket !== ws) return;
        socket = null;
        lastLive = 0;
        if (!stopped && !document.hidden) {
          status("snapshot", "Поток прерван · REST / 15 с");
          retry = setTimeout(
            connect,
            Math.min(30000, 2000 * 2 ** Math.min(attempt++, 4)),
          );
        }
      };
    }
    const closeSocket = () => {
      clearTimeout(retry);
      clearTimeout(renderTimer);
      renderTimer = null;
      if (socket) {
        socket.onclose = null;
        socket.close();
        socket = null;
      }
      lastLive = 0;
    };
    const visibility = () => {
      if (document.hidden) {
        controller?.abort();
        closeSocket();
      } else {
        refresh();
        connect();
      }
    };
    document.addEventListener("visibilitychange", visibility);
    poll = setInterval(() => {
      if (stopped || document.hidden) return;
      if (socket?.readyState === WebSocket.OPEN && exchange === "bybit")
        socket.send(JSON.stringify({ op: "ping" }));
      if (Date.now() - lastLive > 30000) refresh();
    }, 15000);
    status("loading", "Загрузка реальных OHLCV…");
    refresh();
    return {
      refresh,
      stop() {
        stopped = true;
        controller?.abort();
        closeSocket();
        clearInterval(poll);
        clearTimeout(renderTimer);
        document.removeEventListener("visibilitychange", visibility);
      },
    };
  }
  window.MPFeed = { start };
})();
