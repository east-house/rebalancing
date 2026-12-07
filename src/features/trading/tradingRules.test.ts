import { describe, expect, it } from "vitest";

import type { CandleBar, TradeLevel } from "../../api/marketReports";
import { context, tradingReport } from "./tradingFixture";
import {
  eventGate, eventRisks, mddTarget, overextended, posture, pricePlan, principles, priorityCandidates, qualityText, setupOf, sizeGuide, stateChange,
  swingCandidates, type SwingCandidate,
} from "./tradingRules";

const report = tradingReport;

describe("매매 환경", () => {
  it("keeps the moved posture text and adds sizing advice at high risk", () => {
    expect(posture("하락 추세", "높음")).toMatch(/^지수가 추세를 회복하기 전까지는.*포지션 크기를 작게/);
    expect(posture("상승 확산", "낮음")).not.toMatch(/포지션 크기/);
    expect(posture("상승 중 눌림", "보통")).toMatch(/^200일선 위 상승 구조/); // pipeline name → display term
    expect(posture("알 수 없음", "")).toMatch(/직접 확인/);
  });

  it("maps the state to the decided size multiplier and lowers it one step at high risk", () => {
    expect(sizeGuide("상승 확산", "낮음")).toMatchObject({ multiplier: 1, stance: "공격", reducedForRisk: false });
    expect(sizeGuide("눌림목", "보통")).toMatchObject({ multiplier: 0.75, stance: "중립" });
    expect(sizeGuide("조정", "높음")).toMatchObject({ multiplier: 0.25, base: 0.5, reducedForRisk: true, stance: "방어" });
    expect(sizeGuide("하락 추세", "높음")).toMatchObject({ multiplier: 0.25, reducedForRisk: false }); // floor
    expect(sizeGuide("", "")).toMatchObject({ multiplier: null, stance: "판정 불가" });
  });

  it("lists principles: index, the split line, inflation and the event gate", () => {
    const lines = principles(report(), "weak-index-broad");
    expect(lines.map((line) => line.scope)).toEqual(["지수", "종목", "물가", "일정"]);
    expect(lines[3].text).toContain("08:30(미 동부시간) Employment Situation for November 2026");
    expect(principles(report({ macroAxes: [], tradingContext: context({ eventRisks: [] }) }), null).map((l) => l.scope)).toEqual(["지수"]);
  });

  it("shows the state change in display terms", () => {
    expect(stateChange(report())).toEqual({ current: "조정", previous1d: "눌림목", previous5d: "조정", changed1d: true, changed5d: false, fromArchive: false });
    expect(stateChange(report({ tradingContext: undefined })).previous1d).toBeNull();
  });

  it("older reports compare with the published state of the previous and fifth previous US session", () => {
    const old = report({ tradingContext: undefined, displayDate: "2026-11-30", marketDate: "2026-11-27" });
    const item = (displayDate: string, marketDate: string, state: string) => ({ displayDate, marketDate, state });
    const archive = [
      item("2026-11-30", "2026-11-27", "조정"),
      item("2026-11-27", "2026-11-25", "상승 추세"), // Thanksgiving repeat of 11-25: one session, not two
      item("2026-11-26", "2026-11-25", "상승 추세"),
      item("2026-11-25", "2026-11-24", "조정"),
      item("2026-11-24", "2026-11-21", "조정"),
      item("2026-11-23", "2026-11-20", "조정"),
      item("2026-11-21", "2026-11-19", "상승 확산"),
    ];

    expect(stateChange(old, archive)).toMatchObject({ previous1d: "상승 추세", previous5d: "상승 확산", changed1d: true, changed5d: true, fromArchive: true });
    expect(stateChange(old, archive.slice(0, 1)).previous1d).toBeNull(); // nothing earlier: still "비교 자료 없음"
    expect(stateChange(report(), archive).fromArchive).toBe(false); // tradingContext wins
  });
});

