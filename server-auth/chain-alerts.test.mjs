import assert from "node:assert/strict";
import test from "node:test";
import { DatabaseSync } from "node:sqlite";
import { buildChainAlertExposure, formatChainAlertKrw, manageChainAlerts, chainAlertStatus, deliverExchangeAlerts, deliverChainAlerts as deliverAlerts } from "./chain-alerts.js";
import { exchangeNoticeText, collectUpbitPoll } from "./exchange-notices.js";
import { ensureNativeTables, pendingNativeChains } from './native-alerts.js';

// Ordinary delivery fixtures have a verified small valuation; explicit callbacks exercise missing and excluded values.
const fixtureExposure = async targets => Object.fromEntries(targets.map(target => [`${target.exchange}:${target.symbol}`,
  { name: target.name || target.symbol, quantity: "1", valueKrw: 100000000, priceKrw: 100000000, priceAt: Date.now() }]));
const deliverChainAlerts = (storage, env, value, fetcher, now, readExposure = fixtureExposure) => deliverAlerts(storage, env, value, fetcher, now, readExposure);

class Storage {
  constructor(db = new DatabaseSync(":memory:"), data = new Map()) {
    this.db = db; this.data = data; this.pending = Promise.resolve();
    this.sql = { exec: (sql, ...bindings) => {
      const statement = db.prepare(sql), rows = statement.columns().length ? statement.all(...bindings) : (statement.run(...bindings), []);
      return { toArray: () => rows };
    } };
  }
  async get(key) { return structuredClone(this.data.get(key)); }
  async put(key, value) { assert.ok(Buffer.byteLength(JSON.stringify(value)) < 128000); this.data.set(key, structuredClone(value)); }
  async delete(key) { this.data.delete(key); }
  async transaction(callback) {
    const next = this.pending.then(async () => {
      const tx = new Storage(this.db, structuredClone(this.data));
      this.db.exec("SAVEPOINT alerts");
      try {
        const value = await callback({ get: tx.get.bind(tx), put: tx.put.bind(tx), delete: tx.delete.bind(tx) });
        this.db.exec("RELEASE alerts"); this.data = tx.data; return value;
      }
      catch (error) { this.db.exec("ROLLBACK TO alerts; RELEASE alerts"); throw error; }
    });
    this.pending = next.catch(() => {}); return next;
  }
}

function fixture() {
  const storage = new Storage(), env = { SESSION_SECRET: "synthetic-notification-secret" }, token = "12345678:" + "x".repeat(35), calls = [];
  let now = Date.now(), webhook = "", updates = [], fail = 0;
  const fetcher = async (url, options) => {
    assert.ok(url.startsWith(`https://api.telegram.org/bot${token}/`));
    const method = url.split("/").at(-1), body = JSON.parse(options.body);
    assert.equal(options.redirect, "manual"); calls.push({ method, body });
    if (method === "sendMessage" && fail) return Response.json({ ok: false, error_code: fail, parameters: { retry_after: 90 } }, { status: fail });
    const result = method === "getMe" ? { is_bot: true, username: "BlockWatchBot" } : method === "getWebhookInfo" ? { url: webhook }
      : method === "getUpdates" ? updates : { message_id: calls.length, chat: { id: Number(body.chat_id) } };
    return Response.json({ ok: true, result });
  };
  const run = (action, body = {}, options = {}) => manageChainAlerts(storage, env, action, body, fetcher, now, options);
  const connect = async () => {
    await run("setup", { botToken: token });
    const config = await storage.get("chain-alert-config-v1");
    updates = [{ message: { date: Math.floor(now / 1000), text: `/start chain_${config.pairNonce}`, chat: { type: "private", id: 12345 }, from: { id: 12345 } } }];
    await run("connect"); calls.length = 0;
    await deliverAlerts(storage, env, monitor(now), fetcher, now, fixtureExposure);
    now += 60000;
  };
  return { storage, env, token, calls, fetcher, run, connect, now: () => now, advance: ms => { now += ms; }, webhook: value => { webhook = value; },
    updates: value => { updates = value; }, fail: value => { fail = value; } };
}

function monitor(at, state = "halt_suspected") {
  return { checkedAt: at, errors: [], wallets: [{ symbol: "AAA", net: "ETH", name: "Ethereum", wallet: "working" }, { symbol: "BBB", net: "ETH", name: "Ethereum", wallet: "working" }],
    walletAt: at, bithumbAt: at, bithumb: {}, networks: {}, catalogs: { upbit: { rows: [{ symbol: "AAA", name: "AAA" }, { symbol: "BBB", name: "BBB" }] } },
    chains: { ethereum: { state, since: at, checkedAt: at, source: "rpc", samples: 2, height: 100, blockAt: at - 21 * 60000 } },
    probes: { ethereum: { proposed: state, checkedAt: at, providers: ["https://eth.drpc.org", "https://mainnet.gateway.tenderly.co"].map(url =>
      ({ url, height: 100, status: state === "halt_suspected" ? "stale" : "fresh", observedSince: at - 21 * 60000, checkedAt: at })) } },
    events: [{ id: `${at}:block:ethereum`, kind: "block", state, at, network: "Ethereum", recovered: state === "normal", targets: [{ exchange: "upbit", symbol: "AAA" }, { exchange: "upbit", symbol: "BBB" }] }] };
}

test("bot credentials stay encrypted and private; private one-time start payload proves the recipient", async () => {
  const f = fixture();
  await assert.rejects(() => f.run("setup", { botToken: "https://evil/token" }), /invalid_token/);
  assert.equal(f.calls.length, 0);
  const pending = await f.run("setup", { botToken: f.token });
  assert.equal(pending.connected, false); assert.equal(pending.enabled, false);
  assert.match(pending.pairUrl, /^https:\/\/t\.me\/BlockWatchBot\?start=chain_[a-f0-9]{32}$/);
  assert.equal(JSON.stringify([...f.storage.data.values()]).includes(f.token), false);
  assert.equal(JSON.stringify(pending).includes(f.token), false);
  await assert.rejects(() => f.run("connect"), /start_required/);
  const config = await f.storage.get("chain-alert-config-v1");
  f.updates([{ message: { date: Math.floor(f.now() / 1000), text: `/start chain_${config.pairNonce}`, chat: { type: "group", id: 12345 }, from: { id: 12345 } } }]);
  await assert.rejects(() => f.run("connect"), /start_required/);
  f.advance(11 * 60000); await assert.rejects(() => f.run("connect"), /pair_expired/);
  await f.connect();
  const ready = await chainAlertStatus(f.storage, f.now());
  assert.equal(ready.connected, true); assert.equal(ready.enabled, true); assert.equal(ready.pairUrl, "");
  assert.deepEqual(ready.blockAlertExchanges, ["upbit", "bithumb"]);
  assert.equal(JSON.stringify(ready).includes("12345"), false);
  await assert.rejects(() => f.run("connect"), /pair_expired/);
});

test("an existing webhook is never removed or hijacked", async () => {
  const f = fixture(); f.webhook("https://existing.example/bot");
  await assert.rejects(() => f.run("setup", { botToken: f.token }), /bot_in_use/);
  assert.equal((await chainAlertStatus(f.storage)).configured, false);
  assert.equal(f.calls.some(call => /deleteWebhook|setWebhook/.test(call.method)), false);
});

test("notification diagnostics verify the bot without exposing secrets and explicit test sends are rate-limited", async () => {
  const f = fixture(); await f.connect(); f.calls.length = 0;
  const health = await f.run("health");
  assert.equal(health.ok, true); assert.equal(health.testSent, false);
  assert.deepEqual(f.calls.map(c => c.method), ["getMe"]);
  assert.equal(JSON.stringify(health).includes(f.token), false);
  assert.equal(JSON.stringify(health).includes("12345"), false);
  assert.equal((await f.run("diagnostic-test")).testSent, true);
  assert.equal((await f.run("diagnostic-test")).testSent, false);
  assert.equal(f.calls.filter(c => c.method === "sendMessage").length, 1);
  await f.run("enabled", { enabled: false });
  await assert.rejects(() => f.run("diagnostic-test"), /telegram_start_required/);
});

