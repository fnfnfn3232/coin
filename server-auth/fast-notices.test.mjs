import assert from "node:assert/strict";
import test from "node:test";
import { createHmac } from "node:crypto";
import { FastExchangeNotices, manageUpbitNoticeKey, upbitAnnouncementJwt } from "./fast-notices.js";
import { collectFastExchangeNotice, collectUpbitPoll, normalizeBithumbNotices, resolveUpbitStreamNotice } from "./exchange-notices.js";

const fastAt = Date.parse("2026-12-15T10:00:00Z"), access = "A".repeat(40), secret = "S".repeat(40);
const feedItem = (id = 1) => ({ categories: ["마켓추가"], title: "신규(NEW) 원화 마켓 추가", pc_url: `https://feed.bithumb.com/notice/${id}`,
  published_at: "2026-12-15 19:00:00", modified_at: "2026-12-15 19:00:00" });
const streamItem = (id = "852ee289-6588-4575-8a5b-8f597b994204") => ({ type: "announcement", event_type: "CREATED", category: "trade", uuid: id,
  title: "신규(NEW) 신규 거래지원 안내 (KRW 마켓)", url: `https://www.upbit.com/service_center/notice?id=${id}`, first_listed_at: new Date(fastAt).toISOString(), body: "" });

class FastMemory {
  constructor() { this.data = new Map(); this.alarm = null; this.writes = []; this.alarms = []; }
  async get(key) { return structuredClone(this.data.get(key)); }
  async put(key, value) { this.data.set(key, structuredClone(value)); this.writes.push(key); }
  async delete(key) { this.data.delete(key); }
  async getAlarm() { return this.alarm; }
  async setAlarm(at) { this.alarm = at; this.alarms.push(at); }
  async deleteAlarm() { this.alarm = null; }
}
class FastSocket extends EventTarget {
  constructor() { super(); this.sent = []; this.closed = false; }
  accept() { this.accepted = true; }
  send(value) { if (this.closed) throw new Error("closed"); this.sent.push(value); }
  close() { this.closed = true; this.dispatchEvent(new Event("close")); }
  message(value) { this.dispatchEvent(new MessageEvent("message", { data: JSON.stringify(value) })); }
}
async function fastFixture({ pollBithumb = true } = {}) {
  const storage = new FastMemory(), env = { SESSION_SECRET: "synthetic-fast-notice-secret" }, tasks = [], deliveries = [], requests = [], timers = new Map();
  let now = fastAt, payload = [feedItem()], failure = 0, nextId = 0, socket, gate;
  const upbitRequests = [];
  let upbitFailure = 0, upbitGate;
  await storage.put("chain-alert-config-v1", { id: "test", since: now - 60000, enabled: true, chatId: "synthetic-chat" });
  const fetcher = async (url, options) => {
    assert.equal(options.redirect, "manual");
    if (url.includes("upbit.com/api/v1/announcements?")) {
      upbitRequests.push(url);
      assert.equal(options.headers.Authorization, undefined);
      if (upbitGate) await upbitGate;
      if (upbitFailure) return new Response("", { status: upbitFailure, headers: { "Retry-After": "15" } });
      return Response.json({ success: true, data: { notices: [{ ...streamItem(), id: 6895, need_new_badge: upbitRequests.length === 1 }] } });
    }
    requests.push({ url, options });
    if (url.includes("websocket")) {
      if (failure === 401) return new Response("denied", { status: 401 });
      socket = new FastSocket(); return { status: 101, webSocket: socket };
    }
    assert.ok(["https://api.bithumb.com/v1/notices?count=20", "https://gw.bithumb.com/feed/v2/customer-support/articles/notices/recent?count=20"].includes(url));
    if (gate) await gate;
    return failure && failure !== 401 ? new Response("unavailable", { status: failure, headers: { "Retry-After": "10" } })
      : url.includes("gw.bithumb.com") ? Response.json({ status: 200, data: payload.map(item => ({ pcUrl: item.pc_url, title: item.title,
        publicationDateTime: item.published_at, modifyDateTime: item.modified_at, categoryName1: item.categories[0] })) }) : Response.json(payload);
  };
  const state = { storage, waitUntil: task => { tasks.push(task); } };
  const monitor = new FastExchangeNotices(state, env, async (source, rows, at, transport) => { deliveries.push({ source, rows, at, transport }); }, {
    pollBithumb, fetcher, now: () => now, setTimeout: (callback, delay) => { const id = ++nextId; timers.set(id, { callback, delay }); return id; }, clearTimeout: id => timers.delete(id),
  });
  const flush = async () => { for (let turn = 0; tasks.length && turn < 30; turn++) await Promise.all(tasks.splice(0)); };
  return { storage, env, monitor, requests, deliveries, timers, flush, now: () => now, socket: () => socket,
    upbitRequests, upbitFail: code => { upbitFailure = code; }, upbitGate: gate => { upbitGate = gate; },
    alarm: async () => { now = storage.alarm; storage.alarm = null; await monitor.sync({ background: true }); },
    tick: async ms => { now += ms; storage.alarm = null; await monitor.sync(); await flush(); },
    payload: value => { payload = value; }, fail: value => { failure = value; }, gate: value => { gate = value; } };
}

