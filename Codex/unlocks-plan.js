"use strict";
const snapshot = require("./data/aptos-vesting-source.json"),
  { SOURCE, verified } = require("./public/unlocks-core");
function selectPlan(result, now = Date.now()) {
  if (result.status === "fulfilled") {
    if (!verified(result.value))
      throw new Error(
        "SOURCE_CHANGED: Официальное расписание/формат изменились. Модель остановлена до проверки источника.",
      );
    return {
      status: "REST",
      verifiedAt: now,
      issue: null,
      version: snapshot.modelVersion,
    };
  }
  const captured = Date.parse(snapshot.capturedAt);
  if (
    snapshot.source !== SOURCE ||
    !verified(snapshot.facts.join(" ")) ||
    !Number.isFinite(captured) ||
    now - captured > 30 * 86400000 ||
    now < captured
  )
    throw new Error(
      "Официальный источник недоступен, проверенная копия старше допустимого срока. Календарь временно недоступен.",
    );
  return {
    status: "STALE",
    verifiedAt: captured,
    issue: String(result.reason?.message || "Официальный источник недоступен"),
    version: snapshot.modelVersion,
    snapshotHash: snapshot.sha256,
  };
}
module.exports = { selectPlan };
