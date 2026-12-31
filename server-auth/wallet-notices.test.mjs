import assert from 'node:assert/strict';
import test from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { parseImmediateWalletNotice, walletNoticeMessages, deliverWalletNotices, WALLET_VALUE_LIMIT_KRW, walletNoticeCandidate } from './wallet-notices.js';
import { ensureNativeTables } from './native-alerts.js';
import { buildChainAlertExposure } from './chain-alerts.js';

const now = Date.parse('2026-12-28T10:00:00Z');
const notice = (extra = {}) => ({ id: 123, title: '알파(AAA) 입출금 일시 중단 안내', first_listed_at: new Date(now).toISOString(),
  body: '<p>알파(AAA)의 네트워크 블록 생성 지연으로 입출금을 일시 중단합니다.</p><p>- 중단 기간 : 공지사항 등록 시점 ~ 입출금 안정성 확인 후 지원 재개 안내 예정</p><p>입출금 중단 시점 전후 또는 예정되지 않은 점검 발생 시 입출금이 발생할 수 있습니다.</p>', ...extra });
const market = { generatedAt: now / 1000, boards: { upbit: ['AAA', 'BBB', 'CCC', 'DDD', 'EEE'].map(symbol => ({ symbol, pair: symbol + '/KRW', name: symbol, priceKrw: 10 })) } };
const exposure = Object.fromEntries([['AAA', 570000000], ['BBB', 3500000000], ['CCC', 3500000001], ['DDD', null], ['EEE', 0]].map(([symbol, valueKrw]) => [`upbit:${symbol}`, { valueKrw, quantity: '57', priceAt: now, quantityModified: true }]));

class Storage {
  constructor() {
    this.data = new Map(); this.db = new DatabaseSync(':memory:'); this.pending = Promise.resolve();
    this.sql = { exec: (sql, ...args) => { const stmt = this.db.prepare(sql), rows = stmt.columns().length ? stmt.all(...args) : (stmt.run(...args), []); return { toArray: () => rows }; } };
    ensureNativeTables(this);
    this.sql.exec("INSERT INTO native_devices_v1(id,secret_hash,name,fcm_json,wallets,created_at,last_seen) VALUES ('device','hash','S23','sealed',1,?,?)", now, now);
  }
  async get(key) { return structuredClone(this.data.get(key)); }
  async put(key, value) { this.data.set(key, structuredClone(value)); }
  transaction(callback) {
    const next = this.pending.then(async () => {
      const data = structuredClone(this.data); this.db.exec('SAVEPOINT fixture');
      try { const result = await callback(this); this.db.exec('RELEASE fixture'); return result; }
      catch (error) { this.data = data; this.db.exec('ROLLBACK TO fixture; RELEASE fixture'); throw error; }
    });
    this.pending = next.catch(() => {}); return next;
  }
}
const readExposure = async () => ({ market, exposure, revision: '' });

test('new warning without deposit suspension includes KRW and BTC only, once each with internal valuation', async () => {
  const storage = new Storage();
  const row = notice({ title: '알파(AAA), 비비(BBB), 씨(CCC) 거래유의종목 지정 안내', body: '거래유의종목으로 지정합니다.' });
  const names = Object.fromEntries(['AAA','BBB','CCC'].map((symbol, i) => [symbol, {symbol, active:true, source:'upbit_market_all',
    markets: [['KRW-AAA','BTC-AAA'],['BTC-BBB'],['USDT-CCC']][i]}]));
  const snapshot = {boards:{upbit:market.boards.upbit.slice(0,1)}, upbitAssetNames:names,
    upbitAuditMarket:{BBB:{symbol:'BBB',source:'upbit_audit_market',price:{market:'BTC-BBB',priceKrw:100}}}};
  const read = async () => ({market:snapshot,exposure:{...exposure,'upbit:BBB':{quantity:'35000000',valueKrw:null}},revision:''});
  for (let i = 0; i < 2; i++) await deliverWalletNotices(storage,[row],now,now,read);
  const alerts = storage.sql.exec('SELECT text FROM native_alerts_v1').toArray();
  assert.equal(alerts.length,1); assert.match(alerts[0].text,/\[업비트 유의종목 지정\]/);
  assert.match(alerts[0].text,/KRW·BTC · 업비트 내부시총 약 5.7억원/);
  assert.match(alerts[0].text,/BTC · 업비트 내부시총 약 35억원/);
  assert.doesNotMatch(alerts[0].text,/USDT ·|중단 시점/);
});

