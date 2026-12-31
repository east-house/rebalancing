/**
 * Advances a portfolio account through the published reports after its last day: the same code
 * runs in the browser and in the publish pipeline (scripts/portfolio/c1Account.ts), which keeps
 * the shared C1 account. No dates are read or converted here; report dates come from the index.
 */
import { loadPortfolioCashQuote, loadPortfolioCoreQuote, loadPortfolioReport, loadPortfolioStrategyInputs, type PortfolioReportIndex, type PortfolioReportPayload, type PortfolioStrategyInputs } from "../../api/portfolioReport";
import { CASH_ETF, CORE_ETF, advanceAccount, strategyOf, withCashQuote, withCoreQuote, type DividendTable, type PortfolioAccount } from "./portfolioReportModel";
import { MissingStrategyInputs, h2bMidReached, holdsBil, splitsReviews } from "./portfolioStrategies";

/** Shares published report files between accounts updated together, so each file is downloaded once. */
export interface ReportLoadCache {
  reports: Map<string, Promise<PortfolioReportPayload>>;
  core: Map<string, Promise<Awaited<ReturnType<typeof loadPortfolioCoreQuote>>>>;
  cash: Map<string, Promise<Awaited<ReturnType<typeof loadPortfolioCashQuote>>>>;
  inputs: Map<string, Promise<PortfolioStrategyInputs>>;
}
export const createLoadCache = (): ReportLoadCache => ({ reports: new Map(), core: new Map(), cash: new Map(), inputs: new Map() });
/** Each caller receives its own copy so one account's calculation can never change another's input. */
function cached<T>(map: Map<string, Promise<T>> | undefined, key: string, load: () => Promise<T>): Promise<T> {
  if (!map) return load();
  let pending = map.get(key);
  if (!pending) { pending = load(); map.set(key, pending); }
  return pending.then(value => structuredClone(value));
}

async function loadInputs(days: string[], releaseId: string | undefined, into: Record<string, PortfolioStrategyInputs>, cache?: ReportLoadCache) {
  for (let i = 0; i < days.length; i += 4) {
    await Promise.all(days.slice(i, i + 4).filter(day => !into[day]).map(async day => {
      try { into[day] = await cached(cache?.inputs, day, () => loadPortfolioStrategyInputs(day, releaseId)); } catch { /* resolved lazily below */ }
    }));
  }
}

export async function updateAccount(account: PortfolioAccount, index: PortfolioReportIndex, cache?: ReportLoadCache, dividends: DividendTable = {}): Promise<PortfolioAccount> {
  const dates = index.reports.map(item => item.reportDate).filter(day => day >= account.startDate && day > (account.days.at(-1)?.reportDate ?? "")).sort();
  if (new Set(dates).size !== dates.length) throw new Error("보고서 목록에 중복 날짜가 있습니다.");
  const reports: PortfolioReportPayload[] = [];
  for (let i = 0; i < dates.length; i += 4) {
    reports.push(...await Promise.all(dates.slice(i, i + 4).map(async day => {
      const report = await cached(cache?.reports, day, () => loadPortfolioReport(day, index.releaseId));
      if (report.report_date_kst !== day || (index.releaseId && report.releaseId !== index.releaseId)) throw new Error("보고서 날짜 또는 게시 버전이 일치하지 않습니다.");
      let withCore;
      try { withCore = withCoreQuote(report, await cached(cache?.core, day, () => loadPortfolioCoreQuote(day, index.releaseId))); }
      catch (reason) {
        if (reason instanceof Error && reason.message.includes("미국장 기준일")) throw reason;
        throw new Error(`${day}: S&P 500 ETF(${CORE_ETF}) 종가 자료가 아직 게시되지 않았습니다. 'Backfill portfolio strategy inputs' 워크플로를 실행하면 생성됩니다.`);
      }
      if (!holdsBil(strategyOf(account))) return withCore;
      try { return withCashQuote(withCore, await cached(cache?.cash, day, () => loadPortfolioCashQuote(day, index.releaseId))); }
      catch (reason) {
        if (reason instanceof Error && reason.message.includes("미국장 기준일")) throw reason;
        throw new Error(`${day}: 단기국채 ETF(${CASH_ETF}) 종가 자료가 아직 게시되지 않았습니다. 'Backfill portfolio strategy inputs' 워크플로를 실행하면 생성됩니다.`);
      }
    })));
  }
  if (strategyOf(account) === "i1") return advanceAccount(account, reports, {}, dividends);
  // I2/C1 decide only on the start day and monthly review days; preload the first reports of each month.
  // H2b (and C1 since C1_SPLIT_FROM) also reviews its mid-month tranche on the report whose US session is the last one on or before the 15th.
  const inputs: Record<string, PortfolioStrategyInputs> = {};
  const mid = (i: number) => h2bMidReached(reports[i].signal_market_date, reports[i].proposed_execution_date);
  const usMonth = (i: number) => reports[i].signal_market_date.slice(0, 7);
  const firstMid = (i: number) => splitsReviews(strategyOf(account), dates[i]) && mid(i) && (i === 0 || !mid(i - 1) || usMonth(i) !== usMonth(i - 1));
  await loadInputs(dates.filter((day, i) => i === 0 || day.slice(0, 7) !== dates[i - 1].slice(0, 7) || (i > 1 && day.slice(0, 7) !== dates[i - 2].slice(0, 7))
    || firstMid(i) || (i > 0 && firstMid(i - 1))), index.releaseId, inputs, cache);
  for (let attempt = 0; attempt < 24; attempt++) {
    try { return advanceAccount(account, reports, inputs, dividends); }
    catch (error) {
      if (!(error instanceof MissingStrategyInputs) || inputs[error.day]) throw error;
      try { inputs[error.day] = await cached(cache?.inputs, error.day, () => loadPortfolioStrategyInputs(error.day, index.releaseId)); }
      catch { throw new Error(`${error.day}: I2·C1 계산 자료가 아직 게시되지 않았습니다. 이전 날짜는 'Backfill portfolio strategy inputs' 워크플로를 실행하면 생성됩니다.`); }
    }
  }
  throw new Error("I2·C1 계산 자료를 불러오지 못했습니다.");
}
