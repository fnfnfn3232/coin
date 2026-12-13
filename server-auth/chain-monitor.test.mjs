import assert from "node:assert/strict";
import { test } from "node:test";
import { collectChainMonitor, publicChainMonitor, readChainMonitor, normalizeMonitorWallets } from "./chain-monitor.js";

function fixture({ slowPoW = false } = {}) {
  const map = new Map();
  const storage = { get: async key => structuredClone(map.get(key)), put: async (key, value) => {
    assert.ok(Buffer.byteLength(JSON.stringify(value)) < 128 * 1024); map.set(key, structuredClone(value));
  }, delete: async key => map.delete(key), transaction: async callback => callback(storage) };
  let now = Date.now(), stopped = true, failed = false, removed = false, walletPaused = false;
  const calls = [];
  const listed = [{ market: "KRW-CFX", korean_name: "Conflux", english_name: "Conflux" },
    { market: "KRW-ETH", korean_name: "Ethereum", english_name: "Ethereum" },
    { market: "KRW-TOKEN", korean_name: "Token", english_name: "Token" },
    { market: "BTC-OTHER", korean_name: "Other", english_name: "Other" }];
  if (slowPoW) listed.push({ market: "KRW-XEC", korean_name: "eCash", english_name: "eCash" });
  const wallet = (symbol, net, name) => ({ currency: symbol, net_type: net, network_name: name,
    wallet_state: walletPaused && symbol === "TOKEN" ? "paused" : "working", block_state: "normal",
    block_height: 100, block_updated_at: new Date(now - 1000).toISOString() });
  const fetcher = async (url, options) => {
    calls.push({ url, options });
    if (failed) throw new Error("offline");
    if (url.includes("market/all")) return Response.json(removed ? listed.filter(row => row.market !== "KRW-TOKEN") : listed);
    if (url.includes("status/network/wallet")) return Response.json([wallet("CFX", "CFX", "Conflux"), wallet("ETH", "ETH", "Ethereum"), wallet("TOKEN", "ETH", "Ethereum"),
      ...(slowPoW ? [{ ...wallet("XEC", "XEC", "eCash"), block_updated_at: new Date(now - 20 * 60000).toISOString() }] : [])]);
    if (url.includes("assetsstatus")) return Response.json({ status: "0000", data: { CFX: { deposit_status: 1, withdrawal_status: 1 }, ETH: { deposit_status: 1, withdrawal_status: 1 }, TOKEN: { deposit_status: 0, withdrawal_status: 1 } } });
    if (url.includes("coin-inout")) {
      const symbol = url.endsWith("C0101") ? "CFX" : "ETH";
      return Response.json({ status: 200, data: { coinType: url.split("/").at(-1), coinSymbol: symbol,
        networkInfoList: [{ networkKey: "N0100", networkName: symbol === "CFX" ? "Conflux" : "Ethereum", isDepositAvailable: true, isWithdrawAvailable: true }] } });
    }
    const rpc = JSON.parse(options.body);
    const stale = stopped && url.includes("evm.conflux");
    return Response.json({ result: { number: "0x64", epochNumber: "0x64",
      timestamp: "0x" + Math.floor((now - (stale ? 19 * 3600000 : 1000)) / 1000).toString(16) } });
  };
  const readMarket = async () => ({ boards: { bithumb: [
    { symbol: "CFX", englishName: "Conflux", coinType: "C0101" }, { symbol: "ETH", englishName: "Ethereum", coinType: "C0102" },
    { symbol: "TOKEN", englishName: "Wrong Project", coinType: "C0103" } ] } });
  return { storage, calls, run: async () => collectChainMonitor(storage, readMarket, fetcher, now),
    advance: (ms = 60000) => { now += ms; }, stop: value => { stopped = value; }, fail: value => { failed = value; },
    remove: () => { removed = true; }, pause: () => { walletPaused = true; }, now: () => now };
}

test("KRW-only monitoring distinguishes Conflux Core/eSpace, confirms stalls twice and deduplicates shared-chain probes", async () => {
  const f = fixture(); let value = await f.run();
  let data = publicChainMonitor(value, f.now());
  assert.equal(data.rows.some(row => row.symbol === "OTHER"), false);
  assert.equal(data.rows.find(row => row.symbol === "CFX" && row.chain === "conflux-espace").blockState, "checking");
  assert.equal(f.calls.filter(call => call.url === "https://ethereum-rpc.publicnode.com").length, 1);
  assert.equal(f.calls.some(call => call.url.endsWith("C0103")), false, "same symbol but wrong project cannot supply chain mapping");
  f.advance(); value = await f.run(); data = publicChainMonitor(value, f.now());
  assert.equal(data.rows.find(row => row.symbol === "CFX" && row.chain === "conflux-espace").blockState, "halt_suspected");
  assert.equal(data.rows.find(row => row.symbol === "CFX" && row.chain === "conflux-core").blockState, "normal");
  assert.equal(data.rows.find(row => row.symbol === "CFX" && row.chain === "conflux-core").wallet, "working");
  const realNetwork = structuredClone(value);
  realNetwork.wallets.find(row => row.symbol === "CFX").name = "Conflux eSpace";
  assert.equal(publicChainMonitor(realNetwork, f.now()).rows.find(row => row.exchange === "upbit" && row.symbol === "CFX" && row.scope === "supported").chain,
    "conflux-espace", 'an explicit eSpace name must not be overridden by the legacy CFX net_type');
  assert.equal(data.rows.find(row => row.exchange === "bithumb" && row.symbol === "TOKEN" && row.scope === "asset").wallet, "withdraw_only");
  const incident = data.events.filter(event => event.state === "halt_suspected");
  assert.equal(incident.length, 1);
  assert.deepEqual(new Set(incident[0].targets.map(row => row.exchange)), new Set(["upbit", "bithumb"]));
  f.advance(); value = await f.run();
  assert.equal(value.events.filter(event => event.state === "halt_suspected").length, 1);
  f.stop(false); f.advance(); value = await f.run();
  assert.equal(publicChainMonitor(value, f.now()).rows.find(row => row.chain === "conflux-espace").blockState, "halt_suspected");
  f.advance(); value = await f.run();
  assert.equal(value.events.filter(event => event.recovered && event.kind === "block").length, 1);
  assert.equal(publicChainMonitor(value, f.now()).rows.find(row => row.chain === "conflux-espace").blockState, "normal");
});