test('an app-only subscriber keeps the existing fast Upbit feed active without a Telegram recipient', async () => {
  const f = await fastFixture({ pollBithumb: false });
  await f.storage.put('chain-alert-config-v1', { id: 'native-only', since: f.now() - 60000, enabled: false, nativeEnabled: true, chatId: '' });
  await f.monitor.sync(); await f.flush();
  assert.equal(f.upbitRequests.length, 1); assert.equal(f.requests.length, 0); assert.ok(f.storage.alarm > f.now());
  await f.storage.put('chain-alert-config-v1', { id: 'native-only', since: f.now() - 60000, enabled: false, nativeEnabled: false, chatId: '' });
  await f.monitor.sync(); assert.equal(f.storage.alarm, null);
});

test("Upbit credentials are separately encrypted and JWTs use HS512, a unique nonce and announcement-only claims", async () => {
  const storage = new FastMemory(), env = { SESSION_SECRET: "synthetic-key-encryption" };
  await assert.rejects(() => manageUpbitNoticeKey(storage, env, "upbit-key", { accessKey: "invalid", secretKey: secret }), /upbit_key_invalid/);
  await manageUpbitNoticeKey(storage, env, "upbit-key", { accessKey: access, secretKey: secret });
  assert.equal(JSON.stringify([...storage.data.values()]).includes(access), false);
  assert.equal(JSON.stringify([...storage.data.values()]).includes(secret), false);
  const first = await upbitAnnouncementJwt(access, secret), second = await upbitAnnouncementJwt(access, secret);
  assert.notEqual(first, second);
  const [header, payload, signature] = first.split('.');
  assert.equal(JSON.parse(Buffer.from(header, "base64url")).alg, "HS512");
  assert.deepEqual(Object.keys(JSON.parse(Buffer.from(payload, "base64url"))).sort(), ["access_key", "nonce"]);
  assert.equal(signature, createHmac("sha512", secret).update(`${header}.${payload}`).digest("base64url"));
  await manageUpbitNoticeKey(storage, env, "upbit-clear"); assert.equal(await storage.get("chain-alert-upbit-key-v1"), undefined);
});

test("the optional Bithumb feed suppresses unchanged payloads and checkpoints health sparsely", async () => {
  const f = await fastFixture(); await f.monitor.sync();
  assert.equal(f.requests.length, 1); assert.equal(f.monitor.status().bithumb.intervalMs, 2500);
  assert.equal(f.monitor.status().upbit.state, "key_required"); assert.equal(f.storage.alarm, f.now() + 2500);
  await f.tick(1000); assert.equal(f.requests.length, 1);
  await f.tick(1500); assert.equal(f.requests.length, 2); assert.equal(f.deliveries.length, 2);
  f.payload([feedItem(2), feedItem(1)]); await f.tick(2500); assert.equal(f.deliveries.length, 3);
  for (let count = 0; count < 35; count++) await f.tick(2500);
  assert.equal(f.deliveries.length, 3);
  assert.ok(f.storage.writes.filter(key => key === "chain-alert-fast-status-v1").length < 6, "quiet polls must not write complete state on every tick");
});

