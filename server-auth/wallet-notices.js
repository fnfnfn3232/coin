import { exchangeNoticeLines, upbitDetail, resolveUpbitStreamNotice } from './exchange-notices.js';
import { formatChainAlertKrw } from './chain-alerts.js';
import { captureNativeAlert, ensureNativeTables, nativeWalletNoticesEnabled } from './native-alerts.js';

const KEY = 'upbit-immediate-wallet-notices-v1';
export const WALLET_VALUE_LIMIT_KRW = 3500000000;
const MAX_AGE = 10 * 60000;
export const walletNoticeCandidate = title => /(?:입출금|입금|출금)[\s\S]*(?:중단|중지|차단|정지)|유의\s*(?:종목)?\s*지정|해킹|보안\s*(?:사고|이슈)|블록\s*생성\s*(?:지연|중단)/.test(title)
  && !/완료|취소|철회|사전\s*안내|(?:중단|중지|차단|정지)\s*예정|재개\s*안내|유의[^\n]*(?:해제|연장)|지정\s*예정/.test(title);
const identity = row => String(row.uuid || row.id || '').toLowerCase();
const published = row => Date.parse(row.first_listed_at || row.listed_at) || 0;
const revision = async row => [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify([row.title, row.listed_at, row.first_listed_at]))))]
  .map(value => value.toString(16).padStart(2, '0')).join('');

function walletStartTime(text, publication) {
  const iso = text.match(/\b\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2})?(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})/);
  if (iso) return Number.isFinite(Date.parse(iso[0])) ? Date.parse(iso[0]) : null;
  const base = new Date(publication + 9 * 3600000);
  const date = text.match(/(?:(\d{4})[.\/년-]\s*)?(\d{1,2})[.\/월-]\s*(\d{1,2})(?:일)?/);
  const clock = text.match(/(오전|오후)?\s*(\d{1,2})(?::(\d{2})|시(?!간)(?:\s*(\d{1,2})분)?)/);
  if (!date && !clock) return null;
  const month = date ? Number(date[2]) : base.getUTCMonth() + 1, day = date ? Number(date[3]) : base.getUTCDate();
  let hour = clock ? Number(clock[2]) : 0;
  if (clock?.[1] === '오후' && hour < 12) hour += 12;
  if (clock?.[1] === '오전' && hour === 12) hour = 0;
  const minute = clock ? Number(clock[3] || clock[4] || 0) : 0;
  if (month < 1 || month > 12 || day < 1 || day > 31 || hour > 23 || minute > 59) return null;
  const years = date?.[1] ? [Number(date[1])] : [base.getUTCFullYear() - 1, base.getUTCFullYear(), base.getUTCFullYear() + 1];
  const times = years.map(year => {
    const value = Date.UTC(year, month - 1, day, hour, minute), check = new Date(value);
    const utc = text.match(/\bUTC(?:\s*([+-])(\d{1,2}))?\b/i), offset = utc ? utc[2] ? Number(utc[2]) * (utc[1] === '-' ? -1 : 1) : 0 : 9;
    return check.getUTCMonth() + 1 === month && check.getUTCDate() === day && Math.abs(offset) <= 14 ? value - offset * 3600000 : null;
  }).filter(value => value !== null);
  return times.sort((a, b) => Math.abs(a - publication) - Math.abs(b - publication))[0] ?? null;
}

