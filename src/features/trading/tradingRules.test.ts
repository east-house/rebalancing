import { describe, expect, it } from "vitest";

import { context, tradingReport } from "./tradingFixture";
import {
  eventGate, eventRisks, posture, principles, qualityText, setupOf, sizeGuide, stateChange, swingCandidates,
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
    expect(stateChange(report())).toEqual({ current: "조정", previous1d: "눌림목", previous5d: "조정", changed1d: true, changed5d: false });
    expect(stateChange(report({ tradingContext: undefined })).previous1d).toBeNull();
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
