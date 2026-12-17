/**
 * Swing plans for many market-report bundles in one process, for the backtest
 * (market_report_pipeline/swing_backtest.py). Same functions as scripts/swing/swingPlan.ts, so the
 * backtest trades exactly the candidates and levels the trading page and the account use.
 * No dates are read or converted: each entry carries the bundle's own tradeDate.
 *
 * An optional third argument draws candidates from that many top groups instead of the page's
 * CANDIDATE_GROUP_RANKS, for the selection review only (swing_selection, how many groups to use).
 *
 *   vite-node scripts/swing/swingPlanBatch.ts -- <bundle folder> <out.json> [group ranks]
 */
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import type { MarketReportBundle } from "../../src/api/marketReports";
import { swingPlan, swingResearch } from "../../src/features/swing-account/swingPlan";
import { CANDIDATE_GROUP_RANKS } from "../../src/features/trading/tradingRules";

const [folder, output, ranks] = process.argv.slice(2).filter((arg) => arg !== "--");
const topRanks = ranks === undefined ? CANDIDATE_GROUP_RANKS : Number(ranks);
if (!folder || !output || !Number.isInteger(topRanks) || topRanks < 1) {
  console.error("usage: vite-node scripts/swing/swingPlanBatch.ts -- <bundle folder> <out.json> [group ranks]");
  process.exit(2);
}
const plans = readdirSync(folder)
  .filter((name) => name.endsWith(".json"))
  .sort()
  .map((name) => JSON.parse(readFileSync(join(folder, name), "utf8")) as MarketReportBundle)
  .filter((bundle) => bundle.tradeDate)
  .map((bundle) => ({ ...swingPlan(bundle, topRanks), research: swingResearch(bundle, topRanks) }));
writeFileSync(output, JSON.stringify(plans));