function walletNoticeDecision(row) {
  const title = String(row?.title || ''), lines = exchangeNoticeLines(row?.body), body = lines.join('\n');
  if (!walletNoticeCandidate(title)) return {};
  if (!body) return { retry: true };
  // Scheduled suspension stays excluded even after its announced starting time passes.
  const starts = lines.filter(line => /^(?:[-*•]\s*)?(?:(?:입출금|입금|출금)\s*)?(?:지원\s*)?(?:일시\s*)?(?:중단|중지|차단|정지)\s*(?:시점|시각|일시|기간|일정)\s*[:：|]/.test(line));
  const immediate = /공지(?:사항)?\s*(?:등록|게시)\s*(?:시점|시각|즉시)|즉시|현재/;
  const titleStart = title.replace(/\([^)]*재개[^)]*\)/g, '');
  const futureTime = /내일|모레|(?:\d+|몇|한)\s*(?:시간|일|분)\s*(?:뒤|후)|(?:하루|이틀|사흘|며칠)\s*(?:뒤|후)/;
  const startTexts = [titleStart, ...starts.map(line => line.replace(/^[^:：|]*[:：|]/, '').split(/[~～]/)[0]),
    ...lines.filter(line => /(?:입출금|입금|출금)[^.\n]*(?:중단|중지|차단|정지)(?:합니다|할|되었습니다|됩니다)/.test(line)).map(line => line.split(/재개/)[0])];
  if (/(?:중단|중지|차단|정지)(?:할|될)?\s*예정|(?:내일|모레|\d+\s*(?:시간|일|분)\s*(?:뒤|후))[^.\n]*(?:입출금|입금|출금)[^.\n]*(?:중단|중지|차단|정지)/.test(body)
    || startTexts.some(text => futureTime.test(text))) return {};
  // Compare with original publication, never with the later polling time.
  const clocks = startTexts.map(text => walletStartTime(text, published(row))).filter(value => value !== null);
  if (clocks.some(value => value > published(row))) return {};
  const action = /(입출금|입금\s*(?:및|[·/,])\s*출금|입금|출금)(?:\s*(?:서비스|지원|처리)){0,2}(?:을|를|이|가|은|는)?\s*(?:일시(?:적으로)?\s*)?(?:중단|중지|차단|정지)(?:합니다|했습니다|하였습니다|되었습니다|됩니다|되었|된\s*상태|되어)/;
  const scopeFields = lines.filter(line => /^(?:[-*•]\s*)?(?:중단|중지|차단|정지)\s*범위\s*[:：|]/.test(line));
  const scopes = scopeFields.length ? scopeFields : lines.flatMap(line => [...line.matchAll(new RegExp(action.source, 'g'))].map(match => match[1]));
  if (!scopes.length) scopes.push(...starts.map(line => line.replace(/[:：|].*$/, '')));
  if (!scopes.some(text => /입금|입출금/.test(text)) && scopes.some(text => /출금/.test(text))) return {};
  if (!scopes.some(text => /입금|입출금/.test(text)) && /(?:입출금|입금|출금)[\s\S]*(?:중단|중지|차단|정지)/.test(title)) scopes.push(title);
  const deposit = scopes.some(text => /입금|입출금/.test(text)), withdrawal = scopes.some(text => /출금|입출금/.test(text));
  if (!deposit) {
    if (!/(?:입출금|입금|출금)[^\n]*(?:중단|중지|차단|정지)/.test(body)) return {};
    return { retry: true };
  }
  if (!starts.some(line => immediate.test(line)) && !clocks.length && !lines.some(line => action.test(line)
    || /즉시[^.\n]*(?:입출금|입금|출금)[^.\n]*(?:중단|중지)|(?:입출금|입금|출금)[^.\n]*즉시[^.\n]*(?:중단|중지)/.test(line))) return { retry: true };
  let symbols = [...new Set([...title.matchAll(/\(([A-Z0-9]{1,40})\)/g)].map(match => match[1]))];
  // Network-wide notices may list their affected assets only in the body.
  {
    const affected = [];
    const start = lines.findIndex(line => /대상\s*(?:디지털\s*)?자산|대상\s*(?:코인|종목)|지원\s*중단\s*자산/.test(line));
    if (start >= 0) for (const line of lines.slice(start, start + 1000)) {
      if (/(?:중단|중지)\s*(?:시점|기간|일시)|유의\s*사항/.test(line)) break;
      affected.push(...[...line.matchAll(/\(([A-Z0-9]{1,40})\)/g)].map(match => match[1]));
      const list = line.replace(/^[^:：|]*[:：|]/, '').split(/[,·]/).map(part => part.trim());
      if (list.length && list.every(part => /^(?=[A-Z0-9]*[A-Z])[A-Z0-9]{1,40}$/.test(part))) affected.push(...list);
    }
    if (affected.length) symbols = affected;
  }
  if (!symbols.length) return { retry: true };
  const scope = withdrawal ? '입출금' : '입금';
  const reasonLine = lines.find(line => /^(?:[-*•]\s*)?중단\s*사유\s*[:：|]/.test(line));
  const reason = reasonLine ? reasonLine.replace(/^[^:：|]*[:：|]\s*/, '') : /유의\s*(?:종목)?\s*지정/.test(title) ? '거래유의종목 지정에 따른 입금 중단' : '';
  return { notice: { symbols: [...new Set(symbols)], scope, title, reason, started: starts[0] || '공지 등록 시점 즉시 중단' } };
}

