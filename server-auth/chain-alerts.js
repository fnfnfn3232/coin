import { publicChainMonitor, monitorChainRegistry } from "./chain-monitor.js";
import { captureNativeAlert, cancelNativeGroup, pendingNativeChains } from "./native-alerts.js";

const ALERT_CONFIG = "chain-alert-config-v1";
const ALERT_CURSOR = "chain-alert-cursor-v1";
const ALERT_HALT_STATE = "chain-alert-halt-state-v1";
const ALERT_EXCHANGE_STATE = "chain-alert-exchange-state-v1";
const ALERT_EXCHANGE_QUEUE = "exchange-notices";

async function readExchangeState(storage, atomic = false) {
  if (!atomic && storage.transaction) return storage.transaction(tx => readExchangeState(tx, true));
  const value = await storage.get(ALERT_EXCHANGE_STATE);
  if (!value?.parts) return value;
  if (!Number.isInteger(value.parts) || value.parts < 1 || value.parts > 128) throw new Error("notice_state_invalid");
  let raw = "";
  for (let index = 0; index < value.parts; index++) {
    const part = await storage.get(ALERT_EXCHANGE_STATE + ":part:" + index);
    if (typeof part !== "string") throw new Error("notice_state_invalid");
    raw += part;
  }
  return JSON.parse(raw);
}

async function writeExchangeState(tx, value) {
  const previous = await tx.get(ALERT_EXCHANGE_STATE), raw = JSON.stringify(value);
  const parts = new TextEncoder().encode(raw).byteLength > 100000 ? Math.ceil(raw.length / 16000) : 0;
  if (parts > 128) throw new Error("notice_state_limit");
  // The caller's transaction publishes all chunks and the manifest together.
  for (let index = 0; index < parts; index++) await tx.put(ALERT_EXCHANGE_STATE + ":part:" + index, raw.slice(index * 16000, (index + 1) * 16000));
  for (let index = parts; index < (previous?.parts || 0); index++) await tx.delete(ALERT_EXCHANGE_STATE + ":part:" + index);
  await tx.put(ALERT_EXCHANGE_STATE, parts ? { parts, configId: value.configId, since: value.since, checkedAt: value.checkedAt } : value);
}

async function clearExchangeState(tx) {
  const value = await tx.get(ALERT_EXCHANGE_STATE);
  for (let index = 0; index < Math.min(value?.parts || 0, 128); index++) await tx.delete(ALERT_EXCHANGE_STATE + ":part:" + index);
  await tx.delete(ALERT_EXCHANGE_STATE);
}
const ALERT_FORMAT_VERSION = 8;
const UPBIT_NOTICE_GLOB = "*:exchange:upbit:*";
const ALERT_VALUE_LIMIT_KRW = { upbit: 2200000000, bithumb: 1500000000 };
const HALT_MINUTES = new Map(monitorChainRegistry().map(chain => [chain.id, chain.haltAlertMinutes]));
const BLOCK_ALERTS = new Set(["halt_suspected"]);
const LABELS = { halt_suspected: "장기 블록 진행 중단 의심" };
const tokenValid = token => typeof token === "string" && /^\d{5,20}:[A-Za-z0-9_-]{20,120}$/.test(token);
const nonce = () => [...crypto.getRandomValues(new Uint8Array(16))].map(value => value.toString(16).padStart(2, "0")).join("");
const alertSourceEnabled = config => Boolean(config?.nativeEnabled || config?.enabled && config?.chatId);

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
  if (!storage.sql.exec("PRAGMA table_info(chain_alert_outbox_v1)").toArray().some(column => column.name === "priority"))
    storage.sql.exec("ALTER TABLE chain_alert_outbox_v1 ADD COLUMN priority INTEGER NOT NULL DEFAULT 0");
  if (!storage.sql.exec("PRAGMA table_info(chain_alert_outbox_v1)").toArray().some(column => column.name === "chain_id"))
    storage.sql.exec("ALTER TABLE chain_alert_outbox_v1 ADD COLUMN chain_id TEXT NOT NULL DEFAULT ''");
  storage.sql.exec("CREATE INDEX IF NOT EXISTS chain_alert_outbox_due_v1 ON chain_alert_outbox_v1(config_id, sent_at, next_at, at)");
}