test("upstream failures and old data are unknown, never new halts or false recoveries; public results redact RPC internals", async () => {
  const f = fixture(); await f.run(); f.advance(); await f.run();
  f.fail(true); f.advance(); const value = await f.run();
  const data = publicChainMonitor(value, f.now());
  assert.equal(data.rows.find(row => row.chain === "conflux-espace").blockState, "source_error");
  assert.equal(data.rows.find(row => row.chain === "conflux-espace").lastKnownBlockState, "halt_suspected");
  assert.ok(data.rows.find(row => row.chain === "conflux-espace").blockAt);
  assert.equal(data.events.some(event => event.recovered), false);
  assert.equal(data.rows.find(row => row.exchange === "upbit").wallet, "unknown");
  assert.equal(publicChainMonitor(value, f.now() + 300000).stale, true);
  assert.equal(JSON.stringify(data).includes("confluxrpc"), false);
  assert.ok(data.rows.some(row => row.blockState === "unknown"));
  const calls = f.calls.length; await f.run(); assert.equal(f.calls.length, calls, "readers share a 50-second sample cooldown");
  assert.deepEqual(await readChainMonitor(f.storage), value);
});

test("wallet suspension is independent from blocks; current listing refresh removes BTC-only/delisted entries", async () => {
  const f = fixture(); await f.run(); f.pause(); f.advance(); const value = await f.run();
  assert.equal(publicChainMonitor(value, f.now()).rows.find(row => row.exchange === "upbit" && row.symbol === "TOKEN").wallet, "paused");
  assert.ok(value.events.some(event => event.kind === "wallet" && event.state === "paused"));
  f.remove(); f.advance(5 * 60000); const next = await f.run();
  assert.equal(publicChainMonitor(next, f.now()).rows.some(row => row.symbol === "TOKEN"), false);
});

test("wallet clocks, null heights, invalid identifiers and duplicate identities cannot produce healthy coverage", () => {
  const now = Date.now();
  const row = { currency: "CFX", net_type: "CFX", network_name: "Conflux", wallet_state: "working", block_state: "normal", block_height: null, block_updated_at: new Date(now + 600000).toISOString() };
  assert.deepEqual(normalizeMonitorWallets([row], now)[0].height, null);
  assert.deepEqual(normalizeMonitorWallets([row], now)[0].blockAt, null);
  assert.throws(() => normalizeMonitorWallets([row, row], now), /duplicate/);
  assert.throws(() => normalizeMonitorWallets([{ ...row, net_type: "https://evil" }], now));
});

test("Bithumb network codes match verified Upbit network identifiers, not token tickers", async () => {
  const f = fixture(), value = await f.run();
  value.wallets.push({ symbol: "BTC", net: "BTC", name: "Bitcoin", wallet: "working", blockAt: f.now(), height: 1000, block: "normal" });
  value.chains["upbit:BTC"] = { state: "normal", checkedAt: f.now(), blockAt: f.now(), height: 1000, source: "upbit" };
  value.catalogs.bithumb.rows.push({ symbol: "BTC", name: "Bitcoin" });
  value.networks.BTC = { coinType: "C0100", at: f.now(), networks: [{ key: "N0100", name: "BTC" }] };
  let row = publicChainMonitor(value, f.now()).rows.find(row => row.exchange === "bithumb" && row.symbol === "BTC" && row.scope === "supported");
  assert.equal(row.chain, "upbit:BTC"); assert.equal(row.blockState, "normal");
  value.networks.BTC.networks[0].name = "An unrelated chain";
  row = publicChainMonitor(value, f.now()).rows.find(row => row.exchange === "bithumb" && row.symbol === "BTC" && row.scope === "supported");
  assert.equal(row.blockState, "unknown", "the coin ticker alone is never a chain mapping");
});

test("ten-minute PoW chains do not trigger a five-minute false stall alert", async () => {
  const f = fixture({ slowPoW: true }); await f.run(); f.advance(); const value = await f.run();
  assert.equal(publicChainMonitor(value, f.now()).rows.find(row => row.exchange === "upbit" && row.symbol === "XEC").blockState, "normal");
  assert.equal(value.events.some(event => event.kind === "block" && event.network === "eCash"), false);
});
