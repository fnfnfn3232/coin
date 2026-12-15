import { normalizeBithumbNotices, resolveUpbitStreamNotice } from "./exchange-notices.js";

const FAST_KEY = "chain-alert-upbit-key-v1";
const FAST_STATUS = "chain-alert-fast-status-v1";
const FAST_INTERVAL = 2000;
const fastValidKey = value => typeof value === "string" && /^[A-Za-z0-9_-]{20,200}$/.test(value);
const fastBase64 = bytes => btoa(String.fromCharCode(...new Uint8Array(bytes))).replace(/=/g, "").replace(/\+/g, "-").replace(/\//g, "_");

async function fastEncryptionKey(env) {
  if (!env.SESSION_SECRET) throw new Error("upbit_key_unavailable");
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`upbit-announcement-key-v1:${env.SESSION_SECRET}`));
  return crypto.subtle.importKey("raw", bytes, "AES-GCM", false, ["encrypt", "decrypt"]);
}

export async function manageUpbitNoticeKey(storage, env, action, body = {}) {
  if (action === "upbit-clear") { await storage.delete(FAST_KEY); return; }
  if (action !== "upbit-key" || !fastValidKey(body.accessKey) || !fastValidKey(body.secretKey)) throw new Error("upbit_key_invalid");
  const id = crypto.randomUUID(), iv = crypto.getRandomValues(new Uint8Array(12));
  const bytes = new TextEncoder().encode(JSON.stringify({ accessKey: body.accessKey, secretKey: body.secretKey }));
  const data = await crypto.subtle.encrypt({ name: "AES-GCM", iv, additionalData: new TextEncoder().encode(id) }, await fastEncryptionKey(env), bytes);
  await storage.put(FAST_KEY, { id, iv: [...iv], data: [...new Uint8Array(data)] });
}

async function fastOpenKey(record, env) {
  try {
    const bytes = await crypto.subtle.decrypt({ name: "AES-GCM", iv: new Uint8Array(record.iv), additionalData: new TextEncoder().encode(record.id) },
      await fastEncryptionKey(env), new Uint8Array(record.data));
    const value = JSON.parse(new TextDecoder().decode(bytes));
    if (!fastValidKey(value.accessKey) || !fastValidKey(value.secretKey)) throw new Error("invalid");
    return value;
  } catch { throw new Error("upbit_key_unavailable"); }
}

export async function upbitAnnouncementJwt(accessKey, secretKey) {
  if (!fastValidKey(accessKey) || !fastValidKey(secretKey)) throw new Error("upbit_key_invalid");
  const encode = value => fastBase64(new TextEncoder().encode(JSON.stringify(value)));
  const payload = `${encode({ alg: "HS512", typ: "JWT" })}.${encode({ access_key: accessKey, nonce: crypto.randomUUID() })}`;
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secretKey), { name: "HMAC", hash: "SHA-512" }, false, ["sign"]);
  return `${payload}.${fastBase64(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(payload)))}`;
}

export class FastExchangeNotices {
  constructor(state, env, deliver, dependencies = {}) {
    this.state = state; this.env = env; this.deliver = deliver;
    this.fetcher = dependencies.fetcher || ((...args) => fetch(...args));
    this.now = dependencies.now || Date.now;
    this.later = dependencies.setTimeout || setTimeout; this.cancel = dependencies.clearTimeout || clearTimeout;
    this.generation = 0; this.active = false; this.pending = new Map();
    this.health = { version: 1, bithumb: { state: "disabled", intervalMs: FAST_INTERVAL, checkedAt: 0, error: "" },
      upbit: { state: "key_required", connectedAt: 0, lastMessageAt: 0, lastHeartbeatAt: 0, error: "" } };
  }

  launch(callback) {
    const task = Promise.resolve().then(callback).catch(() => {});
    if (this.state.waitUntil) this.state.waitUntil(task);
    return task;
  }

  status() { return structuredClone(this.health); }

  async persist(force = false) {
    const now = this.now();
    if (!force && now - (this.persistedAt || 0) < 30000) return;
    this.persistedAt = now;
    await this.state.storage.put(FAST_STATUS, { ...this.status(), checkedAt: now });
  }

