import { describe, expect, it } from "vitest";
import type { PortfolioReportPayload, PortfolioStrategyInputs } from "../../api/portfolioReport";
import { fixture } from "./accountTestData";
import { accountTargets } from "./portfolioTargets";
import { advanceAccount, createAccount, type PortfolioAccount } from "./portfolioReportModel";
import { C1_SPLIT_FROM, splitsReviews, takesProfit } from "./portfolioStrategies";

/** Report date, US session it closes on and next US session, around the change (2027-01-01 is a US holiday). */
const DAYS = [["2026-12-29", "2026-12-28", "2026-12-29"], ["2026-12-30", "2026-12-29", "2026-12-30"], ["2026-12-31", "2026-12-30", "2026-12-31"], ["2027-01-01", "2026-12-31", "2027-01-04"],
  ["2027-01-04", "2026-12-31", "2027-01-04"], ["2027-01-05", "2027-01-04", "2027-01-05"], ["2027-01-06", "2027-01-05", "2027-01-06"],
  ["2027-01-07", "2027-01-06", "2027-01-07"], ["2027-01-08", "2027-01-07", "2027-01-08"], ["2027-01-11", "2027-01-08", "2027-01-11"],
  ["2027-01-12", "2027-01-11", "2027-01-12"], ["2027-01-13", "2027-01-12", "2027-01-13"], ["2027-01-14", "2027-01-13", "2027-01-14"],
  ["2027-01-15", "2027-01-14", "2027-01-15"], ["2027-01-18", "2027-01-15", "2027-01-19"], ["2027-01-19", "2027-01-15", "2027-01-19"],
  ["2027-01-20", "2027-01-19", "2027-01-20"]] as const;
const closeFrom = (prices: Record<string, number>, ticker: string, day: string, value: number) => ({ ...prices, [`${ticker}|${day}`]: value });
/** Every close is the fixture's 100 (SPYM 50, BIL 90) except a ticker's own price from a US session on. */
function reportsWith(prices: Record<string, number>, until: string): PortfolioReportPayload[] {
  return DAYS.filter(([day]) => day <= until).map(([day, market, execution]) => {
    const report = fixture(day, market, execution);
    const quotes = Object.fromEntries(Object.entries(report.quotes).map(([ticker, quote]) => {
      const from = Object.keys(prices).filter(key => key.startsWith(`${ticker}|`) && key.slice(ticker.length + 1) <= market).sort().at(-1);
      return [ticker, from ? { ...quote, close: prices[from] } : quote];
    }));
    return { ...report, quotes };
  });
}
function inputsFor(reports: PortfolioReportPayload[]): Record<string, PortfolioStrategyInputs> {
  const returns = Object.fromEntries(["IVV", "A", "B", "C", "D", "Z"].map((ticker, k) =>
    [ticker, Array.from({ length: 252 }, (_, t) => 0.001 + 0.01 * Math.sin(t * (k + 1) * 0.7))]));
  return Object.fromEntries(reports.map(report => [report.report_date_kst, { report_date_kst: report.report_date_kst, signal_market_date: report.signal_market_date, returns,
    i2: { ivv_weight: 0.2, stock_cap_each_full_kelly: 0.4, stock_budget_full_kelly: 0.8, kelly_fraction: 0.5, lookback: 252, min_observations: 126, fee_daily: 0 } } as unknown as PortfolioStrategyInputs]));
}
function run(prices: Record<string, number>, until: string, capital = 100000): PortfolioAccount {
  const reports = reportsWith(prices, until);
  return advanceAccount(createAccount("2026-12-29", capital, "c1"), reports, inputsFor(reports));
}
const dayOf = (account: PortfolioAccount, day: string) => account.days.find(item => item.reportDate === day)!;
const sharesOn = (account: PortfolioAccount, day: string, ticker: string) => dayOf(account, day).holdings.find(item => item.ticker === ticker)?.shares ?? 0;
const largest = (account: PortfolioAccount) => [...dayOf(account, "2026-12-31").holdings].filter(item => !["SPYM", "BIL"].includes(item.ticker)).sort((a, b) => b.value - a.value)[0].ticker;

