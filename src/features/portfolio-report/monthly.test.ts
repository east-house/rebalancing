import { describe, expect, it } from "vitest";

import { monthLabel, monthlySummaries } from "./monthly";
import type { AccountDay, PortfolioAccount, Trade } from "./portfolioReportModel";

const trade = (id: string, side: "BUY" | "SELL", realizedPnl = 0): Trade => ({
  id, reportDate: "", signalDate: "", executionDate: "", ticker: "A", name: "A", side, shares: 1, price: 10, fee: 0, realizedPnl, reason: "",
});
const day = (reportDate: string, equity: number, extra: Partial<AccountDay> = {}): AccountDay => ({
  reportDate, marketDate: reportDate, equity, cash: 0, realizedPnl: 0, unrealizedPnl: 0, totalPnl: 0, returnRate: 0, holdings: [], trades: [], pending: null, ...extra,
});
const order = (reportDate: string) => ({ reportDate, signalDate: reportDate, executionDate: reportDate, names: [], feeRate: 0.001, reason: "월간 점검" });

describe("C1 월간 보고서", () => {
  it("chains each month from the previous month's last equity and finds the month's review", () => {
    const account = {
      initialCapital: 10000,
      days: [
        day("2026-08-17", 10000, { pending: order("2026-08-17") }),
        day("2026-08-31", 9985, { trades: [trade("t1", "BUY")] }),
        day("2026-09-01", 10054, { pending: order("2026-09-01") }),
        day("2026-09-30", 10325, { trades: [trade("t2", "SELL", 12.5), trade("t3", "BUY")] }),
      ],
    } as unknown as PortfolioAccount;
    const [august, september] = monthlySummaries(account);
    expect(august).toMatchObject({ month: "2026-08", startEquity: 10000, endEquity: 9985, pnl: -15 });
    expect(august.review?.reportDate).toBe("2026-08-17");
    expect(september).toMatchObject({ month: "2026-09", startEquity: 9985, endEquity: 10325, realizedPnl: 12.5 });
    expect(september.returnRate).toBeCloseTo(10325 / 9985 - 1, 10);
    expect(september.trades.map((item) => item.id)).toEqual(["t2", "t3"]);
    expect(september.review?.reportDate).toBe("2026-09-01");
  });

  it("names a month in Korean", () => {
    expect(monthLabel("2026-11")).toBe("2026년 11월");
  });
});
