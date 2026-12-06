(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.AlertsCore = factory();
})(globalThis, () => {
  function evaluate(condition, metrics) {
    const value = metrics[condition.type];
    if (
      value === undefined ||
      value === null ||
      (typeof value === "number" && !Number.isFinite(value))
    )
      return null;
    if (typeof value === "boolean" && condition.op !== "exists") return null;
    const target = Number(condition.value);
    if (condition.op === "exists") return Boolean(value);
    if (!Number.isFinite(target)) return null;
    switch (condition.op) {
      case ">=":
        return value >= target;
      case "<=":
        return value <= target;
      case ">":
        return value > target;
      case "<":
        return value < target;
      default:
        return null;
    }
  }
  function matches(rule, metrics, now = Date.now()) {
    if (
      rule.pausedUntil > now ||
      rule.enabled === false ||
      now - (rule.lastTriggered || 0) <
        Math.max(10, rule.cooldown || 300) * 1000 ||
      !rule.conditions?.length
    )
      return false;
    const values = rule.conditions.map((c) => evaluate(c, metrics));
    return rule.logic === "OR"
      ? values.some((v) => v === true)
      : values.every((v) => v === true);
  }
  function derivativeMetric(kind, data, now = Date.now()) {
    if (data?.status !== "ok" || !Array.isArray(data.rows)) return null;
    const latest = data.rows.at(-1), before = data.rows.at(-2), hour = 3600000;
    const valid = row => Number.isFinite(row?.value) && Number.isSafeInteger(row.time) && row.time > 0;
    if (!valid(latest) || latest.time > now) return null;
    if (kind === "funding")
      return now - latest.time < 25 * hour ? {value:latest.value,time:latest.time} : null;
    if (kind !== "oi" || data.interval !== "1h" || !valid(before) || before.value <= 0 || latest.value < 0 ||
        now - latest.time >= 2 * hour || latest.time - before.time !== hour) return null;
    return {value:(latest.value / before.value - 1) * 100,time:latest.time};
  }
  return { evaluate, matches, derivativeMetric };
});