export async function chainAlertStatus(storage, now = Date.now()) {
  const config = await storage.get(ALERT_CONFIG);
  const exchanges = await readExchangeState(storage);
  const fast = await storage.get("chain-alert-fast-status-v1");
  alertTable(storage);
  const pending = config ? storage.sql.exec("SELECT COUNT(*) AS count FROM chain_alert_outbox_v1 WHERE config_id = ? AND sent_at = 0", config.id).toArray()[0]?.count || 0 : 0;
  return { configured: Boolean(config?.secret && config?.username), enabled: config?.enabled === true, connected: Boolean(config?.chatId), botUsername: config?.username || "",
    alertFormatVersion: ALERT_FORMAT_VERSION, blockAlertExchanges: Object.keys(ALERT_VALUE_LIMIT_KRW), blockAlertValueLimitsKrw: { ...ALERT_VALUE_LIMIT_KRW },
    minimumHaltMinutes: Math.min(...HALT_MINUTES.values()), confirmations: 2, recoveryNotifications: false,
    upbitKeyConfigured: Boolean(await storage.get("chain-alert-upbit-key-v1")), fastNotices: fast || null,
    exchangeNoticeVersion: 6, exchangeSources: config && exchanges?.configId === config.id ? Object.fromEntries(Object.entries(exchanges.sources || {})
      .filter(([source]) => source === "upbit")
      .map(([source, value]) => {
        const poll = fast?.upbitPoll;
        return [source, poll?.state === "polling" && now - poll.checkedAt < 90000 && poll.checkedAt >= (value.checkedAt || 0)
          ? { checkedAt: poll.checkedAt, error: "", transport: "fast_poll" }
          : { checkedAt: value.checkedAt || 0, error: value.error || "", transport: value.transport || "direct" }];
      })) : {},
    pairUrl: config && !config.chatId && config.pairUntil > now ? `https://t.me/${config.username}?start=chain_${config.pairNonce}` : "",
    pairUntil: config?.pairUntil || 0, pending, lastSentAt: config?.lastSentAt || 0, lastError: config?.lastError || "" };
}

export async function manageChainAlerts(storage, env, action, body = {}, fetcher = fetch, now = Date.now(), { diagnosticText = "" } = {}) {
  if (diagnosticText && (typeof diagnosticText !== "string" || !diagnosticText.startsWith("[테스트 · 실제 상장 공지 아님]\n") || diagnosticText.length > 3500)) throw failure("telegram_invalid_request");
  if (action === "status") return chainAlertStatus(storage, now);
  if (action === "setup") {
    const token = String(body.botToken || "").trim();
    if (!tokenValid(token)) throw failure("telegram_invalid_token");
    const me = await telegram(token, "getMe", {}, fetcher);
    if (me?.is_bot !== true || !/^[A-Za-z0-9_]{5,32}$/.test(me.username || "")) throw failure("telegram_invalid_token");
    const webhook = await telegram(token, "getWebhookInfo", {}, fetcher);
    if (typeof webhook?.url !== "string" || webhook.url) throw failure("telegram_bot_in_use");
    const config = await storage.transaction(async tx => {
      const old = await tx.get(ALERT_CONFIG), nativeEnabled = old?.nativeEnabled === true, id = nativeEnabled ? old.id : nonce();
      const next = { id, secret: await sealToken(token, env, id), username: me.username, enabled: false, chatId: '', pairNonce: nonce(),
        pairAt: now, pairUntil: now + 10 * 60000, seed: nativeEnabled ? old.seed : true, since: nativeEnabled ? old.since : now, lastSentAt: 0, lastError: '', alertFormatVersion: nativeEnabled ? old.alertFormatVersion || ALERT_FORMAT_VERSION : ALERT_FORMAT_VERSION,
        ...(nativeEnabled ? { nativeEnabled: true, exposureRevision: old.exposureRevision || '', appliedExposureRevision: old.appliedExposureRevision || '' } : {}) };
      await tx.put(ALERT_CONFIG, next);
      if (!nativeEnabled) { await tx.delete(ALERT_CURSOR); await tx.delete(ALERT_HALT_STATE); await clearExchangeState(tx); }
      return next;
    });
    alertTable(storage); storage.sql.exec("DELETE FROM chain_alert_outbox_v1 WHERE config_id <> ?", config.id);
    if (config.nativeEnabled) storage.sql.exec('DELETE FROM chain_alert_outbox_v1 WHERE config_id = ? AND sent_at = 0', config.id);
    return chainAlertStatus(storage, now);
  }
  const config = await storage.get(ALERT_CONFIG);
  if (!config) throw failure("telegram_not_configured");
  if (action === "health" || action === "diagnostic-test") {
    const me = await telegram(await openToken(config, env), "getMe", {}, fetcher);
    if (me?.is_bot !== true || me.username !== config.username) throw failure("telegram_invalid_token");
    let sent = false;
    if (action === "diagnostic-test") {
      if (!config.enabled || !config.chatId) throw failure("telegram_start_required");
      const reserved = await storage.transaction(async tx => {
        const old = await tx.get("chain-alert-diagnostic-test-v1");
        if (old?.configId === config.id && now - old.at < 15 * 60000) return false;
        await tx.put("chain-alert-diagnostic-test-v1", { configId: config.id, at: now });
        return true;
      });
      if (reserved) { await manageChainAlerts(storage, env, "test", {}, fetcher, now, { diagnosticText }); sent = true; }
    }
    return { ok: true, configured: true, connected: Boolean(config.chatId), enabled: config.enabled === true, testSent: sent,
      pending: (await chainAlertStatus(storage, now)).pending, checkedAt: now };
  }
  if (action === "clear") {
    await storage.transaction(async tx => {
      const current = await tx.get(ALERT_CONFIG);
      if (current?.nativeEnabled) await tx.put(ALERT_CONFIG, { id: current.id, nativeEnabled: true, enabled: false, chatId: '', since: current.since, seed: current.seed,
        alertFormatVersion: current.alertFormatVersion || ALERT_FORMAT_VERSION, exposureRevision: current.exposureRevision || '', appliedExposureRevision: current.appliedExposureRevision || '' });
      else { await tx.delete(ALERT_CONFIG); await tx.delete(ALERT_CURSOR); await tx.delete(ALERT_HALT_STATE); await clearExchangeState(tx); }
    });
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
    await telegram(token, "sendMessage", { chat_id: message.chat.id, text: `업비트 원화 신규 상장 공지와 업비트·빗썸 블록 감시 알림이 연결되었습니다. 블록 감시는 최소 ${Math.min(...HALT_MINUTES.values())}분 이상 정체와 복수 조회처의 연속 확인이 필요합니다. 조기 경보·단일 조회처 지연·복구 알림은 보내지 않습니다.`, link_preview_options: { is_disabled: true } }, fetcher);
    await storage.transaction(async tx => {
      const current = await tx.get(ALERT_CONFIG);
      if (current?.id !== config.id) throw failure("telegram_settings_changed");
      await tx.put(ALERT_CONFIG, { ...current, chatId: String(message.chat.id), enabled: true, pairNonce: "", pairUntil: 0, ...(current.nativeEnabled ? {} : { since: now, seed: true }), lastError: "", lastSentAt: now });
    });
    return chainAlertStatus(storage, now);
  }
  if (action === "test") {
    if (!config.chatId) throw failure("telegram_start_required");
    await telegram(await openToken(config, env), "sendMessage", { chat_id: config.chatId, text: diagnosticText || "블록 감시·거래소 공지 테스트 알림입니다.", link_preview_options: { is_disabled: true } }, fetcher);
  } else if (action !== "enabled") throw failure("telegram_invalid_request");
  if (action === "enabled" && (typeof body.enabled !== "boolean" || body.enabled && !config.chatId)) throw failure("telegram_start_required");
  await storage.transaction(async tx => {
    const current = await tx.get(ALERT_CONFIG);
    if (current?.id !== config.id) throw failure("telegram_settings_changed");
    await tx.put(ALERT_CONFIG, { ...current, ...(action === "test" ? { lastSentAt: now, lastError: "" }
      : { enabled: body.enabled, ...(body.enabled && !current.enabled && !current.nativeEnabled ? { seed: true, since: now, lastError: "" } : {}) }) });
  });
  return chainAlertStatus(storage, now);
}

