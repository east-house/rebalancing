import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import type { SwingAccount, SwingSession } from "../../api/swingAccount";
import type { MarketPhase } from "../../api/marketReports";
import { tradingReport } from "../trading/tradingFixture";
import { priorityCandidates, sizeGuide, swingCandidates } from "../trading/tradingRules";
import IntradayChart from "./IntradayChart";
import SwingAccountPage from "./SwingAccountPage";
import { swingPlan } from "./swingPlan";

const OPEN = Date.parse("2026-12-07T14:30:00Z") / 1000;
const bar = (minutes: number, close: number): [number, number, number, number, number] => [OPEN + minutes * 60, close, close + 1, close - 1, close];
const buy = { id: "2026-12-07-1", date: "2026-12-07", at: "2026-12-07T14:30:00Z", ticker: "AAA", side: "BUY" as const, shares: 19, price: 100, fee: 1.9, realizedPnl: 0, reason: "장 시작 매수" };
const sell = { ...buy, id: "2026-12-07-2", at: "2026-12-07T15:35:00Z", side: "SELL" as const, price: 95, realizedPnl: -97, reason: "손절(돌파 전 고점)" };

const account: SwingAccount = {
  startDate: "2026-12-07", initialCash: 10000, cash: 9901, feeRate: 0.001, positions: [], trades: [buy, sell],
  days: [{ date: "2026-12-07", equity: 9901, cash: 9901, returnRate: -0.0099, positions: 0, buys: 1, sells: 1, realizedPnl: -97 }],
  sessions: ["2026-12-07"],
};
const session: SwingSession = {
  date: "2026-12-07", planDate: "2026-12-07", trades: [buy, sell], closed: true,
  candidates: [{ ticker: "AAA", name: "Alpha", setup: "돌파", stop: 95, stopBasis: "돌파 전 고점", target1: 105, target2: 110, mddTarget: 108, skipped: null },
    { ticker: "BBB", name: "Beta", setup: "돌파", stop: 50, stopBasis: "20일선", target1: 60, target2: 70, mddTarget: null, skipped: "매수가가 손절선 아래" }],
  stages: { open: "2026-12-07T14:35:00Z", checks: ["2026-12-07T15:35:00Z"], close: "2026-12-07T21:35:00Z" },
  bars: { AAA: [bar(0, 100), bar(5, 99), bar(65, 95)] },
};

const latest = vi.hoisted(() => ({ report: null as import("../../api/marketReports").MarketReportBundle | null }));
vi.mock("../market-report/useLatestMarketReport", () => ({
  useLatestMarketReport: () => ({ report: latest.report, index: null, previous: null, error: "", loading: false, available: [] }),
}));

vi.mock("../../api/swingAccount", () => ({
  loadSwingAccount: vi.fn(async () => account),
  loadSwingSession: vi.fn(async () => session),
}));

