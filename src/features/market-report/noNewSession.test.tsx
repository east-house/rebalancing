import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import NoNewSession, { sameSessionBefore } from "./NoNewSession";

const reports = [
  { displayDate: "2026-11-30", marketDate: "2026-11-27" },
  { displayDate: "2026-11-27", marketDate: "2026-11-25" }, // Thanksgiving: no session on 11-26
  { displayDate: "2026-11-26", marketDate: "2026-11-25" },
  { displayDate: "2026-11-25", marketDate: "2026-11-24" },
];

describe("휴장 안내", () => {
  it("finds the previous report only when it covers the same US session", () => {
    expect(sameSessionBefore(reports[1], reports)).toEqual(reports[2]);
    expect(sameSessionBefore(reports[0], reports)).toBeNull(); // Monday after a Friday session is new
    expect(sameSessionBefore(reports[2], reports)).toBeNull();
    expect(sameSessionBefore(reports[3], reports)).toBeNull(); // nothing earlier
  });

  it("says the market was closed and names the shared session", () => {
    const { container } = render(<NoNewSession report={reports[2]} reports={reports} />);
    expect(container.textContent).toBe("");
    render(<NoNewSession report={reports[1]} reports={reports} />);
    expect(screen.getByRole("note").textContent).toContain("미국 증시 휴장 · 새 거래일 없음");
    expect(screen.getByRole("note").textContent).toContain("2026.11.26 리포트와 같은 미국장 2026.11.25");
  });
});
