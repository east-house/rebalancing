import { expect, it } from "vitest";
import { portfolioPublicationSummary } from "./PortfolioPublicationStatus";

it("shows Monday 19 KST as pending on the preceding Sunday", () => {
  expect(portfolioPublicationSummary({ serverTime: "2026-09-13T12:00:00Z", jobs: {} })).toEqual({ target: "2026-09-14", text: "19:00 생성 예정" });
});
it("does not infer publication from elapsed scheduled time", () => {
  const status = { serverTime: "2026-09-14T10:01:00Z", jobs: {} };
  expect(portfolioPublicationSummary(status).text).toContain("확인되지 않았습니다");
  expect(portfolioPublicationSummary({ ...status, jobs: { "2026-09-14": { status: "running" } } }).text).toContain("생성 중");
  expect(portfolioPublicationSummary({ ...status, jobs: { "2026-09-14": { status: "failed" } } }).text).toContain("실패");
  expect(portfolioPublicationSummary({ ...status, jobs: { "2026-09-14": { status: "published" } } }).text).toBe("생성·게시 완료");
});
it("switches to 07 KST from the 2026-12-29 report on", () => {
  // Tuesday 21:59Z = Wednesday 06:59 KST: the next report is due at 07:00.
  expect(portfolioPublicationSummary({ serverTime: "2026-12-29T21:59:00Z", jobs: {} })).toEqual({ target: "2026-12-30", text: "07:00 생성 예정" });
  expect(portfolioPublicationSummary({ serverTime: "2026-12-29T22:00:00Z", jobs: {} }).text).toContain("07:00 예정 시각 경과");
  expect(portfolioPublicationSummary({ serverTime: "2027-01-02T03:00:00Z", jobs: {} })).toEqual({ target: "2027-01-04", text: "07:00 생성 예정" });
});