test('immediate suspension recognizes official publication-start wording without confusing boilerplate or scheduled resumption', () => {
  assert.deepEqual(parseImmediateWalletNotice(notice()).symbols, ['AAA']);
  assert.equal(parseImmediateWalletNotice(notice()).scope, '입출금');
  assert.equal(parseImmediateWalletNotice(notice({ title: '알파(AAA) 출금 일시 중단 안내', body: '출금을 일시 중단합니다.' })), null);
  assert.equal(parseImmediateWalletNotice(notice({ title: '알파(AAA) 입금 일시 중단 안내', body: '입금 서비스를 일시 중단합니다.' })).scope, '입금');
});

test('future, scheduled, resumption, completion, cancelled and ambiguous announcements never become immediate later', () => {
  for (const title of ['알파(AAA) 입출금 중단 예정', '알파(AAA) 입출금 중단 안내 (완료)', '알파(AAA) 입출금 지원 재개', '알파(AAA) 입출금 중단 취소', '알파(AAA) 입출금 중단 안내 (12/29 12:00 ~)', '알파(AAA) 출금 중단 안내 (1시간 후)'])
    assert.equal(parseImmediateWalletNotice(notice({ title })), null, title);
  for (const body of ['<p>중단 일시 : 2026-12-29 12:00 ~</p>', '<p>중단 기간 : 금일 20시부터</p>', '<p>내일 입출금을 중단할 예정입니다.</p>', '<p>현재 네트워크 점검으로 내일 입출금을 중단합니다.</p>', '<p>중단 시점 : 1시간 후</p>'])
    assert.equal(parseImmediateWalletNotice(notice({ body })), null, body);
});

test('multi-asset and supported body asset lists retain all affected symbols', () => {
  assert.deepEqual(parseImmediateWalletNotice(notice({ title: '알파(AAA), 베타(BBB) 입출금 중단 안내' })).symbols, ['AAA', 'BBB']);
  assert.deepEqual(parseImmediateWalletNotice(notice({ title: '네트워크 계열 입출금 일시 중단 안내', body: notice().body + '<p>대상 디지털 자산: 알파(AAA), 베타(BBB)</p>' })).symbols, ['AAA', 'BBB']);
});

test('an explicit body asset list overrides a network ticker in the title and is not truncated after twenty rows', () => {
  const symbols = Array.from({ length: 40 }, (_, index) => 'ASSET' + index);
  const body = '<p>대상 디지털 자산:</p>' + symbols.map(symbol => '<p>' + symbol + '</p>').join('') + '<p>중단 시점 : 공지 등록 시점 ~ 안정성 확인 후 재개</p>';
  assert.deepEqual(parseImmediateWalletNotice(notice({ title: '이더리움(ETH) 네트워크 계열 입출금 일시 중단 안내', body })).symbols, symbols);
  assert.deepEqual(parseImmediateWalletNotice(notice({ body: '<p>대상 자산: AAA, BBB, CCC</p><p>입출금을 일시 중단합니다.</p>' })).symbols, ['AAA', 'BBB', 'CCC']);
});

test('current service wording cannot turn a later-today suspension into an immediate alert', () => {
  assert.equal(parseImmediateWalletNotice(notice({ body: '현재 입출금을 정상 지원하고 있으나 금일 20시에 입출금을 중단합니다.' })), null);
  assert.equal(parseImmediateWalletNotice(notice({ body: '현재 입출금이 일시 중단된 상태입니다.' })).scope, '입출금');
  assert.equal(parseImmediateWalletNotice(notice({ body: '네트워크 점검으로 입출금을 즉시 중단합니다.' })).scope, '입출금');
});

test('immediate present-tense notices do not require the literal word immediately or a standard timing field', () => {
  for (const body of ['네트워크 블록 생성 지연으로 입출금을 일시 중단합니다.', '긴급 점검으로 입금 서비스를 일시 중단합니다.', '입금이 일시 중단되었습니다.'])
    assert.ok(parseImmediateWalletNotice(notice({ body })), body);
  const title = '알파(AAA) 입출금 일시 중단 안내 (재개 예정 시각: 12/29 12:00)';
  assert.ok(parseImmediateWalletNotice(notice({ title })));
});

test('provided XCN and CFX security/network forms qualify only while the initial immediate suspension is active', () => {
  const xcn = { title: '오닉스코인(XCN) 입출금 일시 중단 안내', first_listed_at: '2026-12-24T22:41:43+09:00',
    body: '보안 사고 발생 정황으로 입출금 서비스를 일시 중단합니다.\n- 중단 기간 : 공지사항 등록 시점 ~ 안정성 확인 후 재개\n- 중단 사유 : 보안 사고 발생 정황' };
  const cfx = { title: '콘플럭스(CFX) 입출금 일시 중단 안내', first_listed_at: '2026-12-13T08:06:51+09:00',
    body: '네트워크 블록 생성 지연으로 입출금을 일시 중단합니다.\n- 중단 기간 : 공지사항 등록 시점 ~ 안정성 확인 후 재개' };
  assert.equal(parseImmediateWalletNotice(xcn).scope, '입출금'); assert.match(parseImmediateWalletNotice(xcn).reason, /정황/);
  assert.equal(parseImmediateWalletNotice(cfx).scope, '입출금');
  assert.equal(parseImmediateWalletNotice({ ...cfx, title: cfx.title + ' (완료)' }), null);
});

