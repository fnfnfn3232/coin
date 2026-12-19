import { writeFile, rm } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import { createOidcTokenProvider } from "./oidc-token.mjs";

export async function fetchUpbitListingSource({ token, fetcher = fetch,
  wait = ms => new Promise(resolve => setTimeout(resolve, ms)) }) {
  let best;
  for (let attempt = 0; attempt < 3; attempt++) {
    let retryMs = 60000;
    try {
      const response = await fetcher("https://coin-board-auth.dlatl20000.workers.dev/api/market-data?probeComparison=upbit_listing_source", {
        headers: { Authorization: `Bearer ${await token()}`, "X-Market-Data-Sync": "1" },
        signal: AbortSignal.timeout(45000),
      });
      if (!response.ok) {
        const failure = await response.json().catch(() => null);
        const reason = /^(?:notice_(?:http_\d{3}|feed_invalid|feed_empty|details_unavailable|response_limit)|source_(?:subrequest_limit|io_context|type_error|reference_error|timeout|runtime))$/.test(failure?.reason || "")
          ? failure.reason : ["store_duration_limit", "market_data_forward_failed", "upbit_listing_source_unavailable"].includes(failure?.error)
            ? failure.error : "unavailable";
        const error = new Error("upbit_listing_source_http_" + response.status + ":" + reason);
        error.retryable = response.status === 429 || response.status === 503 && reason === "notice_http_429";
        const after = response.headers.get("Retry-After");
        error.retryMs = after && (/^\d+$/.test(after) ? Number(after) * 1000 : Date.parse(after) - Date.now());
        throw error;
      }
      const value = await response.json();
      if (value.version !== 1 || typeof value.incomplete !== "boolean"
        || !Array.isArray(value.notices) || value.notices.length > 12) throw new Error("upbit_listing_source_invalid");
      best = value;
      if (!value.incomplete) return value;
    } catch (error) {
      if (!error.retryable) throw error;
      retryMs = Math.max(60000, Number(error.retryMs) || 0);
      if (retryMs > 120000 || attempt === 2) { if (best) return best; throw error; }
    }
    if (attempt < 2) await wait(retryMs);
  }
  return best;
}

async function main() {
  const path = "upbit-listing-source.json";
  await rm(path, { force: true });
  try {
    const token = createOidcTokenProvider({ audience: "coin-board-auth-market-data" });
    const value = await fetchUpbitListingSource({ token });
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
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
