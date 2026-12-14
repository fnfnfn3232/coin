import { publicChainMonitor } from "./chain-monitor.js";

const ALERT_CONFIG = "chain-alert-config-v1";
const ALERT_CURSOR = "chain-alert-cursor-v1";
const BLOCK_ALERTS = new Set(["halt_suspected", "rpc_delayed", "node_delayed"]);
const LABELS = { halt_suspected: "블록 진행 중단 의심", rpc_delayed: "직접 조회 블록 지연", node_delayed: "거래소 노드 블록 갱신 지연", normal: "블록 진행 복구" };
const tokenValid = token => typeof token === "string" && /^\d{5,20}:[A-Za-z0-9_-]{20,120}$/.test(token);
const nonce = () => [...crypto.getRandomValues(new Uint8Array(16))].map(value => value.toString(16).padStart(2, "0")).join("");

async function tokenKey(env) {
  if (!env.SESSION_SECRET) throw new Error("alert_secret_unavailable");
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`chain-alert-token-v1:${env.SESSION_SECRET}`));
  return crypto.subtle.importKey("raw", bytes, "AES-GCM", false, ["encrypt", "decrypt"]);
}

async function sealToken(token, env, id) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const data = await crypto.subtle.encrypt({ name: "AES-GCM", iv, additionalData: new TextEncoder().encode(id) }, await tokenKey(env), new TextEncoder().encode(token));
  return { iv: [...iv], data: [...new Uint8Array(data)] };
}

async function openToken(config, env) {
  try {
    const bytes = await crypto.subtle.decrypt({ name: "AES-GCM", iv: new Uint8Array(config.secret.iv), additionalData: new TextEncoder().encode(config.id) },
      await tokenKey(env), new Uint8Array(config.secret.data));
    const token = new TextDecoder().decode(bytes);
    if (!tokenValid(token)) throw new Error("invalid_token");
    return token;
  } catch { throw new Error("alert_secret_unavailable"); }
}

function failure(code, retryAfter = 60) {
  const error = new Error(code); error.retryAfter = retryAfter; return error;
}

