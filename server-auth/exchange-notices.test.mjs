import assert from "node:assert/strict";
import test from "node:test";
import '../comparison-identity.js';
import { collectExchangeNotices, collectFastExchangeNotice, collectUpbitPoll, parseExchangeNotice, exchangeNoticeLines, exchangeNoticeText, indexNoticeSpotListings, buildBinanceNoticeRelay, normalizeBinanceNoticeRelay, collectUpbitListingSource, createUpbitNoticeFetcher } from "./exchange-notices.js";

const at = Date.parse("2026-12-15T10:00:00Z");

test("live detail reads merge only in flight; background reuses only the same revision", async () => {
  const { upbitDetail } = await import("./exchange-notices.js");
  const row = { id: 123, title: "신규(NEW) 신규 거래지원 안내", first_listed_at: new Date(at).toISOString() };
  let calls = 0, background = 0;
  const liveFetcher = async () => {
    calls++;
    return Response.json({ data: { ...row, body: "KRW" } });
  };
  await Promise.all([upbitDetail(row, liveFetcher), upbitDetail(row, liveFetcher)]);
  assert.equal(calls, 1);
  const refresh = () => collectUpbitListingSource(async () => {
    background++;
    return Response.json({ data: { ...row, body: "updated" } });
  }, null, { liveFetcher, knownIds: ["123"], seedRows: [row], seedCheckedAt: Date.now(),
    latestFeed: () => ({ source: "pub_info", rows: [row], at: Date.now() }), wait: async () => {} });
  assert.equal((await refresh()).notices[0].body, "KRW");
  assert.equal(background, 0);
  await upbitDetail(row, liveFetcher);
  assert.equal(calls, 2);
  row.listed_at = new Date(at + 1000).toISOString();
  assert.equal((await refresh()).notices[0].body, "updated");
  assert.equal(background, 1);
});

test("both notice hosts respect the same cooldown; diagnostics exclude identifiers and response content", async () => {
  let clock = 100000, rejection;
  const calls = [];
  const fetcher = createUpbitNoticeFetcher(async () => {
    calls.push(clock);
    return calls.length === 2 ? new Response("private payload", { status: 429, headers: { "Retry-After": "19" } }) : new Response("");
  }, { now: () => clock, wait: async ms => { clock += ms; }, resumeAt: () => 103000, onLimit: row => { rejection = row; } });
  await fetcher("https://api-manager.upbit.com/api/v1/announcements/9912345");
  await fetcher("https://pub-info.upbit.com/api/v1/announcements?category=all&extra=secret");
  await fetcher("https://api-manager.upbit.com/api/v1/announcements?category=trade");
  assert.deepEqual(calls, [103000, 104200, 123200]);
  assert.deepEqual(rejection, { at: 104200, source: "pub_info", kind: "all", previousKind: "detail", gapMs: 1200,
    requests: 2, retryHeader: true, until: 123200 });
});

test("a queued auxiliary read yields to the later live request at cooldown expiry", async () => {
  let clock = 1000;
  const calls = [], waits = [];
  const fetcher = createUpbitNoticeFetcher(async url => {
    calls.push([url, clock]);
    return new Response("", { status: calls.length === 1 ? 429 : 200 });
  }, { now: () => clock, wait: ms => new Promise(resolve => waits.push({ ms, resolve })) });
  const feed = "https://pub-info.upbit.com/api/v1/announcements?category=all";
  const history = "https://api-manager.upbit.com/api/v1/announcements?category=trade";
  await fetcher(feed);
  const low = fetcher(history, {}, "background");
  const high = fetcher(feed);
  clock += 10000;
  waits.splice(0).forEach(item => item.resolve());
  await high;
  assert.deepEqual(calls, [[feed, 1000], [feed, 11000]]);
  clock += 1200;
  waits.shift().resolve();
  await low;
  assert.deepEqual(calls[2], [history, 12200]);
});

test("a cancelled background request cannot reserve a slot or block the next alert", async () => {
  let clock = 1000;
  const abort = new AbortController(), calls = [];
  const url = "https://pub-info.upbit.com/api/v1/announcements";
  const fetcher = createUpbitNoticeFetcher(async () => { calls.push(clock); return new Response(""); },
    { now: () => clock, backgroundWait: () => 2000, wait: async (ms, signal) => {
      abort.abort(); signal.throwIfAborted();
    } });
  await assert.rejects(fetcher(url, { signal: abort.signal }, "background"), { name: "AbortError" });
  await fetcher(url);
  assert.deepEqual(calls, [1000]);
});

test("concurrent requests cannot burst together when Retry-After expires", async () => {
  let clock = 1000;
  const calls = [], waits = [];
  const fetcher = createUpbitNoticeFetcher(async () => {
    calls.push(clock);
    return new Response("", { status: calls.length === 1 ? 429 : 200 });
  }, { now: () => clock, wait: ms => new Promise(resolve => waits.push({ ms, resolve })) });
  const url = "https://pub-info.upbit.com/api/v1/announcements";
  const first = fetcher(url);
  const pending = [fetcher(url), fetcher(url)];
  await first;
  clock += 10000;
  waits.splice(0).forEach(item => item.resolve());
  await Promise.resolve();
  assert.deepEqual(calls, [1000, 11000]);
  assert.equal(waits[0].ms, 1200);
  clock += 1200;
  waits.shift().resolve();
  await Promise.all(pending);
  assert.deepEqual(calls, [1000, 11000, 12200]);
});

test("fast polls and listing reads share start spacing and upstream retry-after without pacing unrelated APIs", async () => {
  let clock = 1000, limited = false;
  const calls = [];
  const fetcher = createUpbitNoticeFetcher(async url => {
    calls.push({ url, at: clock });
    return new Response("", { status: limited ? 429 : 200, headers: { "Retry-After": "60" } });
  }, { now: () => clock, wait: async ms => { clock += ms; } });
  const url = "https://pub-info.upbit.com/api/v1/announcements";
  await fetcher(url); await fetcher(url);
  assert.equal(calls[1].at - calls[0].at, 1200);
  limited = true; await fetcher(url);
  const blockedAt = clock;
  limited = false; await fetcher(url);
  assert.equal(clock - blockedAt, 60000);
  const before = clock;
  await fetcher("https://api.telegram.org/bot-fixture/getMe");
  assert.equal(clock, before);
});

test("listing documents use bounded official feeds, include all-category listings and preserve multi-asset bodies", async () => {
  const calls = [], title = "알파(AAA), 베타(BBB) 신규 거래지원 안내 (KRW, BTC 마켓)";
  const fetcher = async url => {
    calls.push(url);
    const parsed = new URL(url), id = parsed.pathname.split("/").at(-1);
    if (/^\d+$/.test(id)) return Response.json({ data: { id: Number(id), title, first_listed_at: new Date(at).toISOString(),
      body: "<table><tr><td>AAA, BBB</td><td>KRW, BTC</td><td>2026-12-15 19:00</td></tr></table>" } });
    return Response.json({ success: true, data: { notices: [{ id: parsed.searchParams.get("category") === "all" ? 124 : 123, title,
      first_listed_at: new Date(at).toISOString() }] } });
  };
  const result = await collectUpbitListingSource(fetcher, null, { wait: async () => {} });
  assert.equal(result.incomplete, false);
  assert.equal(result.notices.length, 2);
  assert.ok(result.notices.every(row => row.body.includes("AAA, BBB")));
  assert.equal(calls.length, 6, "duplicate feed entries never repeat detail requests");
  assert.ok(calls.every(url => url.startsWith("https://pub-info.upbit.com/api/v1/announcements")));
  calls.length = 0;
  await collectUpbitListingSource(fetcher, result, { wait: async () => {} });
  assert.equal(calls.length, 2, "the verified checkpoint stops older pages and unchanged bodies are reused");
  calls.length = 0;
  const incremental = await collectUpbitListingSource(fetcher, null, { wait: async () => {}, knownIds: ["123"] });
  assert.equal(incremental.notices.length, 2, "the all-category fallback still captures a new notice");
  assert.equal(incremental.incomplete, false);
  assert.equal(calls.length, 4);
  assert.ok(calls.every(url => !/[?&]page=[23]/.test(url)));
});

