import { writeFile, rm } from "node:fs/promises";
import { createOidcTokenProvider } from "./oidc-token.mjs";

const path = "upbit-listing-source.json";
await rm(path, { force: true });
try {
  const token = createOidcTokenProvider({ audience: "coin-board-auth-market-data" });
  const response = await fetch("https://coin-board-auth.dlatl20000.workers.dev/api/market-data?probeComparison=upbit_listing_source", {
    headers: { Authorization: `Bearer ${await token()}`, "X-Market-Data-Sync": "1" },
    signal: AbortSignal.timeout(45000),
  });
  if (!response.ok) {
    const failure = await response.json().catch(() => null);
    const reason = /^(?:notice_(?:http_\d{3}|feed_invalid|feed_empty|details_unavailable|response_limit)|source_(?:subrequest_limit|io_context|type_error|reference_error|timeout|runtime))$/.test(failure?.reason || "")
      ? failure.reason : ["store_duration_limit", "market_data_forward_failed", "upbit_listing_source_unavailable"].includes(failure?.error)
        ? failure.error : "unavailable";
    throw new Error("upbit_listing_source_http_" + response.status + ":" + reason);
  }
  const value = await response.json();
  if (value.version !== 1 || !Array.isArray(value.notices) || value.notices.length > 12) throw new Error("upbit_listing_source_invalid");
  await writeFile(path, JSON.stringify(value), { mode: 0o600 });
  console.log(JSON.stringify({ source: "protected_worker", notices: value.notices.length, incomplete: value.incomplete,
    fallbackError: value.fallbackError || "", checkedAt: value.checkedAt }));
  if (process.argv.includes("--verify") && value.incomplete) process.exitCode = 1;
} catch (error) {
  const reason = /^(?:upbit_listing_source_[a-z0-9_:]+|oidc_mint_failed:\d{3}|oidc_token_missing)$/.test(error?.message || "")
    ? error.message : error?.name || "unknown_error";
  console.log(JSON.stringify({ component: "upbit_listing_source", error: reason }));
  console.log("::warning::Worker listing source unavailable; direct official APIs and verified archives remain enabled.");
  if (process.argv.includes("--verify")) process.exitCode = 1;
}
