import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { DatabaseSync } from "node:sqlite";

const source = (await readFile(new URL("./cloudflare-worker.js", import.meta.url), "utf8"))
  .replace("import { deliverWalletNotices, walletNoticeCandidate } from './wallet-notices.js';", (await readFile(new URL('./wallet-notices.js', import.meta.url), 'utf8')).replace(/^import .*$/gm, ''))
  .replace('import { manageNativeAlerts, handleNativeDevice, flushNativeAlerts, nativeDeliveryHealth } from "./native-alerts.js";', await readFile(new URL('./native-alerts.js', import.meta.url), 'utf8'))
  .replace('import { publishNativeRelease, nativeReleasePublisherAllowed, NATIVE_RELEASE_LIMIT } from "./native-updates.js";', await readFile(new URL('./native-updates.js', import.meta.url), 'utf8'))
  .replace("import { nativeUpdateResponse } from './native-updates.js';", '')
  .replace('import { buildChainAlertExposure, chainAlertStatus, deliverChainAlerts, deliverExchangeAlerts, manageChainAlerts } from "./chain-alerts.js";', (await readFile(new URL("./chain-alerts.js", import.meta.url), "utf8")).replace('import { publicChainMonitor, monitorChainRegistry } from "./chain-monitor.js";', ''))
  .replace('import { collectExchangeNotices, exchangeNoticeText, indexNoticeSpotListings, normalizeBinanceNoticeRelay, collectFastExchangeNotice, collectUpbitPoll, collectUpbitListingSource } from "./exchange-notices.js";', await readFile(new URL("./exchange-notices.js", import.meta.url), "utf8"))
  .replace('import { WorkerEntrypoint } from "cloudflare:workers";', 'class WorkerEntrypoint {}')
  .replace('import { FastExchangeNotices, manageUpbitNoticeKey } from "./fast-notices.js";', (await readFile(new URL("./fast-notices.js", import.meta.url), "utf8")).replace('import { normalizeBithumbNotices, resolveUpbitStreamNotice, readUpbitFeed, noticeRetryDelay, createUpbitNoticeFetcher } from "./exchange-notices.js";', ''))
  .replace('import { collectChainMonitor, readChainMonitor, publicChainMonitor, probeChainMonitorBatch } from "./chain-monitor.js";', await readFile(new URL("./chain-monitor.js", import.meta.url), "utf8"))
  .replace('import { parseBithumbInternalSupply, parseBithumbNetworks } from "./bithumb-audit.js";', await readFile(new URL("./bithumb-audit.js", import.meta.url), "utf8"))
  .replace('import { captureNativeAlert, cancelNativeGroup, pendingNativeChains } from "./native-alerts.js";', '')
  .replace('import "../comparison-identity.js";', await readFile(new URL("../comparison-identity.js", import.meta.url), "utf8"));
const {
  default: worker,
  BoardStore,
  ChainProbe,
  manageChainAlerts,
  ensureNativeTables,
  createMemberPasswordCredentials,
  createSessionToken,
  getEmailOtpHash,
  getEmailOtpCurrentKey,
  deriveMemberPasswordHash,
  MEMBER_PASSWORD_ITERATIONS,
  normalizeMemberRecord,
  normalizeL2Fees,
  normalizeL1Fees,
  normalizeAdditionalSpotQuotes,
  normalizeComparisonCatalog,
  normalizeGateComparisonCatalog,
  normalizeUniqueCoinCatalog,
  normalizeComparisonFx,
  normalizeNaverComparisonFx,
  normalizeYahooComparisonFx,
  comparisonFxUsable,
  verifyMemberPassword,
  coinNewsCatalog,
  matchTelegramCoins,
  parseBithumbInternalSupply,
  parseBithumbNetworks,
} = await import(
  `data:text/javascript;base64,${Buffer.from(`${source}\nexport { createMemberPasswordCredentials, createSessionToken, getEmailOtpHash, getEmailOtpCurrentKey, deriveMemberPasswordHash, MEMBER_PASSWORD_ITERATIONS, normalizeMemberRecord, normalizeL2Fees, normalizeL1Fees, normalizeAdditionalSpotQuotes, normalizeComparisonCatalog, normalizeGateComparisonCatalog, normalizeUniqueCoinCatalog, normalizeComparisonFx, normalizeNaverComparisonFx, normalizeYahooComparisonFx, comparisonFxUsable, verifyMemberPassword, coinNewsCatalog, matchTelegramCoins };\n//# sourceURL=cloudflare-worker-under-test.mjs`).toString("base64")}`
);

class MemoryStorage {
  data = new Map();
  changed = new Set();
  pending = Promise.resolve();
  constructor(shared = { db: new DatabaseSync(':memory:'), queries: [] }) {
    this.shared = shared;
    this.sql = { exec: (query, ...bindings) => {
      const statement = shared.db.prepare(query);
      const rows = statement.columns().length ? statement.all(...bindings) : [];
      const written = statement.columns().length ? 0 : Number(statement.run(...bindings).changes);
      shared.queries.push({ query, bindings, returned: rows.length });
      return { toArray: () => rows, [Symbol.iterator]: () => rows[Symbol.iterator](), rowsRead: rows.length, rowsWritten: written };
    } };
  }
  async get(key) { return structuredClone(this.data.get(key)); }
  async put(key, value) { this.data.set(key, structuredClone(value)); this.changed.add(key); }
  async delete(key) {
    if (Array.isArray(key)) return (await Promise.all(key.map(item => this.delete(item)))).filter(Boolean).length;
    this.changed.add(key);
    return this.data.delete(key);
  }
  async list({ prefix = "", startAfter = "", limit = Infinity } = {}) {
    return new Map([...this.data].filter(([key]) => key.startsWith(prefix) && key > startAfter)
      .sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0).slice(0, limit).map(([key, value]) => [key, structuredClone(value)]));
  }
  async transaction(callback) {
    const next = this.pending.then(async () => {
      const transaction = new MemoryStorage(this.shared);
      transaction.data = structuredClone(this.data);
      this.shared.db.exec('SAVEPOINT storage_transaction');
      try {
        const result = await callback(transaction);
        this.shared.db.exec('RELEASE storage_transaction');
        for (const key of transaction.changed) {
          if (transaction.data.has(key)) this.data.set(key, transaction.data.get(key));
          else this.data.delete(key);
        }
        return result;
      } catch (error) {
        this.shared.db.exec('ROLLBACK TO storage_transaction; RELEASE storage_transaction');
        throw error;
      }
    });
    this.pending = next.catch(() => {});
    return next;
  }
}

test('storage fixture transactions cannot erase unrelated writes from concurrent scheduled tasks', async () => {
  const storage = new MemoryStorage();
  let release, started;
  const gate = new Promise(resolve => { release = resolve; });
  const ready = new Promise(resolve => { started = resolve; });
  const pending = storage.transaction(async transaction => {
    started(); await gate; await transaction.put('indexed', true);
  });
  await ready;
  await storage.put('parallel-fx', { source: 'naver_hana' });
  release(); await pending;
  assert.equal((await storage.get('parallel-fx')).source, 'naver_hana');
  assert.equal(await storage.get('indexed'), true);
});

async function fixture({ read = true, write = false } = {}) {
  const storage = new MemoryStorage();
  const member = normalizeMemberRecord({
    id: crypto.randomUUID(), email: "test@example.com", status: "active",
    boardPermissionVersion: 2,
    boardReadApproved: read, boardWriteApproved: write, authVersion: 1,
  });
  await storage.put("site-members-v1", [member]);
  await storage.put("free-board-posts", [{ id: "original", title: "Existing post", body: "Existing body", createdAt: Date.now() }]);
  await storage.put("free-board-media:media-1234567890-12345678", {
    fileName: "test.txt", contentType: "text/plain", bytes: new TextEncoder().encode("attachment"),
  });
  const env = { SESSION_SECRET: "test-secret-not-production", FRONTEND_ORIGIN: "https://example.com" };
  const adminPassword = "AdminPasswordForTests1";
  env.SITE_PASSWORD_SHA256 = Buffer.from(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(adminPassword))).toString("hex");
  const store = new BoardStore({ storage }, env);
  env.CHAIN_PROBE = new ChainProbe();
  store.recordApiResponse = async (response) => response;
  store.recordMediaDownload = async () => {};
  store.tryAddAdminLog = async () => {};
  env.BOARD_STORE = { idFromName: () => "test", get: () => store };
  const memberToken = await createSessionToken(env, { role: "member", subject: member.id, authVersion: 1 });
  const adminToken = await createSessionToken(env, { role: "admin" });
  async function rawRequest(path, method = "GET", body, token = memberToken, extraHeaders = {}) {
    const headers = { Origin: env.FRONTEND_ORIGIN, "Content-Type": "application/json" };
    if (token) headers.Authorization = `Bearer ${token}`;
    return worker.fetch(new Request(`https://worker.example${path}`, {
      method, headers: { ...headers, ...extraHeaders }, ...(body === undefined ? {} : { body, ...(body instanceof ReadableStream ? { duplex: "half" } : {}) }),
    }), env);
  }
  const request = (path, method = "GET", body, token = memberToken) => rawRequest(path, method, body === undefined ? undefined : JSON.stringify(body), token);
  const post = (extra = {}) => request("/api/board/posts", "POST", {
    title: "New post", body: "Post body", postPassword: "PostPassword1", ...extra,
  });
  return { store, storage, member, request, rawRequest, post, adminToken, memberToken, adminPassword, env };
}

test('push arriving during delivery drains immediately and concurrent wakeups coalesce', async () => {
  const { store } = await fixture();
  let release, calls = 0;
  store.flushDeviceQueue = async () => { if (++calls === 1) await new Promise(resolve => { release = resolve; }); };
  store.scheduleNativeDelivery();
  const first = store.nativeDeliveryPromise;
  store.scheduleNativeDelivery(); store.scheduleNativeDelivery();
  assert.equal(calls, 1);
  release(); await first;
  assert.equal(calls, 2);
  assert.equal(store.nativeDeliveryPromise, null);
});

test('a warning-title deposit suspension retries separately without holding the listing fast-feed callback', { timeout: 5000 }, async () => {
  const f = await fixture(), now = Date.now();
  await f.storage.put('chain-alert-config-v1', { id: 'native-only', nativeEnabled: true, enabled: false, since: now - 60000 });
  ensureNativeTables(f.storage);
  f.storage.sql.exec("INSERT INTO native_devices_v1(id,secret_hash,name,fcm_json,wallets,created_at,last_seen) VALUES ('device','hash','S23','sealed',1,?,?)", now, now);
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  const row = { id: 123, title: '알파(AAA) 거래 유의 종목 지정 안내', first_listed_at: new Date(now).toISOString() };
  f.store.walletNoticeStartedAt = now - 1000;
  f.store.fastNotices.fetcher = async () => { await gate; return new Response('', { status: 503 }); };
  const result = await f.store.fastNotices.deliver('upbit', [row], now, 'fast_poll');
  assert.equal(result.pending, false, 'wallet work must not put the listing feed into backoff');
  assert.ok(f.store.walletNoticeDelivery);
  release(); await f.store.walletNoticeDelivery;
  assert.equal(f.store.walletNoticeQueue.size, 1); assert.ok(f.store.walletNoticeRetryAt > now);
  f.store.walletNoticeRetryAt = 0;
  f.store.fastNotices.fetcher = async () => Response.json({ data: { ...row, body: '<p>입금 서비스가 일시 중단됩니다.</p><p>입금 차단 시점 : 공지사항 등록 시점 ~ 안정성 확인 후 재개</p>' } });
  f.store.readMarketData = async () => ({ generatedAt: now / 1000, boards: { upbit: [{ symbol: 'AAA', pair: 'AAA/KRW', name: '알파' }] } });
  f.store.readChainAlertExposure = async () => ({ 'upbit:AAA': { valueKrw: 570000000, quantity: '1', priceAt: now } });
  f.store.scheduleNativeDelivery = () => {};
  f.store.drainWalletNotices(now); await f.store.walletNoticeDelivery;
  assert.equal(f.store.walletNoticeQueue.size, 0);
  assert.equal(f.storage.sql.exec("SELECT COUNT(*) AS count FROM native_alerts_v1 WHERE kind = 'wallet'").toArray()[0].count, 1);
  const message = f.storage.sql.exec("SELECT text FROM native_alerts_v1 WHERE kind = 'wallet'").toArray()[0].text;
  assert.match(message, /^\[업비트 유의종목 지정\]/);
  assert.match(message, /공지에서 즉시 입금 중단도 확인됨/);
  assert.match(message, /업비트 내부시총 약 5.7억원/);
});

test('private app release endpoints cannot be read or published with ordinary site sessions', async () => {
  const f = await fixture();
  for (const token of ['', f.memberToken, f.adminToken]) {
    for (const route of ['update', 'apk']) assert.equal((await f.rawRequest('/api/native-alerts/' + route, 'GET', undefined, token)).status, 401);
    assert.equal((await f.rawRequest('/api/native-release', 'POST', new Uint8Array(1024), token)).status, 401);
  }
});

test('audit corrections require active administrator access and retain report-scoped exact values without rewriting market data', async () => {
  const f = await fixture();
  const original = { upbitAuditReports: [{ reportId: 'upbit_asset_report_202610', rows: [[1, 'BTC', '175,473', '175,580', '100.06%']] }] };
  f.store.readMarketData = async () => structuredClone(original);
  const route = '/api/audit-adjustments?reportId=upbit_asset_report_202610';
  assert.equal((await f.request(route, 'GET', undefined, '')).status, 401);
  assert.equal((await f.request(route)).status, 200);
  const edit = { reportId: 'upbit_asset_report_202610', symbol: 'BTC', expectedRevision: '', ledgerQuantity: '200,000.25', blockchainQuantity: null };
  assert.equal((await f.request('/api/audit-adjustments', 'PUT', edit)).status, 401);
  assert.equal((await f.request('/api/audit-adjustments', 'PUT', edit, '')).status, 401);
  const response = await f.request('/api/audit-adjustments', 'PUT', edit, f.adminToken);
  assert.equal(response.status, 200); const saved = (await response.json()).adjustment;
  assert.equal(saved.ledgerQuantity, '200000.25'); assert.equal(saved.blockchainQuantity, null); assert.ok(saved.revision);
  assert.equal((await (await f.request(route)).json()).adjustments.BTC.revision, saved.revision);
  assert.deepEqual((await (await f.request('/api/audit-adjustments?reportId=upbit_asset_report_202607')).json()).adjustments, {});
  assert.deepEqual(await f.store.readMarketData(), original);
  for (const patch of [{ ledgerQuantity: '-1' }, { ledgerQuantity: '1e9' }, { ledgerQuantity: '9'.repeat(31) }, { blockchainQuantity: 0 }, { symbol: '<img>' }, { reportId: '../202610' }, { expectedRevision: null }])
    assert.equal((await f.request('/api/audit-adjustments', 'PUT', { ...edit, ...patch }, f.adminToken)).status, 400);
  assert.equal((await f.request('/api/audit-adjustments', 'PUT', { ...edit, symbol: 'UNKNOWN' }, f.adminToken)).status, 404);
});

test('audit corrections serialize concurrent editors, permit idempotent retries and preserve reset tombstones', async () => {
  const f = await fixture();
  f.store.readMarketData = async () => ({ upbitAudit: { reportId: 'upbit_asset_report_202610', rows: [[1, 'BTC', '10', '11', '110%']] } });
  const edit = { reportId: 'upbit_asset_report_202610', symbol: 'BTC', expectedRevision: '', ledgerQuantity: '20', blockchainQuantity: null };
  const save = body => f.request('/api/audit-adjustments', 'PUT', body, f.adminToken);
  const concurrent = await Promise.all([save(edit), save({ ...edit, ledgerQuantity: '30' })]);
  assert.deepEqual(concurrent.map(result => result.status).sort(), [200, 409]);
  const winner = await concurrent.find(result => result.status === 200).json();
  const same = { ...edit, ledgerQuantity: winner.adjustment.ledgerQuantity };
  assert.equal((await save(same)).status, 200, 'retrying an ambiguously successful save is idempotent');
  const reset = await save({ ...same, expectedRevision: winner.adjustment.revision, ledgerQuantity: null });
  assert.equal(reset.status, 200); const tombstone = (await reset.json()).adjustment;
  assert.equal(tombstone.ledgerQuantity, null); assert.notEqual(tombstone.revision, winner.adjustment.revision);
  assert.equal((await save({ ...same, expectedRevision: winner.adjustment.revision })).status, 409);
  const original = await save({ ...edit, expectedRevision: tombstone.revision, ledgerQuantity: '10', blockchainQuantity: '11' });
  assert.equal(original.status, 200); assert.equal((await original.json()).adjustment.ledgerQuantity, null);
});

test('native app management requires an active session and fresh administrator password; device bearer credentials do not replace site authentication', async () => {
  const f = await fixture();
  for (const action of ['status', 'configure', 'pair', 'test', 'revoke']) {
    assert.equal((await f.request('/api/admin/native-alerts/' + action, 'POST', {}, '')).status, 401);
    assert.equal((await f.request('/api/admin/native-alerts/' + action, 'POST', {}, f.adminToken)).status, 401);
    assert.equal((await f.request('/api/admin/native-alerts/' + action, 'POST', { adminPassword: 'wrong' }, f.adminToken)).status, 401);
  }
  const status = await f.request('/api/admin/native-alerts/status', 'POST', { adminPassword: f.adminPassword }, f.adminToken);
  assert.equal(status.status, 200); assert.equal((await status.json()).configured, false);
  assert.equal((await f.rawRequest('/api/native-alerts/status', 'GET', undefined, f.adminToken)).status, 401);
  assert.equal((await f.request('/api/market-data', 'GET', undefined, 'native_' + 'a'.repeat(32) + '_' + 'b'.repeat(64))).status, 401);
});

test('listing enrichment, including ICNT, uses only the prepared index and never waits for storage or upstream APIs', async () => {
  const f = await fixture(), original = globalThis.fetch, now = Date.now(); let reads = 0;
  globalThis.fetch = async () => { throw new Error('listing enrichment must not make an upstream request'); };
  const event = { kind: 'upbit_krw_listing', symbols: ['DIA', 'ICNT'], title: '디아(DIA), 임파서블클라우드네트워크(ICNT) 원화 추가',
    url: 'https://www.upbit.com/service_center/notice?id=999', detectedAt: now, publishedAt: now };
  try {
    await f.store.writeMarketData(new Request('https://worker.example/api/market-data', { method: 'POST', body: JSON.stringify({ generatedAt: now / 1000, boards: {
      binance: [{ symbol: 'DIA', pair: 'DIA/USDT', englishName: 'DIA', koreanName: '디아', marketCapKrw: 36800000000, capSource: 'binance_exact' }], coinbase: [{ symbol: 'DIA', pair: 'DIA/USD' }],
      upbit: [{ symbol: 'ICNT', pair: 'ICNT/KRW', englishName: 'Impossible Cloud Network', koreanName: '임파서블클라우드네트워크' }],
      gateio: [{ symbol: 'ICNT', pair: 'ICNT/USDT', englishName: 'Impossible Cloud Network Token', marketCapKrw: 12300000000, capSource: 'spot_verified_reference' }],
    } }) }));
    f.store.readMarketData = async () => { reads++; throw new Error('must not read the snapshot for an alert'); };
    const get = f.storage.get;
    f.storage.get = async () => { reads++; throw new Error('must not read storage for an alert'); };
    try {
      for (let i = 0; i < 3; i++) {
        const parts = f.store.formatExchangeNotice(event, now);
        assert.ok(Array.isArray(parts), 'formatting finishes synchronously from the prepared index');
        assert.match(parts[0], /DIA\/KRW \| 바이낸스\(USDT\) · 코인베이스\(USD\)/);
        assert.match(parts[0], /시총 약 368억원/);
        assert.match(parts[0], /ICNT\/KRW \| 게이트아이오\(USDT\).*시총 약 123억원/);
      }
      f.store.noticeSpotCatalog = null;
      assert.match(f.store.formatExchangeNotice(event, now)[0], /DIA\/KRW \| 해외 현물 미확인/);
      assert.match(f.store.formatExchangeNotice(event, now)[0], /ICNT\/KRW \| 해외 현물 미확인/);
      assert.equal(reads, 0);
    } finally { f.storage.get = get; }
  } finally { globalThis.fetch = original; }
});

test('a symbol diagnostic uses the production prepared formatter, is visibly synthetic, sends once and cannot advance announcement cursors', async () => {
  const f = await fixture(), original = globalThis.fetch, now = Date.now(), calls = [];
  const token = '12345678:' + 'x'.repeat(35);
  globalThis.fetch = async (url, options) => {
    assert.ok(String(url).startsWith(`https://api.telegram.org/bot${token}/`), 'no upstream market API is consulted for the test');
    const method = String(url).split('/').at(-1), body = JSON.parse(options.body); calls.push({ method, body });
    const config = await f.storage.get('chain-alert-config-v1');
    const result = method === 'getMe' ? { is_bot: true, username: 'ListingTestBot' } : method === 'getWebhookInfo' ? { url: '' }
      : method === 'getUpdates' ? [{ message: { date: Math.floor(Date.now() / 1000), text: `/start chain_${config.pairNonce}`, chat: { type: 'private', id: 12345 }, from: { id: 12345 } } }]
        : { message_id: calls.length, chat: { id: Number(body.chat_id) } };
    return Response.json({ ok: true, result });
  };
  try {
    await manageChainAlerts(f.storage, f.env, 'setup', { botToken: token });
    await manageChainAlerts(f.storage, f.env, 'connect');
    await f.store.writeMarketData(new Request('https://worker.example/api/market-data', { method: 'POST', body: JSON.stringify({ generatedAt: now / 1000, boards: {
      binance: [{ symbol: 'GUN', pair: 'GUN/USDT', englishName: 'GUNZ', marketCapKrw: 10000000000, capSource: 'binance_exact' }],
    } }) }));
    calls.length = 0;
    const keys = ['chain-alert-cursor-v1', 'chain-alert-exchange-state-v1', 'chain-alert-halt-state-v1'];
    const before = await Promise.all(keys.map(key => f.storage.get(key)));
    assert.equal((await f.store.probeComparisonSource('notification_test', 'GUN/USDT')).status, 400);
    assert.equal((await f.store.probeComparisonSource('notification_health', 'GUN')).status, 400);
    assert.equal(calls.length, 0);
    const result = await (await f.store.probeComparisonSource('notification_test', 'GUN')).json();
    assert.equal(result.listingTestVersion, 1); assert.equal(result.testSymbol, 'GUN'); assert.equal(result.testSent, true);
    const sent = calls.filter(call => call.method === 'sendMessage'); assert.equal(sent.length, 1);
    assert.match(sent[0].body.text, /^\[테스트 · 실제 상장 공지 아님\]/);
    assert.match(sent[0].body.text, /GUN\/KRW \| 바이낸스\(USDT\).*시총 약 100억원/);
    assert.equal(sent[0].body.parse_mode, undefined);
    assert.deepEqual(await Promise.all(keys.map(key => f.storage.get(key))), before);
    assert.equal((await (await f.store.probeComparisonSource('notification_test', 'GUN')).json()).testSent, false);
    assert.equal(calls.filter(call => call.method === 'sendMessage').length, 1);
    assert.equal((await f.rawRequest('/api/market-data?probeComparison=notification_test&testSymbol=GUN', 'GET', undefined, f.adminToken, { 'X-Market-Data-Sync': '1' })).status, 401);
  } finally { globalThis.fetch = original; }
});

test('startup warms the listing index in the background, and only successful current publications replace it', async () => {
  const f = await fixture(), now = Math.floor(Date.now() / 1000), pending = [];
  const event = { kind: 'upbit_krw_listing', symbols: ['DIA'], title: '디아(DIA) 원화 추가',
    url: 'https://www.upbit.com/service_center/notice?id=999', detectedAt: now * 1000, publishedAt: now * 1000 };
  const publish = (at, exchange) => f.store.writeMarketData(new Request('https://worker.example/api/market-data', { method: 'POST',
    body: JSON.stringify({ generatedAt: at, boards: { [exchange]: [{ symbol: 'DIA', pair: `DIA/${exchange === 'coinbase' ? 'USD' : 'USDT'}` }] } }) }));
  await publish(now, 'binance');
  const restarted = new BoardStore({ storage: f.storage, waitUntil: task => pending.push(task) }, f.env);
  assert.match(restarted.formatExchangeNotice(event, now * 1000)[0], /해외 현물 미확인/, 'a cold start must not delay the listing alert');
  await Promise.all(pending);
  assert.match(restarted.formatExchangeNotice(event, now * 1000)[0], /바이낸스\(USDT\)/);
  assert.equal((await publish(now - 1, 'coinbase')).status, 409);
  assert.match(f.store.formatExchangeNotice(event, now * 1000)[0], /바이낸스\(USDT\)/);
  const put = MemoryStorage.prototype.put;
  MemoryStorage.prototype.put = async function(key, value) {
    if (key.startsWith('market-data-v1:chunk:')) throw new Error('injected publication failure');
    return put.call(this, key, value);
  };
  try { await assert.rejects(() => publish(now + 1, 'coinbase'), /injected publication failure/); }
  finally { MemoryStorage.prototype.put = put; }
  assert.match(f.store.formatExchangeNotice(event, now * 1000)[0], /바이낸스\(USDT\)/);
  await publish(now, 'coinbase');
  const updated = f.store.formatExchangeNotice(event, now * 1000)[0];
  assert.match(updated, /코인베이스\(USD\)/);
  assert.match(updated, /바이낸스\(USDT\)/, 'a fresh hourly inventory is reused rather than renewed by another snapshot');
});

test('normal market publications refresh KRW caps every five minutes without rewriting healthy hourly listing facts', async () => {
  const f = await fixture(), now = Math.floor(Date.now() / 1000);
  const event = { kind: 'upbit_krw_listing', symbols: ['DIA'], title: '디아(DIA) 원화 추가',
    url: 'https://www.upbit.com/service_center/notice?id=999', detectedAt: now * 1000, publishedAt: now * 1000 };
  const publish = (elapsed, value) => f.store.writeMarketData(new Request('https://worker.example/api/market-data', { method: 'POST',
    body: JSON.stringify({ generatedAt: now + elapsed, boards: { binance: [{ symbol: 'DIA', pair: 'DIA/USDT', englishName: 'DIA',
      koreanName: '디아', marketCapKrw: value, capSource: 'binance_exact', capUpdatedAt: now + elapsed }] } }) }));
  await publish(0, 36800000000);
  const capCache = f.store.noticeSpotCatalog.noticeMarketCaps;
  const listing = JSON.stringify(f.store.noticeSpotInventory.binance);
  const savedListing = f.store.noticeInventorySerialized.get('binance');
  await publish(299, 73600000000);
  assert.equal(f.store.noticeSpotCatalog.noticeMarketCaps, capCache);
  assert.match(f.store.formatExchangeNotice(event, (now + 299) * 1000)[0], /시총 약 368억원/);
  await publish(300, 73600000000);
  assert.notEqual(f.store.noticeSpotCatalog.noticeMarketCaps, capCache);
  assert.match(f.store.formatExchangeNotice(event, (now + 300) * 1000)[0], /시총 약 736억원/);
  assert.equal(JSON.stringify(f.store.noticeSpotInventory.binance), listing);
  assert.equal(f.store.noticeInventorySerialized.get('binance'), savedListing);
  const health = f.store.noticeCatalogHealth((now + 1800) * 1000);
  assert.equal(health.caps.intervalSeconds, 300);
  const source = health.listings.find(row => row.exchange === 'binance');
  assert.equal(source.intervalSeconds, 3600); assert.equal(source.nextAttemptAt, now + 3600); assert.equal(source.delayed, false);
});

