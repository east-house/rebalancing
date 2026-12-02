import { describe, expect, it } from "vitest";

import type { MarketReportBundle, MarketReportIndexItem } from "../../api/marketReports";
import { indexDecision } from "./indexPolicy";
import { buildSnapshot, tickerOf } from "./siteSnapshot";
import { filterInstruments, listSearch, readListState } from "./StocksPage";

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

describe("ticker page search-exposure filter", () => {
  const reports = Array.from({ length: 50 }, (_, index) => ({ displayDate: `2026-01-${String(50 - index).padStart(2, "0")}`, marketDate: "", state: "", riskLevel: "", topSector: "", topTheme: "" }));
  const leader = (date: string) => ({ date, marketDate: date, scope: "sector" as const, group: "G", slug: "g", score: 1, phase: "", return1d: 0, return20d: 0, return60d: 0, rsi14: 50, ma20Gap: 0, volumeRatio: 1, riskNote: "" });
  const quote = (date: string) => ({ date, marketDate: date, close: 1, return1d: 0, return20d: 0, return60d: 0, ma200Gap: 0, rsi14: 50, phase: "" });
  const stock = (dates: string[]) => ({ ticker: "AAA", name: "A", kind: "stock" as const, leaderships: dates.map(leader), quotes: [] });

  it("indexes a stock selected at least three times within the recent reports", () => {
    expect(indexDecision(stock(["2026-01-50", "2026-01-45", "2026-01-40"]), { reports }).indexable).toBe(true);
    expect(indexDecision(stock(["2026-01-50", "2026-01-45"]), { reports })).toEqual({ indexable: false, reason: "대장주 선정 2회(기준 3회 미만)" });
  });

  it("drops tickers whose latest record is older than the recent-report window", () => {
    // Reports are newest first; the 41st newest is outside the 40-report window.
    expect(indexDecision(stock(["2026-01-10", "2026-01-09", "2026-01-08"]), { reports })).toEqual({ indexable: false, reason: "최근 40개 리포트에 기록 없음" });
  });

  it("indexes indices and ETFs by their recorded closes", () => {
    const etf = (count: number) => ({ ticker: "SPY", name: "SPY", kind: "etf" as const, leaderships: [], quotes: reports.slice(0, count).map((r) => quote(r.displayDate)) });
    expect(indexDecision(etf(20), { reports }).indexable).toBe(true);
    expect(indexDecision(etf(19), { reports }).reason).toBe("종가 기록 19일(기준 20일 미만)");
    expect(indexDecision({ ...etf(0), proxyFor: ["바이오테크"] }, { reports }).indexable).toBe(false);
  });
});

describe("stock list URL state", () => {
  const rec = (ticker: string, kind: "stock" | "etf", selections: number, last: string) => ({ ticker, name: `${ticker} Inc`, kind, quotes: [],
    leaderships: Array.from({ length: selections }, () => ({ date: last, marketDate: last, scope: "sector" as const, group: "G", slug: "g", score: 1, phase: "", return1d: 0, return20d: 0, return60d: 0, rsi14: 0, ma20Gap: 0, volumeRatio: 0, riskNote: "" })) });
  const items = [rec("BBB", "stock", 2, "2026-11-20"), rec("AAA", "stock", 5, "2026-10-01"), rec("CCC", "etf", 0, "")];

  it("round-trips filters through the query string and ignores unknown values", () => {
    expect(readListState("?q=nv&kind=etf&sort=recent")).toEqual({ q: "nv", kind: "etf", sort: "recent" });
    expect(readListState("?kind=bogus&sort=x")).toEqual({ q: "", kind: "all", sort: "selections" });
    expect(listSearch({ q: " amd ", kind: "stock", sort: "ticker" })).toBe("?q=amd&kind=stock&sort=ticker");
    expect(listSearch({ q: "", kind: "all", sort: "selections" })).toBe("");
  });

  it("filters by kind and text and sorts by selections, recency or ticker", () => {
    const tickers = (state: Parameters<typeof filterInstruments>[1]) => filterInstruments([...items], state).map((i) => i.ticker);
    expect(tickers({ q: "", kind: "all", sort: "selections" })).toEqual(["AAA", "BBB", "CCC"]);
    expect(tickers({ q: "", kind: "all", sort: "recent" })).toEqual(["BBB", "AAA", "CCC"]);
    expect(tickers({ q: "", kind: "stock", sort: "ticker" })).toEqual(["AAA", "BBB"]);
    expect(tickers({ q: "ccc", kind: "all", sort: "selections" })).toEqual(["CCC"]);
  });
});