test("Upbit-only polling waits 2.5 seconds per tick without fetching Bithumb notices", async () => {
  const f = await fastFixture({ pollBithumb: false });
  await f.monitor.sync();
  assert.equal(f.monitor.status().baseIntervalMs, 2500);
  assert.equal(f.storage.alarm, f.now() + 2500);
  await f.tick(2499);
  assert.equal(f.upbitRequests.length, 1);
  await f.tick(1);
  assert.equal(f.requests.length, 0);
  assert.equal(f.upbitRequests.length, 2);
  assert.deepEqual(f.deliveries.map(item => item.source), ["upbit"]);
  assert.equal(f.monitor.status().bithumb.state, "disabled");
  assert.deepEqual(f.monitor.skipMinutePolls(f.now()), ["upbit"]);
});

test("two public feeds share one alarm per tick and one checkpoint every 30 seconds", async () => {
  const f = await fastFixture();
  await f.monitor.sync();
  for (let i = 1; i < 60; i++) {
    await f.alarm(); await f.flush();
    if (i % 30 === 0) await f.monitor.sync();
  }
  assert.equal(f.requests.length, 60); assert.equal(f.upbitRequests.length, 60);
  assert.equal(f.deliveries.length, 2);
  assert.equal(f.storage.alarms.length, 60);
  assert.equal(f.storage.writes.filter(key => key === "chain-alert-fast-status-v1").length, 5);
  const saved = await f.storage.get("chain-alert-fast-status-v1");
  assert.equal(saved.upbitPoll.checkedAt, saved.bithumb.checkedAt);
  assert.equal(saved.upbitPoll.state, "polling");
  assert.equal(f.monitor.status().upbitPoll.lastIntervalMs, 2500);
  assert.equal(f.monitor.status().bithumb.lastIntervalMs, 2500);
  assert.deepEqual(f.monitor.skipMinutePolls(f.now()), ["upbit", "bithumb"]);
  f.storage.alarm = null; await f.monitor.sync();
  assert.equal(f.storage.alarm, f.now() + 2500);
  assert.equal(f.requests.length, 60);
});

test("a slow feed cannot block the other or start overlapping reads on the next alarm", async () => {
  const f = await fastFixture(); await f.monitor.sync();
  let release; f.upbitGate(new Promise(resolve => { release = resolve; }));
  await f.alarm();
  f.payload([feedItem(2)]);
  await f.alarm();
  assert.equal(f.upbitRequests.length, 2);
  assert.equal(f.requests.length, 3);
  release(); await f.flush();
  assert.equal(f.deliveries.at(-1).source, "bithumb");
});

test("auxiliary reads fit between polls, never in the reserved window, in flight or during recovery", async () => {
  const f = await fastFixture({ pollBithumb: false });
  const delay = offset => f.monitor.backgroundWait(f.now() + offset, 1200);
  assert.equal(delay(0), 0);
  await f.monitor.sync();
  assert.equal(delay(1200), 0);
  assert.ok(delay(1300) > 1200);
  assert.ok(delay(2600) > 0);
  let release;
  f.upbitGate(new Promise(resolve => { release = resolve; }));
  await f.alarm();
  assert.ok(delay(0) > 0);
  release(); await f.flush();
  f.upbitFail(429); await f.tick(2500);
  assert.ok(delay(0) >= 15000);
  assert.ok(f.monitor.skipMinutePolls(f.now() + 15000).includes("upbit"));
  assert.ok(!f.monitor.skipMinutePolls(f.now() + 21000).includes("upbit"));
  f.upbitFail(0); await f.tick(15000);
  assert.equal(delay(1200), 43800);
  assert.ok(f.monitor.backgroundWait(f.now() + 2400, 1200, f.now() + 1200) > 2600);
  const lastBackground = f.now() + 1200;
  await f.tick(5000);
  assert.ok(f.monitor.backgroundWait(f.now() + 1200, 1200, lastBackground) > 0);
  for (let i = 0; i < 16; i++) await f.tick(2500);
  assert.equal(delay(1200), 0);
});