describe("스윙 매매 모의계좌", () => {
  it("shows the tabs in order, the account and the session's chart with buy and sell markers", async () => {
    render(<SwingAccountPage />);
    const tabs = screen.getByRole("navigation", { name: "포트폴리오 리포트" });
    expect(within(tabs).getAllByRole("link").map((link) => link.textContent)).toEqual(["장기 매매", "스윙 매매", "내 포트폴리오"]);

    expect(await screen.findByRole("img", { name: /AAA 5분 봉 3개.*09:30 매수 100\.00, 10:35 매도 95\.00/ })).toBeTruthy();
    expect(screen.getByTestId("buy-marker")).toBeTruthy();
    expect(screen.getByTestId("sell-marker")).toBeTruthy();
    expect(screen.getByText("BBB · 매수가가 손절선 아래")).toBeTruthy();
    expect(screen.getByText("확인 1회 (마지막 10:35)")).toBeTruthy();
    expect(screen.getAllByText("손절(돌파 전 고점)").length).toBeGreaterThan(0);
    const summary = within(screen.getByRole("region", { name: "계좌 요약" }));
    expect(summary.getByText(/초기 대비 −0.99% · 2026-12-07 장 종료 기준/)).toBeTruthy();
    expect(summary.getByText("(−0.97%)")).toBeTruthy(); // realized −$97 of $10,000, next to the realized P&L
    expect(summary.getByText("평가손익")).toBeTruthy();
    expect(screen.getByTestId("buy-marker").querySelector("text")?.textContent).toBe("B");
    expect(screen.getByTestId("sell-marker").querySelector("text")?.textContent).toBe("S");
    fireEvent.change(screen.getByRole("combobox", { name: "거래일" }), { target: { value: "2026-12-07" } });
  });

  it("puts realized and unrealized P&L on the same initial-cash basis", async () => {
    const api = await import("../../api/swingAccount");
    const held = { ticker: "CCC", name: "Gamma", setup: "돌파", entryDate: "2026-12-07", entryAt: "2026-12-07T14:30:00Z", entryPrice: 100,
      shares: 64, initialShares: 64, cost: 6400, stop: 95, stopBasis: "돌파 전 고점", atr: 2.5, target1: 105, target2: 110,
      mddTarget: null, firstHit: false, highestClose: null, sessionsHeld: 1, lastPrice: 98.5, lastPriceAt: "2026-12-07T20:55:00Z" };
    vi.mocked(api.loadSwingAccount).mockResolvedValueOnce({ ...account, cash: 3500, positions: [held] });
    render(<SwingAccountPage />);
    const summary = within(await screen.findByRole("region", { name: "계좌 요약" }));
    expect(summary.getByText("(−0.96%)")).toBeTruthy(); // −$96 of $10,000, like the realized −0.97%
    expect(summary.getByText("(−0.97%)")).toBeTruthy();
    expect(summary.getByText(/보유 1종목 · 초기 자금 대비 · 보유 원가 대비 −1.50%/)).toBeTruthy();
  });

  it("tracks a lot bought on an earlier session on that day's chart", async () => {
    const api = await import("../../api/swingAccount");
    const earlier = { ...buy, id: "2026-12-04-1", date: "2026-12-04", at: "2026-12-04T14:30:00Z", ticker: "AAA", shares: 20, price: 102 };
    const carried = { ...account, trades: [earlier, buy, sell].map((trade) => (trade === buy ? { ...buy, ticker: "ZZZ" } : trade)) };
    vi.mocked(api.loadSwingAccount).mockResolvedValueOnce(carried);
    vi.mocked(api.loadSwingSession).mockResolvedValueOnce({ ...session, trades: [{ ...sell, shares: 20 }] });
    render(<SwingAccountPage />);
    expect(await screen.findByText(/2026-12-04 매수 20주 @ 102.00 → 이날 20주 매도 · 이날 전량 매도/)).toBeTruthy();
    expect(screen.getAllByTestId("level-label").map((label) => label.textContent)).toContain("매수 12-04 102.00"); // the dotted entry line
    // Its buy-day stop is gone with the position; the session candidate's stop (95) belongs to another report.
    expect(screen.queryByText(/손절 95.00/)).toBeNull();
    // ...and its buy shows as a B marker at the chart's left edge, at the buy price.
    expect(screen.getByTestId("carried-buy-marker").querySelector("text")?.textContent).toBe("B");
  });

  it("shows holdings and cash by value in a donut above the positions", async () => {
    const api = await import("../../api/swingAccount");
    const held = (ticker: string, shares: number, last: number) => ({ ticker, name: ticker, setup: "돌파", entryDate: "2026-12-07", entryAt: "2026-12-07T14:30:00Z",
      entryPrice: last, shares, initialShares: shares, cost: shares * last, stop: 1, stopBasis: "", atr: 1, target1: 2, target2: 3, mddTarget: null,
      firstHit: false, highestClose: null, sessionsHeld: 1, lastPrice: last, lastPriceAt: "2026-12-07T20:55:00Z" });
    vi.mocked(api.loadSwingAccount).mockResolvedValueOnce({ ...account, cash: 5000, positions: [held("AAA", 30, 100), held("BBB", 20, 100)] });
    render(<SwingAccountPage />);
    const legend = within(await screen.findByRole("list", { name: "보유 비중" }));
    expect(legend.getAllByRole("listitem").map((item) => item.textContent)).toEqual(["AAA30.0%$3,000.00", "BBB20.0%$2,000.00", "현금50.0%$5,000.00"]);
    expect(screen.getAllByTestId("pie-slice")).toHaveLength(3);
    expect(screen.getByRole("img", { name: "보유 비중: AAA 30.0%, BBB 20.0%, 현금 50.0%" })).toBeTruthy();
  });

  it("says when the account was recalculated under the current rules", async () => {
    const api = await import("../../api/swingAccount");
    const rebuilt = { at: "2026-12-22T02:00:00Z", rules: "현재 계좌", fromReleaseId: "r1", previousReturnRate: -0.0301 };
    vi.mocked(api.loadSwingAccount).mockResolvedValueOnce({ ...account, rebuilt });
    render(<SwingAccountPage />);
    expect(await screen.findByText(/지금 매매 규칙으로 시작일\(2026-12-07\)부터 다시 계산한 기록입니다\..*수익률 −3\.01%였습니다\./)).toBeTruthy();
  });

  it("scales the next buys and the holdings to the amount typed in the follow calculator", async () => {
    window.localStorage.clear();
    latest.report = tradingReport({ displayDate: "2026-12-08", marketDate: "2026-12-07", tradeDate: "2026-12-08" });
    render(<SwingAccountPage />);
    expect(await screen.findByText("투자금을 넣으면 계산합니다.")).toBeTruthy();
    fireEvent.change(screen.getByRole("combobox", { name: "통화" }), { target: { value: "KRW" } });
    fireEvent.change(screen.getByRole("textbox", { name: "투자금" }), { target: { value: "14,000,000" } });
    expect(screen.getByText("투자금과 환율을 넣으면 계산합니다.")).toBeTruthy();
    fireEvent.change(screen.getByRole("textbox", { name: "환율" }), { target: { value: "1400" } });
    expect(screen.getByText(/계산 기준 \$10,000\.00 · 계좌의 1\.00배/)).toBeTruthy();
    expect(screen.getByText("2026-12-08", { selector: "strong" }).parentElement?.textContent).toMatch(/장 시작에 삽니다 · .*종목당 \$/);
    expect(screen.getByText("계좌에 보유 종목이 없습니다. 다음 매수부터 따라가면 됩니다.")).toBeTruthy();
    expect(JSON.parse(window.localStorage.getItem("swing-follow-input") ?? "{}")).toEqual({ currency: "KRW", amount: "14,000,000", rate: "1400" });
    latest.report = null;
  });

  it("explains an account that has not started yet", async () => {
    const api = await import("../../api/swingAccount");
    vi.mocked(api.loadSwingAccount).mockResolvedValueOnce(null);
    render(<SwingAccountPage />);
    expect(await screen.findByText("아직 기록이 없습니다")).toBeTruthy();
  });
});

