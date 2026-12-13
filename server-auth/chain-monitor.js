const CM_KEY = "chain-monitor-v1";
const CM_MINUTE = 60000;
const CM_WALLET_URL = "https://ccx.upbit.com/api/v1/status/network/wallet";
const CM_BITHUMB_URL = "https://api.bithumb.com/public/assetsstatus/ALL";
const CM_CHAINS = [
  { id: "ethereum", names: ["Ethereum", "ETH", "Ethereum (ERC20)", "ETH (ERC20)", "ERC20"], urls: ["https://ethereum-rpc.publicnode.com", "https://cloudflare-eth.com"] },
  { id: "bsc", names: ["BNB Smart Chain", "BSC", "BEP20"], urls: ["https://bsc-dataseed.binance.org", "https://bsc-rpc.publicnode.com"] },
  { id: "polygon", names: ["Polygon", "POLYGON", "MATIC"], urls: ["https://polygon-bor-rpc.publicnode.com", "https://polygon.drpc.org"] },
  { id: "arbitrum", names: ["Arbitrum One", "ARBITRUM"], urls: ["https://arb1.arbitrum.io/rpc", "https://arbitrum-one-rpc.publicnode.com"] },
  { id: "base", names: ["Base", "BASE"], urls: ["https://mainnet.base.org", "https://base-rpc.publicnode.com"] },
  { id: "optimism", names: ["Optimism", "OP"], urls: ["https://mainnet.optimism.io", "https://optimism-rpc.publicnode.com"] },
  { id: "avalanche", names: ["Avalanche C-Chain", "AVAXC"], urls: ["https://api.avax.network/ext/bc/C/rpc", "https://avalanche-c-chain-rpc.publicnode.com"] },
  { id: "conflux-core", names: ["Conflux", "Conflux Core Space", "CFX"], core: true, urls: ["https://main.confluxrpc.com", "https://main.confluxrpc.org"] },
  { id: "conflux-espace", names: ["Conflux eSpace", "CFX eSpace", "CFXEVM"], urls: ["https://evm.confluxrpc.com", "https://evm.confluxrpc.org"] },
];
const cmName = value => String(value || "").toLowerCase().replace(/[\s_-]/g, "");
const CM_CHAIN_ALIASES = new Map(CM_CHAINS.flatMap(chain => chain.names.map(name => [cmName(name), chain])));
const cmSymbol = value => typeof value === "string" && /^[A-Z0-9]{1,40}$/.test(value);
const cmLabel = value => typeof value === "string" && value.trim().length > 0 && value.length <= 100 && !/[\x00-\x1f]/.test(value);
const cmFresh = (at, now, age = 3 * CM_MINUTE) => Number.isFinite(at) && at > 0 && at <= now + 10000 && now - at < age;
const cmChain = (name, net) => CM_CHAIN_ALIASES.get(cmName(name)) || CM_CHAIN_ALIASES.get(cmName(net));
const cmThreshold = net => ({ BTC: 60, BCH: 60, BSV: 60, XEC: 60, BTG: 60, LTC: 20, DOGE: 10, DASH: 20, ZEC: 15, DCR: 30, RVN: 15 })[net] * CM_MINUTE || 5 * CM_MINUTE;

export async function readChainMonitor(storage) {
  return storage.transaction(async tx => {
    const meta = await tx.get(CM_KEY);
    if (!Number.isInteger(meta?.parts) || meta.parts < 1 || meta.parts > 150) return null;
    const chunks = [];
    for (let i = 0; i < meta.parts; i++) {
      const part = await tx.get(`${CM_KEY}:${i}`);
      if (typeof part !== "string") return null;
      chunks.push(part);
    }
    try { return JSON.parse(chunks.join("")); } catch { return null; }
  });
}