describe("매매일 이벤트", () => {
  it("uses the trading context, and derives the same list for reports without one", () => {
    expect(eventRisks(report())).toHaveLength(2);
    expect(eventRisks(report({ tradingContext: undefined }))).toEqual([
      { kind: "경제지표", time: "08:30", label: "Employment Situation for November 2026", source: "BLS" },
      { kind: "실적", time: "장 마감 후", label: "Broadcom", symbol: "AVGO" },
    ]);
    expect(eventRisks(report({ tradingContext: undefined, tradeDate: undefined }))).toEqual([]);
  });

  it("gates new entries only for market-wide releases", () => {
    expect(eventGate(eventRisks(report()))).toMatch(/발표 전에는 신규 진입을 보류/);
    expect(eventGate([{ kind: "경제지표", time: "10:00", label: "Productivity and Costs" }])).toBeNull();
    expect(eventGate([{ kind: "실적", time: "장 마감 후", label: "Broadcom", symbol: "AVGO" }])).toBeNull();
  });
});

describe("스윙 후보", () => {
  it("classifies setups by chart phase, pipeline or display name", () => {
    expect(setupOf("돌파 초기").setup).toBe("돌파");
    expect(setupOf("눌림목").setup).toBe("눌림 매수");
    expect(setupOf("과열 상승").setup).toBe("추격 금지");
    expect(setupOf("추세 이탈").setup).toBe("제외");
  });

  it("takes leaders of the top three groups and top themes' ETFs, best setups first, with warnings", () => {
    const rows = swingCandidates(report());

    expect(rows.map((row) => `${row.kind}:${row.ticker}:${row.setup}`)).toEqual([
      "종목:AVGO:돌파", "종목:CRWD:눌림 매수", "ETF:CIBR:눌림 매수", "종목:AWK:추격 금지",
    ]); // XOM's sector is 9th, SMH's theme 8th
    expect(rows[0].warnings).toEqual(["매매일 실적 발표(장 마감 후)"]);
  });

  it("flags a candidate whose theme moved without a found cause", () => {
    const moved = report({ tradingContext: context({ themeMoves: [{ theme: "사이버보안", window: "5일", return: 0.083, relative: 0.055, cause: "원인 미확인", headline: null, url: null }] }) });

    const crwd = swingCandidates(moved).find((row) => row.ticker === "CRWD");

    expect(crwd?.warnings).toEqual(["테마 급변 원인 미확인"]);
  });
});

it("names quality flags in Korean", () => {
  expect(qualityText({ code: "delisted_excluded", detail: "AES, TECH" })).toBe("거래가 끝난 종목 제외: AES, TECH");
  expect(qualityText({ code: "new_code", detail: "x" })).toBe("new_code: x");
});

