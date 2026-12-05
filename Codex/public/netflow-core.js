(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.NetflowCore = factory();
})(globalThis, () => {
  function classify(tx, knownAddresses) {
    const known = new Set(knownAddresses),
      inputs = tx.vin || [],
      outputs = tx.vout || [];
    if (!/^[a-f0-9]{64}$/.test(tx.txid) || !inputs.length || !outputs.length)
      return null;
    const inputKnown = inputs.filter((v) =>
        known.has(v.prevout?.scriptpubkey_address),
      ),
      inputExternal = inputs.filter(
        (v) => v.prevout && !known.has(v.prevout.scriptpubkey_address),
      );
    const amount = (items) =>
        items.reduce(
          (s, v) => s + (Number.isSafeInteger(v.value) ? v.value : 0),
          0,
        ),
      received = amount(
        outputs.filter((v) => known.has(v.scriptpubkey_address)),
      ),
      externalOut = amount(
        outputs.filter((v) => !known.has(v.scriptpubkey_address)),
      );
    let type = "unrelated",
      inflow = 0,
      outflow = 0;
    if (
      inputKnown.length &&
      (inputExternal.length || inputs.some((v) => !v.prevout))
    )
      type = "mixed/ambiguous";
    else if (inputKnown.length) {
      outflow = externalOut;
      type = outflow ? "outflow" : "internal";
    } else if (received) {
      inflow = received;
      type = "inflow";
    }
    return {
      id: tx.txid,
      time: tx.status?.block_time ? tx.status.block_time * 1000 : null,
      confirmed: tx.status?.confirmed === true,
      type,
      inflow: type === "mixed/ambiguous" ? null : inflow / 1e8,
      outflow: type === "mixed/ambiguous" ? null : outflow / 1e8,
      netflow: type === "mixed/ambiguous" ? null : (inflow - outflow) / 1e8,
      fee: Number.isSafeInteger(tx.fee) ? tx.fee / 1e8 : null,
    };
  }
  return { classify };
});