test("listing diagnostics keep the existing recipient and cooldown while ordinary test requests cannot supply message text", async () => {
  const f = fixture(); await f.connect(); f.calls.length = 0;
  const diagnosticText = "[테스트 · 실제 상장 공지 아님]\nGUN/KRW | 바이낸스(USDT) | 시총 약 100억원";
  await assert.rejects(() => f.run("diagnostic-test", {}, { diagnosticText: "unmarked" }), /telegram_invalid_request/);
  assert.equal(f.calls.length, 0);
  const before = await f.storage.get("chain-alert-exchange-state-v1");
  assert.equal((await f.run("diagnostic-test", {}, { diagnosticText })).testSent, true);
  assert.equal((await f.run("diagnostic-test", {}, { diagnosticText })).testSent, false);
  const sent = f.calls.filter(call => call.method === "sendMessage");
  assert.equal(sent.length, 1); assert.equal(sent[0].body.text, diagnosticText); assert.equal(sent[0].body.chat_id, "12345");
  assert.deepEqual(await f.storage.get("chain-alert-exchange-state-v1"), before);
  await f.run("test", { diagnosticText, chatId: "another-recipient" });
  const ordinary = f.calls.filter(call => call.method === "sendMessage").at(-1);
  assert.equal(ordinary.body.text, "블록 감시·거래소 공지 테스트 알림입니다."); assert.equal(ordinary.body.chat_id, "12345");
});

test("one chain alert covers all current KRW coins; seed, repeated samples and restarts cannot duplicate a delivery", async () => {
  const f = fixture(); await f.connect(); const value = monitor(f.now());
  await deliverChainAlerts(f.storage, f.env, value, f.fetcher, f.now());
  await deliverChainAlerts(f.storage, f.env, value, f.fetcher, f.now());
  assert.equal(f.calls.filter(call => call.method === "sendMessage").length, 1);
  const text = f.calls[0].body.text;
  assert.match(text, /블록 진행 중단 의심/); assert.match(text, /AAA, BBB/); assert.match(text, /확정은 아닙니다/);
  assert.equal(f.calls[0].body.parse_mode, undefined, "source text must never become Telegram markup");
  f.advance(60000);
  const healthy = monitor(f.now(), "normal");
  await deliverChainAlerts(f.storage, f.env, healthy, f.fetcher, f.now());
  await deliverChainAlerts(f.storage, f.env, healthy, f.fetcher, f.now());
  assert.equal(f.calls.filter(call => call.method === "sendMessage").length, 1, "recovery is history-only, never a Telegram notification");
  assert.equal((await chainAlertStatus(f.storage, f.now())).pending, 0);
});

test('native pending chain messages are canceled on recovery even after Telegram already sent its copy', async () => {
  const f = fixture(); await f.connect(); ensureNativeTables(f.storage);
  f.storage.sql.exec('INSERT INTO native_devices_v1(id, secret_hash, name, fcm_json, created_at, last_seen) VALUES (?, ?, ?, ?, ?, ?)', 'a'.repeat(32), 'synthetic', 'S23', 'synthetic-encrypted-token-not-read', f.now(), f.now());
  const config = await f.storage.get('chain-alert-config-v1');
  await deliverChainAlerts(f.storage, f.env, monitor(f.now()), f.fetcher, f.now());
  assert.deepEqual(pendingNativeChains(f.storage, config.id), ['ethereum']);
  assert.equal(f.storage.sql.exec('SELECT COUNT(*) AS count FROM chain_alert_outbox_v1 WHERE sent_at = 0').toArray()[0].count, 0);
  f.advance(60000); const recovered = monitor(f.now(), 'normal');
  for (const provider of recovered.probes.ethereum.providers) provider.progressAt = f.now();
  await deliverChainAlerts(f.storage, f.env, recovered, f.fetcher, f.now());
  assert.deepEqual(pendingNativeChains(f.storage, config.id), []);
});

test("normal, stale, wallet-only and failed-query states do not create chain halt notifications", async () => {
  for (const state of ["normal", "source_error", "backup_monitor", "unknown"]) {
    const f = fixture(); await f.connect(); const value = monitor(f.now(), state);
    value.events = [{ ...value.events[0], kind: "wallet", state: "paused", recovered: false }];
    await deliverChainAlerts(f.storage, f.env, value, f.fetcher, f.now());
    assert.equal(f.calls.length, 0, state);
  }
  const f = fixture(); await f.connect();
  const old = monitor(f.now()); f.advance(4 * 60000);
  await deliverChainAlerts(f.storage, f.env, old, f.fetcher, f.now());
  assert.equal(f.calls.length, 0);
});

test("failed sends remain queued with rate-limit backoff, and concurrent flushes claim only one message", async () => {
  const f = fixture(); await f.connect(); f.fail(429); const value = monitor(f.now());
  await deliverChainAlerts(f.storage, f.env, value, f.fetcher, f.now());
  assert.equal((await chainAlertStatus(f.storage, f.now())).pending, 1);
  assert.equal((await chainAlertStatus(f.storage, f.now())).lastError, "telegram_rate_limited");
  f.fail(0); f.advance(60000);
  await deliverChainAlerts(f.storage, f.env, value, f.fetcher, f.now());
  assert.equal(f.calls.filter(call => call.method === "sendMessage").length, 1);
  f.advance(30000);
  await Promise.all([deliverChainAlerts(f.storage, f.env, value, f.fetcher, f.now()), deliverChainAlerts(f.storage, f.env, value, f.fetcher, f.now())]);
  assert.equal(f.calls.filter(call => call.method === "sendMessage").length, 2);
  assert.equal((await chainAlertStatus(f.storage, f.now())).pending, 0);
});

test("disabled, cleared and retired settings cannot receive new alerts; invalid encryption never leaks credentials", async () => {
  const f = fixture(); await f.connect();
  await f.run("enabled", { enabled: false });
  await deliverChainAlerts(f.storage, f.env, monitor(f.now()), f.fetcher, f.now()); assert.equal(f.calls.length, 0);
  await f.run("enabled", { enabled: true });
  await deliverChainAlerts(f.storage, { SESSION_SECRET: "changed" }, monitor(f.now()), f.fetcher, f.now());
  assert.equal((await chainAlertStatus(f.storage, f.now())).enabled, false);
  assert.equal((await chainAlertStatus(f.storage, f.now())).lastError, "alert_secret_unavailable");
  await f.run("clear"); assert.equal((await chainAlertStatus(f.storage)).configured, false);
  assert.equal(f.calls.length, 0);
});

