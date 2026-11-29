import { describe, expect, it } from "vitest";

import type { MarketReportBundle, MarketReportIndexItem } from "../../api/marketReports";
import report from "./__fixture_report.json";
import { reportChanges } from "./reportChanges";

const bundle = report as unknown as MarketReportBundle;
const previous: MarketReportIndexItem = { displayDate: "2026-11-19", marketDate: "2026-11-18", generatedAt: "", state: "상승 중 조정", riskLevel: "높음", topSector: "", topTheme: "", publicationStatus: "published" };

describe("reportChanges", () => {
  it("compares state and risk with the previous index entry", () => {
    const changes = reportChanges(bundle, previous);
    expect(changes.previousDate).toBe("2026-11-19");
    expect(changes.state).toEqual({ before: "상승 중 조정", after: "반등·전환 시도" });
    expect(changes.risk).toEqual({ before: "높음", after: "높음" });
  });

  it("reports a new first place and the largest rank moves from the report rows", () => {
    const changes = reportChanges(bundle, previous);
    expect(changes.newLeaders.some((move) => move.kind === "sector" && move.name.startsWith("유틸리티"))).toBe(true);
    expect(changes.risers.every((move) => move.change > 0 && move.rank !== 1)).toBe(true);
    expect(changes.fallers.every((move) => move.change < 0)).toBe(true);
    expect(changes.risers.length).toBeLessThanOrEqual(3);
    const sizes = changes.fallers.map((move) => Math.abs(move.change));
    expect(sizes).toEqual([...sizes].sort((a, b) => b - a));
  });

  it("omits the state comparison when there is no previous report", () => {
    const changes = reportChanges(bundle, null);
    expect(changes.previousDate).toBeNull();
    expect(changes.state).toBeNull();
    expect(changes.risk).toBeNull();
  });
});
