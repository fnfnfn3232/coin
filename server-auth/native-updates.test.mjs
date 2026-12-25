import assert from 'node:assert/strict';
import test from 'node:test';
import { publishNativeRelease, nativeUpdateResponse, nativeReleasePublisherAllowed, NATIVE_RELEASE_LIMIT } from './native-updates.js';

const cert = '56b6fa9e25d851aa89b320eb9f02fdf8126a37b6bdd46e2bf52a32400b62fdd8';
class Bucket {
  objects = new Map(); writes = [];
  async get(key) {
    const row = this.objects.get(key); if (!row) return null;
    return { size: row.bytes.length, etag: row.etag, json: async () => JSON.parse(new TextDecoder().decode(row.bytes)), body: new Response(row.bytes).body };
  }
  async put(key, value, options = {}) {
    const old = this.objects.get(key);
    if (options.onlyIf?.etagMatches && options.onlyIf.etagMatches !== old?.etag) return null;
    if (options.onlyIf?.etagDoesNotMatch === '*' && old) return null;
    const bytes = typeof value === 'string' ? new TextEncoder().encode(value) : new Uint8Array(value);
    const row = { bytes, etag: crypto.randomUUID() }; this.objects.set(key, row); this.writes.push(key); return row;
  }
}
async function upload(env, version = 3, extra = {}) {
  const bytes = new Uint8Array(1024); bytes[0] = 0x50; bytes[1] = 0x4b; bytes[2] = version;
  const hash = Buffer.from(await crypto.subtle.digest('SHA-256', bytes)).toString('hex');
  const headers = new Headers({ 'X-App-Version-Code': String(version), 'X-App-Version-Name': '1.0.' + version, 'X-App-Sha256': hash, 'X-App-Certificate-Sha256': cert, ...extra });
  return { response: await publishNativeRelease(env, headers, bytes), hash };
}
test('only the existing main-branch Android workflow can publish private native releases', () => {
  const claims = { repository: 'fnfnfn3232/coin', ref: 'refs/heads/main', event_name: 'push', workflow_ref: 'fnfnfn3232/coin/.github/workflows/android-alerts.yml@refs/heads/main' };
  assert.equal(nativeReleasePublisherAllowed(claims, claims.repository), true);
  for (const changes of [{ event_name: 'pull_request' }, { repository: 'other/coin' }, { ref: 'refs/heads/other' }, { workflow_ref: 'fnfnfn3232/coin/.github/workflows/notification-check.yml@refs/heads/main' }]) assert.equal(nativeReleasePublisherAllowed({ ...claims, ...changes }, claims.repository), false);
});
test('release publication verifies bounded content and signer pin, never rolls back and streams only the current exact APK', async () => {
  const env = { BOARD_MEDIA_BUCKET: new Bucket() };
  assert.deepEqual(await (await nativeUpdateResponse(env, new Request('https://worker/api/native-alerts/update'))).json(), { available: false });
  assert.equal((await upload(env, 3, { 'X-App-Sha256': '0'.repeat(64) })).response.status, 400);
  assert.equal((await upload(env, 3, { 'X-App-Certificate-Sha256': '0'.repeat(64) })).response.status, 400);
  assert.equal(env.BOARD_MEDIA_BUCKET.writes.length, 0);
  const first = await upload(env); assert.equal(first.response.status, 200);
  assert.equal((await upload(env)).response.status, 200);
  assert.equal((await upload(env, 2)).response.status, 409);
  const info = await (await nativeUpdateResponse(env, new Request('https://worker/api/native-alerts/update'))).json();
  assert.equal(info.versionCode, 3); assert.equal(info.sha256, first.hash); assert.equal(info.packageName, 'live.blockscope.alerts');
  assert.equal((await nativeUpdateResponse(env, new Request('https://worker/api/native-alerts/apk?version=3&sha256=wrong'))).status, 409);
  const apk = await nativeUpdateResponse(env, new Request('https://worker/api/native-alerts/apk?version=3&sha256=' + first.hash));
  assert.equal(apk.headers.get('Cache-Control'), 'private, no-store'); assert.equal((await apk.arrayBuffer()).byteLength, 1024);
  await upload(env, 4);
  assert.equal((await nativeUpdateResponse(env, new Request('https://worker/api/native-alerts/apk?version=3&sha256=' + first.hash))).status, 409);
  assert.equal(NATIVE_RELEASE_LIMIT, 20 * 1024 * 1024);
});
test('a concurrent publication cannot overwrite a newer manifest and unavailable storage fails closed', async () => {
  const bucket = new Bucket(), env = { BOARD_MEDIA_BUCKET: bucket };
  const get = bucket.get.bind(bucket); let readers = 0, release;
  const gate = new Promise(resolve => { release = resolve; });
  bucket.get = async key => { const row = await get(key); if (key.endsWith('/current.json') && readers < 2) { readers++; if (readers === 2) release(); await gate; } return row; };
  const results = await Promise.all([upload(env, 3), upload(env, 4)]);
  assert.equal(results.filter(row => row.response.status === 200).length, 1);
  assert.equal(results.filter(row => row.response.status === 409).length, 1);
  assert.equal((await nativeUpdateResponse({}, new Request('https://worker/api/native-alerts/update'))).status, 503);
});
