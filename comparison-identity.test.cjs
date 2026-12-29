const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const identity = require('./comparison-identity.js');

const context = { baseBoard: 'bithumb', referenceBoard: 'gateio' };
const domestic = (symbol, englishName = symbol) => ({ symbol, englishName, koreanName: '\uad6d\ub0b4\ucf54\uc778', marketIdentityVerified: false });
const gate = (symbol, englishName = symbol) => ({ symbol, englishName, paprikaId: `gate-${symbol.toLowerCase()}`, comparisonIdentity: { officialName: true } });

test('ICNT official project names match without relaxing ticker or contract collision guards', () => {
  const row = domestic('ICNT', 'Impossible Cloud Network');
  const candidate = gate('ICNT', 'Impossible Cloud Network Token');
  assert.equal(identity.matches(row, candidate, context), true);
  assert.equal(identity.matches(candidate, row, { baseBoard: 'gateio', referenceBoard: 'upbit' }), true);
  assert.equal(identity.matches(row, gate('ICNT', 'Unrelated Cloud Token'), context), false);
  assert.equal(identity.matches(row, gate('OTHER', candidate.englishName), context), false);
  assert.equal(identity.matches(row, { ...candidate, assetIdentityConflict: true }, context), false);
  assert.equal(identity.matches({ ...row, marketIdentityVerified: true, coingeckoId: 'impossible-cloud-network-token' },
    { ...candidate, marketIdentityVerified: true, coingeckoId: 'another-asset' }, context), false);
  const contract = address => ({ contracts: [['BASE', address]] });
  assert.equal(identity.matches({ ...row, comparisonIdentity: contract('0x' + 'a'.repeat(40)) },
    { ...candidate, comparisonIdentity: contract('0x' + 'b'.repeat(40)) }, context), false);
});

test('browser identity asset URL changes whenever its implementation changes', () => {
  const source = fs.readFileSync(path.join(__dirname, 'comparison-identity.js'), 'utf8').replace(/\r\n/g, '\n');
  const hash = createHash('sha256').update(source).digest('hex').slice(0, 12);
  assert.ok(fs.readFileSync(path.join(__dirname, 'index.html'), 'utf8').includes(`comparison-identity.js?v=${hash}`));
});

test('content aliases retain existing board keys and never override contradictory project identifiers', () => {
  const canonical = { englishName: 'Cyber', coingeckoId: 'cyberconnect', marketIdentityVerified: true };
  const row = { symbol: 'CYBER', englishName: 'CyberConnect', coingeckoId: 'cyberconnect', marketIdentityVerified: true };
  assert.equal(identity.contentAsset(row, canonical), 'CYBER:cyber');
  assert.equal(identity.contentTarget({ symbol: 'CYBER', englishName: 'CyberConnect' }, { englishName: 'Cyber' }), 'CYBER:cyberconnect', 'legacy manual posts stay addressable');
  assert.equal(identity.contentAsset({ ...row, coingeckoId: 'different-project' }, canonical), 'CYBER:cyberconnect');
  const contracts = address => ({ contracts: [['ETH', address]] });
  assert.equal(identity.contentAsset({ ...row, marketIdentityVerified: false, comparisonIdentity: contracts('0x' + 'a'.repeat(40)) },
    { ...canonical, comparisonIdentity: contracts('0x' + 'b'.repeat(40)) }), 'CYBER:cyberconnect');
  assert.equal(identity.contentAsset({ symbol: 'AI', englishName: 'Sleepless AI' }, { englishName: 'Gensyn' }), 'AI:sleeplessai');
});

test('official ticker-shaped project names work independently of cap/supply verification', () => {
  for (const symbol of ['SOON', 'FLUID', 'PIEVERSE', 'WAVES', 'KGEN']) {
    const row = domestic(symbol);
    assert.equal(identity.matches(row, gate(symbol), context), true, symbol);
    assert.equal(row.marketIdentityVerified, false);
    assert.equal(row.marketCapUsd, undefined);
    assert.equal(identity.matches({ symbol, englishName: symbol }, { symbol, englishName: symbol }, context), false);
  }
  assert.equal(identity.matches(domestic('CC', 'Canton'), gate('CC', 'Canton Network'), context), true);
  assert.equal(identity.matches(domestic('B3'), gate('B3', 'B3 Base'), context), true);
});

