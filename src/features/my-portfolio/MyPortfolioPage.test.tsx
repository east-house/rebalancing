import { fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { tradingReport } from "../trading/tradingFixture";
import { STORAGE_KEY } from "./holdings";
import MyPortfolioPage from "./MyPortfolioPage";

vi.mock("../../api/marketReports", async (original) => ({
  ...(await original<typeof import("../../api/marketReports")>()),
  loadMarketReportIndex: vi.fn(async () => ({ schemaVersion: 2, updatedAt: "", latestDisplayDate: "2026-12-04", reports: [
    { displayDate: "2026-12-04", marketDate: "2026-12-03", generatedAt: "", state: "조정", riskLevel: "보통", topSector: "", topTheme: "", publicationStatus: "published" },
  ] })),
  loadMarketReport: vi.fn(async () => ({ ...tradingReport(), indices: [], risks: [], macro: [], todayEvents: [], news: [], quality: {} })),
}));
vi.mock("../../api/portfolioReport", async (original) => ({
  ...(await original<typeof import("../../api/portfolioReport")>()),
  loadPortfolioReportIndex: vi.fn(async () => { throw new Error("offline"); }),
}));

const latest = {
  schemaVersion: 1, generatedAt: "", complete: true,
  fx: { usdKrw: { closes: [{ date: "2026-12-04", close: 1400 }] } },
  quotes: [{ ticker: "AVGO", name: "Broadcom", country: "US", assetType: "STOCK", currency: "USD", closes: [{ date: "2026-12-04", close: 180 }] }],
};
const history = (ticker: string) => ({
  schemaVersion: 1, instrument: { ticker, name: ticker, country: "US", assetType: "STOCK", currency: "USD" },
  prices: Array.from({ length: 220 }, (_, index) => ({ date: new Date(Date.UTC(2026, 0, 1 + index)).toISOString().slice(0, 10), close: 100 + index })),
});

describe("내 포트폴리오 화면", () => {
  const requests: string[] = [];
  beforeEach(() => {
    window.localStorage.clear();
    requests.length = 0;
    vi.stubGlobal("fetch", vi.fn(async (url: string) => {
      requests.push(url);
      if (url.endsWith("api/market-data/latest")) return new Response(JSON.stringify(latest));
      const match = /history\/US\/(\w+)$/.exec(url);
      return match ? new Response(JSON.stringify(history(match[1]))) : new Response("", { status: 404 });
    }));
  });
  afterEach(() => vi.unstubAllGlobals());

  it("adds a holding, values it, checks it and keeps it only in this browser", async () => {
    render(<MyPortfolioPage now={new Date("2026-12-04T00:00:00Z")} />);
    expect(screen.getByRole("link", { name: "내 포트폴리오" }).getAttribute("aria-current")).toBe("page");

    fireEvent.change(screen.getByLabelText("티커"), { target: { value: "avgo" } });
    fireEvent.change(screen.getByLabelText("수량"), { target: { value: "2" } });
    fireEvent.change(screen.getByLabelText("평균단가"), { target: { value: "200" } });
    fireEvent.click(screen.getByRole("button", { name: "추가" }));

    const row = (await screen.findByRole("link", { name: "AVGO" })).closest("tr")!;
    expect(within(row).getByText("$180.00")).toBeTruthy();
    expect(within(row).getByText("−10.0%")).toBeTruthy();
    expect(await within(row).findByText("실적 발표 예정 12/04(미국 날짜) 장 마감 후")).toBeTruthy();
    expect(await within(row).findByText("상승 추세")).toBeTruthy();
    expect(screen.getAllByText("504,000원").length).toBeGreaterThan(0); // 2 × $180 × 1,400
    expect(JSON.parse(window.localStorage.getItem(STORAGE_KEY)!).holdings).toEqual([{ ticker: "AVGO", market: "US", shares: 2, avgCost: 200 }]);
    // Change history: the action and one valuation for the price date of the closes used.
    const stored = JSON.parse(window.localStorage.getItem(STORAGE_KEY)!);
    expect(stored.events[0]).toMatchObject({ kind: "추가", ticker: "AVGO", detail: "AVGO 2주 @ 200" });
    expect(stored.snapshots[0]).toMatchObject({ date: "2026-12-04", totalKrw: 504000 });
    const history = within(document.getElementById("history")!);
    expect(history.getByText("2026-12-04")).toBeTruthy();
    expect(history.getByText("첫 기록")).toBeTruthy();
    // Only the site's own price endpoints were called; holdings are never sent.
    expect(requests.every((url) => /api\/market-data\/(latest|history\/US\/AVGO)$/.test(url))).toBe(true);

    fireEvent.click(within(row).getByRole("button", { name: "AVGO 삭제" }));
    expect(screen.queryByRole("link", { name: "AVGO" })).toBeNull();
    expect(JSON.parse(window.localStorage.getItem(STORAGE_KEY)!).holdings).toEqual([]);
    expect(JSON.parse(window.localStorage.getItem(STORAGE_KEY)!).events[0]).toMatchObject({ kind: "삭제", ticker: "AVGO" });
  });

  it("rejects bad input with a message instead of saving", () => {
    render(<MyPortfolioPage now={new Date("2026-12-04T00:00:00Z")} />);
    fireEvent.change(screen.getByLabelText("티커"), { target: { value: "AAPL" } });
    fireEvent.change(screen.getByLabelText("수량"), { target: { value: "-1" } });
    fireEvent.change(screen.getByLabelText("평균단가"), { target: { value: "10" } });
    fireEvent.click(screen.getByRole("button", { name: "추가" }));
    expect(screen.getByRole("status").textContent).toContain("수량은 0보다 커야 합니다");
    expect(window.localStorage.getItem(STORAGE_KEY)).toBeNull();
  });
});
