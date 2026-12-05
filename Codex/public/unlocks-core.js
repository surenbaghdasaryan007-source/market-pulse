(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.UnlocksCore = factory();
})(globalThis, () => {
  const SOURCE =
    "https://aptosfoundation.org/currents/aptos-tokenomics-overview";
  function schedule(year, months = 12) {
    if (
      !Number.isInteger(year) ||
      year < 2022 ||
      year > 2032 ||
      !Number.isInteger(months) ||
      months < 1 ||
      months > 12
    )
      throw new Error("Год 2022–2032, окно 1–12 месяцев");
    const out = [];
    for (let i = 1; i <= 120; i++) {
      const start = Date.UTC(2022, 9 + i, 1),
        end = Date.UTC(2022, 10 + i, 1);
      if (
        new Date(start).getUTCFullYear() !== year ||
        new Date(start).getUTCMonth() >= months
      )
        continue;
      const groups = [
        ["Community", (510217359.767 - 125000000) / 120],
        ["Foundation", (165000000 - 5000000) / 120],
      ];
      if (i >= 13 && i <= 48) {
        const factor = i <= 18 ? 3 / 48 : 1 / 48;
        groups.push(
          ["Core Contributors", 190000000 * factor],
          ["Investors", 134782640.233 * factor],
        );
      }
      for (const [recipient, amount] of groups)
        out.push({
          id: "APT:" + i + ":" + recipient,
          asset: "APT",
          periodStart: start,
          periodEnd: end,
          amount,
          recipient,
          source: SOURCE,
          exactDate: false,
          kind: "Scheduled model",
        });
    }
    return out;
  }
  function verified(text) {
    const plain = text.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ");
    return [
      "510,217,359.767",
      "190,000,000.000",
      "165,000,000.000",
      "125,000,000 APT",
      "5,000,000 APT",
      "134,782,640.233",
      "1/120",
      "13th month",
      "19th month",
      "October 12, 2022",
    ].every((s) =>
      new RegExp("(^|[^0-9,])" + s.replaceAll(".", "\\.") + "(?![0-9,])").test(
        plain,
      ),
    );
  }
  return { SOURCE, schedule, verified };
});
