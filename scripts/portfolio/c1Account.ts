/**
 * Advances the shared C1 account for the publish pipeline (market_report_pipeline/c1_account.py)
 * with the same code the portfolio report page used in the browser (accountUpdate.ts). The
 * pipeline exports the published objects into a folder laid out by logical key
 * (portfolio-reports/index.json, portfolio-reports/<day>.json, .../core-quotes/<day>.json, ...);
 * this script answers the page's API requests from that folder. No dates are read or converted:
 * report dates come from the published index.
 *
 *   vite-node scripts/portfolio/c1Account.ts -- <objects-dir> <previous.json|-> <out.json> <start> <capital> <cash-share>
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import type { PortfolioReportIndex } from "../../src/api/portfolioReport";
import { updateAccount } from "../../src/features/portfolio-report/accountUpdate";
import { createAccount, type DividendTable, type PortfolioAccount } from "../../src/features/portfolio-report/portfolioReportModel";

const [folder, previousPath, output, start, capital, reserve] = process.argv.slice(2).filter((arg) => arg !== "--");
if (!folder || !previousPath || !output || !start || !capital || !reserve) {
  console.error("usage: vite-node scripts/portfolio/c1Account.ts -- <objects-dir> <previous.json|-> <out.json> <start> <capital> <cash-share>");
  process.exit(2);
}

/** The worker's /api/portfolio-reports routes, mapped to the exported logical keys. */
function logicalKey(url: string): string | null {
  const path = new URL(url, "https://local.invalid").pathname;
  if (path === "/api/portfolio-reports") return "portfolio-reports/index.json";
  const match = /^\/api\/portfolio-reports\/(\d{4}-\d{2}-\d{2})(\/strategy-inputs|\/core-quote|\/cash-quote)?$/.exec(path);
  if (!match) return null;
  const folders: Record<string, string> = { "/strategy-inputs": "strategy-inputs/", "/core-quote": "core-quotes/", "/cash-quote": "cash-quotes/" };
  return `portfolio-reports/${match[2] ? folders[match[2]] : ""}${match[1]}.json`;
}

globalThis.fetch = (async (input: RequestInfo | URL) => {
  const key = logicalKey(String(input instanceof Request ? input.url : input));
  const file = key ? join(folder, key) : "";
  if (!key || !existsSync(file)) return new Response("not found", { status: 404 });
  return new Response(readFileSync(file, "utf8"), { status: 200, headers: { "content-type": "application/json" } });
}) as typeof fetch;

// Written by market_report_pipeline/c1_account.py; a missing file only delays the credit to a later report.
const dividendFile = join(folder, "dividends.json");
const dividends: DividendTable = existsSync(dividendFile) ? JSON.parse(readFileSync(dividendFile, "utf8")) as DividendTable : {};

type Halt = { reportDate: string; reason: string };

/** Applies every report it can; a report whose inputs are missing stops the account just before it. */
async function advance(account: PortfolioAccount, index: PortfolioReportIndex): Promise<{ account: PortfolioAccount; halted: Halt | null }> {
  let reports = index.reports, halted: Halt | null = null;
  for (;;) {
    try {
      return { account: await updateAccount(account, { ...index, reports }, undefined, dividends), halted };
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      const day = /^(\d{4}-\d{2}-\d{2}): /.exec(reason)?.[1];
      if (!day || !reports.some((item) => item.reportDate >= day)) throw error;
      halted = { reportDate: day, reason };
      reports = reports.filter((item) => item.reportDate < day);
    }
  }
}

const index = JSON.parse(readFileSync(join(folder, "portfolio-reports/index.json"), "utf8")) as PortfolioReportIndex;
const previous = previousPath === "-" ? null : JSON.parse(readFileSync(previousPath, "utf8")) as PortfolioAccount & { shared?: unknown };
const base: PortfolioAccount = previous ? (({ shared: _, ...rest }) => rest)(previous) : createAccount(start, Number(capital), "c1", Number(reserve));
const result = await advance(base, index);
writeFileSync(output, JSON.stringify({ ...result.account, shared: { updatedAt: new Date().toISOString(), halted: result.halted } }));
