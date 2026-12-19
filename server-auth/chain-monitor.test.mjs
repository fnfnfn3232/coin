import assert from "node:assert/strict";
import { test } from "node:test";
import { collectChainMonitor, publicChainMonitor, readChainMonitor, normalizeMonitorWallets, parseMonitorHead, probeChainMonitorBatch, monitorChainRegistry } from "./chain-monitor.js";

test("failed providers cool down independently without counting cached heads as halt confirmation", async () => {
  let now = Date.now(), blocked = true;
  const calls = [];
  const fetcher = async (url, options) => {
    calls.push(url);
    if (url.includes("drpc") && blocked) return new Response("", { status: 429, headers: { "Retry-After": "180" } });
    const method = JSON.parse(options.body).method;
    return Response.json({ result: method === "eth_chainId" ? "0x1"
      : { number: "0x64", timestamp: "0x" + Math.floor(now / 1000).toString(16) } });
  };
  const first = (await probeChainMonitorBatch(["ethereum"], {}, fetcher, now)).ethereum;
  assert.equal(first.samples, 1);
  assert.equal(first.providers[0].nextRetryAt, now + 180000);
  now += 60000;
  const before = calls.length;
  const next = (await probeChainMonitorBatch(["ethereum"], { ethereum: first }, fetcher, now)).ethereum;
  assert.equal(calls.length - before, 1, "the healthy provider is still queried");
  assert.equal(next.samples, 1);
  assert.equal(next.providers[0].checkedAt, first.providers[0].checkedAt);
  assert.equal(next.providers[0].failures, 1);
  assert.equal(next.providers[0].status, "error");
  now += 180000;
  blocked = false;
  const recovered = (await probeChainMonitorBatch(["ethereum"], { ethereum: next }, fetcher, now)).ethereum;
  assert.equal(recovered.samples, 2);
  assert.equal(recovered.providers[0].nextRetryAt, undefined);
  assert.equal(recovered.providers[0].failures, undefined);
});

test("permanently unavailable providers are retried later rather than hammered every minute", async () => {
  const now = Date.now();
  let calls = 0;
  const fetcher = async () => { calls++; return new Response("", { status: 410 }); };
  const first = (await probeChainMonitorBatch(["starknet"], {}, fetcher, now)).starknet;
  assert.equal(first.samples, 0);
  assert.ok(first.providers.every(provider => provider.nextRetryAt === now + 900000));
  const before = calls;
  const second = (await probeChainMonitorBatch(["starknet"], { starknet: first }, fetcher, now + 60000)).starknet;
  assert.equal(calls, before);
  assert.equal(second.samples, 0);
  assert.equal(second.proposed, "source_error");
});

test("a mainnet identity verified before a throttled head read is retained without trusting a stale head", async () => {
  const now = Date.now(), methods = [];
  let block = true;
  const fetcher = async (_url, options) => {
    const method = JSON.parse(options.body).method;
    methods.push(method);
    if (method === "starknet_chainId") return Response.json({ result: "0x534e5f4d41494e" });
    if (block) return new Response("", { status: 429 });
    return Response.json({ result: { block_number: 100, timestamp: Math.floor(now / 1000) } });
  };
  const first = (await probeChainMonitorBatch(["starknet"], {}, fetcher, now)).starknet;
  assert.equal(first.samples, 0);
  assert.ok(first.providers.every(row => row.validatedAt === now));
  methods.length = 0; block = false;
  const second = (await probeChainMonitorBatch(["starknet"], { starknet: first }, fetcher, now + 60000)).starknet;
  assert.equal(second.samples, 2);
  assert.ok(!methods.includes("starknet_chainId"));
  assert.ok(methods.includes("starknet_blockHashAndNumber"));
});