describe("진입·손절 가격", () => {
  const level = (overrides: Partial<TradeLevel> = {}): TradeLevel => ({
    ticker: "AAA", role: "sector_leader", group: "Utilities", date: "2026-12-03", close: 100, ma20: 95, ma50: 90,
    prior_high_55: 97, swing_low_20: 88, atr14: 2.5, atr_stop: 95, chart_phase: "돌파 초기", ...overrides,
  });

  it("breakout: stop half an ATR under the old high, or the 20-day line while the old high is still above the close", () => {
    expect(pricePlan("돌파", level())).toMatchObject({ entry: 100, entryBasis: "종가", stop: 95.75, stopBasis: "돌파 전 고점", atrStop: 95, wide: false });
    expect(pricePlan("돌파", level())!.stopPct).toBeCloseTo(-0.0425);
    // IBB on 12/03: old high 226.34 just under the close 226.84 — the buffer keeps the stop off the noise.
    expect(pricePlan("돌파", level({ close: 226.84, prior_high_55: 226.34, atr14: 5.69 }))!.stop).toBeCloseTo(223.495);
    // DRI on 12/03: close 243.98 under the old high 244.79 (inside the 0.5% breakout band); the buffered stop still sits below.
    expect(pricePlan("돌파", level({ close: 243.98, prior_high_55: 244.79, ma20: 234.57, atr14: 6.17 }))).toMatchObject({ stopBasis: "돌파 전 고점" });
    expect(pricePlan("돌파", level({ prior_high_55: 102 }))).toMatchObject({ stop: 95, stopBasis: "20일선" });
  });

  it("pullback and trend: 50-day stop; trend and chase setups wait at the 20-day line", () => {
    expect(pricePlan("눌림 매수", level())).toMatchObject({ entry: 100, stop: 90, stopBasis: "50일선" });
    expect(pricePlan("추세 추종", level())).toMatchObject({ entry: 95, entryBasis: "20일선", stop: 90, atrStop: 90 });
    expect(pricePlan("추격 금지", level())).toMatchObject({ entry: 95, stop: null, atrStop: null });
    expect(pricePlan("전환 관찰", level())).toMatchObject({ stop: 88, stopBasis: "20일 저점" });
  });

  it("drops stops at or above the entry and plans nothing without levels", () => {
    expect(pricePlan("눌림 매수", level({ ma50: 101 }))).toMatchObject({ stop: null, stopPct: null });
    expect(pricePlan("제외", level())).toBeNull();
    expect(pricePlan("돌파", undefined)).toBeNull();
    expect(pricePlan("추세 추종", level({ ma20: null }))).toBeNull();
  });

  it("attaches plans to candidates and adds the top sectors' ETFs", () => {
    const rows = swingCandidates(report({ tradeLevels: [
      level({ ticker: "AVGO" }),
      level({ ticker: "XLU", role: "sector_etf", group: "Utilities", chart_phase: "추세 진행" }),
      level({ ticker: "XLE", role: "sector_etf", group: "Energy", chart_phase: "돌파 초기" }), // 9th sector
    ] }));

    expect(rows.find((row) => row.ticker === "AVGO")?.plan?.stop).toBe(95.75);
    const xlu = rows.find((row) => row.ticker === "XLU");
    expect(xlu).toMatchObject({ kind: "ETF", name: "유틸리티 섹터 ETF", phase: "상승 추세", setup: "추세 추종", groupRank: 1 });
    expect(rows.some((row) => row.ticker === "XLE")).toBe(false);
  });
});

describe("과열·넓은 손절", () => {
  const level = (overrides: Partial<TradeLevel> = {}): TradeLevel => ({
    ticker: "PANW", role: "sector_leader", group: "Information Technology", date: "2026-12-03", close: 461.91, ma20: 351.64,
    ma50: 369.31, prior_high_55: 419.91, swing_low_20: 301.28, atr14: 26.51, atr_stop: 408.89, chart_phase: "상승 전환", ...overrides,
  });

  it("treats a price far above its 20-day line as a chase whatever the phase (PANW +31% on 12/03)", () => {
    expect(overextended(level())).toBe(true);
    expect(overextended(level({ close: 380 }))).toBe(false); // +8%, under 10% and 2.5 ATR
    expect(overextended(undefined)).toBe(false);
    const rows = swingCandidates(tradingReport({ leaders: [{ scope: "sector", group: "Utilities", group_display: "유틸리티", name: "PANW", ticker: "PANW", chart_phase: "추세 전환" }], tradeLevels: [level()] }));
    const panw = rows.find((row) => row.ticker === "PANW")!;
    expect(panw).toMatchObject({ setup: "추격 금지", entry: "20일선까지 되돌림 대기" });
    expect(panw.plan).toMatchObject({ entry: 351.64, stop: null });
  });

  it("puts the take-profit points two and four ATRs above the entry", () => {
    const plan = pricePlan("돌파", level({ close: 200, ma20: 190, prior_high_55: 195, atr14: 5 }))!;
    expect(plan.targets).toEqual([{ atr: 2, price: 210, pct: 0.05 }, { atr: 4, price: 220, pct: 0.1 }]);
    // A pullback setup measures from the 20-day line it waits for.
    expect(pricePlan("추격 금지", level({ close: 200, ma20: 180, atr14: 5 }))!.targets.map((target) => target.price)).toEqual([190, 200]);
    expect(pricePlan("돌파", level({ close: 200, ma20: 190, atr14: Number.NaN }))!.targets).toEqual([]);
  });

  it("puts the MDD take-profit a rise as large as the candles' deepest fall above the entry", () => {
    // Closes 100 → 120 → 102 → 110: the deepest fall is 120 → 102, −15%.
    const bars: CandleBar[] = [["d1", 100, 100, 100, 100], ["d2", 120, 120, 120, 120], ["d3", 102, 102, 102, 102], ["d4", 110, 110, 110, 110]];
    const target = mddTarget(bars, 110)!;
    expect(target.mdd).toBeCloseTo(-0.15);
    expect(target.price).toBeCloseTo(126.5);
    expect(mddTarget([["d1", 1, 1, 1, 1], ["d2", 2, 2, 2, 2]], 2)).toBeNull(); // never fell
    expect(mddTarget(undefined, 110)).toBeNull();

    const report = tradingReport({ leaders: [{ scope: "sector", group: "Utilities", group_display: "유틸리티", name: "PANW", ticker: "PANW", chart_phase: "추세 전환" }], tradeLevels: [level()] });
    const rows = swingCandidates({ ...report, tradeCandles: { PANW: bars } });
    expect(rows.find((row) => row.ticker === "PANW")!.mddTarget!.pct).toBeCloseTo(0.15);
  });

  it("flags a chart stop more than three ATRs away", () => {
    const near = level({ close: 380, ma20: 360, atr14: 20 }); // stop at the 20-day low 301.28: 3.9 ATRs
    expect(pricePlan("전환 관찰", near)!.wide).toBe(true);
    expect(pricePlan("전환 관찰", { ...near, atr14: 30 })!.wide).toBe(false); // 2.6 ATRs
    const rows = swingCandidates(tradingReport({ leaders: [{ scope: "sector", group: "Utilities", group_display: "유틸리티", name: "PANW", ticker: "PANW", chart_phase: "추세 전환" }], tradeLevels: [near] }));
    expect(rows.find((row) => row.ticker === "PANW")!.warnings).toEqual(["손절폭 큼(−20.7%) · 규모 축소"]);
  });
});