async function telegram(token, method, body = {}, fetcher = fetch) {
  if (!tokenValid(token) || !["getMe", "getWebhookInfo", "getUpdates", "sendMessage"].includes(method)) throw failure("telegram_invalid_request");
  let response, payload;
  try {
    response = await fetcher(`https://api.telegram.org/bot${token}/${method}`, { method: "POST", redirect: "manual", signal: AbortSignal.timeout(8000),
      headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    const reader = response.body.getReader(), chunks = []; let size = 0;
    try {
      for (;;) {
        const part = await reader.read(); if (part.done) break;
        size += part.value.byteLength; if (size > 256000) throw new Error("limit"); chunks.push(part.value);
      }
    } finally { await reader.cancel().catch(() => {}); }
    const bytes = new Uint8Array(size); let offset = 0;
    for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.length; }
    payload = JSON.parse(new TextDecoder().decode(bytes));
  } catch { throw failure("telegram_unavailable"); }
  if (!response.ok || payload?.ok !== true) {
    const status = Number(payload?.error_code || response.status);
    throw failure(status === 429 ? "telegram_rate_limited" : status === 401 ? "telegram_invalid_token" : status === 403 ? "telegram_forbidden"
      : status === 409 ? "telegram_bot_in_use" : "telegram_unavailable", Math.max(60, Math.min(3600, Number(payload?.parameters?.retry_after) || 60)));
  }
  if (method === "sendMessage" && (!Number.isSafeInteger(payload.result?.message_id) || payload.result.message_id <= 0
    || String(payload.result.chat?.id) !== String(body.chat_id))) throw failure("telegram_unavailable");
  return payload.result;
}

function alertTable(storage) {
  storage.sql.exec("CREATE TABLE IF NOT EXISTS chain_alert_outbox_v1 (id TEXT PRIMARY KEY, config_id TEXT NOT NULL, text TEXT NOT NULL, at INTEGER NOT NULL, next_at INTEGER NOT NULL, attempts INTEGER NOT NULL DEFAULT 0, sent_at INTEGER NOT NULL DEFAULT 0)");
  storage.sql.exec("CREATE INDEX IF NOT EXISTS chain_alert_outbox_due_v1 ON chain_alert_outbox_v1(config_id, sent_at, next_at, at)");
}

export async function chainAlertStatus(storage, now = Date.now()) {
  const config = await storage.get(ALERT_CONFIG);
  alertTable(storage);
  const pending = config ? storage.sql.exec("SELECT COUNT(*) AS count FROM chain_alert_outbox_v1 WHERE config_id = ? AND sent_at = 0", config.id).toArray()[0]?.count || 0 : 0;
  return { configured: Boolean(config), enabled: config?.enabled === true, connected: Boolean(config?.chatId), botUsername: config?.username || "",
    pairUrl: config && !config.chatId && config.pairUntil > now ? `https://t.me/${config.username}?start=chain_${config.pairNonce}` : "",
    pairUntil: config?.pairUntil || 0, pending, lastSentAt: config?.lastSentAt || 0, lastError: config?.lastError || "" };
}

export async function manageChainAlerts(storage, env, action, body = {}, fetcher = fetch, now = Date.now()) {
  if (action === "status") return chainAlertStatus(storage, now);
  if (action === "setup") {
    const token = String(body.botToken || "").trim();
    if (!tokenValid(token)) throw failure("telegram_invalid_token");
    const me = await telegram(token, "getMe", {}, fetcher);
    if (me?.is_bot !== true || !/^[A-Za-z0-9_]{5,32}$/.test(me.username || "")) throw failure("telegram_invalid_token");
    const webhook = await telegram(token, "getWebhookInfo", {}, fetcher);
    if (typeof webhook?.url !== "string" || webhook.url) throw failure("telegram_bot_in_use");
    const id = nonce();
    const config = { id, secret: await sealToken(token, env, id), username: me.username, enabled: false, chatId: "", pairNonce: nonce(),
      pairAt: now, pairUntil: now + 10 * 60000, seed: true, since: now, lastSentAt: 0, lastError: "" };
    await storage.transaction(async tx => { await tx.put(ALERT_CONFIG, config); await tx.delete(ALERT_CURSOR); });
    alertTable(storage); storage.sql.exec("DELETE FROM chain_alert_outbox_v1 WHERE config_id <> ?", id);
    return chainAlertStatus(storage, now);
  }
  const config = await storage.get(ALERT_CONFIG);
  if (!config) throw failure("telegram_not_configured");
  if (action === "clear") {
    await storage.transaction(async tx => { await tx.delete(ALERT_CONFIG); await tx.delete(ALERT_CURSOR); });
    alertTable(storage); storage.sql.exec("DELETE FROM chain_alert_outbox_v1 WHERE config_id = ?", config.id);
    return chainAlertStatus(storage, now);
  }
  if (action === "connect") {
    if (!config.pairNonce || config.pairUntil < now) throw failure("telegram_pair_expired");
    const token = await openToken(config, env);
    const updates = await telegram(token, "getUpdates", { timeout: 0, limit: 100, allowed_updates: ["message"] }, fetcher);
    const message = (Array.isArray(updates) ? updates : []).map(update => update.message).find(message => message?.chat?.type === "private"
      && Number.isSafeInteger(message.chat.id) && message.chat.id > 0 && message.from?.id === message.chat.id
      && message.date * 1000 >= config.pairAt - 1000 && message.date * 1000 <= now + 10000
      && message.text === `/start chain_${config.pairNonce}`);
    if (!message) throw failure("telegram_start_required");
    await telegram(token, "sendMessage", { chat_id: message.chat.id, text: "블록 감시 알림 연결이 확인되었습니다. 새 블록 중단·지연과 복구만 전송합니다.", link_preview_options: { is_disabled: true } }, fetcher);
    await storage.transaction(async tx => {
      const current = await tx.get(ALERT_CONFIG);
      if (current?.id !== config.id) throw failure("telegram_settings_changed");
      await tx.put(ALERT_CONFIG, { ...current, chatId: String(message.chat.id), enabled: true, pairNonce: "", pairUntil: 0, since: now, seed: true, lastError: "", lastSentAt: now });
    });
    return chainAlertStatus(storage, now);
  }
  if (action === "test") {
    if (!config.chatId) throw failure("telegram_start_required");
    await telegram(await openToken(config, env), "sendMessage", { chat_id: config.chatId, text: "블록 감시 테스트 알림입니다.", link_preview_options: { is_disabled: true } }, fetcher);
  } else if (action !== "enabled") throw failure("telegram_invalid_request");
  if (action === "enabled" && (typeof body.enabled !== "boolean" || body.enabled && !config.chatId)) throw failure("telegram_start_required");
  await storage.transaction(async tx => {
    const current = await tx.get(ALERT_CONFIG);
    if (current?.id !== config.id) throw failure("telegram_settings_changed");
    await tx.put(ALERT_CONFIG, { ...current, ...(action === "test" ? { lastSentAt: now, lastError: "" }
      : { enabled: body.enabled, ...(body.enabled && !current.enabled ? { seed: true, since: now, lastError: "" } : {}) }) });
  });
  return chainAlertStatus(storage, now);
}

function alertText(event) {
  const byExchange = new Map();
  for (const target of event.targets || []) {
    if (!["upbit", "bithumb"].includes(target.exchange) || !/^[A-Z0-9]{1,40}$/.test(target.symbol || "")) continue;
    if (!byExchange.has(target.exchange)) byExchange.set(target.exchange, new Set());
    byExchange.get(target.exchange).add(target.symbol);
  }
  const targets = [...byExchange].map(([exchange, symbols]) => `${exchange === "upbit" ? "업비트 원화" : "빗썸 원화"}: ${[...symbols].slice(0, 30).join(", ")}${symbols.size > 30 ? ` 외 ${symbols.size - 30}개` : ""}`).join("\n");
  const time = new Date(event.at).toLocaleString("ko-KR", { timeZone: "Asia/Seoul", hour12: false });
  return [`[블록 감시] ${LABELS[event.state]}`, String(event.network || "").slice(0, 100), `감지: ${time} (한국시간)`, targets,
    event.state === "halt_suspected" ? "복수 조회처에서 정체를 확인한 중단 의심입니다. 거래소 입출금 중단 확정은 아닙니다."
      : event.state === "rpc_delayed" ? "직접 조회처의 지연입니다. 체인 전체 중단 확정은 아닙니다."
        : event.state === "node_delayed" ? "거래소 보조 노드의 갱신 지연입니다. 체인 전체 중단 확정은 아닙니다." : "블록 진행의 정상 복구를 확인했습니다.",
    "https://fnfnfn3232.github.io/coin/"].filter(Boolean).join("\n").slice(0, 3500);
}

export async function deliverChainAlerts(storage, env, value, fetcher = fetch, now = Date.now()) {
  const config = await storage.get(ALERT_CONFIG);
  if (!config?.enabled || !config.chatId) return;
  alertTable(storage);
  const snapshot = publicChainMonitor(value, now);
  const rows = snapshot.rows.filter(row => row.scope === "supported");
  const targets = new Map();
  for (const row of rows) {
    if (!targets.has(row.chain)) targets.set(row.chain, []);
    targets.get(row.chain).push({ exchange: row.exchange, symbol: row.symbol });
  }
  const events = (snapshot.stale ? [] : value.events || []).filter(event => event.kind === "block" && (BLOCK_ALERTS.has(event.state) || event.recovered && event.state === "normal") && event.at >= config.since && event.at <= now + 10000)
    .map(event => ({ ...event, chain: event.id.split(":block:")[1] })).filter(event => targets.has(event.chain));
  if (config.seed && !snapshot.stale) for (const [chain, list] of targets) {
    const state = value.chains?.[chain];
    if (BLOCK_ALERTS.has(state?.state) && !events.some(event => event.chain === chain && event.state === state.state))
      events.push({ id: `seed:${chain}:${state.state}:${state.since || config.since}`, chain, at: Math.max(config.since, state.since || config.since),
        state: state.state, network: rows.find(row => row.chain === chain).network, targets: list });
  }
  events.sort((a, b) => a.at - b.at || a.id.localeCompare(b.id));
  await storage.transaction(async tx => {
    const current = await tx.get(ALERT_CONFIG);
    if (current?.id !== config.id || !current.enabled) return;
    const cursor = await tx.get(ALERT_CURSOR) || {};
    const count = Number(storage.sql.exec("SELECT COUNT(*) AS count FROM chain_alert_outbox_v1 WHERE config_id = ? AND sent_at = 0", config.id).toArray()[0]?.count || 0);
    let queued = count, overflow = false;
    for (const event of events) {
      const old = cursor[event.chain];
      if (old && (event.at < old.at || event.at === old.at && event.id <= old.id)) continue;
      if (event.recovered && !old?.incident) { cursor[event.chain] = { at: event.at, id: event.id, incident: false }; continue; }
      if (queued >= 4096) { overflow = true; break; }
      storage.sql.exec("INSERT OR IGNORE INTO chain_alert_outbox_v1(id, config_id, text, at, next_at) VALUES (?, ?, ?, ?, ?)", `${config.id}:${event.id}`, config.id,
        alertText({ ...event, targets: targets.get(event.chain) }), event.at, now);
      cursor[event.chain] = { at: event.at, id: event.id, incident: BLOCK_ALERTS.has(event.state) };
      queued++;
    }
    await tx.put(ALERT_CURSOR, cursor);
    if (overflow || current.seed && !snapshot.stale) await tx.put(ALERT_CONFIG, { ...current, seed: overflow, ...(overflow ? { lastError: "telegram_queue_full" } : {}) });
  });
  let token;
  try { token = await openToken(config, env); }
  catch {
    await storage.transaction(async tx => { const current = await tx.get(ALERT_CONFIG); if (current?.id === config.id)
      await tx.put(ALERT_CONFIG, { ...current, enabled: false, lastError: "alert_secret_unavailable" }); });
    return;
  }
  for (let index = 0; index < 4; index++) {
    const current = await storage.get(ALERT_CONFIG);
    if (current?.id !== config.id || !current.enabled) break;
    const item = await storage.transaction(async tx => {
      const row = storage.sql.exec("SELECT id, text, attempts FROM chain_alert_outbox_v1 WHERE config_id = ? AND sent_at = 0 AND next_at <= ? ORDER BY at, id LIMIT 1", config.id, now).toArray()[0];
      if (!row) return null;
      storage.sql.exec("UPDATE chain_alert_outbox_v1 SET next_at = ?, attempts = attempts + 1 WHERE id = ?", now + 60000, row.id);
      return row;
    });
    if (!item) break;
    try {
      await telegram(token, "sendMessage", { chat_id: config.chatId, text: item.text, link_preview_options: { is_disabled: true } }, fetcher);
      storage.sql.exec("UPDATE chain_alert_outbox_v1 SET sent_at = ? WHERE id = ?", now, item.id);
      await storage.transaction(async tx => { const latest = await tx.get(ALERT_CONFIG); if (latest?.id === config.id) await tx.put(ALERT_CONFIG, { ...latest, lastSentAt: now, lastError: "" }); });
    } catch (error) {
      const delay = Math.max(error.retryAfter || 60, Math.min(1800, 60 * 2 ** Math.min(5, item.attempts)));
      storage.sql.exec("UPDATE chain_alert_outbox_v1 SET next_at = ? WHERE id = ?", now + delay * 1000, item.id);
      await storage.transaction(async tx => { const latest = await tx.get(ALERT_CONFIG); if (latest?.id === config.id) await tx.put(ALERT_CONFIG, { ...latest,
        lastError: error.message, ...(["telegram_forbidden", "telegram_invalid_token"].includes(error.message) ? { enabled: false } : {}) }); });
      break;
    }
  }
  storage.sql.exec("DELETE FROM chain_alert_outbox_v1 WHERE sent_at > 0 AND sent_at < ?", now - 30 * 86400000);
}