  stop() {
    this.active = false; this.generation++;
    for (const name of ["pollTimer", "reconnectTimer", "pendingTimer"]) { if (this[name] !== undefined) this.cancel(this[name]); this[name] = undefined; }
    this.abortPoll?.abort(); this.abortSocket?.abort(); this.pending.clear();
    const socket = this.socket; this.socket = null;
    try { socket?.close(1000, "monitor_stopped"); } catch { /* The peer may already be closed. */ }
    this.credentials = null; this.keyId = ""; this.digest = "";
    this.health.bithumb.state = "disabled"; this.health.upbit.state = "disabled";
  }

  async sync() {
    if (typeof this.state.storage.setAlarm !== "function") return this.status();
    if (this.syncPromise) return this.syncPromise;
    this.syncPromise = this.syncOnce().finally(() => { this.syncPromise = null; });
    return this.syncPromise;
  }

  async syncOnce() {
    const config = await this.state.storage.get("chain-alert-config-v1");
    if (!config?.enabled || !config.chatId) {
      if (this.active) this.stop();
      await this.state.storage.deleteAlarm(); await this.persist(true); return this.status();
    }
    const session = `${config.id}:${config.since}`;
    if (this.session !== session) { this.stop(); this.session = session; }
    this.active = true;
    await this.scheduleNext();
    const record = await this.state.storage.get(FAST_KEY);
    if ((record?.id || "") !== (this.keyId || "")) {
      const socket = this.socket; this.socket = null;
      try { socket?.close(1000, "key_changed"); } catch {}
      this.credentials = null; this.keyId = record?.id || ""; this.reconnectAt = 0; this.connectionFailures = 0;
      if (record) try { this.credentials = await fastOpenKey(record, this.env); }
      catch { this.health.upbit = { ...this.health.upbit, state: "error", error: "upbit_key_unavailable" }; }
    }
    if (!record) this.health.upbit = { ...this.health.upbit, state: "key_required", error: "" };
    if (!this.pollPromise && this.now() >= (this.health.bithumb.nextAt || 0)) await this.poll();
    if (this.credentials && !this.socket && !this.connectPromise && this.now() >= (this.reconnectAt || 0)) this.launch(() => this.connect());
    if (this.socket) {
      if (this.now() - Math.max(this.health.upbit.lastHeartbeatAt || 0, this.health.upbit.connectedAt || 0) > 70000) this.disconnect("upbit_heartbeat_timeout");
      else if (this.now() - (this.lastPingAt || 0) >= 30000) try { this.socket.send("PING"); this.lastPingAt = this.now(); } catch { this.disconnect("upbit_disconnected"); }
    }
    await this.persist(); return this.status();
  }

  async scheduleNext(force = false) {
    if (!this.active) return;
    const now = this.now(), target = force ? this.health.bithumb.nextAt : this.health.bithumb.nextAt > now && !this.pollPromise ? this.health.bithumb.nextAt : now + 30000;
    const due = Math.min(Math.max(now + 1, target || now + 30000), this.credentials ? now + 30000 : Infinity);
    const existing = await this.state.storage.getAlarm();
    if (force || !existing || existing < now || existing > due) await this.state.storage.setAlarm(due);
  }

