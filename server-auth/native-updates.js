export const NATIVE_RELEASE_LIMIT = 20 * 1024 * 1024;
const RELEASE_PREFIX = 'native-app-releases/';
const RELEASE_MANIFEST = RELEASE_PREFIX + 'current.json';
const RELEASE_CERTIFICATE = '56b6fa9e25d851aa89b320eb9f02fdf8126a37b6bdd46e2bf52a32400b62fdd8';
const releaseJson = (value, status = 200) => new Response(JSON.stringify(value), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });
export function nativeReleasePublisherAllowed(claims, repository) {
  return claims.repository === repository && claims.ref === 'refs/heads/main'
    && ['push', 'workflow_dispatch'].includes(claims.event_name)
    && claims.workflow_ref === repository + '/.github/workflows/android-alerts.yml@refs/heads/main';
}
function validRelease(value) {
  return value?.packageName === 'live.blockscope.alerts' && Number.isSafeInteger(value.versionCode) && value.versionCode > 0 && value.versionCode <= 2100000000
    && /^\d+\.\d+\.\d+(?:[-.][A-Za-z0-9]+)*$/.test(value.versionName || '') && value.versionName.length <= 60
    && /^[a-f0-9]{64}$/.test(value.sha256 || '') && value.certificateSha256 === RELEASE_CERTIFICATE
    && Number.isSafeInteger(value.size) && value.size >= 1024 && value.size <= NATIVE_RELEASE_LIMIT;
}
async function readRelease(bucket) {
  const object = await bucket.get(RELEASE_MANIFEST);
  if (!object) return { object: null, value: null };
  if (object.size > 16384) throw new Error('native_release_invalid');
  const value = await object.json();
  if (!validRelease(value)) throw new Error('native_release_invalid');
  return { object, value };
}
export async function publishNativeRelease(env, headers, bytes, now = Date.now()) {
  if (!env.BOARD_MEDIA_BUCKET) return releaseJson({ error: 'native_release_storage_unavailable' }, 503);
  const release = { packageName: 'live.blockscope.alerts', versionCode: Number(headers.get('X-App-Version-Code')),
    versionName: headers.get('X-App-Version-Name'), sha256: headers.get('X-App-Sha256'), certificateSha256: headers.get('X-App-Certificate-Sha256'),
    size: bytes?.byteLength || 0, publishedAt: now };
  if (!validRelease(release) || bytes[0] !== 0x50 || bytes[1] !== 0x4b) return releaseJson({ error: 'native_release_invalid' }, 400);
  const hash = [...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))].map(n => n.toString(16).padStart(2, '0')).join('');
  if (hash !== release.sha256) return releaseJson({ error: 'native_release_checksum' }, 400);
  try {
    const bucket = env.BOARD_MEDIA_BUCKET, current = await readRelease(bucket);
    if (current.value && release.versionCode <= current.value.versionCode) {
      if (release.versionCode === current.value.versionCode && release.sha256 === current.value.sha256) return releaseJson({ ok: true, retained: true, versionCode: current.value.versionCode });
      return releaseJson({ error: 'native_release_not_newer', versionCode: current.value.versionCode }, 409);
    }
    await bucket.put(RELEASE_PREFIX + release.versionCode + '/' + hash + '.apk', bytes, { sha256: hash, httpMetadata: { contentType: 'application/vnd.android.package-archive' } });
    const saved = await bucket.put(RELEASE_MANIFEST, JSON.stringify(release), { httpMetadata: { contentType: 'application/json' },
      onlyIf: current.object ? { etagMatches: current.object.etag } : { etagDoesNotMatch: '*' } });
    if (!saved) return releaseJson({ error: 'native_release_changed' }, 409);
    return releaseJson({ ok: true, versionCode: release.versionCode, sha256: hash });
  } catch { return releaseJson({ error: 'native_release_storage_unavailable' }, 503); }
}
export async function nativeUpdateResponse(env, request) {
  if (request.method !== 'GET') return releaseJson({ error: 'not_found' }, 404);
  if (!env.BOARD_MEDIA_BUCKET) return releaseJson({ error: 'native_release_storage_unavailable' }, 503);
  try {
    const { value } = await readRelease(env.BOARD_MEDIA_BUCKET), url = new URL(request.url);
    if (url.pathname.endsWith('/update')) return releaseJson(value ? { available: true, ...value } : { available: false });
    if (!value || url.searchParams.get('version') !== String(value.versionCode) || url.searchParams.get('sha256') !== value.sha256) return releaseJson({ error: 'native_release_changed' }, 409);
    const object = await env.BOARD_MEDIA_BUCKET.get(RELEASE_PREFIX + value.versionCode + '/' + value.sha256 + '.apk');
    if (!object || object.size !== value.size) return releaseJson({ error: 'native_release_storage_unavailable' }, 503);
    return new Response(object.body, { headers: { 'Content-Type': 'application/vnd.android.package-archive', 'Content-Length': String(value.size),
      'Content-Disposition': 'attachment; filename="coin-server-watch-' + value.versionName + '.apk"', 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' } });
  } catch { return releaseJson({ error: 'native_release_storage_unavailable' }, 503); }
}
