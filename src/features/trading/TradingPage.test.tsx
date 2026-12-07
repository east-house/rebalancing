import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { tradingReport } from "./tradingFixture";
import TradingPage from "./TradingPage";

vi.mock("../../api/marketReports", async (original) => ({
  ...(await original<typeof import("../../api/marketReports")>()),
  loadMarketReportIndex: vi.fn(async () => ({ schemaVersion: 2, updatedAt: "", latestDisplayDate: "2026-12-04", reports: [
    { displayDate: "2026-12-04", marketDate: "2026-12-03", generatedAt: "", state: "조정", riskLevel: "보통", topSector: "", topTheme: "", publicationStatus: "published" },
  ] })),
  loadMarketReport: vi.fn(async () => ({
    ...tradingReport(),
    indices: [], risks: [], macro: [], todayEvents: [], news: [], quality: {},
    tradeLevels: [{ ticker: "CRWD", role: "theme_leader", group: "사이버보안", date: "2026-12-03", close: 400, ma20: 390, ma50: 380,
      prior_high_55: 410, swing_low_20: 370, atr14: 10, atr_stop: 380, chart_phase: "눌림목" }],
    tradeCandles: { CRWD: [["2026-12-02", 395, 402, 390, 398], ["2026-12-03", 398, 405, 396, 400]] },
    tradingContext: {
      ...tradingReport().tradingContext!,
      sectorShifts: [{ name: "정보기술 (Information Technology)", rank: 2, change1d: 6, change5d: 6 }],
      themeMoves: [{ theme: "사이버보안", window: "5일", return: 0.083, relative: 0.055, cause: "원인 미확인", headline: null, url: null }],
      qualityFlags: [{ code: "delisted_excluded", detail: "AES, TECH" }],
    },
  })),
}));

vi.mock("../../api/portfolioReport", async (original) => {
  const { fixture: i1 } = await import("../portfolio-report/accountTestData");
  const holdings = (day: string, market: string, swap: [string, string]) => {
    const payload = i1(day, market);
    return { ...payload, selection: payload.selection.map((item) => (item.ticker === swap[0] ? { ...item, ticker: swap[1], sector: `Unknown::${swap[1]}` } : item)) };
  };
  return {
    ...(await original<typeof import("../../api/portfolioReport")>()),
    loadPortfolioReportIndex: vi.fn(async () => ({ reports: [{ reportDate: "2026-12-04", marketDate: "2026-12-03" }, { reportDate: "2026-12-03", marketDate: "2026-12-02" }] })),
    loadPortfolioReport: vi.fn(async (day: string) => (day === "latest" ? holdings("2026-12-04", "2026-12-03", ["D", "AVGO"]) : holdings("2026-12-03", "2026-12-02", ["D", "D"]))),
  };
});

