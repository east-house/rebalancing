import { describe, expect, it } from "vitest";

import { isUnclassified, sectorText, themeText, UNCLASSIFIED_SECTOR, UNCLASSIFIED_THEME } from "./strategyLabels";

describe("전략 분류 표시", () => {
  it("shows the strategy's internal unclassified codes as readable text and leaves real names alone", () => {
    expect(sectorText("Unknown::ILMN")).toBe(UNCLASSIFIED_SECTOR);
    expect(themeText("Unmapped::TWLO")).toBe(UNCLASSIFIED_THEME);
    expect(sectorText("Information Technology")).toBe("Information Technology");
    expect(themeText("사이버보안")).toBe("사이버보안");
    expect(isUnclassified("Unknown::FTNT")).toBe(true);
    expect(isUnclassified("Information Technology")).toBe(false);
  });
});
