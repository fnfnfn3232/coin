import { nativeUpdateResponse } from './native-updates.js';

const NATIVE_CONFIG = 'native-alert-config-v1';
const NATIVE_PAIR = 'native-alert-pair-v1';
const nativeTables = new WeakSet(), nativeTokens = new WeakMap();
const NATIVE_PACKAGE = 'live.blockscope.alerts';
const nativeError = code => Object.assign(new Error(code), { native: true });
const nativeHex = bytes => [...new Uint8Array(bytes)].map(n => n.toString(16).padStart(2, '0')).join('');
const nativeRandom = size => nativeHex(crypto.getRandomValues(new Uint8Array(size)));
const nativeHash = async text => nativeHex(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)));
const nativeB64 = bytes => btoa(String.fromCharCode(...new Uint8Array(bytes))).replace(/=/g, '').replace(/\+/g, '-').replace(/\//g, '_');
const nativeJson = value => nativeB64(new TextEncoder().encode(JSON.stringify(value)));

export function ensureNativeTables(storage) {
  if (nativeTables.has(storage)) return;
  storage.sql.exec('CREATE TABLE IF NOT EXISTS native_devices_v1(id TEXT PRIMARY KEY, secret_hash TEXT NOT NULL, name TEXT NOT NULL, active INTEGER NOT NULL DEFAULT 1, fcm_json TEXT, listings INTEGER NOT NULL DEFAULT 1, chains INTEGER NOT NULL DEFAULT 1, created_at INTEGER NOT NULL, last_seen INTEGER NOT NULL, last_error TEXT NOT NULL DEFAULT \'\')');
  if (!storage.sql.exec('PRAGMA table_info(native_devices_v1)').toArray().some(column => column.name === 'wallets'))
    storage.sql.exec('ALTER TABLE native_devices_v1 ADD COLUMN wallets INTEGER NOT NULL DEFAULT 0');
  storage.sql.exec('CREATE TABLE IF NOT EXISTS native_alerts_v1(id TEXT PRIMARY KEY, source_id TEXT NOT NULL UNIQUE, source_group TEXT NOT NULL, kind TEXT NOT NULL, text TEXT NOT NULL, at INTEGER NOT NULL, expires_at INTEGER NOT NULL)');
  storage.sql.exec('CREATE TABLE IF NOT EXISTS native_deliveries_v1(alert_id TEXT NOT NULL, device_id TEXT NOT NULL, next_at INTEGER NOT NULL, attempts INTEGER NOT NULL DEFAULT 0, sent_at INTEGER NOT NULL DEFAULT 0, PRIMARY KEY(alert_id, device_id))');
  storage.sql.exec('CREATE INDEX IF NOT EXISTS native_delivery_due_v1 ON native_deliveries_v1(sent_at, next_at)');
  storage.sql.exec('CREATE INDEX IF NOT EXISTS native_delivery_device_v1 ON native_deliveries_v1(device_id, alert_id)');
  storage.sql.exec('CREATE INDEX IF NOT EXISTS native_active_kind_v1 ON native_alerts_v1(kind, expires_at)');
  storage.sql.exec('CREATE TABLE IF NOT EXISTS native_receipts_v1(alert_id TEXT NOT NULL, device_id TEXT NOT NULL, received_at INTEGER NOT NULL, PRIMARY KEY(alert_id, device_id))');
  nativeTables.add(storage);
}

async function nativeKey(env) {
  if (!env.SESSION_SECRET) throw nativeError('native_secret_unavailable');
  const raw = await crypto.subtle.digest('SHA-256', new TextEncoder().encode('native-alerts-v1:' + env.SESSION_SECRET));
  return crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt', 'decrypt']);
}
async function nativeSeal(value, env, context) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const data = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: new TextEncoder().encode(context) }, await nativeKey(env), new TextEncoder().encode(JSON.stringify(value)));
  return { iv: [...iv], data: [...new Uint8Array(data)] };
}
async function nativeOpen(value, env, context) {
  try {
    return JSON.parse(new TextDecoder().decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: new Uint8Array(value.iv), additionalData: new TextEncoder().encode(context) }, await nativeKey(env), new Uint8Array(value.data))));
  } catch { throw nativeError('native_secret_unavailable'); }
}
const nativeRows = (storage, sql, ...args) => {
  try { return storage.sql.exec(sql, ...args).toArray(); }
  catch (error) {
    if (!/no such table: native_|no such column: (?:\w+\.)?wallets\b/.test(error.message)) throw error;
    nativeTables.delete(storage); ensureNativeTables(storage);
    return storage.sql.exec(sql, ...args).toArray();
  }
};
export function nativeWalletNoticesEnabled(storage) {
  ensureNativeTables(storage);
  return nativeRows(storage, 'SELECT id FROM native_devices_v1 WHERE active = 1 AND fcm_json IS NOT NULL AND wallets = 1 LIMIT 1').length > 0;
}
async function syncNativeMonitoring(storage, now = Date.now()) {
  await storage.transaction(async tx => {
    const enabled = nativeRows(storage, 'SELECT id FROM native_devices_v1 WHERE active = 1 AND fcm_json IS NOT NULL AND (listings = 1 OR chains = 1 OR wallets = 1) LIMIT 1').length > 0;
    const current = await tx.get('chain-alert-config-v1');
    if (current) { if (Boolean(current.nativeEnabled) !== enabled) await tx.put('chain-alert-config-v1', { ...current, nativeEnabled: enabled }); }
    else if (enabled) await tx.put('chain-alert-config-v1', { id: nativeRandom(16), nativeEnabled: true, enabled: false, chatId: '', since: now, seed: true, alertFormatVersion: 8 });
  });
}