test('last-confirmed listing facts survive failed snapshots, process restarts and confirmed delistings without renewing source clocks', async () => {
  const f = await fixture(), now = Math.floor(Date.now() / 1000), week = now + 7 * 86400;
  const event = { kind: 'upbit_krw_listing', symbols: ['DIA'], title: '디아(DIA) 원화 추가',
    url: 'https://www.upbit.com/service_center/notice?id=999', detectedAt: now * 1000, publishedAt: now * 1000 };
  const row = { symbol: 'DIA', pair: 'DIA/USDT', englishName: 'DIA', koreanName: '디아', marketCapKrw: 36800000000, capSource: 'binance_exact' };
  const publish = payload => f.store.writeMarketData(new Request('https://worker.example/api/market-data', { method: 'POST', body: JSON.stringify(payload) }));
  await publish({ generatedAt: now, boards: { binance: [row] } });
  await publish({ generatedAt: week, boards: { binance: [] }, refreshIssues: { binance: 'unavailable' } });
  const pending = [], restarted = new BoardStore({ storage: f.storage, waitUntil: task => pending.push(task) }, f.env);
  await Promise.all(pending);
  const text = restarted.formatExchangeNotice(event, week * 1000)[0];
  assert.match(text, /바이낸스\(USDT·이전 확인\)/);
  assert.match(text, /시총 미확인/);
  const health = restarted.noticeCatalogHealth(week * 1000), source = health.listings.find(row => row.exchange === 'binance');
  assert.equal(source.checkedAt, now);
  assert.equal(source.retained, 1);
  assert.equal(source.delayed, true);
  assert.doesNotMatch(JSON.stringify(health), /DIA|36800000000|price|contracts/);
  await publish({ generatedAt: week + 1, boards: { binance: [] }, spotTradingEnds: { binance: { 'DIA/USDT': { at: week } } } });
  await publish({ generatedAt: week + 2, boards: { binance: [row] }, refreshIssues: { binance: 'unavailable' } });
  const nextPending = [], afterDelisting = new BoardStore({ storage: f.storage, waitUntil: task => nextPending.push(task) }, f.env);
  await Promise.all(nextPending);
  assert.doesNotMatch(afterDelisting.formatExchangeNotice(event, (week + 2) * 1000)[0], /바이낸스\(/);
});

test('optional listing inventory persistence failures preserve alerts and recover on a later background preparation', async () => {
  const f = await fixture(), now = Math.floor(Date.now() / 1000), exec = f.storage.sql.exec;
  const market = { generatedAt: now, boards: { binance: [{ symbol: 'DIA', pair: 'DIA/USDT', englishName: 'DIA' }] } };
  f.storage.sql.exec = (query, ...args) => {
    if (query.startsWith('INSERT INTO notice_spot_catalog_v1')) throw new Error('injected optional cache failure');
    return exec(query, ...args);
  };
  try {
    const response = await f.store.writeMarketData(new Request('https://worker.example/api/market-data', { method: 'POST', body: JSON.stringify(market) }));
    assert.equal(response.status, 200);
    assert.equal(f.store.noticeCatalogHealth().persistenceError, true);
  } finally { f.storage.sql.exec = exec; }
  f.store.updateNoticeSpotIndex(await f.store.readMarketData());
  assert.equal(f.store.noticeCatalogHealth().persistenceError, false);
  assert.equal(f.store.readNoticeSpotInventory().binance.rows[0].symbol, 'DIA');
});

test('listing source coalesces bounded official reads, caches them, and cannot be invoked with a user session', async () => {
  const f = await fixture(), original = globalThis.fetch;
  f.store.fastNotices.status = () => ({ upbitPoll: { source: "api_manager" } });
  const denied = await f.rawRequest('/api/market-data?probeComparison=upbit_listing_source', 'GET', undefined, f.adminToken,
    { 'X-Market-Data-Sync': '1' });
  assert.equal(denied.status, 401);
  let calls = 0;
  globalThis.fetch = async url => {
    assert.ok(url.startsWith("https://api-manager.upbit.com/"), "use the official origin already healthy in the fast feed");
    calls++;
    const title = "예시(AAA) 신규 거래지원 안내 (BTC 마켓)", first_listed_at = "2026-12-17T00:00:00Z";
    return Response.json(url.includes("/123?") ? { data: { id: 123, title, first_listed_at, body: "official body" } }
      : { success: true, data: { notices: [{ id: 123, title, first_listed_at }] } });
  };
  try {
    const responses = await Promise.all([f.store.probeComparisonSource('upbit_listing_source'), f.store.probeComparisonSource('upbit_listing_source')]);
    assert.equal(calls, 5);
    assert.deepEqual(await responses[0].json(), await responses[1].json());
    const cached = await (await f.store.probeComparisonSource('upbit_listing_source')).json();
    assert.equal(calls, 5);
    assert.equal(cached.version, 1);
    assert.equal(cached.notices.length, 1);
    assert.equal(cached.incomplete, false);
    assert.equal((await f.storage.get("upbit-listing-bodies-v1")).notices.length, 1);
    f.store.upbitListingSourceCache = null;
    const restored = await (await f.store.probeComparisonSource('upbit_listing_source')).json();
    assert.equal(calls, 7, "restart revalidates live metadata without fetching an unchanged body");
    assert.equal(restored.notices[0].body, "official body");
    const saved = await f.storage.get("upbit-listing-bodies-v1");
    saved.notices[0].revision = "outdated-revision";
    await f.storage.put("upbit-listing-bodies-v1", saved);
    f.store.upbitListingSourceCache = null;
    await f.store.probeComparisonSource('upbit_listing_source');
    assert.equal(calls, 10, "a changed revision must fetch the body again");
  } finally { globalThis.fetch = original; }
});

test("background listing refresh reuses a verified checkpoint but fetches changed revisions at low priority", async () => {
  const f = await fixture(), now = Date.now(), calls = [];
  const title = "알파(AAA) 신규 거래지원 안내 (KRW 마켓)", date = new Date(now - 500000).toISOString();
  const row = { id: 123, title, first_listed_at: date };
  f.store.upbitListingSourceCache = { version: 1, checkedAt: now - 360000, incomplete: false,
    notices: [{ id: "123", title, revision: date, first_listed_at: date, body: "official body" }] };
  f.store.fastNotices.latestFeed = { at: now, source: "pub_info", rows: [row] };
  f.store.fastNotices.fetcher = async (url, options, priority) => {
    calls.push(priority);
    return Response.json(url.includes("/123?") ? { data: { ...row, body: "revised" } }
      : { success: true, data: { notices: [row] } });
  };
  const saved = await (await f.store.probeComparisonSource("upbit_listing_source")).json();
  assert.equal(saved.checkedAt, now - 360000);
  assert.deepEqual(calls, []);
  row.listed_at = new Date(now).toISOString();
  const updated = await (await f.store.probeComparisonSource("upbit_listing_source")).json();
  assert.deepEqual(calls, ["background", "background"]);
  assert.equal(updated.notices[0].body, "revised");
});

test('listing body persistence stays bounded and storage failure cannot discard a successful source', async () => {
  const f = await fixture();
  const title = "예시(AAA) 신규 거래지원 안내 (BTC 마켓)", first_listed_at = "2026-12-17T00:00:00Z";
  f.store.fastNotices.fetcher = async url => Response.json(url.includes("/123?")
    ? { data: { id: 123, title, first_listed_at, body: "x".repeat(100000) } }
    : { success: true, data: { notices: [{ id: 123, title, first_listed_at }] } });
  const large = await (await f.store.probeComparisonSource("upbit_listing_source")).json();
  assert.equal(large.notices.length, 1);
  assert.equal(await f.storage.get("upbit-listing-bodies-v1"), undefined);
  f.store.upbitListingSourceCache = null;
  f.store.fastNotices.fetcher = async url => Response.json(url.includes("/123?")
    ? { data: { id: 123, title, first_listed_at, body: "official body" } }
    : { success: true, data: { notices: [{ id: 123, title, first_listed_at }] } });
  f.storage.put = async () => { throw new Error("cache unavailable"); };
  const result = await (await f.store.probeComparisonSource("upbit_listing_source")).json();
  assert.equal(result.notices[0].body, "official body");
  assert.equal(result.incomplete, false);
});

test('Upbit BTC listing diagnostics use official quote-prefixed markets and expose no private records', async () => {
  const f = await fixture();
  f.store.readMarketData = async () => ({ generatedAt: 123, upbitAssetNames: {
    AAA: { active: true, markets: ["BTC-AAA", "USDT-AAA"] },
    BBB: { active: true, markets: ["KRW-BBB", "BTC-BBB"] },
  }, spotListings: { upbit: { "AAA/BTC": { date: "2026-12-17" }, "BBB/KRW": { date: "2026-12-16" } } } });
  assert.equal((await f.rawRequest('/api/market-data?probeComparison=upbit_listings', 'GET', undefined, f.adminToken,
    { 'X-Market-Data-Sync': '1' })).status, 401);
  assert.deepEqual(await (await f.store.probeComparisonSource('upbit_listings')).json(), {
    generatedAt: 123, btcOnly: 1, latest: [{ pair: "AAA/BTC", date: "2026-12-17", active: true }],
  });
});

test('Bitcoin availability probe checks real introduction and news fields without returning their contents', async () => {
  const f = await fixture();
  const path = '/api/market-data?probeComparison=coin_detail';
  const r = await f.rawRequest(path, 'GET', undefined, f.adminToken, { 'X-Market-Data-Sync': '1' });
  assert.equal(r.status, 401);
  f.store.readMarketData = async () => ({ generatedAt: 123, coinInfo: { BTC: {} } });
  assert.deepEqual(await (await f.store.probeComparisonSource('coin_detail')).json(), { introduction: false, totalNews: 0, pageItems: 0 });
  f.store.readMarketData = async () => ({ generatedAt: 123, coinInfo: { BTC: { sources: { bithumb: { description: 'private' } } } } });
  f.store.readCoinContentPage = async (asset, section, page) => {
    assert.deepEqual([asset, section, page], ['BTC:bitcoin', 'news', 1]);
    return { total: 1, records: [{ summary_json: JSON.stringify({ title: 'private title' }) }] };
  };
  assert.deepEqual(await (await f.store.probeComparisonSource('coin_detail')).json(), { introduction: true, totalNews: 1, pageItems: 1 });
});

test('shared duration exhaustion is a recoverable service outage, never an auth rejection or raw exception', async () => {
  const f = await fixture();
  f.env.BOARD_STORE.get = () => ({ fetch: async () => { throw new Error('Exceeded daily Durable Objects duration limit: private'); } });
  for (const path of ['/api/session', '/api/coin-info?symbol=BTC', '/api/coin-issues?asset=BTC%3Abitcoin&section=news']) {
    const r = await f.request(path);
    assert.equal(r.status, 503);
    assert.equal(r.headers.get('Access-Control-Allow-Origin'), f.env.FRONTEND_ORIGIN);
    const retryAt = (Math.floor(Date.now() / 86400000) + 1) * 86400000;
    assert.equal(Date.parse(r.headers.get('Retry-After')), retryAt);
    assert.deepEqual(await r.json(), { error: 'store_duration_limit', retryAt });
  }
  assert.equal((await f.request('/api/coin-info?symbol=BTC', 'GET', undefined, '')).status, 401);
  f.env.BOARD_STORE.get = () => ({ fetch: async () => { throw new Error('unrelated error'); } });
  await assert.rejects(f.request('/api/session'), /unrelated error/);
});

test('a full monitor cycle keeps one storage object and uses bounded non-storage RPC invocations', async () => {
  const f = await fixture(), original = globalThis.fetch, batches = [];
  const chains = ['Ethereum', 'Solana', 'Arbitrum', 'Optimism', 'Base', 'Bitcoin', 'Sui', 'Polygon', 'Kaia', 'Avalanche C-Chain'];
  const markets = chains.map((name, i) => ({ market: 'KRW-ASSET' + i, korean_name: name, english_name: name }));
  f.store.readMarketData = async () => null;
  f.env.BOARD_STORE.get = () => { throw new Error("probe batches must not recurse into a Durable Object"); };
  f.env.CHAIN_PROBE = { probe: async (ids, previous, at, deadlineAt) => {
    batches.push({ ids });
    return new ChainProbe().probe(ids, previous, at, deadlineAt);
  } };
  globalThis.fetch = async url => {
    if (url.includes('market/all')) return Response.json(markets);
    if (url.includes('network/wallet')) return Response.json(chains.map((network_name, i) => ({
      currency: 'ASSET' + i, net_type: 'NET' + i, network_name, wallet_state: 'working', block_state: 'normal',
      block_height: 100, block_updated_at: new Date().toISOString(),
    })));
    return new Response(null, { status: 503 });
  };
  try {
    const [a, b] = await Promise.all([f.store.refreshChainMonitor(), f.store.refreshChainMonitor()]);
    assert.equal(a, b);
    assert.ok(batches.length >= 2);
    assert.ok(batches.every(batch => batch.ids.length <= 6));
    assert.deepEqual(batches.flatMap(batch => batch.ids).sort(), Object.keys(a.probes).sort());
    assert.ok(Object.values(a.probes).every(probe => probe.providers.length > 0 && !probe.samples));
  } finally { globalThis.fetch = original; }
});

test('chain monitor readers share one snapshot read and do not trigger regular probe cycles', async () => {
  const f = await fixture(), now = Date.now();
  const key = 'chain-monitor-v1';
  const write = async checkedAt => {
    await f.storage.put(key, { parts: 1 });
    await f.storage.put(key + ':0', JSON.stringify({ checkedAt, errors: [], wallets: [], catalogs: {}, networks: {}, chains: {}, bithumb: {} }));
  };
  await write(now - 65000);
  const pending = [], tx = f.storage.transaction.bind(f.storage);
  let reads = 0, refreshes = 0;
  f.storage.transaction = callback => { reads++; return tx(callback); };
  f.store.state.waitUntil = task => pending.push(task);
  f.store.refreshChainMonitor = async () => { refreshes++; };
  const read = () => f.request('/api/chain-monitor');
  const responses = await Promise.all(Array.from({ length: 24 }, read));
  assert.ok(responses.every(response => response.status === 200));
  assert.equal(reads, 1);
  assert.equal(refreshes, 0);
  assert.equal((await f.request('/api/chain-monitor', 'GET', undefined, '')).status, 401);
  await write(now - 95000);
  f.store.chainMonitorView.expiresAt = 0;
  await Promise.all(Array.from({ length: 24 }, read));
  await Promise.all(pending);
  assert.equal(reads, 2);
  assert.equal(refreshes, 1);
  await read();
  assert.equal(refreshes, 1);
});

test('chain probe batches are internal-only and reject arbitrary URLs, batches and stale clocks', async () => {
  const f = await fixture();
  const rpc = new ChainProbe(), now = Date.now();
  await assert.rejects(rpc.probe(["https://127.0.0.1/"], {}, now, now + 10000), /invalid_probe_batch/);
  await assert.rejects(rpc.probe(["ethereum"], {}, now - 600000, now + 10000), /invalid_probe_clock/);
  assert.equal((await f.request('/internal/chain-probe-batch', 'POST', { ids: ['ethereum'], at: Date.now() }, '')).status, 404);
  assert.equal((await f.request('/api/chain-monitor', 'GET', undefined, '')).status, 401);
  for (const body of [{ ids: ['https://127.0.0.1/'], at: Date.now() }, { ids: Array(7).fill('ethereum'), at: Date.now() },
    { ids: ['ethereum'], at: Date.now() - 600000 }, { ids: [], at: Date.now() }]) {
    const response = await f.store.fetch(new Request('https://board-store/internal/chain-probe-batch', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    }));
    assert.equal(response.status, 400);
  }
});