test("failed dispatched batches cannot stay at the back forever and recover on the next cycle", async () => {
  const f = fixture(), attempted = [];
  let failed;
  const dispatch = async (ids, previous, at) => {
    attempted.push(...ids);
    if (!failed) { failed = [...ids]; throw new Error("chain_probe_http_503"); }
    return Object.fromEntries(ids.map(id => [id, { checkedAt: at, proposed: "normal", blockAt: at, height: 100, samples: 2 }]));
  };
  const first = await collectChainMonitor(f.storage, async () => null, async url => Response.json(url.includes("market/all")
    ? monitorChainRegistry().slice(0, 12).map((row, index) => ({ market: `KRW-T${index}`, english_name: row.names[0], korean_name: row.names[0] }))
    : url.includes("network/wallet") ? monitorChainRegistry().slice(0, 12).map((row, index) => ({ currency: `T${index}`, net_type: `N${index}`,
      network_name: row.names[0], wallet_state: "working", block_state: "normal", block_height: 100, block_updated_at: new Date(f.now()).toISOString() }))
    : { status: "0000", data: { T0: { deposit_status: 1, withdrawal_status: 1 } } }), f.now(), dispatch);
  assert.equal(first.cycle.deferred, failed.length);
  assert.ok(first.errors.includes("chain_probe_dispatch"));
  assert.ok(failed.every(id => first.probes[id].batchError === "chain_probe_http_503"));
  attempted.length = 0; f.advance();
  const next = await collectChainMonitor(f.storage, async () => null, async url => Response.json(url.includes("network/wallet")
    ? first.wallets.map(row => ({ currency: row.symbol, net_type: row.net, network_name: row.name, wallet_state: row.wallet,
      block_state: "normal", block_height: 101, block_updated_at: new Date(f.now()).toISOString() }))
    : { status: "0000", data: { T0: { deposit_status: 1, withdrawal_status: 1 } } }), f.now(), dispatch);
  assert.deepEqual(attempted.slice(0, failed.length), failed);
  assert.equal(next.cycle.deferred, 0);
  assert.ok(failed.every(id => next.probes[id].samples === 2));
});

function fixture({ slowPoW = false } = {}) {
  const map = new Map();
  const storage = { get: async key => structuredClone(map.get(key)), put: async (key, value) => {
    assert.ok(Buffer.byteLength(JSON.stringify(value)) < 128 * 1024); map.set(key, structuredClone(value));
  }, delete: async key => map.delete(key), transaction: async callback => callback(storage) };
  let now = Date.now(), stopped = true, failed = false, removed = false, walletPaused = false, rpcFailed = false, nodeDelayed = false;
  const calls = [];
  const listed = [{ market: "KRW-CFX", korean_name: "Conflux", english_name: "Conflux" },
    { market: "KRW-ETH", korean_name: "Ethereum", english_name: "Ethereum" },
    { market: "KRW-TOKEN", korean_name: "Token", english_name: "Token" },
    { market: "BTC-OTHER", korean_name: "Other", english_name: "Other" }];
  listed.push({ ...listed[1] }, { market: "USDT-USDONLY", korean_name: "USDT only", english_name: "USDT only" });
  if (slowPoW) listed.push({ market: "KRW-XEC", korean_name: "eCash", english_name: "eCash" });
  const wallet = (symbol, net, name) => ({ currency: symbol, net_type: net, network_name: name,
    wallet_state: walletPaused && symbol === "TOKEN" ? "paused" : "working", block_state: nodeDelayed ? "delayed" : "normal",
    block_height: 100, block_updated_at: new Date(now - (nodeDelayed ? 600000 : 1000)).toISOString() });
  const fetcher = async (url, options) => {
    calls.push({ url, options });
    if (failed) throw new Error("offline");
    if (url.includes("market/all")) return Response.json(removed ? listed.filter(row => row.market !== "KRW-TOKEN") : listed);
    if (url.includes("status/network/wallet")) return Response.json([wallet("CFX", "CFX", "Conflux eSpace"), wallet("ETH", "ETH", "Ethereum"), wallet("TOKEN", "ETH", "Ethereum"),
      wallet("OTHER", "KAIA", "Kaia"), wallet("USDONLY", "LINEANET", "Linea"),
      ...(slowPoW ? [{ ...wallet("XEC", "XEC", "eCash"), block_updated_at: new Date(now - 20 * 60000).toISOString() }] : [])]);
    if (url.includes("assetsstatus")) return Response.json({ status: "0000", data: { CFX: { deposit_status: 1, withdrawal_status: 1 }, ETH: { deposit_status: 1, withdrawal_status: 1 }, TOKEN: { deposit_status: 0, withdrawal_status: 1 } } });
    if (url.includes("coin-inout")) {
      const symbol = url.endsWith("C0101") ? "CFX" : "ETH";
      return Response.json({ status: 200, data: { coinType: url.split("/").at(-1), coinSymbol: symbol,
        networkInfoList: [{ networkKey: "N0100", networkName: symbol === "CFX" ? "Conflux eSpace" : "Ethereum", isDepositAvailable: true, isWithdrawAvailable: true }] } });
    }
    if (url.includes("blockchair")) return Response.json({ data: { blocks: 1000, best_block_time: new Date(now - 20 * 60000).toISOString() } });
    if (rpcFailed) throw new Error("rpc_rate_limited");
    const rpc = JSON.parse(options.body);
    if (rpc.method === "eth_chainId") return Response.json({ result: "0x1" });
    const stale = stopped && url.includes("evm.conflux");
    return Response.json({ result: { number: "0x64", epochNumber: "0x64",
      timestamp: "0x" + Math.floor((now - (stale ? 19 * 3600000 : 1000)) / 1000).toString(16) } });
  };
  const readMarket = async () => ({ boards: { bithumb: [
    { symbol: "CFX", englishName: "Conflux", coinType: "C0101" }, { symbol: "ETH", englishName: "Ethereum", coinType: "C0102" },
    { symbol: "TOKEN", englishName: "Wrong Project", coinType: "C0103" } ] } });
  return { storage, calls, run: async () => collectChainMonitor(storage, readMarket, fetcher, now),
    advance: (ms = 60000) => { now += ms; }, stop: value => { stopped = value; }, fail: value => { failed = value; },
    remove: () => { removed = true; }, pause: () => { walletPaused = true; }, now: () => now,
    rpcFail: value => { rpcFailed = value; }, nodeDelay: value => { nodeDelayed = value; } };
}