export function captureNativeAlert(storage, { sourceId, sourceGroup, kind, text, at, expiresAt }) {
  ensureNativeTables(storage);
  if (kind === 'wallet' && text.startsWith('[업비트 즉시 출금 중단 공지]')) return;
  const subscription = { listing: 'listings', chain: 'chains', wallet: 'wallets' }[kind];
  if (!subscription) throw nativeError('native_kind_invalid');
  const devices = nativeRows(storage, `SELECT id FROM native_devices_v1 WHERE active = 1 AND fcm_json IS NOT NULL AND ${subscription} = 1`);
  if (!devices.length) return;
  const id = crypto.randomUUID();
  storage.sql.exec('INSERT OR IGNORE INTO native_alerts_v1(id, source_id, source_group, kind, text, at, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?)', id, sourceId, sourceGroup, kind, text, at, expiresAt);
  const saved = nativeRows(storage, 'SELECT id FROM native_alerts_v1 WHERE source_id = ?', sourceId)[0];
  for (const device of devices) storage.sql.exec('INSERT OR IGNORE INTO native_deliveries_v1(alert_id, device_id, next_at) VALUES (?, ?, ?)', saved.id, device.id, 0);
}
export function cancelNativeGroup(storage, sourceGroup, now = Date.now()) {
  ensureNativeTables(storage);
  storage.sql.exec('UPDATE native_alerts_v1 SET expires_at = MIN(expires_at, ?) WHERE source_group = ?', now, sourceGroup);
  storage.sql.exec('DELETE FROM native_deliveries_v1 WHERE sent_at = 0 AND alert_id IN (SELECT id FROM native_alerts_v1 WHERE source_group = ?)', sourceGroup);
}
export function pendingNativeChains(storage, configId, now = Date.now()) {
  ensureNativeTables(storage);
  return nativeRows(storage, 'SELECT DISTINCT a.source_group FROM native_alerts_v1 a JOIN native_deliveries_v1 d ON d.alert_id = a.id WHERE a.expires_at > ? AND a.kind = \'chain\'', now)
    .filter(row => row.source_group.startsWith(configId + ':')).map(row => row.source_group.slice(configId.length + 1));
}