test('provided SKY/USDS warning form is an immediate deposit suspension, not a generic warning or withdrawal suspension', () => {
  const row = { title: '스카이프로토콜(SKY), 유에스디에스(USDS) 거래 유의 종목 지정 안내', first_listed_at: '2026-11-23T20:00:25+09:00',
    body: '거래 유의 종목으로 지정되었으며, 이에 따라 입금 서비스가 일시 중단됩니다.\n- 입금 차단 시점 : 2026-11-23(월) 20:00 KST\n- 대상 디지털 자산 : SKY, USDS' };
  assert.equal(walletNoticeCandidate(row.title), true);
  const parsed = parseImmediateWalletNotice(row);
  assert.equal(parsed.scope, '입금'); assert.deepEqual(parsed.symbols, ['SKY', 'USDS']); assert.match(parsed.reason, /유의/);
  for (const body of ['보안 사고 관련 위험성을 경고합니다. 입금과 출금은 정상 지원됩니다.', '거래유의종목으로 지정합니다. 입금 서비스는 정상 지원합니다.', '출금 서비스를 일시 중단합니다.', '입금 서비스가 일시 중단됩니다.\n- 입금 차단 시점 : 2026-11-24 20:00 KST'])
    assert.equal(parseImmediateWalletNotice({ ...row, body }), null, body);
  for (const suffix of [' 해제', ' 연장', ' 예정']) assert.equal(walletNoticeCandidate(row.title.replace(' 안내', suffix)), false);
});

test('scope fields take precedence over a generic title and must include suspended deposits', () => {
  assert.equal(parseImmediateWalletNotice(notice({ body: '- 중단 범위 : 대상 자산 출금\n- 중단 기간 : 공지 등록 시점 ~ 점검 완료' })), null);
  assert.equal(parseImmediateWalletNotice(notice({ body: '- 중단 범위 : 대상 자산 입금\n- 중단 기간 : 공지 등록 시점 ~ 점검 완료' })).scope, '입금');
});

test('absolute suspension clocks use original publication and Korean local time, not a later observation', () => {
  for (const timing of ['2026-12-28 18:59', '12/28 19:00', '금일 오후 7시', '2026-12-28T10:00:00Z'])
    assert.ok(parseImmediateWalletNotice(notice({ body: '중단 시점 : ' + timing + ' ~ 재개 시 별도 안내' })), timing);
  for (const timing of ['2026-12-28 19:01', '12/28 20:00', '금일 오후 8시', '2026-12-28T10:01:00Z', '2026-12-28 10:01 UTC', '하루 후', '몇시간 뒤', '내일'])
    assert.equal(parseImmediateWalletNotice(notice({ body: '중단 시점 : ' + timing + ' ~ 재개 시 별도 안내' })), null, timing);
});

test('only current Upbit KRW assets with internal valuation <= 35 eok are included with adjacent compact values', () => {
  assert.equal(WALLET_VALUE_LIMIT_KRW, 3500000000);
  const parsed = { ...parseImmediateWalletNotice(notice()), id: '123', symbols: ['AAA', 'BBB', 'CCC', 'DDD', 'EEE', 'BTC_ONLY', 'DELISTED'] };
  const messages = walletNoticeMessages(parsed, { ...market, boards: { upbit: [...market.boards.upbit, { symbol: 'BTC_ONLY', pair: 'BTC_ONLY/BTC' }] } }, { ...exposure, 'upbit:DELISTED': exposure['upbit:AAA'], 'upbit:BTC_ONLY': exposure['upbit:AAA'] }, now);
  const text = messages.join('\n');
  assert.match(text, /AAA\(AAA\) · 업비트 내부시총 약 5\.7억원 · 수정됨/);
  assert.match(text, /BBB\(BBB\) · 업비트 내부시총 약 35억원/);
  assert.match(text, /EEE\(EEE\)/);
  for (const symbol of ['CCC', 'DDD', 'BTC_ONLY', 'DELISTED']) assert.equal(text.includes(symbol + '('), false);
  assert.ok(messages.every(text => text.length <= 3500));
});