export function parseImmediateWalletNotice(row) { return walletNoticeDecision(row).notice || null; }

function designation(row) {
  const title = String(row.title || '');
  const match = /(?:거래\s*)?유의\s*종목\s*(?:으로\s*)?지정/.exec(title);
  if (!match || !walletNoticeCandidate(title) || /검토|가능성|예고|해제|연장|예정/.test(title)) return null;
  const symbols = [...new Set([...title.slice(0, match.index).matchAll(/\(([A-Z0-9]{1,40})\)/g)].map(m => m[1]))];
  return symbols.length ? { title, symbols, warning: true } : null;
}

export function walletNoticeMessages(notice, market, exposure, at) {
  const rows = new Map((market?.boards?.upbit || []).filter(row => row.pair === `${row.symbol}/KRW`).map(row => [row.symbol, row]));
  const details = notice.symbols.flatMap(symbol => {
    const asset = market?.upbitAssetNames?.[symbol];
    const official = asset?.symbol === symbol && asset.source === 'upbit_market_all';
    const quotes = notice.warning && official ? ['KRW', 'BTC'].filter(q => asset.active === true && asset.markets?.includes(q + '-' + symbol)) : rows.has(symbol) ? ['KRW'] : [];
    if (!quotes.length) return [];
    const info = exposure[`upbit:${symbol}`];
    let value = info?.valueKrw;
    if (notice.warning && value == null && quotes.includes('BTC') && info?.quantity != null) {
      const audit = market?.upbitAuditMarket?.[symbol], price = audit?.price;
      if (audit?.source === 'upbit_audit_market' && audit.symbol === symbol && price?.market === 'BTC-' + symbol && Number(price.priceKrw) > 0)
        value = Number(info.quantity) * Number(price.priceKrw);
    }
    if (!Number.isFinite(value) || value < 0 || value > WALLET_VALUE_LIMIT_KRW) return [];
    const name = String(rows.get(symbol)?.name || rows.get(symbol)?.koreanName || asset?.koreanName || symbol).replace(/[\r\n]/g, ' ').slice(0, 100);
    if (notice.warning) return [`${name}(${symbol}) · ${quotes.join('·')} · 업비트 내부시총 약 ${formatChainAlertKrw(value)}${info.quantityModified ? ' · 수정됨' : ''}`];
    return [`${name}(${symbol}) · 업비트 내부시총 약 ${formatChainAlertKrw(value)}${info.quantityModified ? ' · 수정됨' : ''}\n보유수량: ${info.quantity ?? '미확인'}개\n평가가격 기준: ${new Date(info.priceAt).toISOString()}${info.priceStale ? ' · 이전 가격' : ''}`];
  });
  const header = (notice.warning ? '[업비트 유의종목 지정]' : `[업비트 즉시 ${notice.scope} 중단 공지]`) + '\n' + notice.title.slice(0, 200) + '\n' + (notice.reason ? '사유: ' + notice.reason.slice(0, 100) + '\n' : '');
  const footer = (notice.warning ? '' : `\n\n중단 시점: ${notice.started.slice(0, 140)}`) + `\n내부시총은 보유수량×참조가격인 평가액이며 실시간 보유수량이 아닙니다.\nhttps://www.upbit.com/service_center/notice?id=${notice.id}`;
  const bytes = text => new TextEncoder().encode(text).byteLength;
  const pages = []; let page = header;
  for (const detail of details) {
    if (bytes(page + '\n' + detail + '\n' + footer) > 3000 && page !== header) { pages.push(page + footer); page = header; }
    page += '\n' + detail + '\n';
  }
  if (details.length) pages.push(page + footer);
  return pages;
}