export async function nativeAdminStatus(storage) {
  ensureNativeTables(storage);
  const config = await storage.get(NATIVE_CONFIG);
  return { configured: Boolean(config), packageName: NATIVE_PACKAGE, projectId: config?.public?.projectId || '',
    devices: nativeRows(storage, 'SELECT id, name, active, fcm_json IS NOT NULL AS registered, listings, chains, wallets, created_at, last_seen, last_error FROM native_devices_v1 ORDER BY created_at DESC').map(row => ({
      id: row.id, name: row.name, active: row.active === 1, pushRegistered: row.registered === 1, listings: row.listings === 1, chains: row.chains === 1, wallets: row.wallets === 1, createdAt: row.created_at, lastSeen: row.last_seen, error: row.last_error })),
    delivery: await nativeDeliveryHealth(storage),
    pending: nativeRows(storage, 'SELECT COUNT(*) AS count FROM native_deliveries_v1 d JOIN native_alerts_v1 a ON a.id = d.alert_id JOIN native_devices_v1 v ON v.id = d.device_id WHERE d.sent_at = 0 AND v.active = 1 AND a.expires_at > ?', Date.now())[0].count };
}

export async function nativeDeliveryHealth(storage, now = Date.now()) {
  ensureNativeTables(storage);
  const counts = nativeRows(storage, 'SELECT COUNT(*) AS paired, SUM(fcm_json IS NOT NULL) AS registered FROM native_devices_v1 WHERE active = 1')[0];
  const deliveries = nativeRows(storage, 'SELECT COUNT(*) AS total, SUM(d.sent_at > 0) AS accepted, MAX(d.sent_at) AS last_accepted, SUM(d.sent_at = 0 AND a.expires_at > ?) AS pending FROM native_deliveries_v1 d JOIN native_alerts_v1 a ON a.id = d.alert_id', now)[0];
  const latest = nativeRows(storage, "SELECT id, at FROM native_alerts_v1 WHERE source_id LIKE 'native-test:%' ORDER BY at DESC LIMIT 1")[0];
  let lastTest = null;
  if (latest) {
    const test = nativeRows(storage, 'SELECT COUNT(*) AS recipients, SUM(sent_at > 0) AS accepted, SUM(sent_at = 0 AND ? < ?) AS pending FROM native_deliveries_v1 WHERE alert_id = ?', now, latest.at + 600000, latest.id)[0];
    const received = nativeRows(storage, 'SELECT COUNT(*) AS count FROM native_receipts_v1 WHERE alert_id = ?', latest.id)[0].count;
    lastTest = { at: latest.at, recipients: test.recipients, accepted: test.accepted || 0, pending: test.pending || 0, received };
  }
  const errors = nativeRows(storage, "SELECT last_error AS code, COUNT(*) AS count FROM native_devices_v1 WHERE active = 1 AND last_error != '' GROUP BY last_error")
    .filter(row => /^native_(google_auth_failed|google_api_disabled|google_permission_denied|sender_mismatch|token_expired|push_invalid|push_retry)$/.test(row.code)).map(row => ({ code: row.code, count: row.count }));
  const receipts = nativeRows(storage, 'SELECT COUNT(*) AS count, MAX(received_at) AS last_received FROM native_receipts_v1')[0];
  return { configured: Boolean(await storage.get(NATIVE_CONFIG)), pairedDevices: counts.paired, registeredDevices: counts.registered || 0,
    received: receipts.count, lastReceivedAt: receipts.last_received || 0,
    accepted: deliveries.accepted || 0, pending: deliveries.pending || 0, lastAcceptedAt: Math.max(0, deliveries.last_accepted || 0), lastTest, errors };
}

