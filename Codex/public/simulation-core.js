(function (root, factory) {
  if (typeof module === "object" && module.exports)
    module.exports = factory(
      require("./pro-core"),
      require("./structure-core"),
    );
  else root.SimCore = factory(root.ProCore, root.StructureCore);
})(globalThis, (core, structures) => {
  const positive = (n) => Number.isFinite(+n) && +n > 0;
  function account(initial = 10000) {
    if (!positive(initial)) throw new Error("Неверный депозит");
    return {
      initial: +initial,
      balance: +initial,
      positions: [],
      orders: [],
      trades: [],
      curve: [],
      sequence: 0,
    };
  }
  function submit(a, raw) {
    if (a.exchange && a.exchange !== raw.exchange)
      throw new Error(
        "Счёт привязан к бирже " +
          a.exchange +
          ". Сбросьте Simulation для смены валюты/биржи.",
      );
    const side =
        raw.side === "Short" ? "Short" : raw.side === "Long" ? "Long" : null,
      type = raw.type || "market",
      quantity = +raw.quantity,
      leverage = +raw.leverage || 1,
      fee = +raw.feePct / 100,
      slippage = +raw.slippagePct / 100;
    if (
      !side ||
      !["market", "limit", "stop"].includes(type) ||
      !positive(quantity) ||
      !(leverage >= 1 && leverage <= 100) ||
      !Number.isFinite(fee) ||
      fee < 0 ||
      fee > 0.05 ||
      !Number.isFinite(slippage) ||
      slippage < 0 ||
      slippage > 0.1 ||
      !Number.isFinite(raw.time) ||
      !raw.asset ||
      !raw.exchange ||
      (type !== "market" && !positive(raw.price))
    )
      throw new Error("Неверные параметры Simulation");
    for (const k of ["stop", "take"])
      if (
        raw[k] !== undefined &&
        raw[k] !== null &&
        raw[k] !== "" &&
        !positive(raw[k])
      )
        throw new Error("Неверный SL/TP");
    if (a.orders.filter((o) => o.status === "pending").length >= 20)
      throw new Error("Лимит 20 ордеров");
    a.exchange = raw.exchange;
    const order = {
      id: String(++a.sequence),
      ...raw,
      side,
      type,
      quantity,
      leverage,
      fee,
      slippage,
      price: +raw.price,
      stop: positive(raw.stop) ? +raw.stop : null,
      take: positive(raw.take) ? +raw.take : null,
      status: "pending",
    };
    a.orders.push(order);
    a.orders = a.orders.slice(-500);
    return order;
  }
  function close(a, id, fraction, tick, reason = "Manual") {
    const p = a.positions.find((p) => p.id === id);
    if (
      !p ||
      !(fraction > 0 && fraction <= 1) ||
      !(tick.price > 0) ||
      tick.time < p.time
    )
      return null;
    const qty = p.quantity * fraction,
      d = p.side === "Long" ? 1 : -1,
      exit = tick.price * (1 - d * p.slippage),
      gross = (exit - p.entry) * qty * d,
      entryFee = p.entryFee * fraction,
      exitFee = exit * qty * p.fee,
      pnl = gross - entryFee - exitFee;
    a.balance += gross - exitFee;
    const t = {
      id: "trade:" + ++a.sequence,
      asset: p.asset,
      exchange: p.exchange,
      side: p.side,
      entry: p.entry,
      exit,
      quantity: qty,
      fees: entryFee + exitFee,
      pnl,
      time: tick.time,
      opened: p.time,
      reason,
      r: p.stop ? pnl / (Math.abs(p.entry - p.stop) * qty) : null,
    };
    a.trades.push(t);
    a.trades = a.trades.slice(-2000);
    p.quantity -= qty;
    p.entryFee -= entryFee;
    if (p.quantity < 1e-12 || fraction === 1)
      a.positions = a.positions.filter((x) => x !== p);
    a.curve.push({ time: tick.time, value: a.balance });
    a.curve = a.curve.slice(-2000);
    return t;
  }
  function tick(a, t) {
    if (!positive(t.price) || !Number.isFinite(t.time)) return;
    for (const p of [...a.positions]) {
      if (p.asset !== t.asset || p.exchange !== t.exchange || t.time <= p.time)
        continue;
      const d = p.side === "Long" ? 1 : -1,
        liq = core.liquidation(p.entry, p.leverage, p.side);
      if (liq && (t.price - liq) * d <= 0)
        close(a, p.id, 1, t, "Approx. liquidation");
      else if (p.stop && (t.price - p.stop) * d <= 0)
        close(a, p.id, 1, t, "Stop Loss");
      else if (p.take && (t.price - p.take) * d >= 0)
        close(a, p.id, 1, t, "Take Profit");
    }
    for (const o of a.orders.filter(
      (o) =>
        o.status === "pending" &&
        o.asset === t.asset &&
        o.exchange === t.exchange &&
        t.time > o.time,
    )) {
      const d = o.side === "Long" ? 1 : -1,
        trigger =
          o.type === "market" ||
          (o.type === "limit"
            ? (t.price - o.price) * d <= 0
            : (t.price - o.price) * d >= 0);
      if (!trigger) continue;
      const entry = t.price * (1 + d * o.slippage),
        fee = entry * o.quantity * o.fee,
        used = a.positions.reduce(
          (s, p) => s + (p.entry * p.quantity) / p.leverage,
          0,
        ),
        margin = (entry * o.quantity) / o.leverage;
      if (
        a.positions.length >= 20 ||
        margin + fee > a.balance - used ||
        (o.stop && (entry - o.stop) * d <= 0) ||
        (o.take && (o.take - entry) * d <= 0)
      ) {
        o.status = "rejected";
        o.reason =
          "Недостаточно свободной маржи или SL/TP за неверной стороной исполнения";
        continue;
      }
      if (o.type === "limit" && (entry - o.price) * d > 0) continue;
      a.balance -= fee;
      o.status = "filled";
      o.filledAt = t.time;
      o.fillPrice = entry;
      a.positions.push({
        id: o.id,
        asset: o.asset,
        exchange: o.exchange,
        side: o.side,
        entry,
        quantity: o.quantity,
        leverage: o.leverage,
        fee: o.fee,
        slippage: o.slippage,
        entryFee: fee,
        stop: o.stop,
        take: o.take,
        time: t.time,
      });
    }
  }
  function signal(rows, conditions, join = "AND", options = {}) {
    const closes = rows.map((c) => c.close),
      last = rows.at(-1),
      v = core.volatility(rows),
      values = conditions.map((condition) => {
        const n = Math.max(2, Math.min(200, +condition.period || 20)),
          threshold = +condition.threshold,
          dir = condition.direction === "bear" ? "bear" : "bull";
        let value;
        switch (condition.type) {
          case "EMA":
          case "SMA":
            value = core.math[condition.type.toLowerCase()](closes, n).at(-1);
            return (
              value !== null &&
              (dir === "bull" ? last.close > value : last.close < value)
            );
          case "RSI":
            value = core.math.rsi(closes, n).at(-1);
            return (
              value !== null &&
              (dir === "bull" ? value >= threshold : value <= threshold)
            );
          case "MACD":
            value = core.math.macd(closes).histogram.at(-1);
            return value !== null && (dir === "bull" ? value > 0 : value < 0);
          case "VWAP":
            value = core.math.vwap(rows).at(-1);
            return (
              value !== null &&
              (dir === "bull" ? last.close > value : last.close < value)
            );
          case "Volume Spike":
            return v.volumeRatio !== null && v.volumeRatio >= threshold;
          default:
            return structures
              .scan(rows, {
                ...options,
                now: (last.time + (options.seconds || 3600)) * 1000,
              })
              .events.some(
                (e) =>
                  e.time === last.time &&
                  e.type === condition.type &&
                  (e.direction === dir || e.direction === "neutral"),
              );
        }
      });
    return (
      values.length > 0 &&
      (join === "OR" ? values.some(Boolean) : values.every(Boolean))
    );
  }
  function backtest(rows, options) {
    const a = account(options.capital),
      conditions = options.conditions || [];
    if (
      !conditions.length ||
      conditions.length > 6 ||
      !(
        options.stopPct > 0 &&
        options.stopPct < 100 &&
        options.takePct > 0 &&
        options.quantity > 0
      )
    )
      throw new Error("Укажите условия, размер и SL/TP");
    let exitPending = false,
      trail = null;
    for (let i = 1; i < rows.length; i++) {
      const c = rows[i],
        previous = rows.slice(0, i),
        t = {
          asset: options.asset,
          exchange: options.exchange,
          price: c.open,
          time: c.time * 1000,
        };
      if (exitPending && a.positions[0])
        close(a, a.positions[0].id, 1, t, "Exit condition");
      exitPending = false;
      if (
        !a.positions.length &&
        signal(previous, conditions, options.join, options)
      ) {
        const d = options.side === "Short" ? -1 : 1;
        submit(a, {
          ...options,
          type: "market",
          time: t.time - 1,
          stop: c.open * (1 - (d * options.stopPct) / 100),
          take: c.open * (1 + (d * options.takePct) / 100),
        });
        tick(a, t);
      }
      const p = a.positions[0];
      if (!p) continue;
      const d = p.side === "Long" ? 1 : -1,
        stop = p.stop,
        stopHit = d === 1 ? c.low <= stop : c.high >= stop,
        takeHit = d === 1 ? c.high >= p.take : c.low <= p.take,
        liq = core.liquidation(p.entry, p.leverage, p.side),
        liqHit = liq && (d === 1 ? c.low <= liq : c.high >= liq);
      if (stopHit || takeHit || liqHit) {
        let exit, reason;
        const liquidatesFirst =
          liqHit && (!stopHit || (d === 1 ? liq > stop : liq < stop));
        if (liquidatesFirst) {
          exit = d === 1 ? Math.min(c.open, liq) : Math.max(c.open, liq);
          reason = "Approx. liquidation";
        } else if (stopHit) {
          exit = d === 1 ? Math.min(c.open, stop) : Math.max(c.open, stop);
          reason = "Stop (conservative if both touched)";
        } else if (liqHit) {
          exit = d === 1 ? Math.min(c.open, liq) : Math.max(c.open, liq);
          reason = "Approx. liquidation";
        } else {
          exit = p.take;
          reason = "Take Profit";
        }
        close(
          a,
          p.id,
          1,
          {
            ...t,
            price: exit,
            time: (c.time + (options.seconds || 3600)) * 1000,
          },
          reason,
        );
      } else {
        if (options.trailingPct > 0) {
          const candidate = c.close * (1 - (d * options.trailingPct) / 100);
          p.stop =
            d === 1 ? Math.max(p.stop, candidate) : Math.min(p.stop, candidate);
        }
        if (options.exitConditions?.length)
          exitPending = signal(
            rows.slice(0, i + 1),
            options.exitConditions,
            options.exitJoin,
            options,
          );
      }
    }
    return {
      ...a,
      metrics: core.performance(a.trades, a.initial),
      openPositions: a.positions.length,
      funding: "Unavailable: spot OHLCV, funding not applied",
    };
  }
  return { account, submit, tick, close, signal, backtest };
});
