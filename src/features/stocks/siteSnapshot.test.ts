import { describe, expect, it } from "vitest";

import type { MarketReportBundle, MarketReportIndexItem } from "../../api/marketReports";
import { buildSnapshot, tickerOf } from "./siteSnapshot";

const item = (displayDate: string, marketDate: string): MarketReportIndexItem => ({ displayDate, marketDate, generatedAt: "", state: "상승 확산", riskLevel: "낮음", topSector: "", topTheme: "", publicationStatus: "published" });

function report(displayDate: string, marketDate: string, rank: number): MarketReportBundle {
  return {
    schemaVersion: 2, displayDate, marketDate, generatedAt: "", purpose: "",
    summary: { state: {}, topSector: null, weakestSector: null, topTheme: null },
    indices: [{ ticker: "^GSPC", name: "S&P 500", category: "주가지수", close: 7000.123456, return_1d: 0.01, chart_phase: "추세 진행" }],
    risks: [],
    sectors: [{ sector: "Utilities", sector_display: "유틸리티 (Utilities)", rank, sector_score: 90.4545, leader: "Consolidated Edison (ED)", leadership_quality: "상승 확산", return_1d: -0.012, relative_1d: -0.02, rank_change_1d: 2 }],
    themes: [{ theme: "바이오테크", proxy: "IBB", rank: 1, theme_score: 80, leader: "Regeneron Pharmaceuticals (REGN)" }],
    leaders: [{ ticker: "ED", name: "Consolidated Edison", scope: "sector", group_display: "유틸리티 (Utilities)", leader_score: 0.92783727, chart_phase: "추세 진행", return_1d: 0.031, return_20d: 0.05 }],
    macro: [], todayEvents: [], upcomingEvents: [], news: [], quality: {},
  };
}

describe("site snapshot", () => {
  it("collects leader, quote and group history per instrument with the report dates unchanged", () => {
    const snapshot = buildSnapshot([item("2026-11-20", "2026-11-19"), item("2026-11-19", "2026-11-18")],
      [report("2026-11-20", "2026-11-19", 1), report("2026-11-19", "2026-11-18", 3)], "2026-11-28T00:00:00.000Z");
    expect(snapshot.latestReportDate).toBe("2026-11-20");
    const ed = snapshot.instruments.find((i) => i.ticker === "ED")!;
    expect(ed.leaderships.map((e) => [e.date, e.marketDate, e.slug, e.score])).toEqual([
      ["2026-11-20", "2026-11-19", "utilities", 0.9278], ["2026-11-19", "2026-11-18", "utilities", 0.9278]]);
    expect(snapshot.instruments.find((i) => i.ticker === "SPX")).toMatchObject({ kind: "index", quotes: [{ close: 7000.1235 }, { close: 7000.1235 }] });
    expect(snapshot.instruments.find((i) => i.ticker === "IBB")).toMatchObject({ kind: "etf", proxyFor: ["바이오테크"] });
    const sector = snapshot.groups.find((g) => g.kind === "sector")!;
    expect(sector).toMatchObject({ slug: "utilities", name: "유틸리티 (Utilities)" });
    expect(sector.history.map((h) => [h.date, h.rank, h.leaderTicker])).toEqual([["2026-11-20", 1, "ED"], ["2026-11-19", 3, "ED"]]);
    // Each report's day move and rank change ride along, so the stock pages change with every report.
    expect(sector.history[0]).toMatchObject({ return1d: -0.012, relative1d: -0.02, rankChange1d: 2 });
    expect(ed.leaderships[0].return1d).toBe(0.031);
  });

  it("extracts tickers from report labels", () => {
    expect(tickerOf("Walt Disney Company (The) (DIS)")).toBe("DIS");
    expect(tickerOf("No ticker")).toBe("");
  });
});