test("one unavailable detail stays incomplete while another official listing remains usable", async () => {
  const title = "알파(AAA) 신규 거래지원 안내 (BTC 마켓)";
  const result = await collectUpbitListingSource(async url => {
    if (url.includes("/123?")) return new Response("", { status: 503 });
    if (url.includes("/124?")) return Response.json({ data: { id: 124, title, body: "거래지원 개시 시점: 2026-12-15 19:00", first_listed_at: new Date(at).toISOString() } });
    return Response.json({ success: true, data: { notices: [123, 124].map(id => ({ id, title, first_listed_at: new Date(at).toISOString() })) } });
  }, null, { wait: async () => {} });
  assert.equal(result.incomplete, true);
  assert.deepEqual(result.notices.map(row => row.id), ["124"]);
});

test("an unavailable feed tries only the two fixed official origins and never reports empty healthy data", async () => {
  const calls = [];
  await assert.rejects(collectUpbitListingSource(async url => { calls.push(url); return new Response("", { status: 403 }); }, null, { wait: async () => {} }));
  assert.equal(calls.length, 2);
  assert.ok(calls[1].startsWith("https://api-manager.upbit.com/"));
});

test("a rate-limited listing source stops instead of trying another host or requesting more bodies", async () => {
  const calls = [];
  await assert.rejects(collectUpbitListingSource(async url => {
    calls.push(url);
    return new Response("", { status: 429, headers: { "Retry-After": "60" } });
  }, null, { wait: async () => {} }), error => error.retryMs >= 60000);
  assert.equal(calls.length, 1);
});

test("background updates reuse only a recent matching all-category feed, never instead of trade", async () => {
  const row = { id: 123, title: "notice", first_listed_at: new Date(at).toISOString() };
  for (const [source, age, expected] of [["pub_info", 1000, 0], ["api_manager", 1000, 1], ["pub_info", 10000, 1]]) {
    const calls = [];
    await collectUpbitListingSource(async url => {
      calls.push(url);
      return Response.json({ success: true, data: { notices: [row] } });
    }, null, { wait: async () => {}, knownIds: ["123"], latestFeed: () => ({ source, rows: [row], at: Date.now() - age }) });
    assert.equal(calls.filter(url => url.includes("category=trade")).length, 1);
    assert.equal(calls.filter(url => url.includes("category=all")).length, expected);
  }
});

test("background pagination stops on 429 before initiating any further body requests", async () => {
  const calls = [];
  await assert.rejects(collectUpbitListingSource(async url => {
    calls.push(url);
    if (url.includes("page=2&")) return new Response("", { status: 429 });
    return Response.json({ success: true, data: { notices: [{ id: 123, title: "알파(AAA) 신규 거래지원 안내" }] } });
  }, null, { wait: async () => {} }), error => error.retryMs >= 10000);
  assert.equal(calls.length, 2);
});

test("fresh official fast-feed observations are reused, while stale observations require a real feed read", async () => {
  const title = "알파(AAA) 신규 거래지원 안내 (BTC 마켓)", date = new Date(at).toISOString();
  for (const age of [1000, 120000]) {
    const calls = [];
    const fetcher = async url => {
      calls.push(url);
      return Response.json(url.includes("/123?") ? { data: { id: 123, title, body: "official body", first_listed_at: date } }
        : { success: true, data: { notices: [{ id: 123, title, first_listed_at: date }] } });
    };
    const result = await collectUpbitListingSource(fetcher, null, { knownIds: ["123"], wait: async () => {},
      seedRows: [{ id: 123, title, first_listed_at: date }], seedCheckedAt: Date.now() - age });
    assert.equal(result.notices.length, 1);
    assert.equal(calls.some(url => url.includes("category=trade")), age > 60000);
  }
});

test("an optional all-category outage preserves fully read primary trade notices", async () => {
  const title = "알파(AAA) 신규 거래지원 안내 (BTC 마켓)", date = new Date(at).toISOString();
  const result = await collectUpbitListingSource(async url => {
    if (url.includes("category=all")) return new Response("", { status: 429 });
    if (url.includes("/123?")) return Response.json({ data: { id: 123, title, body: "official body", first_listed_at: date } });
    return Response.json({ success: true, data: { notices: [{ id: 123, title, first_listed_at: date }] } });
  }, null, { knownIds: ["123"], wait: async () => {} });
  assert.equal(result.notices.length, 1);
  assert.equal(result.incomplete, false);
  assert.equal(result.fallbackError, "notice_http_429");
});

test("a throttled later article cannot discard another verified primary listing", async () => {
  const title = "알파(AAA) 신규 거래지원 안내 (BTC 마켓)", date = new Date(at).toISOString();
  const result = await collectUpbitListingSource(async url => {
    if (url.includes("/124?")) return new Response("", { status: 429 });
    if (url.includes("/123?")) return Response.json({ data: { id: 123, title, body: "official body", first_listed_at: date } });
    assert.ok(!url.includes("category=all"));
    return Response.json({ success: true, data: { notices: [123, 124].map(id => ({ id, title, first_listed_at: date })) } });
  }, null, { knownIds: ["123"], wait: async () => {} });
  assert.deepEqual(result.notices.map(item => item.id), ["123"]);
  assert.equal(result.incomplete, true);
});
const code = value => String(value).padStart(32, "0");
const tree = (...lines) => JSON.stringify({ node: "root", child: lines.map(text => ({ node: "element", tag: "p", child: [{ node: "text", text }] })) });
const upbit = (id, title, body = "") => ({ id, title, body, first_listed_at: new Date(at).toISOString() });
const binance = (id, title, body = "") => ({ id, code: code(id), title, body, publishDate: at });

test("domestic listings exclude promotional, wallet and schedule-only announcements", () => {
  for (const source of ["upbit", "bithumb"]) for (const title of [
    "알파(AAA) 신규 거래지원 안내 (KRW 마켓) 기념 이벤트",
    "알파(AAA) 원화 마켓 추가 기념 에어드롭",
    "알파(AAA) 원화 마켓 추가 거래 오픈 시간 변경",
    "알파(AAA) 신규 거래지원 안내 (KRW 마켓) 입출금 점검",
    "알파(AAA) 원화 마켓 추가 일정 변경",
    "알파(AAA) 원화 마켓 추가 취소",
  ]) assert.deepEqual(parseExchangeNotice(source, { ...upbit(1, title), publicationDateTime: "2026-12-15 19:00:00" }, at), [], title);
});

test("old pinned listings and old notices revised now cannot become new domestic alerts", () => {
  const old = { checkedAt: at - 3600000, startedAt: at - 86400000, seen: {} };
  for (const source of ["upbit", "bithumb"]) {
    const fresh = { ...upbit(1, "알파(AAA) 원화 마켓 추가"), publicationDateTime: "2026-12-15 19:00:00" };
    const stale = { ...fresh, id: 2, first_listed_at: new Date(at - 11 * 60000).toISOString(),
      publicationDateTime: "2026-12-15 18:49:00", listed_at: new Date(at).toISOString(), modifyDateTime: "2026-12-15 19:00:00" };
    const result = collectFastExchangeNotice({ [source]: old }, source, [stale, fresh], at);
    assert.deepEqual(result.events.map(event => event.symbols), [["AAA"]]);
    assert.equal(result.events[0].id.includes(":1:"), true);
    assert.equal(collectFastExchangeNotice(result.sources, source, [stale, fresh], at + 1000).events.length, 0);
    assert.equal(collectFastExchangeNotice({}, source, [fresh], at).events.length, 0);
  }
});