test("scarce shared quota: reserve capacity for live notices without starving checkpoints", async t => {
  let now = fastAt, lastBackground = 0, last = now, gap = 0, limited = 0, success = 0, extra = 0;
  const starts = [];
  const monitor = new FastExchangeNotices({}, {}, async () => {}, { now: () => now });
  monitor.active = true;
  monitor.readUpbit = async () => {
    while (starts.length && starts[0] <= now - 60000) starts.shift();
    if (starts.length >= 4) {
      limited++;
      throw Object.assign(new Error("notice_http_429"), { retryMs: 10000 });
    }
    gap = Math.max(gap, now - last);
    last = now;
    starts.push(now);
    success++;
    return { rows: [{ id: 1 }] };
  };
  for (let i = 0; i < 1440; i++, now += 2500) {
    await monitor.poll("upbitPoll", now);
    if (i % 120 === 12 && !monitor.backgroundWait(now + 1200, 1200, lastBackground)) {
      lastBackground = now + 1200;
      starts.push(lastBackground);
      extra++;
    }
  }
  t.diagnostic(JSON.stringify({ limited, success, gap, extra }));
  assert.ok(limited < 15 && success >= 187 && gap <= 60000 && extra > 0);
});

test("Upbit-only alarms follow precise recovery steps without rounding to a 2.5 second multiple", async () => {
  for (const [initial, expected] of [[10000, 9000], [7000, 6500]]) {
    const f = await fastFixture({ pollBithumb: false });
    await f.monitor.sync();
    const job = f.monitor.polls.get("upbitPoll");
    Object.assign(job, { intervalMs: initial, successes: 2, holdUntil: f.now() });
    await f.alarm(); await f.flush();
    const start = f.now();
    assert.equal(f.monitor.status().upbitPoll.intervalMs, expected);
    await f.alarm(); await f.flush();
    assert.equal(f.storage.alarm, start + expected);
    assert.equal(f.upbitRequests.length, 2);
    await f.alarm(); await f.flush();
    assert.equal(f.monitor.status().upbitPoll.lastIntervalMs, expected);
    assert.equal(f.upbitRequests.length, 3);
  }
});

test("429 count survives restart, respects cooldown and expires after a rolling day", async () => {
  const f = await fastFixture({ pollBithumb: false });
  await f.monitor.sync();
  f.upbitFail(429);
  await f.tick(2500);
  const first = f.now();
  let now = first + 2500;
  const monitor = new FastExchangeNotices({ storage: f.storage }, f.env, async () => {}, {
    pollBithumb: false, fetcher: f.monitor.fetcher, now: () => now
  });
  await monitor.sync();
  assert.equal(f.upbitRequests.length, 2);
  assert.equal(monitor.status().upbitPoll.limitCount24h, 1);
  assert.ok(monitor.skipMinutePolls(now).includes("upbit"));
  now = first + 15000;
  await monitor.sync();
  assert.equal(monitor.status().upbitPoll.limitCount24h, 2);
  f.upbitFail(0);
  now += 15000;
  await monitor.sync();
  assert.equal(monitor.status().upbitPoll.state, "polling");
  assert.equal(monitor.status().upbitPoll.limitCount10m, 2);
  now = first + 600000;
  assert.equal(monitor.status().upbitPoll.limitCount10m, 1);
  now = first + 86400000;
  assert.equal(monitor.status().upbitPoll.limitCount24h, 1);
  now += 15000;
  assert.equal(monitor.status().upbitPoll.limitCount24h, 0);
});