test("holdings use the latest actual audit, validated Bithumb identity and fresh exchange KRW quotes without inventing missing balances", () => {
  const now = Date.now(), at = new Date(now - 86400000).toISOString();
  const market = { generatedAt: (now - 1200000) / 1000, boards: {
    upbit: [{ symbol: "AAA", name: "알파", pair: "AAA/KRW", priceKrw: 99 }, { symbol: "ZERO", pair: "ZERO/KRW", priceKrw: 5 }],
    bithumb: [{ symbol: "AAA", name: "알파", englishName: "Alpha", coinType: "C0100", pair: "AAA/KRW", priceKrw: 9 }],
  }, upbitAudit: { referenceAt: new Date(now - 2 * 86400000).toISOString(), rows: [[1, "AAA", "1", "2"]] },
  upbitAuditReports: [{ referenceAt: at, rows: [[1, "AAA", "9", "1,250"], [2, "ZERO", "0", "0"]] }],
  bithumbAudit: { source: "bithumb_internal_supply", assets: { AAA: { coinType: "C0100", englishName: "Alpha", quantity: "10.5", sourceAt: (now - 1000) / 1000 } } } };
  const targets = [{ exchange: "upbit", symbol: "AAA" }, { exchange: "upbit", symbol: "ZERO" }, { exchange: "upbit", symbol: "NEW" }, { exchange: "bithumb", symbol: "AAA" }];
  const quotes = { upbit: { observedAt: now, prices: { AAA: 2.5 } }, bithumb: { observedAt: now, prices: { AAA: 3 } } };
  let result = buildChainAlertExposure(market, quotes, targets, now);
  assert.equal(result["upbit:AAA"].quantity, "1250"); assert.equal(result["upbit:AAA"].valueKrw, 3125);
  assert.equal(result["upbit:AAA"].quantityAt, Date.parse(at)); assert.equal(result["upbit:AAA"].reportBased, true);
  assert.equal(result["bithumb:AAA"].valueKrw, 31.5); assert.equal(result["bithumb:AAA"].reportBased, false);
  assert.equal(result["upbit:ZERO"].quantity, "0"); assert.equal(result["upbit:ZERO"].valueKrw, 0);
  assert.equal(result["upbit:NEW"].quantity, null); assert.equal(result["upbit:NEW"].valueKrw, null);
  result = buildChainAlertExposure(market, {}, targets, now, { AAA: { coinType: "C0100", englishName: "Wrong Project", quantity: "9999", sourceAt: now / 1000 } });
  assert.equal(result["bithumb:AAA"].quantity, "10.5", "an identically named ticker is not sufficient to replace a verified balance");
  assert.equal(result["bithumb:AAA"].priceStale, true);
  market.bithumbAudit.assets.AAA.englishName = "Wrong Project";
  assert.equal(buildChainAlertExposure(market, quotes, targets, now)["bithumb:AAA"].quantity, null);
  market.upbitAuditReports[0].rows.push([3, "AAA", "2", "2"]);
  assert.equal(buildChainAlertExposure(market, quotes, targets, now)["upbit:AAA"].quantity, null, "duplicate report identities cannot silently choose one balance");
});