export async function deliverWalletNotices(storage, rows, now, startedAt, readExposure, fetcher = fetch, afterEnqueue = () => {}) {
  ensureNativeTables(storage);
  const current = await storage.get(KEY);
  const baseline = current || { startedAt, seen: {} };
  let pending = false, retryMs = 0, captured = false;
  for (const row of rows.slice(0, 20)) {
    const id = identity(row), stamp = await revision(row), at = published(row);
    if (!/^(?:\d{1,16}|[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12})$/.test(id) || baseline.seen[id]?.revision === stamp) continue;
    const finish = async () => storage.transaction(async tx => {
      const latest = await tx.get(KEY) || baseline;
      latest.seen[id] = { revision: stamp, at: now };
      if (latest.refresh) delete latest.refresh[id];
      latest.seen = Object.fromEntries(Object.entries(latest.seen).sort((a, b) => b[1].at - a[1].at).slice(0, 700));
      await tx.put(KEY, latest);
    });
    if (!at || at < baseline.startedAt || at > now + 60000 || now - at > MAX_AGE || !walletNoticeCandidate(row.title || '')
      || !nativeWalletNoticesEnabled(storage)) {
      await finish(); continue;
    }
    try {
      const refresh = current?.refresh?.[id];
      const detail = typeof row.body === 'string' && !refresh ? row : /^\d+$/.test(String(row.id)) ? await upbitDetail(row, fetcher)
        : await resolveUpbitStreamNotice({ type: 'announcement', event_type: 'UPDATED', category: 'wallet', uuid: id, title: row.title,
          url: `https://www.upbit.com/service_center/notice?id=${id}`, first_listed_at: row.first_listed_at || row.listed_at }, fetcher, now);
      if (published(detail) !== at || now - published(detail) > MAX_AGE) throw new Error('wallet_notice_date_invalid');
      const decision = walletNoticeDecision(detail);
      const warning = designation(detail);
      if (decision.retry && !warning) {
        await storage.transaction(async tx => {
          const latest = await tx.get(KEY) || baseline;
          latest.refresh = Object.fromEntries([...Object.entries(latest.refresh || {}).filter(([, value]) => now - value < MAX_AGE), [id, now]].slice(-40));
          await tx.put(KEY, latest);
        });
        throw new Error('wallet_notice_body_pending');
      }
      const notice = warning || decision.notice;
      if (notice) {
        if (warning && decision.notice) notice.reason = '공지에서 즉시 ' + decision.notice.scope + ' 중단도 확인됨';
        notice.id = id;
        const targets = notice.symbols.map(symbol => ({ exchange: 'upbit', symbol }));
        const { market, exposure, revision: exposureRevision } = await readExposure(targets);
        const parts = walletNoticeMessages(notice, market, exposure, at);
        await storage.transaction(async tx => {
          const config = await tx.get('chain-alert-config-v1');
          if ((config?.exposureRevision || '') !== exposureRevision) throw new Error('wallet_valuation_changed');
          for (let part = 0; part < parts.length; part++) captureNativeAlert(storage, { sourceId: `upbit-wallet:${id}:${part}`,
            sourceGroup: 'upbit-wallets', kind: 'wallet', text: parts[part], at, expiresAt: at + MAX_AGE });
        });
        captured ||= parts.length > 0;
      }
      await finish();
    } catch (error) { pending = true; retryMs = Math.max(retryMs, error.retryMs || 0); }
  }
  if (!current && !await storage.get(KEY)) await storage.put(KEY, baseline);
  if (captured) afterEnqueue();
  return { pending, retryMs };
}
