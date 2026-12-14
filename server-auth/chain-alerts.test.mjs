import assert from "node:assert/strict";
import test from "node:test";
import { DatabaseSync } from "node:sqlite";
import { manageChainAlerts, chainAlertStatus, deliverChainAlerts } from "./chain-alerts.js";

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
  const run = (action, body = {}) => manageChainAlerts(storage, env, action, body, fetcher, now);
  const connect = async () => {
    await run("setup", { botToken: token });
    const config = await storage.get("chain-alert-config-v1");
    updates = [{ message: { date: Math.floor(now / 1000), text: `/start chain_${config.pairNonce}`, chat: { type: "private", id: 12345 }, from: { id: 12345 } } }];
    await run("connect"); calls.length = 0;
  };
  return { storage, env, token, calls, fetcher, run, connect, now: () => now, advance: ms => { now += ms; }, webhook: value => { webhook = value; },
    updates: value => { updates = value; }, fail: value => { fail = value; } };
}

function monitor(at, state = "halt_suspected") {
  return { checkedAt: at, errors: [], wallets: [{ symbol: "AAA", net: "ETH", name: "Ethereum", wallet: "working" }, { symbol: "BBB", net: "ETH", name: "Ethereum", wallet: "working" }],
    walletAt: at, bithumbAt: at, bithumb: {}, networks: {}, catalogs: { upbit: { rows: [{ symbol: "AAA", name: "AAA" }, { symbol: "BBB", name: "BBB" }] } },
    chains: { ethereum: { state, since: at, checkedAt: at, source: "rpc", samples: 2 } },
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
  assert.equal(JSON.stringify(ready).includes("12345"), false);
  await assert.rejects(() => f.run("connect"), /pair_expired/);
});

test("an existing webhook is never removed or hijacked", async () => {
  const f = fixture(); f.webhook("https://existing.example/bot");
  await assert.rejects(() => f.run("setup", { botToken: f.token }), /bot_in_use/);
  assert.equal((await chainAlertStatus(f.storage)).configured, false);
  assert.equal(f.calls.some(call => /deleteWebhook|setWebhook/.test(call.method)), false);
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
  assert.equal(f.calls.filter(call => call.method === "sendMessage").length, 2);
  assert.match(f.calls.at(-1).body.text, /블록 진행 복구/);
  assert.equal((await chainAlertStatus(f.storage, f.now())).pending, 0);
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