test("rolling quota: preserve recovery across different rejected intervals and return to full speed", async () => {
  let now = fastAt, starts = [], limited = 0, last = 0, maxGap = 0, success = 0;
  const monitor = new FastExchangeNotices({}, {}, async () => {}, { now: () => now });
  monitor.active = true;
  monitor.readUpbit = async () => {
    starts = starts.filter(at => at > now - 60000);
    if (starts.length >= 10 && now - fastAt < 3600000) {
      limited++;
      throw Object.assign(new Error("notice_http_429"), { retryMs: 10000 });
    }
    if (last) maxGap = Math.max(maxGap, now - last);
    starts.push(now);
    last = now;
    success++;
    return { rows: [{ id: 123 }] };
  };
  for (let tick = 0; tick < 1440; tick++) { await monitor.poll("upbitPoll", now); now += 2500; }
  assert.ok(limited > 0 && limited <= 12);
  assert.ok(success >= 470 && maxGap <= 42500);
  for (let tick = 0; tick < 400; tick++) { await monitor.poll("upbitPoll", now); now += 2500; }
  assert.equal(monitor.status().upbitPoll.intervalMs, 2500);
});

test("sustained Upbit limits: avoid rapid relapse and catch every notice after cooldown", async t => {
  const storage = new FastMemory(), seen = new Set(), delays = [];
  let now = fastAt, last = 0, blocked = 0, limited = 0, previous = 0, early = 0;
  const feed = [{ id: 1, title: "baseline" }];
  await storage.put("chain-alert-config-v1", { id: "adaptive", since: now, nativeEnabled: true });
  const monitor = new FastExchangeNotices({ storage }, {}, async (_, rows) => {
    const result = collectFastExchangeNotice(previous || {}, "upbit", rows, now, "fast_poll");
    previous = result.sources;
    for (const event of result.events) {
      delays.push(now - event.publishedAt);
      seen.add(event.id);
    }
  }, { pollBithumb: false, now: () => now, fetcher: async () => {
    if (now < blocked) early++;
    if (now - last < 5000 && now - fastAt < 3600000) {
      limited++; blocked = now + 10000;
      return new Response("", { status: 429 });
    }
    last = now;
    return Response.json({ success: true, data: { notices: feed } });
  } });
  for (let tick = 0; tick < 1440; tick++) {
    if (tick % 12 === 1 + Math.floor(tick / 12) % 5) {
      feed.unshift({ id: 10000 + tick, title: "신규(NEW) 신규 거래지원 안내 (KRW 마켓)",
        first_listed_at: new Date(now - (tick * 137 % 2500)).toISOString() });
      feed.length = Math.min(feed.length, 20);
    }
    await monitor.sync();
    now += 2500;
  }
  t.diagnostic(JSON.stringify({ limited, delivered: delays.length, unique: seen.size,
    meanMs: Math.round(delays.reduce((a, b) => a + b, 0) / delays.length), maxMs: Math.max(...delays) }));
  assert.equal(delays.length, 120);
  assert.equal(early, 0);
  assert.equal(seen.size, 120);
  assert.ok(limited <= 12);
  assert.ok(Math.max(...delays) < 15000);
  assert.ok(delays.reduce((a, b) => a + b, 0) / delays.length < 3500);
  for (let tick = 0; tick < 400; tick++) { await monitor.sync(); now += 2500; }
  assert.equal(monitor.status().upbitPoll.intervalMs, 2500);
});