test('reviewed introduction names do not relax price identity or contradictory contract guards', () => {
  const row = { symbol: 'JOE', englishName: 'Joe', koreanName: '조' };
  const info = { symbol: 'JOE', englishName: 'JOE', koreanName: '트레이더조' };
  assert.equal(identity.matchesIntroduction(row, info, { baseBoard: 'upbit' }), true);
  assert.equal(identity.matchesIntroduction(row, { ...info, englishName: 'Trader Joe' }, { baseBoard: 'upbit' }), true);
  assert.equal(identity.matches(row, info, { baseBoard: 'upbit' }), false);
  assert.equal(Object.hasOwn(identity.listingNameAliases(), 'JOE'), false, 'introduction-only spellings do not alter generated futures/price aliases');
  assert.equal(identity.matchesIntroduction(row, { ...info, englishName: 'Unrelated Joe' }), false);
  assert.equal(identity.matchesIntroduction(row, { ...info, symbol: 'OTHER' }), false);
  assert.equal(identity.matchesIntroduction({ ...row, assetIdentityConflict: true }, info), false);
  assert.equal(identity.matchesIntroduction({ ...row, coingeckoId: 'joe', marketIdentityVerified: true },
    { ...info, coingeckoId: 'other', marketIdentityVerified: true }), false);
  const contracts = address => ({ contracts: [['ETH', '0x' + address.repeat(40)]] });
  assert.equal(identity.matchesIntroduction({ ...row, comparisonIdentity: contracts('a') },
    { ...info, comparisonIdentity: contracts('b') }), false);
  assert.equal(identity.matchesIntroduction({ symbol: 'AI', englishName: 'Gensyn' }, { symbol: 'AI', englishName: 'Sleepless AI' }), false);
});

test('gaming BEAM maps to exchange-specific BEAMX, never privacy BEAM', () => {
  const row = domestic('BEAM', 'Beam');
  assert.equal(identity.symbol(gate('BEAMX', 'Beam'), 'gateio'), 'BEAM');
  assert.equal(identity.matches(row, gate('BEAMX', 'Beam'), context), true);
  assert.equal(identity.matches(row, gate('BEAM', 'Beam'), context), false);
  assert.equal(identity.matches(row, { symbol: 'BEAMX', englishName: 'Beam' }, { ...context, referenceBoard: 'binance' }), true);
  assert.equal(identity.matches(row, { symbol: 'BEAMX', englishName: 'Another Project' }, context), false);
});

test('domestic duplicate listings accept official shared Korean names and reject different projects', () => {
  const local = domestic('LOCAL');
  const counterpart = domestic('LOCAL');
  assert.equal(identity.matches(local, counterpart, { baseBoard: 'upbit', referenceBoard: 'bithumb' }), true);
  assert.equal(identity.matches(local, counterpart, { baseBoard: 'bithumb', referenceBoard: 'upbit' }), true);
  assert.equal(identity.matches(local, { ...counterpart, koreanName: '\ub2e4\ub978\ucf54\uc778' }, { baseBoard: 'upbit', referenceBoard: 'bithumb' }), false);
  assert.equal(identity.matches(domestic('HUNT', 'HUNT'), domestic('HUNT', 'Hunt Town'), { baseBoard: 'upbit', referenceBoard: 'bithumb' }), true);
});

