"use strict";
const { cached, request } = require("./data-hub"),
  { classify } = require("./public/netflow-core");
const POR =
  "https://www.binance.com/bapi/apex/v1/public/apex/market/por/address";
async function registry() {
  return cached("binance-btc-por", 3600000, async () => {
    const d = await request(POR);
    if (d.code !== "000000" || !Array.isArray(d.data))
      throw new Error("Binance PoR: неверный ответ");
    const addresses = [
      ...new Set(
        d.data
          .filter(
            (r) =>
              r.network === "BTC" &&
              typeof r.address === "string" &&
              /^(bc1[a-z0-9]{20,85}|[13][a-km-zA-HJ-NP-Z1-9]{25,40})$/.test(
                r.address,
              ),
          )
          .map((r) => r.address),
      ),
    ].sort();
    if (!addresses.length)
      throw new Error("Нет проверенных BTC адресов в текущем PoR");
    return {
      source: POR,
      label: "Binance official Proof of Reserves",
      time: Date.now(),
      addresses,
      labelDates: Object.fromEntries(
        d.data
          .filter((r) => r.network === "BTC" && addresses.includes(r.address))
          .map((r) => [r.address, Number(r.createTime) || Date.now()]),
      ),
    };
  });
}
async function netflow(address) {
  const reg = await registry();
  if (address && !reg.addresses.includes(address))
    throw Object.assign(
      new Error("Адрес не входит в официальный BTC PoR Binance"),
      { status: 400 },
    );
  const selected = address || reg.addresses[0];
  return cached("netflow:" + selected, 60000, async () => {
    const [rows, info] = await Promise.all([
      request(
        "https://mempool.space/api/address/" +
          encodeURIComponent(selected) +
          "/txs",
      ),
      request(
        "https://mempool.space/api/address/" + encodeURIComponent(selected),
      ),
    ]);
    if (!Array.isArray(rows))
      throw new Error("Неверные данные Bitcoin explorer");
    return {
      source: "mempool.space / Bitcoin",
      status: "REST",
      time: Date.now(),
      registry: reg,
      address: selected,
      rows: rows
        .map((t) => {
          const r = classify(t, reg.addresses);
          if (r?.time && r.time < reg.labelDates[selected])
            return {
              ...r,
              type: "pre-label / unverified ownership",
              inflow: null,
              outflow: null,
              netflow: null,
            };
          return r;
        })
        .filter(Boolean),
      addressStats: info.chain_stats,
      coverage: `Один выбранный официальный PoR-адрес; последняя страница explorer (${rows.length} транзакций). Не полный поток Binance/BTC и не полный период. Смешанные входы и история до метки PoR исключены. Переводы внутри опубликованного набора отделены; неизвестные контрагенты могут быть другими адресами самой биржи.`,
    };
  });
}
module.exports = { registry, netflow };
