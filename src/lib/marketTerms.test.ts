import { describe, expect, it } from "vitest";

import { displayRow, phaseTerm } from "./marketTerms";

describe("market display terms", () => {
  it("shows standard terms for pipeline labels and leaves numbers and dates as they are", () => {
    const row = displayRow({ chart_phase: "추세 진행", leader: "강세 종목 없음", leader_phase: "상승 중 눌림", price_confirmation: "미확인: AI 반도체 1일 -2.6%", return_20d: 0.051, date: "2026-11-20" });
    expect(row).toEqual({ chart_phase: "상승 추세", leader: "조건 충족 종목 없음", leader_phase: "눌림목", price_confirmation: "미반영: AI 반도체 1일 -2.6%", return_20d: 0.051, date: "2026-11-20" });
  });

  it("keeps labels it does not know", () => {
    expect(phaseTerm("하락 추세")).toBe("하락 추세");
    expect(displayRow({ interpretation: "추세 진행 중" }).interpretation).toBe("추세 진행 중");
  });
});
