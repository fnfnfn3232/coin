import { normalizeBithumbNotices, resolveUpbitStreamNotice, readUpbitFeed, noticeRetryDelay, createUpbitNoticeFetcher } from "./exchange-notices.js";

const FAST_KEY = "chain-alert-upbit-key-v1";
const FAST_STATUS = "chain-alert-fast-status-v1";
const LIMIT_HISTORY = "chain-alert-upbit-limits-v1";
const FAST_INTERVAL = 2500;
const LIMIT_RELAPSE_MS = 10 * 60000;
const FAST_RECOVERY_MS = 5 * 60000;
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
    this.now = dependencies.now || Date.now;
    this.fetcher = dependencies.fetcher || createUpbitNoticeFetcher((...args) => fetch(...args), {
      now: this.now,
      backgroundWait: (now, spacing, last) => this.backgroundWait(now, spacing, last),
      resumeAt: () => Math.max(this.limitHistory?.retryAt || 0, this.lastRejection?.until || 0),
      onLimit: data => {
        this.lastRejection = data;
        console.warn("upbit_request_rejected", JSON.stringify(data));
      }
    });
    this.pollBithumb = dependencies.pollBithumb !== false;
    this.later = dependencies.setTimeout || setTimeout; this.cancel = dependencies.clearTimeout || clearTimeout;
    this.generation = 0; this.active = false; this.pending = new Map();
    this.polls = new Map();
    this.health = { version: 3, baseIntervalMs: FAST_INTERVAL, bithumb: { state: "disabled", intervalMs: FAST_INTERVAL, checkedAt: 0, error: "" },
      upbitPoll: { state: "disabled", intervalMs: FAST_INTERVAL, checkedAt: 0, error: "" },
      upbit: { state: "key_required", connectedAt: 0, lastMessageAt: 0, lastHeartbeatAt: 0, error: "" } };
  }

  launch(callback) {
    const task = Promise.resolve().then(callback).catch(() => {});
    if (this.state.waitUntil) this.state.waitUntil(task);
    return task;
  }

  status() {
    const result = structuredClone(this.health);
    const now = this.now(), cutoff = now - 86400000;
    const events = this.limits || [];
    const first = events.findIndex(at => at > cutoff);
    if (this.limits) {
      result.upbitPoll.limitCount24h = first < 0 ? 0 : events.length - first;
      const recent = events.findLastIndex(at => at <= now - 600000);
      result.upbitPoll.limitCount10m = events.length - recent - 1;
    }
    if (this.lastRejection) result.upbitPoll.lastRejection = { ...this.lastRejection };
    return result;
  }

  async persist(force = false) {
    const now = this.now();
    if (!force && !this.limitDirty && now - (this.persistedAt || 0) < 30000) return;
    this.persistedAt = now;
    if (this.limitDirty) {
      this.limitDirty = false;
      try {
        await this.state.storage.put(LIMIT_HISTORY, this.limitHistory);
      } catch {
        this.limitDirty = true;
      }
    }
    await this.state.storage.put(FAST_STATUS, { ...this.status(), checkedAt: now });
  }

  stop() {
    this.active = false; this.generation++;
    for (const name of ["pollTimer", "reconnectTimer", "pendingTimer"]) { if (this[name] !== undefined) this.cancel(this[name]); this[name] = undefined; }
    for (const job of this.polls.values()) job.controller?.abort();
    this.polls.clear(); this.nextTick = 0; this.latestFeed = null;
    this.abortSocket?.abort(); this.pending.clear();
    const socket = this.socket; this.socket = null;
    try { socket?.close(1000, "monitor_stopped"); } catch { /* The peer may already be closed. */ }
    this.credentials = null; this.keyId = "";
    for (const key of ["upbitPoll", "bithumb"]) this.health[key] = { state: "disabled", intervalMs: FAST_INTERVAL, checkedAt: 0, error: "" };
    this.health.upbit.state = "disabled";
  }

  async sync({ background = false } = {}) {
    if (typeof this.state.storage.setAlarm !== "function") return this.status();
    if (!this.syncPromise) this.syncPromise = this.syncOnce().finally(() => { this.syncPromise = null; });
    const tasks = await this.syncPromise;
    if (tasks.length) {
      // Await both results for the shared checkpoint, not for the next alarm.
      const generation = this.generation;
      const complete = Promise.all(tasks).then(() => {
        if (this.active && generation === this.generation) return this.persist();
      });
      if (background && this.state.waitUntil) this.state.waitUntil(complete);
      else await complete;
    }
    return this.status();
  }

  async syncOnce() {
    const config = await this.state.storage.get("chain-alert-config-v1");
    if (!config?.nativeEnabled && (!config?.enabled || !config.chatId)) {
      if (this.active) this.stop();
      if (await this.state.storage.getAlarm() !== null) await this.state.storage.deleteAlarm();
      if (this.session) { this.session = null; await this.persist(true); }
      return [];
    }
    const session = `${config.id}:${config.since}`;
    if (this.session !== session) { this.stop(); this.session = session; }
    this.active = true;
    const now = this.now(), due = !this.nextTick || now >= this.nextTick;
    // One durable reservation before network I/O, shared by both feeds.
    // Keep a watchdog while a fetch is running. Once it has finished, wake at
    // the actual deadline rather than rounding every probe up to a 2.5s tick.
    const pollDue = this.health.upbitPoll.nextAt;
    const align = !this.pollBithumb && !this.socket && !this.polls.get("upbitPoll")?.controller
      && pollDue > now && this.health.upbitPoll.state === "polling";
    const next = due ? (align ? pollDue : now + FAST_INTERVAL) : this.nextTick;
    if (await this.state.storage.getAlarm() !== next) await this.state.storage.setAlarm(next);
    this.nextTick = next;
    const record = await this.state.storage.get(FAST_KEY);
    if (!this.limits) {
      this.limitHistory = await this.state.storage.get(LIMIT_HISTORY);
      this.limits = this.limitHistory?.events || [];
      this.lastRejection ??= this.limitHistory?.lastRejection;
    }
    if (!this.polls.has("upbitPoll")) {
      const previous = this.limitHistory;
      if (previous?.last429At) {
        const { last429At, rateLimitStage, retryAt } = previous;
        const rateLimit = { last429At, rateLimitStage, retryAt };
        const waiting = retryAt > now;
        const holdUntil = previous.holdUntil || 0;
        const intervalMs = waiting || holdUntil > now - 60000 ? previous.intervalMs : FAST_INTERVAL;
        this.polls.set("upbitPoll", { failures: 0, count: 0, intervalMs, rateLimit, holdUntil });
        Object.assign(this.health.upbitPoll, rateLimit, waiting
          ? { state: "backoff", error: "upbit_rate_limited", nextAt: retryAt, intervalMs } : {});
      }
    }
    if ((record?.id || "") !== (this.keyId || "")) {
      const socket = this.socket; this.socket = null;
      try { socket?.close(1000, "key_changed"); } catch {}
      this.credentials = null; this.keyId = record?.id || ""; this.reconnectAt = 0; this.connectionFailures = 0;
      if (record) try { this.credentials = await fastOpenKey(record, this.env); }
      catch { this.health.upbit = { ...this.health.upbit, state: "error", error: "upbit_key_unavailable" }; }
    }
    if (!record) this.health.upbit = { ...this.health.upbit, state: "key_required", error: "" };
    const tasks = [];
    if (due) {
      if (this.pollBithumb) tasks.push(this.poll("bithumb", now));
      if (!this.socket) tasks.push(this.poll("upbitPoll", now));
      else this.health.upbitPoll.state = "standby";
    }
    if (this.credentials && !this.socket && !this.connectPromise && this.now() >= (this.reconnectAt || 0)) this.launch(() => this.connect());
    if (this.socket) {
      if (this.now() - Math.max(this.health.upbit.lastHeartbeatAt || 0, this.health.upbit.connectedAt || 0) > 70000) this.disconnect("upbit_heartbeat_timeout");
      else if (this.now() - (this.lastPingAt || 0) >= 30000) try { this.socket.send("PING"); this.lastPingAt = this.now(); } catch { this.disconnect("upbit_disconnected"); }
    }
    return tasks;
  }

  backgroundWait(now, spacing, lastBackground = 0) {
    if (!this.active) return 0;
    const job = this.polls.get("upbitPoll");
    if (job?.controller || this.pending.size) return 250;
    if (this.socket) return 0;
    const poll = this.health.upbitPoll;
    // A background read must not consume the spacing needed by the next feed request.
    const due = poll.nextAt || this.nextTick;
    if (!due || due <= now) return 250;
    const rejected = Math.max(poll.last429At || 0, this.lastRejection?.at || 0);
    if (rejected && now - rejected < 60000) return rejected + 60000 - now;
    const budget = job?.budget;
    if (budget?.until > now && Math.ceil(60000 / poll.intervalMs) >= budget.count) {
      // Allow one checkpoint after prolonged contention, never inside the cooldown.
      const retry = Math.max(lastBackground, job.contendedSince) + LIMIT_RELAPSE_MS;
      if (retry > now) return Math.min(retry, budget.until) - now;
    }
    const usedGap = poll.intervalMs > FAST_INTERVAL && lastBackground > 0 && lastBackground >= poll.checkedAt;
    if (poll.state === "backoff" || usedGap || due - now < spacing + 50) return due - now + 100;
    return 0;
  }

  skipMinutePolls(now) {
    return ["upbit", "bithumb"].filter(source => {
      const key = source === "upbit" ? "upbitPoll" : source, health = this.health[key];
      return this.polls.get(key)?.controller || (health.state === "polling" && now - health.checkedAt < Math.max(15000, health.intervalMs + 5000))
        || (health.error === source + "_rate_limited" && health.nextAt + (source === "upbit" && this.active ? FAST_INTERVAL * 2 : 0) > now);
    });
  }

  async poll(key, started) {
    const job = this.polls.get(key) || { failures: 0, count: 0, intervalMs: FAST_INTERVAL };
    if (job.controller || started < (this.health[key].nextAt || 0)) return;
    this.polls.set(key, job);
    const generation = this.generation, upbit = key === "upbitPoll";
    const lastIntervalMs = job.started ? started - job.started : 0;
    job.started = started; job.count++;
    job.controller = new AbortController();
    try {
      const { rows, source } = upbit ? await this.readUpbit(job) : await this.readBithumb(job.controller.signal);
      if (!this.active || this.generation !== generation) return;
      if (upbit) job.accepted = [...(job.accepted || []).filter(at => at > started - 60000), started];
      if (upbit && rows.length) this.latestFeed = { source, rows, at: this.now(), intervalMs: job.intervalMs };
      const digest = JSON.stringify(rows);
      if (digest !== job.digest) {
        const delivered = await this.deliver(upbit ? "upbit" : "bithumb", rows, this.now(), "fast_poll");
        if (delivered?.pending) throw Object.assign(new Error("notice_market_pending"), { retryMs: delivered.retryMs || 0, pending: true });
        if (!this.active || this.generation !== generation) return;
        job.digest = digest;
      }
      job.failures = 0;
      // Avoid immediately returning to the rejected rate after a single success.
      job.stableSince ??= started;
      job.successes = (job.successes || 0) + 1;
      if (job.intervalMs > FAST_INTERVAL && (upbit ? job.successes >= 3 && started >= (job.holdUntil || 0) : started - job.stableSince >= FAST_RECOVERY_MS)) {
        const gradual = !upbit || job.holdUntil;
        const step = upbit ? (job.intervalMs > 7000 ? 1000 : 500) : FAST_INTERVAL;
        job.intervalMs = Math.max(FAST_INTERVAL, gradual ? job.intervalMs - step : job.intervalMs / 2);
        // Observe a full minute at each new rate after repeated rejections.
        if (upbit && gradual) job.holdUntil = job.intervalMs > FAST_INTERVAL ? started + 60000 : 0;
        job.successes = 0;
        job.stableSince = started;
      }
      this.health[key] = { ...job.rateLimit, state: "polling", intervalMs: job.intervalMs, checkedAt: this.now(), error: "", source,
        pollCount: job.count, lastIntervalMs, nextAt: started + job.intervalMs };
    } catch (error) {
      if (!this.active || this.generation !== generation) return;
      job.stableSince = null;
      job.successes = 0;
      const attemptedMs = job.intervalMs;
      if (error.retryMs) job.intervalMs = Math.min(20000, attemptedMs * 2);
      if (upbit && error.retryMs) {
        // After repeated rejections probe one step faster, not twice as fast.
        // Hold the safer cadence, never pause collection for the hold duration.
        const now = this.now(), previous = this.limitHistory;
        const accepted = (job.accepted || []).filter(at => at > now - 60000);
        // Estimate a temporary safe cadence from successful reads, not from retries.
        const cleanWindow = !error.pending && accepted.length >= 4 && accepted.length < 24
          && !(previous?.last429At > now - 60000);
        const recurring = cleanWindow || this.limits?.at(-2) > now - LIMIT_RELAPSE_MS
          || (previous?.holdUntil > 0 && previous.holdUntil > now - 60000);
        job.holdMs = 0;
        if (recurring) {
          const step = attemptedMs >= 7000 ? 1000 : 500;
          job.intervalMs = Math.min(20000, attemptedMs + (job.failures || (attemptedMs === FAST_INTERVAL && !cleanWindow) ? FAST_INTERVAL : step));
          if (job.failures && job.budget?.reset > now) {
            // The original burst has not aged out yet; this says nothing about the new cadence.
            job.intervalMs = attemptedMs;
          } else if (cleanWindow) {
            const target = Math.ceil(60000 / accepted.length / 500) * 500;
            job.intervalMs = Math.max(job.intervalMs, target);
            if (!(job.budget?.until >= now)) job.contendedSince = now;
            job.budget = { count: accepted.length, until: now + LIMIT_RELAPSE_MS, reset: accepted[0] + 60000 };
          } else if (!error.pending && job.budget?.until > now) {
            job.budget.until = now + LIMIT_RELAPSE_MS;
          }
          const relapsed = now - previous?.last429At <= LIMIT_RELAPSE_MS + 300000;
          job.holdMs = previous?.holdMs && (relapsed || now - previous.holdUntil <= 120000)
            ? LIMIT_RELAPSE_MS : 120000;
        }
        job.holdUntil = job.holdMs ? now + job.holdMs : 0;
      }
      job.failures++;
      const retryNextTick = error.pending && !error.retryMs && job.failures === 1;
      const windowWait = error.retryMs && !error.pending && job.failures > 1 ? (job.budget?.reset || 0) - this.now() : 0;
      const delay = Math.max(error.retryMs || 0, job.intervalMs, windowWait,
        Math.min(60000, FAST_INTERVAL * 2 ** Math.min(5, job.failures)));
      if (upbit && error.retryMs) {
        const last429At = this.now();
        this.limits = (this.limits || []).filter(at => at > last429At - 86400000);
        this.limits.push(last429At);
        this.limitDirty = true;
        job.rateLimit = { last429At, retryAt: last429At + delay, rateLimitStage: error.pending ? "detail" : "feed" };
        this.limitHistory = { ...job.rateLimit, intervalMs: job.intervalMs, attemptedMs,
          holdUntil: job.holdUntil, holdMs: job.holdMs, events: this.limits, lastRejection: this.lastRejection };
        console.warn("upbit_notice_429", JSON.stringify({ ...job.rateLimit, attemptedMs, lastIntervalMs,
          nextIntervalMs: job.intervalMs, holdUntil: job.holdUntil, retryMs: error.retryMs }));
      }
      this.health[key] = { ...this.health[key], ...job.rateLimit, state: "backoff", intervalMs: job.intervalMs, nextAt: retryNextTick ? started + job.intervalMs : this.now() + delay,
        error: (upbit ? "upbit" : "bithumb") + (error.retryMs ? "_rate_limited" : "_unavailable") };
    } finally {
      job.controller = null;
    }
  }

  async readUpbit(job) {
    const read = backup => readUpbitFeed(this.fetcher, AbortSignal.any([job.controller.signal, AbortSignal.timeout(5000)]), backup);
    if (this.now() >= (job.primaryRetryAt || 0)) {
      try { return { rows: await read(false), source: "pub_info" }; }
      catch (error) {
        if (job.controller.signal.aborted || error.retryMs) throw error;
        job.primaryRetryAt = this.now() + 300000;
      }
    }
    return { rows: await read(true), source: "api_manager" };
  }

  async readBithumb(signal) {
    const endpoints = this.now() >= (this.primaryRetryAt || 0) ? ["open_api", "official_web"] : ["official_web"];
    let failure;
    for (const source of endpoints) try {
      const url = source === "open_api" ? "https://api.bithumb.com/v1/notices?count=20"
        : "https://gw.bithumb.com/feed/v2/customer-support/articles/notices/recent?count=20";
      const response = await this.fetcher(url, { redirect: "manual", headers: { Accept: "application/json" },
        signal: AbortSignal.any([signal, AbortSignal.timeout(5000)]) });
      if (!response.ok) {
        await response.body?.cancel();
        const error = new Error(response.status === 429 ? "bithumb_rate_limited" : "bithumb_unavailable");
        if (response.status === 429) { error.retryMs = noticeRetryDelay(response); throw error; }
        throw error;
      }
      const payload = await this.readJson(response);
      if (source === "open_api") return { rows: normalizeBithumbNotices(payload, this.now()), source };
      if (payload?.status !== 200 || !Array.isArray(payload.data)) throw new Error("bithumb_unavailable");
      return { rows: normalizeBithumbNotices(payload.data.map(item => ({ pc_url: item.pcUrl, title: item.title,
        published_at: item.publicationDateTime, modified_at: item.modifyDateTime, categories: [item.categoryName1 || ""] })), this.now()), source };
    } catch (error) {
      if (signal.aborted || error.retryMs) throw error;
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
        socket.send(JSON.stringify([{ ticket: crypto.randomUUID() }, { type: "announcement", categories: ["trade", "wallet"], include_body: true }, { format: "DEFAULT" }]));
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
      if (value?.type !== "announcement" || !['trade', 'wallet'].includes(value.category)) return;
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
          if (row) {
            const result = await this.deliver("upbit", [row], this.now());
            if (result?.pending) throw new Error('notice_delivery_pending');
          }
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