  async poll() {
    if (!this.active || this.pollPromise) return;
    const generation = this.generation, started = this.now();
    const lastIntervalMs = this.lastPollStartedAt ? started - this.lastPollStartedAt : 0;
    this.lastPollStartedAt = started; this.pollCount = (this.pollCount || 0) + 1;
    this.pollPromise = (async () => {
      let delay = 0;
      try {
        this.abortPoll = new AbortController();
        const { rows, source } = await this.readBithumb();
        if (!this.active || this.generation !== generation) return;
        const digest = JSON.stringify(rows);
        if (digest !== this.digest) { await this.deliver("bithumb", rows, this.now()); this.digest = digest; }
        this.pollFailures = 0;
        this.health.bithumb = { state: "polling", intervalMs: FAST_INTERVAL, checkedAt: this.now(), error: "", source, pollCount: this.pollCount, lastIntervalMs };
      } catch (error) {
        if (!this.active || this.generation !== generation) return;
        this.pollFailures = (this.pollFailures || 0) + 1;
        if (error.retryMs) delay = error.retryMs;
        delay = Math.max(delay, Math.min(60000, FAST_INTERVAL * 2 ** Math.min(5, this.pollFailures)));
        this.health.bithumb = { ...this.health.bithumb, state: "backoff", error: error.message === "bithumb_rate_limited" ? error.message : "bithumb_unavailable" };
      } finally {
        this.pollPromise = null;
        if (this.active && this.generation === generation) {
          const wait = Math.max(delay, FAST_INTERVAL - (this.now() - started));
          this.health.bithumb.nextAt = this.now() + wait;
          await this.scheduleNext(true);
          await this.persist();
        }
      }
    })();
    return this.pollPromise;
  }

  async readBithumb() {
    const endpoints = this.now() >= (this.primaryRetryAt || 0) ? ["open_api", "official_web"] : ["official_web"];
    let failure;
    for (const source of endpoints) try {
      const url = source === "open_api" ? "https://api.bithumb.com/v1/notices?count=20"
        : "https://gw.bithumb.com/feed/v2/customer-support/articles/notices/recent?count=20";
      const response = await this.fetcher(url, { redirect: "manual", headers: { Accept: "application/json" },
        signal: AbortSignal.any([this.abortPoll.signal, AbortSignal.timeout(5000)]) });
      if (!response.ok) {
        const retry = Number(response.headers?.get("Retry-After"));
        await response.body?.cancel();
        const error = new Error(response.status === 429 ? "bithumb_rate_limited" : "bithumb_unavailable");
        if (response.status === 429) { error.retryMs = Math.max(10000, Math.min(300000, (Number.isFinite(retry) && retry > 0 ? retry : 10) * 1000)); throw error; }
        throw error;
      }
      const payload = await this.readJson(response);
      if (source === "open_api") return { rows: normalizeBithumbNotices(payload, this.now()), source };
      if (payload?.status !== 200 || !Array.isArray(payload.data)) throw new Error("bithumb_unavailable");
      return { rows: normalizeBithumbNotices(payload.data.map(item => ({ pc_url: item.pcUrl, title: item.title,
        published_at: item.publicationDateTime, modified_at: item.modifyDateTime, categories: [item.categoryName1 || ""] })), this.now()), source };
    } catch (error) {
      if (error.message === "bithumb_rate_limited") throw error;
      failure = error;
      if (source === "open_api") this.primaryRetryAt = this.now() + 5 * 60000;
    }
    throw failure || new Error("bithumb_unavailable");
  }

  async readJson(response) {
    const reader = response.body.getReader(), decoder = new TextDecoder(); let raw = "", bytes = 0;
    try {
      for (;;) { const part = await reader.read(); if (part.done) break; bytes += part.value.byteLength; if (bytes > 256000) throw new Error("limit"); raw += decoder.decode(part.value, { stream: true }); }
      return JSON.parse(raw + decoder.decode());
    } finally { await reader.cancel().catch(() => {}); }
  }