const validTarget = target => Object.hasOwn(ALERT_VALUE_LIMIT_KRW, target?.exchange) && /^[A-Z0-9]{1,40}$/.test(target.symbol || "");
const positive = value => ["number", "string"].includes(typeof value) && value !== "" && Number.isFinite(Number(value)) && Number(value) > 0 ? Number(value) : null;
const validClock = (at, now) => Number.isFinite(at) && at > 0 && at <= now + 60000;
const alertTime = at => at ? new Date(at).toLocaleString("ko-KR", { timeZone: "Asia/Seoul", hour12: false }) : "미확인";
function alertQuantity(value) {
  const raw = String(value ?? "").trim();
  if (!/^(?:\d{1,40}|\d{1,3}(?:,\d{3}){1,13})(?:\.\d{1,18})?$/.test(raw)) return null;
  return raw.replaceAll(",", "");
}

export function buildChainAlertExposure(market, quotes, targets, now = Date.now(), liveAssets = {}, corrections = {}) {
  const reports = [...(Array.isArray(market?.upbitAuditReports) ? market.upbitAuditReports : []), market?.upbitAudit]
    .filter(report => Array.isArray(report?.rows) && report.rows.length > 0 && validClock(Date.parse(report.referenceAt), now))
    .sort((a, b) => Date.parse(b.referenceAt) - Date.parse(a.referenceAt));
  const report = reports[0], reportRows = new Map();
  for (const row of report?.rows || []) if (Array.isArray(row) && typeof row[1] === "string")
    reportRows.set(row[1], reportRows.has(row[1]) ? null : row);
  const boards = Object.fromEntries(["upbit", "bithumb"].map(exchange => [exchange,
    new Map((market?.boards?.[exchange] || []).filter(row => row.pair === `${row.symbol}/KRW`).map(row => [row.symbol, row]))]));
  const result = {};
  for (const target of targets.filter(validTarget)) {
    const { exchange, symbol } = target, row = boards[exchange].get(symbol);
    let quantity = null, quantityAt = 0, quantityStale = false, quantityModified = false, reportBased = exchange === "upbit";
    if (reportBased) {
      quantity = alertQuantity(reportRows.get(symbol)?.[3]); quantityAt = Date.parse(report?.referenceAt) || 0;
      const adjustment = corrections.reportId === report?.reportId && reportRows.get(symbol) ? corrections.assets?.[symbol] : null;
      if (adjustment?.blockchainQuantity !== null && adjustment?.blockchainQuantity !== undefined) {
        quantityModified = true; quantityAt = Number(adjustment.updatedAt);
        quantity = validClock(quantityAt, now) && typeof adjustment.blockchainQuantity === "string" ? alertQuantity(adjustment.blockchainQuantity) : null;
      }
    } else if (row?.coinType && row.englishName) {
      const seed = market?.bithumbAudit?.source === "bithumb_internal_supply" && market.bithumbAudit.assets?.[symbol];
      const info = [seed, liveAssets[symbol]].filter(item => item?.coinType === row.coinType && item.englishName === row.englishName
        && validClock(Number(item.sourceAt) * 1000, now) && alertQuantity(item.quantity) !== null)
        .sort((a, b) => b.sourceAt - a.sourceAt)[0];
      if (info) { quantity = alertQuantity(info.quantity); quantityAt = Number(info.sourceAt) * 1000; quantityStale = Boolean(info.quantityError) || now - quantityAt > 1800000; }
    }
    const live = quotes?.[exchange], liveAt = Number(live?.observedAt);
    const freshPrice = validClock(liveAt, now) && now - liveAt <= 120000 ? positive(live.prices?.[symbol]) : null;
    const snapshotAt = Number(market?.generatedAt) * 1000;
    const snapshotPrice = validClock(snapshotAt, now) ? positive(row?.priceKrw) : null;
    const priceKrw = freshPrice ?? snapshotPrice, priceAt = freshPrice !== null ? liveAt : snapshotPrice !== null ? snapshotAt : 0;
    const valueKrw = quantity !== null && priceKrw !== null ? Number(quantity) * priceKrw : null;
    result[`${exchange}:${symbol}`] = { name: String(row?.name || row?.koreanName || target.name || symbol).slice(0, 100), quantity,
      quantityAt, quantityStale, quantityModified, reportBased, priceKrw, priceAt, priceStale: priceAt > 0 && (now - priceAt > 600000 || freshPrice === null && row?.priceStale === true),
      valueKrw: Number.isFinite(valueKrw) ? valueKrw : null };
  }
  return result;
}