describe("스윙 계좌 매수 목록", () => {
  it("is exactly the trading page's priority candidates with their levels", () => {
    const report = {
      ...tradingReport(),
      tradeLevels: [{ ticker: "CRWD", role: "theme_leader" as const, group: "사이버보안", date: "2026-12-03", close: 400, ma20: 390, ma50: 380,
        prior_high_55: 410, swing_low_20: 370, atr14: 10, atr_stop: 380, chart_phase: "눌림목" }],
      tradeCandles: { CRWD: [["2026-12-02", 420, 422, 390, 420], ["2026-12-03", 398, 405, 396, 400]] as [string, number, number, number, number][] },
    };
    const plan = swingPlan(report);
    const expected = priorityCandidates(swingCandidates(report)).filter((row) => row.plan?.stop != null && row.plan.targets.length === 2);
    expect(plan.candidates.length).toBeGreaterThan(0);
    expect(plan.candidates.map((item) => item.ticker)).toEqual(expected.map((row) => row.ticker));
    for (const [item, row] of plan.candidates.map((item, index) => [item, expected[index]] as const)) {
      expect(item.stop).toBe(row.plan!.stop);
      expect(item.target1).toBe(row.plan!.targets[0].price);
      expect(item.atr * 2).toBeCloseTo(row.plan!.targets[0].price - row.plan!.entry);
    }
  });

  it("carries the trading page's position-size guide for the account's buy amount", () => {
    const report = tradingReport();
    const defensive = { ...report, summary: { ...report.summary, state: { ...report.summary.state, state: "하락 추세", risk_level: "보통" } } };
    expect(swingPlan(defensive).sizeMultiplier).toBe(0.25);
    expect(swingPlan(defensive).sizeMultiplier).toBe(sizeGuide("하락 추세", "보통").multiplier);
  });

  const etf = { ticker: "XLK", name: "기술 ETF", kind: "ETF" as const, setup: "모멘텀", reference: 100, stop: 96, stopBasis: "ATR 2배",
    atr: 2, target1: 104, target2: 108, mddTarget: null, metrics: { return60d: 0.1 } };
  const phase = (overrides: Partial<MarketPhase>): MarketPhase => ({
    version: 1, marketDate: "2026-12-03", phase: "추세 상승", rawPhase: "추세 상승", age: 5, confirmSessions: 3,
    inputs: { gap50: 0.04, gap200: 0.1, drawdown: -0.01, vix: 14 }, sizeMultiplier: null, exits: "trail", fearWaitSessions: 3,
    candidates: [etf], excluded: [], universe: ["XLK"], history: [], ...overrides,
  });

  it("buys the phase's ETFs under the four-phase method and keeps the report's size where the phase has none", () => {
    const plan = swingPlan(tradingReport({ marketPhase: phase({}) }));
    expect(plan.phase).toBe("추세 상승");
    const { metrics: _metrics, ...item } = etf;
    expect(plan.candidates).toEqual([item]);
    expect(plan.sizeMultiplier).toBe(sizeGuide("조정", "보통").multiplier);
    const fear = swingPlan(tradingReport({ marketPhase: phase({ phase: "하락·공포", sizeMultiplier: 1.33, candidates: [] }) }));
    expect(fear.sizeMultiplier).toBe(1.33);
    expect(fear.candidates).toEqual([]);
  });

  it("buys the report's priority candidates except the strong ones in 하락·완만, at half size", () => {
    const report = tradingReport();
    const all = swingPlan(report).candidates.map((item) => item.ticker);
    const plan = swingPlan(tradingReport({ marketPhase: phase({ phase: "하락·완만", sizeMultiplier: 0.5, candidates: [], excluded: [all[0]] }) }));
    expect(plan.candidates.map((item) => item.ticker)).toEqual(all.slice(1));
    expect(plan.sizeMultiplier).toBe(0.5);
    expect(swingPlan(report).phase).toBeNull();
  });

  it("buys the phase's sector ETFs instead on a 하락·완만 rebound date, still at half size", () => {
    const rebound = { on: true, breadth: 0.45, breadthChange: 0.22, dollarBelowAvg: false };
    const plan = swingPlan(tradingReport({ marketPhase: phase({ phase: "하락·완만", sizeMultiplier: 0.5, rebound }) }));
    const { metrics: _metrics, ...item } = etf;
    expect(plan.candidates).toEqual([item]);
    expect(plan.sizeMultiplier).toBe(0.5);
    const off = swingPlan(tradingReport({ marketPhase: phase({ phase: "하락·완만", sizeMultiplier: 0.5, rebound: { ...rebound, on: false } }) }));
    expect(off.candidates.map((row) => row.ticker)).not.toContain("XLK");
  });

  it("buys the phase's safe assets on a 하락·완만 warning date even without a rebound", () => {
    const warning = { on: true, quiet: true, quietBy: ["VIX"], signs: { smallCap: true, gold: true, calm: false },
      smallCapChange: -0.02, goldChange: 0.04, calmSessions: 10 };
    const plan = swingPlan(tradingReport({ marketPhase: phase({ phase: "하락·완만", sizeMultiplier: 0.5, warning }) }));
    const { metrics: _metrics, ...item } = etf;
    expect(plan.candidates).toEqual([item]);
    expect(plan.sizeMultiplier).toBe(0.5);
  });
});