describe("C1 from the 2027-01-01 report: two review dates and half sold at +10%", () => {
  it("starts on the 2027-01-01 report and leaves the other methods as they were", () => {
    expect(C1_SPLIT_FROM).toBe("2027-01-01");
    expect([splitsReviews("c1", "2026-12-31"), splitsReviews("c1", "2027-01-01"), splitsReviews("h2b", "2026-08-17"), splitsReviews("i2", "2027-01-01")]).toEqual([false, true, true, false]);
    expect([takesProfit("c1", "2026-12-31"), takesProfit("c1", "2027-01-01"), takesProfit("h2b", "2027-01-01")]).toEqual([false, true, false]);
  });
  it("sets both halves on the first report, then only the mid-month half on the report of the last US session up to the 15th", () => {
    const account = run({}, "2027-01-20");
    const first = dayOf(account, "2027-01-01");
    expect(first.pending!.reason).toMatch(/^월간 점검: C1 월말 묶음 갱신/);
    expect(first.pending!.executionDate).toBe("2027-01-04");
    expect(first.explanation!.join(" ")).toContain("두 묶음을 모두 이 보고서로 계산");
    expect(dayOf(account, "2027-01-15").pending).toBeNull();
    const mid = dayOf(account, "2027-01-18");
    expect(mid.pending!.reason).toMatch(/^월중 점검: C1 월중 묶음 갱신/);
    expect([mid.pending!.signalDate, mid.pending!.executionDate]).toEqual(["2027-01-15", "2027-01-19"]);
    expect([account.tranches!.a!.reportDate, account.tranches!.b!.reportDate]).toEqual(["2027-01-01", "2027-01-18"]);
    expect(dayOf(account, "2027-01-20").pending).toBeNull();
  });
  it("does not sell a 10% gain before the change", () => {
    const ticker = largest(run({}, "2026-12-31"));
    expect(dayOf(run(closeFrom({}, ticker, "2026-12-30", 130), "2026-12-31"), "2026-12-31").pending).toBeNull();
    expect(run({}, "2026-12-31").halved).toBeUndefined();
  });
  it("sells half at the next US close once the gain on the average cost reaches 10%, and puts the money in BIL", () => {
    const ticker = largest(run({}, "2026-12-31"));
    const account = run(closeFrom({}, ticker, "2027-01-05", 112), "2027-01-07");
    const signal = dayOf(account, "2027-01-06");
    expect(signal.pending).toMatchObject({ profitOnly: true, halve: [ticker], executionDate: "2027-01-06" });
    expect(signal.pending!.reason).toMatch(/^수익 확보/);
    const before = sharesOn(account, "2027-01-06", ticker), done = dayOf(account, "2027-01-07");
    expect(sharesOn(account, "2027-01-07", ticker)).toBe(Math.floor(before / 2));
    expect(done.trades.map(trade => [trade.ticker, trade.side])).toEqual([[ticker, "SELL"], ["BIL", "BUY"]]);
    expect(done.trades[0].realizedPnl).toBeGreaterThan(0);
    for (const held of dayOf(account, "2027-01-06").holdings.filter(item => ![ticker, "BIL"].includes(item.ticker))) expect(sharesOn(account, "2027-01-07", held.ticker)).toBe(held.shares);
    expect(done.targetWeights![ticker]).toBeCloseTo(signal.targetWeights![ticker] / 2, 9);
    expect(Object.values(done.targetWeights!).reduce((sum, value) => sum + value, 0)).toBeCloseTo(1, 9);
    expect(done.cash).toBeLessThan(200);
  });
  it("ignores a gain just under 10% and never treats SPYM or BIL as a profit to take", () => {
    const ticker = largest(run({}, "2026-12-31"));
    const account = run({ [`${ticker}|2027-01-05`]: 109.9, "SPYM|2027-01-05": 60 }, "2027-01-06");
    expect(dayOf(account, "2027-01-06").pending).toBeNull();
  });
  it("sells only once and keeps the half weight at the next review", () => {
    const ticker = largest(run({}, "2026-12-31"));
    const account = run(closeFrom({}, ticker, "2027-01-05", 125), "2027-01-20");
    expect(account.trades.filter(trade => trade.reason.startsWith("수익 확보") && trade.side === "SELL").length).toBe(1);
    const plain = run({}, "2027-01-20");
    expect(dayOf(account, "2027-01-18").pending!.names.find(item => item.ticker === ticker)!.weight).toBeCloseTo(dayOf(plain, "2027-01-18").pending!.names.find(item => item.ticker === ticker)!.weight! / 2, 9);
    expect(account.halved).toEqual([ticker]);
  });
  it("halves a holding that is already up 10% inside the first review order, not a day later", () => {
    const ticker = largest(run({}, "2026-12-31"));
    const account = run(closeFrom({}, ticker, "2026-12-31", 130), "2027-01-06");
    expect(dayOf(account, "2027-01-01").pending!.halve).toEqual([ticker]);
    expect(dayOf(account, "2027-01-01").pending!.profitOnly).toBeUndefined();
    expect(dayOf(account, "2027-01-05").trades.find(trade => trade.ticker === ticker)?.side).toBe("SELL");
    expect(dayOf(account, "2027-01-06").pending).toBeNull();
  });
  it("forgets the half once the stock leaves the target, so a later purchase starts afresh", () => {
    const ticker = largest(run({}, "2026-12-31"));
    const reports = reportsWith({ [`${ticker}|2027-01-05`]: 120 }, "2027-01-20").map(report => report.report_date_kst < "2027-01-18" ? report
      : { ...report, candidates: report.candidates.map(item => item.ticker === ticker ? { ...item, rank: 50 } : item) });
    const start = createAccount("2026-12-29", 100000, "c1"), account = advanceAccount(start, reports, inputsFor(reports));
    expect(account.tranches!.b!.names.map(item => item.ticker)).not.toContain(ticker);
    expect(account.halved).toEqual([ticker]); // the month-end half still holds it
    const gone = { ...structuredClone(account), tranches: { a: account.tranches!.b, b: account.tranches!.b }, reviewedHalf: "2026-12", days: account.days.filter(day => day.reportDate < "2027-01-18"), pending: null };
    const later = advanceAccount(gone, reports, inputsFor(reports));
    expect(later.halved ?? []).toEqual([]);
  });
  it("sells a stock whole, without calling it a half, when it reaches 10% on the review that drops it", () => {
    const ticker = largest(run({}, "2026-12-31"));
    const reports = reportsWith({ [`${ticker}|2026-12-31`]: 120 }, "2027-01-05").map(report => report.report_date_kst < "2027-01-01" ? report
      : { ...report, candidates: report.candidates.map(item => item.ticker === ticker ? { ...item, rank: 50 } : item) });
    const account = advanceAccount(createAccount("2026-12-29", 100000, "c1"), reports, inputsFor(reports));
    expect(dayOf(account, "2027-01-01").pending!.halve).toBeUndefined();
    expect(dayOf(account, "2027-01-01").explanation!.join(" ")).not.toContain("절반");
    expect(sharesOn(account, "2027-01-05", ticker)).toBe(0);
  });
  it("sells a single share whole, because it cannot be halved", () => {
    const ticker = largest(run({}, "2026-12-31", 1000));
    const account = run(closeFrom({}, ticker, "2027-01-05", 115), "2027-01-07", 1000);
    expect(sharesOn(account, "2027-01-06", ticker)).toBe(1);
    expect(sharesOn(account, "2027-01-07", ticker)).toBe(0);
  });
  it("gives the same account whether reports arrive one by one or together", () => {
    const ticker = largest(run({}, "2026-12-31"));
    const reports = reportsWith({ [`${ticker}|2027-01-05`]: 120 }, "2027-01-20"), inputs = inputsFor(reports);
    const start = createAccount("2026-12-29", 100000, "c1");
    const together = advanceAccount(start, reports, inputs);
    expect(reports.reduce((account, report) => advanceAccount(account, [report], inputs), start)).toEqual(together);
  });
  it("tells the reader which holding is to be halved and leaves the others as held", () => {
    const ticker = largest(run({}, "2026-12-31"));
    const rows = accountTargets(dayOf(run(closeFrom({}, ticker, "2027-01-05", 112), "2027-01-06"), "2027-01-06"), null);
    expect(rows.find(row => row.ticker === ticker)!.status).toContain("절반 매도 예정");
    expect(rows.find(row => row.ticker === "SPYM")!.status).not.toContain("조정");
  });
});