export function formatChainAlertKrw(value) {
  if (!Number.isFinite(value) || value < 0) return "미확인";
  const [unit, label] = value >= 100000000 ? [100000000, "억원"] : value >= 10000 ? [10000, "만원"] : [1, "원"];
  const amount = Math.floor(value / unit * (unit === 1 ? 1 : 10)) / (unit === 1 ? 1 : 10);
  return `${amount.toLocaleString("ko-KR", { maximumFractionDigits: 1 })}${label}`;
}

function exposureText(target, info = {}) {
  const { exchange, symbol } = target;
  const quantity = alertQuantity(info.quantity), [whole, fraction] = (quantity || "").split(".");
  const amount = quantity !== null ? `${BigInt(whole).toLocaleString("ko-KR")}${fraction ? `.${fraction}` : ""}개` : "미확인";
  const report = exchange === "upbit";
  const value = Number.isFinite(info.valueKrw) && info.valueKrw !== null
    ? `약 ${formatChainAlertKrw(info.valueKrw)}` : "미확인";
  const source = info.quantityModified ? `수정됨 · 수량 수동 수정: ${alertTime(info.quantityAt)} · 실시간 수량 아님`
    : report ? `실사보고서 ${alertTime(info.quantityAt)} · 수량 반올림, 실시간 아님`
    : `수량 기준 ${alertTime(info.quantityAt)}${info.quantityStale ? " · 이전 자료" : ""}`;
  return [`${exchange === "upbit" ? "업비트" : "빗썸"} · ${String(info.name || target.name || symbol).replace(/[\r\n]+/g, " ").slice(0, 100)} (${symbol})`,
    `보유수량${info.quantityModified ? "(수정됨)" : report ? "(실사)" : "(내부 유통량)"}: ${amount}`, `내부시총(보유평가액): ${value}`, source,
    `가격: ${positive(info.priceKrw) !== null ? `${Number(info.priceKrw).toLocaleString("ko-KR", { maximumFractionDigits: 8 })}원` : "미확인"} · ${alertTime(info.priceAt)}${info.priceStale ? " · 이전 가격" : ""}`].join("\n");
}