test('manual report B, not A or overall coin market cap, drives suspension eligibility', () => {
  const reportId = 'upbit_asset_report_202612';
  const withReport = { ...market, upbitAudit: { reportId, referenceAt: new Date(now - 1000).toISOString(), rows: [[1, 'AAA', '9', '600000000']] } };
  const corrected = buildChainAlertExposure(withReport, {}, [{ exchange: 'upbit', symbol: 'AAA' }], now, {}, { reportId, assets: { AAA: { ledgerQuantity: '999999999999', blockchainQuantity: '350000000', updatedAt: now } } });
  const parsed = { ...parseImmediateWalletNotice(notice()), id: '123' };
  assert.equal(walletNoticeMessages(parsed, withReport, corrected, now).length, 1);
  assert.equal(walletNoticeMessages(parsed, withReport, buildChainAlertExposure(withReport, {}, [{ exchange: 'upbit', symbol: 'AAA' }], now), now).length, 0);
});

test('large Korean multi-asset notices fit the FCM byte budget without dropping any eligible coin', () => {
  const symbols = Array.from({ length: 50 }, (_, index) => 'ASSET' + index);
  const market = { boards: { upbit: symbols.map(symbol => ({ symbol, pair: symbol + '/KRW', name: '긴한글코인이름'.repeat(10) })) } };
  const exposure = Object.fromEntries(symbols.map(symbol => ['upbit:' + symbol, { valueKrw: 570000000, quantity: '123456789.0123456789', priceAt: now }]));
  const parsed = { id: '123', symbols, title: '긴한글공지'.repeat(150), started: '공지사항 등록 시점부터'.repeat(150), scope: '입출금' };
  const parts = walletNoticeMessages(parsed, market, exposure, now);
  assert.ok(parts.length > 1);
  assert.ok(parts.every(text => Buffer.byteLength(text) <= 3000));
  for (const symbol of symbols) assert.equal(parts.filter(text => text.includes('(' + symbol + ')')).length, 1);
});

test('app-only durable capture deduplicates polls, streams, revisions and concurrent deliveries; no Telegram calls', async () => {
  const storage = new Storage(); let scheduled = 0;
  const deliver = rows => deliverWalletNotices(storage, rows, now, now - 1000, readExposure, async () => { throw new Error('no_network'); }, () => scheduled++);
  await Promise.all([deliver([notice()]), deliver([notice()])]);
  await deliver([notice({ listed_at: new Date(now + 1).toISOString() })]);
  const saved = storage.sql.exec('SELECT * FROM native_alerts_v1').toArray();
  assert.equal(saved.length, 1); assert.equal(saved[0].kind, 'wallet'); assert.match(saved[0].text, /5\.7억원/);
  assert.equal(storage.sql.exec('SELECT * FROM native_deliveries_v1').toArray().length, 1);
  assert.ok(scheduled > 0);
});

test('old notices and pre-activation rows remain silent; outages retry without consuming the row', async () => {
  const storage = new Storage();
  await deliverWalletNotices(storage, [notice({ id: 1, first_listed_at: new Date(now - 2000).toISOString() })], now, now - 1000, readExposure);
  assert.equal(storage.sql.exec('SELECT * FROM native_alerts_v1').toArray().length, 0);
  const first = await deliverWalletNotices(storage, [notice()], now, now - 1000, async () => { throw new Error('storage_unavailable'); });
  assert.equal(first.pending, true);
  const next = await deliverWalletNotices(storage, [notice()], now, now - 1000, readExposure);
  assert.equal(next.pending, false); assert.equal(storage.sql.exec('SELECT * FROM native_alerts_v1').toArray().length, 1);
});

test('an incomplete candidate stays retryable and reloads official content instead of being permanently filtered out', async () => {
  const storage = new Storage(), incomplete = notice({ body: '중단 관련 상세 내용을 확인 중입니다.' });
  const first = await deliverWalletNotices(storage, [incomplete], now, now - 1000, readExposure);
  assert.equal(first.pending, true);
  assert.equal((await storage.get('upbit-immediate-wallet-notices-v1')).seen['123'], undefined);
  let reads = 0;
  const second = await deliverWalletNotices(storage, [incomplete], now + 1000, now - 1000, readExposure, async url => {
    reads++; assert.match(url, /^https:\/\/pub-info\.upbit\.com\/api\/v1\/announcements\/123$/);
    return Response.json({ data: notice({ body: '입출금을 일시 중단합니다.' }) });
  });
  assert.equal(second.pending, false); assert.equal(reads, 1);
  assert.equal(storage.sql.exec('SELECT * FROM native_alerts_v1').toArray().length, 1);
});

test('unsupported old apps are not sent wallet messages; invalid official detail cannot be accepted', async () => {
  const storage = new Storage(); storage.sql.exec('UPDATE native_devices_v1 SET wallets = 0');
  let reads = 0;
  await deliverWalletNotices(storage, [notice()], now, now - 1000, async () => { reads++; return readExposure(); });
  assert.equal(reads, 0); assert.equal(storage.sql.exec('SELECT * FROM native_alerts_v1').toArray().length, 0);
});
