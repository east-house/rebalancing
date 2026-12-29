import { describe, expect, it } from "vitest";

import { buildTerrain, TERRAIN_SESSIONS, weatherOf } from "./terrain";

const day = (index: number): string => new Date(Date.UTC(2026, 0, 1 + index)).toISOString().slice(0, 10);
const prices = (count: number, close: (index: number) => number = (index) => 100 + index) =>
  Array.from({ length: count }, (_, index) => ({ date: day(index), close: close(index) }));

describe("market terrain", () => {
  it("draws only closes the report already knows", () => {
    const terrain = buildTerrain(prices(300), day(279))!;
    expect(terrain.last.date).toBe(day(279));
    expect(terrain.points).toHaveLength(TERRAIN_SESSIONS);
    expect([terrain.points[0].x, terrain.last.x]).toEqual([0, 100]);
  });

  it("marks the highest close and puts higher prices higher in the picture", () => {
    const terrain = buildTerrain(prices(50, (index) => (index === 20 ? 500 : 100 + index)), day(49))!;
    expect(terrain.peak.date).toBe(day(20));
    expect(terrain.peak.y).toBeLessThan(terrain.last.y);
  });

  it("sets the water at the 200-session average only when there are 200 sessions", () => {
    expect(buildTerrain(prices(199), day(198))!.average).toBeNull();
    expect(buildTerrain(prices(250), day(249))!.average!.value).toBeCloseTo(249.5);
  });

  it("returns nothing without a usable history and survives a flat one", () => {
    expect(buildTerrain(prices(1), day(5))).toBeNull();
    expect(buildTerrain(prices(10), "2025-01-01")).toBeNull();
    expect(buildTerrain(prices(10, () => 5), day(9))!.last.y).toBe(50);
  });
});

describe("weather of a market reading", () => {
  it.each([
    ["상승 추세", "낮음", "clear"], ["기술적 반등", "보통", "partly"], ["추세 전환", "보통", "partly"], ["보합", "", "cloudy"], ["경계", "", "cloudy"],
    ["하락 추세", "보통", "rain"], ["하락·완만", "", "rain"], ["약세", "", "rain"], ["상승 추세", "높음", "rain"], ["자료 없음", "", "cloudy"],
  ])("%s / %s", (state, risk, weather) => expect(weatherOf(state, risk)).toBe(weather));
});