async function cmWrite(storage, value) {
  const text = JSON.stringify(value), size = 20000;
  if (text.length > size * 150) throw new Error("monitor_storage_limit");
  await storage.transaction(async tx => {
    const old = await tx.get(CM_KEY);
    const parts = Math.ceil(text.length / size);
    for (let i = 0; i < parts; i++) await tx.put(`${CM_KEY}:${i}`, text.slice(i * size, (i + 1) * size));
    for (let i = parts; i < (old?.parts || 0); i++) await tx.delete(`${CM_KEY}:${i}`);
    await tx.put(CM_KEY, { parts });
  });
}

// Endpoints are fixed in this module; user input never selects an RPC or fetch URL.
async function cmJson(fetcher, url, rpc = null) {
  const controller = new AbortController(), timer = setTimeout(() => controller.abort(), 6500);
  try {
    const response = await fetcher(url, { signal: controller.signal, redirect: "manual",
      headers: { Accept: "application/json", ...(rpc ? { "Content-Type": "application/json" } : {}) },
      ...(rpc ? { method: "POST", body: JSON.stringify({ jsonrpc: "2.0", id: 1, ...rpc }) } : {}),
      cf: { cacheTtl: 0, cacheEverything: false } });
    if (!response.ok) throw new Error("monitor_upstream_error");
    const reader = response.body.getReader(), chunks = [];
    let bytes = 0;
    try {
      for (;;) {
        const part = await reader.read();
        if (part.done) break;
        bytes += part.value.byteLength;
        if (bytes > 2 * 1024 * 1024) throw new Error("monitor_response_limit");
        chunks.push(part.value);
      }
    } finally { await reader.cancel().catch(() => {}); }
    const buffer = new Uint8Array(bytes); let offset = 0;
    for (const chunk of chunks) { buffer.set(chunk, offset); offset += chunk.length; }
    return JSON.parse(new TextDecoder().decode(buffer));
  } finally { clearTimeout(timer); }
}

async function cmPool(items, callback, count = 4) {
  let cursor = 0;
  await Promise.all(Array.from({ length: Math.min(count, items.length) }, async () => {
    while (cursor < items.length) { const item = items[cursor++]; await callback(item); }
  }));
}

export function normalizeMonitorWallets(payload, now) {
  if (!Array.isArray(payload) || !payload.length || payload.length > 5000) throw new Error("invalid_wallet_feed");
  const result = [], seen = new Set();
  for (const item of payload) {
    if (!cmSymbol(item?.currency) || !/^[A-Z0-9_]{1,40}$/.test(item.net_type || "") || !cmLabel(item.network_name)
      || !["working", "deposit_only", "withdraw_only", "paused", "unsupported"].includes(item.wallet_state)) continue;
    const key = `${item.currency}:${item.net_type}`;
    if (seen.has(key)) throw new Error("duplicate_wallet_identity");
    seen.add(key);
    const at = Date.parse(item.block_updated_at);
    const height = Number(item.block_height);
    result.push({ symbol: item.currency, net: item.net_type, name: item.network_name, wallet: item.wallet_state,
      block: ["normal", "delayed", "inactive"].includes(item.block_state) ? item.block_state : "unknown",
      height: Number.isSafeInteger(height) && height > 0 ? height : null,
      blockAt: at > 0 && at <= now + 10000 ? at : null });
  }
  if (!result.length) throw new Error("empty_wallet_feed");
  return result;
}

function cmMarkets(payload) {
  if (!Array.isArray(payload) || !payload.length || payload.length > 5000) throw new Error("invalid_market_catalog");
  const rows = payload.filter(row => /^KRW-[A-Z0-9]{1,40}$/.test(row?.market || ""));
  if (!rows.length) throw new Error("empty_krw_market_catalog");
  return rows.map(row => ({ symbol: row.market.slice(4), name: cmLabel(row.korean_name) ? row.korean_name : row.market.slice(4),
    englishName: cmLabel(row.english_name) ? row.english_name : "" }));
}