test("only unambiguous fresh KRW titles bypass detail; stale, mixed, revisions and other markets stay guarded", async () => {
  const previous = { upbit: { checkedAt: at - 1000, startedAt: at - 60000, seen: {} } };
  const notice = {id:123, first_listed_at:new Date(at).toISOString(), title:"디아(DIA) 신규 거래지원 안내 (KRW, BTC, USDT 마켓)"};
  let count = 0;
  const fetcher = async () => { count++; return new Response("", {status:429}); };
  const result = await collectUpbitPoll(previous, [notice], at, fetcher);
  assert.deepEqual(result.events[0].symbols, ["DIA"]);
  assert.equal((await collectUpbitPoll({}, [notice], at, fetcher)).events.length, 0);
  assert.equal((await collectUpbitPoll(previous, [notice], at + 601000, fetcher)).events.length, 0);
  assert.equal(count, 0);
  for (const item of [
    {...notice, title:"디아(DIA) 신규 거래지원 안내 (BTC, USDT 마켓)"},
    {...notice, title:"디아(DIA), 베타(BBB) 신규 거래지원 안내 (KRW, BTC 마켓)"},
    {...notice, title:"디아(DIA) 신규 거래지원 안내"},
    {...notice, listed_at:new Date(at + 1000).toISOString()}
  ]) {
    const pending = await collectUpbitPoll(previous, [item], at, fetcher);
    assert.equal(pending.events.length, 0);
    assert.equal(pending.pending, true);
  }
  assert.equal(count, 4);
});

test("one mixed listing alerts every KRW asset; revisions alert only newly added KRW assets", async () => {
  const title = "알파(AAA), 베타(BBB), 감마(CCC), 델타(DDD) 신규 거래지원 안내";
  const table = markets => "<table><tr><th>자산</th><th>마켓</th></tr>" + markets.map(([s, m]) => `<tr><td>(${s})</td><td>${m}</td></tr>`).join("") + "</table>";
  let row = { ...upbit(9, title), listed_at: new Date(at).toISOString(),
    body: table([["AAA", "KRW BTC"], ["BBB", "BTC"], ["CCC", "KRW"], ["DDD", "KRW BTC USDT"]]) };
  const fetcher = async () => Response.json({ data: row });
  let result = await collectUpbitPoll({ upbit: { checkedAt: at - 1000, startedAt: at - 60000, seen: {} } }, [row], at, fetcher);
  assert.deepEqual(result.events[0].symbols, ["AAA", "CCC", "DDD"]);
  row = { ...row, listed_at: new Date(at + 1000).toISOString(), body: table([["AAA", "KRW BTC"], ["BBB", "BTC KRW"], ["CCC", "KRW"], ["DDD", "KRW BTC USDT"]]) };
  result = await collectUpbitPoll(result.sources, [row], at + 1000, fetcher);
  assert.deepEqual(result.events[0].symbols, ["BBB"]);
  row = { ...row, listed_at: new Date(at + 2000).toISOString() };
  result = await collectUpbitPoll(result.sources, [row], at + 2000, fetcher);
  assert.equal(result.events.length, 0);
});

test("Upbit mixed-market tables include only the assets actually being listed in KRW", () => {
  const item = upbit(1, "알파(AAA), 베타(BBB), 감마(CCC) 신규 거래지원 안내", `<table><tr><th>디지털 자산</th><th>마켓</th></tr>
    <tr><td>알파(AAA)</td><td>KRW, BTC, USDT</td></tr><tr><td>베타(BBB)</td><td>BTC, USDT</td></tr><tr><td>감마(CCC)</td><td>USDT</td></tr></table>`);
  assert.deepEqual(parseExchangeNotice("upbit", item, at).map(event => event.symbols), [["AAA"]]);
  assert.deepEqual(parseExchangeNotice("upbit", upbit(2, "베타(BBB) 신규 거래지원 안내 (BTC, USDT 마켓)"), at), []);
  assert.deepEqual(parseExchangeNotice("upbit", upbit(3, "알파(AAA) KRW 마켓 디지털 자산 추가"), at)[0].symbols, ["AAA"]);
  assert.deepEqual(parseExchangeNotice("upbit", upbit(4, "알파(AAA) KRW 마켓 추가 취소"), at), []);
  assert.deepEqual(parseExchangeNotice("upbit", upbit(5, "알파(AAA) 거래지원 종료 안내"), at), []);
  const reordered = upbit(6, item.title, "<table><tr><th>디지털 자산</th><th>네트워크</th><th>지원 마켓</th></tr><tr><td>알파(AAA), 베타(BBB)</td><td>Ethereum</td><td>KRW, BTC</td></tr><tr><td>감마(CCC)</td><td>Ethereum</td><td>BTC</td></tr></table>");
  assert.deepEqual(parseExchangeNotice("upbit", reordered, at)[0].symbols, ["AAA", "BBB"]);
});

test("an incomplete fresh listing body cannot be permanently recorded as a non-listing", async () => {
  const row = upbit(8, "알파(AAA) 신규 거래지원 안내");
  const previous = { upbit: { checkedAt: at - 1000, startedAt: at - 60000, seen: {} } };
  const pending = await collectUpbitPoll(previous, [row], at, async () => Response.json({ data: row }));
  assert.equal(pending.pending, true);
  assert.equal(pending.sources.upbit.seen[8], undefined);
  assert.equal(previous.upbit.seen[8], undefined);
  const full = { ...row, body: "<table><tr><th>디지털 자산</th><th>마켓</th></tr><tr><td>알파(AAA)</td><td>KRW, BTC</td></tr></table>" };
  const result = await collectUpbitPoll(previous, [row], at + 2000, async () => Response.json({ data: full }));
  assert.deepEqual(result.events[0].symbols, ["AAA"]);
  const mixed = await collectUpbitPoll(previous, [{ ...row, id: 10 }, row], at + 3000, async url =>
    Response.json({ data: url.endsWith("/10") ? { ...full, id: 10 } : row }));
  assert.deepEqual(mixed.events[0].symbols, ["AAA"]);
  assert.equal(mixed.pending, true);
  assert.equal(mixed.sources.upbit.seen[8], undefined);
  assert.ok(mixed.sources.upbit.seen[10]);
});

test("Bithumb KRW additions do not confuse wallet, warning or BTC announcements with listings", () => {
  const item = { id: 123, title: "알파(AAA), 베타(BBB) 원화 마켓 추가 (거래 오픈 오후 3시 예정)", publicationDateTime: "2026-12-15 10:00:00" };
  const event = parseExchangeNotice("bithumb", item, at)[0];
  assert.deepEqual(event.symbols, ["AAA", "BBB"]); assert.equal(event.publishedAt, Date.parse("2026-12-15T01:00:00Z"));
  for (const title of ["알파(AAA) BTC 마켓 추가", "알파(AAA) 거래유의종목 지정", "알파(AAA) 원화 입출금 중단", "알파(AAA) 원화마켓 추가 기념 에어드랍 이벤트"])
    assert.deepEqual(parseExchangeNotice("bithumb", { ...item, title }, at), []);
});