test("monitor compacts legacy chunks atomically and preserves mixed-language snapshots", async () => {
  const f = fixture(), value = await f.run(), key = "chain-monitor-v1";
  value.testText = "x".repeat(160000) + "원화".repeat(50000);
  const legacy = JSON.stringify(value).match(/[\s\S]{1,20000}/g);
  await f.storage.put(key, { parts: legacy.length });
  for (const [i, chunk] of legacy.entries()) await f.storage.put(key + ":" + i, chunk);
  f.advance();
  await f.run();
  const { parts } = await f.storage.get(key);
  assert.ok(parts < legacy.length);
  assert.equal(await f.storage.get(key + ":" + parts), undefined);
  assert.equal((await readChainMonitor(f.storage)).testText, value.testText);
});

test("KRW-only monitoring distinguishes Conflux Core/eSpace, confirms stalls twice and deduplicates shared-chain probes", async () => {
  const f = fixture(); let value = await f.run();
  let data = publicChainMonitor(value, f.now());
  assert.equal(data.rows.some(row => row.symbol === "OTHER"), false);
  assert.equal(data.rows.some(row => row.symbol === "USDONLY"), false);
  assert.equal(value.catalogs.upbit.rows.filter(row => row.symbol === "ETH").length, 1, 'duplicate catalog rows do not become duplicate listed coins');
  assert.equal(f.calls.some(call => call.url.includes("kaia") || call.url.includes("linea")), false, 'BTC/USDT-only coins cannot add their networks to probes');
  assert.equal(data.rows.find(row => row.symbol === "CFX" && row.chain === "conflux-espace").blockState, "checking");
  assert.equal(f.calls.filter(call => call.url === "https://eth.drpc.org" && JSON.parse(call.options.body).method === "eth_getBlockByNumber").length, 1);
  assert.equal(f.calls.some(call => call.url.endsWith("C0103")), false, "same symbol but wrong project cannot supply chain mapping");
  f.advance(); value = await f.run(); data = publicChainMonitor(value, f.now());
  assert.equal(data.rows.find(row => row.symbol === "CFX" && row.chain === "conflux-espace").blockState, "halt_suspected");
  assert.equal(data.rows.some(row => row.chain === "conflux-core"), false, "unsupported reference networks must not be invented");
  assert.equal(f.calls.some(call => call.url.includes("https://main.confluxrpc")), false, "unsupported reference networks must not consume probes");
  assert.equal(data.rows.some(row => row.scope === "related"), false);
  const realNetwork = structuredClone(value);
  realNetwork.wallets.find(row => row.symbol === "CFX").name = "Conflux Core Space";
  assert.equal(publicChainMonitor(realNetwork, f.now()).rows.find(row => row.exchange === "upbit" && row.symbol === "CFX" && row.scope === "supported").chain,
    "conflux-core", 'the explicit support network determines which Conflux space is watched');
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

test("a blocked direct RPC switches to honestly labeled exchange-node monitoring and still detects node stagnation", async () => {
  const f = fixture(); f.rpcFail(true);
  await f.run(); f.advance(); let value = await f.run();
  let row = publicChainMonitor(value, f.now()).rows.find(row => row.chain === "ethereum");
  assert.equal(row.blockState, "backup_monitor"); assert.equal(row.source, "upbit_backup"); assert.equal(row.samples, 0);
  assert.ok(row.blockAt); assert.equal(row.directConfigured, true);
  assert.ok(publicChainMonitor(value, f.now()).coverage.backupMonitoring > 0);
  assert.equal(value.events.some(event => event.kind === "block"), false, "query failure alone must not produce a network-halt alert");
  f.nodeDelay(true); f.advance(); await f.run(); f.advance(); value = await f.run();
  row = publicChainMonitor(value, f.now()).rows.find(row => row.chain === "ethereum");
  assert.equal(row.blockState, "node_delayed");
  assert.ok(value.events.some(event => event.kind === "block" && event.state === "node_delayed"));
  assert.equal(value.events.some(event => event.state === "halt_suspected"), false, "a single exchange node cannot establish a whole-network halt");
  f.rpcFail(false); f.stop(false); f.nodeDelay(false); f.advance(300000); await f.run(); f.advance(); value = await f.run();
  row = publicChainMonitor(value, f.now()).rows.find(row => row.chain === "ethereum");
  assert.equal(row.source, "rpc"); assert.equal(row.blockState, "normal");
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
  value.chains.bitcoin = { state: "normal", checkedAt: f.now(), blockAt: f.now(), height: 1000, source: "rpc" };
  value.catalogs.bithumb.rows.push({ symbol: "BTC", name: "Bitcoin" });
  value.networks.BTC = { coinType: "C0100", at: f.now(), networks: [{ key: "N0100", name: "BTC" }] };
  let row = publicChainMonitor(value, f.now()).rows.find(row => row.exchange === "bithumb" && row.symbol === "BTC" && row.scope === "supported");
  assert.equal(row.chain, "bitcoin"); assert.equal(row.blockState, "normal");
  value.networks.BTC.networks[0].name = "An unrelated chain";
  row = publicChainMonitor(value, f.now()).rows.find(row => row.exchange === "bithumb" && row.symbol === "BTC" && row.scope === "supported");
  assert.equal(row.blockState, "unknown", "the coin ticker alone is never a chain mapping");
});

test("ten-minute PoW chains do not trigger a five-minute false stall alert", async () => {
  const f = fixture({ slowPoW: true }); await f.run(); f.advance(); const value = await f.run();
  assert.equal(publicChainMonitor(value, f.now()).rows.find(row => row.exchange === "upbit" && row.symbol === "XEC").blockState, "normal");
  assert.equal(value.events.some(event => event.kind === "block" && event.network === "eCash"), false);
});

test("native head adapters validate chain-specific shapes, units, mainnet identity and synchronization", () => {
  const at = Date.now(), seconds = Math.floor(at / 1000), iso = new Date(at).toISOString();
  const cases = [
    ["cosmos", { result: { node_info: { network: "cosmoshub-4" }, sync_info: { catching_up: false, latest_block_height: "100", latest_block_time: iso } } }],
    ["sui-graphql", { data: { checkpoint: { sequenceNumber: 100, timestamp: iso } } }],
    ["aptos", { chain_id: 1, block_height: "100", ledger_timestamp: String(at * 1000) }],
    ["hedera", { blocks: [{ number: 100, timestamp: { to: String(at / 1000) } }] }],
    ["ton", { workchain_id: -1, global_id: -239, seqno: 100, gen_utime: seconds }],
    ["tron", { block_header: { raw_data: { number: 100, timestamp: at } } }],
    ["near", { result: { header: { height: 100, timestamp_nanosec: String(at * 1000000) } } }],
    ["eos", { head_block_num: 100, head_block_time: iso.replace('Z', '') }],
    ["graphene", { result: { head_block_number: 100, time: iso.replace('Z', '') } }],
    ["xrp", { result: { validated: true, ledger: { ledger_index: "100", close_time: seconds - 946684800 } } }],
    ["vechain", { number: 100, timestamp: seconds }],
    ["multiversx", [{ shard: 4294967295, nonce: 100, timestamp: seconds }]],
    ["ckb", { result: { number: "0x64", timestamp: "0x" + at.toString(16) } }],
    ["qtum", { height: 100, blockTime: seconds }],
    ["casper", { result: { block_with_signatures: { block: { Version2: { header: { height: 100, timestamp: iso } } } } } }],
    ["ark", { data: { height: 100, timestamp: { unix: seconds } } }],
    ["sia", { index: { height: 100 }, prevTimestamps: [iso] }],
    ["mina", { data: { bestChain: [{ protocolState: { consensusState: { blockHeight: "100" }, blockchainState: { date: String(at) } } }] } }],
    ["starknet", { result: { block_number: 100, timestamp: seconds } }],
    ["stacks", { results: [{ height: 100, block_time: seconds }] }],
    ["luniverse", { result: true, data: { blocks: { items: [{ number: "100", timestamp: seconds }] } } }],
    ["quarkchain-root", { networkId: 1, syncing: false, rootHeight: 100, rootTimestamp: seconds }],
  ];
  for (const [protocol, payload] of cases) {
    const result = parseMonitorHead(protocol, payload);
    assert.equal(result.height, 100, protocol);
    assert.ok(Math.abs(result.at - at) < 1001, `${protocol} timestamp units`);
  }
  assert.throws(() => parseMonitorHead("aptos", { chain_id: 2 }), /wrong/);
  assert.throws(() => parseMonitorHead("cosmos", { result: { sync_info: { catching_up: true } } }), /unsynced/);
  assert.throws(() => parseMonitorHead("bitcoin", { chain: "test", blocks: 100 }), /wrong/);
  assert.throws(() => parseMonitorHead("xrp", { result: { validated: false } }), /unvalidated/);
  assert.equal(parseMonitorHead("blockchair", { data: { blocks: 150, best_block_height: 100, best_block_time: iso } }).height, 100,
    "total block counts can include orphaned blocks and are not the canonical tip height");
  assert.deepEqual(parseMonitorHead("doge-height", { name: "DOGE.main", height: 100 }), { height: 100, at: null });
  assert.throws(() => parseMonitorHead("doge-height", { name: "DOGE.test", height: 100 }), /wrong/);
  assert.throws(() => parseMonitorHead("ton-info", { last: { workchain: 0, seqno: 100 } }), /masterchain/);
});

test("height-only probes observe progression without inventing block times, retain clocks on failure and detect a sustained halt", async () => {
  let now = Date.now(), height = 100, offline = false;
  const fetcher = async () => { if (offline) throw new Error("offline"); return Response.json({ result: { number: "0x" + height.toString(16) } }); };
  let result = await probeChainMonitorBatch(["bittensor"], {}, fetcher, now);
  assert.equal(result.bittensor.proposed, "checking"); assert.equal(result.bittensor.blockAt, null);
  now += 60000; height++;
  result = await probeChainMonitorBatch(["bittensor"], result, fetcher, now);
  assert.equal(result.bittensor.proposed, "normal"); assert.equal(result.bittensor.progressAt, now);
  now += 60000; offline = true;
  result = await probeChainMonitorBatch(["bittensor"], result, fetcher, now);
  assert.equal(result.bittensor.proposed, "source_error");
  now += 6 * 60000; offline = false;
  result = await probeChainMonitorBatch(["bittensor"], result, fetcher, now);
  assert.equal(result.bittensor.proposed, "halt_suspected"); assert.equal(result.bittensor.blockAt, null);
  height--; now += 60000;
  result = await probeChainMonitorBatch(["bittensor"], result, fetcher, now);
  assert.equal(result.bittensor.proposed, "source_error", 'a regressed node cannot establish a halt or recovery');
});

test("probe shards reject user endpoints, wrong EVM networks and oversize batches; every registered protocol is sampled", async () => {
  await assert.rejects(() => probeChainMonitorBatch(["https://127.0.0.1/"]), /invalid/);
  await assert.rejects(() => probeChainMonitorBatch(Array(7).fill("ethereum")), /invalid/);
  const wrong = await probeChainMonitorBatch(["bifrost"], {}, async () => Response.json({ result: "0x1" }));
  assert.equal(wrong.bifrost.samples, 0); assert.equal(wrong.bifrost.proposed, "source_error");
  assert.ok(wrong.bifrost.providers.every(row => row.error === "wrong_evm_chain"));
  const wrongSolana = await probeChainMonitorBatch(["solana"], {}, async () => Response.json({ result: "testnet-genesis" }));
  assert.equal(wrongSolana.solana.samples, 0);
  assert.ok(wrongSolana.solana.providers.every(row => row.error === "wrong_solana_network"));
  const registry = monitorChainRegistry();
  assert.ok(registry.length > 100);
  assert.equal(new Set(registry.map(row => row.id)).size, registry.length);
});

test("single-source stalls stay warnings, MEVerse microseconds are normalized and native requests use correct methods", async () => {
  const now = Date.now(), old = Math.floor((now - 3600000) / 1000);
  const single = await probeChainMonitorBatch(["qtum"], {}, async () => Response.json({ height: 100, blockTime: old }), now);
  assert.equal(single.qtum.proposed, "rpc_delayed");
  const meverse = await probeChainMonitorBatch(["meverse"], {}, async (url, options) => {
    const rpc = JSON.parse(options.body);
    return Response.json({ result: rpc.method === "eth_chainId" ? "0x1d5e" : { number: "0x64", timestamp: "0x" + Math.floor(now * 1000).toString(16) } });
  }, now);
  assert.equal(meverse.meverse.proposed, "normal");
  assert.ok(Math.abs(meverse.meverse.blockAt - now) < 1);
  const casper = await probeChainMonitorBatch(["casper"], {}, async (url, options) => {
    assert.equal(JSON.parse(options.body).method, "chain_get_block");
    return Response.json({ result: { block_with_signatures: { block: { Version2: { header: { height: 100, timestamp: new Date(now).toISOString() } } } } } });
  }, now);
  assert.equal(casper.casper.proposed, "normal");
  let idle = await probeChainMonitorBatch(["paycoin"], {}, async () => Response.json({ block_height: 101 }), now);
  idle = await probeChainMonitorBatch(["paycoin"], idle, async () => Response.json({ block_height: 101 }), now + 3600000);
  assert.equal(idle.paycoin.proposed, "progress_idle", "transaction-driven chains cannot establish a halt from inactivity alone");
  assert.equal(idle.paycoin.blockAt, null);
});

test("every watched registered chain is dispatched each cycle in bounded shards, not a six-chain rotation", async () => {
  const now = Date.now(), f = fixture(), registry = monitorChainRegistry().slice(0, 23), batches = [];
  const markets = registry.map((chain, index) => ({ market: `KRW-TEST${index}`, korean_name: chain.names[0], english_name: chain.names[0] }));
  const fetcher = async url => Response.json(url.includes("market/all") ? markets : url.includes("network/wallet")
    ? registry.map((chain, index) => ({ currency: `TEST${index}`, net_type: `NET${index}`, network_name: chain.names[0], wallet_state: "working",
      block_state: "normal", block_height: 100, block_updated_at: new Date(now).toISOString() }))
    : { status: "0000", data: { TEST0: { deposit_status: 1, withdrawal_status: 1 } } });
  const dispatch = async (ids, previous, at) => {
    assert.ok(ids.length <= 6); assert.equal(at, now); batches.push(ids);
    return Object.fromEntries(ids.map(id => [id, { checkedAt: at, proposed: "normal", blockAt: at, height: 100, samples: 2 }]));
  };
  const result = await collectChainMonitor(f.storage, async () => null, fetcher, now, dispatch);
  assert.equal(new Set(batches.flat()).size, registry.length);
  assert.equal(batches.length, 4);
  const view = publicChainMonitor(result, now);
  assert.equal(view.coverage.configured, registry.length);
  assert.equal(view.coverage.responding, registry.length);
  assert.equal(view.probeVersion, 5, "production readiness must include a completed early-warning-capable probe cycle");
  assert.equal(view.coverage.unidentifiedAssets, registry.length);
  assert.equal(view.coverage.total, registry.length, "unidentified assets must not inflate the unique-chain denominator");
});

test("a cycle deadline aborts slow providers without confirming a halt", async () => {
  let requests = 0, aborted = 0;
  const now = Date.now();
  const result = await probeChainMonitorBatch(["ethereum"], {}, async (_url, { signal }) => {
    requests++;
    return new Promise((resolve, reject) => signal.addEventListener("abort", () => {
      aborted++;
      reject(signal.reason);
    }, { once: true }));
  }, now, now + 80);
  assert.ok(requests > 0);
  assert.equal(aborted, requests);
  assert.equal(result.ethereum.deferredSince, now);
  assert.equal(result.ethereum.proposed, "source_error");
  assert.equal(result.ethereum.samples, 0);
});

test("over-budget batches are reported as unverified, then get first access to the next cycle", async () => {
  const f = fixture(), registry = monitorChainRegistry().slice(0, 35);
  let now = Date.now(), wall = now;
  const markets = registry.map((chain, index) => ({ market: `KRW-TEST${index}`, korean_name: chain.names[0], english_name: chain.names[0] }));
  const fetcher = async url => Response.json(url.includes("market/all") ? markets : url.includes("network/wallet")
    ? registry.map((chain, index) => ({ currency: `TEST${index}`, net_type: `NET${index}`, network_name: chain.names[0],
      wallet_state: "working", block_state: "normal", block_height: 100, block_updated_at: new Date(now).toISOString() }))
    : { status: "0000", data: { TEST0: { deposit_status: 1, withdrawal_status: 1 } } });
  const clock = () => wall;
  const success = (ids, at) => Object.fromEntries(ids.map(id => [id, { checkedAt: at, proposed: "normal", blockAt: at, height: 100, samples: 2 }]));
  const attempts = [];
  const first = await collectChainMonitor(f.storage, async () => null, fetcher, now, async (ids, previous, at, deadlineAt) => {
    attempts.push(...ids);
    await Promise.resolve();
    wall = deadlineAt;
    return success(ids, at);
  }, clock);
  const postponed = Object.keys(first.probes).filter(id => first.probes[id].deferredSince);
  assert.ok(postponed.length > 0);
  assert.equal(first.cycle.deferred, postponed.length);
  assert.equal(new Set([...attempts, ...postponed]).size, registry.length);
  assert.ok(first.errors.includes("chain_probe_cycle_budget"));
  for (const id of postponed) {
    assert.equal(first.probes[id].samples, 0);
    assert.equal(first.probes[id].proposed, "source_error");
    assert.notEqual(first.chains[id].state, "halt_suspected");
  }
  const nextAttempts = [];
  now += 60000;
  wall = Date.now();
  const second = await collectChainMonitor(f.storage, async () => null, fetcher, now, async (ids, previous, at) => {
    nextAttempts.push(...ids);
    return success(ids, at);
  }, clock);
  assert.deepEqual(nextAttempts.slice(0, postponed.length), postponed);
  assert.equal(new Set(nextAttempts).size, registry.length);
  assert.equal(second.cycle.deferred, 0);
  assert.equal(second.cycle.gapMs, 60000);
});

test("unregistered ICP network aliases share coverage without becoming a direct or global-chain health claim", async () => {
  const f = fixture(), value = await f.run(), at = f.now();
  value.catalogs.upbit.rows = [{ symbol: "ICP", name: "Internet Computer" }];
  value.catalogs.bithumb.rows = [{ symbol: "ICP", name: "Internet Computer" }];
  value.wallets = [{ symbol: "ICP", net: "ICP", name: "Internet Computer Protocol", wallet: "working" }];
  value.networks.ICP = { at, networks: [{ name: "Internet Computer", key: "N0100" }] };
  const result = publicChainMonitor(value, at);
  assert.equal(result.coverage.total, 1);
  assert.equal(result.coverage.configured, 0);
  assert.equal(result.coverage.unconnected.length, 1);
  assert.ok(result.rows.filter(row => row.scope === "supported").every(row => !row.directConfigured));
});

test("new Cosmos backups require the exact registered mainnet and never trust an arbitrary non-test network", async () => {
  const now = Date.now(), ids = ["allora", "mantra", "shentu", "terra-classic"];
  const registry = monitorChainRegistry();
  for (const id of ids) assert.equal(registry.find(row => row.id === id).providers, 2);
  const wrong = await probeChainMonitorBatch(ids, {}, async () => Response.json({ result: {
    node_info: { network: "unrelated-mainnet" }, sync_info: { catching_up: false, latest_block_height: "123", latest_block_time: new Date(now).toISOString() }
  } }), now);
  for (const id of ids) { assert.equal(wrong[id].samples, 0); assert.equal(wrong[id].proposed, "source_error"); }
});

test("a fresh validated snapshot repairs missing network metadata for the same coin ID", async () => {
  const f = fixture(); let seed = false;
  const readMarket = async () => ({ boards: { bithumb: [{ symbol: "ME", englishName: "Magic Eden", coinType: "C1004" }] },
    bithumbAudit: { assets: seed ? { ME: { coinType: "C1004", englishName: "Magic Eden", networksCheckedAt: f.now() / 1000,
      networks: [{ key: "N0107", name: "Solana", deposit: true, withdraw: true }] } } : {} } });
  const fetcher = async url => {
    if (url.includes("market/all")) return Response.json([{ market: "KRW-ME", korean_name: "ME", english_name: "Magic Eden" }]);
    if (url.includes("network/wallet")) return Response.json([{ currency: "ME", net_type: "SOL", network_name: "Solana", wallet_state: "working", block_state: "normal", block_height: 123, block_updated_at: new Date(f.now()).toISOString() }]);
    if (url.includes("assetsstatus")) return Response.json({ status: "0000", data: { ME: { deposit_status: 1, withdrawal_status: 1 } } });
    throw new Error("direct_metadata_offline");
  };
  const dispatch = async ids => Object.fromEntries(ids.map(id => [id, { checkedAt: f.now(), samples: 2, proposed: "normal", height: 123, blockAt: f.now() }]));
  let value = await collectChainMonitor(f.storage, readMarket, fetcher, f.now(), dispatch);
  assert.equal(publicChainMonitor(value, f.now()).coverage.unidentifiedAssets, 1);
  seed = true; f.advance(6 * 60000);
  value = await collectChainMonitor(f.storage, readMarket, fetcher, f.now(), dispatch);
  assert.equal(publicChainMonitor(value, f.now()).coverage.unidentifiedAssets, 0);
  assert.equal(value.networks.ME.networks[0].name, "Solana");
});

test("learned fast-chain stagnation alerts before the full halt threshold without labeling slow chains or one lagging source as a whole-chain early warning", async () => {
  let now = Date.now(), height = 100, blockAt = now - 1000, divergent = false;
  const fetcher = async (url, options) => {
    const method = JSON.parse(options.body).method;
    if (method === "eth_chainId") return Response.json({ result: "0x1" });
    const fresh = divergent && url.includes("tenderly");
    return Response.json({ result: { number: `0x${(height + (fresh ? 100 : 0)).toString(16)}`, timestamp: `0x${Math.floor((fresh ? now : blockAt) / 1000).toString(16)}` } });
  };
  let value = await probeChainMonitorBatch(["ethereum"], {}, fetcher, now);
  for (let sample = 0; sample < 3; sample++) {
    now += 60000; height += 5; blockAt = now - 1000;
    value = await probeChainMonitorBatch(["ethereum"], value, fetcher, now);
  }
  now += 60000; value = await probeChainMonitorBatch(["ethereum"], value, fetcher, now);
  assert.equal(value.ethereum.proposed, "normal");
  now += 60000; value = await probeChainMonitorBatch(["ethereum"], value, fetcher, now);
  assert.equal(value.ethereum.proposed, "early_warning");
  assert.ok(now - value.ethereum.blockAt < 300000, "the warning must not wait for the original five-minute threshold");
  const f = fixture();
  const collected = await collectChainMonitor(f.storage, async () => null, async url => Response.json(url.includes("market/all")
    ? [{ market: "KRW-ETH", korean_name: "Ethereum", english_name: "Ethereum" }]
    : url.includes("network/wallet") ? [{ currency: "ETH", net_type: "ETH", network_name: "Ethereum", wallet_state: "working", block_state: "normal", block_height: height, block_updated_at: new Date(now).toISOString() }]
      : { status: "0000", data: { ETH: { deposit_status: 1, withdrawal_status: 1 } } }), now, async () => value);
  assert.equal(publicChainMonitor(collected, now).rows.find(row => row.chain === "ethereum").blockState, "early_warning");
  assert.ok(collected.events.some(event => event.state === "early_warning" && event.height === height));
  divergent = true; now += 60000;
  value = await probeChainMonitorBatch(["ethereum"], value, fetcher, now);
  assert.notEqual(value.ethereum.proposed, "early_warning");
});
