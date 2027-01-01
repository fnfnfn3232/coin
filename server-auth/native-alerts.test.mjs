import assert from 'node:assert/strict';
import test from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { manageNativeAlerts, handleNativeDevice, captureNativeAlert, flushNativeAlerts, cancelNativeGroup, pendingNativeChains, nativeAdminStatus, nativeDeliveryHealth, ensureNativeTables } from './native-alerts.js';

class Storage {
  constructor() {
    this.db = new DatabaseSync(':memory:'); this.data = new Map(); this.pending = Promise.resolve();
    this.sql = { exec: (sql, ...args) => { const stmt = this.db.prepare(sql); const rows = stmt.columns().length ? stmt.all(...args) : (stmt.run(...args), []); return { toArray: () => rows }; } };
  }
  async get(key) { return structuredClone(this.data.get(key)); }
  async put(key, value) { this.data.set(key, structuredClone(value)); }
  async delete(key) { this.data.delete(key); }
  transaction(callback) {
    const next = this.pending.then(async () => {
      const saved = structuredClone(this.data); this.db.exec('SAVEPOINT native_test');
      try { const result = await callback(this); this.db.exec('RELEASE native_test'); return result; }
      catch (error) { this.db.exec('ROLLBACK TO native_test; RELEASE native_test'); this.data = saved; throw error; }
    });
    this.pending = next.catch(() => {}); return next;
  }
}
const keys = await crypto.subtle.generateKey({ name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' }, true, ['sign', 'verify']);
const pem = '-----BEGIN PRIVATE KEY-----\n' + Buffer.from(await crypto.subtle.exportKey('pkcs8', keys.privateKey)).toString('base64') + '\n-----END PRIVATE KEY-----\n';
const firebase = { project_info: { project_id: 'test-alerts', project_number: '123456789' }, client: [{ client_info: { android_client_info: { package_name: 'live.blockscope.alerts' }, mobilesdk_app_id: '1:123456789:android:123abc' }, api_key: [{ current_key: 'AIza' + 'x'.repeat(35) }] }] };
const account = { type: 'service_account', project_id: 'test-alerts', client_email: 'test@test-alerts.iam.gserviceaccount.com', private_key: pem, token_uri: 'https://oauth2.googleapis.com/token' };
async function fixture() {
  const storage = new Storage(), env = { SESSION_SECRET: 'synthetic-native-session-secret' }, now = Date.now();
  await manageNativeAlerts(storage, env, 'configure', { googleServices: firebase, serviceAccount: account }, now);
  const request = (action, body, token = '', at = now) => handleNativeDevice(storage, env, new Request('https://worker.example/api/native-alerts/' + action, {
    method: body === undefined ? 'GET' : 'POST', headers: { ...(token ? { Authorization: 'Bearer ' + token } : {}), 'Content-Type': 'application/json', 'X-Login-Client-IP': 'synthetic-device' },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  }), at);
  const pair = async () => {
    const code = await manageNativeAlerts(storage, env, 'pair', {}, now);
    const response = await request('pair', { code: code.pairCode, name: 'Galaxy S23' }); assert.equal(response.status, 200); return response.json();
  };
  const register = async () => {
    const device = await pair();
    assert.equal((await request('device', { fcmToken: 'synthetic-device-token-1234567890', listings: true, chains: true }, device.token)).status, 200);
    return device;
  };
  return { storage, env, now, request, pair, register };
}

test('wallet notices require explicit capable-app registration and stay independent of listing and chain subscriptions', async () => {
  const f = await fixture(), device = await f.register();
  const message = { sourceId: 'wallet-1', sourceGroup: 'upbit-wallets', kind: 'wallet', text: '[업비트 즉시 입출금 중단 공지]\nAAA · 업비트 내부시총 약 5.7억원', at: f.now, expiresAt: f.now + 600000 };
  captureNativeAlert(f.storage, message);
  assert.equal((await (await f.request('history', undefined, device.token)).json()).alerts.length, 0, 'old app cannot consume unsupported pushes');
  assert.equal((await f.request('device', { fcmToken: 'synthetic-device-token-1234567890', listings: false, chains: false, wallets: true }, device.token)).status, 200);
  assert.equal((await f.storage.get('chain-alert-config-v1')).nativeEnabled, true);
  captureNativeAlert(f.storage, message);
  const fresh = await (await f.request('history?fresh=1', undefined, device.token)).json();
  assert.equal(fresh.alerts.length, 1); assert.equal(fresh.alerts[0].kind, 'wallet');
  await f.request('device', { fcmToken: 'synthetic-device-token-1234567890', listings: false, chains: false, wallets: false }, device.token);
  assert.equal((await (await f.request('history?fresh=1', undefined, device.token)).json()).alerts.length, 0);
  assert.equal(f.storage.sql.exec('SELECT COUNT(*) AS count FROM native_deliveries_v1 WHERE sent_at = 0').toArray()[0].count, 0);
  assert.equal((await f.storage.get('chain-alert-config-v1')).nativeEnabled, false);
  assert.throws(() => captureNativeAlert(f.storage, { ...message, kind: 'untrusted' }), /native_kind_invalid/);
});

test('a rolled-back subscription-column migration repairs itself without resetting existing paired devices', async () => {
  const f = await fixture(), device = await f.register();
  f.storage.sql.exec('ALTER TABLE native_devices_v1 DROP COLUMN wallets');
  captureNativeAlert(f.storage, { sourceId: 'wallet-after-rollback', sourceGroup: 'upbit-wallets', kind: 'wallet', text: 'synthetic wallet fixture', at: f.now, expiresAt: f.now + 600000 });
  assert.ok(f.storage.sql.exec('PRAGMA table_info(native_devices_v1)').toArray().some(column => column.name === 'wallets'));
  assert.equal((await f.request('status', undefined, device.token)).status, 200);
  assert.equal((await (await f.request('status', undefined, device.token)).json()).wallets, false);
});

test('withdrawal-only wallet notices cannot be captured, replayed by fresh recovery, or sent from an older queue', async () => {
  const f = await fixture(), device = await f.register();
  await f.request('device', { fcmToken: 'synthetic-device-token-1234567890', listings: false, chains: false, wallets: true }, device.token);
  const text = '[업비트 즉시 출금 중단 공지]\n출금만 중단되는 가상 검증 자료';
  captureNativeAlert(f.storage, { sourceId: 'withdrawal-new', sourceGroup: 'upbit-wallets', kind: 'wallet', text, at: f.now, expiresAt: f.now + 600000 });
  assert.equal(f.storage.sql.exec('SELECT COUNT(*) AS count FROM native_alerts_v1').toArray()[0].count, 0);
  const id = crypto.randomUUID();
  f.storage.sql.exec('INSERT INTO native_alerts_v1(id,source_id,source_group,kind,text,at,expires_at) VALUES (?,?,?,?,?,?,?)', id, 'withdrawal-old', 'upbit-wallets', 'wallet', text, f.now, f.now + 600000);
  f.storage.sql.exec('INSERT INTO native_deliveries_v1(alert_id,device_id,next_at) VALUES (?,?,0)', id, device.deviceId);
  assert.equal((await (await f.request('history?fresh=1', undefined, device.token)).json()).alerts.length, 0);
  await flushNativeAlerts(f.storage, f.env, async () => { throw new Error('withdrawal-only must not reach Google'); }, f.now);
  assert.equal(f.storage.sql.exec('SELECT sent_at FROM native_deliveries_v1 WHERE alert_id = ?', id).toArray()[0].sent_at, -1);
  assert.equal((await (await f.request('history', undefined, device.token)).json()).alerts.length, 1, 'ordinary history is preserved');
});

test('Firebase credentials stay encrypted; mismatched projects, packages and arbitrary token endpoints are rejected', async () => {
  const f = await fixture();
  const stored = JSON.stringify([...f.storage.data.values()]);
  assert.equal(stored.includes(pem), false); assert.equal(stored.includes(account.client_email), false);
  const status = await nativeAdminStatus(f.storage);
  assert.equal(status.configured, true); assert.equal(status.packageName, 'live.blockscope.alerts');
  assert.equal(JSON.stringify(status).includes('private_key'), false);
  await assert.rejects(() => manageNativeAlerts(f.storage, f.env, 'configure', { googleServices: firebase, serviceAccount: { ...account, token_uri: 'https://attacker.example/token' } }), /native_configuration_invalid/);
  await assert.rejects(() => manageNativeAlerts(f.storage, f.env, 'configure', { googleServices: firebase, serviceAccount: { ...account, project_id: 'other-project' } }), /native_configuration_invalid/);
});

test('one-time pairing is atomic, device credentials are hashed and revoked devices lose every native endpoint', async () => {
  const f = await fixture(), code = await manageNativeAlerts(f.storage, f.env, 'pair', {}, f.now);
  const results = await Promise.all([f.request('pair', { code: code.pairCode, name: 'S23' }), f.request('pair', { code: code.pairCode, name: 'Duplicate' })]);
  assert.deepEqual(results.map(row => row.status).sort(), [200, 400]);
  const device = await results.find(row => row.status === 200).json();
  assert.ok(device.token.startsWith('native_')); assert.equal(device.firebase.projectId, 'test-alerts');
  assert.equal(JSON.stringify([...f.storage.data.values()]).includes(code.pairCode), false);
  assert.equal(JSON.stringify(f.storage.sql.exec('SELECT * FROM native_devices_v1').toArray()).includes(device.token.split('_').at(-1)), false);
  assert.equal((await f.request('status')).status, 401);
  assert.equal((await f.request('status', undefined, device.token)).status, 200);
  await manageNativeAlerts(f.storage, f.env, 'revoke', { deviceId: device.deviceId }, f.now);
  for (const action of ['status', 'history', 'update', 'apk']) assert.equal((await f.request(action, undefined, device.token)).status, 401);
});

test('APK and version metadata require device authentication before touching private release storage', async () => {
  const f = await fixture(); let reads = 0;
  f.env.BOARD_MEDIA_BUCKET = { get: async () => { reads++; return null; } };
  for (const action of ['update', 'apk']) assert.equal((await f.request(action)).status, 401);
  assert.equal(reads, 0);
  const device = await f.pair();
  assert.deepEqual(await (await f.request('update', undefined, device.token)).json(), { available: false });
  assert.equal(reads, 1);
});

test('pairing expires and failed guesses share an atomic short cooldown without recording raw IPs', async () => {
  const f = await fixture(), code = await manageNativeAlerts(f.storage, f.env, 'pair', {}, f.now);
  assert.equal((await f.request('pair', { code: code.pairCode, name: 'S23' }, '', f.now + 600001)).status, 400);
  const responses = await Promise.all(Array.from({ length: 12 }, () => f.request('pair', { code: 'a'.repeat(32), name: 'S23' }, '', f.now + 700000)));
  assert.equal(responses.filter(row => row.status === 429).length, 4);
  assert.equal(JSON.stringify([...f.storage.data.keys()]).includes('synthetic-device'), false);
});

test('capture only targets paired subscribed devices, preserves the exact prepared text and deduplicates every message', async () => {
  const f = await fixture(), device = await f.register();
  const row = { sourceId: 'actual-prepared-notice', sourceGroup: 'upbit-listings', kind: 'listing', text: 'GUN/KRW | 바이낸스(USDT) | 시총 약 100억원', at: f.now, expiresAt: f.now + 600000 };
  captureNativeAlert(f.storage, row); captureNativeAlert(f.storage, row);
  let history = await (await f.request('history', undefined, device.token)).json();
  assert.equal(history.alerts.length, 1); assert.equal(history.alerts[0].text, row.text);
  assert.equal(JSON.stringify(history).includes('source_id'), false);
  await f.request('device', { fcmToken: 'synthetic-device-token-1234567890', listings: false, chains: true }, device.token);
  captureNativeAlert(f.storage, { ...row, sourceId: 'not-subscribed' });
  history = await (await f.request('history', undefined, device.token)).json(); assert.equal(history.alerts.length, 1);
  assert.equal(JSON.stringify(f.storage.sql.exec('SELECT fcm_json FROM native_devices_v1').toArray()).includes('synthetic-device-token'), false);
});

test('fresh recovery preserves exact expiry, subscriptions and same-timestamp pagination without claiming FCM receipts', async () => {
  const f = await fixture(), device = await f.register();
  for (let i = 0; i < 61; i++) captureNativeAlert(f.storage, { sourceId: 'batch-' + i, sourceGroup: 'upbit-listings', kind: 'listing', text: 'GUN/KRW', at: f.now, expiresAt: f.now + 600000 });
  captureNativeAlert(f.storage, { sourceId: 'old', sourceGroup: 'upbit-listings', kind: 'listing', text: 'expired', at: f.now, expiresAt: f.now - 1 });
  const first = await (await f.request('history?fresh=1', undefined, device.token)).json();
  assert.equal(first.alerts.length, 50); assert.equal(first.alerts[0].expiresAt, f.now + 600000);
  const second = await (await f.request('history?fresh=1&before=' + first.nextBefore + '&beforeId=' + first.nextBeforeId, undefined, device.token)).json();
  assert.equal(second.alerts.length, 11); assert.equal(new Set([...first.alerts, ...second.alerts].map(r => r.id)).size, 61);
  assert.equal((await nativeDeliveryHealth(f.storage)).received, 0);
  await f.request('device', { fcmToken: 'synthetic-device-token-1234567890', listings: false, chains: true }, device.token);
  assert.equal((await (await f.request('history?fresh=1', undefined, device.token)).json()).alerts.length, 0);
});

test('Google acceptance cannot make a recovered chain eligible for history recovery', async () => {
  const f = await fixture(), device = await f.register();
  captureNativeAlert(f.storage, { sourceId: 'accepted-halt', sourceGroup: 'config:ethereum', kind: 'chain', text: 'halt', at: f.now, expiresAt: f.now + 3600000 });
  await flushNativeAlerts(f.storage, f.env, async url => url === 'https://oauth2.googleapis.com/token'
    ? Response.json({ access_token: 'synthetic', expires_in: 3600 }) : Response.json({ name: 'accepted' }), f.now);
  assert.deepEqual(pendingNativeChains(f.storage, 'config', f.now), ['ethereum']);
  cancelNativeGroup(f.storage, 'config:ethereum', f.now);
  assert.deepEqual(pendingNativeChains(f.storage, 'config', f.now), []);
  assert.equal((await (await f.request('history?fresh=1', undefined, device.token)).json()).alerts.length, 0);
  const history = await (await f.request('history', undefined, device.token)).json();
  assert.equal(history.alerts.length, 1); assert.equal(history.alerts[0].expiresAt, f.now);
});

test('valuation policy changes pause chain pushes and fresh recovery while listings stay independent', async () => {
  for (const change of [{ alertFormatVersion: 7 }, { exposureRevision: 'changed', appliedExposureRevision: '' }]) {
    const f = await fixture(), device = await f.register();
    captureNativeAlert(f.storage, { sourceId: 'old-chain', sourceGroup: 'config:ethereum', kind: 'chain', text: 'old quantity', at: f.now, expiresAt: f.now + 3600000 });
    captureNativeAlert(f.storage, { sourceId: 'listing', sourceGroup: 'upbit-listings', kind: 'listing', text: 'prepared listing', at: f.now, expiresAt: f.now + 600000 });
    const config = await f.storage.get('chain-alert-config-v1');
    await f.storage.put('chain-alert-config-v1', { ...config, ...change });
    const kinds = [];
    await flushNativeAlerts(f.storage, f.env, async (url, options) => url === 'https://oauth2.googleapis.com/token'
      ? Response.json({ access_token: 'synthetic', expires_in: 3600 })
      : (kinds.push(JSON.parse(options.body).message.data.kind), Response.json({ name: 'accepted' })), f.now);
    assert.deepEqual(kinds, ['listing']);
    const fresh = await (await f.request('history?fresh=1', undefined, device.token)).json();
    assert.deepEqual(fresh.alerts.map(row => row.kind), ['listing']);
    assert.equal((await (await f.request('history', undefined, device.token)).json()).alerts.length, 2, 'historical records are not silently erased');
  }
});

test('a quantity change after native work is claimed is checked again before the FCM request', async () => {
  const f = await fixture(); await f.register();
  captureNativeAlert(f.storage, { sourceId: 'race-chain', sourceGroup: 'config:ethereum', kind: 'chain', text: 'old quantity', at: f.now, expiresAt: f.now + 3600000 });
  const get = f.storage.get.bind(f.storage); let reads = 0, sends = 0;
  f.storage.get = async key => {
    const value = await get(key);
    if (key === 'chain-alert-config-v1' && ++reads === 2) {
      const changed = { ...value, exposureRevision: 'changed-during-claim' }; await f.storage.put(key, changed); return changed;
    }
    return value;
  };
  await flushNativeAlerts(f.storage, f.env, async url => url === 'https://oauth2.googleapis.com/token'
    ? Response.json({ access_token: 'synthetic', expires_in: 3600 }) : (sends++, Response.json({ name: 'unexpected' })), f.now);
  assert.equal(sends, 0); assert.equal(reads, 2);
});

test('a rejected Google access token is evicted before the bounded delivery retry', async () => {
  const f = await fixture(); await f.register(); let oauth = 0, sends = 0;
  captureNativeAlert(f.storage, { sourceId: 'auth-repair', sourceGroup: 'upbit-listings', kind: 'listing', text: 'GUN/KRW', at: f.now, expiresAt: f.now + 600000 });
  const fetcher = async (url, options) => {
    if (url === 'https://oauth2.googleapis.com/token') return Response.json({ access_token: 'google-' + (++oauth), expires_in: 3600 });
    sends++; assert.equal(options.headers.Authorization, 'Bearer google-' + oauth);
    return sends === 1 ? Response.json({ error: {} }, { status: 401 }) : Response.json({ name: 'accepted' });
  };
  await flushNativeAlerts(f.storage, f.env, fetcher, f.now); assert.equal(oauth, 1); assert.equal(sends, 1);
  await flushNativeAlerts(f.storage, f.env, fetcher, f.now + 1000); assert.equal(sends, 1);
  await flushNativeAlerts(f.storage, f.env, fetcher, f.now + 60001); assert.equal(oauth, 2); assert.equal(sends, 2);
});

test('FCM delivery authenticates only with Google, targets the registered package, caches OAuth and concurrent flushes cannot send a row twice', async () => {
  const f = await fixture(); await f.register(); let oauth = 0, sends = 0;
  const fetcher = async (url, options) => {
    assert.equal(options.redirect, 'manual');
    if (url === 'https://oauth2.googleapis.com/token') {
      oauth++; const form = new URLSearchParams(options.body), parts = form.get('assertion').split('.');
      const claims = JSON.parse(Buffer.from(parts[1], 'base64url')); assert.equal(claims.aud, url); assert.equal(claims.scope, 'https://www.googleapis.com/auth/firebase.messaging');
      assert.equal(await crypto.subtle.verify('RSASSA-PKCS1-v1_5', keys.publicKey, Buffer.from(parts[2], 'base64url'), new TextEncoder().encode(parts[0] + '.' + parts[1])), true);
      return Response.json({ access_token: 'synthetic-google-token', expires_in: 3600 });
    }
    assert.equal(url, 'https://fcm.googleapis.com/v1/projects/test-alerts/messages:send'); sends++;
    const message = JSON.parse(options.body).message;
    assert.equal(message.token, 'synthetic-device-token-1234567890'); assert.equal(message.android.priority, 'high'); assert.equal(message.android.restricted_package_name, 'live.blockscope.alerts');
    assert.equal(message.data.text, 'prepared text'); assert.ok(message.data.id);
    assert.ok(Number(message.data.sentAt) > 0);
    return Response.json({ name: 'projects/test-alerts/messages/synthetic' });
  };
  let warming;
  await flushNativeAlerts(f.storage, f.env, fetcher, f.now, task => { warming = task; });
  await warming;
  assert.equal(oauth, 1); assert.equal(sends, 0);
  await flushNativeAlerts(f.storage, f.env, fetcher, f.now + 60000, () => assert.fail('unexpected refresh'));
  assert.equal(oauth, 1);
  captureNativeAlert(f.storage, { sourceId: 'one', sourceGroup: 'upbit-listings', kind: 'listing', text: 'prepared text', at: f.now, expiresAt: f.now + 600000 });
  await Promise.all([flushNativeAlerts(f.storage, f.env, fetcher, f.now), flushNativeAlerts(f.storage, f.env, fetcher, f.now)]);
  assert.equal(sends, 1);
  const previousOauth = oauth;
  captureNativeAlert(f.storage, { sourceId: 'two', sourceGroup: 'upbit-listings', kind: 'listing', text: 'prepared text', at: f.now, expiresAt: f.now + 600000 });
  await flushNativeAlerts(f.storage, f.env, fetcher, f.now);
  assert.equal(sends, 2); assert.equal(oauth, previousOauth);
});

test('transient push failure retries independently; expired or recovered incidents never become late alerts', async () => {
  const f = await fixture(); await f.register(); let sends = 0;
  const fetcher = async url => url === 'https://oauth2.googleapis.com/token' ? Response.json({ access_token: 'synthetic', expires_in: 3600 })
    : (sends++, Response.json({ error: {} }, { status: 503, headers: { 'Retry-After': '120' } }));
  captureNativeAlert(f.storage, { sourceId: 'halt', sourceGroup: 'config:ethereum', kind: 'chain', text: 'halt', at: f.now, expiresAt: f.now + 3600000 });
  await flushNativeAlerts(f.storage, f.env, fetcher, f.now); assert.equal(sends, 1);
  await flushNativeAlerts(f.storage, f.env, fetcher, f.now + 60000); assert.equal(sends, 1);
  assert.deepEqual(pendingNativeChains(f.storage, 'config'), ['ethereum']); cancelNativeGroup(f.storage, 'config:ethereum');
  await flushNativeAlerts(f.storage, f.env, fetcher, f.now + 120001); assert.equal(sends, 1);
  captureNativeAlert(f.storage, { sourceId: 'expired', sourceGroup: 'upbit-listings', kind: 'listing', text: 'expired', at: f.now, expiresAt: f.now - 1 });
  await flushNativeAlerts(f.storage, f.env, fetcher, f.now); assert.equal(sends, 1);
});

test('a rolled-back derived schema can be recreated without restarting the main monitoring instance', async () => {
  const f = new Storage();
  await assert.rejects(() => f.transaction(async () => { ensureNativeTables(f); throw new Error('rollback'); }), /rollback/);
  assert.deepEqual(await nativeAdminStatus(f), { configured: false, packageName: 'live.blockscope.alerts', projectId: '', devices: [], pending: 0,
    delivery: { configured: false, pairedDevices: 0, registeredDevices: 0, received: 0, lastReceivedAt: 0, accepted: 0, pending: 0, lastAcceptedAt: 0, lastTest: null, errors: [] } });
});

test('push diagnostics distinguish pairing, registration and Google acceptance without leaking device credentials', async () => {
  const f = await fixture(), device = await f.pair();
  let health = await nativeDeliveryHealth(f.storage, f.now);
  assert.equal(health.pairedDevices, 1); assert.equal(health.registeredDevices, 0);
  assert.equal((await nativeAdminStatus(f.storage)).devices[0].pushRegistered, false);
  await f.request('device', { fcmToken: 'synthetic-device-token-1234567890', listings: true, chains: true }, device.token);
  await manageNativeAlerts(f.storage, f.env, 'test', {}, f.now);
  health = await nativeDeliveryHealth(f.storage, f.now);
  assert.deepEqual(health.lastTest, { at: f.now, recipients: 1, accepted: 0, pending: 1, received: 0 });
  const fetcher = async url => url === 'https://oauth2.googleapis.com/token' ? Response.json({ access_token: 'synthetic', expires_in: 3600 }) : Response.json({ name: 'accepted-by-google' });
  await flushNativeAlerts(f.storage, f.env, fetcher, f.now);
  health = await nativeDeliveryHealth(f.storage, f.now);
  assert.equal(health.accepted, 1); assert.equal(health.lastAcceptedAt, f.now); assert.equal(health.lastTest.accepted, 1); assert.equal(health.lastTest.pending, 0);
  assert.equal(JSON.stringify(health).includes(device.token), false);
  assert.equal(JSON.stringify(health).includes('Galaxy'), false); assert.equal(JSON.stringify(health).includes(device.deviceId), false);
});

test('push receipts require the assigned device, are idempotent and never turn a history read into proof of push delivery', async () => {
  const f = await fixture(), device = await f.register(), other = await f.pair();
  await manageNativeAlerts(f.storage, f.env, 'test', {}, f.now);
  const history = await (await f.request('history', undefined, device.token)).json();
  const id = history.alerts[0].id;
  assert.equal((await nativeDeliveryHealth(f.storage)).received, 0);
  assert.equal((await f.request('receipt', { id })).status, 401);
  assert.equal((await f.request('receipt', { id }, other.token)).status, 400);
  assert.equal((await f.request('receipt', { id: crypto.randomUUID() }, device.token)).status, 400);
  for (let i = 0; i < 2; i++) assert.equal((await f.request('receipt', { id }, device.token, f.now + i)).status, 200);
  const health = await nativeDeliveryHealth(f.storage, f.now);
  assert.equal(health.received, 1); assert.equal(health.lastReceivedAt, f.now); assert.equal(health.lastTest.received, 1);
  await manageNativeAlerts(f.storage, f.env, 'revoke', { deviceId: device.deviceId });
  assert.equal((await f.request('receipt', { id }, device.token)).status, 401);
  await flushNativeAlerts(f.storage, f.env, async () => { throw Error('Expired receipts must not trigger sends'); }, f.now + 31 * 86400000);
  assert.equal((await nativeDeliveryHealth(f.storage)).received, 0);
});

test('FCM failures retain actionable safe diagnostics across routine device registrations', async () => {
  for (const [status, detail, expected] of [[403, { reason: 'SERVICE_DISABLED' }, 'native_google_api_disabled'], [403, { errorCode: 'SENDER_ID_MISMATCH' }, 'native_sender_mismatch'], [403, {}, 'native_google_permission_denied'], [400, {}, 'native_push_invalid']]) {
    const f = await fixture(), device = await f.register();
    await manageNativeAlerts(f.storage, f.env, 'test', {}, f.now);
    await flushNativeAlerts(f.storage, f.env, async url => url === 'https://oauth2.googleapis.com/token' ? Response.json({ access_token: 'synthetic', expires_in: 3600 }) : Response.json({ error: { message: 'do not persist arbitrary provider messages', details: [detail] } }, { status }), f.now);
    await f.request('device', { fcmToken: 'synthetic-device-token-1234567890', listings: true, chains: true }, device.token);
    assert.equal((await f.request('status', undefined, device.token)).status, 200);
    assert.equal((await (await f.request('status', undefined, device.token)).json()).error, expected);
    assert.deepEqual((await nativeDeliveryHealth(f.storage, f.now)).errors, [{ code: expected, count: 1 }]);
    assert.equal(JSON.stringify(await nativeAdminStatus(f.storage)).includes('arbitrary provider'), false);
  }
});
