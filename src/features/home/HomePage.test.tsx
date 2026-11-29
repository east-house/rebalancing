import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import report from "./__fixture_report.json";
import HomePage from "./HomePage";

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
    expect(await screen.findByRole("heading", { name: "오늘의 결론" })).toBeTruthy();
    expect(screen.getByText("반등·전환 시도", { selector: "strong.text-2xl" })).toBeTruthy();
  });

  it("shows what changed since the previous report", async () => {
    render(<HomePage now={new Date("2026-11-21T00:00:00Z")} />);
    expect(await screen.findByText("직전 리포트 대비")).toBeTruthy();
    expect(screen.getByText(/2026-11-19 리포트와 비교/)).toBeTruthy();
    expect(screen.getByText("상승 중 조정")).toBeTruthy();
    expect(screen.getByText("보통")).toBeTruthy();
    expect(screen.getByText("순위가 오른 곳")).toBeTruthy();
  });
});