test("long halt messages include chain evidence, per-exchange holdings, valuation and source times; unavailable valuations cannot bypass the notification cap", async () => {
  const f = fixture(); await f.connect(); const value = monitor(f.now());
  value.events[0].blockAt = f.now() - 120000; value.events[0].height = 100;
  let reads = 0;
  const exposure = async () => { reads++; return { "upbit:AAA": { name: "알파", quantity: "9007199254740993.001", quantityAt: f.now() - 86400000,
    valueKrw: 123000, priceKrw: 10, priceAt: f.now() } }; };
  await deliverChainAlerts(f.storage, f.env, value, f.fetcher, f.now(), exposure);
  await deliverChainAlerts(f.storage, f.env, value, f.fetcher, f.now(), exposure);
  assert.equal(reads, 1); assert.equal(f.calls.length, 1);
  const text = f.calls[0].body.text;
  assert.match(text, /장기 블록 진행 중단 의심/); assert.match(text, /마지막 블록:.*#100/);
  assert.match(text, /알파 \(AAA\)/); assert.match(text, /9,007,199,254,740,993\.001개/);
  assert.match(text, /내부시총\(보유평가액\): 약 12.3만원/); assert.match(text, /실시간 아님/);
  assert.match(text, /체인별 수량이 아닙니다/); assert.doesNotMatch(text, /BBB/);
  f.advance(60000); const next = monitor(f.now());
  await deliverChainAlerts(f.storage, f.env, next, f.fetcher, f.now(), async () => { throw new Error("unavailable"); });
  assert.equal(f.calls.length, 1, "an unreadable valuation must not become an unfiltered alert");
});

test("compact Korean values retain notification thresholds without rounding them up", () => {
  assert.equal(formatChainAlertKrw(570000000), "5.7억원");
  assert.equal(formatChainAlertKrw(575330337), "5.7억원");
  assert.equal(formatChainAlertKrw(2999999999), "29.9억원");
  assert.equal(formatChainAlertKrw(3000000000), "30억원");
  assert.equal(formatChainAlertKrw(2499999999), "24.9억원");
  assert.equal(formatChainAlertKrw(1499999999), "14.9억원");
  assert.equal(formatChainAlertKrw(57000000), "5,700만원");
  assert.equal(formatChainAlertKrw(0), "0원");
  assert.equal(formatChainAlertKrw(null), "미확인");
});

test("only the current report's valid manual B changes alert quantities and clearly labels their source", () => {
  const now = Date.now(), market = { generatedAt: now / 1000, boards: { upbit: [{ symbol: 'AAA', pair: 'AAA/KRW', priceKrw: 100000000 }] },
    upbitAuditReports: [{ reportId: 'upbit_asset_report_202610', referenceAt: new Date(now - 86400000).toISOString(), rows: [[1, 'AAA', '100', '100']] }] };
  const target = [{ exchange: 'upbit', symbol: 'AAA' }];
  const corrections = { reportId: 'upbit_asset_report_202610', assets: { AAA: { ledgerQuantity: '5', blockchainQuantity: '5.7', updatedAt: now - 1000 } } };
  const value = buildChainAlertExposure(market, {}, target, now, {}, corrections)['upbit:AAA'];
  assert.equal(value.quantity, '5.7'); assert.equal(value.valueKrw, 570000000); assert.equal(value.quantityModified, true); assert.equal(value.quantityAt, now - 1000);
  const aOnly = buildChainAlertExposure(market, {}, target, now, {}, { ...corrections, assets: { AAA: { ledgerQuantity: '5', blockchainQuantity: null } } })['upbit:AAA'];
  assert.equal(aOnly.quantity, '100'); assert.equal(aOnly.quantityModified, false);
  assert.equal(buildChainAlertExposure(market, {}, target, now, {}, { ...corrections, reportId: 'upbit_asset_report_202607' })['upbit:AAA'].quantity, '100');
  for (const invalid of [{ blockchainQuantity: '-1', updatedAt: now }, { blockchainQuantity: '5', updatedAt: now + 120000 }])
    assert.equal(buildChainAlertExposure(market, {}, target, now, {}, { ...corrections, assets: { AAA: invalid } })['upbit:AAA'].valueKrw, null);
  assert.equal(market.upbitAuditReports[0].rows[0][3], '100');
});

test("manual quantities feed the common Telegram/native text and exclusion skips are rechecked without replaying delivered incidents", async () => {
  const f = fixture(); await f.connect();
  ensureNativeTables(f.storage);
  f.storage.sql.exec('INSERT INTO native_devices_v1(id, secret_hash, name, fcm_json, created_at, last_seen) VALUES (?, ?, ?, ?, ?, ?)', 'a'.repeat(32), 'synthetic', 'S23', 'synthetic-encrypted-token-not-read', f.now(), f.now());
  const key = 'chain-alert-config-v1';
  const exposure = async () => ({ 'upbit:AAA': { quantity: '5.7', quantityAt: f.now(), quantityModified: true, valueKrw: 570000000, priceKrw: 100000000 } });
  await deliverChainAlerts(f.storage, f.env, monitor(f.now()), f.fetcher, f.now(), async () => ({ 'upbit:AAA': { valueKrw: 2300000000 } }));
  assert.equal(f.calls.length, 0);
  let config = await f.storage.get(key);
  await f.storage.put(key, { ...config, exposureRevision: 'manual-change-1' });
  f.advance(60000); await deliverChainAlerts(f.storage, f.env, monitor(f.now()), f.fetcher, f.now(), exposure);
  assert.equal(f.calls.length, 1); assert.match(f.calls[0].body.text, /보유수량\(수정됨\): 5\.7개/); assert.match(f.calls[0].body.text, /약 5\.7억원/);
  assert.equal(f.storage.sql.exec("SELECT text FROM native_alerts_v1 WHERE kind = 'chain'").toArray()[0].text, f.calls[0].body.text);
  config = await f.storage.get(key); assert.equal(config.appliedExposureRevision, 'manual-change-1');
  await f.storage.put(key, { ...config, exposureRevision: 'manual-change-2' });
  f.advance(60000); await deliverChainAlerts(f.storage, f.env, monitor(f.now()), f.fetcher, f.now(), exposure);
  assert.equal(f.calls.length, 1, 'a quantity edit cannot replay an already delivered incident');
});

test("old pending block pages are retired after a quantity edit while Upbit listing notices and credentials survive", async () => {
  const f = fixture(); await f.connect(); f.fail(429);
  ensureNativeTables(f.storage);
  f.storage.sql.exec('INSERT INTO native_devices_v1(id, secret_hash, name, fcm_json, created_at, last_seen) VALUES (?, ?, ?, ?, ?, ?)', 'a'.repeat(32), 'synthetic', 'S23', 'synthetic-encrypted-token-not-read', f.now(), f.now());
  await deliverChainAlerts(f.storage, f.env, monitor(f.now()), f.fetcher, f.now());
  const config = await f.storage.get('chain-alert-config-v1'), before = f.calls.length;
  assert.ok((await chainAlertStatus(f.storage, f.now())).pending > 0);
  const notice = config.id + ':exchange:upbit:pending';
  f.storage.sql.exec("INSERT INTO chain_alert_outbox_v1(id, config_id, text, at, next_at, chain_id) VALUES (?, ?, ?, ?, ?, ?)", notice, config.id, 'prepared listing', f.now(), f.now() + 600000, 'exchange-notices');
  await f.storage.put('chain-alert-config-v1', { ...config, alertFormatVersion: 7, exposureRevision: 'changed' });
  f.fail(0); f.advance(120000);
  await deliverChainAlerts(f.storage, f.env, monitor(f.now()), f.fetcher, f.now(), async () => ({ 'upbit:AAA': { valueKrw: 2300000000 } }));
  f.advance(60000); await deliverChainAlerts(f.storage, f.env, monitor(f.now()), f.fetcher, f.now(), async () => ({ 'upbit:AAA': { valueKrw: 2300000000 } }));
  assert.equal(f.calls.length, before); assert.equal((await chainAlertStatus(f.storage, f.now())).pending, 1);
  assert.equal(f.storage.sql.exec("SELECT id FROM chain_alert_outbox_v1 WHERE id = ?", notice).toArray().length, 1);
  assert.deepEqual(pendingNativeChains(f.storage, config.id, f.now()), []);
  assert.equal((await chainAlertStatus(f.storage, f.now())).blockAlertValueLimitsKrw.upbit, 2200000000);
  assert.deepEqual((await f.storage.get('chain-alert-config-v1')).secret, config.secret);
});

test("a transient exposure failure retries the still-confirmed incident after recovery without sending unfiltered content", async () => {
  const f = fixture(); await f.connect();
  await deliverChainAlerts(f.storage, f.env, monitor(f.now()), f.fetcher, f.now(), async () => { throw Error('synthetic storage outage'); });
  assert.equal(f.calls.length, 0);
  f.advance(60000); await deliverChainAlerts(f.storage, f.env, monitor(f.now()), f.fetcher, f.now());
  assert.equal(f.calls.length, 1);
});

test("Upbit and Bithumb block alerts apply their own 22 and 15 eok limits to summaries and details", async () => {
  const f = fixture(); await f.connect(); const value = monitor(f.now());
  value.catalogs.upbit.rows = ["BELOW", "EQUAL", "ABOVE", "UNKNOWN", "ZERO"].map(symbol => ({ symbol, name: symbol }));
  value.wallets = value.catalogs.upbit.rows.map(row => ({ symbol: row.symbol, net: "ETH", name: "Ethereum", wallet: "working" }));
  value.catalogs.bithumb = { rows: ["EQUAL", "BLOW", "BEXACT", "BABOVE", "BUNKNOWN"].map(symbol => ({ symbol, name: symbol })) };
  for (const row of value.catalogs.bithumb.rows) value.networks[row.symbol] = { at: f.now(), networks: [{ name: "Ethereum", key: "N0100" }] };
  const exposure = async targets => {
    assert.deepEqual([...new Set(targets.map(target => target.exchange))].sort(), ["bithumb", "upbit"]);
    return { "upbit:BELOW": { valueKrw: 2199999999 }, "upbit:EQUAL": { valueKrw: 2200000000 },
    "upbit:ABOVE": { valueKrw: 2200000001 }, "upbit:UNKNOWN": { valueKrw: null }, "upbit:ZERO": { valueKrw: 0 },
    "bithumb:EQUAL": { valueKrw: 570000000 }, "bithumb:BLOW": { valueKrw: 1499999999 }, "bithumb:BEXACT": { valueKrw: 1500000000 },
    "bithumb:BABOVE": { valueKrw: 1500000001 }, "bithumb:BUNKNOWN": { valueKrw: null } };
  };
  await deliverChainAlerts(f.storage, f.env, value, f.fetcher, f.now(), exposure);
  const text = f.calls.map(call => call.body.text).join("\n");
  assert.match(text, /업비트 원화: BELOW, ZERO/); assert.doesNotMatch(text, /ABOVE|UNKNOWN|BEXACT|업비트 · EQUAL/);
  assert.match(text, /빗썸 원화: EQUAL, BLOW/); assert.match(text, /빗썸 · EQUAL/);
  assert.match(text, /약 21.9억원/); assert.match(text, /약 14.9억원/);
  f.advance(60000); value.checkedAt = f.now(); value.chains.ethereum.checkedAt = f.now(); value.chains.ethereum.state = "normal";
  value.events.unshift({ id: `${f.now()}:block:ethereum`, kind: "block", state: "normal", recovered: true, at: f.now(), network: "Ethereum" });
  const before = f.calls.length;
  await deliverChainAlerts(f.storage, f.env, value, f.fetcher, f.now(), async () => Object.fromEntries(value.catalogs.upbit.rows.map(row => [`upbit:${row.symbol}`, { valueKrw: 2200000000 }])));
  assert.equal(f.calls.length, before, "a recovery with no eligible coin must not leak excluded names");
  const g = fixture(); await g.connect();
  await deliverAlerts(g.storage, g.env, monitor(g.now()), g.fetcher, g.now());
  assert.equal(g.calls.length, 0, "missing enrichment is excluded by default");
});

function addBithumbCoin(value) {
  value.catalogs.bithumb = { rows: [{ symbol: "BONLY", name: "BONLY" }] };
  value.networks.BONLY = { at: value.checkedAt, networks: [{ name: "Ethereum", key: "N0100" }] };
  return value;
}

test("a Bithumb-only coin sends a confirmed chain halt but no Bithumb listing notice", async () => {
  const f = fixture(); await f.connect();
  await deliverChainAlerts(f.storage, f.env, monitor(f.now(), "normal"), f.fetcher, f.now());
  f.advance(60000);
  for (let i = 0; i < 2; i++) {
    const value = addBithumbCoin(monitor(f.now()));
    delete value.catalogs.upbit;
    value.wallets = [];
    await deliverChainAlerts(f.storage, f.env, value, f.fetcher, f.now());
    assert.equal(f.calls.length, i);
    f.advance(60000);
  }
  assert.match(f.calls[0].body.text, /빗썸 원화: BONLY/);
  assert.doesNotMatch(f.calls[0].body.text, /업비트 원화:/);
  const at = f.now();
  await deliverExchangeAlerts(f.storage, f.env, async () => ({ sources: { bithumb: { checkedAt: at } },
    events: [{ ...exchangeEvent(at), source: "bithumb", id: "bithumb:3:bithumb_krw_listing", kind: "bithumb_krw_listing" }] }),
  exchangeNoticeText, f.fetcher, at);
  assert.equal(f.calls.length, 1);
});

test("restoring Bithumb halts preserves Upbit dedup and rechecks an incident previously skipped for lack of eligible coins", async () => {
  for (const sent of [false, true]) {
    const f = fixture(); await f.connect();
    const key = "chain-alert-config-v1";
    await deliverChainAlerts(f.storage, f.env, monitor(f.now()), f.fetcher, f.now(), sent ? fixtureExposure : async () => ({}));
    assert.equal(f.calls.length, sent ? 1 : 0);
    const config = await f.storage.get(key);
    await f.storage.put(key, { ...config, alertFormatVersion: 6 });
    f.advance(60000);
    await deliverChainAlerts(f.storage, f.env, addBithumbCoin(monitor(f.now())), f.fetcher, f.now(),
      async targets => fixtureExposure(targets.filter(target => target.exchange === "bithumb")));
    assert.equal(f.calls.length, 1);
    assert.match(f.calls[0].body.text, sent ? /업비트 원화:/ : /빗썸 원화: BONLY/);
    const current = await f.storage.get(key);
    assert.equal(current.alertFormatVersion, 8);
    assert.equal(current.chatId, config.chatId);
    assert.equal(current.since, config.since);
  }
});

test("upgrading the alert policy retires old unfiltered pending pages and re-evaluates current incidents without changing bot credentials", async () => {
  const f = fixture(); await f.connect(); const key = "chain-alert-config-v1", config = await f.storage.get(key);
  config.alertFormatVersion = 3; await f.storage.put(key, config);
  await f.storage.put("chain-alert-cursor-v1", { ethereum: { at: f.now(), id: "old", incident: true } });
  f.storage.sql.exec("INSERT INTO chain_alert_outbox_v1(id, config_id, text, at, next_at) VALUES (?, ?, ?, ?, ?)", "old-page", config.id, "old unfiltered excluded coin", f.now(), f.now());
  await deliverChainAlerts(f.storage, f.env, monitor(f.now()), f.fetcher, f.now());
  assert.equal(f.calls.length, 0, "the upgraded policy requires two fresh confirmations, not an old short-delay event");
  f.advance(60000); await deliverChainAlerts(f.storage, f.env, monitor(f.now()), f.fetcher, f.now());
  assert.equal(f.calls.length, 1); assert.doesNotMatch(f.calls[0].body.text, /old unfiltered/);
  const current = await f.storage.get(key);
  assert.deepEqual(current.secret, config.secret); assert.equal(current.chatId, config.chatId); assert.equal(current.alertFormatVersion, 8);
  assert.equal(f.storage.sql.exec("SELECT COUNT(*) AS count FROM chain_alert_outbox_v1 WHERE id = ?", "old-page").toArray()[0].count, 0);
});

test("large incidents retain every affected coin in bounded durable pages and new incidents take precedence over continuation pages", async () => {
  const f = fixture(); await f.connect(); const value = monitor(f.now());
  value.catalogs.upbit.rows = Array.from({ length: 200 }, (_, index) => ({ symbol: `ASSET${index}`, name: `Asset ${index}` }));
  value.wallets = value.catalogs.upbit.rows.map(row => ({ symbol: row.symbol, net: "ETH", name: "Ethereum", wallet: "working" }));
  await deliverChainAlerts(f.storage, f.env, value, f.fetcher, f.now());
  assert.ok((await chainAlertStatus(f.storage, f.now())).pending > 0);
  f.advance(60000);
  value.checkedAt = f.now(); value.chains.ethereum.checkedAt = f.now();
  value.probes.ethereum.checkedAt = f.now(); value.probes.ethereum.providers.forEach(row => { row.checkedAt = f.now(); });
  value.catalogs.upbit.rows.push({ symbol: "CFX", name: "Conflux" });
  value.wallets.push({ symbol: "CFX", net: "CFXEVM", name: "Conflux eSpace", wallet: "working" });
  value.chains["conflux-espace"] = { state: "halt_suspected", since: f.now(), checkedAt: f.now(), source: "rpc", samples: 2 };
  value.probes["conflux-espace"] = structuredClone(monitor(f.now()).probes.ethereum);
  value.events.unshift({ id: `${f.now()}:block:conflux-espace`, kind: "block", state: "halt_suspected", at: f.now(), network: "Conflux eSpace" });
  await deliverChainAlerts(f.storage, f.env, value, f.fetcher, f.now());
  f.advance(60000); value.checkedAt = f.now();
  for (const [chain, probe] of Object.entries(value.probes)) {
    value.chains[chain].checkedAt = f.now(); probe.checkedAt = f.now(); probe.providers.forEach(row => { row.checkedAt = f.now(); });
  }
  const confirmed = f.calls.length;
  await deliverChainAlerts(f.storage, f.env, value, f.fetcher, f.now());
  assert.match(f.calls[confirmed].body.text, /Conflux eSpace/, "a newly confirmed chain incident must not wait behind holdings continuation pages");
  for (let turn = 0; turn < 20 && (await chainAlertStatus(f.storage, f.now())).pending; turn++)
    await deliverChainAlerts(f.storage, f.env, value, f.fetcher, f.now());
  const messages = f.calls.map(call => call.body.text), all = messages.join("\n");
  assert.ok(messages.every(text => text.length <= 3500));
  for (let index = 0; index < 200; index++) assert.equal(all.split(`(ASSET${index})`).length - 1, 1);
  assert.equal((await chainAlertStatus(f.storage, f.now())).pending, 0);
});

test("partial page insertion rolls back both the queue and event cursor so retry preserves the complete incident", async () => {
  const f = fixture(); await f.connect(); const value = monitor(f.now()), exec = f.storage.sql.exec;
  value.catalogs.upbit.rows = Array.from({ length: 60 }, (_, index) => ({ symbol: `ASSET${index}`, name: `Asset ${index}` }));
  value.wallets = value.catalogs.upbit.rows.map(row => ({ symbol: row.symbol, net: "ETH", name: "Ethereum", wallet: "working" }));
  let inserts = 0;
  f.storage.sql.exec = (sql, ...bindings) => {
    if (sql.startsWith("INSERT OR IGNORE INTO chain_alert_outbox") && ++inserts === 2) throw new Error("synthetic_queue_write_failure");
    return exec(sql, ...bindings);
  };
  await assert.rejects(() => deliverChainAlerts(f.storage, f.env, value, f.fetcher, f.now()), /queue_write_failure/);
  assert.equal((await chainAlertStatus(f.storage, f.now())).pending, 0);
  assert.deepEqual(await f.storage.get("chain-alert-cursor-v1"), {});
  f.storage.sql.exec = exec;
  await deliverChainAlerts(f.storage, f.env, value, f.fetcher, f.now());
  while ((await chainAlertStatus(f.storage, f.now())).pending) await deliverChainAlerts(f.storage, f.env, value, f.fetcher, f.now());
  const text = f.calls.map(call => call.body.text).join("\n");
  for (let index = 0; index < 60; index++) assert.equal(text.split(`(ASSET${index})`).length - 1, 1);
});

test("only 10-minute sustained height stagnation with two distinct fresh confirmations can notify; early, node, single-source and recovery states stay silent", async () => {
  const f = fixture(); await f.connect();
  assert.equal((await chainAlertStatus(f.storage, f.now())).minimumHaltMinutes, 10);
  await f.storage.delete("chain-alert-halt-state-v1"); await f.storage.delete("chain-alert-cursor-v1");
  const start = f.now();
  const sample = (state = "halt_suspected") => {
    const value = monitor(f.now(), state);
    value.chains.ethereum.blockAt = start - 1000;
    value.probes.ethereum.providers.forEach(row => { row.observedSince = start; });
    return value;
  };
  f.advance(5 * 60000); await deliverChainAlerts(f.storage, f.env, sample(), f.fetcher, f.now());
  f.advance(4 * 60000 + 59999); const beforeThreshold = sample();
  await deliverChainAlerts(f.storage, f.env, beforeThreshold, f.fetcher, f.now());
  assert.equal(f.calls.length, 0, "five minutes or nine minutes cannot notify");
  f.advance(1); await deliverChainAlerts(f.storage, f.env, beforeThreshold, f.fetcher, f.now());
  await deliverChainAlerts(f.storage, f.env, sample(), f.fetcher, f.now());
  await deliverChainAlerts(f.storage, f.env, sample(), f.fetcher, f.now());
  assert.equal(f.calls.length, 0, "re-reading the same ten-minute sample is not a second confirmation");
  f.advance(60000); await deliverChainAlerts(f.storage, f.env, sample(), f.fetcher, f.now());
  assert.equal(f.calls.length, 1); assert.match(f.calls[0].body.text, /최소 11분/);
  for (const state of ["early_warning", "rpc_delayed", "node_delayed", "normal", "source_error"]) {
    f.advance(60000); await deliverChainAlerts(f.storage, f.env, sample(state), f.fetcher, f.now());
  }
  assert.equal(f.calls.length, 1, "no short-delay or recovery notifications are allowed");
  const single = sample(); single.probes.ethereum.providers.pop();
  f.advance(60000); await deliverChainAlerts(f.storage, f.env, single, f.fetcher, f.now());
  assert.equal(f.calls.length, 1, "one stale endpoint is not sufficient proof");
  for (let count = 0; count < 2; count++) {
    f.advance(60000); await deliverChainAlerts(f.storage, f.env, sample(), f.fetcher, f.now());
  }
  assert.equal(f.calls.length, 1, "a monitoring gap must not duplicate the same halted heights");
});

test("the Bitcoin notification threshold remains sixty minutes rather than being shortened to ten", async () => {
  const f = fixture(); await f.connect(); await f.storage.delete("chain-alert-halt-state-v1"); await f.storage.delete("chain-alert-cursor-v1");
  const start = f.now();
  const sample = () => {
    const value = monitor(f.now());
    value.catalogs.upbit.rows = [{ symbol: "BTC", name: "Bitcoin" }];
    value.wallets = [{ symbol: "BTC", net: "BTC", name: "Bitcoin", wallet: "working" }];
    value.chains = { bitcoin: value.chains.ethereum };
    value.probes = { bitcoin: value.probes.ethereum };
    value.probes.bitcoin.providers.forEach(row => { row.observedSince = start; });
    return value;
  };
  f.advance(59 * 60000); await deliverChainAlerts(f.storage, f.env, sample(), f.fetcher, f.now());
  assert.equal(f.calls.length, 0);
  f.advance(60000); await deliverChainAlerts(f.storage, f.env, sample(), f.fetcher, f.now());
  assert.equal(f.calls.length, 0);
  f.advance(60000); await deliverChainAlerts(f.storage, f.env, sample(), f.fetcher, f.now());
  assert.equal(f.calls.length, 1); assert.match(f.calls[0].body.text, /최소 61분/);
});

test("queued halt alerts pause on unknown status, resume without duplicates after reconfirmation and are canceled on recovery", async () => {
  const f = fixture(); await f.connect(); f.fail(429);
  await deliverChainAlerts(f.storage, f.env, monitor(f.now()), f.fetcher, f.now());
  assert.equal((await chainAlertStatus(f.storage, f.now())).pending, 1);
  f.fail(0); f.advance(120000);
  await deliverChainAlerts(f.storage, f.env, monitor(f.now(), "source_error"), f.fetcher, f.now());
  assert.equal(f.calls.length, 1, "unknown status must not release a retry");
  for (let count = 0; count < 2; count++) {
    f.advance(60000); await deliverChainAlerts(f.storage, f.env, monitor(f.now()), f.fetcher, f.now());
  }
  assert.equal(f.calls.length, 2); assert.equal((await chainAlertStatus(f.storage, f.now())).pending, 0);
  const g = fixture(); await g.connect(); g.fail(429);
  await deliverChainAlerts(g.storage, g.env, monitor(g.now()), g.fetcher, g.now());
  g.fail(0); g.advance(120000);
  const recovered = monitor(g.now(), "normal");
  recovered.probes.ethereum.providers.forEach(row => { row.height++; row.progressAt = g.now(); });
  await deliverChainAlerts(g.storage, g.env, recovered, g.fetcher, g.now());
  assert.equal(g.calls.length, 1); assert.equal((await chainAlertStatus(g.storage, g.now())).pending, 0);
});

const exchangeEvent = at => ({ id: "upbit:1:upbit_krw_listing", source: "upbit", kind: "upbit_krw_listing", symbols: ["NEW"],
  title: "신규(NEW) KRW 마켓 디지털 자산 추가", url: "https://www.upbit.com/service_center/notice?id=1", detectedAt: at, publishedAt: at });

test('native-only monitoring keeps both prepared listing and halt delivery when Telegram is disabled or disconnected', async () => {
  const f = fixture(); await f.connect(); ensureNativeTables(f.storage);
  f.storage.sql.exec('INSERT INTO native_devices_v1(id, secret_hash, name, fcm_json, created_at, last_seen) VALUES (?, ?, ?, ?, ?, ?)', 'a'.repeat(32), 'synthetic', 'S23', 'not-read-in-capture-test', f.now(), f.now());
  const config = await f.storage.get('chain-alert-config-v1');
  await f.storage.put('chain-alert-config-v1', { ...config, enabled: false, nativeEnabled: true });
  const since = config.since;
  const status = await f.run('clear'); assert.equal(status.configured, false); assert.equal(status.connected, false);
  const source = await f.storage.get('chain-alert-config-v1'); assert.equal(source.id, config.id); assert.equal(source.since, since); assert.equal(source.nativeEnabled, true);
  f.calls.length = 0;
  const noTelegram = async () => { throw new Error('native monitoring must not call Telegram'); };
  await deliverExchangeAlerts(f.storage, f.env, async () => ({ sources: { upbit: { checkedAt: f.now() } }, events: [exchangeEvent(f.now())] }), () => 'prepared listing', noTelegram, f.now());
  await deliverChainAlerts(f.storage, f.env, monitor(f.now()), noTelegram, f.now());
  assert.equal(f.storage.sql.exec('SELECT COUNT(*) AS count FROM native_alerts_v1').toArray()[0].count, 2);
  assert.equal(f.storage.sql.exec('SELECT COUNT(*) AS count FROM chain_alert_outbox_v1 WHERE sent_at = 0').toArray()[0].count, 0);
  assert.equal(f.calls.length, 0);
});

test("a confirmed KRW title queues before a mixed announcement hits 429, then recovers exactly once", async () => {
  const f = fixture(); await f.connect(); ensureNativeTables(f.storage);
  f.storage.sql.exec('INSERT INTO native_devices_v1(id, secret_hash, name, fcm_json, created_at, last_seen) VALUES (?, ?, ?, ?, ?, ?)',
    'b'.repeat(32), 'synthetic', 'S23', 'fixture', f.now(), f.now());
  const alerts = () => f.storage.sql.exec('SELECT text FROM native_alerts_v1 ORDER BY rowid').toArray().map(row => row.text);
  const format = event => event.symbols.join(",");
  const run = (rows, fetcher) => deliverExchangeAlerts(f.storage, f.env,
    previous => collectUpbitPoll(previous, rows, f.now(), fetcher, true), format, f.fetcher, f.now());
  await run([{id:1, title:"baseline"}]);
  f.calls.length = 0; f.advance(1000);
  const first_listed_at = new Date(f.now()).toISOString();
  const one = {id:2, first_listed_at, title:"디아(DIA) 신규 거래지원 안내 (KRW, BTC 마켓)"};
  const mixed = {id:3, first_listed_at, title:"알파(AAA), 베타(BBB) 신규 거래지원 안내 (KRW, BTC 마켓)"};
  const calls = [], captured = [];
  let fail = true;
  const fetcher = async url => {
    calls.push(url); captured.push(alerts());
    if (fail) return new Response("", {status:429});
    return Response.json({data:{...mixed, body:"<table><tr><th>자산</th><th>마켓</th></tr><tr><td>(AAA)</td><td>BTC</td></tr><tr><td>(BBB)</td><td>KRW</td></tr></table>"}});
  };
  const result = await run([one, mixed], fetcher);
  assert.equal(result.pending, true);
  assert.ok(result.retryMs >= 10000);
  assert.deepEqual(captured, [["DIA"]]);
  fail = false; f.advance(15000);
  await run([one, mixed], fetcher);
  await run([one, mixed], fetcher);
  assert.equal(calls.length, 2);
  assert.ok(calls.every(url => url.endsWith("/3")));
  assert.deepEqual(alerts(), ["DIA", "BBB"]);
  assert.equal(f.calls.filter(call => call.method === "sendMessage").length, 2);
});

test("native queue insertion failure preserves the listing for retry without repeating Telegram", async () => {
  const f = fixture(); await f.connect(); ensureNativeTables(f.storage);
  f.storage.sql.exec('INSERT INTO native_devices_v1(id, secret_hash, name, fcm_json, created_at, last_seen) VALUES (?, ?, ?, ?, ?, ?)',
    'f'.repeat(32), 'synthetic', 'S23', 'fixture', f.now(), f.now());
  const run = rows => deliverExchangeAlerts(f.storage, f.env,
    previous => collectUpbitPoll(previous, rows, f.now(), async () => { throw Error("unexpected body"); }, true),
    () => "DIA/KRW", f.fetcher, f.now());
  await run([{id:1, title:"baseline"}]);
  f.calls.length = 0; f.advance(1000);
  const rows = [{id:2, first_listed_at:new Date(f.now()).toISOString(), title:"디아(DIA) 신규 거래지원 안내 (KRW 마켓)"}];
  f.storage.db.exec("CREATE TRIGGER fail_push BEFORE INSERT ON native_deliveries_v1 BEGIN SELECT RAISE(ABORT, 'fixture'); END");
  assert.equal((await run(rows)).pending, true);
  f.storage.db.exec("DROP TRIGGER fail_push");
  f.advance(2500);
  assert.equal((await run(rows)).pending, false);
  await run(rows);
  assert.equal(f.storage.sql.exec("SELECT COUNT(*) AS n FROM native_deliveries_v1").toArray()[0].n, 1);
  assert.equal(f.calls.filter(call => call.method === "sendMessage").length, 1);
});

test('a listing schedules native delivery before waiting for a slow Telegram transport', async () => {
  const f = fixture(); await f.connect(); ensureNativeTables(f.storage);
  f.storage.sql.exec('INSERT INTO native_devices_v1(id, secret_hash, name, fcm_json, created_at, last_seen) VALUES (?, ?, ?, ?, ?, ?)',
    'b'.repeat(32), 'synthetic', 'S23', 'not-read-in-capture-test', f.now(), f.now());
  let release, entered, scheduled = false;
  const gate = new Promise(resolve => { release = resolve; });
  const sending = new Promise(resolve => { entered = resolve; });
  const text = 'ICNT/KRW | 게이트아이오(USDT) | 시총 미확인';
  const fetcher = async (url, options) => {
    assert.ok(url.endsWith('/sendMessage'), 'no optional market requests run in listing delivery');
    assert.equal(scheduled, true, 'native scheduling must not depend on Telegram response time');
    entered(); await gate;
    return f.fetcher(url, options);
  };
  const event = { ...exchangeEvent(f.now()), symbols: ['ICNT'] };
  const pending = deliverExchangeAlerts(f.storage, f.env,
    async () => ({ sources: { upbit: { checkedAt: f.now() } }, events: [event] }), () => [text], fetcher, f.now(), () => {
      assert.equal(f.storage.sql.exec('SELECT COUNT(*) AS count FROM native_deliveries_v1 WHERE sent_at = 0').toArray()[0].count, 1);
      scheduled = true;
    });
  try {
    await Promise.race([sending, pending.then(() => { throw new Error('expected an in-flight Telegram request'); })]);
    assert.equal(f.calls.filter(call => call.method === 'sendMessage').length, 0);
    assert.equal(f.storage.sql.exec('SELECT text FROM native_alerts_v1').toArray()[0].text, text);
  } finally { release(); await pending; }
  assert.equal(f.calls.filter(call => call.method === 'sendMessage').length, 1);
});

test("long-running notice history is atomically chunked below the value limit without resetting deduplication", async () => {
  const f = fixture(); await f.connect();
  const revisions = Object.fromEntries(Array.from({ length: 700 }, (_, i) => [i, "한글".repeat(90)]));
  const source = { checkedAt: f.now(), revisions, seen: { 1: f.now() } };
  await deliverExchangeAlerts(f.storage, f.env, async () => ({ sources: { upbit: source }, events: [] }), exchangeNoticeText, f.fetcher, f.now());
  assert.ok((await f.storage.get("chain-alert-exchange-state-v1")).parts > 1);
  assert.equal((await chainAlertStatus(f.storage, f.now())).exchangeSources.upbit.checkedAt, f.now());
  await deliverExchangeAlerts(f.storage, f.env, async previous => {
    assert.deepEqual(previous.upbit.revisions, revisions); assert.equal(previous.upbit.seen[1], f.now());
    return { sources: { upbit: { checkedAt: f.now(), seen: previous.upbit.seen } }, events: [] };
  }, exchangeNoticeText, f.fetcher, f.now());
  assert.equal((await f.storage.get("chain-alert-exchange-state-v1")).parts, undefined);
  assert.equal([...f.storage.data.keys()].some(key => key.includes(":part:")), false);
});

test("exchange notices share the paired bot but not chain valuation, halt or recovery filters; concurrent deliveries deduplicate", async () => {
  const f = fixture(); await f.connect();
  const collect = async sources => ({ sources: { ...sources, upbit: { checkedAt: f.now() } }, events: [exchangeEvent(f.now())] });
  await Promise.all([deliverExchangeAlerts(f.storage, f.env, collect, exchangeNoticeText, f.fetcher, f.now()),
    deliverExchangeAlerts(f.storage, f.env, collect, exchangeNoticeText, f.fetcher, f.now())]);
  assert.equal(f.calls.length, 1); assert.match(f.calls[0].body.text, /업비트 원화 신규 상장 공지/);
  assert.doesNotMatch(f.calls[0].body.text, /내부시총|중단 의심/);
  await deliverChainAlerts(f.storage, f.env, monitor(f.now()), f.fetcher, f.now());
  assert.equal(f.calls.length, 2, "the existing chain halt still reaches the same bot");
  const status = await chainAlertStatus(f.storage, f.now());
  assert.equal(status.exchangeNoticeVersion, 6); assert.equal(status.exchangeSources.upbit.checkedAt, f.now());
  assert.equal(JSON.stringify(status).includes(f.token), false);
});

test("rate-limited exchange notices survive chain cleanup and retry independently of chain health", async () => {
  const f = fixture(); await f.connect(); f.fail(429);
  const collect = async () => ({ sources: { upbit: { checkedAt: f.now() } }, events: [exchangeEvent(f.now())] });
  await deliverExchangeAlerts(f.storage, f.env, collect, exchangeNoticeText, f.fetcher, f.now());
  assert.equal((await chainAlertStatus(f.storage, f.now())).pending, 1);
  f.fail(0); f.advance(120000);
  await deliverChainAlerts(f.storage, f.env, monitor(f.now(), "normal"), f.fetcher, f.now());
  assert.equal((await chainAlertStatus(f.storage, f.now())).pending, 1);
  await deliverExchangeAlerts(f.storage, f.env, collect, exchangeNoticeText, f.fetcher, f.now());
  assert.equal(f.calls.length, 2); assert.equal((await chainAlertStatus(f.storage, f.now())).pending, 0);
});

test('async listing enrichment runs only for real events and multipart messages are durably queued without duplicates', async () => {
  const f = fixture(); await f.connect(); let formatted = 0;
  const format = async () => { formatted++; return Array.from({ length: 6 }, (_, i) => `listing part ${i}`); };
  const collect = async () => ({ sources: { upbit: { checkedAt: f.now() } }, events: [exchangeEvent(f.now())] });
  await deliverExchangeAlerts(f.storage, f.env, async () => ({ sources: {}, events: [] }), format, f.fetcher, f.now());
  assert.equal(formatted, 0);
  await deliverExchangeAlerts(f.storage, f.env, collect, format, f.fetcher, f.now());
  assert.equal(f.calls.length, 4);
  assert.equal((await chainAlertStatus(f.storage, f.now())).pending, 2);
  await deliverExchangeAlerts(f.storage, f.env, collect, format, f.fetcher, f.now());
  assert.equal((await chainAlertStatus(f.storage, f.now())).pending, 0);
  assert.deepEqual(f.calls.map(call => call.body.text), Array.from({ length: 6 }, (_, i) => `listing part ${i}`));
  await assert.rejects(() => deliverExchangeAlerts(f.storage, f.env, collect, async () => ['x'.repeat(3501)], f.fetcher, f.now()), /notice_message_invalid/);
});

test("a domestic listing delayed past ten minutes is retired without a Telegram replay", async () => {
  const f = fixture(); await f.connect(); f.fail(429);
  const event = exchangeEvent(f.now());
  await deliverExchangeAlerts(f.storage, f.env, async () => ({ sources: { upbit: { checkedAt: f.now() } }, events: [event] }), exchangeNoticeText, f.fetcher, f.now());
  assert.equal(f.calls.length, 1);
  f.fail(0); f.advance(11 * 60000);
  await deliverExchangeAlerts(f.storage, f.env, async () => ({ sources: {}, events: [] }), exchangeNoticeText, f.fetcher, f.now());
  assert.equal(f.calls.length, 1);
  assert.equal((await chainAlertStatus(f.storage, f.now())).pending, 0);
});

test("exchange cursor and outbox commit atomically; disabled or cleared bots cannot enqueue or send notices", async () => {
  const f = fixture(); await f.connect();
  const collect = async () => ({ sources: { upbit: { checkedAt: f.now() } }, events: [exchangeEvent(f.now())] });
  await assert.rejects(() => deliverExchangeAlerts(f.storage, f.env, collect, () => { throw new Error("format_failure"); }, f.fetcher, f.now()), /format_failure/);
  assert.equal(await f.storage.get("chain-alert-exchange-state-v1"), undefined);
  assert.equal((await chainAlertStatus(f.storage, f.now())).pending, 0);
  await f.run("enabled", { enabled: false });
  await deliverExchangeAlerts(f.storage, f.env, () => { throw new Error("must_not_collect"); }, exchangeNoticeText, f.fetcher, f.now());
  await f.run("enabled", { enabled: true });
  await deliverExchangeAlerts(f.storage, f.env, async () => { await f.run("clear"); return collect(); }, exchangeNoticeText, f.fetcher, f.now());
  assert.equal(f.calls.length, 0); assert.equal(await f.storage.get("chain-alert-exchange-state-v1"), undefined);
});

test("re-enabling exchange alerts establishes a new quiet baseline and discards pre-pause pending notices", async () => {
  const f = fixture(); await f.connect(); f.fail(429);
  await deliverExchangeAlerts(f.storage, f.env, async () => ({ sources: { upbit: { checkedAt: f.now() } }, events: [exchangeEvent(f.now())] }), exchangeNoticeText, f.fetcher, f.now());
  assert.equal((await chainAlertStatus(f.storage, f.now())).pending, 1);
  await f.run("enabled", { enabled: false }); f.advance(120000); await f.run("enabled", { enabled: true }); f.fail(0);
  let baseline;
  await deliverExchangeAlerts(f.storage, f.env, async previous => { baseline = previous; return { sources: {}, events: [] }; }, exchangeNoticeText, f.fetcher, f.now());
  assert.deepEqual(baseline, {}); assert.equal((await chainAlertStatus(f.storage, f.now())).pending, 0);
  assert.equal(f.calls.length, 1, "the old queued notice must not be sent after a pause");
});

test("slow minute collection cannot overwrite the Upbit checkpoint or send another exchange's event", async () => {
  const f = fixture(); await f.connect(); let release;
  const gate = new Promise(resolve => { release = resolve; });
  const oldAt = f.now();
  const slow = deliverExchangeAlerts(f.storage, f.env, async () => {
    await gate;
    return { sources: { upbit: { checkedAt: oldAt, attemptedAt: oldAt, seen: { old: oldAt } }, binance_spot: { checkedAt: oldAt, attemptedAt: oldAt } },
      events: [{ id: 'binance:notice', source: 'binance_spot', kind: 'binance_usdt_listing', symbols: ['AAA'], title: 'New AAA/USDT', url: 'https://www.binance.com/en/support/announcement/detail/' + 'a'.repeat(32), publishedAt: oldAt, detectedAt: oldAt }] };
  }, exchangeNoticeText, f.fetcher, oldAt);
  await Promise.resolve(); f.advance(2000);
  await deliverExchangeAlerts(f.storage, f.env, async () => ({ sources: { upbit: { checkedAt: f.now(), attemptedAt: f.now(), seen: { latest: f.now() } } }, events: [] }), exchangeNoticeText, f.fetcher, f.now());
  release(); await slow;
  const stored = await f.storage.get('chain-alert-exchange-state-v1');
  assert.deepEqual(stored.sources.upbit.seen, { latest: f.now() }); assert.equal(stored.sources.binance_spot, undefined);
  assert.equal(f.calls.length, 0);
});

test("upgrade retires queued mixed block pages and non-Upbit notices without losing the Upbit notice baseline or retry", async () => {
  const f = fixture(); await f.connect();
  const configKey = "chain-alert-config-v1", stateKey = "chain-alert-exchange-state-v1";
  const config = await f.storage.get(configKey), at = f.now();
  await f.storage.put(configKey, { ...config, alertFormatVersion: 5 });
  const upbit = { checkedAt: at, seen: { 42: at } };
  await f.storage.put(stateKey, { configId: config.id, since: config.since, sources: { upbit, bithumb: upbit, binance_spot: upbit } });
  for (const [id, chain, label] of [["exchange:upbit:42", "exchange-notices", "upbit queued"],
    ["exchange:bithumb:42", "exchange-notices", "bithumb queued"], ["exchange:binance_spot:42", "exchange-notices", "binance queued"],
    ["old-block", "ethereum", "mixed old block"]]) {
    f.storage.sql.exec("INSERT INTO chain_alert_outbox_v1(id, config_id, text, at, next_at, chain_id) VALUES (?, ?, ?, ?, ?, ?)",
      config.id + ":" + id, config.id, label, at, at, chain);
  }
  const sources = { upbit, bithumb: upbit, binance_spot: upbit };
  await deliverExchangeAlerts(f.storage, f.env, async previous => {
    assert.deepEqual(previous, { upbit });
    return { sources, events: ["bithumb", "binance_spot"].map(source => ({ ...exchangeEvent(at), source, id: source + ":43" })) };
  }, exchangeNoticeText, f.fetcher, at);
  await deliverChainAlerts(f.storage, f.env, monitor(at, "normal"), f.fetcher, at);
  assert.deepEqual(f.calls.map(call => call.body.text), ["upbit queued"]);
  assert.equal((await chainAlertStatus(f.storage, at)).pending, 0);
  assert.deepEqual((await f.storage.get(stateKey)).sources, { upbit });
  assert.equal((await f.storage.get(configKey)).since, config.since);
});
