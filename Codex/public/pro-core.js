(function (root, factory) {
  if (typeof module === "object" && module.exports)
    module.exports = factory(require("./chart-math"));
  else root.ProCore = factory(root.MPIndicators);
})(globalThis, (math) => {
  const TF = {
    "1m": 60,
    "5m": 300,
    "15m": 900,
    "30m": 1800,
    "1H": 3600,
    "4H": 14400,
    "12H": 43200,
    "1D": 86400,
    "1W": 604800,
  };
  const mean = (a) =>
    a.length ? a.reduce((s, x) => s + x, 0) / a.length : null;
  function atr(rows, n = 14) {
    let previous = null;
    return rows.map((c, i) => {
      const tr = Math.max(
        c.high - c.low,
        i ? Math.abs(c.high - rows[i - 1].close) : 0,
        i ? Math.abs(c.low - rows[i - 1].close) : 0,
      );
      if (i < n) {
        previous = (previous || 0) + tr;
        return i === n - 1 ? (previous /= n) : null;
      }
      return (previous = (previous * (n - 1) + tr) / n);
    });
  }
  function returns(rows) {
    return rows.slice(1).map((c, i) => ({
      time: c.time,
      value: Math.log(c.close / rows[i].close),
    }));
  }
  function pearson(a, b) {
    const bm = new Map(b.map((x) => [x.time, x.value])),
      pairs = a
        .filter((x) => bm.has(x.time))
        .map((x) => [x.value, bm.get(x.time)]);
    if (pairs.length < 3) return { value: null, n: pairs.length };
    const x = mean(pairs.map((p) => p[0])),
      y = mean(pairs.map((p) => p[1]));
    let xx = 0,
      yy = 0,
      xy = 0;
    for (const [a, b] of pairs) {
      xx += (a - x) ** 2;
      yy += (b - y) ** 2;
      xy += (a - x) * (b - y);
    }
    return {
      value:
        xx > 0 && yy > 0
          ? Math.max(-1, Math.min(1, xy / Math.sqrt(xx * yy)))
          : null,
      n: pairs.length,
    };
  }
  function volatility(rows, seconds = 3600) {
    const r = returns(rows).map((x) => x.value),
      avg = mean(r),
      variance =
        r.length > 1
          ? r.reduce((s, x) => s + (x - avg) ** 2, 0) / (r.length - 1)
          : null,
      a = atr(rows).at(-1),
      last = rows.at(-1),
      prior = rows.slice(-21, -1),
      vol = mean(prior.map((x) => x.volume));
    return {
      atr: a,
      atrPct: a && last ? (a / last.close) * 100 : null,
      hv:
        variance !== null
          ? Math.sqrt((variance * 31536000) / seconds) * 100
          : null,
      volumeRatio: vol > 0 ? last.volume / vol : null,
      rangePct: last ? ((last.high - last.low) / last.close) * 100 : null,
    };
  }
  function liquidation(
    entry,
    leverage,
    side = "Long",
    model = "linear",
    mm = 0.005,
  ) {
    const d = side === "Long" ? 1 : -1;
    if (!(entry > 0 && leverage >= 1 && mm >= 0 && mm < 1)) return null;
    const value =
      model === "inverse"
        ? d === 1
          ? (entry * (1 + mm)) / (1 + 1 / leverage)
          : leverage === 1
            ? null
            : (entry * (1 - mm)) / (1 - 1 / leverage)
        : d === 1
          ? (entry * (1 - 1 / leverage)) / (1 - mm)
          : (entry * (1 + 1 / leverage)) / (1 + mm);
    return value > 0 ? value : null;
  }
  function risk(input) {
    const {
        deposit = 10000,
        riskPct = 1,
        entry,
        stop,
        take,
        leverage = 1,
        feePct = 0.1,
        slippagePct = 0.05,
        side = "Long",
        model = "linear",
        step = model === "inverse" ? 1 : 0.000001,
      } = input,
      d = side === "Long" ? 1 : -1;
    if (
      ![
        deposit,
        riskPct,
        entry,
        stop,
        take,
        leverage,
        feePct,
        slippagePct,
        step,
      ].every(Number.isFinite) ||
      !(
        deposit > 0 &&
        riskPct > 0 &&
        riskPct <= 100 &&
        entry > 0 &&
        stop > 0 &&
        take > 0 &&
        leverage >= 1 &&
        leverage <= 100 &&
        feePct >= 0 &&
        slippagePct >= 0 &&
        step > 0
      ) ||
      (entry - stop) * d <= 0 ||
      (take - entry) * d <= 0
    )
      throw new Error(
        "Проверьте депозит, цены, направление и ограничения риска",
      );
    const fee = feePct / 100,
      slip = slippagePct / 100,
      e = entry * (1 + d * slip),
      exit = (p) => p * (1 - d * slip),
      unit = (p) =>
        model === "inverse"
          ? ((1 / e - 1 / exit(p)) * d - fee * (1 / e + 1 / exit(p))) * exit(p)
          : (exit(p) - e) * d - fee * (e + exit(p));
    const loss = -unit(stop);
    if (!(loss > 0)) throw new Error("Невозможно вычислить риск");
    const budget = (deposit * riskPct) / 100,
      quantity = Math.floor(budget / loss / step) * step,
      notional = model === "inverse" ? quantity : quantity * e,
      profit = quantity * unit(take),
      risk = quantity * loss;
    const breakeven =
      model === "inverse"
        ? (e * (d + fee)) / (d - fee)
        : (e * (d + fee)) / (d - fee);
    return {
      quantity,
      notional,
      margin: notional / leverage,
      loss: risk,
      profit,
      rr: risk > 0 ? profit / risk : null,
      liquidation: liquidation(e, leverage, side, model),
      breakeven: breakeven / (1 - d * slip),
      riskPct: (risk / deposit) * 100,
      model,
      unit: model === "inverse" ? "USD contracts" : "base coins",
      exceedsMargin: notional / leverage > deposit,
    };
  }
  function sessions(rows, seconds = 3600) {
    if (seconds > 3600 || seconds < 60) return [];
    const configs = [
      ["Asian", "Asia/Tokyo", 9, 18],
      ["London", "Europe/London", 8, 17],
      ["New York", "America/New_York", 8, 17],
    ];
    const out = [];
    for (const [name, zone, start, end] of configs) {
      const f = new Intl.DateTimeFormat("en-CA", {
          timeZone: zone,
          year: "numeric",
          month: "2-digit",
          day: "2-digit",
          hour: "2-digit",
          hourCycle: "h23",
        }),
        groups = new Map();
      for (const c of rows) {
        const p = Object.fromEntries(
          f
            .formatToParts(new Date(c.time * 1000))
            .map((x) => [x.type, x.value]),
        );
        if (+p.hour < start || +p.hour >= end) continue;
        const date = `${p.year}-${p.month}-${p.day}`;
        if (!groups.has(date)) groups.set(date, []);
        groups.get(date).push(c);
      }
      let previous = null;
      for (const [date, a] of groups) {
        const high = Math.max(...a.map((x) => x.high)),
          low = Math.min(...a.map((x) => x.low));
        out.push({
          name,
          zone,
          date,
          start: a[0].time,
          end: a.at(-1).time,
          high,
          low,
          volume: a.reduce((s, c) => s + c.volume, 0),
          change: (a.at(-1).close / a[0].open - 1) * 100,
          rangePct: (high / low - 1) * 100,
          breakout: previous
            ? a.at(-1).close > previous.high
              ? "Above"
              : a.at(-1).close < previous.low
                ? "Below"
                : null
            : null,
          sweep: previous
            ? high > previous.high && a.at(-1).close < previous.high
              ? "High"
              : low < previous.low && a.at(-1).close > previous.low
                ? "Low"
                : null
            : null,
          partial:
            a.length * seconds !== (end - start) * 3600 ||
            a.some((v, i) => i && v.time - a[i - 1].time !== seconds),
        });
        previous = { high, low };
      }
    }
    return out.sort((a, b) => a.start - b.start);
  }
  function performance(trades, capital) {
    const rows = trades.filter((t) => Number.isFinite(t.pnl));
    let balance = capital,
      peak = capital,
      dd = 0,
      ddPct = 0,
      w = 0,
      l = 0,
      ws = 0,
      ls = 0;
    const curve = [{ time: rows[0]?.time || Date.now(), value: capital }],
      monthly = {};
    for (const t of rows) {
      balance += t.pnl;
      peak = Math.max(peak, balance);
      dd = Math.max(dd, peak - balance);
      ddPct = Math.max(ddPct, peak > 0 ? ((peak - balance) / peak) * 100 : 0);
      if (t.pnl > 0) {
        w++;
        l = 0;
      } else {
        l++;
        w = 0;
      }
      ws = Math.max(ws, w);
      ls = Math.max(ls, l);
      curve.push({ time: t.time, value: balance });
      const month = new Date(t.time).toISOString().slice(0, 7);
      monthly[month] = (monthly[month] || 0) + t.pnl;
    }
    const wins = rows.filter((t) => t.pnl > 0),
      losses = rows.filter((t) => t.pnl < 0),
      gp = wins.reduce((s, t) => s + t.pnl, 0),
      gl = -losses.reduce((s, t) => s + t.pnl, 0),
      r = rows.map((t) => t.pnl / capital),
      m = mean(r),
      sd =
        r.length > 1
          ? Math.sqrt(r.reduce((s, v) => s + (v - m) ** 2, 0) / (r.length - 1))
          : 0;
    return {
      count: rows.length,
      winrate: rows.length ? (wins.length / rows.length) * 100 : null,
      profitFactor: gl ? gp / gl : gp ? Infinity : null,
      pnl: balance - capital,
      roi: (balance / capital - 1) * 100,
      drawdown: dd,
      drawdownPct: ddPct,
      expectancy: rows.length ? (balance - capital) / rows.length : null,
      sharpe: sd > 0 ? (m / sd) * Math.sqrt(r.length) : null,
      averageRR: mean(rows.filter((t) => Number.isFinite(t.r)).map((t) => t.r)),
      winStreak: ws,
      lossStreak: ls,
      curve,
      monthly,
    };
  }
  return {
    TF,
    mean,
    atr,
    returns,
    pearson,
    volatility,
    risk,
    liquidation,
    sessions,
    performance,
    math,
  };
});