test('Superform comparison aliases are exchange/name scoped and preserve native products', () => {
  const upbit = { ...domestic('UP2', 'Superform'), pair: 'UP2/KRW' };
  const bithumb = { ...domestic('UP', 'Superform'), pair: 'UP/KRW' };
  const foreign = { ...gate('SUPERFORM', 'Superform'), pair: 'SUPERFORM/USDT' };
  const before = JSON.stringify([upbit, bithumb, foreign]);
  assert.equal(identity.matches(upbit, foreign, { baseBoard: 'upbit', referenceBoard: 'gateio' }), true);
  assert.equal(identity.matches(bithumb, foreign, context), true);
  assert.equal(identity.matches(upbit, bithumb, { baseBoard: 'upbit', referenceBoard: 'bithumb' }), true);
  assert.equal(identity.matches(bithumb, upbit, { baseBoard: 'bithumb', referenceBoard: 'upbit' }), true);
  assert.equal(identity.matches(upbit, gate('UP', 'Unrelated Project'), { baseBoard: 'upbit', referenceBoard: 'gateio' }), false);
  assert.equal(identity.symbol({ ...upbit, englishName: 'Other Project' }, 'upbit'), 'UP2');
  assert.equal(identity.symbol(upbit, 'binance'), 'UP2');
  assert.equal(identity.symbol(foreign, 'bybit'), 'SUPERFORM');
  assert.equal(identity.symbol(domestic('UP3', 'Superform'), 'upbit'), 'UP3');
  assert.equal(JSON.stringify([upbit, bithumb, foreign]), before);
  upbit.comparisonIdentity = { contracts: [['BASE', '0x5b2193fdc451c1f847be09ca9d13a4bf60f8c86b']] };
  foreign.comparisonIdentity.contracts = [['BASEEVM', '0x1111111111111111111111111111111111111111']];
  assert.equal(identity.matches(upbit, foreign, { baseBoard: 'upbit', referenceBoard: 'gateio' }), false);
});

test('MetaDAO domestic suffix resolves only to MetaDAO, never Metadium or other suffixes', () => {
  for (const baseBoard of ['upbit', 'bithumb']) {
    const row = domestic('META2', 'MetaDAO');
    assert.equal(identity.matches(row, gate('META', 'Metadao'), { baseBoard, referenceBoard: 'coinbase' }), true);
    assert.equal(identity.matches(row, domestic('META', 'Metadium'), { baseBoard, referenceBoard: 'bithumb' }), false);
    assert.equal(identity.symbol(domestic('META2', 'Metadium'), baseBoard), 'META2');
    assert.equal(identity.symbol(domestic('META3', 'MetaDAO'), baseBoard), 'META3');
  }
  assert.equal(identity.symbol(domestic('META2', 'MetaDAO'), 'gateio'), 'META2');
  for (const [symbol, local, foreign] of [['PCI', 'Paycoin', 'PayProtocol Paycoin'], ['DEBIT', 'Teller Finance', 'Teller']]) {
    assert.equal(identity.matches(domestic(symbol, local), gate(symbol, foreign), { baseBoard: 'bithumb', referenceBoard: 'bitget' }), true);
    assert.equal(identity.matches(domestic(symbol, local), gate(symbol, 'Unrelated Project'), { baseBoard: 'bithumb', referenceBoard: 'bitget' }), false);
  }
});

test('public identity recovery keeps only bounded unique active candidates, not listing or price claims', () => {
  const source = [
    { symbol: 'PCI', name: 'PayProtocol Paycoin', id: 'pci-paycoin', is_active: true },
    { symbol: 'SPACE', name: 'Spacecoin', id: 'space-spacecoin', is_active: true },
    { symbol: 'SPACE', name: 'MicroVisionChain', id: 'space-mvc', is_active: true },
    { symbol: 'OLD', name: 'Old', id: 'old-old', is_active: false },
    { symbol: 'OTHER', name: 'Other', id: 'other-other', is_active: true },
  ];
  assert.deepEqual(identity.uniqueCatalog(source, new Set(['PCI', 'SPACE', 'OLD'])), { PCI: ['PayProtocol Paycoin', 'pci-paycoin'] });
  assert.throws(() => identity.uniqueCatalog({}, new Set()));
  assert.throws(() => identity.uniqueCatalog(source, new Set(Array.from({ length: 2001 }, (_, i) => `X${i}`))));
});