  async connect() {
    if (!this.active || !this.credentials || this.socket || this.connectPromise || this.now() < (this.reconnectAt || 0)) return;
    const generation = this.generation, keyId = this.keyId;
    this.connectPromise = (async () => {
      this.health.upbit.state = "connecting";
      try {
        const jwt = await upbitAnnouncementJwt(this.credentials.accessKey, this.credentials.secretKey);
        const abort = new AbortController(); this.abortSocket = abort;
        const timeout = this.later(() => abort.abort(), 7000);
        let response;
        try { response = await this.fetcher("https://api.upbit.com/websocket/v1/private", { redirect: "manual", headers: { Upgrade: "websocket", Authorization: `Bearer ${jwt}` }, signal: abort.signal }); }
        finally { this.cancel(timeout); }
        if (response.status !== 101 || !response.webSocket) {
          await response.body?.cancel();
          throw new Error(response.status === 401 || response.status === 403 ? "upbit_auth_failed" : response.status === 429 ? "upbit_connection_limited" : "upbit_unavailable");
        }
        const socket = response.webSocket;
        if (!this.active || generation !== this.generation || keyId !== this.keyId) { socket.accept(); socket.close(1000, "stale_connection"); return; }
        socket.accept(); this.socket = socket;
        socket.addEventListener("message", event => this.launch(() => this.message(socket, event.data)));
        socket.addEventListener("close", () => { if (this.socket === socket) this.disconnect("upbit_disconnected"); });
        socket.addEventListener("error", () => { if (this.socket === socket) this.disconnect("upbit_disconnected"); });
        socket.send(JSON.stringify([{ ticket: crypto.randomUUID() }, { type: "announcement", categories: ["trade"], include_body: true }, { format: "DEFAULT" }]));
        socket.send("PING");
        this.connectionFailures = 0;
        this.health.upbit = { state: "connected", connectedAt: this.now(), lastMessageAt: 0, lastHeartbeatAt: 0, error: "" };
      } catch (error) {
        if (this.active && generation === this.generation && keyId === this.keyId) this.disconnect(["upbit_auth_failed", "upbit_connection_limited"].includes(error.message) ? error.message : "upbit_unavailable");
      } finally { this.connectPromise = null; await this.persist(true); }
    })();
    return this.connectPromise;
  }

  disconnect(error) {
    const socket = this.socket; this.socket = null;
    try { socket?.close(1000, "reconnecting"); } catch {}
    if (!this.active) return;
    this.connectionFailures = (this.connectionFailures || 0) + 1;
    const delay = error === "upbit_auth_failed" ? 300000 : Math.min(60000, 2000 * 2 ** Math.min(5, this.connectionFailures - 1));
    this.reconnectAt = this.now() + delay;
    this.health.upbit = { ...this.health.upbit, state: "backoff", error, reconnectAt: this.reconnectAt };
    this.launch(() => this.persist(true));
  }

  async message(socket, data) {
    if (!this.active || this.socket !== socket) return;
    try {
      const size = typeof data === "string" ? new TextEncoder().encode(data).byteLength : data?.byteLength ?? data?.size;
      if (!Number.isFinite(size) || size > 256000) throw new Error("invalid");
      const raw = typeof data === "string" ? data : data instanceof ArrayBuffer ? new TextDecoder().decode(data) : await data.text();
      const value = JSON.parse(raw);
      if (value?.status === "UP") { this.health.upbit.lastHeartbeatAt = this.now(); return; }
      if (value?.error) { this.disconnect(value.error.name === "INVALID_AUTH" ? "upbit_auth_failed" : "upbit_subscription_failed"); return; }
      if (value?.type !== "announcement" || value.category !== "trade") return;
      this.health.upbit.lastMessageAt = this.now();
      if (this.pending.size >= 8 && !this.pending.has(value.uuid)) throw new Error("overflow");
      this.pending.set(value.uuid, { value, attempts: 0 });
      await this.drainPending();
    } catch { this.health.upbit.error = "upbit_message_invalid"; await this.persist(true); }
  }

  async drainPending() {
    if (this.draining || !this.active) return;
    const generation = this.generation;
    this.draining = true;
    try {
      for (const [id, item] of this.pending) {
        try {
          const row = await resolveUpbitStreamNotice(item.value, this.fetcher, this.now());
          if (!this.active || generation !== this.generation) return;
          if (row) await this.deliver("upbit", [row], this.now());
          this.pending.delete(id); this.health.upbit.error = "";
        } catch {
          item.attempts++; if (item.attempts >= 6) this.pending.delete(id);
          this.health.upbit.error = "upbit_notice_retry";
        }
      }
    } finally {
      this.draining = false;
      if (this.active && this.pending.size && this.pendingTimer === undefined) this.pendingTimer = this.later(() => {
        this.pendingTimer = undefined; this.launch(() => this.drainPending());
      }, 2000);
      await this.persist();
    }
  }
}