function cmTransition(previous, proposed, now, immediate = false) {
  const old = previous || {};
  const candidateCount = old.candidate === proposed ? (old.candidateCount || 0) + 1 : 1;
  const state = immediate || proposed === "unknown" || proposed === "source_error" || candidateCount >= 2 ? proposed : old.state || "checking";
  return { ...old, state, candidate: proposed, candidateCount: Math.min(2, candidateCount),
    lastKnownState: ["unknown", "source_error", "checking"].includes(state) ? old.lastKnownState || "unknown" : state,
    since: state === old.state ? old.since || now : now };
}

async function cmProbe(chain, fetcher, now) {
  const samples = await Promise.all(chain.urls.map(async url => {
    try {
      const payload = await cmJson(fetcher, url, { method: chain.core ? "cfx_getBlockByEpochNumber" : "eth_getBlockByNumber",
        params: [chain.core ? "latest_state" : "latest", false] });
      const block = payload?.result, height = Number(chain.core ? block?.epochNumber : block?.number);
      const at = Number(block?.timestamp) * 1000;
      if (!Number.isSafeInteger(height) || height <= 0 || !Number.isFinite(at) || at <= 0 || at > now + 10000) throw new Error("invalid_block");
      return { height, at };
    } catch { return null; }
  }));
  const good = samples.filter(Boolean), newest = good.sort((a, b) => b.at - a.at)[0];
  return { samples: good.length, checkedAt: now, blockAt: newest?.at || null, height: newest?.height || null,
    proposed: !good.length ? "source_error" : good.every(row => now - row.at > 5 * CM_MINUTE)
      ? good.length >= 2 ? "halt_suspected" : "source_error"
      : good.some(row => now - row.at > 5 * CM_MINUTE) ? "source_error" : "normal" };
}

