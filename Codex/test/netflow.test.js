const { test } = require("node:test"),
  a = require("node:assert/strict"),
  { classify } = require("../public/netflow-core");
const tx = (ins, outs) => ({
  txid: "a".repeat(64),
  vin: ins.map(([address, value]) => ({
    prevout: { scriptpubkey_address: address, value },
  })),
  vout: outs.map(([address, value]) => ({
    scriptpubkey_address: address,
    value,
  })),
  status: { confirmed: true, block_time: 1 },
  fee: 1000,
});
test("verified CEX flows separate external, internal and mixed inputs", () => {
  const known = ["cex1", "cex2"];
  a.equal(
    classify(tx([["user", 100000000]], [["cex1", 99000000]]), known).inflow,
    0.99,
  );
  a.equal(
    classify(
      tx(
        [["cex1", 100000000]],
        [
          ["user", 50000000],
          ["cex2", 49999000],
        ],
      ),
      known,
    ).outflow,
    0.5,
  );
  a.equal(
    classify(tx([["cex1", 100000000]], [["cex2", 99999000]]), known).type,
    "internal",
  );
  const mixed = classify(
    tx(
      [
        ["cex1", 1000],
        ["user", 2000],
      ],
      [["cex2", 2000]],
    ),
    known,
  );
  a.equal(mixed.type, "mixed/ambiguous");
  a.equal(mixed.netflow, null);
});
