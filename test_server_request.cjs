const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const vm = require('node:vm');
const { test } = require('node:test');

const html = fs.readFileSync(path.join(__dirname, 'index.html'), 'utf8');
const start = html.indexOf('      const storeLimitMessage =');
const end = html.indexOf('      async function hydrateProtectedBoardMedia(', start);
assert.ok(start >= 0 && end > start);

test('authenticated requests bound body reads, preserve auth errors and clear timers', { timeout: 15000 }, async () => {
  const requests = [];
  const server = http.createServer((request, response) => {
    requests.push({ url: request.url, authorization: request.headers.authorization });
    response.writeHead(request.url.includes('error') ? 401 : 200, { 'Content-Type': 'application/json' });
    if (request.url.includes('hang')) {
      response.write('{"unfinished":');
    } else {
      response.end(JSON.stringify(request.url.includes('error') ? { error: 'auth_required' } : { ok: true }));
    }
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const timers = new Set();
  let expired = 0, synced = 0;
  const context = vm.createContext({
    AbortController, fetch, URL,
    SERVER_AUTH_API_BASE: `http://127.0.0.1:${server.address().port}`,
    siteAuthConfirmed: true,
    getServerAuthToken: () => 'fixture-token',
    handleServerAuthExpired: () => expired++,
    syncServerSession: () => synced++,
    window: {
      setTimeout(callback, delay) {
        const timer = setTimeout(callback, delay);
        timers.add(timer);
        return timer;
      },
      clearTimeout(timer) { clearTimeout(timer); timers.delete(timer); },
    },
  });
  vm.runInContext(html.slice(start, end), context);
  try {
    for (const helper of ['fetchServerAuth', 'fetchServerAuthBlob']) {
      for (const route of ['/hang', '/error-hang']) {
        await assert.rejects(context[helper](route, { timeoutMs: 1000 }), error => error.name === 'AbortError');
        assert.equal(timers.size, 0, 'timeout survives headers but is cleaned after body failure');
      }
      await assert.rejects(context[helper]('/error'), error => error.status === 401 && error.message === 'auth_required');
      assert.equal(timers.size, 0);
    }
    const payload = await context.fetchServerAuth('/ok');
    assert.equal(payload.ok, true);
    const blob = await context.fetchServerAuthBlob('/ok');
    assert.equal(await blob.text(), '{"ok":true}');
    assert.equal(expired, 2, 'only actual auth errors expire the session');
    assert.equal(synced, 1);
    assert.equal(timers.size, 0);
    assert.ok(requests.every(request => request.authorization === 'Bearer fixture-token'));
  } finally {
    for (const timer of timers) clearTimeout(timer);
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
  }
});