describe("5분 봉 차트", () => {
  it("dims extended-hours bars, shades the regular session and labels the hours", () => {
    const bars = [bar(-90, 98), bar(-30, 99), bar(0, 100), bar(30, 101), bar(390, 100.5)];
    render(<IntradayChart ticker="AAA" bars={bars} trades={[buy]} levels={[]} />);
    expect(screen.getAllByTestId("extended-bar")).toHaveLength(3);
    expect(screen.getAllByTestId("regular-bar")).toHaveLength(2);
    expect(screen.getByTestId("regular-session")).toBeTruthy();
    expect(screen.getAllByTestId("hour-tick").map((tick) => tick.textContent)).toEqual(["08:00", "09:00", "10:00", "16:00"]);
    expect(screen.getByRole("img", { name: /5분 봉 5개\(시간외 3개 포함\), 08:00~16:00/ })).toBeTruthy();
    expect(document.querySelector("figcaption")).toBeNull(); // no caption under the chart
  });


  it("keeps the scale on the bars and pins far levels to the edge with their distance", () => {
    const bars = [bar(0, 100), bar(5, 101), bar(10, 100.5)];
    const levels = [{ price: 99.5, label: "손절", tone: "stop" as const }, { price: 120, label: "1차", tone: "target" as const },
      { price: 80, label: "바닥", tone: "stop" as const }];
    render(<IntradayChart ticker="AAA" bars={bars} trades={[]} levels={levels} />);
    expect(screen.getAllByTestId("level-label").map((label) => label.textContent)).toEqual(["손절 99.50"]);
    expect(screen.getAllByTestId("offscale-label").map((label) => label.textContent).sort()).toEqual(["↑ 1차 120.00 (+19.4%)", "↓ 바닥 80.00 (−20.4%)"]);
  });

  it("says so when there are no bars", () => {
    render(<IntradayChart ticker="AAA" bars={[]} trades={[]} levels={[]} />);
    expect(screen.getByText("AAA의 5분 봉 자료가 없습니다.")).toBeTruthy();
  });
});