describe("먼저 볼 후보", () => {
  const candidate = (ticker: string, setup: SwingCandidate["setup"], groupRank: number, stopPct: number | null, extra: Partial<SwingCandidate> = {}): SwingCandidate => ({
    key: ticker, kind: "종목", ticker, name: ticker, group: "G", groupRank, phase: "", setup, entry: "", stop: "", return20d: null, volumeRatio: null,
    warnings: [], close: 100, mddTarget: null,
    plan: { close: 100, entry: 100, entryBasis: "종가", stop: stopPct === null ? null : 100 * (1 + stopPct), stopBasis: stopPct === null ? null : "50일선",
      stopPct, atrStop: null, atrStopPct: null, wide: false, targets: [] },
    ...extra,
  });

  it("keeps actionable setups with a near chart stop, best setup and group first, then the shortest stop", () => {
    const rows = [
      candidate("PULL", "눌림 매수", 1, -0.03),
      candidate("FAR", "돌파", 2, -0.022),
      candidate("NEAR", "돌파", 2, -0.019),
      candidate("TOP", "돌파", 1, -0.016),
      candidate("WATCH", "전환 관찰", 1, -0.05),
      candidate("CHASE", "추격 금지", 1, null),
      candidate("NOSTOP", "돌파", 1, null),
      candidate("WIDE", "돌파", 1, -0.2, { plan: { ...candidate("x", "돌파", 1, -0.2).plan!, wide: true } }),
      candidate("EARN", "돌파", 1, -0.01, { warnings: ["매매일 실적 발표(장 마감 후)"] }),
    ];

    expect(priorityCandidates(rows).map((row) => row.ticker)).toEqual(["TOP", "NEAR", "FAR", "PULL"]);
    expect(priorityCandidates(rows, 2).map((row) => row.ticker)).toEqual(["TOP", "NEAR"]);
  });

  it("carries the market date's close as the current price", () => {
    const rows = swingCandidates(tradingReport({ tradeLevels: [{
      ticker: "CRWD", role: "theme_leader", group: "사이버보안", date: "2026-12-03", close: 400, ma20: 390, ma50: 380,
      prior_high_55: 410, swing_low_20: 370, atr14: 10, atr_stop: 380, chart_phase: "눌림목",
    }] }));
    expect(rows.find((row) => row.ticker === "CRWD")!.close).toBe(400);
    expect(rows.find((row) => row.ticker === "AVGO")!.close).toBeNull(); // no level in the report
  });
});