export async function manageNativeAlerts(storage, env, action, body = {}, now = Date.now()) {
  ensureNativeTables(storage);
  if (action === 'configure') {
    const google = typeof body.googleServices === 'string' ? JSON.parse(body.googleServices) : body.googleServices;
    const account = typeof body.serviceAccount === 'string' ? JSON.parse(body.serviceAccount) : body.serviceAccount;
    const client = google?.client?.find(item => item.client_info?.android_client_info?.package_name === NATIVE_PACKAGE);
    const pub = { projectId: google?.project_info?.project_id, senderId: google?.project_info?.project_number,
      appId: client?.client_info?.mobilesdk_app_id, apiKey: client?.api_key?.[0]?.current_key };
    if (!/^[a-z][a-z0-9-]{4,62}$/.test(pub.projectId || '') || !/^\d{5,25}$/.test(pub.senderId || '')
      || !/^1:\d+:android:[a-f0-9]+$/.test(pub.appId || '') || !/^AIza[A-Za-z0-9_-]{30,80}$/.test(pub.apiKey || '')
      || account?.type !== 'service_account' || account.project_id !== pub.projectId
      || !/^[^\s@]+@[^\s@]+\.iam\.gserviceaccount\.com$/.test(account.client_email || '')
      || account.token_uri !== 'https://oauth2.googleapis.com/token' || typeof account.private_key !== 'string' || account.private_key.length > 16000) throw nativeError('native_configuration_invalid');
    await nativePrivateKey(account.private_key);
    const id = nativeRandom(16);
    const secret = await nativeSeal(account, env, id);
    await storage.transaction(async tx => {
      const old = await tx.get(NATIVE_CONFIG);
      if (old && old.public.projectId !== pub.projectId && nativeRows(storage, 'SELECT id FROM native_devices_v1 WHERE active = 1').length) throw nativeError('native_revoke_devices_first');
      await tx.put(NATIVE_CONFIG, { id, public: pub, secret, at: now });
      await tx.delete(NATIVE_PAIR);
    });
    nativeTokens.delete(storage);
  } else if (action === 'pair') {
    if (!await storage.get(NATIVE_CONFIG)) throw nativeError('native_not_configured');
    if (nativeRows(storage, 'SELECT id FROM native_devices_v1 WHERE active = 1').length >= 5) throw nativeError('native_device_limit');
    const code = nativeRandom(16), until = now + 10 * 60000;
    await storage.put(NATIVE_PAIR, { hash: await nativeHash(code), until });
    return { ...await nativeAdminStatus(storage), pairCode: code, pairUntil: until };
  } else if (action === 'revoke') {
    if (!/^[a-f0-9]{32}$/.test(body.deviceId || '')) throw nativeError('native_device_invalid');
    storage.sql.exec('UPDATE native_devices_v1 SET active = 0, fcm_json = NULL WHERE id = ?', body.deviceId);
    storage.sql.exec('DELETE FROM native_deliveries_v1 WHERE device_id = ? AND sent_at = 0', body.deviceId);
    await syncNativeMonitoring(storage, now);
  } else if (action === 'test') {
    if (!nativeRows(storage, 'SELECT id FROM native_devices_v1 WHERE active = 1 AND fcm_json IS NOT NULL').length) throw nativeError('native_no_registered_device');
    const last = Number(await storage.get('native-alert-test-at-v1')) || 0;
    if (now - last < 60000) throw nativeError('native_test_cooldown');
    await storage.put('native-alert-test-at-v1', now);
    captureNativeAlert(storage, { sourceId: 'native-test:' + crypto.randomUUID(), sourceGroup: 'test', kind: 'listing', text: '[테스트] 코인서버감시 전용 앱 알림입니다. 실제 상장·체인 중단 공지가 아닙니다.', at: now, expiresAt: now + 10 * 60000 });
  } else if (action !== 'status') throw nativeError('native_action_invalid');
  return nativeAdminStatus(storage);
}

async function nativeDevice(storage, request) {
  const token = request.headers.get('Authorization')?.match(/^Bearer native_([a-f0-9]{32})_([a-f0-9]{64})$/);
  if (!token) throw nativeError('native_unauthorized');
  const device = nativeRows(storage, 'SELECT * FROM native_devices_v1 WHERE id = ? AND active = 1', token[1])[0];
  const hash = await nativeHash(token[2]);
  if (!device || hash !== device.secret_hash) throw nativeError('native_unauthorized');
  return device;
}