test('whole-list audit spelling differences resolve without admitting unrelated project names', () => {
  const pairs = [
    ['ADA', 'Ada', 'Cardano'], ['XLM', 'Lumen', 'Stellar Lumens'], ['SKY', 'Sky Protocol', 'Sky'],
    ['MORPHO', 'Morpho', 'Morpho Labs'], ['RENDER', 'Render Token', 'Render Network'], ['1INCH', '1inch Network', '1inch'],
    ['PROM', 'Prom', 'Prometeus'], ['ZRX', '0x Protocol', '0xProject'], ['CKB', 'Nervos Network', 'CKB'],
    ['MOCA', 'Moca Network', 'Moca Coin'], ['ONG', 'ONG', 'OntologyGas'], ['SNT', 'Status Network Token', 'Status'],
    ['AUCTION', 'Bounce', 'BounceAuction'], ['IQ', 'IQ.wiki', 'IQ'], ['CBK', 'Cobak Token', 'Cobak'],
    ['FOLD', 'The Interfold', 'Interfold'], ['MIRA', 'Mira Network', 'Mira'], ['ORDER', 'Orderly', 'Orderly Network'],
    ['USDT', 'Tether USDt', 'Tether'], ['TFUEL', 'TFUEL', 'Theta Fuel'], ['RON', 'Ronin', 'Ronin Network'],
    ['WAXP', 'WAXP', 'WAX'], ['US', 'Talus', 'Talus Network'], ['BILL', 'Billions', 'Billions Network'], ['SIX', 'SIX', 'SIX Network'],
  ];
  for (const [symbol, local, foreign] of pairs) {
    assert.equal(identity.matches(domestic(symbol, local), gate(symbol, foreign), context), true, symbol);
    assert.equal(identity.matches(domestic(symbol, local), gate(symbol, 'Unrelated Project'), context), false, symbol);
  }
  for (const symbol of ['CAP', 'GRVT']) assert.equal(identity.matches(domestic(symbol), gate(symbol), { ...context, referenceBoard: 'coinbase' }), true);
  assert.equal(identity.matches(domestic('META', 'Metadium'), gate('META', 'MetaDAO'), context), false);
  assert.equal(identity.matches(domestic('BASED', 'Based'), gate('BASED', 'Based One'), context), false);
});

test('same-chain contracts resolve name variants but reject conflicting addresses', () => {
  const address = '0x62d0a8458ed7719fdaf978fe5929c6d342b0bfce';
  const row = domestic('BEAM', 'Beam');
  const info = { sources: { bithumb: { englishName: 'Beam', explorer: `https://etherscan.io/token/${address}` } } };
  const candidate = gate('BEAMX', 'Beam');
  candidate.comparisonIdentity.contracts = [['ETH', address]];
  assert.equal(identity.matches(row, candidate, { ...context, info }), true);
  candidate.comparisonIdentity.contracts = [['ETH', '0x1111111111111111111111111111111111111111']];
  assert.equal(identity.matches(row, candidate, { ...context, info }), false);
});

test('explicit project conflicts, legacy FRAX, verified-ID conflicts and shared Korean aliases cannot hide English conflicts', () => {
  assert.equal(identity.matches(domestic('AI', 'Gensyn'), gate('AI', 'Sleepless AI'), context), false);
  assert.equal(identity.matches(domestic('FRAX', 'Frax'), { ...gate('FRAX', 'Frax'), paprikaId: 'frax-frax' }, context), false);
  assert.equal(identity.matches({ ...domestic('X', 'Project'), marketIdentityVerified: true, coingeckoId: 'project-a' },
    { ...gate('X', 'Project'), marketIdentityVerified: true, coingeckoId: 'project-b' }, context), false);
  assert.equal(identity.matches({ ...domestic('X', 'Project A'), nameKeys: ['\uacf5\ud1b5'] },
    { ...gate('X', 'Project B'), nameKeys: ['\uacf5\ud1b5'] }, context), false);
  assert.equal(identity.matches({ ...domestic('X', 'Project'), assetIdentityConflict: true }, gate('X', 'Project'), context), false);
});