test("Upbit 429 suspends only Upbit, including backup, until Retry-After", async () => {
  const f = await fastFixture(); f.upbitFail(429); await f.monitor.sync();
  assert.equal(f.monitor.status().upbitPoll.error, "upbit_rate_limited");
  assert.equal(f.monitor.skipMinutePolls(f.now()).includes("upbit"), true);
  for (let i = 0; i < 5; i++) await f.tick(2500);
  assert.equal(f.requests.length, 6); assert.equal(f.upbitRequests.length, 1);
  f.upbitFail(0); await f.tick(2500);
  assert.equal(f.monitor.status().upbitPoll.state, "polling");
  assert.equal(f.upbitRequests.length, 2);
  assert.equal(f.monitor.status().upbitPoll.intervalMs, 5000);
  await f.tick(2500); assert.equal(f.upbitRequests.length, 2);
  f.upbitFail(429); await f.tick(2500);
  assert.equal(f.monitor.status().upbitPoll.intervalMs, 10000);
  f.upbitFail(0); await f.tick(15000);
  assert.equal(f.monitor.status().bithumb.intervalMs, 2500);
  const last429 = f.monitor.status().upbitPoll.last429At;
  assert.equal(last429, f.now() - 15000);
  assert.equal(f.monitor.status().upbitPoll.rateLimitStage, "feed");
  for (let i = 0; i < 16; i++) {
    await f.tick(2500);
    assert.ok(f.monitor.status().upbitPoll.intervalMs >= 2500);
  }
  assert.equal(f.monitor.status().upbitPoll.intervalMs, 2500);
  assert.equal(f.monitor.status().upbitPoll.lastIntervalMs, 2500);
  assert.equal(f.monitor.status().upbitPoll.last429At, last429);
});

test("public Upbit poll loads only unseen listing details, filters mixed markets and deduplicates socket IDs", async () => {
  const row = { ...streamItem(), id: 6895, title: "신규(NEW), 기타(OTHER) 신규 거래지원 안내" };
  let calls = 0;
  const fetcher = async url => {
    calls++; assert.match(url, /announcements\/6895$/);
    return Response.json({ data: { ...row, body: "<table><tr><th>종목</th><th>마켓</th></tr><tr><td>신규(NEW)</td><td>KRW</td></tr><tr><td>기타(OTHER)</td><td>BTC</td></tr></table>" } });
  };
  const initial = await collectUpbitPoll({}, [{ id: 1, title: row.title }], fastAt - 2000, fetcher);
  assert.equal(initial.events.length, 0); assert.equal(calls, 0);
  const listing = await collectUpbitPoll(initial.sources, [row], fastAt, fetcher);
  assert.deepEqual(listing.events.map(event => event.symbols), [["NEW"]]);
  assert.equal(listing.sources.upbit.transport, "fast_poll");
  assert.equal(collectFastExchangeNotice(listing.sources, "upbit", [streamItem()], fastAt + 2000).events.length, 0);
  assert.equal((await collectUpbitPoll(listing.sources, [row], fastAt + 2000, fetcher)).events.length, 0);
  assert.equal(calls, 1);
});

test("rate limiting backs off, never invents a healthy zero feed, and disabling the existing bot stops the alarm", async () => {
  const f = await fastFixture(); await f.monitor.sync(); const checkedAt = f.monitor.status().bithumb.checkedAt;
  f.fail(429); await f.tick(2500); const limited = f.monitor.status().bithumb;
  assert.equal(limited.state, "backoff"); assert.equal(limited.error, "bithumb_rate_limited"); assert.ok(limited.nextAt >= f.now() + 10000);
  const requests = f.requests.length; await f.tick(2500); assert.equal(f.requests.length, requests);
  f.fail(0); f.payload([]); await f.tick(10000); assert.equal(f.monitor.status().bithumb.checkedAt, checkedAt);
  const config = await f.storage.get("chain-alert-config-v1"); config.enabled = false; await f.storage.put("chain-alert-config-v1", config);
  await f.tick(20000); assert.equal(f.storage.alarm, null); assert.equal(f.monitor.status().bithumb.state, "disabled");
});

test("an incomplete public notice is retried even if the feed payload does not change", async () => {
  const f = await fastFixture(); let attempts = 0;
  const deliver = f.monitor.deliver;
  f.monitor.deliver = async (...args) => {
    await deliver(...args);
    return args[0] === "upbit" ? { pending: ++attempts === 1 } : {};
  };
  await f.monitor.sync();
  assert.equal(f.monitor.status().upbitPoll.state, "backoff");
  await f.tick(2500);
  assert.equal(attempts, 2);
  assert.equal(f.monitor.status().upbitPoll.state, "polling");
  await f.tick(2500); assert.equal(attempts, 2);
});