describe("매매 리포트 화면", () => {
  it("shows the environment, event gate, changes, candidates and data caveats", async () => {
    render(<TradingPage now={new Date("2026-12-04T00:00:00Z")} />);

    expect(await screen.findByRole("heading", { name: "오늘의 매매 환경" })).toBeTruthy();
    expect(screen.getByText("평소의 ×0.5 (중립)")).toBeTruthy();
    expect(screen.getByText("눌림목 → 조정")).toBeTruthy();
    expect(screen.getAllByText(/발표 전에는 신규 진입을 보류/).length).toBeGreaterThan(0);
    expect(screen.getByText(/정보기술 \(Information Technology\)/, { selector: "strong" })).toBeTruthy();
    expect(screen.getByText("원인 미확인")).toBeTruthy();
    const table = screen.getByRole("heading", { name: "스윙 후보 (종목 · ETF)" }).closest("section, article, div")!.parentElement!;
    expect(within(table).getByRole("columnheader", { name: "현재가" })).toBeTruthy();
    expect(within(table).queryByRole("columnheader", { name: "확인" })).toBeNull();
    expect(screen.getByText("매매일 실적 발표(장 마감 후)")).toBeTruthy();
    expect(screen.getByText("거래가 끝난 종목 제외: AES, TECH")).toBeTruthy();
    // I1: the card and the mark on a swing candidate that I1 also holds.
    expect(await screen.findByRole("heading", { name: "I1 신호" })).toBeTruthy();
    expect(screen.getByText("편입 AVGO · 편출 D")).toBeTruthy();
    // The strategy's internal "Unknown::AVGO" code reads as unclassified, with the reason.
    expect(screen.getByText("섹터 미분류")).toBeTruthy();
    expect(screen.queryByText(/Unknown::/)).toBeNull();
    const avgoRow = within(table).getByRole("button", { name: /^AVGO/ }).closest("tr")!;
    expect(within(avgoRow).getByText("I1 보유")).toBeTruthy();
  });

  it("marks the first candidates in the table, shows take-profit points and opens a candle chart", async () => {
    render(<TradingPage now={new Date("2026-12-04T00:00:00Z")} />);
    await screen.findByRole("columnheader", { name: "익절 예상" });
    expect(screen.queryByRole("region", { name: "먼저 볼 후보" })).toBeNull();
    const table = screen.getByRole("columnheader", { name: "현재가" }).closest("table")!;

    // CRWD: a pullback with its 50-day stop is marked; AVGO is left out for its trade-date earnings.
    const crwd = within(table).getByRole("button", { name: /^CRWD/ });
    const crwdRow = crwd.closest("tr")!;
    expect(within(crwdRow).getByText("우선 후보")).toBeTruthy();
    expect(within(crwdRow).getByText("400.00")).toBeTruthy();
    // ATR 10 above the 400 entry: 2× and 4×.
    const line = (text: string) => (_: string, element: Element | null) => element?.tagName === "SPAN" && element.textContent === text;
    expect(within(crwdRow).getByText(line("1차420.00 +5.0%"))).toBeTruthy();
    expect(within(crwdRow).getByText(line("2차440.00 +10.0%"))).toBeTruthy();
    expect(within(crwdRow).getByText(line("380.00 −5.0%"))).toBeTruthy();
    const avgoRow = within(table).getByRole("button", { name: /^AVGO/ }).closest("tr")!;
    expect(within(avgoRow).queryByText("우선 후보")).toBeNull();

    fireEvent.click(crwd);
    expect(crwd.getAttribute("aria-expanded")).toBe("true");
    expect(screen.getByRole("img", { name: /CRWD 일봉 2개.*손절 380\.00, 1차 익절 420\.00, 2차 익절 440\.00/ })).toBeTruthy();
    expect(screen.getByText(/빨간 점선: 손절 기준 380\.00 \(50일선\)/)).toBeTruthy();
    expect(screen.getByText(/초록 점선: 익절 예상 1차 익절 420\.00, 2차 익절 440\.00/)).toBeTruthy();

    fireEvent.click(within(table).getByRole("button", { name: /^AVGO/ }));
    expect(screen.queryByRole("img", { name: /CRWD 일봉/ })).toBeNull();
    expect(screen.getByText("이 리포트에는 AVGO의 캔들 자료가 없습니다.")).toBeTruthy();
  });

  it("shows the candidates as cards on a phone: priority first, the rest behind a button", async () => {
    vi.stubGlobal("matchMedia", (query: string) => ({ matches: query === "(max-width: 767px)", media: query, addEventListener() {}, removeEventListener() {} }));
    try {
      render(<TradingPage now={new Date("2026-12-04T00:00:00Z")} />);
      const first = await screen.findByRole("list", { name: "우선 후보" });
      expect(screen.queryByRole("columnheader", { name: "현재가" })).toBeNull();
      expect(within(first).getByRole("button", { name: /^CRWD/ })).toBeTruthy();
      expect(within(first).getByText(/1차 420\.00 \(\+5\.0%\)/)).toBeTruthy();
      expect(within(first).getByText(/380\.00 \(−5\.0%\)/)).toBeTruthy();
      expect(screen.queryByRole("list", { name: "관찰 후보" })).toBeNull();

      fireEvent.click(screen.getByRole("button", { name: /관찰 후보 \d+개 더 보기/ }));
      const rest = screen.getByRole("list", { name: "관찰 후보" });
      expect(within(rest).getByRole("button", { name: /^AVGO/ })).toBeTruthy();

      fireEvent.click(within(first).getByRole("button", { name: /^CRWD/ }));
      expect(screen.getByRole("img", { name: /CRWD 일봉 2개/ })).toBeTruthy();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("closes the chart when another ticker opens", async () => {
    render(<TradingPage now={new Date("2026-12-04T00:00:00Z")} />);
    await screen.findByRole("columnheader", { name: "익절 예상" });
    const table = screen.getByRole("columnheader", { name: "현재가" }).closest("table")!;
    fireEvent.click(within(table).getByRole("button", { name: /^CRWD/ }));
    fireEvent.click(within(table).getByRole("button", { name: /^AVGO/ }));
    expect(screen.queryByRole("img", { name: /CRWD 일봉/ })).toBeNull();
    expect(screen.getByText("이 리포트에는 AVGO의 캔들 자료가 없습니다.")).toBeTruthy();
  });
});
