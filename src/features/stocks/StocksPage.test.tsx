import { render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import type { NewsDigest } from "../news/newsDigest";
import type { SiteSnapshot } from "./siteSnapshot";
import StocksPage from "./StocksPage";

const entry = (rank: number, rankChange1d: number | null, rankChange5d: number | null, leader: string) =>
  ({ date: "2026-12-04", marketDate: "2026-12-03", rank, score: 50, leader, leaderTicker: leader, rankChange1d, rankChange5d, return1d: 0.01, return20d: 0.02, quality: "상승 확산" });
const snapshot = {
  schemaVersion: 1, builtAt: "", latestReportDate: "2026-12-04",
  reports: [{ displayDate: "2026-12-04", marketDate: "2026-12-03", state: "조정", riskLevel: "보통", topSector: "", topTheme: "" }],
  instruments: [],
  groups: [
    { kind: "sector", slug: "information-technology", name: "정보기술 (Information Technology)", history: [entry(2, 6, -1, "PANW")] },
    { kind: "sector", slug: "energy", name: "에너지 (Energy)", history: [entry(9, 0, null, "KMI")] },
    { kind: "theme", slug: "사이버보안", name: "사이버보안", history: [entry(1, 3, 4, "PANW")] },
    { kind: "theme", slug: "ai-반도체", name: "AI 반도체", history: [entry(8, -2, 0, "AMD")] },
  ],
} as unknown as SiteSnapshot;
const item = (topic: string, headline: string) => ({ date: "2026-12-04", marketDate: "2026-12-03", topic, headline, url: `https://example.com/${encodeURIComponent(headline)}`, sources: "", tone: "", interpretation: "", confirmation: "주가 반영", priceNote: "", itemCount: 1 });
const digest = {
  schemaVersion: 1, builtAt: "", reports: [{ displayDate: "2026-12-04", marketDate: "2026-12-03" }],
  items: [item("AI·반도체", "Chip stocks slide"), item("사이버보안", "Cyber stocks jump"), item("원유", "Oil falls"), item("연준·금리", "Yields rise")],
} as unknown as NewsDigest;

vi.mock("./useSiteSnapshot", () => ({ useSiteSnapshot: () => ({ snapshot, error: "" }) }));
vi.mock("../news/useNewsDigest", () => ({ useNewsDigest: () => ({ digest, error: "" }) }));

const rowOf = (name: string) => screen.getAllByRole("link", { name }).map((link) => link.closest("tr")).find(Boolean)!;

describe("테마 및 섹터 화면", () => {
  it("shows rank changes against the previous session and five sessions back", () => {
    render(<StocksPage />);

    const it = within(rowOf("정보기술 (Information Technology)"));
    expect(it.getByLabelText("전 거래일보다 6계단 상승").textContent).toBe("▲6");
    expect(it.getByLabelText("5거래일 전보다 1계단 하락").textContent).toBe("▼1");
    expect(within(rowOf("에너지 (Energy)")).getByLabelText("전 거래일과 같은 순위").textContent).toBe("–");
    expect(within(rowOf("에너지 (Energy)")).getByTitle("비교할 이전 순위 없음").textContent).toBe("—");
    expect(screen.queryByText("종목·ETF 목록")).toBeNull();
  });

  it("puts theme and sector news under one 뉴스 heading and leaves market-wide news out", () => {
    render(<StocksPage />);

    const news = screen.getByRole("region", { name: "뉴스" });
    const themes = within(within(news).getByRole("region", { name: "테마별 뉴스" })).getAllByRole("heading", { level: 4 }).map((h) => h.textContent);
    expect(themes[0]).toMatch(/^1위\s*사이버보안/);
    expect(themes[1]).toMatch(/^8위\s*AI 반도체/);
    const sectors = within(news).getByRole("region", { name: "섹터별 뉴스" });
    const sectorTitles = within(sectors).getAllByRole("heading", { level: 4 }).map((h) => h.textContent);
    expect(sectorTitles[0]).toMatch(/^2위\s*정보기술.*2건/); // AI 반도체 + 사이버보안 members are IT
    expect(sectorTitles[1]).toMatch(/^9위\s*에너지.*1건/); // oil
    expect(screen.queryByText("Yields rise")).toBeNull(); // market-wide: shown in the market report
    expect(within(rowOf("사이버보안")).getByRole("link", { name: /1건/ }).getAttribute("href")).toBe("#topic-theme-news-사이버보안");
    expect(document.getElementById("topic-theme-news-사이버보안")).toBeTruthy();
  });
});