test("Upbit opens exactly one authenticated socket for trade and wallet announcements and never polls trading/private REST APIs", async () => {
  const f = await fastFixture();
  await manageUpbitNoticeKey(f.storage, f.env, "upbit-key", { accessKey: access, secretKey: secret });
  await f.monitor.sync(); await f.flush(); const socket = f.socket();
  assert.equal(socket.accepted, true); assert.equal(f.monitor.status().upbit.state, "connected");
  const subscription = JSON.parse(socket.sent[0]);
  assert.deepEqual(subscription[1], { type: "announcement", categories: ["trade", "wallet"], include_body: true }); assert.ok(socket.sent.includes("PING"));
  socket.message({ status: "UP" }); socket.message(streamItem()); await f.flush();
  assert.equal(f.deliveries.filter(row => row.source === "upbit" && row.transport !== "fast_poll").length, 1);
  await f.tick(2000); assert.equal(f.requests.filter(row => row.url.includes("websocket")).length, 1);
  assert.ok(f.requests.every(row => row.url.includes("websocket/v1/private") || row.url.startsWith("https://api.bithumb.com/v1/notices")));
  const keyRequest = f.requests.find(row => row.url.includes("websocket")); assert.match(keyRequest.options.headers.Authorization, /^Bearer /);
  assert.equal(JSON.stringify(f.monitor.status()).includes(access), false); assert.equal(JSON.stringify(f.monitor.status()).includes(secret), false);
  f.monitor.stop(); assert.equal(socket.closed, true);
});

test("auth failure is explicit and reconnects conservatively; bad encryption cannot send a credential to an upstream", async () => {
  const f = await fastFixture(); await manageUpbitNoticeKey(f.storage, f.env, "upbit-key", { accessKey: access, secretKey: secret }); f.fail(401);
  await f.monitor.sync(); await f.flush();
  assert.equal(f.monitor.status().upbit.error, "upbit_auth_failed"); assert.ok(f.monitor.status().upbit.reconnectAt >= f.now() + 300000);
  await f.tick(2000); assert.equal(f.requests.filter(row => row.url.includes("websocket")).length, 1);
  f.monitor.stop(); f.env.SESSION_SECRET = "changed-secret"; await f.monitor.sync(); await f.flush();
  assert.equal(f.monitor.status().upbit.error, "upbit_key_unavailable"); assert.equal(f.requests.filter(row => row.url.includes("websocket")).length, 1);
});

test('wallet announcements share the official socket; unrelated categories never reach delivery', async () => {
  const f = await fastFixture({ pollBithumb: false });
  await manageUpbitNoticeKey(f.storage, f.env, 'upbit-key', { accessKey: access, secretKey: secret });
  await f.monitor.sync(); await f.flush();
  f.socket().message({ ...streamItem(), category: 'wallet', title: '알파(AAA) 입출금 일시 중단 안내', body: '중단 기간 : 공지사항 등록 시점 ~ 안정성 확인 후 재개' });
  f.socket().message({ ...streamItem(), category: 'service' }); await f.flush();
  const rows = f.deliveries.filter(row => row.transport !== 'fast_poll');
  assert.equal(rows.length, 1); assert.match(rows[0].rows[0].title, /입출금/);
  assert.equal(f.requests.filter(row => /bithumb/.test(row.url)).length, 0);
  assert.ok(f.upbitRequests.every(url => new URL(url).searchParams.get('category') === 'all'));
  f.monitor.stop();
});

test("a restart reuses canonical notice IDs; Upbit REST and WebSocket cannot produce two different incident identities", async () => {
  const message = streamItem(), row = await resolveUpbitStreamNotice(message, async () => { throw new Error("must_not_fetch"); }, fastAt);
  const previous = { upbit: { checkedAt: fastAt - 1000, startedAt: fastAt - 60000, seen: {} } };
  const first = collectFastExchangeNotice(previous, "upbit", [row], fastAt);
  assert.equal(first.events.length, 1); assert.match(first.events[0].id, new RegExp(message.uuid));
  const second = collectFastExchangeNotice(first.sources, "upbit", [{ ...row, id: 6895 }], fastAt + 2000);
  assert.equal(second.events.length, 0);
  for (const invalid of [{ ...message, url: "https://evil.example/" }, { ...message, uuid: "../../bad" }])
    await assert.rejects(() => resolveUpbitStreamNotice(invalid, fetch, fastAt), /notice_stream_invalid/);
  assert.throws(() => normalizeBithumbNotices([{ ...feedItem(), pc_url: "https://evil.example/notice/1" }], fastAt), /notice_feed_invalid/);
});

