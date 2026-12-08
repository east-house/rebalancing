import { describe, expect, it } from "vitest";

import type { MarketReportBundle, MarketReportIndexItem } from "../../api/marketReports";
import { previousSessionReport, sessionChanges } from "./sessionChanges";

const bundle = (over: Partial<MarketReportBundle> & { state?: Record<string, number | string> }): MarketReportBundle => ({
  schemaVersion: 2, displayDate: "2026-12-07", marketDate: "2026-12-04", generatedAt: "", purpose: "",
  indices: [], risks: [], sectors: [], themes: [], leaders: [], macro: [], todayEvents: [], upcomingEvents: [], news: [],
  ...over,
  summary: { state: { state: "하락 추세", risk_level: "보통", ...over.state }, topSector: null, weakestSector: null, topTheme: null },
}) as MarketReportBundle;

const sector = (key: string, display: string, rank: number, leader = "") => ({ sector: key, sector_display: display, rank, leader });

const today = bundle({
  state: { state: "하락 추세", risk_level: "보통", sp500_return_1d: -0.0147, sp500_ma50_gap: -0.035, sp500_ma200_gap: -0.008, vix: 21.7, breadth_above_ma50: 0.642, breadth_positive_1d: 0.553 },
  sectors: [sector("Industrials", "산업재 (Industrials)", 1, "DuPont (DD)"), sector("Utilities", "유틸리티 (Utilities)", 2, "AWK"), sector("Financials", "금융 (Financials)", 11)],
  themes: [
    { theme: "사이버보안", rank: 1, return_1d: 0.007 },
    { theme: "AI 반도체", rank: 8, return_1d: -0.06, move_headline: "Cybersecurity stocks surge, Nvidia sinks - CNBC" },
  ],
  macroAxes: [{ axis: "물가", status: "재가속" }, { axis: "성장", status: "개선" }],
});
const yesterday = bundle({
  displayDate: "2026-12-04", marketDate: "2026-12-03",
  state: { state: "조정", risk_level: "보통", sp500_ma50_gap: -0.02, sp500_ma200_gap: 0.006, vix: 18.5, breadth_above_ma50: 0.64 },
  sectors: [sector("Utilities", "유틸리티 (Utilities)", 1, "AWK"), sector("Industrials", "산업재 (Industrials)", 2, "GE"), sector("Financials", "금융 (Financials)", 5)],
  themes: [{ theme: "사이버보안", rank: 1 }, { theme: "AI 반도체", rank: 7 }],
  macroAxes: [{ axis: "물가", status: "둔화" }, { axis: "성장", status: "개선" }],
});
const item = (displayDate: string, marketDate: string, state: string): MarketReportIndexItem => ({ displayDate, marketDate, state, generatedAt: "", riskLevel: "", topSector: "", topTheme: "" });

describe("previousSessionReport", () => {
  it("skips reports that repeat the same US session (holidays)", () => {
    const items = [item("2026-11-27", "2026-11-25", "조정"), item("2026-11-26", "2026-11-25", "조정"), item("2026-11-25", "2026-11-24", "조정")];
    expect(previousSessionReport(items, "2026-11-27")?.displayDate).toBe("2026-11-25");
    expect(previousSessionReport(items, "2026-11-25")).toBeUndefined();
  });
});

describe("sessionChanges", () => {
  const changes = sessionChanges(today, yesterday, [item("2026-12-07", "2026-12-04", "하락 추세"), item("2026-12-04", "2026-12-03", "조정")]);
  const all = changes.map((c) => c.text).join(" ");

  it("explains a change of market state and the moving-average crossings", () => {
    expect(all).toContain("'조정'에서 '하락 추세'로 바뀌었습니다");
    expect(all).toContain("200일선 아래로 내려왔습니다");
    expect(all).toContain("VIX가 20을 넘어섰습니다");
  });

  it("compares breadth with the previous session in percentage points", () => {
    expect(all).toContain("64.0%에서 64.2%로 0.2%p 늘었습니다");
  });

  it("names the new top sector, the biggest rank moves and leader changes", () => {
    expect(all).toContain("1위 섹터가 유틸리티에서 산업재로 바뀌었습니다");
    expect(all).toContain("금융은 5위에서 11위로");
    expect(all).toContain("산업재 대장주가 GE에서 DuPont (DD)로 바뀌었습니다");
  });

  it("attaches the reported headline to the theme that moved most", () => {
    expect(all).toContain("AI 반도체 테마가 1일 -6.0%로 가장 크게 움직였습니다");
    expect(all).toContain("Cybersecurity stocks surge, Nvidia sinks - CNBC");
  });

  it("reports macro axes whose status changed", () => {
    expect(all).toContain("물가 축이 '둔화'에서 '재가속'으로 바뀌었습니다");
    expect(all).not.toContain("성장 축이");
  });

  it("counts how many sessions a state has lasted", () => {
    const history = [item("2026-12-07", "2026-12-04", "조정"), item("2026-12-04", "2026-12-03", "조정"), item("2026-12-03", "2026-12-02", "조정"), item("2026-12-02", "2026-12-01", "상승 추세")];
    const same = sessionChanges(bundle({ state: { state: "조정" } }), bundle({ marketDate: "2026-12-03", state: { state: "조정" } }), history);
    expect(same[0]?.text).toContain("'조정' 국면이 3거래일째 이어졌습니다");
  });

  it("points a report that repeats the previous US session to the earlier report instead of repeating it", () => {
    const items = [item("2026-11-27", "2026-11-25", "하락 추세"), item("2026-11-26", "2026-11-25", "하락 추세"), item("2026-11-25", "2026-11-24", "하락 추세")];
    const repeat = sessionChanges(bundle({ displayDate: "2026-11-27", marketDate: "2026-11-25" }), yesterday, items);
    expect(repeat).toHaveLength(1);
    expect(repeat[0]?.text).toContain("2026-11-26 리포트와 같은 미국장(2026-11-25) 기준");
  });

  it("returns nothing when there is no earlier session to compare", () => {
    expect(sessionChanges(today, undefined, [])).toEqual([]);
  });
});
