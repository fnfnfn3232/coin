import { readFile, stat } from 'node:fs/promises';
import { resolve, basename } from 'node:path';
import { createHash } from 'node:crypto';
import { createOidcTokenProvider } from '../.github/scripts/oidc-token.mjs';

const directory = resolve(process.argv[2] || 'android-release');
const metadata = JSON.parse(await readFile(resolve(directory, 'output-metadata.json'), 'utf8'));
const element = metadata.elements?.find(row => row.outputFile === 'app-release.apk');
if (metadata.applicationId !== 'live.blockscope.alerts' || !element || !Number.isSafeInteger(element.versionCode) || !/^[0-9]+\.[0-9]+\.[0-9]+$/.test(element.versionName || '')) throw Error('invalid_release_metadata');
const file = resolve(directory, basename(element.outputFile)), info = await stat(file);
if (info.size < 1024 || info.size > 20 * 1024 * 1024) throw Error('invalid_release_size');
const bytes = await readFile(file), sha256 = createHash('sha256').update(bytes).digest('hex');
const certificate = (await readFile(resolve(directory, 'certificate.sha256'), 'utf8')).trim();
if (certificate !== '56b6fa9e25d851aa89b320eb9f02fdf8126a37b6bdd46e2bf52a32400b62fdd8') throw Error('unexpected_release_signer');
const token = createOidcTokenProvider({ audience: 'coin-board-auth-market-data' });
for (let attempt = 0; attempt < 12; attempt++) {
  const response = await fetch('https://coin-board-auth.dlatl20000.workers.dev/api/native-release', {
    method: 'POST', redirect: 'manual', signal: AbortSignal.timeout(60000), body: bytes,
    headers: { Authorization: 'Bearer ' + await token(), 'Content-Type': 'application/vnd.android.package-archive',
      'X-App-Version-Code': String(element.versionCode), 'X-App-Version-Name': element.versionName, 'X-App-Sha256': sha256, 'X-App-Certificate-Sha256': certificate },
  });
  const value = await response.json().catch(() => ({}));
  if (response.ok && value.ok) { console.log(JSON.stringify({ published: true, versionCode: value.versionCode, sha256 })); break; }
  if (response.status === 409 && value.error === 'native_release_not_newer') { console.log('Existing equal-or-newer release retained; version codes must increase for updates.'); break; }
  if (attempt === 11 || ![404, 409, 503].includes(response.status)) throw Error('release_publish_http_' + response.status + ':' + (value.error || 'unavailable'));
  await new Promise(resolve => setTimeout(resolve, 15000));
}
