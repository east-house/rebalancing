import { describe, expect, it } from "vitest";

import { parseRoute } from "../app/routes";
import { findWeeklyRecap, WEEKLY_RECAPS } from "./weeklyRecaps";

describe("weekly recaps", () => {
  it("lists unique Monday weeks, newest first", () => {
    const weeks = WEEKLY_RECAPS.map((recap) => recap.week);
    expect(new Set(weeks).size).toBe(weeks.length);
    expect([...weeks].sort().reverse()).toEqual(weeks);
    // Weeks are keyed by the Monday of the US trading week.
    for (const week of weeks) expect(new Date(`${week}T12:00:00Z`).getUTCDay()).toBe(1);
  });

  it("links only to dated daily report pages", () => {
    for (const recap of WEEKLY_RECAPS) {
      expect(recap.reports.length).toBeGreaterThan(0);
      for (const date of recap.reports) expect(parseRoute(`/market/${date}`)).toEqual({ page: "market", date });
      expect(findWeeklyRecap(recap.week)).toBe(recap);
    }
  });

  it("never says the text was written automatically or by AI, and never recommends a trade", () => {
    const text = JSON.stringify(WEEKLY_RECAPS);
    expect(text).not.toMatch(/AI가 (작성|생성)|인공지능|LLM|자동 ?(작성|생성)/);
    expect(text).not.toMatch(/매수하세요|매도하세요|사세요|파세요/);
  });
});