export async function handleNativeDevice(storage, env, request, now = Date.now()) {
  ensureNativeTables(storage);
  const url = new URL(request.url), action = url.pathname.split('/').at(-1);
  const json = (data, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });
  try {
    if (action === 'pair' && request.method === 'POST') {
      const body = await request.json();
      if (!/^[a-f0-9]{32}$/.test(body.code || '') || typeof body.name !== 'string' || !body.name.trim() || body.name.length > 60) throw nativeError('native_pair_invalid');
      const ip = request.headers.get('X-Login-Client-IP') || 'unknown';
      const rateKey = 'native-pair-rate:' + (await nativeHash(ip)).slice(0, 32);
      const allowed = await storage.transaction(async tx => {
        const rate = await tx.get(rateKey);
        if (rate && now - rate.at < 60000 && rate.count >= 8) return false;
        await tx.put(rateKey, { at: rate && now - rate.at < 60000 ? rate.at : now, count: rate && now - rate.at < 60000 ? rate.count + 1 : 1 }, { expirationTtl: 120 });
        return true;
      });
      if (!allowed) return json({ error: 'native_rate_limited' }, 429);
      const hash = await nativeHash(body.code), secret = nativeRandom(32), id = nativeRandom(16), config = await storage.get(NATIVE_CONFIG);
      if (!config) throw nativeError('native_not_configured');
      const secretHash = await nativeHash(secret);
      await storage.transaction(async tx => {
        const pair = await tx.get(NATIVE_PAIR);
        if (!pair || pair.until < now || pair.hash !== hash) throw nativeError('native_pair_expired');
        if ((await tx.get(NATIVE_CONFIG))?.id !== config.id) throw nativeError('native_pair_expired');
        if (nativeRows(storage, 'SELECT id FROM native_devices_v1 WHERE active = 1').length >= 5) throw nativeError('native_device_limit');
        storage.sql.exec('INSERT INTO native_devices_v1(id, secret_hash, name, created_at, last_seen) VALUES (?, ?, ?, ?, ?)', id, secretHash, body.name.trim(), now, now);
        await tx.delete(NATIVE_PAIR);
      });
      return json({ deviceId: id, token: `native_${id}_${secret}`, firebase: config.public });
    }
    const device = await nativeDevice(storage, request);
    if (action === 'update' || action === 'apk') return nativeUpdateResponse(env, request);
    if (action === 'device' && request.method === 'POST') {
      const body = await request.json();
      if (typeof body.fcmToken !== 'string' || !/^[A-Za-z0-9_:\-]{20,4096}$/.test(body.fcmToken) || typeof body.listings !== 'boolean' || typeof body.chains !== 'boolean') throw nativeError('native_device_invalid');
      if (body.wallets !== undefined && typeof body.wallets !== 'boolean') throw nativeError('native_device_invalid');
      const sealed = JSON.stringify(await nativeSeal(body.fcmToken, env, device.id));
      storage.sql.exec("UPDATE native_devices_v1 SET fcm_json = ?, listings = ?, chains = ?, wallets = ?, last_seen = ?, last_error = CASE WHEN last_error = 'native_token_expired' THEN '' ELSE last_error END WHERE id = ? AND active = 1", sealed, Number(body.listings), Number(body.chains), Number(body.wallets === true), now, device.id);
      storage.sql.exec("UPDATE native_deliveries_v1 SET sent_at = -1 WHERE device_id = ? AND sent_at = 0 AND alert_id IN (SELECT id FROM native_alerts_v1 WHERE (kind = 'listing' AND ? = 0) OR (kind = 'chain' AND ? = 0) OR (kind = 'wallet' AND ? = 0))", device.id, Number(body.listings), Number(body.chains), Number(body.wallets === true));
      await syncNativeMonitoring(storage, now);
      return json({ ok: true, connected: true });
    }
    if (action === 'status' && request.method === 'GET') {
      storage.sql.exec('UPDATE native_devices_v1 SET last_seen = ? WHERE id = ?', now, device.id);
      return json({ connected: Boolean(device.fcm_json), name: device.name, listings: device.listings === 1, chains: device.chains === 1, wallets: device.wallets === 1, error: device.last_error, checkedAt: now });
    }
    if (action === 'receipt' && request.method === 'POST') {
      const body = await request.json();
      if (typeof body.id !== 'string' || !/^[a-f0-9-]{36}$/.test(body.id)
        || !nativeRows(storage, 'SELECT alert_id FROM native_deliveries_v1 WHERE alert_id = ? AND device_id = ?', body.id, device.id).length) throw nativeError('native_receipt_invalid');
      storage.sql.exec('INSERT OR IGNORE INTO native_receipts_v1(alert_id, device_id, received_at) VALUES (?, ?, ?)', body.id, device.id, now);
      return json({ ok: true });
    }
    if (action === 'history' && request.method === 'GET') {
      const before = Number(url.searchParams.get('before')) || now + 1;
      const cursor = url.searchParams.get('beforeId') || '';
      if (cursor && !/^[a-f0-9-]{36}$/.test(cursor)) throw nativeError('native_history_invalid');
      const fresh = url.searchParams.get('fresh') === '1';
      const policyReady = !fresh || !device.chains || nativeChainPolicyReady(await storage.get('chain-alert-config-v1'));
      const filter = fresh ? ' AND a.expires_at > ? AND ((a.kind = \'listing\' AND ? = 1) OR (a.kind = \'chain\' AND ? = 1) OR (a.kind = \'wallet\' AND ? = 1 AND a.text NOT LIKE \'[업비트 즉시 출금 중단 공지]%\'))' : '';
      const rows = nativeRows(storage, 'SELECT a.id, a.kind, a.text, a.at, a.expires_at AS expiresAt FROM native_alerts_v1 a JOIN native_deliveries_v1 d ON a.id = d.alert_id WHERE d.device_id = ? AND (a.at < ? OR (a.at = ? AND a.id < ?))' + filter + ' ORDER BY a.at DESC, a.id DESC LIMIT 50', device.id, before, before, cursor, ...(fresh ? [now, device.listings, policyReady ? device.chains : 0, device.wallets] : []));
      return json({ alerts: rows, nextBefore: rows.length === 50 ? rows.at(-1).at : null, nextBeforeId: rows.length === 50 ? rows.at(-1).id : null });
    }
    if (action === 'unlink' && request.method === 'POST') {
      storage.sql.exec('UPDATE native_devices_v1 SET active = 0, fcm_json = NULL WHERE id = ?', device.id);
      storage.sql.exec('DELETE FROM native_deliveries_v1 WHERE device_id = ? AND sent_at = 0', device.id);
      await syncNativeMonitoring(storage, now);
      return json({ ok: true });
    }
    return json({ error: 'not_found' }, 404);
  } catch (error) { return json({ error: error.native ? error.message : 'native_request_failed' }, error.message === 'native_unauthorized' ? 401 : 400); }
}

