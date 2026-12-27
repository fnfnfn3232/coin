import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const workerUrl = new URL("./cloudflare-worker.js", import.meta.url);
const source = (await readFile(workerUrl, "utf8"))
  .replace("import { deliverWalletNotices, walletNoticeCandidate } from './wallet-notices.js';", (await readFile(new URL('./wallet-notices.js', import.meta.url), 'utf8')).replace(/^import .*$/gm, ''))
  .replace('import { manageNativeAlerts, handleNativeDevice, flushNativeAlerts, nativeDeliveryHealth } from "./native-alerts.js";', await readFile(new URL('./native-alerts.js', import.meta.url), 'utf8'))
  .replace('import { publishNativeRelease, nativeReleasePublisherAllowed, NATIVE_RELEASE_LIMIT } from "./native-updates.js";', await readFile(new URL('./native-updates.js', import.meta.url), 'utf8'))
  .replace("import { nativeUpdateResponse } from './native-updates.js';", '')
  .replace('import { buildChainAlertExposure, chainAlertStatus, deliverChainAlerts, deliverExchangeAlerts, manageChainAlerts } from "./chain-alerts.js";', (await readFile(new URL("./chain-alerts.js", import.meta.url), "utf8")).replace('import { publicChainMonitor, monitorChainRegistry } from "./chain-monitor.js";', ''))
  .replace('import { collectExchangeNotices, exchangeNoticeText, indexNoticeSpotListings, normalizeBinanceNoticeRelay, collectFastExchangeNotice, collectUpbitPoll, collectUpbitListingSource } from "./exchange-notices.js";', await readFile(new URL("./exchange-notices.js", import.meta.url), "utf8"))
  .replace('import { WorkerEntrypoint } from "cloudflare:workers";', 'class WorkerEntrypoint {}')
  .replace('import { FastExchangeNotices, manageUpbitNoticeKey } from "./fast-notices.js";', (await readFile(new URL("./fast-notices.js", import.meta.url), "utf8")).replace('import { normalizeBithumbNotices, resolveUpbitStreamNotice, readUpbitFeed, noticeRetryDelay, createUpbitNoticeFetcher } from "./exchange-notices.js";', ''))
  .replace('import { collectChainMonitor, readChainMonitor, publicChainMonitor, probeChainMonitorBatch } from "./chain-monitor.js";', await readFile(new URL("./chain-monitor.js", import.meta.url), "utf8"))
  .replace('import { parseBithumbInternalSupply, parseBithumbNetworks } from "./bithumb-audit.js";', await readFile(new URL("./bithumb-audit.js", import.meta.url), "utf8"))
  .replace('import { captureNativeAlert, cancelNativeGroup, pendingNativeChains } from "./native-alerts.js";', '')
  .replace('import "../comparison-identity.js";', await readFile(new URL("../comparison-identity.js", import.meta.url), "utf8"));
const testSource = `${source}\nexport { hasUnsafeBoardHtml, mediaHeaders, cleanBoardMediaFileName, normalizeMarketDataPayload, emptyMarketDataPayload };`;
const moduleUrl = `data:text/javascript;base64,${Buffer.from(testSource).toString("base64")}`;
const { hasUnsafeBoardHtml, mediaHeaders, cleanBoardMediaFileName, normalizeMarketDataPayload, emptyMarketDataPayload } = await import(moduleUrl);

const bybitRows = [{ contractId: "BTCUSDT", quoteAsset: "USDT", priceUsd: 100, marketCapUsd: 1000 }];
assert.deepEqual(normalizeMarketDataPayload({ boards: {}, futures: { bybit: bybitRows } }).futures.bybit, bybitRows);
assert.deepEqual(normalizeMarketDataPayload({ boards: {}, futures: {} }).futures.bybit, []);
assert.deepEqual(emptyMarketDataPayload().futures.bybit, []);

assert.equal(hasUnsafeBoardHtml({ htmlEnabled: true, body: "<p><strong>safe</strong></p>" }), false);
assert.equal(hasUnsafeBoardHtml({ htmlEnabled: true, body: "<script>alert(1)</script>" }), true);
assert.equal(hasUnsafeBoardHtml({ htmlEnabled: true, body: '<img src="https://example.com/a.png" onerror="alert(1)">' }), true);
assert.equal(hasUnsafeBoardHtml({ htmlEnabled: true, body: '<a href="javascript:alert(1)">link</a>' }), true);
assert.equal(hasUnsafeBoardHtml({ htmlEnabled: true, body: '<svg><script>alert(1)</script></svg>' }), true);

const safeImageHeaders = mediaHeaders({ fileName: "photo.png", contentType: "image/png", size: 10 });
assert.equal(safeImageHeaders.get("Content-Type"), "image/png");
assert.match(safeImageHeaders.get("Content-Disposition"), /^inline;/);

for (const media of [
  { fileName: "page.html", contentType: "text/html" },
  { fileName: "image.svg", contentType: "image/svg+xml" },
  { fileName: "page.html", contentType: "image/png" },
  { fileName: "photo.png", contentType: "text/html" },
  { fileName: "program.exe", contentType: "application/octet-stream" },
]) {
  const headers = mediaHeaders(media);
  assert.equal(headers.get("Content-Type"), "application/octet-stream");
  assert.match(headers.get("Content-Disposition"), /^attachment;/);
  assert.equal(headers.get("X-Content-Type-Options"), "nosniff");
}

assert.equal(cleanBoardMediaFileName("../bad\r\nname.html"), "_badname.html");

console.log("security regression checks passed");
