import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { navigate } from "./app/navigation";
import RootApp, { preloadRoute } from "./RootApp";
import { resetSiteSnapshot, type SiteSnapshot } from "./features/stocks/siteSnapshot";

vi.mock("./features/home/HomePage", async () => {
  const { default: AppShell } = await import("./components/AppShell");
  return { default: () => <AppShell current="home"><h1>Home</h1></AppShell> };
});

vi.mock("./features/market-report/MarketReportPage", () => ({
  default: ({ initialDate }: { initialDate?: string }) => <main><h1>Market report {initialDate ?? "latest"}</h1></main>,
}));

vi.mock("./features/portfolio-report/PortfolioReportPage", () => ({
  default: () => <main><h1>Portfolio report</h1></main>,
}));

vi.mock("./features/site-info/SiteInfoPage", () => ({
  default: ({ kind }: { kind: string }) => <main><h1>Info: {kind}</h1></main>,
}));

const canonical = () => document.querySelector('link[rel="canonical"]')?.getAttribute("href");

const snapshot: SiteSnapshot = {
  schemaVersion: 1, builtAt: "2026-11-28T00:00:00.000Z", latestReportDate: "2026-11-20",
  reports: [{ displayDate: "2026-11-20", marketDate: "2026-11-19", state: "반등·전환 시도", riskLevel: "높음", topSector: "유틸리티 (Utilities)", topTheme: "바이오테크" }],
  instruments: [{ ticker: "AMD", name: "Advanced Micro Devices", kind: "stock", quotes: [], leaderships: [{
    date: "2026-11-20", marketDate: "2026-11-19", scope: "theme", group: "AI 반도체", slug: "ai-반도체", score: 0.9, phase: "추세 진행",
    return1d: 0.031, return20d: 0.1, return60d: 0.2, rsi14: 60, ma20Gap: 0.02, volumeRatio: 1.1, riskNote: "20일선 이탈 여부 확인" }] }],
  groups: [],
};