async function nativePrivateKey(pem) {
  try {
    if (!/^-----BEGIN PRIVATE KEY-----[\s\S]+-----END PRIVATE KEY-----\s*$/.test(pem)) throw new Error();
    const der = Uint8Array.from(atob(pem.replace(/-----[^-]+-----|\s/g, '')), c => c.charCodeAt(0));
    return await crypto.subtle.importKey('pkcs8', der, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['sign']);
  } catch { throw nativeError('native_configuration_invalid'); }
}
async function nativeGoogleToken(storage, env, config, fetcher, now, margin = 60000) {
  const old = nativeTokens.get(storage);
  if (old?.id === config.id && old.until > now + margin) return old.token;
  const account = await nativeOpen(config.secret, env, config.id), seconds = Math.floor(now / 1000);
  const unsigned = nativeJson({ alg: 'RS256', typ: 'JWT' }) + '.' + nativeJson({ iss: account.client_email, scope: 'https://www.googleapis.com/auth/firebase.messaging', aud: 'https://oauth2.googleapis.com/token', iat: seconds, exp: seconds + 3600 });
  const signature = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', await nativePrivateKey(account.private_key), new TextEncoder().encode(unsigned));
  const response = await fetcher('https://oauth2.googleapis.com/token', { method: 'POST', redirect: 'manual', signal: AbortSignal.timeout(8000), headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: unsigned + '.' + nativeB64(signature) }) });
  const value = await response.json();
  if (!response.ok || typeof value.access_token !== 'string' || value.access_token.length > 10000) throw nativeError('native_google_auth_failed');
  nativeTokens.set(storage, { id: config.id, token: value.access_token, until: now + Math.min(3600, Number(value.expires_in) || 3600) * 1000 });
  return value.access_token;
}