test("Binance spot extracts explicit USDT trading pairs without admitting futures, margin, bots or other quotes", () => {
  const item = binance(1, "Binance Will List Alpha (AAA) with Seed Tag Applied", tree(
    "Binance will open trading for the following spot trading pairs at 2026-12-16 10:00 (UTC):",
    "AAA/USDT, AAA/USDC, AAA/TRY", "Deposits: You may deposit BBB via the USDT network."));
  assert.deepEqual(parseExchangeNotice("binance_spot", item, at)[0].symbols, ["AAA"]);
  assert.deepEqual(parseExchangeNotice("binance_spot", { ...item, title: "Binance Futures Will Launch AAAUSDT" }, at), []);
  assert.deepEqual(parseExchangeNotice("binance_spot", { ...item, title: "Binance Margin Will List Alpha (AAA)" }, at), []);
  assert.deepEqual(parseExchangeNotice("binance_spot", { ...item, body: tree("Binance will open trading bots for AAA/USDT") }, at), []);
  assert.deepEqual(parseExchangeNotice("binance_spot", { ...item, body: tree("Binance will open spot trading for AAA/USDC") }, at), []);
  assert.deepEqual(parseExchangeNotice("binance_spot", { ...item, body: tree("Binance will open trading against USDT pairs at 2026-12-16 10:00 (UTC)") }, at)[0].symbols, ["AAA"]);
  assert.deepEqual(parseExchangeNotice("binance_spot", { ...item, body: tree("Binance will open spot trading for 币安人生/USDT") }, at)[0].symbols, ["币安人生"]);
});

test("Binance USDT futures delisting is separate from spot, margin, coin-margined and expired notices", () => {
  const item = binance(2, "Binance Futures Will Delist Multiple USDⓈ-M Perpetual Contracts", tree(
    "Binance Futures will conduct an automatic settlement on AAAUSDT and BBBUSDT at 2026-12-16 10:00 (UTC), and will delist the contracts after settlement.",
    "Users will not be allowed to open new CCCUSDT positions before settlement."));
  const event = parseExchangeNotice("binance_futures", item, at)[0];
  assert.deepEqual(event.symbols, ["AAA", "BBB"]); assert.match(event.detail, /2026-12-16/);
  for (const title of ["Binance Will Delist AAA", "Binance Margin Will Delist AAAUSDT", "Binance Futures Delisting Postponed"])
    assert.deepEqual(parseExchangeNotice("binance_futures", { ...item, title }, at), []);
  assert.deepEqual(parseExchangeNotice("binance_futures", { ...item, body: tree("Binance Futures will delist BTCUSD_PERP at 2026-12-16 10:00 (UTC)") }, at), []);
  assert.deepEqual(parseExchangeNotice("binance_futures", item, at + 2 * 86400000), []);
});

test("official HTML and CMS trees become plain text, and notification links cannot point to arbitrary hosts", () => {
  assert.deepEqual(exchangeNoticeLines("<p>AAA &amp; BBB</p><p>Trading<br/>USDT</p>"), ["AAA & BBB", "Trading", "USDT"]);
  const event = parseExchangeNotice("bithumb", { id: 1, title: "알파(AAA) 원화 마켓 추가", publicationDateTime: "2026-12-15 10:00:00" }, at)[0];
  const text = exchangeNoticeText(event);
  assert.match(text, /AAA\/KRW/); assert.match(text, /한국시간/); assert.match(text, /https:\/\/feed.bithumb.com\/notice\/1/);
  assert.throws(() => exchangeNoticeText({ ...event, url: "https://www.binance.com.evil.example/" }), /notice_event_invalid/);
  assert.throws(() => exchangeNoticeText({ ...event, symbols: ["AAA\nspoof"] }), /notice_event_invalid/);
});

