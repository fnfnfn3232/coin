const test = require('node:test');
const assert = require('node:assert/strict');
const audit = require('./audit-report.js');
const row = (symbol, value, a = value) => [1, symbol, a, value, '100%'];

test('manual amounts are exact, bounded, nonnegative decimals and never change report source rows', () => {
  const original = row('BTC', '175,580', '175,473');
  assert.equal(audit.decimal('9,007,199,254,740,993.000000000000000001'), '9007199254740993.000000000000000001');
  for (const value of ['-1', '1e10', '01', '1,00', 'NaN', 'Infinity', '1.1234567890123456789', '9'.repeat(31), '<img>']) assert.equal(audit.decimal(value), null);
  const edited = audit.applyAdjustment(original, { ledgerQuantity: '200000', blockchainQuantity: '200000.25' });
  assert.deepEqual(original, row('BTC', '175,580', '175,473'));
  assert.equal(edited.values[2], '200,000'); assert.equal(edited.values[3], '200,000.25'); assert.equal(edited.values[4], '100.00%');
  assert.equal(edited.ledgerAdjusted, true); assert.equal(edited.blockchainAdjusted, true);
  const aOnly = audit.applyAdjustment(original, { ledgerQuantity: '200000', blockchainQuantity: null });
  assert.equal(aOnly.values[3], '175,580'); assert.equal(aOnly.values[4], '87.79%');
  assert.equal(aOnly.blockchainAdjusted, false);
  assert.equal(audit.ratio('0', '100'), null); assert.equal(audit.ratio('100', '0'), '0.00%');
  assert.deepEqual(audit.applyAdjustment(original, { ledgerQuantity: null, blockchainQuantity: null }).values, original);
});

test('fractional deltas and numeric sorting do not round away small changes or overflow large quantities', () => {
  const change = audit.compare(row('X', '9007199254740993.000000000000000002'), row('X', '9007199254740993.000000000000000001'));
  assert.equal(change.delta, '0.000000000000000001'); assert.equal(audit.formatDelta(change), '+0.000000000000000001개');
  assert.equal(change.percent, '증가 0.01% 미만');
  const down = audit.compare(row('X', '0.1'), row('X', '1.05'));
  assert.equal(down.delta, '-0.95'); assert.equal(audit.formatDelta(down), '-0.95개'); assert.equal(down.percent, '-90.48%');
  assert.equal(audit.compareDelta({ delta: '-0.95' }, { delta: '-0.1' }), -1);
  assert.equal(audit.compareDelta({ delta: '0.01' }, { delta: '0' }), 1);
});

test('quarter labels follow the audit cutoff, not the later publication month', () => {
  assert.equal(audit.periodLabel({ referenceAt: '2026-10-01T00:00:00+09:00' }), '2026년 3분기');
  assert.equal(audit.periodLabel({ referenceAt: '2026-07-01T00:00:00+09:00' }), '2026년 2분기');
  assert.equal(audit.periodLabel({ referenceAt: '2027-01-01T00:00:00+09:00' }), '2026년 4분기');
  assert.equal(audit.periodLabel({ referenceAt: '2027-04-01T00:00:00+09:00' }), '2027년 1분기');
  assert.match(audit.periodLabel({ referenceAt: '2026-10-01T00:00:00+09:00' }, true), /9\.30 기준/);
});

test('audit quantities retain exact integers beyond JavaScript safe precision', () => {
  const result = audit.compare(row('BIG', '9,007,199,254,740,994'), row('BIG', '9,007,199,254,740,993'));
  assert.equal(result.delta, '1');
  assert.equal(audit.formatDelta(result), '+1개');
  assert.equal(result.percent, '증가 0.01% 미만');
  assert.equal(audit.quantity('1,00'), null);
  assert.equal(audit.quantity('-1'), null);
});

test('official BTC/ETH changes, zero baselines, missing records and no comparison remain distinct', () => {
  const btc = audit.compare(row('BTC', '175,580', '175,473'), row('BTC', '174,046', '173,911'));
  assert.equal(btc.delta, '1534'); assert.equal(btc.percent, '+0.88%');
  const eth = audit.compare(row('ETH', '2,269,441'), row('ETH', '2,342,336'));
  assert.equal(eth.delta, '-72895'); assert.equal(eth.percent, '-3.11%');
  assert.equal(audit.compare(row('X', '1'), row('X', '0')).percent, null);
  assert.equal(audit.compare(row('X', '0'), row('X', '0')).state, 'unchanged');
  assert.equal(audit.compare(row('X', '0'), row('X', '0')).percent, null);
  assert.equal(audit.compare(row('OLD', '1000'), row('NEW', '1')).state, 'invalid');
  assert.equal(audit.compare(row('X', '10'), null).state, 'new');
  assert.equal(audit.compare(null, row('X', '10')).state, 'not_reported');
  assert.equal(audit.compare(row('X', '-'), row('X', '10')).state, 'invalid');
  assert.equal(audit.compare(row('X', '10'), null, 3, false).state, 'no_comparison');
  assert.equal(audit.compare(row('BTC', '175,580', '175,473'), row('BTC', '174,046', '173,911'), 2).delta, '1562');
});

test('symbol indexing never aliases migrations or silently accepts ambiguous duplicate entries', () => {
  const rows = audit.index([row('OLD', '1'), row('NEW', '1000'), row('DUP', '1'), row('DUP', '2')]);
  assert.equal(rows.get('DUP'), null);
  assert.equal(rows.has('OLD'), true); assert.equal(rows.has('NEW'), true);
  assert.equal(audit.compareDelta({ delta: '9007199254740994' }, { delta: '9007199254740993' }), 1);
  assert.equal(audit.compareDelta({ delta: null }, { delta: '0' }), 1);
});