function nativeChainPolicyReady(policy) {
  return policy?.alertFormatVersion >= 8 && (policy.exposureRevision || '') === (policy.appliedExposureRevision || '');
}

export async function flushNativeAlerts(storage, env, fetcher = fetch, now = Date.now(), warm = null) {
  ensureNativeTables(storage);
  nativeRows(storage, 'SELECT id FROM native_devices_v1 LIMIT 1');
  storage.sql.exec("UPDATE native_alerts_v1 SET expires_at = ? WHERE kind = 'wallet' AND expires_at > ? AND text LIKE '[업비트 즉시 출금 중단 공지]%'", now, now);
  storage.sql.exec('UPDATE native_deliveries_v1 SET sent_at = -1 WHERE sent_at = 0 AND alert_id IN (SELECT id FROM native_alerts_v1 WHERE expires_at <= ?)', now);
  storage.sql.exec('DELETE FROM native_deliveries_v1 WHERE alert_id IN (SELECT id FROM native_alerts_v1 WHERE at < ?)', now - 30 * 86400000);
  storage.sql.exec('DELETE FROM native_alerts_v1 WHERE at < ?', now - 30 * 86400000);
  storage.sql.exec('DELETE FROM native_receipts_v1 WHERE alert_id NOT IN (SELECT id FROM native_alerts_v1)');
  const due = nativeRows(storage, 'SELECT d.alert_id, d.device_id FROM native_deliveries_v1 d JOIN native_devices_v1 v ON v.id = d.device_id JOIN native_alerts_v1 a ON a.id = d.alert_id WHERE d.sent_at = 0 AND d.next_at <= ? AND v.active = 1 AND v.fcm_json IS NOT NULL AND a.expires_at > ? ORDER BY CASE WHEN a.kind = \'listing\' THEN 0 WHEN a.kind = \'wallet\' THEN 1 ELSE 2 END, a.at LIMIT 8', now, now);
  if (!due.length) {
    if (warm && !(nativeTokens.get(storage)?.until > now + 180000)
      && nativeRows(storage, 'SELECT id FROM native_devices_v1 WHERE active = 1 AND fcm_json IS NOT NULL AND (listings = 1 OR wallets = 1 OR chains = 1) LIMIT 1').length) {
      const config = await storage.get(NATIVE_CONFIG);
      if (config) warm(nativeGoogleToken(storage, env, config, fetcher, now, 180000)
        .catch(() => { console.warn('native_token_warm_failed'); }));
    }
    return;
  }
  const config = await storage.get(NATIVE_CONFIG);
  if (!config) return;
  let token;
  try { token = await nativeGoogleToken(storage, env, config, fetcher, now); }
  catch {
    for (const item of due) {
      storage.sql.exec('UPDATE native_deliveries_v1 SET next_at = ? WHERE alert_id = ? AND device_id = ? AND sent_at = 0', now + 60000, item.alert_id, item.device_id);
      storage.sql.exec('UPDATE native_devices_v1 SET last_error = \'native_google_auth_failed\' WHERE id = ?', item.device_id);
    }
    return;
  }
  for (const item of due) {
    const row = await storage.transaction(async () => {
      const record = nativeRows(storage, 'SELECT a.*, d.attempts, v.fcm_json FROM native_deliveries_v1 d JOIN native_devices_v1 v ON v.id = d.device_id JOIN native_alerts_v1 a ON a.id = d.alert_id WHERE d.alert_id = ? AND d.device_id = ? AND d.sent_at = 0 AND d.next_at <= ? AND v.active = 1', item.alert_id, item.device_id, now)[0];
      if (record?.kind === 'chain') {
        const policy = await storage.get('chain-alert-config-v1');
        if (!nativeChainPolicyReady(policy)) return null;
        record.exposureRevision = policy.exposureRevision || '';
      }
      if (record) storage.sql.exec('UPDATE native_deliveries_v1 SET next_at = ?, attempts = attempts + 1 WHERE alert_id = ? AND device_id = ?', now + 120000, item.alert_id, item.device_id);
      return record;
    });
    if (!row) continue;
    try {
      const fcmToken = await nativeOpen(JSON.parse(row.fcm_json), env, item.device_id);
      const subscription = { listing: 'listings', chain: 'chains', wallet: 'wallets' }[row.kind];
      if (!subscription || !nativeRows(storage, `SELECT v.id FROM native_devices_v1 v JOIN native_deliveries_v1 d ON d.device_id = v.id WHERE v.id = ? AND v.active = 1 AND v.${subscription} = 1 AND d.alert_id = ? AND d.sent_at = 0`, item.device_id, row.id).length) continue;
      if (row.kind === 'chain') {
        const policy = await storage.get('chain-alert-config-v1');
        if (!nativeChainPolicyReady(policy) || (policy.exposureRevision || '') !== row.exposureRevision) continue;
        if (!nativeRows(storage, 'SELECT id FROM native_alerts_v1 WHERE id = ? AND expires_at > ?', row.id, now).length) continue;
      }
      const response = await fetcher(`https://fcm.googleapis.com/v1/projects/${config.public.projectId}/messages:send`, { method: 'POST', redirect: 'manual', signal: AbortSignal.timeout(8000), headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' }, body: JSON.stringify({ message: { token: fcmToken,
        data: { id: row.id, kind: row.kind, text: row.text, at: String(row.at), expiresAt: String(row.expires_at), sentAt: String(Date.now()) },
        android: { priority: 'high', ttl: Math.max(0, Math.min(3600, Math.floor((row.expires_at - now) / 1000))) + 's', restricted_package_name: NATIVE_PACKAGE } } }) });
      if (response.ok) {
        await response.body?.cancel();
        storage.sql.exec('UPDATE native_deliveries_v1 SET sent_at = ? WHERE alert_id = ? AND device_id = ?', now, item.alert_id, item.device_id);
        storage.sql.exec('UPDATE native_devices_v1 SET last_error = \'\' WHERE id = ?', item.device_id);
      } else {
        const result = await response.json().catch(() => ({}));
        if (response.status === 401) nativeTokens.delete(storage);
        const unregistered = result.error?.details?.some(detail => detail.errorCode === 'UNREGISTERED');
        if (unregistered) {
          storage.sql.exec('UPDATE native_devices_v1 SET fcm_json = NULL, last_error = \'native_token_expired\' WHERE id = ?', item.device_id);
          await syncNativeMonitoring(storage, now);
        }
        else {
          const retry = Math.max(60, Math.min(3600, Number(response.headers.get('Retry-After')) || 60 * 2 ** Math.min(5, row.attempts)));
          storage.sql.exec('UPDATE native_deliveries_v1 SET next_at = ? WHERE alert_id = ? AND device_id = ?', now + retry * 1000, item.alert_id, item.device_id);
          const details = Array.isArray(result.error?.details) ? result.error.details : [];
          const code = details.some(detail => detail.reason === 'SERVICE_DISABLED') ? 'native_google_api_disabled'
            : details.some(detail => detail.errorCode === 'SENDER_ID_MISMATCH') ? 'native_sender_mismatch'
              : response.status === 403 ? 'native_google_permission_denied'
                : response.status === 401 ? 'native_google_auth_failed'
                  : response.status === 400 ? 'native_push_invalid' : 'native_push_retry';
          storage.sql.exec('UPDATE native_devices_v1 SET last_error = ? WHERE id = ?', code, item.device_id);
        }
      }
    } catch { storage.sql.exec('UPDATE native_devices_v1 SET last_error = \'native_push_retry\' WHERE id = ?', item.device_id); }
  }
  storage.sql.exec('DELETE FROM native_deliveries_v1 WHERE alert_id IN (SELECT id FROM native_alerts_v1 WHERE at < ?)', now - 30 * 86400000);
  storage.sql.exec('DELETE FROM native_alerts_v1 WHERE at < ?', now - 30 * 86400000);
}
