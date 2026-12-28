import { describe, expect, it } from "vitest";

import type { I1Signal } from "./i1Signal";
import type { AccountDay } from "./portfolioReportModel";
import { accountTargets, signalTargets } from "./portfolioTargets";

const holding = (ticker: string, shares: number, value: number) => ({
  ticker, name: `${ticker} Inc`, shares, cost: value, firstBuyDate: "2026-09-01", lastBuyDate: "2026-09-01", close: value / shares, value, pnl: 0, returnRate: 0,
});
const day = (overrides: Partial<AccountDay> = {}): AccountDay => ({
  reportDate: "2026-10-01", marketDate: "2026-09-30", equity: 1000, cash: 100, realizedPnl: 0, unrealizedPnl: 0, totalPnl: 0, returnRate: 0,
  holdings: [holding("SPYM", 4, 200), holding("A", 2, 300), holding("B", 4, 400)], trades: [], pending: null,
  targetNames: ["SPYM", "A", "B", "C"], targetWeights: { SPYM: 0.2, A: 0.3, B: 0.3, C: 0.2 }, ...overrides,
});
const signal = { added: ["C"], holdings: [
  { ticker: "IVV", name: "iShares Core S&P 500", sector: "ETF", weight: 0.2, rank: null },
  { ticker: "A", name: "A Inc", sector: "Tech", weight: 0.2, rank: 1 },
] } as unknown as I1Signal;

describe("포트폴리오 ② 매매 대상", () => {
  it("shows the shares and share held for each target, and names a target the account could not buy", () => {
    const rows = accountTargets(day(), signal);
    expect(rows.map((row) => [row.ticker, row.weight, row.status])).toEqual([
      ["SPYM", 0.2, "보유 4주 · 비중 20.0%"],
      ["A", 0.3, "보유 2주 · 비중 30.0%"],
      ["B", 0.3, "보유 4주 · 비중 40.0%"],
      ["C", 0.2, "미보유 · 배정 금액으로 1주를 살 수 없어 현금으로 둠"],
    ]);
    expect(rows.find((row) => row.ticker === "C")?.isNew).toBe(true);
    expect(rows[0].kind).toBe("core");
  });

  it("follows the pending order: buys the new name, adjusts the kept ones and sells the dropped one", () => {
    const pending = { reportDate: "2026-11-02", signalDate: "2026-10-30", executionDate: "2026-11-02", feeRate: 0.001, reason: "월간 리밸런싱",
      names: [{ ticker: "SPYM", name: "SPDR", weight: 0.2 }, { ticker: "A", name: "A Inc", weight: 0.4 }, { ticker: "D", name: "D Inc", weight: 0.4 }],
      selectionDetails: [{ ticker: "D", rank: 3, score: 0.8, baseScore: 0.7, themeScore: 0.6, sector: "Energy", theme: "Oil", reason: "신규 편입" }] };
    const rows = accountTargets(day({ pending }), null);
    expect(rows.map((row) => [row.ticker, row.status, row.leaving])).toEqual([
      ["SPYM", "보유 4주 · 비중 20.0% · 미국 2026-11-02 종가에 목표와 3%p 이상 차이 나면 조정", false],
      ["A", "보유 2주 · 비중 30.0% · 미국 2026-11-02 종가에 목표와 3%p 이상 차이 나면 조정", false],
      ["D", "미국 2026-11-02 종가에 매수 예정", false],
      ["B", "보유 4주 · 미국 2026-11-02 종가에 매도 예정", true],
    ]);
    expect(rows.find((row) => row.ticker === "D")).toMatchObject({ rank: 3, sector: "Energy", reason: "신규 편입" });
  });

  it("lists the I1 picks before an account starts, with weights only where the method fixes them", () => {
    expect(signalTargets(signal, "i1").map((row) => row.weight)).toEqual([0.2, 0.2]);
    expect(signalTargets(signal, "c1").map((row) => row.weight)).toEqual([0.2, null]);
    expect(signalTargets(signal, "i1").every((row) => row.status === "계좌 시작 전")).toBe(true);
  });
});