test('Upbit listing messages use the six homepage spot boards with USDT and USD quote policies', () => {
  const event = { id: 'upbit:999:upbit_krw_listing', source: 'upbit', kind: 'upbit_krw_listing', symbols: ['DIA', 'BBB', 'NONE'],
    title: '디아(DIA), 베타(BBB), 신규(NONE) 신규 거래지원 안내 (KRW 마켓)',
    url: 'https://www.upbit.com/service_center/notice?id=999', publishedAt: at, detectedAt: at };
  const row = (exchange, symbol, quote, patch = {}) => ({ exchange, symbol, pair: `${symbol}/${quote}`, englishName: symbol, ...patch });
  const market = { generatedAt: at / 1000, boards: {
    binance: [row('binance', 'DIA', 'USDT'), row('binance', 'BBB', 'BTC')],
    coinbase: [row('coinbase', 'DIA', 'USD'), row('coinbase', 'BBB', 'USDC')],
    robinhood: [row('robinhood', 'DIA', 'USD')], bybit: [row('bybit', 'BBB', 'USDT')],
    bitget: [row('bitget', 'DIA', 'USDT', { contractType: 'PERPETUAL' }), row('bitget', 'BBB', 'USDT', { spotTradingEndAt: at / 1000 - 1 })],
    gateio: [row('gateio', 'DIA', 'USDT'), row('gateio', 'BBB', 'USDT', { spotListingDate: '2099-01-01' })],
    kucoin: [row('kucoin', 'DIA', 'USDT')], bithumb: [row('bithumb', 'DIA', 'KRW')],
  }, futures: { bitget: [row('bitget', 'DIA', 'USDT')] } };
  const parts = exchangeNoticeText(event, market, { now: at, multipart: true });
  assert.equal(parts.length, 1);
  assert.match(parts[0], /DIA\/KRW \| 바이낸스\(USDT\) · 코인베이스\(USD\) · 로빈후드\(USD\) · 게이트아이오\(USDT\)/);
  assert.match(parts[0], /BBB\/KRW \| 바이비트\(USDT\)/);
  assert.match(parts[0], /NONE\/KRW \| 해외 현물 미확인/);
  assert.doesNotMatch(parts[0], /비트겟\(|쿠코인|빗썸\(/);
  assert.match(parts[0], /해외 현물: 홈페이지 자료로 1시간 주기 사전 준비/);
  const branded = exchangeNoticeText(event, { ...market, coinInfo: { DIA: { englishName: 'DIA', koreanName: '디아' } } }, { now: at });
  assert.match(branded, /DIA\/KRW \| 바이낸스\(USDT\) · 코인베이스\(USD\)/);
  const old = exchangeNoticeText(event, { ...market, generatedAt: at / 1000 - 21601 }, { now: at });
  assert.match(old, /DIA\/KRW \| 바이낸스\(USDT·이전 확인\)/);
  for (const patch of [null, { ...market, generatedAt: at / 1000 + 61 },
    { ...market, boards: { ...market.boards, upbit: {} } }]) {
    const text = exchangeNoticeText(event, patch, { now: at });
    assert.match(text, /DIA\/KRW \| 해외 현물 미확인/);
    assert.match(text, /notice\?id=999/);
    assert.doesNotMatch(text, /미상장/);
  }
  const degraded = exchangeNoticeText(event, { ...market, spotMarketStatus: { binance: { usePublicFeed: true } }, boards: { ...market.boards, bybit: [] } }, { now: at });
  assert.match(degraded, /바이낸스\(USDT·이전 확인\)/);
  assert.match(degraded, /일부 미확인/);
});

test('listing identity rejects ticker collisions and supports the existing reviewed native ticker aliases', () => {
  const event = { kind: 'upbit_krw_listing', symbols: ['AAA', 'BEAM'], title: '알파(AAA), 빔(BEAM) 원화 추가',
    url: 'https://www.upbit.com/service_center/notice?id=999', detectedAt: at, publishedAt: at };
  const market = { generatedAt: at / 1000, boards: {
    upbit: [{ symbol: 'AAA', englishName: 'Alpha' }, { symbol: 'BEAM', englishName: 'Beam' }],
    binance: [{ symbol: 'AAA', englishName: 'Different Project', pair: 'AAA/USDT' }, { symbol: 'BEAMX', englishName: 'Beam', pair: 'BEAMX/USDT' }],
    gateio: [{ symbol: 'BEAM', englishName: 'Beam', pair: 'BEAM/USDT' }],
  } };
  const text = exchangeNoticeText(event, market, { now: at });
  assert.match(text, /AAA\/KRW \| 해외 현물 미확인/);
  assert.match(text, /BEAM\/KRW \| 바이낸스\(USDT\)/);
  assert.doesNotMatch(text, /게이트아이오\(/);
});

test('ICNT Gate USDT spot enrichment accepts the verified official name variant from the prepared catalog', () => {
  const event = { kind: 'upbit_krw_listing', symbols: ['ICNT'], title: '임파서블클라우드네트워크(ICNT) 신규 거래지원 (KRW 마켓)',
    url: 'https://www.upbit.com/service_center/notice?id=999', detectedAt: at, publishedAt: at };
  const row = { exchange: 'gateio', symbol: 'ICNT', pair: 'ICNT/USDT', englishName: 'Impossible Cloud Network Token',
    spotTradingStartAt: 1751536800, marketIdentityVerified: true, marketCapKrw: 12300000000, capSource: 'spot_verified_reference' };
  const source = patch => ({ generatedAt: at / 1000, boards: {
    upbit: [{ symbol: 'ICNT', pair: 'ICNT/KRW', englishName: 'Impossible Cloud Network', koreanName: '임파서블클라우드네트워크' }],
    gateio: [{ ...row, ...patch }] } });
  const prepared = indexNoticeSpotListings(source());
  const text = exchangeNoticeText(event, prepared, { now: at });
  assert.match(text, /ICNT\/KRW \| 게이트아이오\(USDT\)/);
  assert.match(text, /시총 약 123억원/);
  for (const patch of [{ englishName: 'Unrelated Cloud Token' }, { pair: 'ICNT/BTC' }, { contractType: 'PERPETUAL' },
    { spotTradingEndAt: at / 1000 - 1 }, { spotTradingStartAt: at / 1000 + 60 }]) {
    assert.doesNotMatch(exchangeNoticeText(event, indexNoticeSpotListings(source(patch)), { now: at }), /게이트아이오\(/);
  }
  const retained = indexNoticeSpotListings({ generatedAt: at / 1000 + 86400, boards: { upbit: source().boards.upbit, gateio: [] } },
    { previousListings: prepared.noticeSpotInventory });
  assert.match(exchangeNoticeText(event, retained, { now: at + 86400000 }), /게이트아이오\(USDT·이전 확인\)/);
});

test('large multi-coin listings retain every asset and the source URL in bounded Telegram parts', () => {
  const symbols = Array.from({ length: 100 }, (_, i) => `COIN${i}`);
  const event = { kind: 'upbit_krw_listing', symbols, title: '여러 코인 원화 추가', detail: '일정'.repeat(350),
    url: 'https://www.upbit.com/service_center/notice?id=999', detectedAt: at, publishedAt: at };
  const market = { generatedAt: at / 1000, boards: Object.fromEntries(['binance', 'coinbase', 'robinhood', 'bybit', 'bitget', 'gateio'].map(exchange =>
    [exchange, symbols.map(symbol => ({ symbol, englishName: 'Asset ' + symbol, marketCapKrw: 36800000000, capSource: 'binance_exact',
      pair: `${symbol}/${['coinbase', 'robinhood'].includes(exchange) ? 'USD' : 'USDT'}` }))])) };
  const parts = exchangeNoticeText(event, market, { now: at, multipart: true });
  assert.ok(parts.length > 1);
  assert.ok(parts.every(text => text.length <= 3500 && text.includes(event.url)));
  assert.equal(parts.flatMap(text => text.split('\n')).filter(line => line.includes('시총 약 368억원')).length, 100);
  for (const symbol of symbols) assert.equal(parts.flatMap(text => text.split('\n')).filter(line => line.startsWith(`${symbol}/KRW | `)).length, 1);
});

test('prepared spot indexes retain identity and delisting guards without scanning or retaining full market data', () => {
  const event = { kind: 'upbit_krw_listing', symbols: ['DIA'], title: '디아(DIA) 원화 추가',
    url: 'https://www.upbit.com/service_center/notice?id=999', detectedAt: at, publishedAt: at };
  const market = { generatedAt: at / 1000, boards: { binance: [{ symbol: 'DIA', pair: 'DIA/USDT', englishName: 'DIA',
    priceUsd: 123, description: 'LONG DESCRIPTION', comparisonIdentity: { contracts: [['ethereum', '0x' + '1'.repeat(40)]] } }] },
    coinInfo: { DIA: { englishName: 'DIA', koreanName: '디아', sources: { upbit: { englishName: 'DIA',
      explorer: 'https://etherscan.io/token/0x' + '1'.repeat(40), description: 'LONG DESCRIPTION' } } } },
    spotTradingEnds: { binance: { 'DIA/USDT': { at: at / 1000 + 1 } } } };
  const indexed = indexNoticeSpotListings(market);
  const before = exchangeNoticeText(event, market, { now: at });
  assert.equal(indexed.boards, undefined);
  assert.equal(indexed.coinInfo, undefined);
  const candidate = indexed.noticeSpotIndex.native.get('binance:DIA')[0];
  assert.equal(candidate.priceUsd, undefined);
  assert.equal(candidate.description, undefined);
  assert.equal(candidate.comparisonIdentity.contracts.length, 1);
  Object.defineProperty(market, 'boards', { get() { throw new Error('must not scan original boards'); } });
  for (const map of [indexed.noticeSpotIndex.native, indexed.noticeSpotIndex.asset, indexed.noticeSpotIndex.canonical]) {
    map[Symbol.iterator] = () => { throw new Error('must use direct coin lookups, not a full scan'); };
  }
  assert.equal(exchangeNoticeText(event, indexed, { now: at }), before);
  assert.match(exchangeNoticeText(event, indexed, { now: at + 2000 }), /DIA\/KRW \| 해외 현물 미확인/);
  const mismatch = indexNoticeSpotListings({ generatedAt: at / 1000, boards: { upbit: [{ symbol: 'DIA', englishName: 'DIA',
    comparisonIdentity: { contracts: [['ethereum', '0x' + '2'.repeat(40)]] } }], binance: [candidate] } });
  assert.match(exchangeNoticeText(event, mismatch, { now: at }), /DIA\/KRW \| 해외 현물 미확인/);
});

test('listing market caps are preformatted in KRW eok, not dollars, FDV or total-supply estimates', () => {
  const event = { kind: 'upbit_krw_listing', symbols: ['DIA'], title: '디아(DIA) 원화 추가',
    url: 'https://www.upbit.com/service_center/notice?id=999', detectedAt: at, publishedAt: at };
  const base = { symbol: 'DIA', pair: 'DIA/USDT', englishName: 'DIA', koreanName: '디아', capSource: 'binance_exact', capUpdatedAt: at / 1000 };
  const make = patch => ({ generatedAt: at / 1000, fxUsdKrw: 1350, boards: { binance: [{ ...base, ...patch }] } });
  const render = market => exchangeNoticeText(event, indexNoticeSpotListings(market), { now: at });
  const krw = render(make({ marketCapKrw: 36800000000, marketCapUsd: 36800000000 / 1350, fdvKrw: 999000000000 }));
  assert.match(krw, /DIA\/KRW.*시총 약 368억원/);
  assert.match(krw, /시총 수집 기준:.*홈페이지 자료로 5분 주기 사전 준비 · 실시간 아님/);
  assert.doesNotMatch(krw, /\$|9990억원|시총.*달러/);
  assert.match(render(make({ marketCapKrw: 123450000000 })), /시총 약 1,234\.5억원/);
  assert.match(render(make({ marketCapUsd: 1000000 })), /시총 약 13\.5억원/);
  assert.match(render(make({ marketCapKrw: 570000000 })), /시총 약 5\.7억원/);
  assert.match(render(make({ marketCapKrw: 1000000 })), /시총 약 0\.01억원/);
  assert.match(render(make({ marketCapKrw: 36800000000, koreanName: 'DIA' })), /시총 약 368억원/);
  for (const patch of [{ fdvKrw: 36800000000 }, { priceUsd: 1, totalSupply: 1000000 }, { marketCapKrw: -1 },
    { marketCapKrw: Infinity }, { marketCapKrw: true }, { marketCapKrw: 36800000000, capSource: 'spot_launch_supply_estimate' },
    { marketCapKrw: 36800000000, capSource: 'futures_underlying_binance' }, { marketCapKrw: 36800000000, capUpdatedAt: at / 1000 + 61 },
    { marketCapKrw: 36800000000, capUpdatedAt: at / 1000 - 21601 }, { marketCapKrw: 36800000000, marketIdentityVerified: false }]) {
    const text = render(make(patch));
    assert.match(text, /DIA\/KRW.*시총 미확인/, JSON.stringify(patch));
    assert.match(text, /notice\?id=999/);
  }
  assert.match(render({ ...make({ marketCapUsd: 1000000 }), fxUsdKrw: null }), /시총 미확인/);
});

test('cap values refresh every five source minutes independently of the current listing catalog and preserve old source clocks', () => {
  const event = { kind: 'upbit_krw_listing', symbols: ['DIA'], title: '디아(DIA) 원화 추가',
    url: 'https://www.upbit.com/service_center/notice?id=999', detectedAt: at, publishedAt: at };
  const source = (elapsed, cap, name = 'DIA') => ({ generatedAt: at / 1000 + elapsed,
    coinInfo: { DIA: { englishName: name, koreanName: '디아' } }, boards: { binance: [{ symbol: 'DIA', pair: 'DIA/USDT', englishName: name,
      marketCapKrw: cap, capSource: 'binance_exact', capUpdatedAt: at / 1000 + elapsed }] } });
  const first = indexNoticeSpotListings(source(0, 36800000000));
  const early = indexNoticeSpotListings(source(299, 73600000000), { previousCaps: first.noticeMarketCaps });
  assert.equal(early.noticeMarketCaps, first.noticeMarketCaps);
  assert.match(exchangeNoticeText(event, early, { now: at + 299000 }), /시총 약 368억원/);
  const renewed = indexNoticeSpotListings(source(300, 73600000000), { previousCaps: early.noticeMarketCaps });
  assert.notEqual(renewed.noticeMarketCaps, first.noticeMarketCaps);
  assert.match(exchangeNoticeText(event, renewed, { now: at + 300000 }), /시총 약 736억원/);
  const legacy = { ...first.noticeMarketCaps, nextAttemptAt: at / 1000 + 10800 };
  const migrated = indexNoticeSpotListings(source(300, 73600000000), { previousCaps: legacy });
  assert.match(exchangeNoticeText(event, migrated, { now: at + 300000 }), /시총 약 736억원/);
  const missing = indexNoticeSpotListings(source(10800, null), { previousCaps: first.noticeMarketCaps });
  assert.equal(missing.noticeMarketCaps.native.get('DIA')[0].observedAt, at / 1000);
  assert.match(exchangeNoticeText(event, missing, { now: at + 10800000 }), /시총 약 368억원 \(이전 확인\)/);
  const failedFeed = source(10800, 73600000000);
  delete failedFeed.boards.binance[0].capUpdatedAt;
  failedFeed.refreshIssues = { binance: 'temporary source failure' };
  const retained = indexNoticeSpotListings(failedFeed, { previousCaps: first.noticeMarketCaps });
  assert.equal(retained.noticeMarketCaps.native.get('DIA')[0].observedAt, at / 1000);
  assert.match(exchangeNoticeText(event, retained, { now: at + 10800000 }), /시총 약 368억원 \(이전 확인\)/);
  const expired = indexNoticeSpotListings(source(21601, null), { previousCaps: missing.noticeMarketCaps });
  assert.match(exchangeNoticeText(event, expired, { now: at + 21601000 }), /시총 미확인/);
  const recycled = indexNoticeSpotListings(source(299, 73600000000, 'Different Project'), { previousCaps: first.noticeMarketCaps });
  assert.match(exchangeNoticeText(event, recycled, { now: at + 299000 }), /시총 미확인/);
  const expiryOnly = { ...first, generatedAt: at / 1000 + 21601 };
  assert.match(exchangeNoticeText(event, expiryOnly, { now: at + 21601000 }), /시총 미확인/);
});

test('hourly listing preparation is independent of five-minute caps, retries failures and applies confirmed ends without waiting an hour', () => {
  const row = symbol => ({ symbol, pair: `${symbol}/USDT`, englishName: symbol, capSource: 'binance_exact', marketCapKrw: 10000000000 });
  const make = (seconds, rows, extra = {}) => ({ generatedAt: at / 1000 + seconds, boards: { binance: rows }, ...extra });
  const first = indexNoticeSpotListings(make(0, [row('DIA')]));
  const cached = indexNoticeSpotListings(make(300, [row('DIA'), row('GUN')]), { previousListings: first.noticeSpotInventory, previousCaps: first.noticeMarketCaps });
  assert.equal(cached.noticeSpotIndex.native.has('binance:GUN'), false);
  assert.deepEqual(cached.noticeSpotInventory.binance, first.noticeSpotInventory.binance);
  assert.notEqual(cached.noticeMarketCaps, first.noticeMarketCaps);
  const hourly = indexNoticeSpotListings(make(3600, [row('DIA'), row('GUN')]), { previousListings: JSON.parse(JSON.stringify(cached.noticeSpotInventory)) });
  assert.equal(hourly.noticeSpotIndex.native.has('binance:GUN'), true);
  assert.equal(hourly.noticeSpotInventory.binance.checkedAt, at / 1000 + 3600);
  assert.equal(hourly.noticeSpotInventory.binance.nextAttemptAt, at / 1000 + 7200);
  const ended = indexNoticeSpotListings(make(3900, [row('DIA'), row('GUN')], { spotTradingEnds: { binance: { 'GUN/USDT': { at: at / 1000 + 3900 } } } }), { previousListings: hourly.noticeSpotInventory });
  assert.equal(ended.noticeSpotIndex.native.has('binance:GUN'), false);
  assert.equal(ended.noticeSpotInventory.binance.checkedAt, at / 1000 + 3600);
  assert.equal(ended.noticeSpotInventory.binance.nextAttemptAt, at / 1000 + 7200);
  const failed = indexNoticeSpotListings(make(7200, []), { previousListings: ended.noticeSpotInventory });
  assert.equal(failed.noticeSpotInventory.binance.delayed, true);
  assert.equal(failed.noticeSpotInventory.binance.checkedAt, at / 1000 + 3600);
  assert.equal(failed.noticeSpotInventory.binance.nextAttemptAt, at / 1000 + 7500);
  const beforeRetry = indexNoticeSpotListings(make(7499, [row('DIA'), row('NEW')]), { previousListings: failed.noticeSpotInventory });
  assert.equal(beforeRetry.noticeSpotIndex.native.has('binance:NEW'), false);
  const recovered = indexNoticeSpotListings(make(7500, [row('DIA'), row('NEW')]), { previousListings: beforeRetry.noticeSpotInventory });
  assert.equal(recovered.noticeSpotIndex.native.has('binance:NEW'), true);
  assert.equal(recovered.noticeSpotInventory.binance.delayed, false);
});

test('last confirmed spot listings outlive outages and missing rows until an explicit trading end, including after serialization', () => {
  const event = { kind: 'upbit_krw_listing', symbols: ['DIA'], title: '디아(DIA) 원화 추가',
    url: 'https://www.upbit.com/service_center/notice?id=999', detectedAt: at, publishedAt: at };
  const source = (seconds, rows, extra = {}) => ({ generatedAt: at / 1000 + seconds, boards: { binance: rows }, ...extra });
  const row = { symbol: 'DIA', pair: 'DIA/USDT', englishName: 'DIA', koreanName: '디아', marketCapKrw: 36800000000, capSource: 'binance_exact' };
  const first = indexNoticeSpotListings(source(0, [row]));
  const saved = JSON.parse(JSON.stringify(first.noticeSpotInventory));
  const week = 7 * 86400;
  const failed = indexNoticeSpotListings(source(week, [], { refreshIssues: { binance: 'unavailable' } }), { previousListings: saved, previousCaps: first.noticeMarketCaps });
  const text = exchangeNoticeText(event, failed, { now: at + week * 1000 });
  assert.match(text, /DIA\/KRW \| 바이낸스\(USDT·이전 확인\)/);
  assert.match(text, /시총 미확인/);
  assert.equal(failed.noticeSpotInventory.binance.checkedAt, at / 1000);
  const incomplete = indexNoticeSpotListings(source(week + 1, [{ symbol: 'BBB', pair: 'BBB/USDT' }]), { previousListings: failed.noticeSpotInventory });
  assert.match(exchangeNoticeText(event, incomplete, { now: at + (week + 1) * 1000 }), /바이낸스\(USDT·이전 확인\)/);
  const stopped = indexNoticeSpotListings(source(week + 2, [], { spotTradingEnds: { binance: { 'DIA/USDT': { at: at / 1000 + week } } } }), { previousListings: incomplete.noticeSpotInventory });
  assert.doesNotMatch(exchangeNoticeText(event, stopped, { now: at + (week + 2) * 1000 }), /바이낸스\(/);
  const retry = indexNoticeSpotListings(source(week + 3, [row], { refreshIssues: { binance: 'unavailable' } }),
    { previousListings: JSON.parse(JSON.stringify(stopped.noticeSpotInventory)) });
  assert.doesNotMatch(exchangeNoticeText(event, retry, { now: at + (week + 3) * 1000 }), /바이낸스\(/, 'a failed stale snapshot cannot resurrect a confirmed delisting');
  const relisted = indexNoticeSpotListings(source(week + 4, [row]), { previousListings: retry.noticeSpotInventory });
  assert.match(exchangeNoticeText(event, relisted, { now: at + (week + 4) * 1000 }), /바이낸스\(USDT\)/);
});

test('retained listing aliases and temporary trading pauses remain available without the original canonical snapshot', () => {
  const event = { kind: 'upbit_krw_listing', symbols: ['BEAM'], title: '빔(BEAM) 원화 추가',
    url: 'https://www.upbit.com/service_center/notice?id=999', detectedAt: at, publishedAt: at };
  const first = indexNoticeSpotListings({ generatedAt: at / 1000, boards: {
    upbit: [{ symbol: 'BEAM', englishName: 'Beam' }], binance: [{ symbol: 'BEAMX', pair: 'BEAMX/USDT', englishName: 'Beam' }],
  } });
  const failed = indexNoticeSpotListings({ generatedAt: at / 1000 + 86400, boards: { binance: [{ symbol: 'BEAMX', pair: 'BEAMX/USDT', englishName: 'Beam', tradingEnabled: false }] } },
    { previousListings: JSON.parse(JSON.stringify(first.noticeSpotInventory)) });
  assert.match(exchangeNoticeText(event, failed, { now: at + 86400000 }), /BEAM\/KRW \| 바이낸스\(USDT·이전 확인\)/);
});

test('failed cap preparation retries on the next five-minute snapshot without changing the retained source clock', () => {
  const event = { kind: 'upbit_krw_listing', symbols: ['DIA'], title: '디아(DIA) 원화 추가',
    url: 'https://www.upbit.com/service_center/notice?id=999', detectedAt: at, publishedAt: at };
  const make = (seconds, value) => ({ generatedAt: at / 1000 + seconds, boards: { binance: [{ symbol: 'DIA', pair: 'DIA/USDT', englishName: 'DIA', koreanName: '디아',
    capSource: 'binance_exact', marketCapKrw: value, capUpdatedAt: at / 1000 + seconds }] } });
  const first = indexNoticeSpotListings(make(0, 36800000000));
  const failed = indexNoticeSpotListings(make(10800, null), { previousCaps: first.noticeMarketCaps });
  assert.equal(failed.noticeMarketCaps.nextAttemptAt, at / 1000 + 11100);
  assert.equal(failed.noticeMarketCaps.native.get('DIA')[0].observedAt, at / 1000);
  const recovered = indexNoticeSpotListings(make(11100, 73600000000), { previousCaps: failed.noticeMarketCaps });
  assert.equal(recovered.noticeMarketCaps.retryNeeded, false);
  assert.match(exchangeNoticeText(event, recovered, { now: at + 11100000 }), /시총 약 736억원/);
  const empty = indexNoticeSpotListings(make(0, null));
  assert.equal(empty.noticeMarketCaps.retryNeeded, true);
  assert.equal(empty.noticeMarketCaps.nextAttemptAt, at / 1000 + 300);
  const firstRecovered = indexNoticeSpotListings(make(300, 36800000000), { previousCaps: empty.noticeMarketCaps });
  assert.match(exchangeNoticeText(event, firstRecovered, { now: at + 300000 }), /시총 약 368억원/);
});

test('market caps keep the shared native ticker aliases and contract collision checks', () => {
  const event = { kind: 'upbit_krw_listing', symbols: ['BEAM'], title: '빔(BEAM) 원화 추가',
    url: 'https://www.upbit.com/service_center/notice?id=999', detectedAt: at, publishedAt: at };
  const make = contract => ({ generatedAt: at / 1000, boards: {
    upbit: [{ symbol: 'BEAM', pair: 'BEAM/KRW', englishName: 'Beam', comparisonIdentity: { contracts: [['ethereum', '0x' + '1'.repeat(40)]] } }],
    binance: [{ symbol: 'BEAMX', pair: 'BEAMX/USDT', englishName: 'Beam', capSource: 'binance_exact', marketCapKrw: 36800000000,
      comparisonIdentity: { contracts: [['ethereum', '0x' + contract.repeat(40)]] } }],
  } });
  assert.match(exchangeNoticeText(event, indexNoticeSpotListings(make('1')), { now: at }), /BEAM\/KRW.*시총 약 368억원/);
  assert.match(exchangeNoticeText(event, indexNoticeSpotListings(make('2')), { now: at }), /BEAM\/KRW.*시총 미확인/);
});

function feeds() {
  let now = at, offline = new Set(); const calls = [];
  const markets = Array.from({ length: 220 }, (_, index) => ({ baseAsset: `ASSET${index}`, quoteAsset: "USDT", trading: 1, tags: index === 0 ? ["Monitoring"] : [] }));
  const rows = {
    upbit: [upbit(1, "기존 공지")], bithumb: [{ id: 1, title: "기존 공지", publicationDateTime: "2026-12-15 10:00:00" }],
    binance_spot: [binance(1, "Old article")], binance_futures: [binance(2, "Old article")], binance_tags: markets,
  };
  const fetcher = async (raw, options) => {
    const url = new URL(raw); calls.push(raw);
    assert.equal(options.redirect, "manual");
    const source = url.hostname.endsWith("upbit.com") ? "upbit" : url.hostname === "gw.bithumb.com" ? "bithumb"
      : url.pathname.includes("symbol/list") ? "binance_tags" : url.searchParams.get("catalogId") === "161" ? "binance_futures" : "binance_spot";
    if (offline.has(source)) return new Response("unavailable", { status: 503 });
    if (/\/announcements\/\d+$/.test(url.pathname)) return Response.json({ success: true, data: rows.upbit.find(row => String(row.id) === url.pathname.split("/").at(-1)) });
    if (url.pathname.endsWith("detail/query")) return Response.json({ code: "000000", data: [...rows.binance_spot, ...rows.binance_futures].find(row => row.code === url.searchParams.get("articleCode")) });
    return Response.json(source === "upbit" ? { success: true, data: { notices: rows[source] } }
      : source === "bithumb" ? { status: 200, data: rows[source] }
        : { code: "000000", data: source === "binance_tags" ? rows[source] : { articles: rows[source] } });
  };
  return { rows, calls, offline, fetcher, now: () => now, advance: () => { now += 60000; } };
}

test("first collection is silent; new notices, not old pinned articles, are recovered without visitor activity or duplicate sends", async () => {
  const f = feeds(); let result = await collectExchangeNotices({}, f.fetcher, f.now());
  assert.equal(result.events.length, 0); assert.equal(f.calls.length, 5); assert.equal(Object.keys(result.sources).length, 5);
  const firstCalls = f.calls.length;
  result = await collectExchangeNotices(result.sources, f.fetcher, f.now()); assert.equal(f.calls.length, firstCalls);
  f.advance();
  f.rows.upbit.unshift(upbit(3, "신규(NEW) KRW 마켓 디지털 자산 추가"), { ...upbit(2, "과거(OLD) KRW 마켓 디지털 자산 추가"), first_listed_at: "2026-12-01T00:00:00Z" });
  f.rows.bithumb.unshift({ id: 2, title: "신규(NEW) 원화 마켓 추가", publicationDateTime: "2026-12-15 19:00:30" });
  result = await collectExchangeNotices(result.sources, f.fetcher, f.now());
  assert.deepEqual(result.events.map(event => event.kind), ["upbit_krw_listing", "bithumb_krw_listing"]);
  f.advance(); const repeated = await collectExchangeNotices(result.sources, f.fetcher, f.now()); assert.equal(repeated.events.length, 0);
});

test("monitoring tag add/remove requires a complete valid USDT catalog, and disappearance is not removal", async () => {
  const f = feeds(); let result = await collectExchangeNotices({}, f.fetcher, f.now());
  f.advance(); f.rows.binance_tags[0].tags = []; f.rows.binance_tags[1].tags = ["Monitoring"];
  result = await collectExchangeNotices(result.sources, f.fetcher, f.now());
  assert.deepEqual(result.events.map(event => [event.kind, event.symbols[0]]), [["binance_monitoring_removed", "ASSET0"], ["binance_monitoring_added", "ASSET1"]]);
  const baseline = result.sources.binance_tags.markets;
  f.advance(); f.offline.add("binance_tags"); result = await collectExchangeNotices(result.sources, f.fetcher, f.now());
  assert.equal(result.events.length, 0); assert.deepEqual(result.sources.binance_tags.markets, baseline); assert.match(result.sources.binance_tags.error, /notice_http_503/);
  f.advance(); f.offline.clear(); f.rows.binance_tags.splice(1, 1); result = await collectExchangeNotices(result.sources, f.fetcher, f.now());
  assert.equal(result.events.length, 0);
  f.advance(); f.rows.binance_tags[0].tags = undefined; result = await collectExchangeNotices(result.sources, f.fetcher, f.now());
  assert.equal(result.events.length, 0); assert.equal(result.sources.binance_tags.error, "notice_tags_invalid");
});

test("one failed source does not suppress others, and failed detail reads retry without committing a cursor", async () => {
  const f = feeds(); let result = await collectExchangeNotices({}, f.fetcher, f.now());
  f.advance(); f.offline.add("upbit");
  f.rows.upbit.unshift(upbit(2, "신규(NEW) KRW 마켓 디지털 자산 추가"));
  f.rows.bithumb.unshift({ id: 2, title: "신규(NEW) 원화 마켓 추가", publicationDateTime: "2026-12-15 19:00:30" });
  result = await collectExchangeNotices(result.sources, f.fetcher, f.now());
  assert.deepEqual(result.events.map(event => event.source), ["bithumb"]); assert.equal(result.sources.upbit.seen["2"], undefined);
  f.advance(); f.offline.clear(); result = await collectExchangeNotices(result.sources, f.fetcher, f.now());
  assert.deepEqual(result.events.map(event => event.source), ["upbit"]); assert.equal(result.sources.upbit.error, "");
});

test("oversized JSON and redirected feeds cannot become healthy collection checkpoints", async () => {
  for (const response of [() => new Response("x".repeat(3000001)), () => new Response("", { status: 302, headers: { Location: "https://evil.example/" } }), () => Response.json({ code: "000000", data: [] })]) {
    const result = await collectExchangeNotices({}, async () => response(), at);
    assert.equal(result.events.length, 0); assert.ok(Object.values(result.sources).every(source => source.error && !source.checkedAt));
  }
});

test("the authenticated relay is schema-bounded, rejects stale/forged source data and uses official article identities", async () => {
  const f = feeds();
  f.rows.binance_spot.unshift(binance(3, "Binance Will List New (NEW)", tree("Binance will open spot trading for NEW/USDT at 2026-12-16 10:00 (UTC)")));
  const relay = normalizeBinanceNoticeRelay(await buildBinanceNoticeRelay(f.fetcher, f.now()), f.now());
  assert.equal(Object.keys(relay.sources).length, 3); assert.equal(relay.sources.binance_spot.entries[0].events[0].symbols[0], "NEW");
  for (const modify of [value => { value.version = 2; }, value => { value.sources.binance_spot.checkedAt -= 16 * 60000; },
    value => { value.sources.binance_spot.entries[0].events[0].url = "https://evil.example/"; },
    value => { value.sources.binance_tags.markets.ASSET0 = "true"; }, value => { value.sources.binance_tags.markets = {}; },
    value => { value.sources.binance_spot.entries[0].events[0].kind = "upbit_krw_listing"; }]) {
    const bad = structuredClone(relay); modify(bad); assert.throws(() => normalizeBinanceNoticeRelay(bad, f.now()), /notice_relay_invalid/);
  }
});

test("fresh official relay data works despite Cloudflare 403, never renews source clocks, and cannot reverse a newer direct tag observation", async () => {
  const f = feeds(); let relay = normalizeBinanceNoticeRelay(await buildBinanceNoticeRelay(f.fetcher, f.now()), f.now());
  for (const key of ["binance_spot", "binance_futures", "binance_tags"]) f.offline.add(key);
  let result = await collectExchangeNotices({}, f.fetcher, f.now(), relay);
  assert.equal(result.events.length, 0); assert.equal(result.sources.binance_tags.transport, "github_relay");
  f.advance();
  result = await collectExchangeNotices(result.sources, f.fetcher, f.now(), relay);
  assert.equal(result.sources.binance_tags.checkedAt, at, "polling the same relay is not a fresh Binance observation");
  f.offline.clear(); f.rows.binance_tags[0].tags = []; f.rows.binance_tags[1].tags = ["Monitoring"];
  f.rows.binance_spot.unshift({ ...binance(3, "Binance Will List New (NEW)", tree("Binance will open spot trading for NEW/USDT")), publishDate: f.now() });
  relay = normalizeBinanceNoticeRelay(await buildBinanceNoticeRelay(f.fetcher, f.now()), f.now());
  f.offline.add("binance_tags"); f.offline.add("binance_spot");
  result = await collectExchangeNotices(result.sources, f.fetcher, f.now() + 60000, relay);
  assert.deepEqual(result.events.map(event => event.kind), ["binance_usdt_listing", "binance_monitoring_removed", "binance_monitoring_added"]);
  const last = result.sources.binance_tags.checkedAt;
  result = await collectExchangeNotices(result.sources, f.fetcher, f.now() + 16 * 60000, relay);
  assert.equal(result.events.length, 0); assert.equal(result.sources.binance_tags.checkedAt, last); assert.equal(result.sources.binance_tags.error, "notice_http_503");
  const newer = { binance_tags: { checkedAt: f.now() + 10000, markets: { ...relay.sources.binance_tags.markets, ASSET0: true } } };
  result = await collectExchangeNotices(newer, f.fetcher, f.now() + 70000, relay);
  assert.equal(result.events.some(event => event.kind === "binance_monitoring_removed"), false);
});
