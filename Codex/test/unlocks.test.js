const { test } = require("node:test"),
  a = require("node:assert/strict"),
  c = require("../public/unlocks-core");
test("APT scheduled model conserves disclosed vesting allocations without invented exact dates", () => {
  const all = Array.from({ length: 11 }, (_, i) => c.schedule(2022 + i)).flat();
  for (const [name, expected] of [
    ["Community", 385217359.767],
    ["Foundation", 160000000],
    ["Core Contributors", 190000000],
    ["Investors", 134782640.233],
  ])
    a(
      Math.abs(
        all
          .filter((r) => r.recipient === name)
          .reduce((s, r) => s + r.amount, 0) - expected,
      ) < 0.01,
    );
  a(all.every((r) => r.exactDate === false));
  a(!c.schedule(2027).some((r) => r.recipient === "Investors"));
  a.throws(() => c.schedule(2033));
});
test("official schedule verifier fails closed when allocation or vesting rule changes", () => {
  const reference =
    "510,217,359.767 190,000,000.000 165,000,000.000 125,000,000 APT 5,000,000 APT 134,782,640.233 1/120 13th month 19th month October 12, 2022";
  a(c.verified(reference));
  a(!c.verified(reference.replace("1/120", "1/100")));
  a(!c.verified(reference.replace("5,000,000 APT 134", "6,000,000 APT 134")));
});
test("temporary upstream block uses dated STALE evidence, changed content never falls back", () => {
  const { selectPlan } = require("../unlocks-plan"),
    snapshot = require("../data/aptos-vesting-source.json"),
    now = Date.parse(snapshot.capturedAt) + 1000,
    blocked = selectPlan(
      { status: "rejected", reason: new Error("HTTP 429") },
      now,
    );
  a.equal(blocked.status, "STALE");
  a.equal(blocked.verifiedAt, Date.parse(snapshot.capturedAt));
  a.throws(
    () => selectPlan({ status: "fulfilled", value: "changed document" }, now),
    /SOURCE_CHANGED/,
  );
  a.throws(
    () => selectPlan({ status: "rejected" }, now + 31 * 86400000),
    /старше/,
  );
});