describe("RootApp routes", () => {
  beforeEach(() => { window.history.replaceState({}, "", "/"); });
  afterEach(() => { cleanup(); vi.unstubAllGlobals(); resetSiteSnapshot(); });

  it("opens the home page at the root URL with seven top-level sections", async () => {
    render(<RootApp />);
    expect(await screen.findByRole("heading", { name: "Home" })).toBeTruthy();
    expect(document.title).toBe("TM Reports — 미국 주식 시장 정보와 투자 도구");
    const menu = screen.getByRole("navigation", { name: "주요 메뉴" });
    expect(within(menu).getAllByRole("link").map((link) => [link.textContent, link.getAttribute("href")])).toEqual([
      ["홈", "/"], ["시장 리포트", "/market"], ["매매 리포트", "/trading"], ["포트폴리오 리포트", "/portfolio-report/mine"],
      ["테마 및 섹터", "/stocks"], ["투자 도구", "/tools"], ["가이드", "/guide"],
    ]);
    expect(within(menu).getByRole("link", { name: "홈" }).getAttribute("aria-current")).toBe("page");
  });

  it("navigates with menu links without reloading", async () => {
    render(<RootApp />);
    fireEvent.click(within(await screen.findByRole("navigation", { name: "주요 메뉴" })).getByRole("link", { name: "투자 도구" }));
    expect(window.location.pathname).toBe("/tools");
    expect(await screen.findByRole("heading", { level: 1, name: "투자 도구" })).toBeTruthy();
  });

  it("opens the market report, its per-date URL and the old /report URL", async () => {
    window.history.replaceState({}, "", "/market");
    const { unmount } = render(<RootApp />);
    expect(await screen.findByRole("heading", { name: "Market report latest" })).toBeTruthy();
    unmount();

    window.history.replaceState({}, "", "/market/2026-11-20");
    render(<RootApp />);
    expect(screen.getByRole("heading", { name: "Market report 2026-11-20" })).toBeTruthy();
    expect(document.title).toBe("2026-11-20 미국 시장 리포트 — TM Reports");
    expect(canonical()).toBe("https://tm-reports.com/market/2026-11-20");
    cleanup();

    window.history.replaceState({}, "", "/report");
    render(<RootApp />);
    expect(screen.getByRole("heading", { name: "Market report latest" })).toBeTruthy();
  });

  it("renders an already-loaded page immediately without a loading fallback", async () => {
    await preloadRoute("/portfolio-report");
    window.history.replaceState({}, "", "/portfolio-report");
    render(<RootApp />);
    expect(screen.getByRole("heading", { name: "Portfolio report" })).toBeTruthy();
    expect(screen.queryByText("화면을 불러오는 중…")).toBeNull();
  });

  it.each(["/rebalancing", "/trading-test-report", "/etf-research", "/soxl-loc", "/minervini-report", "/market/not-a-date"])("falls back to the home page for unknown page %s", (path) => {
    window.history.replaceState({}, "", path);
    render(<RootApp />);
    expect(screen.getByRole("heading", { name: "Home" })).toBeTruthy();
  });

  it("follows browser history and programmatic navigation", async () => {
    render(<RootApp />);
    act(() => {
      window.history.pushState({}, "", "/portfolio-report");
      window.dispatchEvent(new PopStateEvent("popstate"));
    });
    expect(await screen.findByRole("heading", { name: "Portfolio report" })).toBeTruthy();
    expect(document.title).toBe("매매법 모의투자 — TM Reports");
    act(() => navigate("/"));
    expect(screen.getByRole("heading", { name: "Home" })).toBeTruthy();
  });

  it("opens the VR installment page at /vr", async () => {
    window.localStorage.removeItem("tm.vr-installment");
    window.history.replaceState({}, "", "/vr");
    render(<RootApp />);
    expect(await screen.findByRole("heading", { name: "라오어 VR 적립식" })).toBeTruthy();
    expect(document.title).toBe("TM Reports — 라오어 VR 적립식");
  });

  it("renders a guide article and the calculators", async () => {
    window.history.replaceState({}, "", "/guide/read-market-report");
    render(<RootApp />);
    expect(await screen.findByRole("heading", { level: 1, name: "미국 시장 데일리 리포트 읽는 법" })).toBeTruthy();
    await waitFor(() => expect(document.title).toBe("미국 시장 데일리 리포트 읽는 법 — TM Reports"));
    cleanup();

    window.history.replaceState({}, "", "/tools/fx-return");
    render(<RootApp />);
    expect(await screen.findByRole("heading", { level: 1, name: "환율 반영 수익률 계산기" })).toBeTruthy();
    fireEvent.change(screen.getByLabelText("현재 환율"), { target: { value: "1300" } });
    // Same exchange rate as at purchase: the KRW return equals the 10% price return.
    expect(within(screen.getByRole("region", { name: "계산 결과" })).getAllByText("+10.00%", { selector: "strong" })).toHaveLength(2);
  });

  it("renders a stock page from the static site snapshot", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify(snapshot), { status: 200 })));
    window.history.replaceState({}, "", "/stocks/amd");
    render(<RootApp />);
    expect(await screen.findByRole("heading", { level: 1, name: "Advanced Micro Devices (AMD)" })).toBeTruthy();
    expect(screen.getByText(/최근 1개 시장 리포트 중 1번 AI 반도체의 대장주로 선정/)).toBeTruthy();
    expect(canonical()).toBe("https://tm-reports.com/stocks/AMD");
    fireEvent.click(screen.getByRole("button", { name: /관심 종목 추가/ }));
    expect(JSON.parse(localStorage.getItem("tm.watchlist.v1") ?? "[]")).toEqual(["AMD"]);
    localStorage.removeItem("tm.watchlist.v1");
  });

  it("renders the public policy pages at stable URLs", () => {
    window.history.replaceState({}, "", "/privacy");
    render(<RootApp />);
    expect(screen.getByRole("heading", { name: "Info: privacy" })).toBeTruthy();
    expect(document.title).toBe("개인정보처리방침 — TM Reports");
    expect(canonical()).toBe("https://tm-reports.com/privacy");
  });
});
