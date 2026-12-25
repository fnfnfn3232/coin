const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright');

async function main() {
  const root = __dirname, html = fs.readFileSync(path.join(root, 'index.html'), 'utf8'), snapshot = require('./test_market_fixture.cjs')();
  const token = '12345678:' + 'x'.repeat(35), password = 'TestAdministrator1', errors = [], calls = [], accessKey = 'A'.repeat(40), secretKey = 'S'.repeat(40);
  let status = { configured: false, connected: false, enabled: false }, ready = false, delayed = false, release;
  let nativeStatus = { configured: false, devices: [], pending: 0 }, nativeCalls = [], nativeDelayed = false, releaseNative;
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
      if (url.pathname === '/api/session') return route.fulfill({ json: { authenticated: true, role: 'admin', subject: 'alert-test', boardReadApproved: true, expiresAt: Date.now() + 86400000, token: 'synthetic-session' } });
      if (url.pathname === '/api/market-data') return route.fulfill({ json: snapshot });
      if (url.pathname === '/api/chain-monitor') return route.fulfill({ json: { version: 2, checkedAt: Date.now(), rows: [], events: [] } });
      if (url.pathname.startsWith('/api/admin/native-alerts/')) {
        const action = url.pathname.split('/').at(-1), body = route.request().postDataJSON();
        assert.equal(body.adminPassword, password); nativeCalls.push(action);
        if (action === 'configure') {
          assert.equal(JSON.parse(body.googleServices).project, 'synthetic'); assert.equal(JSON.parse(body.serviceAccount).private_key, 'synthetic-private-key-not-production');
          nativeStatus = { configured: true, projectId: 'synthetic-project', devices: [], pending: 0 };
        }
        if (action === 'pair') {
          if (nativeDelayed) await new Promise(resolve => { releaseNative = resolve; });
          return route.fulfill({ json: { ...nativeStatus, pairCode: 'a'.repeat(32), pairUntil: Date.now() + 600000 } });
        }
        if (action === 'revoke') nativeStatus.devices = nativeStatus.devices.map(row => ({ ...row, active: row.id !== body.deviceId }));
        return route.fulfill({ json: nativeStatus });
      }
      if (url.pathname.startsWith('/api/admin/chain-alerts/')) {
        const action = url.pathname.split('/').at(-1), body = route.request().postDataJSON();
        assert.equal(body.adminPassword, password); calls.push(action);
        if (action === 'status' && delayed) await new Promise(resolve => { release = resolve; });
        if (action === 'setup') {
          assert.equal(body.botToken, token);
          status = { configured: true, connected: false, enabled: false, botUsername: 'BlockWatchBot', pairUrl: 'https://t.me/BlockWatchBot?start=chain_' + 'a'.repeat(32), pairUntil: Date.now() + 600000 };
        }
        if (action === 'connect') {
          if (!ready) return route.fulfill({ status: 400, json: { error: 'telegram_start_required' } });
          status = { configured: true, connected: true, enabled: true, botUsername: 'BlockWatchBot', pairUrl: '', lastSentAt: Date.now(), pending: 0,
            fastNotices: { upbit: { state: 'key_required' }, upbitPoll: { state: 'polling', intervalMs: 2500, checkedAt: Date.now() },
              bithumb: { state: 'polling', intervalMs: 2000, checkedAt: Date.now() } },
            exchangeNoticeVersion: 4, exchangeSources: Object.fromEntries(['upbit', 'bithumb', 'binance_spot', 'binance_futures', 'binance_tags'].map(source => [source, { checkedAt: Date.now(), error: '' }])) };
        }
        if (action === 'enabled') status = { ...status, enabled: body.enabled };
        if (action === 'upbit-key') {
          assert.equal(body.accessKey, accessKey); assert.equal(body.secretKey, secretKey);
          status = { ...status, upbitKeyConfigured: true, fastNotices: { upbit: { state: 'connected', lastMessageAt: 0, error: '' }, bithumb: { state: 'polling', intervalMs: 2000, checkedAt: Date.now() } } };
        }
        if (action === 'upbit-clear') status = { ...status, upbitKeyConfigured: false, fastNotices: { ...status.fastNotices, upbit: { state: 'key_required', error: '' } } };
        if (action === 'clear') status = { configured: false, connected: false, enabled: false };
        return route.fulfill({ json: status });
      }
      return route.fulfill({ json: url.pathname === '/api/admin/verify' ? { ok: true } : {} });
    });
    const page = await context.newPage(); page.on('pageerror', error => errors.push(error.message));
    await page.goto('https://fnfnfn3232.github.io/coin/');
    await page.waitForFunction(() => siteAuthConfirmed);
    await page.locator('#resourcesMenuBtn').click(); await page.locator('[data-resource-view="chainmonitor"]').click();
    await page.locator('[data-monitor-alert-settings]').click();
    await page.evaluate(() => requestNativeAdmin('test'));
    assert.equal(nativeCalls.length, 0, 'native configuration is not fetched before fresh administrator verification');
    await page.locator('#adminPasswordInput').fill(password); await page.locator('#adminForm button[type="submit"]').click();
    await page.waitForFunction(() => !chainAlertAdminPending && !document.getElementById('adminDashboard').hidden);
    await page.waitForFunction(() => !nativeAdminPending);
    assert.equal(await page.locator('#nativePairBtn').isDisabled(), true);
    await page.locator('#nativeGoogleServices').setInputFiles({ name: 'google-services.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify({ project: 'synthetic' })) });
    await page.locator('#nativeServiceAccount').setInputFiles({ name: 'account.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify({ private_key: 'synthetic-private-key-not-production' })) });
    await page.locator('#nativeAlertSetupForm button').click();
    await page.waitForFunction(() => !nativeAdminPending && !document.getElementById('nativeGoogleServices').value && !document.getElementById('nativeServiceAccount').value);
    assert.ok(nativeCalls.includes('configure'));
    assert.equal(await page.locator('#nativeGoogleServices').inputValue(), ''); assert.equal(await page.locator('#nativeServiceAccount').inputValue(), '');
    assert.equal(await page.evaluate(() => JSON.stringify({ ...localStorage, ...sessionStorage }).includes('synthetic-private-key-not-production')), false);
    await page.locator('#nativePairBtn').click(); await page.waitForFunction(() => !nativeAdminPending);
    assert.equal(await page.locator('#nativePairCode').inputValue(), 'a'.repeat(32));
    nativeStatus.devices = [{ id: 'b'.repeat(32), name: '<img src=x onerror=window.nativeXss=1>', active: true, pushRegistered: true, error: 'native_google_api_disabled' }];
    nativeStatus.delivery = { lastTest: { recipients: 1, accepted: 0 } };
    await page.locator('#nativeStatusBtn').click(); await page.waitForFunction(() => !nativeAdminPending);
    assert.equal(await page.locator('#nativeDeviceList img').count(), 0); assert.equal(await page.evaluate(() => window.nativeXss), undefined);
    assert.match(await page.locator('#nativeDeviceList').innerText(), /Firebase Cloud Messaging API/);
    assert.match(await page.locator('#nativeAlertStatus').innerText(), /Firebase 접수 0\/1건/);
    await page.locator('#nativeTestBtn').click(); await page.waitForFunction(() => !nativeAdminPending); assert.ok(nativeCalls.includes('test'));
    for (const width of [1440, 1100, 900, 768, 390, 320]) {
      await page.setViewportSize({ width, height: 1000 }); await page.locator('#adminNativeAlerts').scrollIntoViewIfNeeded();
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
      assert.ok(await page.locator('#nativeAlertSetupForm').evaluate(form => form.scrollWidth <= form.clientWidth + 1));
      const layout = await page.locator('#nativeAlertSetupForm').evaluate(form => {
        const box = element => { const rect = element.getBoundingClientRect(); return { left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom, width: rect.width }; };
        return { form: box(form), children: [...form.children].map(box), fields: [...form.querySelectorAll('label')].map(label => ({ label: box(label), input: box(label.querySelector('input')) })) };
      });
      for (const child of layout.children) {
        assert.ok(child.left >= layout.form.left - 1 && child.right <= layout.form.right + 1, `native control stays inside form at ${width}px`);
        assert.ok(child.width > 80, `native control remains usable at ${width}px`);
      }
      for (let i = 1; i < layout.children.length; i++) {
        assert.ok(layout.children[i].top >= layout.children[i - 1].bottom + 6, `native fields and connect button do not overlap at ${width}px`);
      }
      for (const { label, input } of layout.fields) {
        assert.ok(input.left >= label.left - 1 && input.right <= label.right + 1 && input.bottom <= label.bottom + 1, `file input stays inside its label at ${width}px`);
      }
      await page.screenshot({ path: path.join(process.env.MONITOR_QA_DIR || require('node:os').tmpdir(), `native-alert-settings-${width}.png`) });
    }
    page.once('dialog', dialog => dialog.accept()); await page.locator('[data-native-revoke]').click(); await page.waitForFunction(() => !nativeAdminPending);
    assert.equal(await page.locator('[data-native-revoke]').count(), 0);
    assert.equal(await page.locator('#chainAlertBotToken').getAttribute('type'), 'password');
    assert.equal(await page.locator('#chainAlertTestBtn').isDisabled(), true);
    await page.locator('#chainAlertBotToken').fill(token); await page.locator('#chainAlertSetupForm button').click();
    await page.waitForFunction(() => !chainAlertAdminPending && chainAlertAdminStatus?.configured);
    assert.equal(await page.locator('#chainAlertBotToken').inputValue(), '');
    assert.match(await page.locator('#chainAlertBotLink').getAttribute('href'), /^https:\/\/t\.me\/BlockWatchBot\?start=chain_/);
    assert.equal(await page.evaluate(value => JSON.stringify({ ...localStorage, ...sessionStorage }).includes(value), token), false);
    await page.locator('#chainAlertConnectBtn').click();
    await page.waitForFunction(() => !chainAlertAdminPending);
    assert.match(await page.locator('#chainAlertAdminStatus').innerText(), /봇 시작 메시지/);
    ready = true; await page.locator('#chainAlertConnectBtn').click();
    await page.waitForFunction(() => !chainAlertAdminPending && chainAlertAdminStatus?.connected);
    assert.equal(await page.locator('#chainAlertEnabled').isChecked(), true);
    assert.match(await page.locator('#upbitNoticeAdminStatus').innerText(), /업비트: 2\.5초 조회 중/);
    assert.doesNotMatch(await page.locator('#upbitNoticeAdminStatus').innerText(), /빗썸/);
    assert.match(await page.locator('#adminChainAlerts h3').innerText(), /텔레그램 블록·업비트 공지 알림/);
    assert.match(await page.locator('#chainAlertAdminStatus').innerText(), /업비트 공지 수집 중/);
    assert.equal(await page.locator('#chainAlertBotLink').isVisible(), false);
    assert.equal(await page.locator('#upbitNoticeAccessKey').getAttribute('type'), 'password');
    assert.equal(await page.locator('#upbitNoticeSecretKey').getAttribute('type'), 'password');
    await page.locator('#upbitNoticeAccessKey').fill(accessKey); await page.locator('#upbitNoticeSecretKey').fill(secretKey);
    await page.locator('#upbitNoticeSetupForm button').click(); await page.waitForFunction(() => !chainAlertAdminPending && chainAlertAdminStatus?.upbitKeyConfigured);
    assert.equal(await page.locator('#upbitNoticeAccessKey').inputValue(), ''); assert.equal(await page.locator('#upbitNoticeSecretKey').inputValue(), '');
    assert.match(await page.locator('#upbitNoticeAdminStatus').innerText(), /실시간 연결됨/);
    for (const value of [accessKey, secretKey]) assert.equal(await page.evaluate(value => JSON.stringify({ ...localStorage, ...sessionStorage }).includes(value), value), false);
    await page.locator('#chainAlertTestBtn').click(); await page.waitForFunction(() => !chainAlertAdminPending);
    assert.match(await page.locator('#chainAlertAdminStatus').innerText(), /테스트 발송 완료/);
    status.exchangeSources.upbit.error = 'notice_unavailable';
    await page.locator('#chainAlertStatusBtn').click(); await page.waitForFunction(() => !chainAlertAdminPending);
    assert.match(await page.locator('#chainAlertAdminStatus').innerText(), /업비트 공지 수집 지연/);
    assert.doesNotMatch(await page.locator('#chainAlertAdminStatus').innerText(), /바이낸스|빗썸/);
    await page.locator('#chainAlertEnabled').uncheck(); await page.waitForFunction(() => !chainAlertAdminPending);
    assert.match(await page.locator('#chainAlertAdminStatus').innerText(), /알림 일시 중지/);
    for (const width of [1440, 390]) {
      await page.setViewportSize({ width, height: 1000 }); await page.locator('#adminChainAlerts').scrollIntoViewIfNeeded();
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
      assert.ok(await page.locator('#chainAlertSetupForm').evaluate(form => form.scrollWidth <= form.clientWidth + 1));
      assert.ok(await page.locator('#upbitNoticeSetupForm').evaluate(form => form.scrollWidth <= form.clientWidth + 1));
      await page.screenshot({ path: path.join(process.env.MONITOR_QA_DIR || require('node:os').tmpdir(), `chain-alert-settings-${width}.png`) });
    }
    await page.locator('#upbitNoticeClearBtn').click(); await page.waitForFunction(() => !chainAlertAdminPending && !chainAlertAdminStatus?.upbitKeyConfigured);
    assert.equal(await page.locator('#upbitNoticeAdminStatus').innerText(), '');
    await page.locator('#chainAlertClearBtn').click(); await page.waitForFunction(() => !chainAlertAdminPending);
    assert.equal(await page.locator('#chainAlertTestBtn').isDisabled(), true);
    delayed = true;
    await page.locator('#chainAlertStatusBtn').click(); await page.waitForFunction(() => chainAlertAdminPending);
    for (let attempt = 0; !release && attempt < 100; attempt++) await page.waitForTimeout(10);
    assert.equal(typeof release, 'function');
    status = { configured: true, connected: false, pairUrl: 'https://t.me/BlockWatchBot?start=chain_' + 'b'.repeat(32) };
    await page.evaluate(() => closeAdminModal()); release();
    await page.waitForTimeout(50);
    assert.equal(await page.locator('#chainAlertBotLink').getAttribute('href'), null, 'a late response must not restore a private pairing link');
    assert.equal(await page.evaluate(() => chainAlertAdminStatus), null);
    assert.equal(await page.locator('#nativePairCode').inputValue(), '');
    assert.equal(await page.locator('#nativePairPanel').isVisible(), false);
    assert.ok(calls.includes('test')); assert.deepEqual(errors, []);
    console.log('PASS: administrator Telegram and native-app setup, secret file cleanup, one-time pairing, device revocation, notification tests, stale responses and desktop/mobile layouts');
  } finally { await browser.close(); }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
