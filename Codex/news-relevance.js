"use strict";
// Conservative title/description filter for the macro feed; keep crypto-native sources.
function marketRelevantNews(item) {
  if (!item || !item.title) return false;
  if (item.category === "Крипто") return true;
  const text = item.title + " " + (item.description || "");
  return /\b(?:bitcoin|ethereum|crypto(?:currency|currencies)?|stablecoins?|digital assets?|federal reserve|fomc|fed (?:rate|chair|policy|cuts?|hikes?)|interest rates?|rate (?:cuts?|hikes?|decision)|inflation|consumer price index|cpi|ppi|nonfarm payrolls?|jobs report|unemployment|gdp|central banks?|monetary policy|treasury yields?|tariffs?|trade war|oil prices?)\b/i.test(text);
}
module.exports = {marketRelevantNews};
