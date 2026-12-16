import { createOidcTokenProvider } from "./oidc-token.mjs";

const token = createOidcTokenProvider({ audience: "coin-board-auth-market-data" });
const response = await fetch("https://coin-board-auth.dlatl20000.workers.dev/api/market-data?probeComparison=coin_detail", {
  headers: { Authorization: `Bearer ${await token()}`, "X-Market-Data-Sync": "1" }, signal: AbortSignal.timeout(30000),
});
const result = await response.json().catch(() => null);
if (!response.ok) {
  // Never print a forwarded exception: it may contain private data.
  const message = String(result?.message || "");
  const reason = [
    ["writes", /rows? written|writes?|write limit/i], ["reads", /rows? read|read limit/i],
    ["duration", /duration|GB-s/i], ["requests", /requests? limit|request quota|requests? per day/i],
    ["storage", /storage limit|disk.*full|SQLITE_FULL/i], ["quota", /quota|daily|free tier|limit exceeded|exceeded.*limit/i],
    ["overload", /overload/i], ["reset", /reset/i], ["timeout", /timeout/i], ["memory", /memory/i],
  ].filter(([, pattern]) => pattern.test(message)).map(([name]) => name);
  if (result?.error === "store_duration_limit") reason.push("duration", "quota");
  console.log(JSON.stringify({ status: response.status, forwarded: result?.error === "market_data_forward_failed", reason }));
  throw new Error("delivery_unavailable");
}
const { introduction, totalNews, pageItems } = result;
console.log(JSON.stringify({ introduction, totalNews, pageItems }));
if (introduction !== true || !(totalNews > 0 && pageItems > 0)) throw new Error("bitcoin_content_missing");
