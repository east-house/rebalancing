import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import report from "./__fixture_report.json";
import HomePage, { topLeaders } from "./HomePage";

vi.mock("../../api/marketReports", async (original) => ({
  ...(await original<typeof import("../../api/marketReports")>()),
  loadMarketReportIndex: vi.fn(async () => ({ schemaVersion: 2, updatedAt: "", latestDisplayDate: "2026-11-20", reports: [
    { displayDate: "2026-11-20", marketDate: "2026-11-19", generatedAt: "", state: "", riskLevel: "", topSector: "", topTheme: "", publicationStatus: "published" },
    { displayDate: "2026-11-19", marketDate: "2026-11-18", generatedAt: "", state: "상승 중 조정", riskLevel: "보통", topSector: "", topTheme: "", publicationStatus: "published" },
  ] })),
  loadMarketReport: vi.fn(async () => report),
}));

describe("home page", () => {
  it("summarises the latest report", async () => {
    render(<HomePage now={new Date("2026-11-21T00:00:00Z")} />);
    expect(await screen.findByRole("heading", { name: "시황 요약" })).toBeTruthy();
    expect(screen.getByText("반등·전환 시도", { selector: "strong.text-2xl" })).toBeTruthy();
  });

  it("shows what changed since the previous report", async () => {
    render(<HomePage now={new Date("2026-11-21T00:00:00Z")} />);
    expect(await screen.findByText("직전 리포트 대비")).toBeTruthy();
    expect(screen.getByText(/2026-11-19 리포트와 비교/)).toBeTruthy();
    expect(screen.getByText("상승 중 조정")).toBeTruthy();
    expect(screen.getByText("보통")).toBeTruthy();
    expect(screen.getByText("순위 상승")).toBeTruthy();
  });

  it("lists each leading stock once and fills the row with the next one", () => {
    const rows = [["A", 0.9], ["B", 0.8], ["A", 0.95], ["C", 0.7]].map(([ticker, leader_score]) => ({ ticker, leader_score }));
    expect(topLeaders(rows, 3).map((row) => row.ticker)).toEqual(["A", "B", "C"]);
  });
});
