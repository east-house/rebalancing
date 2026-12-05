import { render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import type { NewsDigest } from "../news/newsDigest";
import type { SiteSnapshot } from "./siteSnapshot";
import StocksPage from "./StocksPage";

const snapshot = {
  schemaVersion: 1, builtAt: "", latestReportDate: "2026-12-04",
  reports: [{ displayDate: "2026-12-04", marketDate: "2026-12-03", state: "조정", riskLevel: "보통", topSector: "", topTheme: "" }],
  instruments: [],
  groups: [
    { kind: "theme", slug: "사이버보안", name: "사이버보안", history: [{ date: "2026-12-04", marketDate: "2026-12-03", rank: 1, score: 90, leader: "PANW", leaderTicker: "PANW" }] },
    { kind: "theme", slug: "ai-반도체", name: "AI 반도체", history: [{ date: "2026-12-04", marketDate: "2026-12-03", rank: 8, score: 10, leader: "AMD", leaderTicker: "AMD" }] },
  ],
} as unknown as SiteSnapshot;
const item = (topic: string, headline: string) => ({ date: "2026-12-04", marketDate: "2026-12-03", topic, headline, url: `https://example.com/${headline}`, sources: "", tone: "", interpretation: "", confirmation: "주가 반영", priceNote: "", itemCount: 1 });
const digest = {
  schemaVersion: 1, builtAt: "", reports: [{ displayDate: "2026-12-04", marketDate: "2026-12-03" }],
  items: [item("AI·반도체", "Chip stocks slide"), item("사이버보안", "Cyber stocks jump"), item("금리", "Yields rise")],
} as unknown as NewsDigest;

vi.mock("./useSiteSnapshot", () => ({ useSiteSnapshot: () => ({ snapshot, error: "" }) }));
vi.mock("../news/useNewsDigest", () => ({ useNewsDigest: () => ({ digest, error: "" }) }));

describe("테마 및 섹터 화면", () => {
  it("shows theme news in the ranking and below it in theme-rank order, then market-issue news", () => {
    render(<StocksPage />);

    expect(screen.getByRole("heading", { level: 1, name: "테마 및 섹터 흐름" })).toBeTruthy();
    const ranking = screen.getAllByRole("link", { name: "사이버보안" }).map((link) => link.closest("tr")).find(Boolean)!;
    expect(within(ranking).getByRole("link", { name: /1건/ }).getAttribute("href")).toBe("#topic-사이버보안");
    const themeNews = screen.getByRole("region", { name: "테마별 뉴스와 가격 반응" });
    const headings = within(themeNews).getAllByRole("heading", { level: 3 }).map((heading) => heading.textContent);
    expect(headings[0]).toMatch(/^1위\s*사이버보안/);
    expect(headings[1]).toMatch(/^8위\s*AI 반도체/);
    expect(within(screen.getByRole("region", { name: "시장 이슈 뉴스" })).getByText("Yields rise")).toBeTruthy();
  });
});