export async function collectChainMonitor(storage, readMarket, fetcher = fetch, now = Date.now()) {
  const old = await readChainMonitor(storage);
  if (old && now - old.checkedAt < 50000) return old;
  const value = old || { version: 1, catalogs: {}, wallets: [], walletAt: 0, bithumb: {}, bithumbAt: 0, networks: {}, chains: {}, events: [], previousWallets: {} };
  const previousChains = structuredClone(value.chains);
  const errors = [];
  await cmPool(["upbit", "bithumb"], async exchange => {
    const previous = value.catalogs[exchange];
    if (cmFresh(previous?.at, now, 5 * CM_MINUTE)) return;
    try {
      const rows = cmMarkets(await cmJson(fetcher, `https://api.${exchange}.com/v1/market/all`));
      if (previous?.rows.length >= 50 && rows.length < previous.rows.length * 0.7) throw new Error("catalog_drop");
      value.catalogs[exchange] = { at: now, rows };
    } catch { errors.push(`${exchange}_catalog`); }
  });
  await cmPool(["upbit", "bithumb"], async exchange => {
    try {
      if (exchange === "upbit") {
        const wallets = normalizeMonitorWallets(await cmJson(fetcher, CM_WALLET_URL), now);
        if (value.wallets.length >= 50 && wallets.length < value.wallets.length * 0.7) throw new Error("wallet_drop");
        value.wallets = wallets; value.walletAt = now;
      } else {
        const data = await cmJson(fetcher, CM_BITHUMB_URL);
        if (data?.status !== "0000" || !data.data || typeof data.data !== "object") throw new Error("invalid_bithumb_status");
        const entries = Object.entries(data.data).filter(([symbol, row]) => cmSymbol(symbol)
          && [0, 1, "0", "1"].includes(row.deposit_status) && [0, 1, "0", "1"].includes(row.withdrawal_status));
        if (!entries.length || Object.keys(value.bithumb).length >= 50 && entries.length < Object.keys(value.bithumb).length * 0.7) throw new Error("empty_bithumb_status");
        value.bithumb = Object.fromEntries(entries.map(([symbol, row]) => [symbol, { deposit: Number(row.deposit_status) === 1, withdraw: Number(row.withdrawal_status) === 1 }]));
        value.bithumbAt = now;
      }
    } catch { errors.push(`${exchange}_status`); }
  });
  // Read the site's verified coin-type/network catalog only when it needs renewing.
  if (!cmFresh(value.seedAt, now, 60 * CM_MINUTE)) {
    try {
      const market = await readMarket();
      const listed = new Map((value.catalogs.bithumb?.rows || []).map(row => [row.symbol, row]));
      for (const row of market?.boards?.bithumb || []) {
        const current = listed.get(row.symbol);
        if (!current || cmName(current.englishName) !== cmName(row.englishName) || !/^C\d{4,8}$/.test(row.coinType || "")) continue;
        const seed = market.bithumbAudit?.assets?.[row.symbol];
        const previous = value.networks[row.symbol];
        if (previous?.coinType === row.coinType) continue;
        value.networks[row.symbol] = { coinType: row.coinType, at: 0, networks: [],
          ...(seed?.coinType === row.coinType && seed.englishName === row.englishName && !seed.networksError
            && Array.isArray(seed.networks) ? { networks: seed.networks, at: Number(seed.networksCheckedAt) * 1000 } : {}) };
      }
      value.seedAt = now;
    } catch { errors.push("bithumb_network_catalog"); }
  }
  const activeBithumb = new Set((value.catalogs.bithumb?.rows || []).map(row => row.symbol));
  for (const symbol of Object.keys(value.networks)) if (!activeBithumb.has(symbol)) delete value.networks[symbol];
  const due = Object.entries(value.networks).filter(([, item]) => !cmFresh(item.attemptAt || item.at, now, 60 * CM_MINUTE))
    .sort((a, b) => (a[1].attemptAt || a[1].at || 0) - (b[1].attemptAt || b[1].at || 0)).slice(0, 8);
  await cmPool(due, async ([symbol, item]) => {
    item.attemptAt = now;
    try {
      const result = await cmJson(fetcher, `https://gw.bithumb.com/exchange/v1/coin-inout/info/${item.coinType}`);
      if (result?.status !== 200 || result.data?.coinType !== item.coinType || result.data?.coinSymbol !== symbol
        || !Array.isArray(result.data.networkInfoList) || !result.data.networkInfoList.length || result.data.networkInfoList.length > 40) throw new Error("network_identity");
      const networks = result.data.networkInfoList.map(row => {
        if (!/^N\d{4,8}$/.test(row.networkKey || "") || !cmLabel(row.networkName)
          || typeof row.isDepositAvailable !== "boolean" || typeof row.isWithdrawAvailable !== "boolean") throw new Error("network_shape");
        return { key: row.networkKey, name: row.networkName, deposit: row.isDepositAvailable, withdraw: row.isWithdrawAvailable };
      });
      Object.assign(item, { networks, at: now, error: false });
    } catch { item.error = true; item.attemptAt = now - 55 * CM_MINUTE; }
  });
  value.errors = errors; value.checkedAt = now;
  const observations = new Map();
  for (const row of value.wallets) {
    const id = cmChain(row.name, row.net)?.id || `upbit:${row.net}`;
    const current = observations.get(id);
    if (!current || (row.blockAt || 0) > (current.blockAt || 0)) observations.set(id, row);
  }
  for (const [id, row] of observations) {
    const previous = previousChains[id];
    const proposed = errors.includes("upbit_status") || !cmFresh(value.walletAt, now) ? "source_error"
      : !row.blockAt || !row.height || row.block === "unknown" ? "unknown"
      : row.block !== "normal" || now - row.blockAt > cmThreshold(row.net) ? "node_delayed" : "normal";
    value.chains[id] = { ...cmTransition(previous, proposed, now), blockAt: row.blockAt, height: row.height,
      checkedAt: errors.includes("upbit_status") ? previous?.checkedAt || 0 : now, source: "upbit", samples: 1 };
  }
  const relevant = CM_CHAINS.filter(chain => observations.has(chain.id)
    || Object.values(value.networks).some(item => item.networks.some(net => cmChain(net.name)?.id === chain.id))
    || chain.id.startsWith("conflux-") && ["upbit", "bithumb"].some(exchange => value.catalogs[exchange]?.rows.some(row => row.symbol === "CFX")));
  const priorities = relevant.sort((a, b) => Number(b.id.startsWith("conflux-")) - Number(a.id.startsWith("conflux-"))
    || Number(value.chains[b.id]?.candidate === "node_delayed") - Number(value.chains[a.id]?.candidate === "node_delayed")
    || (value.probes?.[a.id]?.checkedAt || 0) - (value.probes?.[b.id]?.checkedAt || 0)).slice(0, 6);
  value.probes ||= {};
  await cmPool(priorities, async chain => { value.probes[chain.id] = await cmProbe(chain, fetcher, now); }, 3);
  for (const chain of relevant) {
    const probe = value.probes[chain.id];
    if (!cmFresh(probe?.checkedAt, now)) continue;
    const previous = previousChains[chain.id];
    value.chains[chain.id] = probe.checkedAt === now
      ? { ...cmTransition(previous, probe.proposed, now), ...probe, blockAt: probe.blockAt || previous?.blockAt || null,
        height: probe.height || previous?.height || null, source: "rpc" }
      : previous?.source === "rpc" ? previous : value.chains[chain.id];
  }
  const rows = chainMonitorRows(value, now), groups = new Map();
  for (const row of rows) {
    const key = `block:${row.chain}`;
    if (!groups.has(key)) groups.set(key, { key, kind: "block", state: row.blockState, network: row.network, targets: [] });
    groups.get(key).targets.push({ exchange: row.exchange, symbol: row.symbol });
    if (row.wallet !== "unknown") groups.set(`wallet:${row.id}`, { key: `wallet:${row.id}`, kind: "wallet", state: row.wallet, network: row.network,
      targets: [{ exchange: row.exchange, symbol: row.symbol }] });
  }
  value.eventStates ||= {};
  for (const group of groups.values()) {
    const previous = value.eventStates[group.key];
    const normal = group.kind === "block" ? "normal" : "working";
    const anomaly = group.kind === "block" ? ["node_delayed", "halt_suspected"].includes(group.state) : ![normal, "unsupported"].includes(group.state);
    if ((anomaly || group.state === normal && previous?.incident) && previous?.state !== group.state) {
      const targets = [...new Map(group.targets.map(row => [`${row.exchange}:${row.symbol}`, row])).values()];
      value.events.unshift({ id: `${now}:${group.key}`, kind: group.kind, state: group.state, at: now,
        network: group.network, targets, recovered: group.state === normal });
    }
    // A failed query never closes a previously detected incident.
    if (!["source_error", "checking", "unknown"].includes(group.state)) value.eventStates[group.key] = { state: group.state, incident: anomaly };
  }
  value.eventStates = Object.fromEntries(Object.entries(value.eventStates).filter(([key]) => groups.has(key)));
  value.events = value.events.filter(event => now - event.at < 30 * 86400000).slice(0, 200);
  while (JSON.stringify(value.events).length > 160000) value.events.pop();
  const used = new Set(rows.map(row => row.chain));
  for (const key of Object.keys(value.chains)) if (!used.has(key)) delete value.chains[key];
  await cmWrite(storage, value);
  return value;
}