test('exchange relay uploads require repository OIDC, validate the schema and cannot replace newer source observations', async () => {
  const f = await fixture(), path = '/api/market-data?exchangeNotices=1';
  for (const token of ['', f.memberToken, f.adminToken]) {
    const response = await f.rawRequest(path, 'POST', JSON.stringify({ version: 1, sources: {} }), token, { 'X-Market-Data-Sync': '1' });
    assert.equal(response.status, 401);
  }
  let collected = 0; f.store.refreshExchangeAlerts = async () => { collected++; };
  const send = value => f.store.fetch(new Request('https://board-store' + path, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Market-Data-Sync': '1' }, body: JSON.stringify(value) }));
  assert.equal((await send({ version: 1, sources: {} })).status, 400);
  const checkedAt = Date.now(), source = { checkedAt, markets: Object.fromEntries(Array.from({ length: 220 }, (_, i) => [`ASSET${i}`, false])) };
  assert.equal((await send({ version: 1, sources: { binance_tags: source } })).status, 200);
  assert.equal(collected, 1);
  const older = structuredClone(source); older.checkedAt--; older.markets.ASSET0 = true;
  assert.equal((await send({ version: 1, sources: { binance_tags: older } })).status, 200);
  const stored = await f.storage.get('chain-alert-exchange-relay-v1');
  assert.equal(stored.sources.binance_tags.checkedAt, checkedAt); assert.equal(stored.sources.binance_tags.markets.ASSET0, false);
});

test('Upbit announcement keys require fresh administrator authentication and never return either credential', async () => {
  const f = await fixture(), path = '/api/admin/chain-alerts/upbit-key';
  const accessKey = 'A'.repeat(40), secretKey = 'S'.repeat(40);
  assert.equal((await f.request(path, 'POST', { accessKey, secretKey }, '')).status, 401);
  assert.equal((await f.request(path, 'POST', { accessKey, secretKey }, f.adminToken)).status, 401);
  const response = await f.request(path, 'POST', { accessKey, secretKey, adminPassword: f.adminPassword }, f.adminToken);
  assert.equal(response.status, 200);
  const raw = await response.text(); assert.doesNotMatch(raw, new RegExp(`${accessKey}|${secretKey}`));
  assert.ok(await f.storage.get('chain-alert-upbit-key-v1'));
  assert.equal(JSON.stringify(await f.storage.get('chain-alert-upbit-key-v1')).includes(secretKey), false);
  assert.equal((await f.request('/api/admin/chain-alerts/upbit-clear', 'POST', { adminPassword: f.adminPassword }, f.adminToken)).status, 200);
  assert.equal(await f.storage.get('chain-alert-upbit-key-v1'), undefined);
});

test('Telegram alert settings require active login and a fresh administrator password, never a role or supplied chat ID alone', async () => {
  const f = await fixture();
  const path = '/api/admin/chain-alerts/status';
  assert.equal((await f.request(path, 'POST', { adminPassword: f.adminPassword }, '')).status, 401);
  assert.equal((await f.request(path, 'POST', {}, f.memberToken)).status, 401);
  assert.equal((await f.request(path, 'POST', {}, f.adminToken)).status, 401);
  assert.equal((await f.request(path, 'POST', { adminPassword: 'wrong' }, f.adminToken)).status, 401);
  const response = await f.request(path, 'POST', { adminPassword: f.adminPassword }, f.adminToken);
  assert.equal(response.status, 200); assert.equal((await response.json()).configured, false);
  assert.equal((await f.request('/api/admin/chain-alerts/connect', 'POST', { adminPassword: f.adminPassword, chatId: 'attacker' }, f.adminToken)).status, 400);
  assert.equal((await f.request('/api/admin/chain-alerts/status', 'GET', undefined, f.adminToken)).status, 404);
});

test('Telegram holdings enrichment reuses stored market and KRW quote caches without calling an upstream API', async () => {
  const f = await fixture(), now = Date.now();
  f.store.readMarketData = async () => ({ generatedAt: Math.floor(now / 1000), boards: { upbit: [{ symbol: 'ETH', pair: 'ETH/KRW', priceKrw: 2 }] },
    upbitAudit: { referenceAt: new Date(now - 86400000).toISOString(), rows: [[1, 'ETH', '100', '101']] } });
  await f.storage.put('price-difference-quotes-v1:upbit', { observedAt: now, prices: { ETH: 3 } });
  const result = await f.store.readChainAlertExposure([{ exchange: 'upbit', symbol: 'ETH' }]);
  assert.equal(result['upbit:ETH'].quantity, '101'); assert.equal(result['upbit:ETH'].valueKrw, 303);
  assert.equal(result['upbit:ETH'].priceAt, now);
});

test('saved current-report B corrections supply both alert valuations and an atomic queue revision; A-only and older edits do not', async () => {
  const f = await fixture(), now = Date.now();
  const reports = ['202610', '202607'].map((month, index) => ({ reportId: 'upbit_asset_report_' + month,
    referenceAt: new Date(now - (index + 1) * 86400000).toISOString(), rows: [[1, 'ETH', '100', '101', '101%']] }));
  f.store.readMarketData = async () => ({ generatedAt: now / 1000, boards: { upbit: [{ symbol: 'ETH', pair: 'ETH/KRW', priceKrw: 2 }] }, upbitAuditReports: reports });
  await f.storage.put('price-difference-quotes-v1:upbit', { observedAt: now, prices: { ETH: 3 } });
  await f.storage.put('chain-alert-config-v1', { id: 'synthetic-config', nativeEnabled: true, enabled: false, alertFormatVersion: 8 });
  const body = { reportId: reports[0].reportId, symbol: 'ETH', expectedRevision: '', ledgerQuantity: '5', blockchainQuantity: '101' };
  const aOnly = await f.request('/api/audit-adjustments', 'PUT', body, f.adminToken); assert.equal(aOnly.status, 200);
  assert.equal((await f.storage.get('chain-alert-config-v1')).exposureRevision, undefined);
  const saved = await (await f.request('/api/audit-adjustments', 'PUT', { ...body, expectedRevision: (await aOnly.json()).adjustment.revision, blockchainQuantity: '5.7' }, f.adminToken)).json();
  const config = await f.storage.get('chain-alert-config-v1'); assert.ok(config.exposureRevision);
  const value = (await f.store.readChainAlertExposure([{ exchange: 'upbit', symbol: 'ETH' }]))['upbit:ETH'];
  assert.equal(value.quantity, '5.7'); assert.equal(value.valueKrw, 17.1); assert.equal(value.quantityModified, true);
  assert.equal((await f.request('/api/audit-adjustments', 'PUT', { ...body, reportId: reports[1].reportId, blockchainQuantity: '999' }, f.adminToken)).status, 200);
  assert.equal((await f.storage.get('chain-alert-config-v1')).exposureRevision, config.exposureRevision);
  assert.equal((await f.store.readChainAlertExposure([{ exchange: 'upbit', symbol: 'ETH' }]))['upbit:ETH'].quantity, '5.7');
  assert.equal((await f.request('/api/audit-adjustments', 'PUT', { ...body, expectedRevision: saved.adjustment.revision, ledgerQuantity: null, blockchainQuantity: null }, f.adminToken)).status, 200);
  assert.equal((await f.store.readChainAlertExposure([{ exchange: 'upbit', symbol: 'ETH' }]))['upbit:ETH'].quantity, '101');
  const list = f.storage.list.bind(f.storage);
  f.storage.list = async options => { if (options.prefix.startsWith('audit-adjustment-v1:')) throw Error('synthetic correction read failure'); return list(options); };
  await assert.rejects(() => f.store.readChainAlertExposure([{ exchange: 'upbit', symbol: 'ETH' }]), /correction read failure/);
  assert.equal(reports[0].rows[0][3], '101');
});

test('member login commits recheck current membership, credentials and permissions after password verification', async () => {
  for (const action of ['revoke', 'board-revoke', 'board-write-revoke', 'delete', 'password-change', 'unrelated-signup']) {
    const f = await fixture({ write: true }), password = 'MemberAudit123';
    Object.assign(f.member, await createMemberPasswordCredentials(password));
    await f.storage.put('site-members-v1', [f.member]);
    const read = f.store.readMembers.bind(f.store);
    let started, release, first = true;
    const ready = new Promise(resolve => { started = resolve; }), gate = new Promise(resolve => { release = resolve; });
    f.store.readMembers = async storage => {
      const result = await read(storage);
      if (!storage && first) { first = false; started(); await gate; }
      return result;
    };
    const login = f.request('/api/login/member/password', 'POST', { email: f.member.email, password }, '');
    await ready;
    if (action === 'password-change') {
      const credentials = await createMemberPasswordCredentials('ChangedPassword123');
      await f.store.mutateMembers(members => { Object.assign(members[0], credentials); members[0].authVersion++; return {}; });
    } else if (action === 'unrelated-signup') {
      assert.equal((await f.request('/api/signup/request', 'POST', { email: 'new@example.com', password: 'AnotherPassword123' }, '')).status, 200);
    } else assert.equal((await f.request('/api/admin/members/' + action, 'POST', { memberId: f.member.id, adminPassword: f.adminPassword }, f.adminToken)).status, 200);
    release();
    const response = await login, members = await f.storage.get('site-members-v1');
    if (['revoke', 'delete', 'password-change'].includes(action)) {
      assert.equal(response.status, 401, action);
      assert.equal((await f.request('/api/market-data')).status, 401, 'old session cannot recover revoked membership or credentials');
    } else {
      assert.equal(response.status, 200, action);
      const claims = await response.json();
      if (action === 'board-revoke') { assert.equal(claims.boardReadApproved, false); assert.equal(claims.boardWriteApproved, false); }
      if (action === 'board-write-revoke') { assert.equal(claims.boardReadApproved, true); assert.equal(claims.boardWriteApproved, false); }
      if (action === 'unrelated-signup') assert.ok(members.some(member => member.email === 'new@example.com'));
    }
    if (action === 'revoke') assert.equal(members[0].status, 'revoked');
    if (action === 'delete') assert.equal(members.length, 0);
    if (action === 'password-change') assert.equal(await verifyMemberPassword('ChangedPassword123', members[0]), true);
  }
});

test('concurrent administrator member changes cannot restore another revoked account', async () => {
  const f = await fixture();
  const second = { ...f.member, id: crypto.randomUUID(), email: 'other@example.com' };
  await f.storage.put('site-members-v1', [f.member, second]);
  const responses = await Promise.all([f.member, second].map(member => f.request('/api/admin/members/revoke', 'POST', { memberId: member.id, adminPassword: f.adminPassword }, f.adminToken)));
  assert.ok(responses.every(response => response.status === 200));
  assert.ok((await f.storage.get('site-members-v1')).every(member => member.status === 'revoked'));
});

test('email login, signup and password reset codes are single-use under concurrent verification and have atomic attempt limits', async () => {
  for (const purpose of ['login', 'signup', 'password-reset']) {
    const f = await fixture();
    Object.assign(f.env, { RESEND_API_KEY: 'test-unused', OTP_EMAIL_TO: 'owner@example.com', OTP_EMAIL_FROM: 'Login <login@example.com>' });
    const call = body => {
      const request = new Request('https://worker.example/api/audit-code', { method: 'POST', body: JSON.stringify(body) });
      return purpose === 'login' ? f.store.handleEmailOtpVerify(request)
        : purpose === 'signup' ? f.store.handleSignupOtpVerify(request) : f.store.handleMemberPasswordResetConfirm(request);
    };
    const seed = async () => {
      const requestId = crypto.randomUUID(), code = '123456';
      const prefix = purpose === 'password-reset' ? 'member-password-reset:' : 'email-login-otp:';
      const currentKey = await getEmailOtpCurrentKey(f.member.email, purpose);
      await f.storage.put(prefix + requestId, { purpose, role: 'admin', subject: 'owner', ownerAccount: true,
        memberId: f.member.id, email: f.member.email, expiresAt: Date.now() + 60000, attempts: 0, currentKey,
        codeHash: await getEmailOtpHash(requestId, code, f.env) });
      await f.storage.put(currentKey, requestId);
      return { requestId, code, prefix, currentKey, password: 'SignupAudit123', newPassword: 'ResetAudit123' };
    };
    const first = await seed();
    const responses = await Promise.all(Array.from({ length: 8 }, () => call(first)));
    assert.equal(responses.filter(response => response.status === 200).length, 1, purpose);
    assert.equal(await f.storage.get(first.prefix + first.requestId), undefined);
    assert.equal(await f.storage.get(first.currentKey), undefined);
    const second = await seed();
    const rejected = await Promise.all(Array.from({ length: 8 }, () => call({ ...second, code: '000000' })));
    assert.ok(rejected.every(response => response.status === 401));
    const bodies = await Promise.all(rejected.map(response => response.json()));
    assert.deepEqual(bodies.filter(body => body.remainingAttempts).map(body => body.remainingAttempts).sort(), [1, 2, 3, 4]);
    assert.equal((await call(second)).status, 401, 'correct code cannot revive an exhausted challenge');
    const third = await seed();
    const newer = crypto.randomUUID(); await f.storage.put(third.currentKey, newer);
    assert.equal((await call(third)).status, 401, 'a replaced code cannot authenticate');
    assert.equal(await f.storage.get(third.currentKey), newer, 'rejecting the old code cannot delete the new one');
  }
});

test('concurrent email-code requests reserve their shared cooldown before contacting the provider', async () => {
  const previousFetch = globalThis.fetch;
  try {
    for (const purpose of ['login', 'signup', 'password-reset']) {
      const f = await fixture();
      Object.assign(f.env, { RESEND_API_KEY: 'test-unused', OTP_EMAIL_TO: 'owner@example.com', OTP_EMAIL_FROM: 'Login <login@example.com>' });
      let calls = 0;
      globalThis.fetch = async url => { assert.equal(url, 'https://api.resend.com/emails'); calls++; return Response.json({ id: 'test-delivery' }); };
      const email = purpose === 'login' ? 'owner@example.com' : purpose === 'signup' ? 'new@example.com' : f.member.email;
      const responses = await Promise.all(Array.from({ length: 8 }, () => {
        const request = new Request('https://worker.example/api/audit-send', { method: 'POST', body: JSON.stringify({ email }) });
        return purpose === 'login' ? f.store.handleEmailOtpRequest(request)
          : purpose === 'signup' ? f.store.handleSignupOtpRequest(request) : f.store.handleMemberPasswordResetRequest(request);
      }));
      assert.equal(responses.filter(response => response.status === 200).length, 1, purpose);
      assert.equal(responses.filter(response => response.status === 429).length, 7, purpose);
      assert.equal(calls, 1, purpose);
    }
  } finally { globalThis.fetch = previousFetch; }
});

test('password reset cannot restore a revoked member while deriving new credentials', async () => {
  const f = await fixture(), requestId = crypto.randomUUID(), code = '123456';
  await f.storage.put('member-password-reset:' + requestId, { memberId: f.member.id, email: f.member.email,
    expiresAt: Date.now() + 60000, attempts: 0, codeHash: await getEmailOtpHash(requestId, code, f.env) });
  const consume = f.store.consumeEmailOtp.bind(f.store);
  let started, release;
  const ready = new Promise(resolve => { started = resolve; }), gate = new Promise(resolve => { release = resolve; });
  f.store.consumeEmailOtp = async (...args) => { const result = await consume(...args); started(); await gate; return result; };
  const pending = f.request('/api/member/password/reset/confirm', 'POST', { requestId, code, newPassword: 'ChangedAudit123' }, '');
  await ready;
  assert.equal((await f.request('/api/admin/members/revoke', 'POST', { memberId: f.member.id, adminPassword: f.adminPassword }, f.adminToken)).status, 200);
  release();
  assert.equal((await pending).status, 401);
  assert.equal((await f.storage.get('site-members-v1'))[0].status, 'revoked');
});

test("scoped snapshots retain comparison identity while excluding unrelated datasets and private history", async () => {
  const f = await fixture();
  const payload = { generatedAt: 100, boards: { upbit: [{ symbol: "BTC", priceKrw: 100, circulatingSupply: 2 }] },
    coinInfo: { BTC: { englishName: "Bitcoin", koreanName: "비트코인", sources: { bithumb: {
      description: "INTRODUCTION".repeat(40000), explorer: "https://etherscan.io/token/0x1111111111111111111111111111111111111111" } }, listings: {} } },
    futures: { binance: [{ symbol: "BTC", pad: "FUTURES".repeat(30000) }] },
    marketWalletNetworks: { upbit: { checkedAt: 100, assets: { BTC: { identity: 'BTC/KRW|Bitcoin||', names: ['Bitcoin'] } } } },
    futuresListings: { binance: { version: 2, quoteAsset: "USDT", links: { BTC: "https://www.binance.com/en/futures/BTCUSDT" }, observedAt: 100, assets: { BTC: ["Bitcoin"] }, bases: ["BTC"], checkedAt: 101 } },
    defillamaRankings: { categories: { tvl: [{ pad: "RANKING".repeat(30000) }] } },
    upbitAudit: { rows: [[1, "BTC", "100", "101"]] }, refreshHealth: { history: [{ private: "private incident" }], state: "healthy" } };
  await f.store.writeMarketData(new Request("https://worker.example/api/market-data", { method: "POST", body: JSON.stringify(payload) }));
  const full = await (await f.request("/api/market-data")).text();
  const scopedText = await (await f.request("/api/market-data?scope=market&includePrivate=1")).text();
  const scoped = JSON.parse(scopedText);
  assert.ok(scopedText.length < full.length * 0.1);
  assert.equal(scoped.dataScope, "market");
  assert.deepEqual(scoped.boards.upbit, payload.boards.upbit);
  assert.deepEqual(scoped.marketWalletNetworks, payload.marketWalletNetworks, 'wallet networks are delivered without loading audit reports');
  assert.equal(scoped.coinInfo.BTC.sources.bithumb.explorer, payload.coinInfo.BTC.sources.bithumb.explorer);
  assert.equal(scoped.coinInfo.BTC.identityOnly, true);
  assert.doesNotMatch(scopedText, /INTRODUCTION|FUTURES|RANKING|private incident/);
  assert.equal(scoped.futures, undefined);
  assert.deepEqual(scoped.futuresListings, { binance: { version: 2, quoteAsset: "USDT", links: payload.futuresListings.binance.links, observedAt: 100, assets: { BTC: ["Bitcoin"] } } }, 'market scope preserves the verified quote and market links, not catalog internals or price rows');
  assert.equal(scoped.upbitAudit, undefined);
  const delivery = await (await f.store.probeComparisonSource('delivery')).json();
  assert.equal(delivery.deliveryVersion, 1);
  assert.equal(delivery.coinRetentionVersion, 2);
  assert.equal(delivery.coinContentIndexVersion, 1);
  assert.equal(delivery.securityVersion, 1);
  assert.equal(delivery.coinContentRead.pageItems, 0);
  assert.equal(delivery.coinContentRead.detailRowsRead, 0);
  assert.equal(delivery.coinNewsLimit, 500);
  assert.equal(delivery.telegramIssueLimit, 100);
  assert.equal(delivery.manualIssueCountLimit, null);
  assert.ok(delivery.marketBytes < delivery.publicFullBytes * 0.1);
  assert.doesNotMatch(JSON.stringify(delivery), /INTRODUCTION|private incident|description/);
  const delta = await (await f.request('/api/market-data?scope=futures&baseSince=100')).json();
  assert.equal(delta.sectionOnly, true);
  assert.equal(delta.boards, undefined);
  assert.deepEqual(delta.futures.binance, payload.futures.binance);
  const newerBase = await (await f.request('/api/market-data?scope=futures&baseSince=99')).json();
  assert.equal(newerBase.sectionOnly, undefined, 'a stale base must receive its complete shared sections again');
  assert.deepEqual(newerBase.boards.upbit, payload.boards.upbit);
  for (const [scope, key] of [["futures", "futures"], ["ranking", "defillamaRankings"], ["audit", "upbitAudit"], ["search", "coinInfo"]]) {
    const result = await (await f.request(`/api/market-data?scope=${scope}`)).json();
    assert.deepEqual(result[key], key === "futures" ? { binance: payload.futures.binance, coinbase: [], bybit: [] } : payload[key]);
  }
  assert.equal((await f.request("/api/market-data?scope=market", "GET", undefined, "")).status, 401);
  assert.equal((await f.request("/api/coin-info?symbol=BTC", "GET", undefined, "")).status, 401);
  const info = await (await f.request("/api/coin-info?symbol=BTC")).json();
  assert.deepEqual(info, { symbol: "BTC", generatedAt: 100, info: payload.coinInfo.BTC });
  assert.equal((await f.request("/api/coin-info?symbol=..%2fsecret")).status, 400);
  assert.equal((await (await f.request("/api/coin-info?symbol=UNKNOWN")).json()).info, null);
});

test("market reads coalesce and reuse one decoded generation, including same-generation publication retries", async () => {
  const f = await fixture();
  const publish = marker => f.store.writeMarketData(new Request("https://worker.example/api/market-data", {
    method: "POST", body: JSON.stringify({ generatedAt: 100, boards: {}, marker, pad: marker.repeat(600000) }) }));
  await publish("A");
  const get = MemoryStorage.prototype.get;
  let chunks = 0;
  MemoryStorage.prototype.get = async function(key) { if (key.startsWith("market-data-v1:chunk:")) chunks++; return get.call(this, key); };
  try {
    const result = await Promise.all(Array.from({ length: 6 }, () => f.store.readMarketData()));
    assert.ok(result.every(value => value.marker === "A"));
    const reads = chunks;
    assert.ok(reads > 0);
    await f.store.readMarketData();
    assert.equal(chunks, reads, "cache hits check revision metadata without decoding chunks again");
    await publish("B");
    assert.equal((await f.store.readMarketData()).marker, "B");
    assert.ok(chunks > reads);
  } finally { MemoryStorage.prototype.get = get; }
});

test("API responses do not wait for usage accounting and queued recordings preserve every response", async () => {
  const f = await fixture();
  const pending = [], sizes = [];
  let release;
  const held = new Promise(resolve => { release = resolve; });
  f.store.state.waitUntil = promise => pending.push(promise);
  f.store.recordServerTransfer = async (_kind, bytes) => { await held; sizes.push(bytes); };
  const respond = bytes => BoardStore.prototype.recordApiResponse.call(f.store, new Response("ok", { headers: { "X-Response-Bytes": String(bytes) } }));
  const result = await Promise.race([Promise.all([respond(10), respond(20)]), new Promise(resolve => setTimeout(() => resolve(null), 50))]);
  assert.ok(result, "response delivery must not wait for the held statistics write");
  assert.equal(sizes.length, 0);
  release();
  await Promise.all(pending);
  assert.deepEqual(sizes, [10, 20]);
});

test("market publication cannot expose mixed chunks to a concurrent reader", async () => {
  const f = await fixture();
  const snapshot = (generatedAt, fill) => ({ generatedAt, boards: {}, marker: fill, padding: fill.repeat(600000), tail: fill });
  const publish = payload => f.store.writeMarketData(new Request("https://worker.example/api/market-data", { method: "POST", body: JSON.stringify(payload) }));
  await publish(snapshot(100, "A"));
  const put = MemoryStorage.prototype.put;
  let release, reached;
  const paused = new Promise(resolve => { reached = resolve; });
  const gate = new Promise(resolve => { release = resolve; });
  MemoryStorage.prototype.put = async function(key, value) {
    await put.call(this, key, value);
    if (key === "market-data-v1:chunk:0" && String(value).includes('"generatedAt":200')) { reached(); await gate; }
  };
  let writing, reading;
  try {
    writing = publish(snapshot(200, "B"));
    await paused;
    reading = f.store.readMarketData();
    await new Promise(resolve => setTimeout(resolve, 5));
    release();
    await writing;
    const during = await reading;
    assert.ok(during, "an in-progress publish must not turn a valid snapshot into missing data");
    const expected = during.generatedAt === 100 ? "A" : "B";
    assert.equal(during.marker, expected);
    assert.equal(during.tail, expected, "metadata and every chunk must belong to the same generation");
    assert.equal(during.padding, expected.repeat(600000));
  } finally { release(); MemoryStorage.prototype.put = put; await Promise.allSettled([writing, reading]); }
});

test("failed market publication rolls back and older retries cannot overwrite a newer generation", async () => {
  const f = await fixture();
  const publish = (generatedAt, fill) => f.store.writeMarketData(new Request("https://worker.example/api/market-data", {
    method: "POST", body: JSON.stringify({ generatedAt, boards: {}, marker: fill, padding: fill.repeat(600000), tail: fill }),
  }));
  await publish(200, "A");
  const put = MemoryStorage.prototype.put;
  MemoryStorage.prototype.put = async function(key, value) {
    if (key === "market-data-v1:chunk:1") throw new Error("injected write failure");
    return put.call(this, key, value);
  };
  try { await assert.rejects(publish(300, "B"), /injected write failure/); }
  finally { MemoryStorage.prototype.put = put; }
  const retained = await f.store.readMarketData();
  assert.equal(retained.generatedAt, 200);
  assert.equal(retained.marker, "A", "a failed publication cannot leave its first chunk live");
  assert.equal(retained.tail, "A");
  assert.equal((await publish(100, "C")).status, 409);
  assert.equal((await f.store.readMarketData()).generatedAt, 200);
  assert.equal((await publish(200, "A")).status, 200, "retrying the same generation remains supported");
});

test("coin issues require active login, fresh administrator password and isolate assets", async () => {
  const f = await fixture({ write: true });
  const list = "/api/coin-issues?asset=SKY%3Askyprotocol";
  assert.equal((await f.request(list, "GET", undefined, "")).status, 401);
  const response = await f.request(list);
  assert.equal(response.status, 200);
  assert.match(response.headers.get("Cache-Control"), /no-store/);
  const payload = await response.json();
  assert.equal(payload.total, 1);
  assert.equal(payload.items[0].body, undefined, "summary metadata stays separate from bounded included bodies");
  const seed = (await (await f.request("/api/coin-issues/sky-initial-issue?asset=SKY:sky")).json()).post;
  assert.match(seed.body, /스테이블코인을 1000억원/);
  assert.match(seed.body, /한국 투자자들은 그냥 떨어지는 코인 저점/);
  assert.equal((await f.request("/api/coin-issues/sky-initial-issue?asset=SKY:otherasset")).status, 404);
  const id = crypto.randomUUID();
  const body = { id, title: "An issue", body: "<script>alert(1)</script>\nplain text", adminPassword: f.adminPassword };
  assert.equal((await f.request(list, "POST", body)).status, 403, "posting approval is not issue-admin permission");
  assert.equal((await f.request(list, "POST", { ...body, adminPassword: "" }, f.adminToken)).status, 401);
  assert.equal((await f.request(list, "POST", { ...body, adminPassword: "wrong" }, f.adminToken)).status, 401);
  const created = (await (await f.request(list, "POST", body, f.adminToken)).json()).post;
  assert.equal(created.body, body.body);
  assert.equal(created.adminPassword, undefined);
  assert.equal(created.revision, 1);
  await f.request(list, "POST", body, f.adminToken);
  assert.equal((await (await f.request(list)).json()).total, 2, "retrying one create does not duplicate it");
  const path = "/api/coin-issues/" + id + "?asset=SKY:skyprotocol";
  const edited = (await (await f.request(path, "PUT", { ...body, title: "Updated", revision: 1 }, f.adminToken)).json()).post;
  assert.equal(edited.revision, 2);
  assert.equal((await f.request(path, "PUT", { ...body, revision: 1 }, f.adminToken)).status, 409);
  assert.equal((await f.request(path, "DELETE", { adminPassword: f.adminPassword, revision: 1 }, f.adminToken)).status, 409);
  assert.equal((await f.request(path, "DELETE", { adminPassword: f.adminPassword, revision: 2 }, f.adminToken)).status, 200);
  assert.equal((await f.request(path)).status, 404);
  assert.equal((await f.request(list, "POST", { ...body, id: crypto.randomUUID(), body: "x".repeat(20001) }, f.adminToken)).status, 400);
  assert.equal((await f.request("/api/coin-issues?asset=..%2Fpasswords")).status, 400);
  assert.equal((await f.storage.get("free-board-posts")).length, 1, "ordinary board data is untouched");
});

test("coin content separates news and issues before pagination without moving or deleting records", async () => {
  const f = await fixture();
  f.store.syncCoinNewsSafely = async () => ({ ok: true });
  const base = '/api/coin-issues?asset=BTC:bitcoin';
  const id = crypto.randomUUID();
  assert.equal((await f.request(base, 'POST', { id, title: 'Manual issue', body: 'Manual body', source: 'coinness', adminPassword: f.adminPassword }, f.adminToken)).status, 201);
  const automatic = Array.from({ length: 12 }, (_, i) => ({ id: `coinness-${100 + i}`, title: `News ${i}`, body: `Summary ${i}`,
    source: 'coinness', sourceUrl: `https://coinness.com/news/${100 + i}`, revision: 1, createdAt: Date.now() + i, updatedAt: Date.now() + i }));
  await f.storage.put('coin-issues:auto:BTC:bitcoin', automatic);
  f.store.syncCoinAutomaticIndex('BTC:bitcoin', [], automatic);
  const news = await (await f.request(base + '&section=news')).json();
  assert.equal(news.section, 'news');
  assert.equal(news.total, 12);
  assert.equal(news.items.length, 10);
  assert.ok(news.items.every(post => post.source === 'coinness' && post.section === 'news'));
  assert.ok(news.includedPosts.every(post => post.source === 'coinness'));
  assert.equal((await (await f.request(base + '&section=news&page=2')).json()).items.length, 2);
  const issues = await (await f.request(base + '&section=issues')).json();
  assert.equal(issues.total, 1);
  assert.equal(issues.items[0].id, id);
  assert.equal(issues.items[0].section, 'issues', 'manual source claims cannot turn an administrator post into automatic news');
  assert.equal((await f.request(`/api/coin-issues/${automatic[0].id}?asset=BTC:bitcoin&section=issues`)).status, 404);
  assert.equal((await f.request(`/api/coin-issues/${id}?asset=BTC:bitcoin&section=news`)).status, 404);
  assert.equal((await (await f.request(base)).json()).total, 13, 'legacy clients retain the combined list during deployment');
  assert.equal((await f.request(base + '&section=invalid')).status, 400);
  assert.equal((await f.request(base + '&section=news', 'GET', undefined, '')).status, 401);
  assert.equal((await f.storage.get('coin-issues:auto:BTC:bitcoin')).length, 12);
});

test("coin issue seed stays deleted and durable records are included in backup data", async () => {
  const f = await fixture();
  await f.request("/api/coin-issues?asset=SKY:skyprotocol");
  const records = await f.store.readCoinIssuesForBackup();
  assert.equal(Object.keys(records).length, 2);
  assert.match(records["coin-issues:post:SKY:skyprotocol:sky-initial-issue"].body, /Sky protocol/);
  assert.equal((await f.request("/api/coin-issues/sky-initial-issue?asset=SKY:skyprotocol", "DELETE",
    { adminPassword: f.adminPassword, revision: 1 }, f.adminToken)).status, 200);
  assert.equal((await (await f.request("/api/coin-issues?asset=SKY:skyprotocol")).json()).total, 0);
  assert.equal((await (await f.request("/api/coin-issues?asset=BTC:bitcoin")).json()).total, 0);
  assert.deepEqual(Object.keys(await f.store.readCoinIssuesForBackup()), ["coin-issues:index:SKY:skyprotocol"]);
});

test("coin issue concurrent writes preserve pagination and reject retired sessions", async () => {
  const f = await fixture();
  const path = "/api/coin-issues?asset=BTC:bitcoin";
  const writes = await Promise.all(Array.from({ length: 11 }, (_, i) =>
    f.request(path, "POST", { id: crypto.randomUUID(), title: "Issue " + i,
      body: "Text", adminPassword: f.adminPassword }, f.adminToken)));
  assert.ok(writes.every(response => response.status === 201));
  assert.equal((await (await f.request(path)).json()).items.length, 10);
  assert.equal((await (await f.request(path + "&page=2")).json()).items.length, 1);
  f.store.getActiveSessionClaims = async () => null;
  assert.equal((await f.request(path)).status, 401);
  assert.equal((await f.store.handleCoinIssues(new Request("https://worker.example" + path), new URL("https://worker.example" + path))).status, 401);
});

test('manual coin issues have no count quota and every page beyond twenty remains readable, editable and backed up', async () => {
  const f = await fixture(), base = '/api/coin-issues?asset=BTC:bitcoin&section=issues', ids = [];
  for (let i = 0; i < 205; i++) {
    const id = crypto.randomUUID(); ids.push(id);
    const response = await f.request(base, 'POST', { id, title: 'Manual ' + i, body: 'Keep manual text ' + i, adminPassword: f.adminPassword }, f.adminToken);
    assert.equal(response.status, 201, 'manual creation must still work after one hundred posts');
  }
  const seen = new Set();
  for (let page = 1; page <= 21; page++) {
    const payload = await (await f.request(base + '&page=' + page)).json();
    assert.equal(payload.total, 205); assert.equal(payload.page, page);
    assert.equal(payload.items.length, page === 21 ? 5 : 10);
    for (const post of payload.items) { assert.ok(!seen.has(post.id)); seen.add(post.id); }
    assert.ok(payload.includedPosts.reduce((sum, post) => sum + Buffer.byteLength(JSON.stringify(post)), 0) <= 24 * 1024);
  }
  assert.deepEqual(seen, new Set(ids));
  const beyond = await (await f.request(base + '&page=999999')).json();
  assert.equal(beyond.page, 21); assert.equal(beyond.items.length, 5);
  const first = '/api/coin-issues/' + ids[0] + '?asset=BTC:bitcoin&section=issues';
  assert.equal((await (await f.request(first)).json()).post.body, 'Keep manual text 0');
  assert.equal((await f.request(first, 'PUT', { title: 'Edited old manual', body: 'Preserved edit', revision: 1, adminPassword: f.adminPassword }, f.adminToken)).status, 200);
  assert.equal((await f.request(first, 'DELETE', { revision: 2, adminPassword: f.adminPassword }, f.adminToken)).status, 200);
  const last = await (await f.request(base + '&page=21')).json();
  assert.equal(last.total, 204); assert.equal(last.items.length, 4);
  assert.equal((await f.store.readCoinIssuesForBackup())['coin-issues:index:BTC:bitcoin'].length, 204);
  const hidden = await f.request(base, 'GET', undefined, ''); assert.equal(hidden.status, 401);
});

test("issue lists include only bounded current-page bodies; oversized posts remain available on demand", async () => {
  const f = await fixture();
  const path = "/api/coin-issues?asset=BTC:bitcoin";
  const ids = [];
  for (let i = 0; i < 12; i++) {
    const id = crypto.randomUUID(); ids.push(id);
    const body = i === 11 ? "큰 본문".repeat(3000) : '"'.repeat(3000);
    assert.equal((await f.request(path, "POST", { id, title: "Issue " + i, body, adminPassword: f.adminPassword }, f.adminToken)).status, 201);
  }
  const response = await f.request(path), list = await response.json();
  assert.match(response.headers.get("Cache-Control"), /no-store/);
  assert.equal(list.items.length, 10);
  assert.ok(list.includedPosts.length > 0 && list.includedPosts.length < 10);
  const bytes = list.includedPosts.map(post => new TextEncoder().encode(JSON.stringify(post)).byteLength);
  assert.ok(bytes.every(value => value <= 8 * 1024));
  assert.ok(bytes.reduce((sum, value) => sum + value, 0) <= 24 * 1024, "budget counts serialized UTF-8 bytes, including escaping");
  assert.ok(list.includedPosts.every(post => list.items.some(item => item.id === post.id && item.revision === post.revision)));
  assert.ok(list.includedPosts.every(post => post.id !== ids[11]));
  assert.ok(list.items.every(post => post.body === undefined));
  const full = await (await f.request("/api/coin-issues/" + ids[11] + "?asset=BTC:bitcoin")).json();
  assert.equal(full.post.body, "큰 본문".repeat(3000));
  const second = await (await f.request(path + "&page=2")).json();
  assert.equal(second.items.length, 2);
  assert.ok(second.includedPosts.every(post => !list.items.some(item => item.id === post.id)));
  assert.equal((await f.request(path, "GET", undefined, "")).status, 401);
});

test("article reads and initialized lists do not wait for news indexing", async () => {
  const f = await fixture();
  await f.request("/api/coin-issues?asset=SKY:skyprotocol");
  let release, calls = 0;
  const background = new Promise(resolve => { release = resolve; });
  f.store.syncCoinNewsSafely = () => { calls++; return background; };
  const tasks = [];
  f.store.state.waitUntil = task => tasks.push(task);
  await f.storage.put("coin-issues:auto-sync", { newsAt: 1, marketAt: 1 });
  let timer;
  try {
    const results = await Promise.race([
      Promise.all([f.request("/api/coin-issues/sky-initial-issue?asset=SKY:skyprotocol"),
        f.request("/api/coin-issues?asset=SKY:skyprotocol")]),
      new Promise((_, reject) => { timer = setTimeout(() => reject(new Error("reads waited for indexing")), 1000); }),
    ]);
    assert.ok(results.every(response => response.status === 200));
    assert.equal(calls, 0, "visitor reads never schedule source indexing");
    assert.equal(tasks.length, 0);
  } finally { clearTimeout(timer); release({ ok: true }); await Promise.all(tasks); }
});

test('coin SQL projection migrates once, reads only the requested page and survives restart or canonical backup restore', async () => {
  const f = await fixture(), asset = 'BTC:bitcoin', now = Date.now();
  const automatic = Array.from({ length: 600 }, (_, i) => ({ id: (i < 500 ? 'coinness-' : 'telegram-') + i,
    title: 'Article ' + i, body: 'x'.repeat(2000), source: i < 500 ? 'coinness' : 'telegram',
    sourceUrl: i < 500 ? 'https://coinness.com/news/' + i : 'https://t.me/BChoSN/' + i,
    createdAt: now - i, updatedAt: now - i, revision: 1 }));
  const manual = Array.from({ length: 240 }, (_, i) => ({ id: crypto.randomUUID(), title: 'Manual ' + i,
    createdAt: now - i, updatedAt: now - i, revision: 1 }));
  await f.storage.put('coin-issues:auto:' + asset, automatic);
  await f.storage.put('coin-issues:index:' + asset, manual);
  for (const summary of manual) await f.storage.put('coin-issues:post:' + asset + ':' + summary.id, { ...summary, body: 'Keep me' });
  const backup = await f.store.readCoinIssuesForBackup();
  await Promise.all([f.store.ensureCoinContentAsset(asset), f.store.ensureCoinContentAsset(asset)]);
  assert.equal(f.storage.shared.queries.filter(q => q.query.startsWith('INSERT INTO coin_content_assets')).length, 1);
  assert.deepEqual(await f.store.readCoinIssuesForBackup(), backup, 'indexing never rewrites canonical or backup records');
  const plan = f.storage.shared.db.prepare('EXPLAIN QUERY PLAN SELECT summary_json, post_json FROM coin_content_entries WHERE asset = ? AND section = ? ORDER BY created_at DESC, id ASC LIMIT 10 OFFSET ?').all(asset, 'news', 0);
  assert.match(JSON.stringify(plan), /coin_content_page/);
  assert.doesNotMatch(JSON.stringify(plan), /TEMP B-TREE/);
  const get = MemoryStorage.prototype.get, reads = [];
  MemoryStorage.prototype.get = async function(key) { reads.push(key); return get.call(this, key); };
  try {
    const restarted = new BoardStore({ storage: f.storage }, f.env);
    const first = await restarted.readCoinContentPage(asset, 'news', 1);
    assert.equal(first.total, 500); assert.equal(first.records.length, 10);
    assert.equal(JSON.parse(first.records[0].summary_json).id, 'coinness-0');
    const last = await restarted.readCoinContentPage(asset, 'news', 50);
    assert.equal(last.records.length, 10); assert.equal(JSON.parse(last.records.at(-1).summary_json).id, 'coinness-499');
    assert.equal((await restarted.readCoinContentPage(asset, 'issues', 1)).total, 340);
    assert.equal((await restarted.readCoinAutomaticPost(asset, 'coinness-300')).body, automatic[300].body);
    assert.deepEqual(reads, [], 'warm page/detail reads never deserialize complete KV arrays');
    assert.ok(Buffer.byteLength(JSON.stringify(first.records)) < Buffer.byteLength(JSON.stringify(automatic)) / 20);
  } finally { MemoryStorage.prototype.get = get; }
  const restoredStorage = new MemoryStorage();
  for (const [key, value] of Object.entries(backup)) await restoredStorage.put(key, value);
  const restored = new BoardStore({ storage: restoredStorage }, f.env);
  assert.equal((await restored.readCoinContentPage(asset, 'all', 1)).total, 840);
  assert.deepEqual(await restored.readCoinIssuesForBackup(), backup);
  const denied = await fixture();
  assert.equal((await denied.request('/api/coin-issues?asset=BTC:bitcoin', 'GET', undefined, '')).status, 401);
  assert.equal(denied.storage.shared.queries.length, 0, 'authorization precedes migration and SQL access');
  assert.equal((await (await denied.request('/api/coin-issues?asset=UNKNOWN:unknown')).json()).total, 0);
  assert.equal(denied.storage.shared.db.prepare('SELECT count(*) AS n FROM coin_content_assets').get().n, 0, 'empty read-only views cannot accumulate persistent asset rows');
  const sky = await fixture();
  await sky.request('/api/coin-issues?asset=SKY:skyprotocol');
  const skyGet = sky.storage.get;
  sky.storage.get = async key => {
    assert.notEqual(key, 'coin-issues:index:SKY:skyprotocol', 'warm SKY reads do not reload its full manual index');
    return skyGet.call(sky.storage, key);
  };
  assert.equal((await sky.request('/api/coin-issues?asset=SKY:skyprotocol')).status, 200);
});

test('coin projection and canonical writes roll back together after manual and automatic SQL failures', async () => {
  const f = await fixture(), asset = 'BTC:bitcoin', path = '/api/coin-issues?asset=' + asset;
  await f.store.ensureCoinContentAsset(asset, true);
  const exec = f.storage.sql.exec;
  f.storage.sql.exec = (query, ...bindings) => {
    if (query.startsWith('UPDATE coin_content_assets')) throw new Error('injected_sql_failure');
    return exec(query, ...bindings);
  };
  const id = crypto.randomUUID();
  await assert.rejects(f.request(path, 'POST', { id, title: 'Rollback', body: 'No partial save', adminPassword: f.adminPassword }, f.adminToken), /injected_sql_failure/);
  assert.equal(await f.storage.get('coin-issues:post:' + asset + ':' + id), undefined);
  assert.equal((await f.store.readCoinContentPage(asset, 'issues', 1)).total, 0);
  const article = { id: 'coinness-1', title: 'News', body: 'Body', source: 'coinness', sourceUrl: 'https://coinness.com/news/1', createdAt: Date.now(), updatedAt: Date.now(), revision: 1 };
  await assert.rejects(f.store.mergeAutomaticCoinIssues('coinness', new Map([[asset, [article]]]), new Set([article.id])), /injected_sql_failure/);
  assert.equal(await f.storage.get('coin-issues:auto:' + asset), undefined);
  assert.equal((await f.store.readCoinContentPage(asset, 'news', 1)).total, 0);
  assert.equal(f.storage.shared.db.prepare('SELECT count(*) AS n FROM coin_content_entries').get().n, 0);
  f.storage.sql.exec = exec;
  assert.equal((await f.request(path, 'POST', { id, title: 'Retry', body: 'Saved once', adminPassword: f.adminPassword }, f.adminToken)).status, 201);
  assert.equal((await f.store.readCoinContentPage(asset, 'issues', 1)).total, 1);
});

test('automatic imports use reverse associations and do not scan unrelated coins after bootstrap', async () => {
  const f = await fixture(), now = Date.now();
  const article = { id: 'coinness-1', title: 'News', body: 'Body', source: 'coinness', sourceUrl: 'https://coinness.com/news/1', createdAt: now, updatedAt: now, revision: 1 };
  for (let i = 0; i < 80; i++) await f.storage.put('coin-issues:auto:UNRELATED' + i + ':token', [{ ...article, id: 'coinness-' + (i + 100) }]);
  await f.store.mergeAutomaticCoinIssues('coinness', new Map([['BTC:bitcoin', [article]]]), new Set([article.id]));
  const list = f.storage.list;
  f.storage.list = async () => { throw new Error('unexpected_full_catalog_scan'); };
  const get = MemoryStorage.prototype.get, reads = [];
  MemoryStorage.prototype.get = async function(key) { reads.push(key); return get.call(this, key); };
  try {
    const result = await f.store.mergeAutomaticCoinIssues('coinness', new Map([['ETH:ethereum', [article]]]), new Set([article.id]));
    assert.deepEqual(result, { affectedAssets: 2, changedAssets: 2 });
    assert.ok(reads.every(key => !key.includes('UNRELATED')));
    assert.equal((await f.store.readCoinContentPage('BTC:bitcoin', 'news', 1)).total, 0);
    assert.equal((await f.store.readCoinContentPage('ETH:ethereum', 'news', 1)).total, 1);
    assert.deepEqual(await f.store.mergeAutomaticCoinIssues('coinness', new Map([['ETH:ethereum', [article]]]), new Set([article.id])), { affectedAssets: 1, changedAssets: 0 });
  } finally { MemoryStorage.prototype.get = get; f.storage.list = list; }
});

async function coinNewsFixture() {
  const f = await fixture();
  await f.store.writeMarketData(new Request("https://worker.example/api/market-data", { method: "POST", body: JSON.stringify({
    generatedAt: Math.floor(Date.now() / 1000),
    boards: { bybit: [{ symbol: "AI", englishName: "Sleepless AI", name: "슬립리스에이아이" }] },
    coinInfo: {
      SKY: { englishName: "Sky", koreanName: "스카이프로토콜" },
      BTC: { englishName: "Bitcoin", koreanName: "비트코인" },
      BCH: { englishName: "Bitcoin Cash", koreanName: "비트코인캐시" },
      ETH: { englishName: "Ethereum", koreanName: "이더리움" },
      AI: { englishName: "Gensyn", koreanName: "젠신" },
      GAS: { englishName: "Gas", koreanName: "가스" },
    },
  }) }));
  const newsAt = Date.now(), published = Math.floor((newsAt - 600000) / 1000);
  const news = (id, headline, assetSymbols = [], summary = "관련 소식 요약") =>
    ({ id, headline, assetSymbols, summary, publishAtTs: published + id, sourceName: "Coinness" });
  const write = async items => {
    await f.store.writeNewsStore({ fetchedAt: ++f.newsAt, seededAt: newsAt, items });
    await f.store.syncCoinNewsSafely();
  };
  f.newsAt = newsAt;
  return { ...f, write, news };
}

test("Coinness tags and unique names attach automatically without ticker or substring collisions", async () => {
  const f = await coinNewsFixture();
  await f.write([
    f.news(1, "SKY 업데이트", ["SKY"]), f.news(2, "AI 산업 투자 확대", ["AI"]),
    f.news(3, "Sleepless AI 파트너십", ["AI"]), f.news(4, "Gensyn 업데이트", ["AI"]),
    f.news(5, "Bitcoin Cash 업데이트"), f.news(6, "비트코인은 수요가 증가, 이더리움도 회복"),
    f.news(7, "가스 가격 상승과 천연가스 투자"), f.news(8, "비트코인캐시의 업데이트"),
  ]);
  const list = async asset => (await (await f.request("/api/coin-issues?asset=" + asset)).json()).items;
  const ids = async asset => (await list(asset)).map(post => post.id);
  assert.ok((await ids("SKY:skyprotocol")).includes("coinness-1"));
  assert.deepEqual(await ids("AI:gensyn"), ["coinness-4"]);
  assert.deepEqual(await ids("AI:sleeplessai"), ["coinness-3"]);
  assert.deepEqual(await ids("BTC:bitcoin"), ["coinness-6"]);
  assert.deepEqual(await ids("BCH:bitcoincash"), ["coinness-8", "coinness-5"]);
  assert.deepEqual(await ids("ETH:ethereum"), ["coinness-6"]);
  assert.deepEqual(await ids("GAS:gas"), []);
  assert.equal((await list("BTC:bitcoin"))[0].body, undefined);
  assert.equal((await list("BTC:bitcoin"))[0].author, "코인니스");
  const post = (await (await f.request("/api/coin-issues/coinness-1?asset=SKY:skyprotocol")).json()).post;
  assert.equal(post.source, "coinness");
  assert.equal(post.sourceUrl, "https://coinness.com/news/1");
  assert.equal(post.body, "관련 소식 요약");
  assert.equal((await f.request("/api/coin-issues/coinness-1?asset=BTC:bitcoin")).status, 404);
});

test("automatic news deduplicates, follows corrections, preserves manual posts and respects administrator deletions", async () => {
  const f = await coinNewsFixture();
  const item = f.news(1, "BTC 소식", ["BTC"]);
  await f.write([item, item]);
  const path = "/api/coin-issues?asset=BTC:bitcoin";
  let list = await (await f.request(path)).json();
  assert.equal(list.total, 1);
  const original = list.items[0];
  await f.write([{ ...item, summary: "수정된 요약" }]);
  list = await (await f.request(path)).json();
  assert.equal(list.items[0].revision, original.revision + 1);
  const single = "/api/coin-issues/coinness-1?asset=BTC:bitcoin";
  assert.equal((await f.request(single, "DELETE", { revision: 1, adminPassword: f.adminPassword }, f.adminToken)).status, 409);
  assert.equal((await f.request(single, "PUT", { revision: 2, adminPassword: f.adminPassword, body: "override" }, f.adminToken)).status, 409);
  assert.equal((await f.request(single, "DELETE", { revision: 2, adminPassword: f.adminPassword })).status, 403);
  assert.equal((await f.request(single, "DELETE", { revision: 2, adminPassword: "" }, f.adminToken)).status, 401);
  assert.equal((await f.request(single, "DELETE", { revision: 2, adminPassword: f.adminPassword }, f.adminToken)).status, 200);
  const manual = { id: crypto.randomUUID(), title: "직접 작성", body: "유지할 메모", adminPassword: f.adminPassword };
  await f.request(path, "POST", manual, f.adminToken);
  await f.write([item, f.news(2, "다음 뉴스", ["BTC"])]);
  list = await (await f.request(path)).json();
  assert.equal(list.total, 2);
  assert.ok(list.items.some(post => post.id === manual.id));
  assert.ok(!list.items.some(post => post.id === "coinness-1"));
  await f.write([item, f.news(2, "관련 자산 정정", ["ETH"])]);
  assert.equal((await (await f.request(path)).json()).total, 1, "corrected asset tags remove obsolete links");
  assert.equal((await (await f.request("/api/coin-issues?asset=ETH:ethereum")).json()).total, 1);
  const backup = await f.store.readCoinIssuesForBackup();
  assert.deepEqual(backup["coin-issues:hidden:BTC:bitcoin"], ["coinness-1"]);
  assert.ok(backup["coin-issues:post:BTC:bitcoin:" + manual.id]);
});

test("automatic news keeps a bounded archive outside manual quota and retries an interrupted sync", async () => {
  const f = await coinNewsFixture();
  await f.write(Array.from({ length: 510 }, (_, index) => f.news(index + 1, "BTC 기사 " + index, ["BTC"])));
  let list = await (await f.request("/api/coin-issues?asset=BTC:bitcoin")).json();
  assert.equal(list.total, 500);
  assert.equal(list.items[0].id, 'coinness-510');
  const last = await (await f.request('/api/coin-issues?asset=BTC:bitcoin&section=news&page=50')).json();
  assert.equal(last.page, 50);
  assert.equal(last.items.length, 10);
  assert.equal(last.items.at(-1).id, 'coinness-11', 'only the ten oldest automatic items were pruned');
  assert.equal(list.items.length, 10);
  await f.write([f.news(511, "새 기사", ["BTC"])]);
  await f.request("/api/coin-issues?asset=BTC:bitcoin");
  assert.equal((await f.storage.get("coin-issues:auto:BTC:bitcoin")).length, 500, "rolling feed pruning does not discard the archive");
  const read = f.store.readMarketData;
  f.store.readMarketData = async () => { throw new Error("temporary storage read failure"); };
  await f.write([f.news(512, "갱신 기사", ["BTC"])]);
  const previousStamp = await f.storage.get("coin-issues:auto-sync");
  list = await (await f.request("/api/coin-issues?asset=BTC:bitcoin")).json();
  assert.equal(list.total, 500);
  assert.equal(list.newsSyncDelayed, true);
  assert.deepEqual(await f.storage.get("coin-issues:auto-sync"), previousStamp, "failed sync cannot be marked complete");
  f.store.readMarketData = read;
  await f.store.syncCoinNewsSafely();
  list = await (await f.request("/api/coin-issues?asset=BTC:bitcoin")).json();
  assert.equal(list.newsSyncDelayed, false);
  assert.equal(list.items[0].id, "coinness-512");
});

test("the news cron ingests official codes without visitor login or exposing an internal route", async () => {
  const f = await coinNewsFixture(), tasks = [];
  f.store.refreshTelegramIssues = async () => ({ ok: true });
  const previous = globalThis.fetch;
  let calls = 0;
  await f.write([]);
  globalThis.fetch = async url => {
    calls++;
    assert.match(String(url), /^https:\/\/api\.coinness\.com\/feed\/v1\/breaking-news\?/);
    return Response.json([{ id: 99, publishAt: new Date(Date.now() - 1000).toISOString(), title: "시장 소식",
      content: "<p>출처의 요약 본문</p>", originCodes: ["BTC", "btc", "invalid/code"], quickOrderCode: "BTC" }]);
  };
  Object.defineProperty(f.env, "BACKUP_BUCKET", { get() { throw new Error("news cron cannot run backups"); } });
  try {
    assert.equal((await f.request("/internal/coin-news-warm", "POST", {}, "")).status, 404);
    await worker.scheduled({ cron: "*/10 * * * *" }, f.env, { waitUntil: task => tasks.push(task) });
    await Promise.all(tasks);
    assert.equal(calls, 1);
    assert.deepEqual((await f.store.readNewsStore()).items[0].assetSymbols, ["BTC"]);
    const list = await (await f.request("/api/coin-issues?asset=BTC:bitcoin")).json();
    assert.equal(list.items[0].id, "coinness-99");
    assert.equal(calls, 1, "opening an issue reads the shared stored feed, not a new network request");
    await worker.scheduled({ cron: "*/10 * * * *" }, f.env, { waitUntil: task => tasks.push(task) });
    await Promise.all(tasks);
    assert.equal(calls, 1, "the shared news cache also coalesces scheduled checks");
  } finally { globalThis.fetch = previous; }
});

test("Telegram fetch uses edge-supported manual redirects and rejects foreign redirects and oversized previews", async () => {
  const f = await fixture(), previous = globalThis.fetch;
  try {
    globalThis.fetch = async (url, options) => {
      assert.equal(url, 'https://t.me/s/BChoSN');
      assert.equal(options.redirect, 'manual', 'Workers do not implement redirect:error');
      assert.equal(options.headers.Authorization, undefined);
      return new Response('', { status: 302, headers: { Location: 'https://evil.test' } });
    };
    await assert.rejects(f.store.fetchTelegramChannel('BChoSN'), /telegram_feed_http_302/);
    globalThis.fetch = async () => new Response('too big', { headers: { 'Content-Type': 'text/html', 'Content-Length': String(2 * 1024 * 1024) } });
    await assert.rejects(f.store.fetchTelegramChannel('BChoSN'), /telegram_feed_too_large/);
  } finally { globalThis.fetch = previous; }
});

test("Telegram explicit hashtags, Korean ticker particles and spaced names match without weakening identity boundaries", () => {
  const market = { coinInfo: { WLFI: { englishName: "World Liberty Financial", koreanName: "월드리버티파이낸셜" },
    AI: { englishName: "Gensyn" }, GAS: { englishName: "Gas" } }, boards: {
    bybit: [{ symbol: "WLFI", englishName: "WLFI" }, { symbol: "AI", englishName: "Sleepless AI" }],
    bitget: [{ symbol: "WLFI", englishName: "World Liberty Financial" }],
  } };
  const catalog = coinNewsCatalog(market), asset = "WLFI:worldlibertyfinancial";
  assert.deepEqual([...catalog.symbols.get("WLFI")], [asset], "an unnamed ticker fallback cannot invent a second project");
  for (const text of ["#WLFI", "#wlfi", "$wlfi", "짧은 근황입니다. #WLFI", "WLFI는 어떻게 됐나요?",
    "WLFI에서 확인했습니다", "월드 리버티 파이낸셜은 어떻게 됐나요?", "월드리버티파이낸셜 소식", "월리파는", "월드파이 소식"]) {
    assert.ok(matchTelegramCoins(text, catalog).has(asset), text);
  }
  for (const text of ["#WLFIX", "WLFINOT 코인", "AI 산업과 가스 가격 동향", "#AI", "GAS는 높네요"]) {
    assert.equal(matchTelegramCoins(text, catalog).size, 0, text);
  }
  const ambiguous = coinNewsCatalog({ ...market, boards: { ...market.boards, bitget: [{ symbol: "WLFI", englishName: "Different Named Project" }] } });
  assert.equal(matchTelegramCoins("#WLFI", ambiguous).size, 0, "named ticker collisions still fail closed");
  const named = matchTelegramCoins("World Liberty Financial 소식", ambiguous);
  assert.ok(named.has(asset));
  assert.equal(named.has("WLFI:differentnamedproject"), false);
});

test("Telegram recognizes short updates and numeric tickers without interpreting prose, URLs or quote markets as coins", () => {
  const info = { WLFI: "World Liberty Financial", SKY: "Sky Protocol", "1INCH": "1inch Network", "0G": "Zero Gravity",
    LSK: "Lisk", STABLE: "Stable", HOT: "Holo", ZK: "ZKsync", AI: "Sleepless AI", BTC: "Bitcoin", USDT: "Tether", MORPHO: "Morpho Token", SNT: "Status Network Token", GAS: "Gas" };
  const catalog = coinNewsCatalog({ coinInfo: Object.fromEntries(Object.entries(info).map(([symbol, englishName]) => [symbol, { englishName,
    koreanName: ({ LSK: "리스크", STABLE: "스테이블" })[symbol] || "" }])) });
  for (const [text, symbol] of [["WLFI, 하락 중", "WLFI"], ["SKY 파운더 근황", "SKY"], ["$1inch", "1INCH"],
    ["1INCH는", "1INCH"], ["#0g", "0G"], ["0G 토큰", "0G"], ["Morpho 사나이 클럽", "MORPHO"], ["BTC/USDT", "BTC"],
    ["GAS 코인은", "GAS"], ["GAS코인은", "GAS"], ["#ZK 토큰", "ZK"], ["WLFI코인", "WLFI"]]) {
    assert.equal([...matchTelegramCoins(text, catalog)].length, 1, text);
    assert.ok([...matchTelegramCoins(text, catalog)][0].startsWith(symbol + ":"), text);
  }
  for (const text of ["리스크를 줄이고 스테이블 부채를 관리합니다", "a HOT alert, pay in crypto", "AI research #AI #ZK",
    "https://example.test/bitcoin/1INCH @bitcoin_price", "신규 거래지원 (BTC, USDT 마켓)", "$100 000 BTCNOT", "the status quo gets officially certified"]) {
    assert.deepEqual([...matchTelegramCoins(text, catalog)], [], text);
  }
  assert.equal(matchTelegramCoins("$HOT", catalog).size, 1);
  assert.equal(matchTelegramCoins("$ZK", catalog).size, 1);
});

test("Telegram canonical content aliases agree across exchanges and preserve actual named collisions", () => {
  const market = { coinInfo: { HAEDAL: { englishName: "Haedal" }, CYBER: { englishName: "Cyber" }, USDC: { englishName: "USDC" },
    AI: { englishName: "Gensyn" }, EDGE: { englishName: "Definitive" } }, boards: {
    bybit: [{ symbol: "HAEDAL", englishName: "Haedal Protocol" }, { symbol: "CYBER", englishName: "CyberConnect" },
      { symbol: "USDC", englishName: "USD Coin" }, { symbol: "AI", englishName: "Sleepless AI" }, { symbol: "EDGE", englishName: "edgeX" }],
  } };
  const catalog = coinNewsCatalog(market);
  for (const symbol of ["HAEDAL", "CYBER", "USDC"]) assert.equal(catalog.symbols.get(symbol).size, 1, symbol);
  assert.equal(catalog.symbols.get("AI").size, 2);
  assert.equal(catalog.symbols.get("EDGE").size, 2);
  const matched = matchTelegramCoins("#HAEDAL #CYBER USDC", catalog);
  for (const asset of ["CYBER:cyber", "CYBER:cyberconnect", "HAEDAL:haedal", "HAEDAL:haedalprotocol", "USDC:usdc", "USDC:usdcoin"]) assert.ok(matched.has(asset), asset);
  assert.deepEqual([...matchTelegramCoins("#AI #EDGE", catalog)], []);
});

test("Telegram semantic regressions distinguish actual coin mentions from financial and computer-science terminology", () => {
  const definitions = { BTC: "Bitcoin", ETH: "Ethereum", NEAR: "NEAR Protocol", AI: "Sleepless AI", ZK: "ZKsync",
    SNT: "Status Network Token", WLFI: "World Liberty Financial", DOLO: "Dolomite", STABLE: "Stable", USDC: "USDC", USD1: "World Liberty Financial USD" };
  const catalog = coinNewsCatalog({ coinInfo: Object.fromEntries(Object.entries(definitions).map(([symbol, englishName]) => [symbol, {
    englishName, koreanName: symbol === "STABLE" ? "스테이블" : "",
  }])), boards: { coinbase: [{ symbol: "ETH", englishName: "Ether" }], bybit: [{ symbol: "USDC", englishName: "USD Coin" }] } });
  const projects = text => [...new Set([...matchTelegramCoins(text, catalog)].map(asset => asset.split(":")[0]))].sort();
  assert.deepEqual(projects("Bitcoin signatures and bank security; status quo. ZK proofs for NP statements. $NEAR cofounder. NEAR AI. #ZK #NEAR #AI"), ["BTC", "NEAR"]);
  assert.deepEqual(projects("WLFI Dolomite 담보대출 청산, 스테이블 부채와 USDC, USD1, ETH 확인"), ["DOLO", "ETH", "USD1", "USDC", "WLFI"]);
});

test("Telegram reviewed ticker changes share project mentions without changing native coin boards", () => {
  const info = { TON: "Toncoin", GRAM: "Gram", UP2: "Superform", UP: "Superform", META2: "MetaDAO", META: "Metadium" };
  const catalog = coinNewsCatalog({ coinInfo: Object.fromEntries(Object.entries(info).map(([symbol, englishName]) => [symbol, { englishName }])),
    boards: { bybit: [{ symbol: "META", englishName: "MetaDAO" }] } });
  for (const [text, expected] of [["Toncoin", ["TON:toncoin", "GRAM:gram"]], ["Superform", ["UP2:superform", "UP:superform"]],
    ["MetaDAO", ["META2:metadao", "META:metadao"]]]) assert.deepEqual([...matchTelegramCoins(text, catalog)].sort(), expected.sort());
  assert.equal(matchTelegramCoins("MetaDAO", catalog).has("META:metadium"), false);
  assert.equal(matchTelegramCoins("$META", catalog).size, 0);
});

test("Telegram archived association repair removes false links, recovers canonical ones, and preserves manual news and deletions", async () => {
  const f = await fixture();
  await f.store.writeMarketData(new Request("https://worker.example/api/market-data", { method: "POST", body: JSON.stringify({
    generatedAt: Math.floor(Date.now() / 1000), coinInfo: { CYBER: { englishName: "Cyber" },
      LSK: { englishName: "Lisk", koreanName: "리스크" }, STABLE: { englishName: "Stable", koreanName: "스테이블" } },
    boards: { bybit: [{ symbol: "CYBER", englishName: "CyberConnect" }] },
  }) }));
  const post = async (id, text) => f.store.makeTelegramIssuePost({ channel: "BChoSN", id: String(id),
    sourceUrl: `https://t.me/BChoSN/${id}`, text, createdAt: Date.now() - 60000 }, "telegram-" + String(id).padStart(32, "0"));
  const wrong = await post(1, "리스크를 줄이고 스테이블 부채 확인"), right = await post(2, "#CYBER"), hidden = await post(3, "$CYBER");
  const news = { id: "coinness-1", source: "coinness", title: "뉴스", body: "보존", createdAt: Date.now(), revision: 1 };
  await f.storage.put("coin-issues:auto:LSK:lisk", [wrong, news]);
  await f.storage.put("coin-issues:auto:STABLE:stable", [wrong]);
  await f.storage.put("coin-issues:auto:CYBER:cyberconnect", [right, hidden]);
  await f.storage.put("coin-issues:hidden:CYBER:cyber", [hidden.id]);
  assert.ok((await f.request("/api/coin-issues?asset=LSK:lisk", "POST", { id: crypto.randomUUID(), title: "직접 작성", body: "유지", adminPassword: f.adminPassword }, f.adminToken)).ok);
  const result = await f.store.repairTelegramMatching();
  assert.equal(result.complete, true); assert.equal(result.scanned, 3); assert.equal(result.bodyUnavailable, 0);
  assert.deepEqual((await f.storage.get("coin-issues:auto:LSK:lisk")).map(p => p.id), [news.id]);
  assert.deepEqual(await f.storage.get("coin-issues:auto:STABLE:stable"), []);
  assert.deepEqual((await f.storage.get("coin-issues:auto:CYBER:cyber")).map(p => p.id), [right.id]);
  assert.equal((await (await f.request("/api/coin-issues?asset=LSK:lisk")).json()).total, 2);
  const restarted = new BoardStore({ storage: f.storage }, f.env);
  assert.deepEqual(await restarted.repairTelegramMatching(), result);
});

test("Telegram archive rematching is bounded, single-flight and resumes idempotently after a checkpoint failure", async () => {
  const f = await coinNewsFixture(), posts = [];
  for (let n = 1; n <= 41; n++) posts.push(await f.store.makeTelegramIssuePost({ channel: "BChoSN", id: String(n),
    sourceUrl: `https://t.me/BChoSN/${n}`, text: "BTC 현물 소식 " + n, createdAt: Date.now() - 60000 }, "telegram-" + String(n).padStart(32, "0")));
  await f.storage.put("coin-issues:auto:LSK:lisk", posts);
  const put = f.storage.put.bind(f.storage);
  f.storage.put = async (key, value) => { if (key === 'coin-issues:telegram-match-repair-v1') throw new Error('checkpoint failure'); return put(key, value); };
  await assert.rejects(f.store.repairTelegramMatching(), /checkpoint failure/);
  assert.equal(await f.storage.get('coin-issues:telegram-match-repair-v1'), undefined);
  f.storage.put = put;
  const [first, same] = await Promise.all([f.store.repairTelegramMatching(), f.store.repairTelegramMatching()]);
  assert.deepEqual(first, same); assert.equal(first.scanned, 40); assert.equal(first.complete, false);
  const restarted = new BoardStore({ storage: f.storage }, f.env), last = await restarted.repairTelegramMatching();
  assert.equal(last.complete, true); assert.equal(last.scanned, 41);
  assert.equal((await f.storage.get('coin-issues:auto:BTC:bitcoin')).length, 41);
  assert.ok((await f.storage.get('coin-issues:auto:BTC:bitcoin')).every(post => post.revision === 1));
  assert.deepEqual(await f.storage.get('coin-issues:auto:LSK:lisk'), []);
});

test("Telegram WLFI hashtags reach the canonical issue board and a later recheck cannot resurrect a deleted post", async () => {
  const f = await fixture();
  await f.store.writeMarketData(new Request("https://worker.example/api/market-data", { method: "POST", body: JSON.stringify({
    generatedAt: Math.floor(Date.now() / 1000), coinInfo: { WLFI: { englishName: "World Liberty Financial", koreanName: "월드리버티파이낸셜" } },
    boards: { bybit: [{ symbol: "WLFI", englishName: "WLFI" }] },
  }) }));
  let requests = 0;
  f.store.fetchTelegramChannel = async channel => (requests++, { messages: [{ channel, id: "999", sourceUrl: `https://t.me/${channel}/999`,
    text: "새로운 근황입니다. #WLFI", createdAt: Date.now() - 60000 }] });
  assert.equal((await f.store.refreshTelegramIssues()).ok, true);
  const path = "/api/coin-issues?asset=WLFI:worldlibertyfinancial&section=issues";
  const list = await (await f.request(path)).json();
  assert.equal(list.total, 8);
  assert.ok(list.items.every(post => post.source === "telegram"));
  assert.equal(list.includedPosts[0].body, "새로운 근황입니다. #WLFI");
  const deleted = list.items[0];
  await f.request(`/api/coin-issues/${deleted.id}?asset=WLFI:worldlibertyfinancial`, "DELETE", { revision: 1, adminPassword: f.adminPassword }, f.adminToken);
  const status = await f.storage.get("coin-issues:telegram-status-v1");
  for (const progress of Object.values(status)) progress.checkedAt = 1;
  await f.storage.put("coin-issues:telegram-status-v1", status);
  await f.store.refreshTelegramIssues();
  assert.equal((await (await f.request(path)).json()).total, 7);
  const probe = await (await f.store.probeComparisonSource("telegram")).json();
  assert.equal(requests, 24, "deployment verification rechecks live pages even within the ten-minute feed cache");
  assert.equal(probe.telegramVersion, 9);
  assert.equal(probe.matchingAudit.posts, 8);
  assert.equal(probe.matchingAudit.assets, 2);
  assert.deepEqual(probe.matchingAudit.missing, []);
  assert.deepEqual(probe.matchingAudit.unexpected, []);
  assert.equal(probe.matchingAudit.suppressed.length, 1);
  assert.deepEqual(probe.matchingDiagnostics.candidates, ["WLFI:worldlibertyfinancial"]);
  assert.equal(probe.matchingDiagnostics.coverage[0].telegram, 7);
  assert.ok(probe.matchingDiagnostics.coverage[0].recentIds.every(id => id.startsWith("telegram-")));
});

test("Telegram cron imports authorized full text, coalesces, preserves news and failed sources, and honors deletion", async () => {
  const f = await coinNewsFixture();
  await f.write([f.news(1, "비트코인 소식", ["BTC"])]);
  await f.store.syncCoinNews();
  let calls = 0, active = 0, peak = 0, failing = false, corrected = false;
  f.store.fetchTelegramChannel = async channel => {
    calls++; active++; peak = Math.max(peak, active);
    await new Promise(resolve => setTimeout(resolve, 2)); active--;
    if (failing) throw new Error("source down");
    const text = corrected ? "이더리움 토큰 업데이트" : "BTC 현물 거래소 동향 " + "짧은 공개 발췌자료 ".repeat(40);
    return { messages: [{ channel, id: "123", sourceUrl: `https://t.me/${channel}/123`, text, createdAt: Date.now() - 60000 },
      { channel, id: "124", sourceUrl: `https://t.me/${channel}/124`, text: "AI 산업과 가스 가격 동향", createdAt: Date.now() - 60000 }] };
  };
  const results = await Promise.all([f.store.refreshTelegramIssues(), f.store.refreshTelegramIssues()]);
  assert.equal(calls, 8); assert.ok(peak <= 3); assert.ok(results.every(result => result.ok));
  const list = async (asset, section) => (await (await f.request(`/api/coin-issues?asset=${asset}&section=${section}`)).json());
  const issues = await list("BTC:bitcoin", "issues");
  assert.equal(issues.total, 8);
  assert.ok(issues.items.every(item => item.source === "telegram" && item.section === "issues"));
  assert.ok(issues.includedPosts.length > 0);
  assert.ok(issues.includedPosts.every(post => post.fullText && post.body === "BTC 현물 거래소 동향 " + "짧은 공개 발췌자료 ".repeat(40)));
  assert.ok(issues.items.every(post => !post.title.includes('관련 게시글') && !post.title.includes('@')));
  assert.ok(issues.items.some(post => post.sourceName === '@shrimp_notice' && post.fullText));
  assert.equal((await list("BTC:bitcoin", "news")).total, 1);
  assert.equal((await list("AI:gensyn", "issues")).total, 0);
  assert.equal((await list("GAS:gas", "issues")).total, 0);
  await f.store.refreshTelegramIssues(); assert.equal(calls, 8, "successful sources wait ten minutes");
  assert.equal((await f.request("/api/market-data?probeComparison=telegram", "GET", undefined, "")).status, 401);
  const post = issues.items[0], path = `/api/coin-issues/${post.id}?asset=BTC:bitcoin&section=issues`;
  assert.equal((await f.request(path, "PUT", { adminPassword: f.adminPassword, revision: 1 }, f.adminToken)).status, 409);
  assert.equal((await f.request(path, "DELETE", { revision: 1 }, f.adminToken)).status, 401);
  assert.equal((await f.request(path, "DELETE", { revision: 1, adminPassword: f.adminPassword }, f.adminToken)).status, 200);
  const resetChecks = async () => {
    const status = await f.storage.get("coin-issues:telegram-status-v1");
    for (const item of Object.values(status)) item.checkedAt = 1;
    await f.storage.put("coin-issues:telegram-status-v1", status);
  };
  await resetChecks(); await f.store.refreshTelegramIssues();
  assert.equal((await list("BTC:bitcoin", "issues")).total, 7, "deleted Telegram posts stay hidden");
  const before = await f.storage.get("coin-issues:telegram-status-v1");
  failing = true; await resetChecks();
  assert.equal((await f.store.refreshTelegramIssues()).ok, false);
  assert.equal((await list("BTC:bitcoin", "issues")).total, 7, "failures retain the last good archive");
  const after = await f.storage.get("coin-issues:telegram-status-v1");
  for (const channel of Object.keys(before)) assert.equal(after[channel].lastSuccessAt, before[channel].lastSuccessAt);
  const count = calls; await f.store.refreshTelegramIssues(); assert.equal(calls, count, "failed sources back off");
  failing = false; corrected = true; await resetChecks(); await f.store.refreshTelegramIssues();
  assert.equal((await list("BTC:bitcoin", "issues")).total, 0, "corrected mentions remove obsolete links");
  assert.equal((await list("ETH:ethereum", "issues")).total, 8);
  assert.equal((await list("BTC:bitcoin", "news")).total, 1);
  assert.ok((await f.store.readCoinIssuesForBackup())["coin-issues:telegram-status-v1"]);
});

test("Coinness and Telegram retain independent bounded archives for the same asset", async () => {
  const f = await coinNewsFixture();
  f.store.fetchTelegramChannel = async channel => ({ messages: Array.from({ length: 40 }, (_, i) => ({
    channel, id: String(i + 1), sourceUrl: `https://t.me/${channel}/${i + 1}`, text: '비트코인 관련 소식', createdAt: Date.now() - 60000,
  })) });
  await f.store.refreshTelegramIssues();
  await f.write(Array.from({ length: 510 }, (_, i) => f.news(i + 1, 'BTC 소식', ['BTC'])));
  await f.store.syncCoinNews();
  const stored = await f.storage.get('coin-issues:auto:BTC:bitcoin');
  assert.equal(stored.filter(post => post.source === 'coinness').length, 500);
  assert.equal(stored.filter(post => post.source === 'telegram').length, 100);
  assert.equal(stored.length, 600);
});

async function telegramCursorFixture(cursorId = '100') {
  const f = await coinNewsFixture(), channel = 'BChoSN', now = Date.now();
  const names = ['BChoSN', 'umjuninsight', 'deganlululala', 'enjoymyhobby', 'officialunivercityofcrypto', 'JoshuaDeukKOR', 'fireant_crypto', 'shrimp_notice'];
  await f.storage.put('coin-issues:telegram-status-v1', Object.fromEntries(names.map(name => [name, {
    checkedAt: name === channel ? 1 : now, lastSuccessAt: now - 60000, cursorId, error: '', textVersion: 1, matchVersion: 4,
  }])));
  const status = async () => (await f.storage.get('coin-issues:telegram-status-v1'))[channel];
  const due = async () => {
    const value = await f.storage.get('coin-issues:telegram-status-v1'); value[channel].checkedAt = 1;
    await f.storage.put('coin-issues:telegram-status-v1', value);
  };
  const page = (low, high, text = id => 'BTC 현물 소식 ' + id) => ({ messages: Array.from({ length: high - low + 1 }, (_, i) => {
    const id = String(low + i);
    return { channel, id, sourceUrl: `https://t.me/${channel}/${id}`, text: text(Number(id)), createdAt: now - 1000 };
  }) });
  return { ...f, channel, now, status, due, page };
}

test('Telegram matching upgrades replay recent pages beyond the committed cursor and checkpoint the finite lookback', async () => {
  const f = await telegramCursorFixture('100'), requests = [];
  const state = await f.storage.get('coin-issues:telegram-status-v1'); state[f.channel].matchVersion = 1;
  await f.storage.put('coin-issues:telegram-status-v1', state);
  f.store.fetchTelegramChannel = async (_channel, before = '') => {
    requests.push(before);
    const high = before ? Number(before) - 1 : 100, result = f.page(high - 19, high);
    if (high <= 40) result.messages[0].createdAt = f.now - 49 * 3600000;
    return result;
  };
  assert.equal((await f.store.refreshTelegramIssues(true)).ok, false);
  assert.deepEqual(requests, ['', '81']);
  assert.equal((await f.status()).cursorId, '100');
  await f.due(); await f.store.refreshTelegramIssues(true);
  assert.deepEqual(requests, ['', '81', '61', '41']);
  assert.equal((await f.status()).matchVersion, 4);
  assert.equal((await f.status()).cursorId, '100');
  await f.due(); await f.store.refreshTelegramIssues(true);
  assert.equal((await f.status()).pollSoon, false);
});

test('Telegram bursts persist exclusive pagination checkpoints across restarts and minute continuations, including media-only pages', async () => {
  const f = await telegramCursorFixture(), seen = new Set(), requests = [];
  let head = 180, store = f.store;
  const configure = () => {
    store.fetchTelegramChannel = async (channel, before = '') => {
      assert.equal(channel, f.channel, 'quiet channels are not fetched every minute');
      requests.push(before);
      const high = before ? Number(before) - 1 : head, low = high - 19;
      return f.page(low, high, id => id >= 141 && id <= 160 ? '' : 'BTC 현물 소식 ' + id);
    };
    const merge = store.mergeAutomaticCoinIssues.bind(store);
    store.mergeAutomaticCoinIssues = async (source, grouped, ids) => {
      for (const posts of grouped.values()) for (const post of posts) seen.add(Number(post.sourceUrl.split('/').at(-1)));
      return merge(source, grouped, ids);
    };
  };
  configure();
  const before = await f.status();
  assert.equal((await store.refreshTelegramIssues()).ok, false);
  let status = await f.status();
  assert.equal(status.cursorId, '100'); assert.equal(status.lastSuccessAt, before.lastSuccessAt);
  assert.equal(status.pending.targetId, '180'); assert.equal(status.pending.before, '141');
  assert.deepEqual(requests, ['', '161'], 'each invocation has a finite page budget, not a permanent page cap');
  await f.due();
  store = new BoardStore({ storage: f.storage }, f.env); configure();
  f.env.BOARD_STORE.get = () => store;
  store.readComparisonFx = async () => { throw new Error('unrelated FX source'); };
  const tasks = [];
  await worker.scheduled({ cron: '* * * * *' }, f.env, { waitUntil: task => tasks.push(task) });
  await Promise.allSettled(tasks);
  status = await f.status();
  assert.equal(status.cursorId, '100'); assert.equal(status.pending.before, '101');
  assert.deepEqual(requests.slice(-2), ['141', '121']);
  assert.equal((await f.request('/internal/telegram-catchup', 'POST', {}, '')).status, 404);
  head = 200;
  await f.due(); await store.refreshTelegramIssues(true);
  status = await f.status();
  assert.equal(status.cursorId, '180'); assert.equal(status.pending, null); assert.equal(status.pollSoon, true);
  await f.due(); assert.equal((await store.refreshTelegramIssues(true)).ok, true);
  status = await f.status();
  assert.equal(status.cursorId, '200'); assert.equal(status.pollSoon, false);
  const expected = Array.from({ length: 100 }, (_, i) => i + 101).filter(id => id < 141 || id > 160);
  assert.deepEqual([...seen].sort((a, b) => a - b), expected, 'every text-bearing new post was ingested despite a moving head');
  const count = requests.length;
  await store.refreshTelegramIssues(true);
  assert.equal(requests.length, count, 'completed channels return to the ten-minute schedule');
});

test('Telegram catch-up resumes the last durable page after partial HTTP failure and does not renew success time', async () => {
  const f = await telegramCursorFixture('10'), requests = [];
  let failed = true;
  f.store.fetchTelegramChannel = async (_channel, before = '') => {
    requests.push(before);
    if (before === '31' && failed) throw new Error('temporary upstream failure');
    const high = before ? Number(before) - 1 : 50;
    return f.page(Math.max(1, high - 19), high);
  };
  const previous = await f.status();
  assert.equal((await f.store.refreshTelegramIssues()).ok, false);
  let status = await f.status();
  assert.equal(status.cursorId, '10'); assert.equal(status.pending.before, '31');
  assert.equal(status.lastSuccessAt, previous.lastSuccessAt); assert.ok(status.error);
  failed = false; await f.due(); await f.store.refreshTelegramIssues(true);
  assert.deepEqual(requests, ['', '31', '31', '11']);
  status = await f.status(); assert.equal(status.cursorId, '50'); assert.equal(status.pending, null);
  assert.equal(status.error, '');
});

test('Telegram cursor writes follow successful issue persistence and failed commits replay idempotently', async () => {
  const f = await telegramCursorFixture('10');
  f.store.fetchTelegramChannel = async (_channel, before = '') => {
    const high = before ? Number(before) - 1 : 50;
    return f.page(Math.max(1, high - 19), high);
  };
  const old = await f.status(), put = f.storage.put.bind(f.storage);
  f.storage.put = async (key, value) => { if (key === 'coin-issues:telegram-status-v1') throw new Error('injected cursor commit failure'); return put(key, value); };
  await assert.rejects(f.store.refreshTelegramIssues(), /injected cursor commit failure/);
  assert.deepEqual(await f.status(), old);
  f.storage.put = put;
  await f.store.refreshTelegramIssues();
  let status = await f.status(); assert.equal(status.cursorId, '10'); assert.equal(status.pending.before, '11');
  const posts = await f.storage.get('coin-issues:auto:BTC:bitcoin');
  assert.equal(posts.length, 40); assert.ok(posts.every(post => post.revision === 1));
  await f.due(); await f.store.refreshTelegramIssues(true);
  status = await f.status(); assert.equal(status.cursorId, '50');
  const stored = await f.storage.get('coin-issues:auto:BTC:bitcoin');
  const merge = f.store.mergeAutomaticCoinIssues;
  await f.due(); f.store.mergeAutomaticCoinIssues = async () => { throw new Error('injected issue write failure'); };
  const previous = await f.status();
  await assert.rejects(f.store.refreshTelegramIssues(), /injected issue write failure/);
  assert.deepEqual(await f.status(), previous);
  assert.deepEqual(await f.storage.get('coin-issues:auto:BTC:bitcoin'), stored);
  f.store.mergeAutomaticCoinIssues = merge;
});

test('Telegram migration uses the previous successful time and invalid/nondecreasing pages never skip a boundary', async () => {
  const f = await telegramCursorFixture();
  const all = await f.storage.get('coin-issues:telegram-status-v1'); delete all[f.channel].cursorId;
  await f.storage.put('coin-issues:telegram-status-v1', all);
  f.store.fetchTelegramChannel = async (_channel, before = '') => before
    ? { messages: f.page(1, 20).messages.map(post => ({ ...post, createdAt: f.now - 120000 })) } : f.page(21, 40);
  assert.equal((await f.store.refreshTelegramIssues()).ok, true);
  assert.equal((await f.status()).cursorId, '40');
  for (const malformed of ['foreign', 'duplicate', 'stalled', 'future', 'empty']) {
    await f.due();
    f.store.fetchTelegramChannel = async (_channel, before = '') => {
      if (!before) return f.page(61, 80);
      if (malformed === 'empty') return { messages: [] };
      if (malformed === 'stalled') return f.page(61, 80);
      const page = f.page(41, 60);
      if (malformed === 'foreign') page.messages[0].sourceUrl = 'https://evil.test/41';
      if (malformed === 'duplicate') page.messages.push(page.messages[0]);
      if (malformed === 'future') page.messages[0].createdAt = f.now + 86400000;
      return page;
    };
    assert.equal((await f.store.refreshTelegramIssues()).ok, false);
    const status = await f.status();
    assert.equal(status.cursorId, '40'); assert.equal(status.pending.before, '61'); assert.ok(status.error);
  }
});

test('authorized Telegram posts use first-sentence titles and immutable shared full bodies without enlarging list transfers', async () => {
  const f = await coinNewsFixture(), id = 'telegram-' + 'a'.repeat(32);
  const text = '🚨\n\n1. 비트코인과 이더리움 소식입니다. 다음 문장입니다.\n\n' + '원문 문단입니다. <script>는 텍스트입니다.\n'.repeat(500);
  const original = { channel: 'BChoSN', id: '123', sourceUrl: 'https://t.me/BChoSN/123', text, createdAt: Date.now() - 1000 };
  const prepared = await f.store.makeTelegramIssuePost(original, id);
  assert.equal(prepared.title, '비트코인과 이더리움 소식입니다.');
  assert.equal(prepared.fullText, true); assert.equal(prepared.bodyBytes, Buffer.byteLength(text));
  await f.store.mergeAutomaticCoinIssues('telegram', new Map([['BTC:bitcoin', [prepared]], ['ETH:ethereum', [prepared]]]), new Set([id]));
  const response = await f.request('/api/coin-issues?asset=BTC:bitcoin&section=issues');
  const list = await response.json();
  assert.equal(list.items[0].title, prepared.title); assert.equal(list.items[0].bodyBytes, Buffer.byteLength(text));
  assert.equal(list.items[0].body, undefined); assert.deepEqual(list.includedPosts, []);
  assert.ok(Buffer.byteLength(JSON.stringify(list)) < 2000);
  const path = `/api/coin-issues/${id}?asset=BTC:bitcoin&section=issues`;
  const post = (await (await f.request(path)).json()).post;
  assert.equal(post.body, text); assert.equal(post.fullText, true);
  assert.equal((await f.request(path, 'GET', undefined, '')).status, 401);
  assert.equal((await f.storage.list({ prefix: 'coin-issues:telegram-body:' })).size, 1, 'several coins reference one immutable message body');
  const updatedText = text + '\n마지막 부분만 수정했습니다.';
  const next = await f.store.makeTelegramIssuePost({ ...original, text: updatedText }, id);
  assert.equal(next.body, prepared.body, 'the preview did not change'); assert.notEqual(next.bodyHash, prepared.bodyHash);
  await f.store.mergeAutomaticCoinIssues('telegram', new Map([['BTC:bitcoin', [next]], ['ETH:ethereum', [next]]]), new Set([id]));
  const corrected = (await (await f.request(path)).json()).post;
  assert.equal(corrected.body, updatedText); assert.equal(corrected.revision, 2, 'tail corrections still invalidate caches');
  assert.equal((await f.storage.get(prepared.bodyKey)).body, text, 'old metadata cannot resolve to a newer body');
  assert.equal((await f.store.readCoinIssuesForBackup())[next.bodyKey].body, updatedText);
});

test('legacy Telegram excerpts upgrade on demand with coalesced exact-message reads and bounded archive backfill', async () => {
  const f = await coinNewsFixture(), id = 'telegram-' + 'b'.repeat(32), now = Date.now();
  const legacy = { id, title: '@BChoSN · BTC 관련 게시글', body: '비트코인 첫 문장입니다. 오래된 발췌…',
    source: 'telegram', sourceName: '@BChoSN', sourceUrl: 'https://t.me/BChoSN/10', createdAt: now - 1000, updatedAt: now - 1000, revision: 1 };
  await f.storage.put('coin-issues:auto:BTC:bitcoin', [legacy]);
  await f.storage.put('coin-issues:auto:ETH:ethereum', [legacy]);
  const text = '비트코인 첫 문장입니다. 전체 문장입니다.\n\n모든 문단과 숫자 123을 유지합니다.\n끝.';
  let calls = 0, release;
  const gate = new Promise(resolve => { release = resolve; });
  f.store.fetchTelegramChannel = async (channel, before) => {
    calls++; assert.equal(channel, 'BChoSN'); assert.equal(before, '11'); await gate;
    return { messages: [{ channel, id: '10', sourceUrl: legacy.sourceUrl, text, createdAt: now - 1000 }] };
  };
  const list = await (await f.request('/api/coin-issues?asset=BTC:bitcoin&section=issues')).json();
  assert.equal(list.items[0].title, '비트코인 첫 문장입니다.'); assert.deepEqual(list.includedPosts, []);
  assert.equal(calls, 0, 'opening the list never waits for source HTTP');
  const path = `/api/coin-issues/${id}?asset=BTC:bitcoin&section=issues`;
  const requests = [f.request(path), f.request(path)];
  while (!calls) await new Promise(resolve => setTimeout(resolve, 1));
  release();
  const posts = await Promise.all((await Promise.all(requests)).map(async response => (await response.json()).post));
  assert.equal(calls, 1); assert.ok(posts.every(post => post.body === text && post.fullText && post.revision === 2));
  const repaired = await f.store.repairTelegramArchive();
  assert.equal(repaired.complete, true); assert.equal(repaired.pending, 0);
  assert.equal((await f.storage.get('coin-issues:auto:ETH:ethereum'))[0].fullText, true);
  const count = calls; await f.store.repairTelegramArchive(); assert.equal(calls, count);
});

test('unavailable Telegram originals never masquerade as full text or resurrect a concurrently deleted issue', async () => {
  const f = await coinNewsFixture(), id = 'telegram-' + 'c'.repeat(32), now = Date.now();
  const legacy = { id, title: '@BChoSN · BTC 관련 게시글', body: '남아 있는 발췌', source: 'telegram', sourceName: '@BChoSN',
    sourceUrl: 'https://t.me/BChoSN/10', createdAt: now - 1000, updatedAt: now - 1000, revision: 1 };
  await f.storage.put('coin-issues:auto:BTC:bitcoin', [legacy]);
  f.store.fetchTelegramChannel = async () => ({ messages: [{ channel: 'BChoSN', id: '9', sourceUrl: 'https://t.me/BChoSN/9', text: '다른 글', createdAt: now - 1000 }] });
  const path = `/api/coin-issues/${id}?asset=BTC:bitcoin&section=issues`;
  let response = await f.request(path); assert.equal(response.status, 503);
  assert.deepEqual(await response.json(), { error: 'issue_source_delayed' });
  assert.deepEqual(await f.storage.get('coin-issues:auto:BTC:bitcoin'), [legacy]);
  const pending = await f.store.repairTelegramArchive(); assert.equal(pending.complete, false); assert.equal(pending.pending, 1);
  f.store.fetchTelegramChannel = async () => {
    assert.equal((await f.request(path, 'DELETE', { revision: 1, adminPassword: f.adminPassword }, f.adminToken)).status, 200);
    return { messages: [{ channel: 'BChoSN', id: '10', sourceUrl: legacy.sourceUrl, text: '원문 전체', createdAt: now - 1000 }] };
  };
  response = await f.request(path); assert.equal(response.status, 503);
  assert.deepEqual(await f.storage.get('coin-issues:auto:BTC:bitcoin'), []);
});

test('full-body cleanup protects shared references and recent writes while eventually removing retired bodies', async () => {
  const f = await coinNewsFixture(), id = 'telegram-' + 'd'.repeat(32), now = Date.now();
  const original = { channel: 'BChoSN', id: '10', sourceUrl: 'https://t.me/BChoSN/10', text: '비트코인 첫 원문', createdAt: now - 1000 };
  const first = await f.store.makeTelegramIssuePost(original, id);
  await f.store.mergeAutomaticCoinIssues('telegram', new Map([['BTC:bitcoin', [first]], ['ETH:ethereum', [first]]]), new Set([id]));
  const changed = { ...original, text: '비트코인 수정 원문' };
  await f.store.repairTelegramIssue(first, 'BTC:bitcoin', changed);
  const old = await f.storage.get(first.bodyKey); old.lastUsedAt = 1; await f.storage.put(first.bodyKey, old);
  const orphan = 'coin-issues:telegram-body:orphan', fresh = 'coin-issues:telegram-body:fresh';
  await f.storage.put(orphan, { body: 'unused', lastUsedAt: 1 });
  await f.storage.put(fresh, { body: 'pending write', lastUsedAt: now });
  await f.store.cleanupTelegramBodies();
  assert.ok(await f.storage.get(first.bodyKey), 'another coin still references the old immutable version');
  assert.equal(await f.storage.get(orphan), undefined); assert.ok(await f.storage.get(fresh));
  await f.store.repairTelegramIssue(first, 'ETH:ethereum', changed);
  await f.store.cleanupTelegramBodies();
  assert.equal(await f.storage.get(first.bodyKey), undefined);
});

const feeSource = (fee = 12) => ({ protocols: [
  { slug: "base", name: "Base", category: "Chain", protocolType: "chain", total24h: fee, total7d: 80, total30d: null, change_1d: -2, logo: "https://icons.llamao.fi/chains/base.jpg" },
  { slug: "ethereum", name: "Ethereum", category: "Chain", protocolType: "chain", total24h: 200, total7d: 1400, total30d: 6000 },
] });

test("production comparison probes cannot be opened by forged sync headers or ordinary sessions", async () => {
  const { rawRequest, memberToken, adminToken } = await fixture();
  for (const token of ["", memberToken, adminToken]) {
    const response = await rawRequest("/api/market-data?probeComparison=gateio", "GET", undefined, token, { "X-Market-Data-Sync": "1" });
    assert.equal(response.status, 401);
    assert.equal((await rawRequest('/api/market-data?probeComparison=delivery', 'GET', undefined, token, { 'X-Market-Data-Sync': '1' })).status, 401);
    const health = await rawRequest("/api/market-data?comparisonHealth=1", "POST", JSON.stringify({ rows: [["upbit", "BTC", "ok", "coinbase"]] }), token, { "X-Market-Data-Sync": "1" });
    assert.equal(health.status, 401);
  }
});

test("comparison health is bounded, records real transitions and requires a fresh admin password to read", async () => {
  const f = await fixture();
  await f.store.writeMarketData(new Request("https://worker.example/api/market-data", { method: "POST", body: JSON.stringify({ generatedAt: 123, boards: {} }) }));
  const write = rows => f.store.writeComparisonHealth(new Request('https://board-store/api/market-data?comparisonHealth=1', { method: 'POST', body: JSON.stringify({ rows }) }));
  const bad = await write([["upbit", "<script>", "ok", "coinbase"]]);
  assert.equal(bad.status, 400);
  assert.equal((await write(Array.from({ length: 1201 }, () => ["upbit", "BTC", "ok", "coinbase"]))).status, 400);
  assert.equal((await write([["upbit", "BTC", "ok", "coinbase"], ["upbit", "BTC", "ok", "coinbase"]])).status, 400);
  await write([["upbit", "BTC", "delayed", "coinbase"]]);
  await write([["upbit", "BTC", "delayed", "coinbase"]]);
  let record = await f.storage.get('comparison-health-v1');
  assert.equal(record.events.length, 1);
  assert.equal(record.consecutive, 2);
  await write([["upbit", "BTC", "ok", "coinbase"]]);
  record = await f.storage.get('comparison-health-v1');
  assert.equal(record.events.length, 2);
  assert.equal(record.events[0].kind, 'recovered');
  for (const token of [f.memberToken, f.adminToken]) {
    assert.doesNotMatch(await (await f.request('/api/market-data', 'GET', undefined, token)).text(), /comparisonHealth|consecutive/);
    assert.equal((await f.request('/api/admin/refresh-history', 'POST', {}, token)).status, 401);
    const history = await (await f.request('/api/admin/refresh-history', 'POST', { adminPassword: f.adminPassword }, token)).json();
    assert.equal(history.comparisonHealth.counts.ok, 1);
    assert.equal(history.comparisonHealth.events.length, 2);
    assert.equal(history.listingAlertHealth.version, 1);
    assert.ok(Array.isArray(history.listingAlertHealth.listings));
  }
});

test("persistent alerts are per coin, delayed and deduplicated; recovery rearms only a new incident", async () => {
  const f = await fixture();
  const now = Date.now();
  const originalNow = Date.now;
  const write = async (minute, btc, eth = "ok", reportId = "") => {
    Date.now = () => now + minute * 60000;
    return (await f.store.writeComparisonHealth(new Request('https://board-store/api/market-data?comparisonHealth=1', {
      method: 'POST', body: JSON.stringify({ reportId, rows: [["upbit", "BTC", btc, "coinbase"], ["upbit", "ETH", eth, "coinbase"], ["bithumb", "UNKNOWN", "no_market", ""]] }),
    }))).json();
  };
  try {
    assert.equal((await write(0, 'delayed')).newAlerts, 0);
    assert.equal((await write(0.1, 'delayed')).newAlerts, 0, 'repeated delivery cannot increment the independent checks');
    assert.equal((await write(15, 'delayed', 'identity')).newAlerts, 0);
    const alert = await write(30, 'delayed', 'ok', '12345:1');
    assert.equal(alert.newAlerts, 1, 'another asset changing cannot hide persistent BTC failure');
    assert.equal(alert.activeAlerts, 1);
    assert.equal((await write(30, 'delayed', 'ok', '12345:1')).newAlerts, 1, 'a lost response retries the same alert response');
    assert.equal((await write(31, 'delayed')).newAlerts, 0);
    assert.equal((await write(45, 'delayed')).newAlerts, 0, 'the same incident does not notify every run');
    assert.equal((await write(46, 'ok')).recoveredAlerts, 1);
    assert.equal((await write(60, 'delayed')).newAlerts, 0);
    assert.equal((await write(75, 'delayed')).newAlerts, 0);
    assert.equal((await write(90, 'delayed')).newAlerts, 1, 'only a new persistent incident rearms the alert');
    assert.equal((await write(180, 'delayed')).newAlerts, 0, 'a long observation gap cannot masquerade as consecutive checks');
    assert.equal((await write(181, 'ok')).activeAlerts, 0);
  } finally { Date.now = originalNow; }
});

test("unknown baseline markets stay informational, but losing a previously verified comparison alerts", async () => {
  const f = await fixture();
  const now = Date.now();
  const originalNow = Date.now;
  const write = async (minute, state) => {
    Date.now = () => now + minute * 60000;
    return (await f.store.writeComparisonHealth(new Request('https://board-store/api/market-data?comparisonHealth=1', {
      method: 'POST', body: JSON.stringify({ rows: [["bithumb", "LOCAL", state, ""]] }),
    }))).json();
  };
  try {
    for (const minute of [0, 15, 30, 45]) assert.equal((await write(minute, 'no_market')).activeAlerts, 0);
    await write(46, 'domestic');
    assert.equal((await write(60, 'no_market')).newAlerts, 0);
    assert.equal((await write(75, 'no_market')).newAlerts, 0);
    assert.equal((await write(90, 'no_market')).newAlerts, 1);
  } finally { Date.now = originalNow; }
});

test("confirmed incidents stay latched across monitoring gaps until actual recovery", async () => {
  const f = await fixture(), originalNow = Date.now, now = Date.now();
  const write = async (minute, state) => {
    Date.now = () => now + minute * 60000;
    return (await f.store.writeComparisonHealth(new Request("https://board-store/api/market-data?comparisonHealth=1", {
      method: "POST", body: JSON.stringify({ rows: [["upbit", "BTC", state, "coinbase"]] }),
    }))).json();
  };
  try {
    await write(0, "delayed"); await write(15, "delayed");
    assert.equal((await write(30, "delayed")).activeAlerts, 1);
    const afterGap = await write(180, "delayed");
    assert.equal(afterGap.activeAlerts, 1, "missing checks are not proof that an outage recovered");
    assert.equal(afterGap.newAlerts, 0, "an existing incident must not send duplicate alerts after a gap");
    assert.equal(afterGap.recoveredAlerts, 0);
    assert.equal((await write(181, "ok")).recoveredAlerts, 1);
    await write(200, "delayed");
    const unconfirmedGap = await write(300, "delayed");
    assert.equal(unconfirmedGap.activeAlerts, 0, "an unconfirmed streak still needs consecutive observations");
  } finally { Date.now = originalNow; }
});

test("futures source failures participate in private persistent alerts without resetting unrelated coin incidents", async () => {
  const f = await fixture();
  const originalNow = Date.now;
  const now = Date.now();
  try {
    for (const minute of [0, 15, 30]) {
      Date.now = () => now + minute * 60000;
      const response = await f.store.writeComparisonHealth(new Request('https://board-store/api/market-data?comparisonHealth=1', {
        method: 'POST', body: JSON.stringify({ rows: [['upbit', 'BTC', 'ok', 'coinbase']], sourceChecks: { coinbase_futures: false } }),
      }));
      assert.equal((await response.json()).newAlerts, minute === 30 ? 1 : 0);
    }
    assert.equal((await f.storage.get('comparison-health-v1')).sourceChecks.coinbase_futures, false);
    Date.now = () => now + 45 * 60000;
    const recovery = await f.store.writeComparisonHealth(new Request('https://board-store/api/market-data?comparisonHealth=1', {
      method: 'POST', body: JSON.stringify({ rows: [['upbit', 'BTC', 'ok', 'coinbase']], sourceChecks: { coinbase_futures: true } }),
    }));
    assert.equal((await recovery.json()).recoveredAlerts, 1);
  } finally { Date.now = originalNow; }
});

test("Coinbase futures use the new public gateway, coalesce refreshes and retain real clocks on failure", async () => {
  const f = await fixture();
  assert.equal((await f.request('/api/coinbase-futures', 'GET', undefined, null)).status, 401);
  const originalFetch = globalThis.fetch;
  const now = Date.now();
  const originalNow = Date.now;
  let calls = 0, fail = false;
  const instrument = { instrument_name: 'BTC_USDC-PERPETUAL', base_currency: 'BTC', kind: 'future', is_active: true,
    state: 'open', underlying_type: 'crypto', settlement_period: 'perpetual', instrument_type: 'linear', quote_currency: 'USDC', settlement_currency: 'USDC' };
  globalThis.fetch = async url => {
    calls++;
    assert.ok(String(url).startsWith('https://drb.coinbase.com/api/v2/public/') || String(url) === 'https://api.coinbase.com/v2/currencies/crypto');
    if (fail) throw new Error('upstream_unavailable');
    if (String(url).includes('/v2/currencies/crypto')) return Response.json({ data: [] });
    return Response.json({ result: String(url).includes('get_instruments') ? [instrument,
      { ...instrument, underlying_type: 'equity' }, { ...instrument, settlement_period: 'month' }, { ...instrument, instrument_name: 'BTC-PERP' }]
      : [{ instrument_name: instrument.instrument_name, last: 100, mark_price: 99, creation_timestamp: Date.now() }] });
  };
  try {
    const responses = await Promise.all([f.request('/api/coinbase-futures'), f.request('/api/coinbase-futures')]);
    const data = await responses[0].json();
    assert.equal(data.rows.length, 1);
    assert.equal(data.rows[0].priceUsd, 100);
    assert.equal(data.rows[0].markPrice, 99);
    assert.equal(data.rows[0].futuresPriceBasis, 'last');
    assert.equal(data.rows[0].priceCurrency, 'USDC');
    assert.equal(calls, 3, 'one catalog, identity catalog and bulk quote across concurrent readers');
    await f.request('/api/coinbase-futures');
    assert.equal(calls, 3);
    fail = true;
    Date.now = () => now + 130000;
    const failed = await (await f.request('/api/coinbase-futures')).json();
    assert.equal(failed.error, 'coinbase_futures_refresh_failed');
    assert.equal(failed.stale, true);
    assert.equal(failed.rows[0].futuresQuoteAt, data.rows[0].futuresQuoteAt);
    assert.equal(failed.observedAt, data.observedAt);
    assert.equal(calls, 4, 'catalog is shared for an hour, failures do not fan out per contract');
  } finally { globalThis.fetch = originalFetch; Date.now = originalNow; }
});

test("retired grades and KuCoin are stripped from legacy snapshots and saved settings", async () => {
  const f = await fixture();
  const payload = {
    generatedAt: Math.floor(Date.now() / 1000),
    boards: { binance: [{ symbol: "BTC", pair: "BTC/USDT", apywaRating: { grade: "A+" } }], kucoin: [{ symbol: "BTC" }] },
    apywaRatings: { rows: [{ grade: "A+" }] }, stats: { kucoin: { total: 1 } },
    spotMarketStatus: { kucoin: { quotesError: "unavailable" } },
    refreshIssues: { apywa: "login_required", kucoin_spot: "unavailable" },
    refreshHealth: { state: "degraded", needsAttention: true, components: {
      upbit: { state: "healthy", needsAttention: false },
      apywa: { state: "degraded", needsAttention: true }, kucoin_spot: { state: "degraded", needsAttention: true },
    }, events: [{ component: "apywa", kind: "failure" }] },
  };
  assert.equal((await f.store.writeMarketData(new Request("https://worker.example/api/market-data",
    { method: "POST", body: JSON.stringify(payload) }))).status, 200);
  const stored = await f.store.readMarketData();
  assert.deepEqual(stored.refreshHealth.components, { upbit: { state: "healthy", needsAttention: false } });
  assert.equal(stored.refreshHealth.state, "healthy");
  for (const suffix of ["", "?scope=market", "?scope=audit", "?scope=search"]) {
    const result = await (await f.request("/api/market-data" + suffix)).json();
    assert.equal(result.boards.kucoin, undefined);
    assert.equal(result.stats.kucoin, undefined);
    assert.equal(result.apywaRatings, undefined);
    assert.equal(result.boards.binance[0].apywaRating, undefined);
    assert.deepEqual(result.refreshIssues, {});
  }
});

test("retired KuCoin bridge keeps authentication and never fetches upstream data", async () => {
  const f = await fixture();
  assert.equal((await f.request('/api/kucoin-spot?part=market', 'GET', undefined, null)).status, 401);
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => { assert.fail('retired source requested'); };
  try {
    for (const part of ['market', 'stream', 'https://evil.example/']) {
      assert.equal((await f.request('/api/kucoin-spot?part=' + part)).status, 410);
    }
    assert.equal((await f.store.probeComparisonSource('kucoin_spot')).status, 410);
  } finally { globalThis.fetch = originalFetch; }
});
test("Bithumb internal circulation validates the original identity, source clock, zero and network status", () => {
  const now = Date.parse('2026-12-08T01:42:49+09:00');
  const data = { coinType: 'C0101', mktType: 'C0100', accumulationDepositAmt: '49491', depositChangeRate: '-0.02', timestamp: '2026-12-08 01:40:29' };
  const value = parseBithumbInternalSupply({ status: 200, data }, 'C0101', now);
  assert.equal(value.quantity, '49491');
  assert.equal(value.sourceAt, now / 1000 - 140);
  assert.equal(value.changeRate, '-0.02');
  assert.equal(parseBithumbInternalSupply({ status: 200, data: { ...data, accumulationDepositAmt: '0' } }, 'C0101', now).quantity, '0');
  for (const change of [{ coinType: 'C0102' }, { mktType: 'C0101' }, { accumulationDepositAmt: null },
    { accumulationDepositAmt: false }, { accumulationDepositAmt: '-1' }, { timestamp: '2026-12-09 00:00:00' }, { timestamp: '2026-02-31 00:00:00' }]) {
    assert.throws(() => parseBithumbInternalSupply({ status: 200, data: { ...data, ...change } }, 'C0101', now));
  }
  const networks = { status: 200, data: { coinType: 'C0101', coinSymbol: 'BTC', networkInfoList: [
    { networkKey: 'N0101', networkName: 'Bitcoin', isDepositAvailable: true, isWithdrawAvailable: false }] } };
  assert.deepEqual(parseBithumbNetworks(networks, 'C0101', 'BTC'), [{ key: 'N0101', name: 'Bitcoin', deposit: true, withdraw: false }]);
  assert.throws(() => parseBithumbNetworks(networks, 'C0101', 'ETH'));
});

test("Bithumb audit live reads are authenticated, bounded, coalesced and keep verified amounts after failure", async () => {
  const f = await fixture();
  const now = Date.now();
  const boards = { bithumb: [{ coinType: 'C0101', symbol: 'BTC', pair: 'BTC/KRW', englishName: 'Bitcoin' }] };
  const seed = { source: 'bithumb_internal_supply', assets: { BTC: { coinType: 'C0101', symbol: 'BTC', englishName: 'Bitcoin', quantity: '49000', sourceAt: Math.floor(now / 1000) - 700, checkedAt: Math.floor(now / 1000) - 700 } } };
  assert.equal((await f.store.writeMarketData(new Request('https://worker.example/api/market-data', { method: 'POST', body: JSON.stringify({ generatedAt: Math.floor(now / 1000), boards, bithumbAudit: seed }) }))).status, 200);
  assert.equal((await (await f.request('/api/market-data?scope=audit')).json()).bithumbAudit.assets.BTC.quantity, '49000');
  assert.equal((await (await f.request('/api/market-data?scope=market')).json()).bithumbAudit, undefined);
  assert.equal((await f.request('/api/bithumb-audit?coins=C0101', 'GET', undefined, null)).status, 401);
  assert.equal((await f.request('/api/bithumb-audit?coins=https://evil.example')).status, 400);
  assert.equal((await f.request('/api/bithumb-audit?coins=' + Array.from({ length: 11 }, (_, index) => 'C' + String(index + 1000)).join(','))).status, 400);
  assert.equal((await f.request('/api/bithumb-audit?coins=C9999')).status, 400);
  const originalFetch = globalThis.fetch, originalNow = Date.now;
  let calls = 0, failed = false, amount = '49491';
  globalThis.fetch = async (url, options) => {
    calls++;
    assert.equal(new Headers(options?.headers).get('Authorization'), null);
    assert.equal(new Headers(options?.headers).get('Cookie'), null);
    if (failed) throw new Error('source_unavailable');
    if (String(url) === 'https://gw.bithumb.com/exchange/v1/trade/accumulation/deposit/C0101-C0100') return Response.json({ status: 200, data: {
      coinType: 'C0101', mktType: 'C0100', accumulationDepositAmt: amount, depositChangeRate: '-0.02',
      timestamp: new Date(Date.now() + 32400000).toISOString().slice(0, 19).replace('T', ' ') } });
    assert.equal(String(url), 'https://gw.bithumb.com/exchange/v1/coin-inout/info/C0101');
    return Response.json({ status: 200, data: { coinType: 'C0101', coinSymbol: 'BTC', networkInfoList: [
      { networkKey: 'N0101', networkName: 'Bitcoin', isDepositAvailable: true, isWithdrawAvailable: false }] } });
  };
  try {
    const responses = await Promise.all([f.request('/api/bithumb-audit?coins=C0101'), f.request('/api/bithumb-audit?coins=C0101')]);
    const first = (await responses[0].json()).assets.BTC;
    assert.equal(first.quantity, '49491');
    assert.equal(first.networks[0].withdraw, false);
    assert.equal(calls, 2, 'concurrent readers share one quantity request and one network request');
    await f.request('/api/bithumb-audit?coins=C0101');
    assert.equal(calls, 2);
    Date.now = () => now + 61000;
    failed = true;
    const last = (await (await f.request('/api/bithumb-audit?coins=C0101')).json()).assets.BTC;
    assert.equal(last.quantity, first.quantity);
    assert.equal(last.sourceAt, first.sourceAt);
    assert.equal(last.checkedAt, first.checkedAt);
    assert.equal(last.quantityError, true);
    await f.request('/api/bithumb-audit?coins=C0101');
    assert.equal(calls, 3, 'a failed quantity read backs off; valid network metadata is not refetched');
    Date.now = () => now + 92000; failed = false; amount = '0';
    const recovered = (await (await f.request('/api/bithumb-audit?coins=C0101')).json()).assets.BTC;
    assert.equal(recovered.quantity, '0');
    assert.equal(recovered.quantityError, undefined);
    assert.ok(recovered.sourceAt > first.sourceAt);
  } finally { globalThis.fetch = originalFetch; Date.now = originalNow; }
});

test("resource monitoring refreshes shared sources and cannot promote old snapshots or failed caches", async () => {
  const f = await fixture();
  const now = Date.now();
  let failed = false, newsSyncFailed = false;
  f.store.handleL2FeesRequest = async layer => Response.json({ fetchedAt: now, stale: failed,
    rows: [{ total24h: layer === 'l1' ? 0 : 1 }] });
  f.store.refreshNewsStore = async () => ({ stale: failed, coinNewsSynced: !newsSyncFailed, store: { fetchedAt: now, items: [{ id: 'news' }] } });
  const market = { generatedAt: Math.floor(now / 1000), futuresListings: Object.fromEntries(
    ['binance', 'bybit', 'okx', 'coinbase', 'bitget', 'gateio'].map(exchange => [exchange,
      { version: 2, quoteAsset: exchange === 'coinbase' ? 'USDC' : 'USDT', observedAt: now / 1000,
        assets: { TREE: ['Treehouse'] }, links: { TREE: 'verified-contract' } }])), refreshHealth: { components: {
    defillama: { state: 'healthy', lastSuccessAt: Math.floor(now / 1000) },
    apywa: { state: 'healthy', lastSuccessAt: Math.floor(now / 1000) - 3600 },
  } } };
  f.store.readMarketData = async () => market;
  const read = async () => (await (await f.store.probeComparisonSource('resources')).json()).sourceChecks;
  assert.deepEqual(await read(), { l1fees: true, l2fees: true, news: true, telegram: false, market_snapshot: true, futures_listings: true, defillama: true, notice_catalog: false, notice_market_caps: false });
  const catalog = market.futuresListings.binance;
  for (const invalid of [{ observedAt: now / 1000 - 12 * 3600 }, { quoteAsset: 'USDC' }, { error: 'fetch_failed' }, { assets: {} }, { links: {} }]) {
    market.futuresListings.binance = { ...catalog, ...invalid };
    const status = await read();
    assert.equal(status.market_snapshot, true);
    assert.equal(status.futures_listings, false, 'live prices or a fresh snapshot cannot hide missing or stale futures listings');
  }
  delete market.futuresListings.binance;
  assert.equal((await read()).futures_listings, false);
  market.futuresListings.binance = catalog;
  const channels = ['BChoSN', 'umjuninsight', 'deganlululala', 'enjoymyhobby', 'officialunivercityofcrypto', 'JoshuaDeukKOR', 'fireant_crypto', 'shrimp_notice'];
  await f.storage.put('coin-issues:telegram-status-v1', Object.fromEntries(channels.map(channel => [channel, { lastSuccessAt: now }])));
  assert.equal((await read()).telegram, true);
  await f.storage.put('coin-issues:telegram-status-v1', Object.fromEntries(channels.map(channel => [channel, { lastSuccessAt: now - 1800001 }])));
  assert.equal((await read()).telegram, false, 'old successful checks cannot hide a stopped collector');
  newsSyncFailed = true;
  assert.equal((await read()).news, false, 'a successful feed cannot hide failed coin indexing from the existing news monitor');
  newsSyncFailed = false;
  failed = true;
  market.generatedAt -= 1801;
  const stale = await read();
  assert.equal(stale.futures_listings, true, 'catalog freshness is checked independently of snapshot age');
  assert.equal(Object.entries(stale).filter(([key]) => key !== 'futures_listings').every(([, value]) => value === false), true);
  for (const token of ['', f.memberToken, f.adminToken]) {
    assert.equal((await f.rawRequest('/api/market-data?probeComparison=resources', 'GET', undefined, token, { 'X-Market-Data-Sync': '1' })).status, 401);
  }
});

test("only bounded known resource source checks are accepted and their details stay private", async () => {
  const f = await fixture();
  const write = sourceChecks => f.store.writeComparisonHealth(new Request('https://board-store/api/market-data?comparisonHealth=1', {
    method: 'POST', body: JSON.stringify({ rows: [['upbit', 'BTC', 'ok', 'coinbase']], sourceChecks }),
  }));
  const sourceChecks = Object.fromEntries(['binance_futures', 'coinbase_futures', 'bybit_futures', 'futures_listings', 'news', 'telegram', 'l1fees', 'l2fees', 'market_snapshot', 'defillama'].map(key => [key, false]));
  assert.equal((await write(sourceChecks)).status, 200);
  assert.equal((await write({ arbitrary_url: true })).status, 400);
  assert.equal((await write({ news: 'healthy' })).status, 400);
  assert.deepEqual((await f.storage.get('comparison-health-v1')).sourceChecks, sourceChecks);
  assert.deepEqual((await f.storage.get('comparison-health-v1')).events[0].sourceChecks, sourceChecks);
});

test('listing identity review is bounded and private without changing healthy per-coin or alert delivery state', async () => {
  const f = await fixture();
  const review = [['upbit', 'NEWCOIN', 'gateio', 'Example Network', 'Example Network Token', 'name_variant']];
  const write = listingIdentityReview => f.store.writeComparisonHealth(new Request('https://board-store/api/market-data?comparisonHealth=1', {
    method: 'POST', body: JSON.stringify({ rows: [['upbit', 'NEWCOIN', 'ok', 'coinbase']],
      sourceChecks: { notice_catalog: false }, listingIdentityReview }),
  }));
  await f.storage.put('chain-alert-exchange-state-v1', { marker: 'keep-unchanged' });
  assert.equal((await write(review)).status, 200);
  const saved = await f.storage.get('comparison-health-v1');
  assert.deepEqual(saved.listingIdentityReview, review);
  assert.equal(saved.rows[0][2], 'ok');
  assert.deepEqual(await f.storage.get('chain-alert-exchange-state-v1'), { marker: 'keep-unchanged' });
  for (const invalid of [{}, Array(201).fill(review[0]),
    Array(100).fill(['upbit', 'NEWCOIN', 'gateio', 'X'.repeat(120), 'Y'.repeat(120), 'unmatched_name']),
    [[...review[0].slice(0, 5), 'auto_approve']],
    [['upbit', 'NEWCOIN', 'unknown', 'Example', 'Example Token', 'name_variant']],
    [['upbit', 'NEWCOIN', 'gateio', 'bad\nname', 'Example Token', 'name_variant']]]) {
    assert.equal((await write(invalid)).status, 400);
  }
  assert.equal((await f.request('/api/admin/refresh-history', 'POST', {}, f.adminToken)).status, 401);
});

test("an empty or malformed HTTP 200 news feed cannot advance the last successful fetch time", async () => {
  const f = await fixture();
  const originalFetch = globalThis.fetch;
  const old = { fetchedAt: Date.now() - 3600000, seededAt: Date.now(), items: [{ id: 1, headline: 'Kept' }] };
  f.store.readNewsStore = async () => old;
  try {
    for (const source of [[], {}, [{ id: 0 }]]) {
      globalThis.fetch = async () => Response.json(source);
      const result = await f.store.loadNewsStore();
      assert.equal(result.stale, true);
      assert.equal(result.store.fetchedAt, old.fetchedAt);
      assert.equal(result.store.items[0].headline, 'Kept');
    }
  } finally { globalThis.fetch = originalFetch; }
});

test("news recovery coalesces concurrent requests, backs off on failure, and retries without renewing old data", async () => {
  const f = await fixture();
  const originalNow = Date.now;
  let now = Date.now(), calls = 0, stale = true;
  const old = { fetchedAt: now - 3600000, items: [{ id: 'kept' }] };
  f.store.readNewsStore = async () => old;
  f.store.loadNewsStore = async () => { calls++; return { store: old, stale }; };
  Date.now = () => now;
  try {
    await Promise.all([f.store.refreshNewsStore(), f.store.refreshNewsStore(true)]);
    assert.equal(calls, 1);
    const failed = await f.store.refreshNewsStore(true);
    assert.equal(calls, 1);
    assert.equal(failed.stale, true);
    assert.equal(failed.store.fetchedAt, old.fetchedAt);
    now += 60001; stale = false;
    assert.equal((await f.store.refreshNewsStore()).stale, false);
    assert.equal(calls, 2);
  } finally { Date.now = originalNow; }
});

test("additional comparison feeds accept only valid USDT spot products and success envelopes", () => {
  assert.deepEqual(normalizeAdditionalSpotQuotes("gateio", [{ currency_pair: "XCN_USDT", last: "0.004" }, { currency_pair: "XCN_BTC", last: "10" }]), { XCN: 0.004 });
  assert.deepEqual(normalizeAdditionalSpotQuotes("bybit", { retCode: 0, result: { category: "spot", list: [{ symbol: "NEOUSDT", lastPrice: "2" }, { symbol: "NEOUSDC", lastPrice: "999" }] } }), { NEO: 2 });
  assert.throws(() => normalizeAdditionalSpotQuotes("bybit", { retCode: 0, result: { category: "linear", list: [] } }));
  assert.deepEqual(normalizeAdditionalSpotQuotes("bitget", { code: "00000", data: [{ symbol: "XCNUSDT", lastPr: "0.004" }, { symbol: "BADUSDT", lastPr: "0" }] }), { XCN: 0.004 });
  assert.throws(() => normalizeAdditionalSpotQuotes("bitget", { code: "40000", data: [] }));
  assert.deepEqual(normalizeAdditionalSpotQuotes("okx", { code: "0", data: [
    { instType: "SPOT", instId: "NEO-USDT", last: "2" }, { instType: "SWAP", instId: "NEO-USDT-SWAP", last: "999" },
    { instType: "SPOT", instId: "NEO-USDC", last: "999" }, { instType: "SPOT", instId: "BAD-USDT", last: "NaN" },
  ] }), { NEO: 2 });
});

test("comparison identity catalogs reject derivatives, outliers and conflicting asset IDs", () => {
  const asset = { category: "Spot", pair: "XCN/USDT", quote_currency_id: "usdt-tether", base_currency_name: "Onyxcoin", base_currency_id: "xcn-chain" };
  assert.deepEqual(normalizeComparisonCatalog([asset, { ...asset, category: "Futures", pair: "BAD/USDT" }, { ...asset, pair: "OUT/USDT", outlier: true }]), { XCN: ["Onyxcoin", "xcn-chain"] });
  assert.throws(() => normalizeComparisonCatalog([asset, { ...asset, base_currency_id: "xcn-unrelated" }]));
  assert.throws(() => normalizeComparisonCatalog([{ ...asset, quote_currency_id: "usdc-usd-coin" }]));
});

test("official Gate names repair missing identities without admitting delisted or unquoted currencies", () => {
  const assets = normalizeGateComparisonCatalog([
    { currency: "KGEN", name: "KGeN", delisted: false },
    { currency: "MLK", name: "MiL.k", delisted: false },
    { currency: "ZBT", name: "ZEROBASE", delisted: false },
    { currency: "OLD", name: "Old", delisted: true },
    { currency: "MISSING", name: "Not a USDT market", delisted: false },
  ], { KGEN: 1, MLK: 2, ZBT: 3, OLD: 4 });
  assert.deepEqual(assets, { KGEN: ["KGeN", "gate-kgen"], MLK: ["MiL.k", "gate-mlk"], ZBT: ["ZEROBASE", "gate-zbt"] });
});

test("free identity fallback rejects ticker collisions and bounds the reviewed XDP listing to OKX spot", () => {
  const coins = [
    { symbol: "AI", name: "Gensyn", id: "ai-gensyn", is_active: true },
    { symbol: "AI", name: "Sleepless AI", id: "ai-sleepless-ai", is_active: true },
    { symbol: "KGEN", name: "KGeN", id: "kgen-kgen", is_active: true },
    { symbol: "OLD", name: "Old", id: "old-asset", is_active: false },
  ];
  assert.deepEqual(normalizeUniqueCoinCatalog(coins, { AI: 1, KGEN: 1, OLD: 1, XDP: 1 }, "okx"), {
    KGEN: ["KGeN", "kgen-kgen"], XDP: ["Doppler Finance", "okx-doppler-finance"],
  });
  assert.deepEqual(normalizeUniqueCoinCatalog(coins, { KGEN: 1 }, "okx"), { KGEN: ["KGeN", "kgen-kgen"] });
  assert.deepEqual(normalizeUniqueCoinCatalog(coins, { KGEN: 1, XDP: 1 }, "bybit"), { KGEN: ["KGeN", "kgen-kgen"] });
});

test("a paid exchange catalog failure uses the free metadata endpoint while prices remain official", async () => {
  const { request } = await fixture();
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async url => {
    const value = String(url);
    if (value.includes("/exchanges/")) return new Response("payment_required", { status: 402 });
    if (value.endsWith("/v1/coins")) return Response.json([{ symbol: "KGEN", name: "KGeN", id: "kgen-kgen", is_active: true }]);
    if (value.includes("okx")) return Response.json({ code: "0", data: [{ instType: "SPOT", instId: "XDP-USDT", last: "0.02" }] });
    throw new Error("unexpected_source");
  };
  try {
    const response = await request("/api/price-difference-quotes?exchange=okx");
    const value = await response.json();
    assert.equal(response.status, 200);
    assert.equal(value.prices.XDP, 0.02);
    assert.deepEqual(value.assets.XDP, ["Doppler Finance", "okx-doppler-finance"]);
    assert.equal(value.identityError, "");
  } finally { globalThis.fetch = originalFetch; }
});

test("blocked quote transport still provides bounded independent identities without inventing quotes or accepting ticker collisions", async () => {
  const { request, store, storage } = await fixture();
  store.readMarketData = async () => ({ boards: { upbit: [{ symbol: 'KGEN' }, { symbol: 'CLASH' }], bithumb: [{ symbol: 'PCI' }] } });
  const originalFetch = globalThis.fetch;
  let catalogs = 0;
  globalThis.fetch = async url => {
    if (String(url).endsWith('/v1/coins')) {
      catalogs++;
      return Response.json([
        { symbol: 'KGEN', name: 'KGeN', id: 'kgen-kgen', is_active: true },
        { symbol: 'PCI', name: 'PayProtocol Paycoin', id: 'pci-paycoin', is_active: true },
        { symbol: 'CLASH', name: 'Project A', id: 'clash-a', is_active: true },
        { symbol: 'CLASH', name: 'Project B', id: 'clash-b', is_active: true },
        { symbol: 'NOTLOCAL', name: 'Not Local', id: 'notlocal-project', is_active: true },
      ]);
    }
    return new Response('upstream_blocked', { status: 403 });
  };
  try {
    for (const board of ['bybit', 'bitget']) {
      const response = await request(`/api/price-difference-quotes?exchange=${board}`);
      const value = await response.json();
      assert.equal(response.status, 503);
      assert.deepEqual(value.prices, {});
      assert.equal(value.observedAt, 0);
      assert.deepEqual(value.assets, { KGEN: ['KGeN', 'kgen-kgen'], PCI: ['PayProtocol Paycoin', 'pci-paycoin'] });
      assert.equal(value.identityError, '');
      assert.equal(value.identityCandidatesOnly, true);
      assert.ok(value.catalogAt > 0);
      assert.deepEqual((await storage.get(`price-difference-quotes-v1:${board}`)).prices, {});
    }
    assert.equal(catalogs, 1, 'blocked sources share one metadata fetch');
    assert.equal((await request('/api/price-difference-quotes?exchange=bitget', 'GET', undefined, '')).status, 401);
  } finally { globalThis.fetch = originalFetch; }
});

test("server health cannot promote unquoted identity candidates into verified overseas listings", async () => {
  const { store } = await fixture();
  store.readMarketData = async () => ({ boards: { upbit: [{ symbol: 'KGEN', englishName: 'KGeN' }] } });
  store.readComparisonFx = async () => null;
  store.handleComparisonQuotesRequest = async url => {
    const board = url.searchParams.get('exchange');
    return Response.json({ prices: board === 'upbit' ? { KGEN: 1000 } : {}, observedAt: Date.now(),
      ...(board === 'bybit' ? { assets: { KGEN: ['KGeN', 'kgen-kgen'] }, catalogAt: Date.now(), identityCandidatesOnly: true } : {}) });
  };
  const result = await (await store.probeComparisonSource('audit')).json();
  assert.deepEqual(result.references.find(source => source.board === 'bybit').rows, []);
});

test("an unavailable aggregator cannot suppress the reviewed official XDP spot identity", async () => {
  const { request } = await fixture();
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async url => String(url).includes("coinpaprika")
    ? new Response("unavailable", { status: 402 })
    : Response.json({ code: "0", data: [{ instType: "SPOT", instId: "XDP-USDT", last: "0.02" }] });
  try {
    const value = await (await request("/api/price-difference-quotes?exchange=okx")).json();
    assert.deepEqual(value.assets, { XDP: ["Doppler Finance", "okx-doppler-finance"] });
    assert.equal(value.identityPartial, true);
    assert.equal(value.identityError, "");
    assert.equal(value.prices.XDP, 0.02);
  } finally { globalThis.fetch = originalFetch; }
});

test("a partial official fallback preserves verified identities and retries before a six-hour cache can freeze it", async () => {
  const f = await fixture(), previousFetch = globalThis.fetch, previousNow = Date.now;
  let now = Date.now(), recovered = false, catalogCalls = 0;
  const priorAt = now - 7 * 3600000;
  await f.storage.put('price-difference-catalog-v4:okx', { assets: { BTC: ['Bitcoin', 'btc-bitcoin'] },
    source: 'CoinPaprika', fetchedAt: priorAt, checkedAt: priorAt, error: '' });
  Date.now = () => now;
  globalThis.fetch = async url => {
    if (String(url).includes('coinpaprika')) {
      catalogCalls++;
      if (!recovered) return new Response('provider unavailable', { status: 402 });
      return Response.json([{ category: 'Spot', pair: 'BTC/USDT', quote_currency_id: 'usdt-tether',
        base_currency_name: 'Bitcoin', base_currency_id: 'btc-bitcoin' }]);
    }
    throw new Error('unexpected network source');
  };
  try {
    const partial = await f.store.readComparisonCatalog('okx', { BTC: 60000, XDP: .02 });
    assert.deepEqual(partial.assets.BTC, ['Bitcoin', 'btc-bitcoin']);
    assert.deepEqual(partial.assets.XDP, ['Doppler Finance', 'okx-doppler-finance']);
    assert.equal(partial.fetchedAt, priorAt, 'unverified cached identities do not receive a new verification time');
    assert.equal(partial.partial, true);
    const afterFailure = catalogCalls;
    await f.store.readComparisonCatalog('okx', { BTC: 60000, XDP: .02 });
    assert.equal(catalogCalls, afterFailure, 'a partial result still backs off');
    now += 300001; recovered = true;
    const full = await f.store.readComparisonCatalog('okx', { BTC: 60000, XDP: .02 });
    assert.ok(catalogCalls > afterFailure, 'partial catalog retries after five minutes, not six hours');
    assert.equal(full.partial, undefined);
    assert.equal(full.fetchedAt, now);
  } finally { globalThis.fetch = previousFetch; Date.now = previousNow; }
});

test("four additional exchanges cache quote data separately from shared asset catalogs", async () => {
  const { request, storage } = await fixture();
  const originalFetch = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (url) => {
    const text = String(url); calls.push(text);
    if (text.includes("coinpaprika")) return Response.json([{ category: "Spot", pair: "XCN/USDT", quote_currency_id: "usdt-tether", base_currency_name: "Onyxcoin", base_currency_id: "xcn-chain" }]);
    if (text.includes("spot/currencies")) return Response.json([{ currency: "XCN", name: "Onyxcoin", delisted: false }]);
    if (text.includes("gateio")) return Response.json([{ currency_pair: "XCN_USDT", last: "0.004" }]);
    if (text.includes("bybit")) return Response.json({ retCode: 0, result: { category: "spot", list: [{ symbol: "XCNUSDT", lastPrice: "0.004" }] } });
    if (text.includes("bitget")) return Response.json({ code: "00000", data: [{ symbol: "XCNUSDT", lastPr: "0.004" }] });
    if (text.includes("okx")) return Response.json({ code: "0", data: [{ instType: "SPOT", instId: "XCN-USDT", last: "0.004" }] });
    throw new Error("unexpected_source");
  };
  try {
    for (const board of ["gateio", "bybit", "bitget", "okx"]) {
      const responses = await Promise.all([request(`/api/price-difference-quotes?exchange=${board}`), request(`/api/price-difference-quotes?exchange=${board}`)]);
      for (const response of responses) {
        assert.equal(response.status, 200);
        const value = await response.json();
        assert.equal(value.prices.XCN, 0.004);
        assert.deepEqual(value.assets.XCN, ["Onyxcoin", board === "gateio" ? "gate-xcn" : "xcn-chain"]);
        assert.equal(value.identitySource, board === "gateio" ? "Gate official currencies" : "CoinPaprika");
      }
      const cached = await storage.get(`price-difference-quotes-v1:${board}`);
      assert.equal(cached.assets, undefined);
      assert.ok((await storage.get(`price-difference-catalog-v4:${board}`)).assets.XCN);
    }
    assert.equal(calls.length, 8);
  } finally { globalThis.fetch = originalFetch; }
});

test("Coinbase official currency names accompany USD quotes without promoting unverified caps", async () => {
  const { request } = await fixture();
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async url => String(url).endsWith('/currencies')
    ? Response.json([{ id: 'CAP', name: 'Cap' }, { id: 'GRVT', name: 'Grvt' }, { id: 'OTHER', name: 'Other' }])
    : Response.json({ 'CAP-USD': { stats_24hour: { last: '1' } }, 'GRVT-USD': { stats_24hour: { last: '2' } } });
  try {
    const response = await request('/api/price-difference-quotes?exchange=coinbase');
    const payload = await response.json();
    assert.equal(response.status, 200);
    assert.deepEqual(payload.assets, { CAP: ['Cap', 'coinbase-cap'], GRVT: ['Grvt', 'coinbase-grvt'] });
    assert.equal(payload.identitySource, 'Coinbase official currencies');
    assert.equal(payload.marketIdentityVerified, undefined);
    assert.deepEqual(payload.prices, { CAP: 1, GRVT: 2 });
  } finally { globalThis.fetch = originalFetch; }
});

test("catalog failures preserve bounded identity age but never relabel or renew an expired identity", async () => {
  const { request, storage } = await fixture();
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (url) => {
    if (String(url).includes("spot/currencies")) throw new Error("identity_provider_unavailable");
    return Response.json([{ currency_pair: "XCN_USDT", last: "0.004" }]);
  };
  try {
    for (const hours of [8, 25]) {
      const at = Date.now() - hours * 3600000;
      await storage.put("price-difference-catalog-v4:gateio", { assets: { XCN: ["Onyxcoin", "xcn-chain"] }, fetchedAt: at, checkedAt: 0 });
      const value = await (await request("/api/price-difference-quotes?exchange=gateio")).json();
      assert.equal(value.prices.XCN, 0.004);
      assert.equal(value.catalogAt, at);
      assert.equal(value.identityError, "identity_catalog_refresh_failed");
      assert.deepEqual(value.assets, hours === 8 ? { XCN: ["Onyxcoin", "xcn-chain"] } : {});
    }
  } finally { globalThis.fetch = originalFetch; }
});

test("new uploads do not await stale-file cleanup and concurrent starts share cleanup", { timeout: 5000 }, async () => {
  const { store, request } = await fixture({ write: true });
  const tasks = [];
  store.state.waitUntil = (task) => tasks.push(task);
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  let cleanups = 0;
  store.cleanupExpiredMediaUploads = async () => { cleanups += 1; await gate; };
  try {
    for (let i = 0; i < 2; i += 1) {
      const response = await request("/api/board/media/uploads", "POST", { fileName: "test.txt", size: 10 });
      assert.equal(response.status, 201);
      assert.ok((await response.json()).uploadId);
    }
    assert.equal(cleanups, 1);
    assert.equal(tasks.length, 2);
  } finally {
    release();
    await Promise.all(tasks);
  }
  assert.equal(store.mediaUploadCleanupPromise, null);
});

const fxSource = (rate = 1333.56, at = Date.now()) => ({ success: true, source: "currency-converter.live",
  data: { from: "USD", to: "KRW", rate, quote: { ts: at, as_of: new Date(at).toISOString(), status: "live" } } });
const naverFxSource = (at = Date.now(), status = "OPEN") => ({ exchangeInfo: { reutersCode: "FX_USDKRW", symbolCode: "USD", unit: "KRW",
  stockExchangeType: { code: "HANA" }, closePrice: "1,333.20", localTradedAt: new Date(at).toISOString(), marketStatus: status, priceDataType: "NOTICE_ROUND" } });
const yahooFxSource = (at = Date.now()) => ({ chart: { error: null, result: [{ meta: { symbol: "KRW=X", currency: "KRW", instrumentType: "CURRENCY",
  longName: "USD/KRW", regularMarketPrice: 1333.38, regularMarketTime: Math.floor(at / 1000) } }] } });

test("bank notices and backup FX validate the pair, source, quote time and closure status", () => {
  const now = Date.parse('2026-11-02T00:05:00Z');
  const bank = normalizeNaverComparisonFx(naverFxSource(now - 60000), now);
  assert.equal(bank.rate, 1333.20); assert.equal(bank.source, 'naver_hana');
  assert.equal(bank.basis, 'bank_notice'); assert.equal(bank.asOf, now - 60000);
  const closed = normalizeNaverComparisonFx(naverFxSource(now - 48 * 3600000, 'CLOSE'), now);
  assert.equal(comparisonFxUsable(closed, now), true);
  assert.equal(comparisonFxUsable({ ...closed, checkedAt: now + 600000 }, now + 600000), false, 'a failed fetch cannot renew the market-status verification');
  for (const fields of [{ unit: 'USD' }, { symbolCode: 'JPY' }, { reutersCode: 'FX_USDJPY' }, { closePrice: '0' },
    { closePrice: true }, { localTradedAt: new Date(now).toISOString().replace('Z', '') },
    { localTradedAt: new Date(now + 60000).toISOString() }, { marketStatus: 'UNKNOWN' },
    { localTradedAt: new Date(now - 600000).toISOString() }]) {
    const bad = naverFxSource(now); Object.assign(bad.exchangeInfo, fields);
    assert.throws(() => normalizeNaverComparisonFx(bad, now));
  }
  assert.equal(normalizeYahooComparisonFx(yahooFxSource(now), now).source, 'yahoo_finance');
  for (const fields of [{ symbol: 'JPY=X' }, { currency: 'USD' }, { regularMarketPrice: 0 },
    { regularMarketTime: (now + 60000) / 1000 }, { regularMarketTime: (now - 600000) / 1000 }]) {
    const bad = yahooFxSource(now); Object.assign(bad.chart.result[0].meta, fields);
    assert.throws(() => normalizeYahooComparisonFx(bad, now));
  }
});

test("a delayed primary FX observation switches to a fresh backup without loosening freshness", async () => {
  const { request } = await fixture(); const previous = globalThis.fetch; const calls = [];
  globalThis.fetch = async url => {
    calls.push(String(url));
    if (String(url).includes('naver.com')) return Response.json(naverFxSource(Date.now() - 7200000));
    if (String(url).includes('yahoo.com')) return Response.json(yahooFxSource());
    throw new Error('unexpected third provider');
  };
  try {
    for (const response of await Promise.all([request('/api/price-difference-fx'), request('/api/price-difference-fx')])) {
      assert.equal(response.status, 200); const payload = await response.json();
      assert.equal(payload.source, 'yahoo_finance'); assert.equal(payload.stale, false);
      assert.ok(Date.now() - payload.asOf < 5000);
    }
    assert.equal(calls.length, 2);
  } finally { globalThis.fetch = previous; }
});

test("the minute cron warms shared FX without fetching quiet Telegram channels, starting backups or opening an anonymous route", async () => {
  const f = await fixture(), tasks = [], previous = globalThis.fetch; let calls = 0;
  let monitorCalls = 0, exchangeCalls = 0;
  f.store.refreshChainMonitor = async () => { monitorCalls++; return { checkedAt: Date.now(), errors: [] }; };
  f.store.refreshExchangeAlerts = async () => { exchangeCalls++; };
  globalThis.fetch = async () => { calls++; return Response.json(naverFxSource()); };
  Object.defineProperty(f.env, 'BACKUP_BUCKET', { get() { throw new Error('minute cron must not touch backups'); } });
  try {
    assert.equal((await f.request('/internal/comparison-fx-warm', 'POST', {}, '')).status, 404);
    await worker.scheduled({ cron: '* * * * *' }, f.env, { waitUntil: task => tasks.push(task) });
    await Promise.all(tasks);
    assert.equal((await f.storage.get('price-difference-fx-v2')).source, 'naver_hana');
    assert.equal(calls, 1);
    assert.equal(monitorCalls, 1, 'the existing minute cron also runs the chain monitor');
    assert.equal(exchangeCalls, 1, 'exchange notices run in their own minute task without visitors');
    assert.equal((await f.request('/internal/chain-monitor-warm', 'POST', {}, '')).status, 404);
    assert.equal((await f.request('/internal/exchange-alerts-warm', 'POST', {}, '')).status, 404);
    assert.equal((await f.request('/api/chain-monitor', 'GET', undefined, '')).status, 401);
    assert.equal((await f.request('/api/market-data?probeComparison=notification_test', 'GET', undefined, '')).status, 401);
    assert.equal((await f.rawRequest('/api/market-data?probeComparison=notification_test', 'GET', undefined, f.adminToken, { 'X-Market-Data-Sync': '1' })).status, 401);
    assert.equal((await f.request('/api/price-difference-fx')).status, 200);
    assert.equal(calls, 1, 'visitors reuse the prewarmed quote');
  } finally { globalThis.fetch = previous; }
});

test("snapshot FX warming is nonblocking and reuses the shared refresh", async () => {
  const f = await fixture(), previous = globalThis.fetch, tasks = []; let calls = 0, release;
  f.store.readMarketData = async () => ({ generatedAt: 123, boards: {} });
  f.store.state.waitUntil = task => tasks.push(task);
  const gate = new Promise(resolve => { release = resolve; });
  globalThis.fetch = async () => { calls++; await gate; return Response.json(naverFxSource()); };
  try {
    const old = normalizeNaverComparisonFx(naverFxSource()); old.checkedAt = Date.now() - 70000;
    await f.storage.put('price-difference-fx-v2', old);
    const response = await f.request('/api/market-data');
    assert.equal(response.status, 200);
    assert.equal((await response.json()).comparisonBootstrap.fx.asOf, old.asOf);
  } finally { release(); await Promise.all(tasks); globalThis.fetch = previous; }
  assert.equal(calls, 1);
});

test("comparison FX requires authentication, shares refreshes and preserves intraday source timestamps", async () => {
  const { request } = await fixture();
  assert.equal((await request("/api/price-difference-fx", "GET", undefined, "")).status, 401);
  const originalFetch = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = async (url) => {
    calls += 1;
    if (!String(url).startsWith("https://currency-converter.live/")) throw new Error("provider_unavailable");
    return Response.json(fxSource());
  };
  try {
    const responses = await Promise.all([request("/api/price-difference-fx"), request("/api/price-difference-fx")]);
    for (const response of responses) {
      assert.equal(response.status, 200);
      const value = await response.json();
      assert.equal(value.rate, 1333.56);
      assert.equal(value.frequency, "intraday");
      assert.ok(Date.now() - value.asOf < 1000);
      assert.equal(value.stale, false);
    }
    assert.equal((await request("/api/price-difference-fx")).status, 200);
    assert.equal(calls, 3);
  } finally { globalThis.fetch = originalFetch; }
});

test("comparison quote bootstrap is authenticated, source-scoped, cached and coalesced", async () => {
  const { request } = await fixture();
  assert.equal((await request("/api/price-difference-quotes?exchange=upbit", "GET", undefined, "")).status, 401);
  assert.equal((await request("/api/price-difference-quotes?exchange=https://example.com")).status, 400);
  const originalFetch = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (url) => {
    calls.push(String(url));
    if (String(url).includes('api.upbit.com')) return Response.json([{ market: "KRW-NEO", trade_price: 13500 }, { market: "BTC-NEO", trade_price: 0.1 }]);
    if (String(url).includes('api.bithumb.com')) return Response.json({ status: "0000", data: { NEO: { closing_price: "13600" }, date: "1234" } });
    throw new Error("unexpected_quote_source");
  };
  try {
    for (const board of ["upbit", "bithumb"]) {
      const responses = await Promise.all([request(`/api/price-difference-quotes?exchange=${board}`), request(`/api/price-difference-quotes?exchange=${board}`)]);
      for (const response of responses) {
        assert.equal(response.status, 200);
        const value = await response.json();
        assert.deepEqual(value.prices, { NEO: board === "upbit" ? 13500 : 13600 });
        assert.ok(value.observedAt > 0);
      }
      assert.equal((await request(`/api/price-difference-quotes?exchange=${board}`)).status, 200);
    }
    assert.equal(calls.length, 2);
  } finally { globalThis.fetch = originalFetch; }
});

test("intraday FX rejects stale weekday quotes, reversed pairs and future clocks; weekend marks are explicit", () => {
  const now = Date.parse("2026-10-29T10:00:00Z");
  const good = normalizeComparisonFx(fxSource(1333, now - 2000), now);
  assert.equal(good.asOf, now - 2000);
  assert.equal(comparisonFxUsable(good, now + 600000), false);
  for (const at of [now - 600000, now + 60000]) assert.throws(() => normalizeComparisonFx(fxSource(1333, at), now));
  const reverse = fxSource(1333, now); reverse.data.from = "KRW";
  assert.throws(() => normalizeComparisonFx(reverse, now));
  assert.equal(comparisonFxUsable({ rate: 1333, frequency: "daily", asOf: now }, now), false);
  const saturday = Date.parse("2026-10-31T12:00:00Z");
  const friday = saturday - 24 * 3600000;
  const closed = normalizeComparisonFx(fxSource(1333, friday), saturday);
  assert.equal(closed.marketStatus, "closed");
  assert.equal(closed.asOf, friday);
  assert.equal(comparisonFxUsable(closed, saturday), true);
});

test("usable FX returns immediately during one background refresh and a failure never renews its quote clock", async () => {
  const { request, storage, store } = await fixture();
  const old = normalizeComparisonFx(fxSource()); old.checkedAt = 0;
  await storage.put("price-difference-fx-v2", old);
  const tasks = []; store.state.waitUntil = task => tasks.push(task);
  let release; const gate = new Promise(resolve => { release = resolve; });
  const originalFetch = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = async () => { calls++; await gate; throw new Error("temporary_failure"); };
  try {
    for (let i = 0; i < 2; i++) {
      const response = await request("/api/price-difference-fx");
      const payload = await response.json();
      assert.equal(response.status, 200);
      assert.equal(payload.asOf, old.asOf);
      assert.equal(payload.revalidating, true);
    }
    assert.equal(calls, 1, 'one primary request is still in flight');
  } finally { release(); await Promise.all(tasks); globalThis.fetch = originalFetch; }
  assert.equal(calls, 3, 'each of the three sources is tried once after the gate is released');
  const preserved = await storage.get("price-difference-fx-v2");
  assert.equal(preserved.asOf, old.asOf);
  assert.equal(preserved.refreshError, true);
  assert.equal(preserved.stale, false);
});

test("authenticated snapshots include only recent cached comparison data without waiting for upstream HTTP", async () => {
  const { request, storage, store } = await fixture();
  store.readMarketData = async () => ({ boards: { upbit: [] }, generatedAt: 123, refreshHealth: {} });
  await storage.put("price-difference-fx-v2", normalizeComparisonFx(fxSource()));
  await storage.put("price-difference-quotes-v1:gateio", { exchange: "gateio", prices: { MLK: 0.04 }, observedAt: Date.now() });
  await storage.put("price-difference-catalog-v4:gateio", { assets: { MLK: ["MiL.k", "gate-mlk"] }, fetchedAt: Date.now() });
  await storage.put("price-difference-quotes-v1:upbit", { prices: { MLK: 1 }, observedAt: Date.now() - 180000 });
  await storage.put("price-difference-quotes-v1:binance", { prices: {}, error: "blocked", checkedAt: Date.now(), errorDetail: "private-error-detail" });
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => { throw new Error("snapshot_must_not_fetch_upstream"); };
  try {
    assert.equal((await request("/api/market-data", "GET", undefined, "")).status, 401);
    const response = await request("/api/market-data");
    const payload = await response.json();
    assert.equal(response.status, 200);
    assert.equal(payload.comparisonBootstrap.fx.frequency, "intraday");
    assert.equal(payload.comparisonBootstrap.quotes.gateio.prices.MLK, 0.04);
    assert.equal(payload.comparisonBootstrap.quotes.upbit, undefined);
    assert.deepEqual(payload.comparisonBootstrap.direct, ["binance"]);
    assert.doesNotMatch(JSON.stringify(payload), /private-error-detail/);
  } finally { globalThis.fetch = originalFetch; }
});

test("a slow comparison source does not block another and failures preserve quote age", async () => {
  const { request, storage, store } = await fixture();
  const originalFetch = globalThis.fetch;
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  globalThis.fetch = async (url) => {
    if (String(url).includes('binance')) { await gate; throw new Error("blocked_source"); }
    return Response.json([{ market: "KRW-BTC", trade_price: 135000 }]);
  };
  const oldAt = Date.now() - 40000;
  await storage.put("price-difference-quotes-v1:binance", { exchange: "binance", prices: { BTC: 100 }, observedAt: oldAt, checkedAt: 0 });
  const background = [];
  store.state.waitUntil = task => background.push(task);
  try {
    const cached = await request("/api/price-difference-quotes?exchange=binance");
    assert.equal((await cached.json()).observedAt, oldAt);
    assert.equal((await request("/api/price-difference-quotes?exchange=upbit")).status, 200);
  } finally {
    release();
    await Promise.all(background);
    globalThis.fetch = originalFetch;
  }
  const preserved = await storage.get("price-difference-quotes-v1:binance");
  assert.equal(preserved.observedAt, oldAt);
  assert.equal(preserved.error, "quote_refresh_failed");
});

test("empty bulk quote feeds fail closed and use the shared retry cooldown", async () => {
  const { request } = await fixture();
  const originalFetch = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = async () => { calls += 1; return Response.json([]); };
  try {
    for (let i = 0; i < 2; i += 1) {
      const response = await request("/api/price-difference-quotes?exchange=binance");
      assert.equal(response.status, 503);
      const payload = await response.json();
      assert.deepEqual(payload.prices, {});
      assert.equal(payload.observedAt, 0);
    }
    assert.equal(calls, 1);
  } finally { globalThis.fetch = originalFetch; }
});

test("invalid or failed comparison FX is never replaced with domestic USDT or fabricated zero", async () => {
  const { request, storage } = await fixture();
  const originalFetch = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = async () => { calls += 1; return Response.json([{ base: "USD", quote: "KRW", date: "1999-01-01", rate: 0 }]); };
  try {
    assert.equal((await request("/api/price-difference-fx")).status, 503);
    assert.equal((await request("/api/price-difference-fx")).status, 503);
    assert.equal(calls, 3);
    await storage.put("price-difference-fx-v2", { rate: 1300, asOf: Date.now() - 600000, checkedAt: 0, frequency: "intraday", source: "currency-converter.live" });
    const payload = await (await request("/api/price-difference-fx")).json();
    assert.equal(payload.rate, 1300);
    assert.equal(payload.stale, true);
    assert.equal(calls, 6);
  } finally { globalThis.fetch = originalFetch; }
});

test("background upload cleanup failures do not reject new sessions and can be retried", async () => {
  const { store, request } = await fixture({ write: true });
  const tasks = [];
  store.state.waitUntil = (task) => tasks.push(task);
  const originalError = console.error;
  const logs = [];
  console.error = (...args) => logs.push(args[0]);
  try {
    store.cleanupExpiredMediaUploads = async () => { throw new Error("storage temporarily unavailable"); };
    assert.equal((await request("/api/board/media/uploads", "POST", { size: 10 })).status, 201);
    await Promise.all(tasks);
    assert.deepEqual(logs, ["media_upload_cleanup_failed"]);
    let cleaned = false;
    store.cleanupExpiredMediaUploads = async () => { cleaned = true; };
    assert.equal((await request("/api/board/media/uploads", "POST", { size: 10 })).status, 201);
    await Promise.all(tasks);
    assert.equal(cleaned, true);
  } finally { console.error = originalError; }
});

test("L2 fees exclude L1s and app fees, keep zero and missing metrics distinct", () => {
  const input = feeSource(0);
  input.protocols.push(
    { slug: "ethereum", category: "Chain", protocolType: "chain", total24h: 999 },
    { slug: "arbitrum", category: "Dexs", protocolType: "protocol", total24h: 999 },
    { slug: "scroll", category: "Chain", protocolType: "chain", total24h: -1, total7d: Infinity, logo: "javascript:alert(1)" },
  );
  const result = normalizeL2Fees(input, 1234);
  assert.equal(result.fetchedAt, 1234);
  assert.equal(result.rows.find((row) => row.slug === "base").total24h, 0);
  assert.equal(result.rows.find((row) => row.slug === "base").total30d, null);
  assert.equal(result.rows.find((row) => row.slug === "arbitrum").total24h, null);
  assert.equal(result.rows.find((row) => row.slug === "scroll").logo, "");
  assert.equal(result.rows.some((row) => row.slug === "ethereum"), false);
  assert.throws(() => normalizeL2Fees({ protocols: [] }));
  assert.throws(() => normalizeL2Fees({ protocols: [...feeSource().protocols, ...feeSource().protocols] }));
});

test("L1 coverage excludes L2s, L3s, sidechains and applications without a rank cap", () => {
  const input = feeSource();
  input.protocols.push(
    { slug: "solana", category: "Chain", protocolType: "chain", total24h: 0, total7d: -1 },
    { slug: "polygon", category: "Chain", protocolType: "chain", total24h: 10 },
    { slug: "apechain", category: "Chain", protocolType: "chain", total24h: 10 },
    { slug: "tron", category: "Dexs", protocolType: "protocol", total24h: 10 },
    { slug: "celo", category: "Chain", protocolType: "chain", total24h: 5 },
    { slug: "robinhood-chain", category: "Chain", protocolType: "chain", total24h: 6 },
  );
  const l1 = normalizeL1Fees(input);
  const l2 = normalizeL2Fees(input);
  assert.ok(l1.rows.length > 25 && l2.rows.length > 25);
  assert.equal(l1.rows.find((row) => row.slug === "solana").total24h, 0);
  assert.equal(l1.rows.find((row) => row.slug === "solana").total7d, null);
  assert.equal(l1.rows.find((row) => row.slug === "tron").total24h, null);
  assert.equal(l1.rows.some((row) => ["base", "apechain", "polygon", "celo"].includes(row.slug)), false);
  assert.equal(l2.rows.find((row) => row.slug === "celo").total24h, 5);
  assert.equal(l2.rows.find((row) => row.slug === "robinhood-chain").total24h, 6);
  assert.equal(l2.rows.some((row) => row.slug === "apechain"), false);
  assert.throws(() => normalizeL1Fees({ protocols: [] }));
});

test("L1/L2 endpoints require login and share a single cache and upstream request", async () => {
  const f = await fixture();
  const realFetch = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = async () => { calls++; return Response.json(feeSource()); };
  try {
    assert.equal((await f.request("/api/l2-fees", "GET", undefined, null)).status, 401);
    assert.equal((await f.request("/api/l1-fees", "GET", undefined, null)).status, 401);
    assert.equal(calls, 0);
    const responses = await Promise.all([f.request("/api/l2-fees"), f.request("/api/l1-fees")]);
    assert.equal(responses[0].status, 200);
    assert.equal(responses[1].status, 200);
    assert.equal(calls, 1);
    const l1 = await responses[1].json();
    assert.equal(l1.rows.find((row) => row.slug === "ethereum").total24h, 200);
    assert.equal(l1.rows.some((row) => row.slug === "base"), false);
    const third = await f.request("/api/l2-fees");
    assert.equal((await third.json()).cached, true);
    assert.equal(calls, 1);
  } finally { globalThis.fetch = realFetch; }
});

test("L2 refresh failure or empty source preserves last good data with retry cooldown", async () => {
  for (const failure of [() => { throw new Error("unavailable"); }, () => Response.json({ protocols: [] })]) {
    const f = await fixture();
    const good = normalizeL2Fees(feeSource(), Date.now() - 700000);
    good.l1Rows = normalizeL1Fees(feeSource(), good.fetchedAt).rows;
    await f.storage.put("chain-fees-v2", good);
    const realFetch = globalThis.fetch;
    let calls = 0;
    globalThis.fetch = async () => { calls++; return failure(); };
    try {
      const payload = await (await f.request("/api/l2-fees")).json();
      assert.equal(payload.stale, true);
      assert.equal(payload.fetchedAt, good.fetchedAt);
      assert.deepEqual(payload.rows, good.rows);
      await f.request("/api/l2-fees");
      const l1 = await (await f.request("/api/l1-fees")).json();
      assert.equal(l1.stale, true);
      assert.deepEqual(l1.rows, good.l1Rows);
      assert.equal(calls, 1);
    } finally { globalThis.fetch = realFetch; }
  }
});

test("L2 first-load failure returns 503 instead of a false zero balance", async () => {
  const f = await fixture();
  const realFetch = globalThis.fetch;
  globalThis.fetch = async () => Response.json({ protocols: [] });
  try {
    const response = await f.request("/api/l2-fees");
    assert.equal(response.status, 503);
    assert.deepEqual((await response.json()).rows, []);
    assert.equal((await f.request("/api/l1-fees")).status, 503);
  } finally { globalThis.fetch = realFetch; }
});

test("all existing active members migrate to read-only; migration is idempotent", () => {
  const base = { id: crypto.randomUUID(), email: "legacy@example.com", status: "active" };
  for (const permissions of [{}, { boardWriteApproved: true }, { boardReadApproved: false, boardWriteApproved: false }]) {
    const migrated = normalizeMemberRecord({ ...base, ...permissions });
    assert.equal(migrated.boardReadApproved, true);
    assert.equal(migrated.boardWriteApproved, false);
    assert.equal(migrated.boardWriteApprovedAt, 0);
    assert.deepEqual(normalizeMemberRecord(migrated), migrated);
  }
  assert.equal(normalizeMemberRecord({ ...base, status: "pending" }).boardReadApproved, false);
  assert.equal(normalizeMemberRecord({ ...base, boardPermissionVersion: 2, boardReadApproved: true, boardWriteApproved: true }).boardWriteApproved, true);
  assert.equal(normalizeMemberRecord({ ...base, boardPermissionVersion: 2, boardReadApproved: false, boardWriteApproved: true }).boardWriteApproved, false);
});

test("member passwords stay within free Worker limits and stronger legacy hashes are preserved", async () => {
  assert.equal(MEMBER_PASSWORD_ITERATIONS, 100000);
  const fresh = await createMemberPasswordCredentials("NewPassword123");
  assert.equal(fresh.passwordIterations, 100000);

  const f = await fixture();
  const password = "LegacyPassword123";
  const passwordSalt = "00112233445566778899aabbccddeeff";
  const legacyIterations = 210000;
  const passwordHash = await deriveMemberPasswordHash(password, passwordSalt, legacyIterations);
  await f.storage.put("site-members-v1", [{
    ...f.member,
    passwordSalt,
    passwordHash,
    passwordIterations: legacyIterations,
  }]);

  const response = await f.request("/api/login/member/password", "POST", {
    email: f.member.email,
    password,
  }, null);
  assert.equal(response.status, 200);

  const [upgraded] = await f.storage.get("site-members-v1");
  assert.equal(upgraded.passwordIterations, legacyIterations);
  assert.equal(await verifyMemberPassword(password, upgraded), true);
});

test("membership approval and restoration automatically grant reading, never writing", async () => {
  for (const [status, action] of [["pending", "approve"], ["revoked", "restore"]]) {
    const f = await fixture({ read: false });
    await f.storage.put("site-members-v1", [{ ...f.member, status, passwordSalt: "test-salt", passwordHash: "test-hash" }]);
    assert.equal((await f.request("/api/board/posts")).status, 401);
    assert.equal((await f.request(`/api/admin/members/${action}`, "POST", { memberId: f.member.id }, f.adminToken)).status, 200);
    assert.equal((await f.request("/api/board/posts")).status, 200);
    assert.equal((await f.request("/api/board/media/media-1234567890-12345678")).status, 200);
    assert.equal((await f.post()).status, 403);
  }
});

test("existing member sessions become read-only immediately and later write approval persists", async () => {
  const f = await fixture({ write: true });
  const { boardPermissionVersion, ...legacy } = f.member;
  await f.storage.put("site-members-v1", [legacy]);
  assert.equal((await f.request("/api/board/posts")).status, 200);
  assert.equal((await f.post()).status, 403);
  assert.equal((await f.request("/api/admin/members/board-write-approve", "POST", { memberId: f.member.id }, f.adminToken)).status, 200);
  assert.equal((await f.post()).status, 201);
  assert.equal((await f.store.readMembers())[0].boardWriteApproved, true);
  assert.equal((await f.request("/api/admin/members/board-revoke", "POST", { memberId: f.member.id }, f.adminToken)).status, 200);
  assert.equal((await f.request("/api/board/posts")).status, 403);
  assert.equal((await f.store.readMembers())[0].boardReadApproved, false);
});

test("read-only member can read and download but every board mutation is denied", async () => {
  const f = await fixture();
  assert.equal((await f.request("/api/board/posts")).status, 200);
  assert.equal((await f.request("/api/board/categories")).status, 200);
  assert.equal((await f.request("/api/board/posts/original/view", "POST", {})).status, 200);
  const download = await f.request("/api/board/media/media-1234567890-12345678");
  assert.equal(download.status, 200);
  assert.equal(await download.text(), "attachment");
  for (const [method, path] of [
    ["POST", "/api/board/posts"], ["PUT", "/api/board/posts/original"],
    ["DELETE", "/api/board/posts/original"], ["POST", "/api/board/posts/original/verify"],
    ["POST", "/api/board/posts/original/comments"], ["DELETE", "/api/board/posts/original/comments/test"],
    ["POST", "/api/board/media"], ["POST", "/api/board/media/uploads"],
    ["POST", "/api/board/media/uploads/test/chunks/0"], ["POST", "/api/board/media/uploads/test/complete"],
  ]) {
    const response = await f.request(path, method, { boardWriteApproved: true });
    assert.equal(response.status, 403, `${method} ${path}`);
    assert.equal((await response.json()).error, "board_write_approval_required");
  }
});

test("only admin can approve writing; revocation takes effect for an existing session", async () => {
  const f = await fixture();
  const action = (name, token) => f.request(`/api/admin/members/${name}`, "POST", { memberId: f.member.id }, token);
  assert.equal((await action("board-write-approve")).status, 401);
  assert.equal((await action("board-write-approve", f.adminToken)).status, 200);
  assert.equal((await f.post()).status, 201);
  assert.equal((await action("board-write-revoke", f.adminToken)).status, 200);
  assert.equal((await f.post()).status, 403);
  const session = await (await f.request("/api/session")).json();
  assert.equal(session.boardReadApproved, true);
  assert.equal(session.boardWriteApproved, false);
  assert.equal((await f.request("/api/board/posts")).status, 200);
});

test("read approval does not grant write access and unapproved users cannot download", async () => {
  const f = await fixture({ read: false });
  for (const path of ["/api/board/posts", "/api/board/categories", "/api/board/media/media-1234567890-12345678"]) {
    assert.equal((await f.request(path)).status, 403);
    assert.equal((await f.request(path, "GET", undefined, "")).status, 401);
  }
  assert.equal((await f.request("/api/admin/members/board-write-approve", "POST", { memberId: f.member.id }, f.adminToken)).status, 409);
  assert.equal((await f.request("/api/admin/members/board-approve", "POST", { memberId: f.member.id }, f.adminToken)).status, 200);
  assert.equal((await f.request("/api/board/posts")).status, 200);
  assert.equal((await f.post()).status, 403);
});

test("concurrent posts stop at three; deleting posts and restarting cannot restore quota", async () => {
  const f = await fixture({ write: true });
  const responses = await Promise.all(Array.from({ length: 8 }, () => f.post({ id: "original", createdAt: 1, authorMemberId: crypto.randomUUID() })));
  assert.equal(responses.filter((r) => r.status === 201).length, 3);
  assert.equal(responses.filter((r) => r.status === 429).length, 5);
  const rows = await f.store.readPosts();
  assert.equal(rows.find((row) => row.id === "original").title, "Existing post");
  const created = rows.filter((row) => row.authorMemberId === f.member.id);
  assert.equal(created.length, 3);
  assert.ok(created.every((row) => row.createdAt > 1));
  for (const row of created) assert.equal((await f.request(`/api/board/posts/${row.id}`, "DELETE", { postPassword: "PostPassword1" })).status, 200);
  assert.equal((await f.post()).status, 429);
  const freshStore = new BoardStore({ storage: f.storage }, f.store.env);
  const result = await freshStore.createPostWithDailyLimit({ id: "another", title: "x", body: "y" }, {
    role: "member", subject: f.member.id, authVersion: 1,
  });
  assert.equal(result.error, "board_daily_post_limit");
});

test("quota resets at Korea midnight, applies per member, and excludes invalid submissions and admins", async () => {
  const originalNow = Date.now;
  try {
    let now = Date.parse("2026-09-05T23:59:59+09:00");
    Date.now = () => now;
    const f = await fixture({ write: true });
    assert.equal((await f.post({ title: "" })).status, 400);
    for (let i = 0; i < 3; i++) assert.equal((await f.post()).status, 201);
    const limited = await (await f.post()).json();
    assert.equal(limited.resetsAt, Date.parse("2026-09-06T00:00:00+09:00"));
    const other = await fixture({ write: true });
    assert.equal((await other.post()).status, 201);
    for (let i = 0; i < 4; i++) {
      assert.equal((await f.request("/api/board/posts", "POST", { title: "Admin", body: "body", postPassword: "admin-post" }, f.adminToken)).status, 201);
    }
    now += 1000;
    assert.equal((await f.post()).status, 201);
  } finally {
    Date.now = originalNow;
  }
});

test("quota counts posts already created today before rollout", async () => {
  const f = await fixture({ write: true });
  await f.store.writePosts(Array.from({ length: 3 }, (_, i) => ({
    id: `old-${i}`, title: "Old", body: "body", createdAt: Date.now(), authorMemberId: f.member.id,
  })));
  assert.equal((await f.post()).status, 429);
});

test("another writer cannot edit or delete posts/comments even with their legacy passwords", async () => {
  const f = await fixture({ write: true });
  const other = { ...f.member, id: crypto.randomUUID(), email: "other@example.com" };
  await f.storage.put("site-members-v1", [f.member, other]);
  const otherToken = await createSessionToken(f.env, { role: "member", subject: other.id, authVersion: 1 });
  const created = await (await f.post()).json();
  const path = `/api/board/posts/${created.post.id}`;
  const comment = (await (await f.request(`${path}/comments`, "POST", { body: "Comment", commentPassword: "KnownPassword1" })).json()).comment;
  for (const [method, route, body] of [
    ["PUT", path, { title: "Overwritten", body: "bad", postPassword: "PostPassword1" }],
    ["POST", `${path}/verify`, { postPassword: "PostPassword1" }],
    ["DELETE", path, { postPassword: "PostPassword1" }],
    ["DELETE", `${path}/comments/${comment.id}`, { commentPassword: "KnownPassword1" }],
  ]) assert.equal((await f.request(route, method, body, otherToken)).status, 401, route);
  assert.equal((await f.request(path, "PUT", { title: "Owner edit", body: "body", postPassword: "PostPassword1" })).status, 200);
  assert.equal((await f.request(`${path}/comments/${comment.id}`, "DELETE", { commentPassword: "KnownPassword1" })).status, 200);
  assert.equal((await f.request(path, "DELETE", { adminPassword: f.adminPassword }, f.adminToken)).status, 200);
});

test("comment IDs, timestamps and ownership cannot be supplied by the client", async () => {
  const f = await fixture({ write: true });
  const body = { id: "injected", createdAt: 1, authorMemberId: crypto.randomUUID(), body: "text", commentPassword: "Known1" };
  const comment = (await (await f.request("/api/board/posts/original/comments", "POST", body)).json()).comment;
  assert.notEqual(comment.id, "injected");
  assert.ok(comment.createdAt > 1);
  assert.equal(comment.authorMemberId, f.member.id);
});

test("upload ownership, concurrent chunks, finalization and temporary cleanup", async () => {
  for (const useR2 of [false, true]) {
    const f = await fixture({ write: true });
    const objects = new Map();
    if (useR2) f.env.BOARD_MEDIA_BUCKET = {
      async put(key, bytes) { objects.set(key, new Uint8Array(bytes)); },
      async head(key) { return objects.has(key) ? { size: objects.get(key).byteLength } : null; },
      async get(key) { return objects.has(key) ? { size: objects.get(key).byteLength, arrayBuffer: async () => objects.get(key).slice().buffer } : null; },
      async delete(key) { objects.delete(key); },
    };
    const other = { ...f.member, id: crypto.randomUUID(), email: "other@example.com" };
    await f.storage.put("site-members-v1", [f.member, other]);
    const otherToken = await createSessionToken(f.env, { role: "member", subject: other.id, authVersion: 1 });
    const size = (useR2 ? 8 : 1) * 1024 * 1024 + 3;
    const init = await (await f.request("/api/board/media/uploads", "POST", { fileName: "test.txt", contentType: "text/plain", size, ownerSubject: other.id })).json();
    const path = `/api/board/media/uploads/${init.uploadId}`;
    const binaryHeaders = { "Content-Type": "application/octet-stream" };
    assert.equal((await f.rawRequest(`${path}/chunks/0`, "POST", new Uint8Array(init.chunkSize), otherToken, binaryHeaders)).status, 403);
    assert.equal((await f.request(`${path}/complete`, "POST", {}, otherToken)).status, 403);
    const chunks = await Promise.all([init.chunkSize, 3].map((length, i) => f.rawRequest(`${path}/chunks/${i}`, "POST", new Uint8Array(length).fill(i + 1), f.memberToken, binaryHeaders)));
    assert.ok(chunks.every((r) => r.status === 200));
    assert.deepEqual((await f.store.readMediaUpload(init.uploadId)).uploadedChunks, [0, 1]);
    const complete = await f.request(`${path}/complete`, "POST", {});
    assert.equal(complete.status, 201);
    const media = await complete.json();
    const download = await f.request(`/api/board/media/${media.id}`);
    assert.equal(download.status, 200);
    const downloaded = new Uint8Array(await download.arrayBuffer());
    assert.equal(downloaded.length, size);
    assert.equal(downloaded[0], 1);
    assert.equal(downloaded.at(-1), 2);
    assert.equal((await f.rawRequest(`${path}/chunks/1`, "POST", new Uint8Array(3), f.memberToken, binaryHeaders)).status, 404);
    assert.equal([...f.storage.data.keys()].some((key) => key.includes(init.uploadId)), false);
  }
});

test("Robinhood survives protected snapshot normalization, records listings, and retains legacy settings", async () => {
  const f = await fixture();
  const payload = { generatedAt: Math.floor(Date.now() / 1000), boards: { robinhood: [{ symbol: 'BTC', pair: 'BTC/USD' }] },
    stats: { robinhood: { total: 1, withCap: 1 } },
    changes: { robinhood: { added: [{ symbol: 'BTC', pair: 'BTC/USD', name: 'Bitcoin' }], removed: [] } } };
  assert.equal((await f.store.writeMarketData(new Request('https://worker.example/api/market-data', {
    method: 'POST', body: JSON.stringify(payload),
  }))).status, 200);
  const data = await (await f.request('/api/market-data')).json();
  assert.equal(data.boards.robinhood[0].symbol, 'BTC');
  const history = await (await f.request('/api/exchange-history?exchange=robinhood')).json();
  assert.equal(history.total, 1);
  assert.equal(history.events.length, 0, 'initial observed assets are not falsely reported as new listings');
  await f.store.writeMarketData(new Request('https://worker.example/api/market-data', {
    method: 'POST', body: JSON.stringify({ ...payload, generatedAt: payload.generatedAt + 600,
      boards: { robinhood: [{ symbol: 'ETH', pair: 'ETH/USD' }] },
      changes: { robinhood: { added: [{ symbol: 'ETH', pair: 'ETH/USD' }], removed: [{ symbol: 'BTC', pair: 'BTC/USD' }] } },
    }),
  }));
  const changed = await (await f.request('/api/exchange-history?exchange=robinhood')).json();
  assert.deepEqual(changed.events.map(event => [event.symbol, event.type]), [['ETH', 'listed'], ['BTC', 'delisted']]);
  const save = await f.request('/api/screen-settings', 'PUT', {
    adminPassword: f.adminPassword, settings: { boardOrder: ['upbit', 'binance', 'bithumb', 'coinbase'] },
  }, f.adminToken);
  assert.equal(save.status, 200);
  const settings = await (await f.request('/api/screen-settings')).json();
  assert.deepEqual(settings.settings.boardOrder, ['upbit', 'binance', 'bithumb', 'coinbase', 'robinhood', 'bybit', 'bitget', 'gateio']);
  assert.equal((await f.rawRequest('/api/exchange-history?exchange=robinhood', 'GET', undefined, null)).status, 401);
});

for (const exchange of ['gateio', 'bitget']) test(`${exchange} spot rows survive protected scopes and initial listings are a baseline, not mass additions`, async () => {
  const f = await fixture();
  const generatedAt = Math.floor(Date.now() / 1000);
  const publish = payload => f.store.writeMarketData(new Request('https://worker.example/api/market-data', { method: 'POST', body: JSON.stringify(payload) }));
  const first = { generatedAt, boards: { [exchange]: [{ symbol: 'BTC', pair: 'BTC/USDT', nativeCurrency: 'USDT' }] },
    stats: { [exchange]: { total: 1, withCap: 1 } }, changes: { [exchange]: { added: [{ symbol: 'BTC', pair: 'BTC/USDT' }] } } };
  assert.equal((await publish(first)).status, 200);
  const response = await (await f.request('/api/market-data?scope=market')).json();
  assert.equal(response.boards[exchange][0].pair, 'BTC/USDT');
  const history = await (await f.request('/api/exchange-history?exchange=' + exchange)).json();
  assert.equal(history.total, 1);
  assert.equal(history.events.length, 0);
  assert.equal((await publish({ ...first, generatedAt: generatedAt + 600, boards: { [exchange]: [{ symbol: 'ETH', pair: 'ETH/USDT' }] },
    changes: { [exchange]: { added: [{ symbol: 'ETH', pair: 'ETH/USDT' }], removed: [{ symbol: 'BTC', pair: 'BTC/USDT' }] } } })).status, 200);
  const changed = await (await f.request('/api/exchange-history?exchange=' + exchange)).json();
  assert.deepEqual(changed.events.map(event => [event.symbol, event.type]), [['ETH', 'listed'], ['BTC', 'delisted']]);
});

test("compact spot uploads decode exact fields before publishing and malformed tables cannot replace the snapshot", async () => {
  const f = await fixture();
  const columns = ['symbol', 'pair', 'priceUsd', 'marketCapUsd', 'flag', 'zero', ...Array.from({ length: 46 }, (_, index) => `optional${index}`)];
  const mask = 2 ** 51 + 63;
  const values = ['BTC', 'BTC/USDT', 1.234567890123, null, false, 0, ...Array(46).fill(null)];
  values[51] = 'high-bit';
  const table = { version: 1, columns, rows: [['0', mask, ...values]] };
  const generatedAt = Math.floor(Date.now() / 1000);
  const publish = data => f.store.writeMarketData(new Request('https://worker.example/api/market-data', { method: 'POST', body: JSON.stringify(data) }));
  assert.equal((await publish({ generatedAt, boards: { gateio: { rowTable: table } } })).status, 200);
  const snapshot = await (await f.request('/api/market-data?scope=market')).json();
  assert.deepEqual(snapshot.boards.gateio[0], { symbol: 'BTC', pair: 'BTC/USDT', priceUsd: 1.234567890123,
    marketCapUsd: null, flag: false, zero: 0, optional45: 'high-bit' });
  for (const invalid of [{ ...table, version: 2 }, { ...table, columns: ['symbol', 'symbol'] },
    { ...table, rows: [['0', Number.MAX_SAFE_INTEGER, ...values]] }, { ...table, rows: [['0', -1, ...values]] }]) {
    assert.equal((await publish({ generatedAt: generatedAt + 1, boards: { gateio: { rowTable: invalid } } })).status, 400);
  }
  assert.equal((await (await f.request('/api/market-data')).json()).generatedAt, generatedAt);
});

test("refresh history is absent from every ordinary market response, including admin sessions", async () => {
  const f = await fixture();
  const payload = {
    generatedAt: Math.floor(Date.now() / 1000), boards: {
      upbit: [{ symbol: "BTC", pair: "BTC/KRW" }], bitget: [{ symbol: "BTC", pair: "BTC/USDT" }],
    },
    refreshHealth: { state: "degraded", needsAttention: true, checkedAt: 123, components: { upbit: { state: "degraded" } },
      events: [{ title: "admin-only-journal", kind: "maintenance" }], historyStartedAt: 123 },
    noticeRefresh: { upbit: { error: "private-notice-error", source: "private-source", providers: { private: {} } } },
    refreshIssues: { upbit: "private-source-error" },
    robinhoodRefresh: { error: "private-robinhood-error", source: "private-source" },
    spotMarketCatalogs: { bybit: { error: "private-source-error" } },
    spotMarketStatus: { bybit: { listingsError: "private-source-error" } },
  };
  assert.equal((await f.store.writeMarketData(new Request("https://worker.example/api/market-data", { method: "POST", body: JSON.stringify(payload) }))).status, 200);
  for (const token of [f.memberToken, f.adminToken]) {
    const response = await f.request("/api/market-data?includePrivate=true&history=1", "GET", undefined, token);
    assert.equal(response.status, 200);
    const data = await response.json();
    assert.deepEqual(data.refreshHealth, { state: "degraded", needsAttention: true });
    assert.deepEqual(data.noticeRefresh, { upbit: { error: true } });
    assert.deepEqual(data.refreshIssues, { upbit: "refresh_delayed" });
    assert.deepEqual(data.robinhoodRefresh, { error: true });
    assert.deepEqual(data.spotMarketStatus, { bybit: { usePublicFeed: true }, bitget: { usePublicFeed: false }, gateio: { usePublicFeed: false } });
    assert.equal(data.spotMarketCatalogs, undefined);
    assert.equal(data.boards.bitget[0].pair, "BTC/USDT");
    assert.doesNotMatch(JSON.stringify(data), /admin-only-journal|private-notice-error|private-source|historyStartedAt|providers/);
    assert.equal(data.boards.upbit[0].symbol, "BTC");
    assert.equal((await f.request(`/api/market-data?since=${payload.generatedAt}`, "GET", undefined, token)).status, 200);
  }
  const internal = await f.store.handleMarketDataRequest(new Request("https://worker.example/api/market-data"), new URL("https://worker.example/api/market-data"), true);
  assert.equal((await internal.json()).refreshHealth.events[0].title, "admin-only-journal", 'trusted sync retains history for the next automatic refresh');
  assert.equal((await f.rawRequest("/api/market-data", "GET", undefined, f.adminToken, { "X-Market-Data-Sync": "1" })).status, 401, 'a user cannot forge the GitHub sync permission');
});

test("refresh history requires a fresh administrator password even for an admin or OTP session", async () => {
  const f = await fixture();
  const payload = { generatedAt: 123, boards: {}, refreshHealth: { state: "healthy", events: [{ title: "private-history" }] } };
  await f.store.writeMarketData(new Request("https://worker.example/api/market-data", { method: "POST", body: JSON.stringify(payload) }));
  for (const token of [f.memberToken, f.adminToken]) {
    assert.equal((await f.request("/api/admin/refresh-history", "GET", undefined, token)).status, 405);
    const missing = await f.request("/api/admin/refresh-history", "POST", {}, token);
    assert.equal(missing.status, 401);
    assert.equal((await missing.json()).error, "admin_password_required");
    const wrong = await f.request("/api/admin/refresh-history", "POST", { adminPassword: "wrong" }, token);
    assert.equal(wrong.status, 401);
    assert.doesNotMatch(await wrong.text(), /private-history/);
    const valid = await f.request("/api/admin/refresh-history", "POST", { adminPassword: f.adminPassword }, token);
    assert.equal(valid.status, 200);
    assert.equal(valid.headers.get("Cache-Control"), "no-store");
    const result = await valid.json();
    assert.equal(result.refreshHealth.events[0].title, "private-history");
    assert.equal(result.boards, undefined);
    assert.equal(result.token, undefined, 'password verification does not promote the site session');
    assert.equal((await f.request("/api/admin/refresh-history", "POST", {}, token)).status, 401, 'prior verification grants no reusable history access');
  }
  assert.equal((await (await f.request("/api/session")).json()).role, "member");
  assert.equal((await f.request("/api/admin/refresh-history", "POST", { adminPassword: f.adminPassword }, null)).status, 401);
  await f.request("/api/logout", "POST", {}, f.adminToken);
  assert.equal((await f.request("/api/admin/refresh-history", "POST", { adminPassword: f.adminPassword }, f.adminToken)).status, 401);
  assert.equal((await f.rawRequest("/api/admin/refresh-history", "POST", JSON.stringify({ adminPassword: f.adminPassword }), f.memberToken, { Origin: "https://untrusted.example" })).status, 403);
});

test("all admin password endpoints share an atomic limit and cannot spoof the client IP header", async () => {
  const f = await fixture({ write: true });
  const paths = ["/api/admin/verify", "/api/login", "/api/admin/members", "/api/screen-settings", "/api/board/categories", "/api/board/logs", "/api/usage/stats", "/api/admin/refresh-history"];
  const responses = await Promise.all(Array.from({ length: 20 }, (_, i) => f.rawRequest(paths[i % paths.length], "POST",
    JSON.stringify({ password: "wrong", adminPassword: "wrong" }), f.memberToken, { "CF-Connecting-IP": "192.0.2.10", "X-Login-Client-IP": `spoof-${i}` })));
  assert.equal(responses.filter((r) => r.status === 401).length, 9);
  assert.equal(responses.filter((r) => r.status === 429).length, 11);
  assert.equal((await f.rawRequest("/api/admin/verify", "POST", f.adminPassword, "", { "Content-Type": "text/plain", "CF-Connecting-IP": "192.0.2.10" })).status, 429);
  const login = await f.rawRequest("/api/login", "POST", JSON.stringify({ password: f.adminPassword }), "", { "CF-Connecting-IP": "192.0.2.11" });
  assert.equal(login.status, 200);
  assert.equal((await f.request("/api/screen-settings", "PUT", { settings: {} }, (await login.json()).token)).status, 200);
});

test("refresh preserves the fixed expiry; logout revokes the extended session chain", async () => {
  for (const role of ["member", "admin"]) {
    const f = await fixture();
    const token = role === "member" ? f.memberToken : f.adminToken;
    const session = await (await f.request("/api/session", "GET", undefined, token)).json();
    assert.equal(session.role, role);
    assert.equal(session.token, token);
    assert.equal(session.extensionCount, 0);
    assert.equal(session.extensionsRemaining, 3);
    const originalNow = Date.now;
    let refreshed;
    let extended;
    try {
      Date.now = () => originalNow() + 2000;
      const response = await f.request("/api/session", "GET", undefined, session.token);
      assert.equal(response.status, 200);
      refreshed = await response.json();
      assert.equal(refreshed.token, session.token);
      assert.equal(refreshed.expiresAt, session.expiresAt);

      const form = new URLSearchParams({ token: session.token }).toString();
      const formRefresh = await f.rawRequest("/api/session", "POST", form, "", { "Content-Type": "application/x-www-form-urlencoded" });
      assert.equal(formRefresh.status, 200);
      assert.equal((await formRefresh.json()).expiresAt, session.expiresAt);

      const extendResponse = await f.request("/api/session/extend", "POST", {}, refreshed.token);
      assert.equal(extendResponse.status, 200);
      extended = await extendResponse.json();
      assert.ok(extended.expiresAt > session.expiresAt);
      assert.equal(extended.extensionCount, 1);
      assert.equal(extended.extensionsRemaining, 2);
    } finally {
      Date.now = originalNow;
    }
    const logout = await f.request("/api/logout", "POST", {}, extended.token);
    assert.equal(logout.status, 200);
    assert.match(logout.headers.get("Set-Cookie"), /Max-Age=0/);
    for (const copy of [token, session.token, refreshed.token, extended.token]) {
      for (const path of ["/api/session", "/api/board/posts", "/api/board/media/media-1234567890-12345678", "/api/screen-settings"])
        assert.equal((await f.request(path, "GET", undefined, copy)).status, 401, `${role} ${path}`);
    }
    const freshToken = await createSessionToken(f.env, { role, subject: f.member.id, authVersion: 1 });
    assert.equal((await f.request("/api/board/posts", "GET", undefined, freshToken)).status, 200);
  }
});

test("sessions expire 24 hours after login unless explicitly extended", async () => {
  const originalNow = Date.now;
  let now = Date.parse("2026-09-14T12:00:00Z");
  Date.now = () => now;
  try {
    const f = await fixture();
    const session = await (await f.request("/api/session")).json();
    assert.equal(session.expiresAt, now + 24 * 60 * 60 * 1000);

    now = session.expiresAt - 1000;
    const beforeExpiry = await f.request("/api/session", "GET", undefined, session.token);
    assert.equal(beforeExpiry.status, 200);
    assert.equal((await beforeExpiry.json()).expiresAt, session.expiresAt);

    now = session.expiresAt + 1000;
    assert.equal((await f.request("/api/session", "GET", undefined, session.token)).status, 401);
  } finally {
    Date.now = originalNow;
  }
});

test("session extension is idempotent and limited to three uses in server storage", async () => {
  const originalNow = Date.now;
  let now = Date.parse("2026-09-14T12:00:00Z");
  Date.now = () => now;
  try {
    const f = await fixture();
    let token = f.memberToken;
    let previousExpiresAt = (await (await f.request("/api/session", "GET", undefined, token)).json()).expiresAt;

    for (let count = 1; count <= 3; count += 1) {
      now += 1000;
      const sourceToken = token;
      const response = await f.request("/api/session/extend", "POST", {}, sourceToken);
      assert.equal(response.status, 200);
      const extended = await response.json();
      assert.equal(extended.extensionCount, count);
      assert.equal(extended.extensionsRemaining, 3 - count);
      assert.ok(extended.expiresAt > previousExpiresAt);

      if (count === 1) {
        const retry = await f.request("/api/session/extend", "POST", {}, sourceToken);
        assert.equal(retry.status, 200);
        const retryPayload = await retry.json();
        assert.equal(retryPayload.extensionCount, 1);
        assert.equal(retryPayload.token, extended.token);
      }

      token = extended.token;
      previousExpiresAt = extended.expiresAt;
    }

    now += 1000;
    const rejected = await f.request("/api/session/extend", "POST", {}, token);
    assert.equal(rejected.status, 429);
    const rejectedPayload = await rejected.json();
    assert.equal(rejectedPayload.error, "session_extension_limit");
    assert.equal(rejectedPayload.extensionCount, 3);
    assert.equal(rejectedPayload.extensionsRemaining, 0);

    const refreshed = await f.request("/api/session", "GET", undefined, token);
    assert.equal(refreshed.status, 200);
    const refreshedPayload = await refreshed.json();
    assert.equal(refreshedPayload.expiresAt, previousExpiresAt);
    assert.equal(refreshedPayload.extensionCount, 3);
  } finally {
    Date.now = originalNow;
  }
});

test("a member or invalid bearer token cannot inherit a stale admin cookie", async () => {
  const f = await fixture();
  const headers = { Cookie: `coin_board_session=${f.adminToken}` };
  assert.equal((await f.rawRequest("/api/admin/members", "POST", "{}", f.memberToken, headers)).status, 401);
  assert.equal((await f.rawRequest("/api/board/posts", "GET", undefined, "invalid", headers)).status, 401);
  assert.equal((await f.rawRequest("/api/board/posts", "GET", undefined, "", headers)).status, 200);
});

test("untrusted origins, missing/forged/revoked sessions cannot access private content", async () => {
  const f = await fixture();
  for (const path of ["/api/board/posts", "/api/board/categories", "/api/board/media/media-1234567890-12345678", "/api/screen-settings", "/api/market-data", "/api/admin/refresh-history", "/api/news"]) {
    assert.equal((await f.rawRequest(path, "GET", undefined, f.memberToken, { Origin: "https://attacker.example" })).status, 403);
    for (const token of ["", "invalid", `${f.memberToken}modified`]) assert.equal((await f.request(path, "GET", undefined, token)).status, 401);
  }
  await f.storage.put("site-members-v1", [{ ...f.member, status: "revoked" }]);
  assert.equal((await f.request("/api/board/posts")).status, 401);
  await f.storage.put("site-members-v1", [{ ...f.member, authVersion: 2 }]);
  assert.equal((await f.request("/api/session")).status, 401);
});

test("oversized streaming bodies are stopped without trusting Content-Length; invalid JSON fails closed", async () => {
  const f = await fixture();
  for (const body of ["null", "[]", "42", "{bad"]) {
    for (const contentType of ["application/json", "text/plain"])
      assert.equal((await f.rawRequest("/api/login/member/password", "POST", body, "", { "Content-Type": contentType })).status, 400);
  }
  let cancelled = false;
  const stream = new ReadableStream({
    pull(controller) { controller.enqueue(new Uint8Array(64 * 1024)); },
    cancel() { cancelled = true; },
  });
  assert.equal((await f.rawRequest("/api/signup/request", "POST", stream, "", { "Content-Length": "1" })).status, 413);
  assert.equal(cancelled, true);
  assert.equal((await f.rawRequest("/api/board/media", "POST", new Uint8Array(8 * 1024 * 1024 + 1))).status, 413);
});

test("authentication does not fall back to stateless access without its storage binding", async () => {
  const f = await fixture();
  delete f.env.BOARD_STORE;
  assert.equal((await f.request("/api/login", "POST", { password: f.adminPassword }, "")).status, 503);
  assert.equal((await f.request("/api/admin/verify", "POST", { password: f.adminPassword }, "")).status, 503);
  assert.equal((await f.request("/api/session", "GET", undefined, f.adminToken)).status, 503);
  assert.equal((await f.request("/api/screen-settings", "GET", undefined, f.adminToken)).status, 503);
  assert.equal((await f.request("/api/board/posts", "GET", undefined, f.adminToken)).status, 503);
  assert.equal((await f.request("/api/admin/refresh-history", "POST", { adminPassword: f.adminPassword }, f.adminToken)).status, 503);
});

test("concurrent view counts, comments and post creation cannot overwrite each other", async () => {
  const f = await fixture({ write: true });
  const responses = await Promise.all(Array.from({ length: 10 }, (_, i) => [
    f.request("/api/board/posts/original/view", "POST", {}),
    f.request("/api/board/posts/original/comments", "POST", { body: `Comment ${i}`, commentPassword: "Password1" }),
    f.post(),
  ]).flat());
  assert.equal(responses.filter((r) => r.status === 429).length, 7);
  assert.equal(responses.filter((r) => r.status === 201).length, 13);
  const posts = await f.store.readPosts();
  const original = posts.find((post) => post.id === "original");
  assert.equal(original.views, 10);
  assert.equal(original.comments.length, 10);
  assert.equal(posts.length, 4);
});

test("stale edits from another tab are rejected atomically without overwriting the saved post", async () => {
  const f = await fixture({ write: true });
  const created = await (await f.post({ contentRevision: 999 })).json();
  const id = created.post.id;
  assert.equal(created.post.contentRevision, 1, "revision is assigned by the server");
  const responses = await Promise.all(["First tab", "Second tab"].map(title => f.request(`/api/board/posts/${id}`, "PUT", {
    title, body: title, expectedRevision: 1, contentRevision: 999, postPassword: "PostPassword1",
  })));
  assert.deepEqual(responses.map(response => response.status).sort(), [200, 409]);
  const saved = await responses.find(response => response.status === 200).json();
  const rejected = await responses.find(response => response.status === 409).json();
  assert.equal(rejected.error, "post_conflict");
  assert.equal(saved.post.contentRevision, 2);
  const stored = (await f.store.readPosts()).find(post => post.id === id);
  assert.equal(stored.body, saved.post.body);
  assert.equal(stored.contentRevision, 2);
});

test("comments and views do not invalidate content revisions, and legacy edits remain compatible", async () => {
  const f = await fixture({ write: true });
  const created = await (await f.post()).json();
  const path = `/api/board/posts/${created.post.id}`;
  assert.equal((await f.request(`${path}/view`, "POST", {})).status, 200);
  assert.equal((await f.request(`${path}/comments`, "POST", { body: "Comment", commentPassword: "Password1" })).status, 201);
  const edited = await f.request(path, "PUT", { title: "Edited", body: "Content", expectedRevision: 1, postPassword: "PostPassword1" });
  assert.equal(edited.status, 200);
  const { post } = await edited.json();
  assert.equal(post.contentRevision, 2);
  assert.equal(post.views, 1);
  assert.equal(post.comments.length, 1);
  for (const expectedRevision of [0, -1, "2", 2.5, null]) {
    assert.equal((await f.request(path, "PUT", { title: "Invalid version", body: "Invalid", expectedRevision, postPassword: "PostPassword1" })).status, 400);
  }
  const legacy = await f.request(path, "PUT", { title: "Legacy client", body: "Compatible", postPassword: "PostPassword1" });
  assert.equal(legacy.status, 200);
  assert.equal((await legacy.json()).post.contentRevision, 3);
});

test("admin and owner sessions alone cannot delete posts or comments; the actual password must match", async () => {
  const f = await fixture({ write: true });
  const post = (await (await f.post()).json()).post;
  const path = `/api/board/posts/${post.id}`;
  const comment = (await (await f.request(`${path}/comments`, "POST", { body: "Comment", commentPassword: "CommentPassword1" })).json()).comment;
  const commentPath = `${path}/comments/${comment.id}`;
  for (const token of [f.adminToken, f.memberToken]) {
    for (const body of [{}, { adminMode: true }, { adminPassword: "wrong", postPassword: "wrong", commentPassword: "wrong" }]) {
      assert.equal((await f.request(path, "DELETE", body, token)).status, 401);
      assert.equal((await f.request(commentPath, "DELETE", body, token)).status, 401);
    }
  }
  assert.equal((await f.store.readPosts()).find(row => row.id === post.id).comments.length, 1);
  assert.equal((await f.request(commentPath, "DELETE", { commentPassword: "CommentPassword1" })).status, 200);
  assert.equal((await f.request(path, "DELETE", { postPassword: "PostPassword1" })).status, 200);
});

test("a verified administrator password permits immediate management deletion, not a claimed mode flag", async () => {
  const f = await fixture({ write: true });
  const path = '/api/board/posts/original';
  const comment = (await (await f.request(`${path}/comments`, "POST", { body: "Comment", commentPassword: "CommentPassword1" })).json()).comment;
  assert.equal((await f.request(`${path}/comments/${comment.id}`, "DELETE", { adminPassword: f.adminPassword }, f.adminToken)).status, 200);
  assert.equal((await f.request(path, "DELETE", { adminPassword: f.adminPassword }, f.adminToken)).status, 200);
});

test("editing and edit verification require matching passwords even for admin and owner sessions", async () => {
  const f = await fixture({ write: true });
  const original = (await (await f.post()).json()).post;
  const path = `/api/board/posts/${original.id}`;
  for (const token of [f.adminToken, f.memberToken]) {
    for (const credentials of [{}, { adminMode: true }, { postPassword: "wrong", adminPassword: "wrong" }]) {
      assert.equal((await f.request(`${path}/verify`, "POST", credentials, token)).status, 401);
      assert.equal((await f.request(path, "PUT", { title: "Unauthorized change", body: "Bad", ...credentials }, token)).status, 401);
    }
    assert.equal((await f.request(`${path}/verify`, "POST", { postPassword: "PostPassword1" }, token)).status, 200);
    assert.equal((await f.request(path, "PUT", { title: "Still unauthorized", body: "Bad" }, token)).status, 401, 'verification does not authorize a later passwordless request');
  }
  assert.equal((await f.store.readPosts()).find(post => post.id === original.id).title, original.title);
  assert.equal((await f.request(path, "PUT", { title: "Owner confirmed", body: "Saved", postPassword: "PostPassword1" })).status, 200);
  assert.equal((await f.request(path, "PUT", { title: "Admin confirmed", body: "Saved", adminPassword: f.adminPassword }, f.adminToken)).status, 200);
});