function alertText(event, exposure = {}) {
  const eligible = (event.targets || []).filter(target => validTarget(target)
    && Number.isFinite(exposure[`${target.exchange}:${target.symbol}`]?.valueKrw)
    && exposure[`${target.exchange}:${target.symbol}`].valueKrw >= 0
    && exposure[`${target.exchange}:${target.symbol}`].valueKrw < ALERT_VALUE_LIMIT_KRW[target.exchange]);
  if (!eligible.length) return [];
  const byExchange = new Map();
  for (const target of eligible) {
    if (!byExchange.has(target.exchange)) byExchange.set(target.exchange, new Set());
    byExchange.get(target.exchange).add(target.symbol);
  }
  const targets = [...byExchange].map(([exchange, symbols]) => `${exchange === "upbit" ? "업비트 원화" : "빗썸 원화"}: ${[...symbols].slice(0, 30).join(", ")}${symbols.size > 30 ? ` 외 ${symbols.size - 30}개` : ""}`).join("\n");
  const caution = `블록 높이가 최소 ${Math.floor(event.stalledForMs / 60000)}분간 정체되어 복수 조회처에서 2회 연속 확인했습니다. 체인 전체 중단이나 거래소 입출금 중단 확정은 아닙니다.`;
  const header = [`[블록 감시] ${LABELS[event.state]}`, String(event.network || "").slice(0, 100), `감지: ${alertTime(event.at)} (한국시간)`, targets,
    event.blockAt ? `마지막 블록: ${alertTime(event.blockAt)}${event.height ? ` · #${event.height}` : ""}`
      : event.progressAt ? `마지막 진행 관측: ${alertTime(event.progressAt)}${event.height ? ` · #${event.height}` : ""}` : "", caution].filter(Boolean).join("\n");
  const footer = "보유수량은 코인 전체 기준이며 체인별 수량이 아닙니다. 내부시총은 보유수량×표시가격인 평가액입니다.\nhttps://fnfnfn3232.github.io/coin/";
  const details = [...new Map(eligible.map(target => [`${target.exchange}:${target.symbol}`, target])).values()]
    .map(target => exposureText(target, exposure[`${target.exchange}:${target.symbol}`]));
  const parts = []; let page = header;
  for (const detail of details) {
    if (page.length + detail.length + footer.length + 40 > 3500) { parts.push(page); page = `[블록 감시 보유정보] ${String(event.network || "").slice(0, 100)}\n감지: ${alertTime(event.at)}`; }
    page += `\n\n${detail}`;
  }
  parts.push(page);
  return parts.map((part, index) => `${part}\n\n${footer}${parts.length > 1 ? `\n${index + 1}/${parts.length}` : ""}`);
}

async function confirmedHaltEvents(storage, config, value, snapshot, targets, now) {
  return storage.transaction(async tx => {
    const current = await tx.get(ALERT_CONFIG);
    if (current?.id !== config.id || !alertSourceEnabled(current)) return [];
    const saved = await tx.get(ALERT_HALT_STATE), before = saved?.configId === config.id ? saved.chains || {} : {};
    const cursor = await tx.get(ALERT_CURSOR) || {};
    const next = {}, events = [];
    if (!snapshot.stale) for (const [chain, list] of targets) {
      const minutes = HALT_MINUTES.get(chain), probe = value.probes?.[chain], state = value.chains?.[chain];
      if (!minutes || state?.state !== "halt_suspected" || state.source !== "rpc" || probe?.proposed !== "halt_suspected"
        || probe.checkedAt !== value.checkedAt || probe.checkedAt > now + 10000) continue;
      const good = (probe.providers || []).filter(row => row.status !== "error");
      const providers = [...new Map(good.map(row => [row.url, row])).values()];
      if (providers.length < 2 || providers.some(row => row.status !== "stale" || !Number.isSafeInteger(row.height) || row.height <= 0
        || row.checkedAt !== probe.checkedAt || !(row.progressAt || row.observedSince)
        || probe.checkedAt - (row.progressAt || row.observedSince) < minutes * 60000)) continue;
      const signature = providers.map(row => `${row.url}:${row.height}`).sort().join("|");
      const old = before[chain], same = old?.signature === signature && probe.checkedAt >= old.lastAt && probe.checkedAt - old.lastAt <= 180000;
      const count = same ? Math.min(2, old.count + (probe.checkedAt > old.lastAt ? 1 : 0)) : 1;
      const previousReady = cursor[chain]?.signature === signature ? cursor[chain].at : same ? old.readyAt : 0;
      const readyAt = count >= 2 ? previousReady || now : 0;
      next[chain] = { signature, lastAt: probe.checkedAt, count, readyAt };
      if (readyAt) events.push({ id: `${readyAt}:block:${chain}`, chain, signature, kind: "block", state: "halt_suspected", at: readyAt,
        network: snapshot.rows.find(row => row.chain === chain)?.network || chain, targets: list,
        blockAt: state.blockAt, progressAt: state.progressAt, height: state.height,
        stalledForMs: Math.min(...providers.map(row => probe.checkedAt - (row.progressAt || row.observedSince))) });
    }
    if (Object.keys(before).length || Object.keys(next).length || saved?.configId !== config.id)
      await tx.put(ALERT_HALT_STATE, { configId: config.id, chains: next });
    return events;
  });
}

async function retireChainValuations(storage, tx, config, now) {
  const cursor = await tx.get(ALERT_CURSOR) || {};
  const halt = await tx.get(ALERT_HALT_STATE);
  const pending = new Set(storage.sql.exec("SELECT DISTINCT chain_id FROM chain_alert_outbox_v1 WHERE config_id = ? AND sent_at = 0 AND chain_id <> ?", config.id, ALERT_EXCHANGE_QUEUE).toArray().map(row => row.chain_id));
  for (const chain of pendingNativeChains(storage, config.id, now)) pending.add(chain);
  for (const chain of pending) {
    const at = cursor[chain]?.at || 0, group = `${config.id}:${chain}`;
    const sent = storage.sql.exec("SELECT id FROM chain_alert_outbox_v1 WHERE config_id = ? AND chain_id = ? AND at >= ? AND sent_at > 0 LIMIT 1", config.id, chain, at).toArray().length
      || storage.sql.exec("SELECT a.id FROM native_alerts_v1 a JOIN native_deliveries_v1 d ON d.alert_id = a.id WHERE a.source_group = ? AND a.at >= ? AND d.sent_at > 0 LIMIT 1", group, at).toArray().length;
    if (!sent) { delete cursor[chain]; if (halt?.chains) delete halt.chains[chain]; }
    storage.sql.exec("DELETE FROM chain_alert_outbox_v1 WHERE config_id = ? AND chain_id = ? AND sent_at = 0", config.id, chain);
    cancelNativeGroup(storage, group, now);
  }
  // A previously excluded incident may qualify after the owner's quantity correction.
  for (const [chain, entry] of Object.entries(cursor)) if (!entry.incident) delete cursor[chain];
  await tx.put(ALERT_CURSOR, cursor);
  if (halt) await tx.put(ALERT_HALT_STATE, halt);
}

export async function deliverChainAlerts(storage, env, value, fetcher = fetch, now = Date.now(), readExposure = async () => ({}), afterEnqueue = () => {}) {
  let config = await storage.get(ALERT_CONFIG);
  if (!alertSourceEnabled(config)) return;
  alertTable(storage);
  if (config.alertFormatVersion !== ALERT_FORMAT_VERSION || (config.exposureRevision || "") !== (config.appliedExposureRevision || "")) config = await storage.transaction(async tx => {
    const current = await tx.get(ALERT_CONFIG);
    if (!alertSourceEnabled(current) || current.alertFormatVersion === ALERT_FORMAT_VERSION && (current.exposureRevision || "") === (current.appliedExposureRevision || "")) return current;
    if ([6, 7, ALERT_FORMAT_VERSION].includes(current.alertFormatVersion)) {
      await retireChainValuations(storage, tx, current, now);
      const updated = { ...current, alertFormatVersion: ALERT_FORMAT_VERSION, appliedExposureRevision: current.exposureRevision || "" };
      await tx.put(ALERT_CONFIG, updated); return updated;
    }
    // Old block pages can mix exchanges. Keep pending Upbit notices and retain dedup for delivered incidents.
    const cursor = await tx.get(ALERT_CURSOR) || {};
    if (current.alertFormatVersion === 5) {
      for (const [chain, incident] of Object.entries(cursor)) {
        const id = `${current.id}:${incident.id}`;
        const rows = storage.sql.exec("SELECT sent_at FROM chain_alert_outbox_v1 WHERE id = ?", id).toArray();
        if (rows[0]?.sent_at === 0) delete cursor[chain];
      }
      await tx.put(ALERT_CURSOR, cursor);
    } else {
      await tx.delete(ALERT_CURSOR);
      await tx.delete(ALERT_HALT_STATE);
    }
    storage.sql.exec("DELETE FROM chain_alert_outbox_v1 WHERE config_id = ? AND sent_at = 0 AND (chain_id <> ? OR id NOT GLOB ?)", current.id, ALERT_EXCHANGE_QUEUE, UPBIT_NOTICE_GLOB);
    for (const chain of pendingNativeChains(storage, current.id, now)) cancelNativeGroup(storage, `${current.id}:${chain}`, now);
    const updated = { ...current, alertFormatVersion: ALERT_FORMAT_VERSION, appliedExposureRevision: current.exposureRevision || "", seed: true };
    await tx.put(ALERT_CONFIG, updated); return updated;
  });
  if (!alertSourceEnabled(config)) return;
  const snapshot = publicChainMonitor(value, now);
  const rows = snapshot.rows.filter(row => row.scope === "supported" && validTarget(row));
  const targets = new Map();
  for (const row of rows) {
    if (!targets.has(row.chain)) targets.set(row.chain, []);
    targets.get(row.chain).push({ exchange: row.exchange, symbol: row.symbol, name: row.name });
  }
  const events = await confirmedHaltEvents(storage, config, value, snapshot, targets, now);
  events.sort((a, b) => a.at - b.at || a.id.localeCompare(b.id));
  const previousCursor = await storage.get(ALERT_CURSOR) || {};
  const due = events.filter(event => !previousCursor[event.chain] || event.at > previousCursor[event.chain].at
    || event.at === previousCursor[event.chain].at && event.id > previousCursor[event.chain].id);
  let exposure = {}, timeout, exposureFailed = false;
  if (due.length) try {
    const resolved = await Promise.race([Promise.resolve().then(() => readExposure(due.flatMap(event => targets.get(event.chain)))),
      new Promise(resolve => { timeout = setTimeout(() => resolve(null), 2000); })]);
    exposureFailed = resolved === null || resolved === undefined; exposure = resolved || {};
  } catch { exposureFailed = true; /* Retry the incident after valuation storage recovers, without an unfiltered alert. */ }
  finally { clearTimeout(timeout); }
  await storage.transaction(async tx => {
    const current = await tx.get(ALERT_CONFIG);
    if (current?.id !== config.id || !alertSourceEnabled(current) || (current.exposureRevision || "") !== (config.exposureRevision || "")) return;
    const cursor = await tx.get(ALERT_CURSOR) || {};
    const pendingChains = storage.sql.exec("SELECT DISTINCT chain_id FROM chain_alert_outbox_v1 WHERE config_id = ? AND sent_at = 0", config.id).toArray();
    try {
      for (const chain of pendingNativeChains(storage, config.id, now)) if (!pendingChains.some(row => row.chain_id === chain)) pendingChains.push({ chain_id: chain });
    } catch { console.error('native_capture_failed'); }
    for (const { chain_id: chain } of pendingChains) if (chain !== ALERT_EXCHANGE_QUEUE && !targets.has(chain)) {
      storage.sql.exec("DELETE FROM chain_alert_outbox_v1 WHERE config_id = ? AND sent_at = 0 AND chain_id = ?", config.id, chain);
      try { cancelNativeGroup(storage, `${config.id}:${chain}`, now); } catch { console.error('native_capture_failed'); }
    }
    const recovered = pendingChains.map(row => row.chain_id).filter(chain => !snapshot.stale && value.chains?.[chain]?.state === "normal" && value.probes?.[chain]?.proposed === "normal"
      && value.probes[chain].checkedAt === value.checkedAt && value.probes[chain].providers?.some(row => row.status === "fresh"
        && row.progressAt > 0 && row.progressAt >= (cursor[chain]?.at || 0)));
    for (const chain of recovered) {
      storage.sql.exec("DELETE FROM chain_alert_outbox_v1 WHERE config_id = ? AND sent_at = 0 AND chain_id = ?", config.id, chain);
      try { cancelNativeGroup(storage, `${config.id}:${chain}`, now); } catch { console.error('native_capture_failed'); }
    }
    const count = Number(storage.sql.exec("SELECT COUNT(*) AS count FROM chain_alert_outbox_v1 WHERE config_id = ? AND sent_at = 0", config.id).toArray()[0]?.count || 0);
    let queued = count, overflow = false;
    for (const event of events) {
      if (exposureFailed) continue;
      const old = cursor[event.chain];
      if (old && (event.at < old.at || event.at === old.at && event.id <= old.id)) continue;
      if (event.recovered && !old?.incident) { cursor[event.chain] = { at: event.at, id: event.id, incident: false }; continue; }
      const parts = alertText({ ...event, targets: targets.get(event.chain) }, exposure);
      if (queued + parts.length > 4096) { overflow = true; break; }
      if (current.enabled && current.chatId) for (let part = 0; part < parts.length; part++) storage.sql.exec("INSERT OR IGNORE INTO chain_alert_outbox_v1(id, config_id, text, at, next_at, priority, chain_id) VALUES (?, ?, ?, ?, ?, ?, ?)",
        `${config.id}:${event.id}${part ? `:part:${String(part).padStart(5, "0")}` : ""}`, config.id, parts[part], event.at, now, part ? 1 : 0, event.chain);
      for (let part = 0; part < parts.length; part++) try {
        captureNativeAlert(storage, { sourceId: `${config.id}:${event.id}:${part}`, sourceGroup: `${config.id}:${event.chain}`, kind: 'chain', text: parts[part], at: event.at, expiresAt: now + 3600000 });
      } catch { console.error('native_capture_failed'); }
      cursor[event.chain] = { at: event.at, id: event.id, signature: event.signature, incident: parts.length > 0 && BLOCK_ALERTS.has(event.state) };
      queued += parts.length;
    }
    await tx.put(ALERT_CURSOR, cursor);
    if (overflow || current.seed && !snapshot.stale) await tx.put(ALERT_CONFIG, { ...current, seed: overflow, ...(overflow ? { lastError: "telegram_queue_full" } : {}) });
  });
  try { afterEnqueue(); } catch { console.error('native_schedule_failed'); }
  await flushAlertQueue(storage, env, config, events.map(event => event.chain), fetcher, now);
}

export async function deliverExchangeAlerts(storage, env, collectNotices, formatNotice, fetcher = fetch, now = Date.now(), afterEnqueue = () => {}) {
  const config = await storage.get(ALERT_CONFIG);
  if (!alertSourceEnabled(config)) return;
  alertTable(storage);
  const previous = await readExchangeState(storage);
  const reusable = previous?.configId === config.id && previous.since === config.since;
  const result = await collectNotices(reusable && previous.sources?.upbit ? { upbit: previous.sources.upbit } : {}, fetcher, now);
  let captureFailed = false;
  const events = result.events.filter(event => event.source === "upbit" && event.kind === "upbit_krw_listing" && event.id.startsWith("upbit:"));
  const messages = await Promise.all(events.map(async event => {
    const formatted = await formatNotice(event), parts = Array.isArray(formatted) ? formatted : [formatted];
    if (!parts.length || parts.length > 100 || parts.some(text => typeof text !== 'string' || !text || text.length > 3500)) throw failure('notice_message_invalid');
    return { event, parts };
  }));
  await storage.transaction(async tx => {
    const current = await tx.get(ALERT_CONFIG), latest = await readExchangeState(tx, true);
    if (current?.id !== config.id || !alertSourceEnabled(current) || current.since !== config.since) return;
    if (latest && (latest.configId !== config.id || latest.since !== config.since)) storage.sql.exec("DELETE FROM chain_alert_outbox_v1 WHERE config_id = ? AND sent_at = 0 AND chain_id = ?", config.id, ALERT_EXCHANGE_QUEUE);
    storage.sql.exec("DELETE FROM chain_alert_outbox_v1 WHERE config_id = ? AND sent_at = 0 AND chain_id = ? AND id NOT GLOB ?", config.id, ALERT_EXCHANGE_QUEUE, UPBIT_NOTICE_GLOB);
    const count = Number(storage.sql.exec("SELECT COUNT(*) AS count FROM chain_alert_outbox_v1 WHERE config_id = ? AND sent_at = 0", config.id).toArray()[0]?.count || 0);
    if (count + messages.reduce((sum, message) => sum + message.parts.length, 0) > 4096) throw failure("telegram_queue_full");
    const latestUpbit = latest?.configId === config.id && latest.since === config.since ? latest.sources?.upbit : null;
    const nextUpbit = result.sources.upbit;
    const accepted = nextUpbit && (nextUpbit.checkedAt || 0) >= (latestUpbit?.checkedAt || 0)
      && (nextUpbit.attemptedAt || 0) >= (latestUpbit?.attemptedAt || 0);
    if (accepted && current.enabled && current.chatId) for (const { event, parts } of messages) for (let part = 0; part < parts.length; part++) storage.sql.exec("INSERT OR IGNORE INTO chain_alert_outbox_v1(id, config_id, text, at, next_at, priority, chain_id) VALUES (?, ?, ?, ?, ?, ?, ?)",
      `${config.id}:exchange:${event.id}${part ? `:part:${String(part).padStart(5, '0')}` : ''}`, config.id, parts[part], event.publishedAt, now, 0, ALERT_EXCHANGE_QUEUE);
    if (accepted) for (const { event, parts } of messages) for (let part = 0; part < parts.length; part++) try {
      captureNativeAlert(storage, { sourceId: `${config.id}:exchange:${event.id}:${part}`, sourceGroup: 'upbit-listings', kind: 'listing', text: parts[part], at: event.publishedAt, expiresAt: event.publishedAt + 10 * 60000 });
    } catch {
      captureFailed = true;
      console.error('native_capture_failed');
    }
    // Keep the previous cursor so the next poll retries failed captures. Both queues have stable IDs.
    if (captureFailed) return;
    const upbit = accepted ? nextUpbit : latestUpbit;
    await writeExchangeState(tx, { configId: config.id, since: config.since, checkedAt: Math.max(now, latest?.checkedAt || 0),
      sources: upbit ? { upbit } : {} });
  });
  if (messages.length) try { afterEnqueue(); } catch { console.error('native_schedule_failed'); }
  const sending = flushAlertQueue(storage, env, config, [ALERT_EXCHANGE_QUEUE], fetcher, now);
  if (result.followUp && !captureFailed) {
    // The first transaction has committed. Resolve mixed listings without waiting for Telegram.
    const [, remaining] = await Promise.all([sending,
      deliverExchangeAlerts(storage, env, result.followUp, formatNotice, fetcher, now, afterEnqueue)]);
    return remaining;
  }
  await sending;
  return { pending: captureFailed || result.pending === true, retryMs: result.retryMs || 0 };
}

async function flushAlertQueue(storage, env, config, active, fetcher, now) {
  if (!config.enabled || !config.chatId) return;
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
    if (!active.length) break;
    const item = await storage.transaction(async tx => {
      const hasBlock = active.some(chain => chain !== ALERT_EXCHANGE_QUEUE);
      const latest = hasBlock ? await tx.get(ALERT_CONFIG) : current;
      const ready = latest?.alertFormatVersion === ALERT_FORMAT_VERSION && (latest.exposureRevision || "") === (latest.appliedExposureRevision || "")
        && (latest.exposureRevision || "") === (config.exposureRevision || "");
      const permitted = ready ? active : active.filter(chain => chain === ALERT_EXCHANGE_QUEUE);
      const candidates = [];
      for (let offset = 0; offset < permitted.length; offset += 80) {
        const batch = permitted.slice(offset, offset + 80);
        const candidate = storage.sql.exec(`SELECT id, text, attempts, priority, at, chain_id FROM chain_alert_outbox_v1 WHERE config_id = ? AND sent_at = 0 AND next_at <= ? AND chain_id IN (${batch.map(() => "?").join(",")}) ORDER BY priority, at, id LIMIT 1`, config.id, now, ...batch).toArray()[0];
        if (candidate) candidates.push(candidate);
      }
      const row = candidates.sort((a, b) => a.priority - b.priority || a.at - b.at || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))[0];
      if (!row) return null;
      storage.sql.exec("UPDATE chain_alert_outbox_v1 SET next_at = ?, attempts = attempts + 1 WHERE id = ?", now + 60000, row.id);
      return row;
    });
    if (!item) break;
    if (active.includes(ALERT_EXCHANGE_QUEUE) && (!item.id.includes(":exchange:upbit:") || now - item.at > 10 * 60000)) {
      storage.sql.exec("UPDATE chain_alert_outbox_v1 SET sent_at = ? WHERE id = ?", now, item.id);
      continue;
    }
    try {
      if (item.chain_id !== ALERT_EXCHANGE_QUEUE) {
        const policy = await storage.get(ALERT_CONFIG);
        if (policy?.id !== config.id || !policy.enabled) break;
        if (policy.alertFormatVersion !== ALERT_FORMAT_VERSION || (policy.exposureRevision || "") !== (policy.appliedExposureRevision || "")
          || (policy.exposureRevision || "") !== (config.exposureRevision || "")) continue;
        if (!storage.sql.exec("SELECT id FROM chain_alert_outbox_v1 WHERE id = ? AND sent_at = 0", item.id).toArray().length) continue;
      }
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
