import { createOidcTokenProvider } from "./oidc-token.mjs";

const token = createOidcTokenProvider({ audience: "coin-board-auth-market-data" });
const board = process.argv.includes("--listings") ? "upbit_listings" : process.argv.includes("--coverage") ? "chain_monitor" : process.argv.includes("--send-test") ? "notification_test" : "notification_health";
const testSymbol = String(process.env.NOTIFICATION_TEST_SYMBOL || "").trim().toUpperCase();
if (testSymbol && (board !== "notification_test" || !/^[A-Z0-9]{1,30}$/.test(testSymbol))) throw new Error("invalid_notification_test_symbol");
const url = new URL("https://coin-board-auth.dlatl20000.workers.dev/api/market-data");
url.searchParams.set("probeComparison", board);
if (testSymbol) url.searchParams.set("testSymbol", testSymbol);
const headers = { Authorization: `Bearer ${await token()}`, "X-Market-Data-Sync": "1" };
if (testSymbol) {
  const healthUrl = new URL(url); healthUrl.searchParams.set("probeComparison", "notification_health"); healthUrl.searchParams.delete("testSymbol");
  const health = await fetch(healthUrl, { headers, signal: AbortSignal.timeout(30000) });
  if (!health.ok || (await health.json()).listingTestVersion !== 1) throw new Error("listing_test_not_supported");
}
const response = await fetch(url, {
  headers, signal: AbortSignal.timeout(30000),
});
if (!response.ok) throw new Error("notification_check_http_" + response.status);
const result = await response.json();
if (board === "upbit_listings") {
  console.log(JSON.stringify(result));
  if (!result.generatedAt || !Array.isArray(result.latest) || !result.latest.length) throw new Error("upbit_listing_data_missing");
} else if (board === "chain_monitor") {
  if (result.monitorVersion !== 19) throw new Error("chain_diagnostics_not_current");
  console.log(JSON.stringify({ monitorVersion: result.monitorVersion, checkedAt: result.checkedAt, stale: result.stale, cycle: result.cycle,
    coverage: result.coverage, holdingsCoverage: result.holdingsCoverage, unavailable: result.unavailable, degradedSources: result.degradedSources,
    notifications: { pending: result.notifications?.pending, lastError: result.notifications?.lastError,
      exchangeSources: result.notifications?.exchangeSources, blockAlertExchanges: result.notifications?.blockAlertExchanges,
      basePollIntervalMs: result.notifications?.fastNotices?.baseIntervalMs,
      upbitKeyConfigured: result.notifications?.upbitKeyConfigured === true,
      upbitStreamState: result.notifications?.fastNotices?.upbit?.state,
      upbitStreamError: result.notifications?.fastNotices?.upbit?.error || "",
      upbitPollSource: result.notifications?.fastNotices?.upbitPoll?.source,
      upbitPollIntervalMs: result.notifications?.fastNotices?.upbitPoll?.intervalMs } }));
} else {
  if (!result.ok || result.notificationHealthVersion !== 1) throw new Error("notification_check_failed");
  if (testSymbol && (result.testSymbol !== testSymbol || result.listingTestVersion !== 1)) throw new Error("listing_test_not_supported");
  console.log(JSON.stringify(result));
}
