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

const swing = vi.hoisted(() => ({
  account: {
    startDate: "2026-12-01", initialCash: 10000, cash: 10000, feeRate: 0.001, positions: [], trades: [], days: [], sessions: ["2026-12-03"],
  } as import("../../api/swingAccount").SwingAccount,
  session: null as import("../../api/swingAccount").SwingSession | null,
}));
vi.mock("../../api/swingAccount", () => ({
  loadSwingAccount: vi.fn(async () => swing.account),
  loadSwingSession: vi.fn(async (day: string) => swing.session ?? {
    date: day, planDate: null, candidates: [], trades: [], stages: { open: null, checks: [], close: null }, bars: {}, closed: false,
  }),
}));

const NOW = new Date("2026-12-04T00:00:00Z");

describe("매매 리포트 화면 (모의계좌 결과 → 환경 → 매매 대상 → 기록)", () => {
  it("shows the account result first, the long records last and none of the old mixed cards", async () => {
    render(<TradingPage now={NOW} />);
    expect(await screen.findByRole("heading", { name: "② 현재 환경" })).toBeTruthy();
    await screen.findByRole("heading", { name: "전체 체결 내역" });
    const titles = screen.getAllByRole("heading").map((item) => item.textContent ?? "");
    const order = ["① 모의계좌 결과", "기간별 시장 판정", "② 현재 환경", "③ 매매 대상", "④ 따라 하기와 거래 기록", "전체 체결 내역"].map((name) => titles.findIndex((text) => text.includes(name)));
    expect(order.every((value, index) => value >= 0 && (index === 0 || value > order[index - 1]))).toBe(true);
    for (const old of ["오늘의 매매 환경", "매매일 이벤트 위험", "전일 대비 달라진 것", "스윙 후보 (종목 · ETF)", "I1 신호"]) {
      expect(screen.queryByRole("heading", { name: old })).toBeNull();
    }
    expect(screen.getByText(/이 리포트에는 4국면 판정이 없습니다/)).toBeTruthy();
    expect(screen.getByText(/데이터 확인 사항: 거래가 끝난 종목 제외: AES, TECH/)).toBeTruthy();
    expect(await screen.findByRole("region", { name: "계좌 요약" })).toBeTruthy();
    expect(screen.queryByText(/계좌는 최신 기록입니다/)).toBeNull();
  });

  it("says on a dated page that the account at the top is the latest one", async () => {
    render(<TradingPage now={NOW} date="2026-12-04" />);
    expect(await screen.findByText(/계좌는 최신 기록입니다/)).toBeTruthy();
  });

  it("lists exactly what the account buys, with its plan before the session, and opens a chart", async () => {
    render(<TradingPage now={NOW} />);
    const table = (await screen.findByRole("columnheader", { name: "계좌에서" })).closest("table")!;
    const crwd = within(table).getByRole("button", { name: /^CRWD/ });
    const row = crwd.closest("tr")!;
    expect(within(row).getByText("380.00")).toBeTruthy(); // stop at the 50-day line
    expect(within(row).getByText("420.00")).toBeTruthy(); // first point, +2 ATR
    // ×0.5 for the report's 조정 state: $1,000 at 400 → 2 shares.
    expect(await within(row).findByText("장 시작 매수 예정 (약 2주)")).toBeTruthy();
    // AVGO reports earnings on the trade date, so it is not a target at all.
    expect(within(table).queryByRole("button", { name: /^AVGO/ })).toBeNull();
    fireEvent.click(crwd);
    expect(screen.getByRole("img", { name: /CRWD 일봉 2개.*손절 380\.00, 1차 익절 420\.00, 2차 익절 440\.00/ })).toBeTruthy();
    fireEvent.click(crwd);
    expect(screen.queryByRole("img", { name: /CRWD 일봉/ })).toBeNull();
  });

  it("shows what the account actually did once the trade date is traded", async () => {
    swing.account = { ...swing.account, sessions: ["2026-12-03", "2026-12-04"] };
    swing.session = {
      date: "2026-12-04", planDate: "2026-12-04", closed: true, bars: {}, stages: { open: null, checks: [], close: null },
      candidates: [{ ticker: "CRWD", name: "CrowdStrike", setup: "눌림 매수", stop: 380, stopBasis: "50일선", target1: 420, target2: 440, mddTarget: null, skipped: null }],
      trades: [{ id: "t1", date: "2026-12-04", at: "2026-12-04T14:30:00Z", ticker: "CRWD", side: "BUY", shares: 2, price: 401.5, fee: 0.8, realizedPnl: 0, reason: "장 시작 매수" }],
    };
    try {
      render(<TradingPage now={NOW} />);
      expect(await screen.findAllByText("매수 2주 @ 401.50")).toBeTruthy();
    } finally {
      swing.account = { ...swing.account, sessions: ["2026-12-03"] };
      swing.session = null;
    }
  });
});