test("a disabled connection cannot deliver a response which was already in flight", async () => {
  const f = await fastFixture(); let release; const gate = new Promise(resolve => { release = resolve; }); f.gate(gate); f.upbitGate(gate);
  const pending = f.monitor.sync();
  for (let index = 0; index < 10 && !f.requests.length; index++) await Promise.resolve();
  f.monitor.stop(); release(); await pending; await f.flush();
  assert.equal(f.deliveries.length, 0);
});

test("the 2.5-second alarm does not add network wait time to the next polling interval", async () => {
  const storage = new FastMemory(); let now = fastAt;
  await storage.put("chain-alert-config-v1", { id: "latency", since: fastAt, enabled: true, chatId: "synthetic" });
  const monitor = new FastExchangeNotices({ storage }, {}, async () => {}, { now: () => now,
    fetcher: async url => {
      if (url.includes("upbit.com")) return Response.json({ success: true, data: { notices: [{ id: 42, title: "test" }] } });
      now += 175; return Response.json([feedItem()]);
    }, setTimeout: () => 0, clearTimeout: () => {} });
  await monitor.sync(); assert.equal(storage.alarm, fastAt + 2500);
  now = storage.alarm; storage.alarm = null; await monitor.sync(); assert.equal(storage.alarm, fastAt + 5000);
  assert.equal(monitor.status().bithumb.lastIntervalMs, 2500);
});

test("lost heartbeat closes the old Upbit socket and the alarm reconnects a single replacement", async () => {
  const f = await fastFixture(); await manageUpbitNoticeKey(f.storage, f.env, "upbit-key", { accessKey: access, secretKey: secret });
  await f.monitor.sync(); await f.flush(); const old = f.socket();
  await f.tick(71000); assert.equal(old.closed, true); assert.equal(f.monitor.status().upbit.error, "upbit_heartbeat_timeout");
  await f.tick(2500); await f.flush(); assert.notEqual(f.socket(), old); assert.equal(f.monitor.status().upbit.state, "connected");
  assert.equal(f.requests.filter(row => row.url.includes("websocket")).length, 2);
  f.monitor.stop();
});

test("blocked Open API falls back to the official web feed without retrying the blocked endpoint on every alarm", async () => {
  const storage = new FastMemory(); let now = fastAt, primary = 0, web = 0;
  await storage.put("chain-alert-config-v1", { id: "fallback", since: fastAt, enabled: true, chatId: "synthetic" });
  const monitor = new FastExchangeNotices({ storage }, {}, async () => {}, { now: () => now,
    fetcher: async url => {
      if (url.includes("upbit.com")) return Response.json({ success: true, data: { notices: [{ id: 42, title: "test" }] } });
      if (url.includes("api.bithumb.com")) { primary++; return new Response("blocked", { status: 403 }); }
      web++; return Response.json({ status: 200, data: [{ pcUrl: "https://feed.bithumb.com/notice/1", title: "신규(NEW) 원화 마켓 추가", publicationDateTime: "2026-12-15 19:00:00", modifyDateTime: "2026-12-15 19:00:00", categoryName1: "마켓 추가" }] });
    }, setTimeout: () => 0, clearTimeout: () => {} });
  await monitor.sync(); assert.equal(monitor.status().bithumb.state, "polling"); assert.equal(monitor.status().bithumb.source, "official_web");
  now += 2500; storage.alarm = null; await monitor.sync(); assert.equal(primary, 1); assert.equal(web, 2);
});
