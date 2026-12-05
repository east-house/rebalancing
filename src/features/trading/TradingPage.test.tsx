import { render, screen, within } from "@testing-library/react";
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
    return { ...payload, selection: payload.selection.map((item) => (item.ticker === swap[0] ? { ...item, ticker: swap[1] } : item)) };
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
    const tabs = within(screen.getByRole("navigation", { name: "시장 리포트 종류" }));
    expect(tabs.getByRole("link", { name: "매매 리포트" }).getAttribute("aria-current")).toBe("page");
    expect(tabs.getByRole("link", { name: "시장 리포트" }).getAttribute("href")).toContain("/market");
    expect(tabs.getByRole("link", { name: "경제 일정" }).getAttribute("href")).toContain("/calendar");

    expect(await screen.findByRole("heading", { name: "오늘의 매매 환경" })).toBeTruthy();
    expect(screen.getByText("평소의 ×0.5 (중립)")).toBeTruthy();
    expect(screen.getByText("눌림목 → 조정")).toBeTruthy();
    expect(screen.getAllByText(/발표 전에는 신규 진입을 보류/).length).toBeGreaterThan(0);
    expect(screen.getByText(/정보기술 \(Information Technology\)/, { selector: "strong" })).toBeTruthy();
    expect(screen.getByText("원인 미확인")).toBeTruthy();
    const table = screen.getByRole("heading", { name: "스윙 후보 (종목 · ETF)" }).closest("section, article, div")!.parentElement!;
    expect(within(table).getByRole("link", { name: "AVGO" }).getAttribute("href")).toBe("/stocks/AVGO");
    expect(screen.getByText("매매일 실적 발표(장 마감 후)")).toBeTruthy();
    expect(screen.getByText("거래가 끝난 종목 제외: AES, TECH")).toBeTruthy();
    // I1: the card and the mark on a swing candidate that I1 also holds.
    expect(await screen.findByRole("heading", { name: "I1 신호" })).toBeTruthy();
    expect(screen.getByText("편입 AVGO · 편출 D")).toBeTruthy();
    const avgoRow = within(table).getByRole("link", { name: "AVGO" }).closest("tr")!;
    expect(within(avgoRow).getByText("I1 보유")).toBeTruthy();
  });
});
