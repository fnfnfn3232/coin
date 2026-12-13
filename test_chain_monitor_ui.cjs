const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright');

async function main() {
  const root = __dirname, html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
  const snapshot = require('./test_market_fixture.cjs')();
  const now = Date.now(), errors = [], calls = [];
  let payload = { version: 2, checkedAt: now, stale: false, coverage: { responding: 2, total: 3, configured: 2 }, rows: [
    { id: 'upbit:CFX:espace', exchange: 'upbit', symbol: 'CFX', name: '콘플럭스', network: 'Conflux eSpace', scope: 'supported',
      blockState: 'halt_suspected', directConfigured: true, blockAt: now - 19 * 3600000, height: 16223547, source: 'rpc', samples: 2, sourceCheckedAt: now, wallet: 'paused', walletAt: now },
    { id: 'bithumb:CFX:core', exchange: 'bithumb', symbol: 'CFX', name: '콘플럭스', network: 'Conflux Core Space', scope: 'related',
      blockState: 'normal', directConfigured: true, blockAt: null, progressAt: now - 1000, height: 16223548, source: 'rpc', samples: 2, sourceCheckedAt: now, wallet: 'unknown' },
    { id: 'upbit:ETH', exchange: 'upbit', symbol: 'ETH', name: '이더리움', network: 'Ethereum', scope: 'supported',
      blockState: 'normal', directConfigured: false, monitorReason: '공개 메인넷 조회기 추가 검증 필요', blockAt: now - 1000, height: 26000000, source: 'upbit', samples: 1, sourceCheckedAt: now, wallet: 'working', walletAt: now },
    { id: 'bithumb:NEW', exchange: 'bithumb', symbol: 'NEW', name: '<img src=x onerror=alert(1)>', network: 'Unknown', scope: 'supported',
      blockState: 'unknown', directConfigured: false, monitorReason: '공개 단일 블록 높이가 없는 네트워크', blockAt: null, sourceCheckedAt: 0, wallet: 'unknown' },
  ], events: [{ id: 'e1', kind: 'block', state: 'halt_suspected', at: now - 1000, network: 'Conflux eSpace', targets: [{ exchange: 'upbit', symbol: 'CFX' }], recovered: false }] };
  const browser = await chromium.launch({ headless: true, executablePath: process.env.PLAYWRIGHT_EXECUTABLE_PATH || process.env.CHROME_PATH });
  try {
    const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
    await context.addInitScript(() => { window.WebSocket = class { static OPEN = 1; constructor() { this.readyState = 0; } close() { this.readyState = 3; } send() {} }; });
    await context.route('https://**/*', async route => {
      const url = new URL(route.request().url());
      if (url.hostname === 'fnfnfn3232.github.io') {
        if (url.pathname === '/coin/') return route.fulfill({ body: html, contentType: 'text/html; charset=utf-8' });
        if (url.pathname.endsWith('/data.js')) return route.fulfill({ body: `window.BOARD_DATA=${JSON.stringify(snapshot)};`, contentType: 'text/javascript' });
        const file = path.resolve(root, '.' + url.pathname.replace(/^\/coin/, ''));
        return route.fulfill({ body: file.startsWith(root + path.sep) && fs.existsSync(file) ? fs.readFileSync(file) : '', contentType: file.endsWith('.js') ? 'text/javascript' : 'application/octet-stream' });
      }
      let result = {};
      if (url.pathname === '/api/session') result = { authenticated: true, role: 'member', subject: 'monitor-test', boardReadApproved: true, expiresAt: now + 86400000, token: 'test-session' };
      if (url.pathname === '/api/market-data') result = snapshot;
      if (url.pathname === '/api/chain-monitor') { calls.push(url.pathname); result = payload; }
      if (url.pathname === '/api/news') result = { items: [], total: 0, hasMore: false };
      return route.fulfill({ json: result });
    });
    const page = await context.newPage();
    page.on('pageerror', error => errors.push(error.message));
    await page.goto('https://fnfnfn3232.github.io/coin/');
    await page.waitForFunction(() => siteAuthConfirmed && chainMonitorState.data?.version === 2);
    await page.locator('#resourcesMenuBtn').click();
    await page.locator('[data-resource-view="chainmonitor"]').click();
    await page.waitForSelector('.chain-monitor-table');
    assert.equal(await page.locator('[data-monitor-row]').count(), 1);
    assert.match(await page.locator('.chain-monitor-table').innerText(), /블록 진행 중단 의심/);
    assert.match(await page.locator('.chain-monitor-table').innerText(), /입출금 중단/);
    assert.match(await page.locator('.chain-monitor-title').innerText(), /체인 직접 응답 2\/3/);
    await page.locator('[data-monitor-mode="unconnected"]').click();
    assert.equal(await page.locator('[data-monitor-row]').count(), 2);
    assert.match(await page.locator('.chain-monitor-table').innerText(), /거래소 노드만 확인/);
    assert.match(await page.locator('.chain-monitor-table').innerText(), /공개 단일 블록 높이가 없는 네트워크/);
    await page.locator('[data-monitor-mode="all"]').click();
    assert.equal(await page.locator('[data-monitor-row]').count(), 4);
    assert.equal(await page.locator('.chain-monitor-table img').count(), 0, 'untrusted source names remain text');
    await page.locator('#chainMonitorExchange').selectOption('bithumb');
    assert.equal(await page.locator('[data-monitor-row]').count(), 2);
    await page.locator('#chainMonitorSearch input').fill('CFX');
    await page.locator('#chainMonitorSearch').evaluate(form => form.requestSubmit());
    assert.equal(await page.locator('[data-monitor-row]').count(), 1);
    assert.match(await page.locator('.chain-monitor-table').innerText(), /참고 네트워크/);
    assert.match(await page.locator('.chain-monitor-table').innerText(), /진행 관측/);
    for (const width of [1440, 390, 320]) {
      await page.setViewportSize({ width, height: 900 });
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
      assert.ok(await page.locator('.chain-monitor-table').evaluate(table => table.getBoundingClientRect().width >= 960));
      assert.equal(await page.locator('.chain-monitor-table').evaluate(table => getComputedStyle(table).display), 'table');
      await page.screenshot({ path: path.join(process.env.MONITOR_QA_DIR || require('node:os').tmpdir(), `chain-monitor-${width}.png`) });
    }
    await page.setViewportSize({ width: 1440, height: 1000 });
    await page.locator('#chainMonitorExchange').selectOption('all');
    await page.locator('#chainMonitorSearch input').fill('');
    await page.locator('#chainMonitorSearch').evaluate(form => form.requestSubmit());
    await page.locator('[data-monitor-mode="history"]').click();
    assert.match(await page.locator('.chain-monitor-table').innerText(), /블록 진행 중단 의심/);
    payload = { ...payload, checkedAt: now + 2000, events: [{ ...payload.events[0], id: 'recovered', at: now + 1000, state: 'normal', recovered: true }, ...payload.events] };
    await page.evaluate(async () => { chainMonitorState.checkedAt = 0; await requestChainMonitor(); });
    assert.match(await page.locator('.chain-monitor-table').innerText(), /정상 복구/);
    await page.locator('#marketToggleBtn').click();
    payload = { ...payload, checkedAt: now + 4000, events: [{ ...payload.events[0], id: 'new', at: now + 3000 }, ...payload.events] };
    await page.evaluate(async () => { chainMonitorState.checkedAt = 0; await requestChainMonitor(); });
    assert.equal(await page.locator('#chainMonitorNotice').isVisible(), true);
    await page.locator('#chainMonitorNotice').click();
    assert.equal(await page.evaluate(() => state.viewMode), 'chainmonitor');
    payload = { ...payload, stale: true };
    await page.evaluate(async () => { chainMonitorState.checkedAt = 0; await requestChainMonitor(); });
    await page.locator('[data-monitor-mode="all"]').click();
    assert.doesNotMatch(await page.locator('.chain-monitor-table').innerText(), /블록 진행 정상|입출금 가능/);
    await page.locator('[data-monitor-mode="alerts"]').click();
    assert.match(await page.locator('.chain-monitor-table').innerText(), /마지막 확인: 블록 진행 중단 의심/);
    const before = calls.length;
    await page.evaluate(async () => { clearSiteLoginState(); await requestChainMonitor(true); });
    assert.equal(calls.length, before);
    assert.equal(await page.evaluate(() => chainMonitorState.data), null);
    assert.deepEqual(errors, []);
    console.log('PASS: chain monitor category, KRW exchange filters, source escaping, search, separate chain/wallet states, history, recovery, live notice, stale fail-closed, logout and desktop/mobile layouts');
  } finally { await browser.close(); }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
