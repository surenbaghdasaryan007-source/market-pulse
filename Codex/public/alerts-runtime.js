/* Personal, foreground-only evaluator. No public server-side storage of user rules. */
(function () {
  if (window.MPAlertsRuntime) return;
  window.MPAlertsRuntime = true;
  const get = (k, f) => {
      try {
        return JSON.parse(localStorage.getItem("mp-" + k)) ?? f;
      } catch {
        return f;
      }
    },
    set = (k, v) => localStorage.setItem("mp-" + k, JSON.stringify(v));
  let busy = false;
  const streams = new Map();
  const load = (src) =>
    new Promise((resolve, reject) => {
      if (document.querySelector(`script[src="${src}"]`)) return resolve();
      const s = document.createElement("script");
      s.src = src;
      s.onload = resolve;
      s.onerror = reject;
      document.head.append(s);
    });
  const json = async (url) => {
    const r = await fetch(url, { signal: AbortSignal.timeout(20000) });
    if (!r.ok) throw new Error("Источник недоступен");
    return r.json();
  };
  async function metrics(rule) {
    const out = {},
      types = rule.conditions.map((c) => c.type),
      exchange = rule.exchange,
      asset = rule.asset;
    const failures = [];
    if(types.includes("algo") && rule.venue && rule.product){
      try {
        const d=await json("/api/lab/algo?"+new URLSearchParams({venue:rule.venue,product:rule.product}));
        const done=new Set(rule.deliveredAlgo||[]);
        const event=d.events.find(e=>e.raw===rule.product && e.type===rule.pattern && (!rule.side||e.side===rule.side) && e.status==="ACTIVE" && e.last>rule.created && !done.has(e.id));
        if(event){out.algo=event.score;out._eventIds=[event.id];}
        if(!d.instruments.some(m=>m.raw===rule.product && d.at-m.last<60000))failures.push("Algo: нет свежих исполнений");
      }catch{failures.push("Algo OFFLINE");}
    }
    let candles = null;
    if (
      types.some((t) =>
        [
          "price",
          "volume",
          "BOS",
          "CHoCH",
          "FVG",
          "Liquidity Sweep",
          "Compression",
          "MSS",
          "Order Block",
          "FVG Return",
          "FVG Filled",
          "OB Return",
          "Zone Filled",
          "Structure Invalidated",
          "Compression Breakout",
        ].includes(t),
      )
    ) {
      try {
        if (!rule.venue && !["kraken", "binance", "bybit"].includes(exchange))
          throw new Error(
            "Для цены/структуры выберите поддерживаемую spot-биржу",
          );
        const d = await json(
          rule.venue && rule.product ? "/api/lab/candles?" + new URLSearchParams({venue:rule.venue,product:rule.product,timeframe:rule.timeframe}) :
          "/api/chart?" +
            new URLSearchParams({
              exchange,
              symbol: asset + (exchange === "kraken" ? "USD" : "USDT"),
              timeframe: rule.timeframe,
            }),
        );
        candles = d.candles;
        out.price = candles.at(-1)?.close;
        const seconds =
          {
            "1m": 60,
            "5m": 300,
            "15m": 900,
            "30m": 1800,
            "1H": 3600,
            "4H": 14400,
            "12H": 43200,
            "1D": 86400,
            "1W": 604800,
          }[rule.timeframe] || 3600;
        const closed = candles.filter(
            (c) => c.time * 1000 + seconds * 1000 <= Date.now(),
          ),
          prev = closed.slice(-21, -1),
          mean = prev.reduce((s, c) => s + c.volume, 0) / prev.length;
        out.volume =
          prev.length === 20 && mean > 0 ? closed.at(-1).volume / mean : null;
        if (
          types.some((t) =>
            [
              "BOS",
              "CHoCH",
              "FVG",
              "Liquidity Sweep",
              "Compression",
              "MSS",
              "Order Block",
              "FVG Return",
              "FVG Filled",
              "OB Return",
              "Zone Filled",
              "Structure Invalidated",
              "Compression Breakout",
            ].includes(t),
          )
        ) {
          const result = StructureCore.scan(candles, {
              ...get("structure-rules", {}),
              seconds,
            }),
            lastTime = closed.at(-1)?.time,
            previous = get("smc-alert:" + rule.id, null),
            changes = StructureCore.lifecycleChanges(
              previous,
              result,
              lastTime,
            );
          set("smc-alert:" + rule.id, changes.snapshot);
          const allConditions = [
            "BOS",
            "CHoCH",
            "MSS",
            "FVG",
            "Order Block",
            "Liquidity Sweep",
            "Compression",
            "FVG Return",
            "FVG Filled",
            "OB Return",
            "Zone Filled",
            "Structure Invalidated",
            "Compression Breakout",
          ];
          for (const type of allConditions)
            out[type] = changes.events.some((e) => e.condition === type);
          out._eventIds = changes.events
            .filter((e) => types.includes(e.condition))
            .map((e) => e.id)
            .sort();
        }
      } catch (e) {
        failures.push(e.message);
      }
    }
    const derivativeTypes=[...new Set(types.filter(t=>["oi","funding"].includes(t)))];
    if (derivativeTypes.length && rule.venue && rule.product) {
      const observations = await Promise.all(derivativeTypes.map(async kind=>{
        try {
          const d=await json("/api/lab/derivative-history?"+new URLSearchParams({venue:rule.venue,product:rule.product,kind}));
          return {kind,metric:AlertsCore.derivativeMetric(kind,d)};
        } catch {return {kind,metric:null};}
      }));
      for (const {kind,metric} of observations) {
        out[kind]=metric?.value ?? null;
        if (!metric) failures.push(kind+" · нет свежей истории выбранной пары");
        else if(rule.logic==="AND" || types.every(t=>derivativeTypes.includes(t)))
          out._eventIds=[...(out._eventIds||[]),kind+":"+metric.time];
      }
    } else if (derivativeTypes.length)
      try {
        const d = await json("/api/lab/derivatives"),
          r = d.rows.find((x) => x.asset === asset),
          old = d.history.at(-2)?.rows.find((x) => x.asset === asset);
        out.funding = r?.funding === null ? null : r?.funding * 100;
        out.oi =
          old?.oi > 0 && r?.oi !== null ? (r.oi / old.oi - 1) * 100 : null;
      } catch {
        failures.push("Hyperliquid OI/funding OFFLINE");
      }
    for (const kind of ["trades", "liquidations"])
      if (types.includes(kind === "trades" ? "large-trade" : "liquidations")) {
        const source = kind === "liquidations" ? "bybit" : exchange,
          key = source + ":" + asset + ":" + kind;
        if (!streams.has(key))
          streams.set(key, {
            stop: MPData.subscribe({ exchange: source, asset, kind }, (d) => {
              const entry = streams.get(key);
              if (entry) entry.data = d;
            }),
          });
        const d = streams.get(key)?.data;
        if (d?.status === "LIVE") {
          const recent = d.rows.filter((x) => x.time > Date.now() - 60000);
          out[kind === "trades" ? "large-trade" : "liquidations"] =
            kind === "trades"
              ? Math.max(0, ...recent.map((x) => x.price * x.size))
              : recent.reduce((s, x) => s + x.notional, 0);
        }
      }
    if (types.includes("arbitrage"))
      try {
        const d = await json("/api/lab/arbitrage?asset=" + asset),
          s = get("arbitrage", {}),
          rows = ArbitrageCore.compare(d.rows, s).filter((x) => x.net !== null);
        out.arbitrage = rows.length
          ? Math.max(...rows.map((x) => x.net))
          : null;
      } catch {
        failures.push("Арбитраж OFFLINE");
      }
    if (types.includes("position"))
      try {
        if (!/^0x[a-fA-F0-9]{40}$/.test(rule.wallet || ""))
          throw new Error("Нет адреса");
        const d = await json("/api/lab/wallet?address=" + rule.wallet),
          positions = WhaleCore.positions(d.state),
          key = rule.wallet.toLowerCase() + ":" + asset,
          previous = get("alert-wallet-baselines", {}),
          next = positions.find((p) => p.asset === asset)?.size ?? 0;
        out.position =
          previous[key] === undefined ? null : Math.abs(next - previous[key]);
        previous[key] = next;
        set("alert-wallet-baselines", previous);
      } catch {
        failures.push("Позиция OFFLINE");
      }
    return { out, failures };
  }
  async function tick() {
    if (busy || document.hidden) return;
    const rules = get("alerts", []).filter(
      (r) => r.enabled !== false && r.pausedUntil < Date.now(),
    );
    if (!rules.length) {
      for (const e of streams.values()) e.stop();
      streams.clear();
      return;
    }
    busy = true;
    try {
      await Promise.all(
        [
          "/alerts-core.js?v=derivatives",
          "/structure-core.js",
          "/arbitrage-core.js",
          "/whale-core.js",
          "/data-client.js",
        ].map(load),
      );
      for (const rule of rules.slice(0, 12)) {
        const { out, failures } = await metrics(rule);
        const health = get("alert-health", {});
        health[rule.id] = { time: Date.now(), metrics: out, failures };
        set("alert-health", health);
        if (!AlertsCore.matches(rule, out)) continue;
        const current = get("alerts", []),
          target = current.find((x) => x.id === rule.id);
        if (!target || !AlertsCore.matches(target, out)) continue;
        const eventKey = out._eventIds?.join("|");
        if (eventKey && target.lastEventKey === eventKey) continue;
        if (eventKey) target.lastEventKey = eventKey;
        if(target.pattern && eventKey)target.deliveredAlgo=[...(target.deliveredAlgo||[]),...out._eventIds].slice(-200);
        target.lastTriggered = Date.now();
        set("alerts", current);
        const hit = {
          id: crypto.randomUUID(),
          rule: rule.name,
          asset: rule.asset,
          time: Date.now(),
          metrics: out,
        };
        const history = get("alert-history", []);
        set("alert-history", [hit, ...history].slice(0, 300));
        const toast = document.createElement("div");
        toast.className = "notification-toast";
        toast.textContent = `Market Pulse · ${rule.name} · ${rule.asset}`;
        document.body.append(toast);
        setTimeout(() => toast.remove(), 10000);
        if (
          rule.browser &&
          "Notification" in window &&
          Notification.permission === "granted"
        )
          new Notification("Market Pulse · " + rule.asset, { body: rule.name });
        if (rule.telegram) {
          const key = sessionStorage.getItem("mp-delivery-key");
          if (key)
            try {
              const r = await fetch("/api/lab/telegram", {
                method: "POST",
                headers: {
                  "Content-Type": "application/json",
                  "X-Delivery-Key": key,
                },
                body: JSON.stringify({
                  text: `Market Pulse: ${rule.name} · ${rule.asset}\n${JSON.stringify(out)}`,
                }),
              });
              if (!r.ok) throw new Error("Telegram отклонил доставку");
              hit.telegram = "sent";
              set(
                "alert-history",
                [
                  hit,
                  ...get("alert-history", []).filter((x) => x.id !== hit.id),
                ].slice(0, 300),
              );
            } catch {
              hit.telegram = "failed";
              set(
                "alert-history",
                [
                  hit,
                  ...get("alert-history", []).filter((x) => x.id !== hit.id),
                ].slice(0, 300),
              );
            }
        }
        dispatchEvent(new CustomEvent("mp-alert-hit", { detail: hit }));
      }
    } catch (e) {
      console.warn("Alert monitor:", e.message);
    } finally {
      busy = false;
    }
  }
  const run = () =>
    navigator.locks
      ? navigator.locks.request(
          "mp-alert-monitor",
          { ifAvailable: true },
          (lock) => (lock ? tick() : undefined),
        )
      : tick();
  run();
  const timer = setInterval(run, 30000);
  addEventListener("visibilitychange", () => {
    if (!document.hidden) run();
  });
  addEventListener(
    "pagehide",
    () => {
      clearInterval(timer);
      for (const e of streams.values()) e.stop();
    },
    { once: true },
  );
})();