export function chainMonitorRows(value, now = Date.now()) {
  const rows = [];
  if (!value) return rows;
  const byName = new Map(), bySymbol = new Map();
  for (const row of value.wallets) {
    for (const name of new Set([cmName(row.name), cmName(row.net)])) {
      if (!byName.has(name)) byName.set(name, new Map());
      byName.get(name).set(row.net, row);
    }
    if (!bySymbol.has(row.symbol)) bySymbol.set(row.symbol, []);
    bySymbol.get(row.symbol).push(row);
  }
  const add = (exchange, market, network, wallet, walletAt, scope = "supported") => {
    const known = cmChain(network.name, network.net);
    const matches = byName.get(cmName(network.name));
    const match = matches?.size === 1 ? matches.values().next().value : null;
    const chain = known?.id || (exchange === "upbit" ? `upbit:${network.net}` : match ? `upbit:${match.net}` : `bithumb:${network.key || market.symbol}`);
    const observation = value.chains[chain];
    const blockState = !cmFresh(value.checkedAt, now) || observation && !cmFresh(observation.checkedAt, now) ? "source_error" : observation?.state || "unknown";
    rows.push({ id: `${exchange}:${market.symbol}:${scope}:${network.net || network.key || known?.id || "unknown"}`,
      exchange, symbol: market.symbol, name: market.name, network: network.name || "지원 체인 확인 중", chain, scope,
      blockState, blockAt: observation?.blockAt || null, height: observation?.height || null, source: observation?.source || "",
      lastKnownBlockState: observation?.lastKnownState || "unknown", lastKnownWallet: wallet,
      sourceCheckedAt: observation?.checkedAt || 0, samples: observation?.samples || 0,
      wallet: cmFresh(walletAt, now) ? wallet : "unknown", walletAt: walletAt || 0,
      networkAt: network.at || 0 });
  };
  for (const market of value.catalogs.upbit?.rows || []) {
    const networks = bySymbol.get(market.symbol) || [];
    for (const net of networks.length ? networks : [{ name: "지원 체인 확인 중" }]) add("upbit", market, net, net.wallet || "unknown",
      value.errors.includes("upbit_status") ? 0 : value.walletAt);
  }
  for (const market of value.catalogs.bithumb?.rows || []) {
    const catalog = value.networks[market.symbol];
    const nets = cmFresh(catalog?.at, now, 24 * 3600000) ? catalog.networks : [];
    const bulk = value.bithumb[market.symbol];
    const wallet = bulk ? bulk.deposit && bulk.withdraw ? "working" : bulk.deposit ? "deposit_only" : bulk.withdraw ? "withdraw_only" : "paused" : "unknown";
    // Bulk Bithumb status is asset-wide, never claimed to be per-network status.
    add("bithumb", market, { name: "전체 입출금", key: "asset" }, wallet, value.errors.includes("bithumb_status") ? 0 : value.bithumbAt, "asset");
    for (const net of nets) add("bithumb", market, { ...net, at: catalog.at },
      catalog.error ? "unknown" : net.deposit && net.withdraw ? "working" : net.deposit ? "deposit_only" : net.withdraw ? "withdraw_only" : "paused", catalog.at);
    if (!nets.length) add("bithumb", market, { name: "지원 체인 확인 중" }, "unknown", 0);
  }
  for (const exchange of ["upbit", "bithumb"]) {
    const market = value.catalogs[exchange]?.rows.find(row => row.symbol === "CFX");
    for (const chain of CM_CHAINS.filter(item => item.id.startsWith("conflux-"))) {
      if (market && !rows.some(row => row.exchange === exchange && row.symbol === "CFX" && row.chain === chain.id))
        add(exchange, market, { name: chain.id === "conflux-core" ? "Conflux Core Space" : "Conflux eSpace", key: chain.id }, "unknown", 0, "related");
    }
  }
  return rows;
}

export function publicChainMonitor(value, now = Date.now()) {
  const rows = chainMonitorRows(value, now);
  const stale = !value || !cmFresh(value.checkedAt, now);
  return { version: 1, checkedAt: value?.checkedAt || 0, stale, errors: value?.errors || [],
    catalogAges: Object.fromEntries(["upbit", "bithumb"].map(exchange => [exchange, value?.catalogs[exchange]?.at || 0])),
    rows, events: value?.events || [], intervalSeconds: 60 };
}
