import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { tradingReport } from "../trading/tradingFixture";
import LeadershipSection from "./LeadershipSection";

describe("섹터·테마 순위 표시", () => {
  it("marks a weak leader and a small theme basket, and leaves older rows untouched", () => {
    const base = tradingReport();
    const report = {
      ...base,
      sectors: [
        { ...base.sectors[0], leader: "American Water Works (AWK)", leader_strength: "강함" },
        { ...base.sectors[1], leader: "United Parcel Service (UPS)", leader_strength: "약함" },
      ],
      themes: [
        { ...base.themes[0], theme: "로봇·자동화", proxy: "BOTZ", leader: "강세 종목 없음", members_available: 5, basket_reliability: "낮음" },
        { ...base.themes[0], theme: "방산", proxy: "ITA", leader: "Lockheed Martin (LMT)" }, // published before the columns existed
      ],
    };

    render(<LeadershipSection report={report} />);

    expect(screen.getAllByText("약한 대장주")).toHaveLength(1);
    expect(screen.getByText("United Parcel Service (UPS)", { exact: false }).textContent).toContain("약한 대장주");
    expect(screen.getAllByText("구성 5종목 · 신뢰도 낮음")).toHaveLength(1);
  });
});
