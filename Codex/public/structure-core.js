(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.StructureCore = factory();
})(globalThis, () => {
  const defaults = {
    pivot: 3,
    atr: 14,
    equalATR: 0.15,
    tickSize: 0,
    minGapATR: 0.05,
    displacement: 1.5,
    compressionBars: 6,
    compressionATR: 2,
    zoneLife: 100,
    confirm: "close",
    invalidate: "close",
  };
  const types = [
    "BOS",
    "CHoCH",
    "MSS",
    "FVG",
    "BPR",
    "Inverse FVG",
    "Order Block",
    "Breaker Block",
    "Rejection Block",
    "Liquidity Sweep",
    "Equal Highs",
    "Equal Lows",
    "HH",
    "HL",
    "LH",
    "LL",
    "Premium",
    "Discount",
    "Compression",
    "Compression Breakout",
    "False Breakout",
    "High Cluster",
    "Low Cluster",
    "BSL",
    "SSL",
    "Equilibrium",
    "OTE",
    "Displacement",
    "Previous Day High",
    "Previous Day Low",
    "Previous Week High",
    "Previous Week Low",
  ];
  function compressionBoundary(block) {
    if (block.length < 3) return null;
    const fit = (values) => {
      const n = values.length,
        mx = (n - 1) / 2,
        my = values.reduce((a, b) => a + b, 0) / n;
      let num = 0,
        den = 0;
      for (let i = 0; i < n; i++) {
        num += (i - mx) * (values[i] - my);
        den += (i - mx) ** 2;
      }
      return num / den;
    };
    const highSlope = fit(block.map((c) => c.high)),
      lowSlope = fit(block.map((c) => c.low));
    if (!(highSlope < 0 && lowSlope > 0)) return null;
    const highStart = Math.max(...block.map((c, i) => c.high - highSlope * i)),
      lowStart = Math.min(...block.map((c, i) => c.low - lowSlope * i)),
      highEnd = highStart + highSlope * (block.length - 1),
      lowEnd = lowStart + lowSlope * (block.length - 1),
      ratio = (highEnd - lowEnd) / (highStart - lowStart);
    return ratio > 0 && ratio <= 0.85
      ? { highStart, lowStart, highEnd, lowEnd, ratio }
      : null;
  }
  function scan(input, options = {}) {
    const r = { ...defaults, ...options };
    r.pivot = Math.max(1, Math.min(10, Math.floor(+r.pivot) || 3));
    r.atr = Math.floor(Math.max(5, Math.min(50, +r.atr || 14)));
    r.equalATR = Math.max(
      0,
      Math.min(1, Number.isFinite(+r.equalATR) ? +r.equalATR : 0.15),
    );
    r.displacement = Math.max(0.1, Math.min(10, +r.displacement || 1.5));
    r.zoneLife = Math.max(5, Math.min(500, +r.zoneLife || 100));
    r.compressionBars = Math.max(3, Math.min(30, +r.compressionBars || 6));
    const rows = input.filter(
      (c) =>
        c.time * 1000 + (options.seconds || 3600) * 1000 <=
        (options.now ?? Date.now()),
    );
    let trend = 0,
      lastHigh = null,
      lastLow = null;
    const events = [],
      zones = [],
      highs = [],
      lows = [];
    let lastCompression = -1000;
    let currentDay = null,
      currentWeek = null;
    const dayGroups = new Map(),
      weekGroups = new Map();
    const bucket = (time, seconds, offset = 0) =>
      Math.floor((time - offset) / seconds) * seconds + offset;
    function period(rows, i, seconds, groups, last) {
      const c = rows[i],
        key = bucket(c.time, seconds, seconds === 604800 ? 345600 : 0);
      if (!groups.has(key))
        groups.set(key, {
          high: c.high,
          low: c.low,
          first: c.time,
          last: c.time,
          count: 0,
        });
      const g = groups.get(key);
      g.high = Math.max(g.high, c.high);
      g.low = Math.min(g.low, c.low);
      g.last = c.time;
      g.count++;
      return key;
    }
    // Build only prior observed period state; no future rows enter these accumulators.
    for (let j = 0; j < r.atr + 2 * r.pivot && j < rows.length; j++) {
      currentDay = period(rows, j, 86400, dayGroups);
      currentWeek = period(rows, j, 604800, weekGroups);
    }
    const add = (type, i, dir, low, high, reason, origin = i) => {
      const e = {
        id: `${type}:${rows[i].time}:${dir}:${rows[origin].time}`,
        type,
        time: rows[i].time,
        originTime: rows[origin].time,
        direction: dir,
        low,
        high,
        reason,
        confirmedAt: rows[i].time,
        timeframe: options.timeframe || "",
        lifecycle: "Active",
        fillPct: 0,
        retests: 0,
        formationIndex: i,
        confirmation:
          r.confirm === "wick" ? "Экстремум закрытой свечи" : "Закрытая свеча",
        invalidation:
          r.invalidate === "wick"
            ? "Тень за дальней границей"
            : "Закрытие за дальней границей",
        status: "active",
      };
      events.push(e);
      if (
        [
          "FVG",
          "BPR",
          "Order Block",
          "Rejection Block",
          "Compression",
          "Premium",
          "Discount",
          "Inverse FVG",
          "Breaker Block",
        ].includes(type)
      )
        zones.push(e);
      return e;
    };
    for (let i = r.atr + 2 * r.pivot; i < rows.length; i++) {
      const c = rows[i],
        past = rows.slice(i - r.atr, i),
        atr =
          past.reduce(
            (s, x, j) =>
              s +
              Math.max(
                x.high - x.low,
                Math.abs(x.high - (rows[i - r.atr + j - 1]?.close ?? x.open)),
                Math.abs(x.low - (rows[i - r.atr + j - 1]?.close ?? x.open)),
              ),
            0,
          ) / r.atr;
      if (!atr) continue;
      const day = bucket(c.time, 86400),
        week = bucket(c.time, 604800, 345600);
      for (const [key, old, groups, duration, label] of [
        [day, currentDay, dayGroups, 86400, "Day"],
        [week, currentWeek, weekGroups, 604800, "Week"],
      ]) {
        if (key !== old) {
          for (const e of events)
            if (
              e.type.startsWith("Previous " + label + " ") &&
              e.status === "active"
            ) {
              e.status = "expired";
              e.lifecycle = "Expired";
              e.invalidatedAt = c.time;
            }
          const g = groups.get(old),
            step = options.seconds || 3600;
          if (
            g &&
            step <= duration &&
            g.first === old &&
            g.last + step === old + duration &&
            g.count * step === duration
          ) {
            add(
              "Previous " + label + " High",
              i,
              "bear",
              g.high,
              g.high,
              "High полностью наблюдавшегося предыдущего UTC " + label,
            );
            add(
              "Previous " + label + " Low",
              i,
              "bull",
              g.low,
              g.low,
              "Low полностью наблюдавшегося предыдущего UTC " + label,
            );
          }
        }
      }
      currentDay = period(rows, i, 86400, dayGroups);
      currentWeek = period(rows, i, 604800, weekGroups);
      if (Math.abs(c.close - c.open) >= atr * r.displacement)
        add(
          "Displacement",
          i,
          c.close > c.open ? "bull" : "bear",
          c.low,
          c.high,
          "Тело закрытой свечи ≥ displacement × прошлый ATR",
        );

      for (const z of [...zones]) {
        if (z.status !== "active" || z.time === c.time) continue;
        const age = i - z.formationIndex;
        if (age > r.zoneLife) {
          z.status = "expired";
          z.lifecycle = "Expired";
          z.invalidatedAt = c.time;
          continue;
        }
        if (z.type === "Compression" && (c.close > z.high || c.close < z.low)) {
          z.status = "invalidated";
          z.lifecycle = "Invalidated";
          z.invalidatedAt = c.time;
          add(
            "Compression Breakout",
            i,
            c.close > z.high ? "bull" : "bear",
            z.low,
            z.high,
            "Закрытие за границей ранее подтверждённой компрессии",
          );
          continue;
        }
        const invalid =
          z.direction === "bull"
            ? (r.invalidate === "wick" ? c.low : c.close) < z.low
            : z.direction === "bear"
              ? (r.invalidate === "wick" ? c.high : c.close) > z.high
              : false;
        const contact = c.low <= z.high && c.high >= z.low;
        if (contact && !z.inContact) z.retests++;
        z.inContact = contact;
        if (
          [
            "FVG",
            "Inverse FVG",
            "BPR",
            "Order Block",
            "Breaker Block",
            "Rejection Block",
          ].includes(z.type) &&
          z.high > z.low
        ) {
          const fill =
            z.direction === "bull"
              ? (z.high - c.low) / (z.high - z.low)
              : (c.high - z.low) / (z.high - z.low);
          z.fillPct = Math.max(
            z.fillPct,
            Math.min(100, Math.max(0, fill * 100)),
          );
          if (z.fillPct > 0)
            z.lifecycle =
              z.fillPct >= 100 ? "Fully Mitigated" : "Partially Mitigated";
          if (z.fillPct >= 100 && !z.mitigatedAt) z.mitigatedAt = c.time;
        }
        if (invalid) {
          z.status = "invalidated";
          z.lifecycle = "Invalidated";
          z.invalidatedAt = c.time;
          if (z.type === "FVG")
            add(
              "Inverse FVG",
              i,
              z.direction === "bull" ? "bear" : "bull",
              z.low,
              z.high,
              "Закрытие/экстремум за дальней границей FVG",
              i,
            );
          if (z.type === "Order Block")
            add(
              "Breaker Block",
              i,
              z.direction === "bull" ? "bear" : "bull",
              z.low,
              z.high,
              "Аннулирован ранее подтверждённый Order Block",
              i,
            );
        }
      }
      for (const e of events) {
        if (
          !["BSL", "SSL", "Equal Highs", "Equal Lows"].includes(e.type) ||
          e.time === c.time ||
          e.status !== "active"
        )
          continue;
        const hit = e.direction === "bear" ? c.high > e.high : c.low < e.low;
        if (hit) {
          e.lifecycle = "Swept";
          e.status = "swept";
          e.invalidatedAt = c.time;
        }
      }
      const p = i - r.pivot,
        point = rows[p],
        window = rows.slice(p - r.pivot, i + 1);
      const ph = window.every((x, j) => j === r.pivot || x.high < point.high),
        pl = window.every((x, j) => j === r.pivot || x.low > point.low);
      if (ph) {
        const prev = highs.at(-1);
        add(
          prev ? (point.high > prev.price ? "HH" : "LH") : "HH",
          i,
          "bear",
          point.high,
          point.high,
          `Pivot high подтверждён через ${r.pivot} свечей; метка на времени подтверждения`,
          p,
        );
        if (
          prev &&
          Math.abs(point.high - prev.price) <=
            Math.max(atr * r.equalATR, +r.tickSize || 0)
        )
          add(
            "Equal Highs",
            i,
            "bear",
            Math.min(point.high, prev.price),
            Math.max(point.high, prev.price),
            "Два подтверждённых high в пределах допуска ATR",
            p,
          );
        highs.push({ price: point.high, index: p, broken: false });
        lastHigh = highs.at(-1);
        add(
          "BSL",
          i,
          "bear",
          point.high,
          point.high,
          "Ликвидность над подтверждённым swing high; не данные стакана",
          p,
        );
        if (
          highs
            .slice(-5)
            .filter((x) => Math.abs(x.price - point.high) <= atr * r.equalATR)
            .length >= 3
        )
          add(
            "High Cluster",
            i,
            "bear",
            point.high - atr * r.equalATR,
            point.high + atr * r.equalATR,
            "Не менее трёх подтверждённых high в допуске",
            p,
          );
      }
      if (pl) {
        const prev = lows.at(-1);
        add(
          prev ? (point.low > prev.price ? "HL" : "LL") : "LL",
          i,
          "bull",
          point.low,
          point.low,
          `Pivot low подтверждён через ${r.pivot} свечей`,
          p,
        );
        if (
          prev &&
          Math.abs(point.low - prev.price) <=
            Math.max(atr * r.equalATR, +r.tickSize || 0)
        )
          add(
            "Equal Lows",
            i,
            "bull",
            Math.min(point.low, prev.price),
            Math.max(point.low, prev.price),
            "Два подтверждённых low в пределах допуска ATR",
            p,
          );
        lows.push({ price: point.low, index: p, broken: false });
        lastLow = lows.at(-1);
        add(
          "SSL",
          i,
          "bull",
          point.low,
          point.low,
          "Ликвидность под подтверждённым swing low; не данные стакана",
          p,
        );
        if (
          lows
            .slice(-5)
            .filter((x) => Math.abs(x.price - point.low) <= atr * r.equalATR)
            .length >= 3
        )
          add(
            "Low Cluster",
            i,
            "bull",
            point.low - atr * r.equalATR,
            point.low + atr * r.equalATR,
            "Не менее трёх подтверждённых low в допуске",
            p,
          );
      }
      for (const [level, dir, side] of [
        [lastHigh, 1, "bull"],
        [lastLow, -1, "bear"],
      ]) {
        if (!level || level.broken) continue;
        const cross =
          dir === 1
            ? (r.confirm === "wick" ? c.high : c.close) > level.price
            : (r.confirm === "wick" ? c.low : c.close) < level.price;
        const sweep =
          dir === 1
            ? c.high > level.price && c.close < level.price
            : c.low < level.price && c.close > level.price;
        if (sweep) {
          add(
            "Liquidity Sweep",
            i,
            dir === 1 ? "bear" : "bull",
            Math.min(level.price, c.low),
            Math.max(level.price, c.high),
            "Прокол подтверждённого экстремума с закрытием обратно",
          );
          add(
            "False Breakout",
            i,
            dir === 1 ? "bear" : "bull",
            level.price,
            level.price,
            "Пробой тенью не удержан закрытием",
          );
          const wick =
            dir === 1
              ? c.high - Math.max(c.open, c.close)
              : Math.min(c.open, c.close) - c.low;
          if (wick > 2 * Math.max(Math.abs(c.close - c.open), atr * 0.05))
            add(
              "Rejection Block",
              i,
              dir === 1 ? "bear" : "bull",
              dir === 1 ? Math.max(c.open, c.close) : c.low,
              dir === 1 ? c.high : Math.min(c.open, c.close),
              "Снятие уровня и тень > 2 тел свечи",
            );
        }
        if (cross) {
          const change = trend !== 0 && trend !== dir;
          add(
            change ? "CHoCH" : "BOS",
            i,
            side,
            level.price,
            level.price,
            change
              ? "Пробит подтверждённый swing против предыдущего направления"
              : "Пробит подтверждённый swing в направлении структуры",
            level.index,
          );
          if (change && Math.abs(c.close - c.open) >= atr * r.displacement)
            add(
              "MSS",
              i,
              side,
              level.price,
              level.price,
              "CHoCH с телом не менее displacement × ATR",
              level.index,
            );
          level.broken = true;
          trend = dir;
          for (
            let j = i - 1;
            Math.abs(c.close - c.open) >= atr * r.displacement &&
            j >= Math.max(0, i - 12);
            j--
          ) {
            if (
              dir === 1
                ? rows[j].close < rows[j].open
                : rows[j].close > rows[j].open
            ) {
              add(
                "Order Block",
                i,
                side,
                rows[j].low,
                rows[j].high,
                "Противоположная свеча до структурного пробоя с displacement ≥ порога ATR",
                j,
              );
              break;
            }
          }
        }
      }
      const a = rows[i - 2];
      if (c.low - a.high > atr * Math.max(0, +r.minGapATR || 0))
        add(
          "FVG",
          i,
          "bull",
          a.high,
          c.low,
          "Трёхсвечный дисбаланс: low третьей выше high первой",
        );
      if (a.low - c.high > atr * Math.max(0, +r.minGapATR || 0))
        add(
          "FVG",
          i,
          "bear",
          c.high,
          a.low,
          "Трёхсвечный дисбаланс: high третьей ниже low первой",
        );
      for (const gap of zones.filter(
        (z) => z.type === "FVG" && z.time === c.time,
      )) {
        const opposite = zones.findLast(
          (z) =>
            z.type === "FVG" &&
            z.time < c.time &&
            z.status === "active" &&
            z.direction !== gap.direction &&
            Math.max(z.low, gap.low) < Math.min(z.high, gap.high),
        );
        if (opposite)
          add(
            "BPR",
            i,
            gap.direction,
            Math.max(opposite.low, gap.low),
            Math.min(opposite.high, gap.high),
            "Пересечение противоположных подтверждённых FVG",
          );
      }
      if (ph || pl) {
        if (lastHigh && lastLow && lastHigh.price > lastLow.price) {
          const mid = (lastHigh.price + lastLow.price) / 2;
          add(
            "Equilibrium",
            i,
            "neutral",
            mid,
            mid,
            "50% подтверждённого swing range",
          );
          if (trend) {
            const high = lastHigh.price,
              low = lastLow.price,
              width = high - low;
            add(
              "OTE",
              i,
              trend === 1 ? "bull" : "bear",
              trend === 1 ? high - width * 0.79 : low + width * 0.62,
              trend === 1 ? high - width * 0.62 : low + width * 0.79,
              "Ретрасмент 62–79% подтверждённого диапазона по текущему структурному направлению",
            );
          }

          add(
            "Premium",
            i,
            "neutral",
            mid,
            lastHigh.price,
            "Верхняя половина подтверждённого swing range",
          );
          add(
            "Discount",
            i,
            "neutral",
            lastLow.price,
            mid,
            "Нижняя половина подтверждённого swing range",
          );
        }
      }
      const n = r.compressionBars;
      if (i >= r.atr + n && i - lastCompression >= n) {
        const block = rows.slice(i - n + 1, i + 1),
          before = rows.slice(i - n - r.atr, i - n),
          baseline =
            before.reduce((s, x, j) => {
              const previous = rows[i - n - r.atr + j - 1]?.close ?? x.open;
              return (
                s +
                Math.max(
                  x.high - x.low,
                  Math.abs(x.high - previous),
                  Math.abs(x.low - previous),
                )
              );
            }, 0) / r.atr,
          hi = Math.max(...block.map((x) => x.high)),
          lo = Math.min(...block.map((x) => x.low));
        const boundary = compressionBoundary(block);
        if (
          baseline > 0 &&
          hi - lo <= baseline * r.compressionATR &&
          boundary
        ) {
          const zone = add(
            "Compression",
            i,
            "neutral",
            lo,
            hi,
            `${n} закрытых свечей: сужение ${(100 * (1 - boundary.ratio)).toFixed(1)}%, диапазон ≤ ${r.compressionATR} предшествующего ATR`,
            i - n + 1,
          );
          zone.lines = [
            {
              from: { time: block[0].time, price: boundary.highStart },
              to: { time: c.time, price: boundary.highEnd },
            },
            {
              from: { time: block[0].time, price: boundary.lowStart },
              to: { time: c.time, price: boundary.lowEnd },
            },
          ];
          const levels = [lastHigh?.price, lastLow?.price]
            .filter((x) => x > 0 && (x > hi || x < lo))
            .sort((a, b) => Math.abs(a - c.close) - Math.abs(b - c.close));
          zone.nearbyLiquidity = levels[0] ?? null;
          lastCompression = i;
        }
      }
    }
    return {
      events: events.slice(-1500),
      zones: zones.filter((z) => z.status === "active").slice(-200),
      trend: trend === 1 ? "bull" : trend === -1 ? "bear" : "neutral",
      rules: r,
    };
  }
  function lifecycleChanges(previous, result, lastTime) {
    const snapshot = {
        lastTime,
        states: Object.fromEntries(
          result.events.map((e) => [
            e.id,
            {
              state: e.lifecycle,
              retests: e.retests || 0,
              fillPct:
                e.fillPct ?? (e.lifecycle === "Fully Mitigated" ? 100 : 0),
            },
          ]),
        ),
      },
      events = [];
    if (!previous) return { snapshot, events };
    for (const e of result.events) {
      const before = previous.states?.[e.id];
      if (
        !before &&
        e.time > previous.lastTime &&
        [
          "BOS",
          "CHoCH",
          "MSS",
          "FVG",
          "Order Block",
          "Liquidity Sweep",
          "Compression",
          "Compression Breakout",
        ].includes(e.type)
      )
        events.push({
          id: e.id + ":formed",
          condition: e.type,
          time: e.time,
          reason: e.reason,
        });
      if (!before) continue;
      if (["FVG", "Order Block"].includes(e.type) && e.retests > before.retests)
        events.push({
          id: e.id + ":retest:" + e.retests,
          condition: e.type === "FVG" ? "FVG Return" : "OB Return",
          time: lastTime,
          reason: e.reason,
        });
      if (
        (before.fillPct || 0) < 100 &&
        (e.fillPct ?? (e.lifecycle === "Fully Mitigated" ? 100 : 0)) >= 100
      )
        events.push({
          id: e.id + ":filled",
          condition: e.type === "FVG" ? "FVG Filled" : "Zone Filled",
          time: e.mitigatedAt || lastTime,
          reason: e.reason,
        });
      if (before.state !== e.lifecycle && e.lifecycle === "Invalidated")
        events.push({
          id: e.id + ":" + e.lifecycle,
          condition:
            e.lifecycle === "Invalidated"
              ? "Structure Invalidated"
              : e.type === "FVG"
                ? "FVG Filled"
                : "Zone Filled",
          time: e.mitigatedAt || e.invalidatedAt || lastTime,
          reason: e.reason,
        });
    }
    return { snapshot, events };
  }
  return { scan, defaults, types, lifecycleChanges, compressionBoundary };
});
