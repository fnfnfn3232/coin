export function parseBithumbInternalSupply(payload, coinType, now = Date.now()) {
  const row = payload?.status === 200 && payload.data;
  if (!row || row.coinType !== coinType || row.mktType !== "C0100") throw new Error("invalid_bithumb_internal_identity");
  const quantity = String(row.accumulationDepositAmt ?? "");
  const stamp = String(row.timestamp || "");
  const at = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(stamp) ? Date.parse(stamp.replace(" ", "T") + "+09:00") : NaN;
  if (!/^\d{1,40}(?:\.\d{1,18})?$/.test(quantity) || !Number.isFinite(at) || at <= 0 || at > now + 60000
    || new Date(at + 32400000).toISOString().slice(0, 19).replace("T", " ") !== stamp) throw new Error("invalid_bithumb_internal_supply");
  const rate = String(row.depositChangeRate ?? "");
  return { quantity, sourceAt: Math.floor(at / 1000), checkedAt: Math.floor(now / 1000),
    changeRate: /^-?\d{1,8}(?:\.\d{1,12})?$/.test(rate) ? rate : null };
}

export function parseBithumbNetworks(payload, coinType, symbol) {
  const row = payload?.status === 200 && payload.data;
  if (!row || row.coinType !== coinType || row.coinSymbol !== symbol) throw new Error("invalid_bithumb_network_identity");
  if (!Array.isArray(row.networkInfoList) || !row.networkInfoList.length || row.networkInfoList.length > 40) throw new Error("invalid_bithumb_networks");
  const values = new Map();
  for (const item of row.networkInfoList) {
    if (!/^N\d{4,8}$/.test(item?.networkKey || "") || typeof item.networkName !== "string" || !item.networkName.trim()
      || item.networkName.length > 100 || typeof item.isDepositAvailable !== "boolean" || typeof item.isWithdrawAvailable !== "boolean") throw new Error("invalid_bithumb_network");
    values.set(item.networkKey, { key: item.networkKey, name: item.networkName.trim(), deposit: item.isDepositAvailable, withdraw: item.isWithdrawAvailable });
  }
  return [...values.values()];
}
