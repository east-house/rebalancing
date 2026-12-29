import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";

import worker from "./index.js";
import {
  DAILY_REPORT_CRON, PORTFOLIO_REPORT_CRON, SWING_CRON, SWING_REVIEW_CRON, dispatchDailyReport, handleScheduled, restartMissing, swingDue, swingReviewDue,
} from "./scheduledDispatch.js";

const TOKEN = "test-token";

function okFetch(status = 204) {
  return vi.fn().mockResolvedValue(new Response(null, { status }));
}

/** R2 with the given job status of one report date, and closing prices uploaded at an instant. */
function bucket(date, statuses, uploaded) {
  return {
    get: async (key) => {
      const status = statuses[key.split("/")[1]];
      return status === undefined ? null : { body: JSON.stringify({ jobs: { [date]: { status } } }) };
    },
    head: async () => (uploaded ? { uploaded: new Date(uploaded) } : null),
  };
}
const started = (fetchImpl) => fetchImpl.mock.calls.map(([url]) => /workflows\/([^/]+)\//.exec(url)[1]);

describe("daily report cron dispatch", () => {
  it("starts the daily report workflow on main with no inputs, like a manual run", async () => {
    const fetchImpl = okFetch();

    await expect(dispatchDailyReport({ GITHUB_DISPATCH_TOKEN: TOKEN }, fetchImpl)).resolves.toBe(204);

    const [url, init] = fetchImpl.mock.calls[0];
    expect(url).toBe("https://api.github.com/repos/east-house/rebalancing/actions/workflows/daily-market-report.yml/dispatches");
    expect(init.method).toBe("POST");
    expect(init.headers.authorization).toBe(`Bearer ${TOKEN}`);
    expect(JSON.parse(init.body)).toEqual({ ref: "main" });
  });

  it("fails loudly without exposing the token", async () => {
    await expect(dispatchDailyReport({}, okFetch())).rejects.toThrow("not configured");

    const error = await dispatchDailyReport({ GITHUB_DISPATCH_TOKEN: TOKEN }, okFetch(401)).catch((caught) => caught);
    expect(error.message).toContain("HTTP 401");
    expect(error.message).not.toContain(TOKEN);
  });

  it("runs at 07:30 KST from Monday to Saturday: 22:30 UTC Sunday–Friday", () => {
    expect(DAILY_REPORT_CRON).toBe("30 22 * * SUN-FRI");
    const config = readFileSync("wrangler.jsonc", "utf8");
    expect(config).toContain(`"${DAILY_REPORT_CRON}"`);
  });

  it("only the daily report cron dispatches, through the Worker's scheduled handler", async () => {
    const fetchImpl = okFetch();
    const pending = [];
    const context = { waitUntil: (promise) => pending.push(promise) };

    handleScheduled({ cron: "0 0 * * *" }, { GITHUB_DISPATCH_TOKEN: TOKEN }, context, fetchImpl);
    expect(pending).toHaveLength(0);

    handleScheduled({ cron: DAILY_REPORT_CRON, scheduledTime: Date.parse("2026-12-27T22:30:00Z") }, { GITHUB_DISPATCH_TOKEN: TOKEN }, context, fetchImpl);
    await Promise.all(pending);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(typeof worker.scheduled).toBe("function");
  });
});

describe("portfolio report cron dispatch", () => {
  it("starts daily-portfolio-report.yml at 07:00 KST on Korean weekdays: 22:00 UTC Sunday–Thursday", async () => {
    expect(PORTFOLIO_REPORT_CRON).toBe("0 22 * * SUN-THU");
    expect(readFileSync("wrangler.jsonc", "utf8")).toContain(`"${PORTFOLIO_REPORT_CRON}"`);
    const fetchImpl = okFetch();
    const pending = [];
    handleScheduled({ cron: PORTFOLIO_REPORT_CRON }, { GITHUB_DISPATCH_TOKEN: TOKEN }, { waitUntil: (promise) => pending.push(promise) }, fetchImpl);
    await Promise.all(pending);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(fetchImpl.mock.calls[0][0]).toBe("https://api.github.com/repos/east-house/rebalancing/actions/workflows/daily-portfolio-report.yml/dispatches");
  });
});

describe("swing account cron dispatch", () => {
  it("dispatches 09:35–16:35 New York time in both standard and daylight time", () => {
    expect(SWING_CRON).toBe("35 13-21 * * MON-FRI");
    expect(readFileSync("wrangler.jsonc", "utf8")).toContain(`"${SWING_CRON}"`);
    // December (EST, UTC−5): 14:35 UTC = 09:35, 21:35 UTC = 16:35; 13:35 UTC = 08:35 is too early.
    expect(swingDue(new Date("2026-12-07T14:35:00Z"))).toBe(true);
    expect(swingDue(new Date("2026-12-07T21:35:00Z"))).toBe(true);
    expect(swingDue(new Date("2026-12-07T13:35:00Z"))).toBe(false);
    // July (EDT, UTC−4): 13:35 UTC = 09:35, 21:35 UTC = 17:35 is too late.
    expect(swingDue(new Date("2026-07-06T13:35:00Z"))).toBe(true);
    expect(swingDue(new Date("2026-07-06T21:35:00Z"))).toBe(false);
  });

  it("starts swing-trading.yml from the swing cron only", async () => {
    const fetchImpl = okFetch();
    const pending = [];
    const context = { waitUntil: (promise) => pending.push(promise) };
    handleScheduled({ cron: SWING_CRON, scheduledTime: Date.parse("2026-12-07T13:35:00Z") }, { GITHUB_DISPATCH_TOKEN: TOKEN }, context, fetchImpl);
    expect(pending).toHaveLength(0);
    handleScheduled({ cron: SWING_CRON, scheduledTime: Date.parse("2026-12-07T15:35:00Z") }, { GITHUB_DISPATCH_TOKEN: TOKEN }, context, fetchImpl);
    await Promise.all(pending);
    expect(fetchImpl.mock.calls[0][0]).toBe("https://api.github.com/repos/east-house/rebalancing/actions/workflows/swing-trading.yml/dispatches");
  });
});

describe("swing review cron dispatch", () => {
  it("dispatches at 18:15 New York time on weekdays in both standard and daylight time", () => {
    expect(SWING_REVIEW_CRON).toBe("15 22-23 * * SUN-FRI");
    expect(readFileSync("wrangler.jsonc", "utf8")).toContain(`"${SWING_REVIEW_CRON}"`);
    // December (EST, UTC−5): 23:15 UTC = 18:15; 22:15 UTC = 17:15 is too early.
    expect(swingReviewDue(new Date("2026-12-14T23:15:00Z"))).toBe(true);
    expect(swingReviewDue(new Date("2026-12-14T22:15:00Z"))).toBe(false);
    // July (EDT, UTC−4): 22:15 UTC = 18:15; 23:15 UTC = 19:15 is too late.
    expect(swingReviewDue(new Date("2026-07-06T22:15:00Z"))).toBe(true);
    expect(swingReviewDue(new Date("2026-07-06T23:15:00Z"))).toBe(false);
  });

  it("starts swing-review.yml from the review cron only", async () => {
    const fetchImpl = okFetch();
    const pending = [];
    const context = { waitUntil: (promise) => pending.push(promise) };
    handleScheduled({ cron: SWING_REVIEW_CRON, scheduledTime: Date.parse("2026-12-14T22:15:00Z") }, { GITHUB_DISPATCH_TOKEN: TOKEN }, context, fetchImpl);
    expect(pending).toHaveLength(0);
    handleScheduled({ cron: SWING_REVIEW_CRON, scheduledTime: Date.parse("2026-12-14T23:15:00Z") },
      { GITHUB_DISPATCH_TOKEN: TOKEN, MARKET_DATA: bucket("2026-12-15", { portfolio: "published", morning: "published" }, "2026-12-14T22:36:00Z") }, context, fetchImpl);
    await Promise.all(pending);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(fetchImpl.mock.calls[0][0]).toBe("https://api.github.com/repos/east-house/rebalancing/actions/workflows/swing-review.yml/dispatches");
  });
});

describe("closing-price collection at 07:30 KST", () => {
  const at = async (time) => {
    const fetchImpl = okFetch();
    const pending = [];
    handleScheduled({ cron: DAILY_REPORT_CRON, scheduledTime: Date.parse(time) }, { GITHUB_DISPATCH_TOKEN: TOKEN }, { waitUntil: (promise) => pending.push(promise) }, fetchImpl);
    await Promise.all(pending);
    return started(fetchImpl);
  };

  it("follows each US session: Tuesday to Saturday KST, beside the weekday market report", async () => {
    expect(await at("2026-12-27T22:30:00Z")).toEqual(["daily-market-report.yml"]); // Monday KST
    expect(await at("2026-12-28T22:30:00Z")).toEqual(["daily-market-report.yml", "collect-close-prices.yml"]); // Tuesday
    expect(await at("2027-01-01T22:30:00Z")).toEqual(["collect-close-prices.yml"]); // Saturday
  });

  it("starts the second workflow even when the first is refused, and still fails", async () => {
    const fetchImpl = vi.fn().mockResolvedValueOnce(new Response(null, { status: 500 })).mockResolvedValue(new Response(null, { status: 204 }));
    const pending = [];
    handleScheduled({ cron: DAILY_REPORT_CRON, scheduledTime: Date.parse("2026-12-28T22:30:00Z") }, { GITHUB_DISPATCH_TOKEN: TOKEN }, { waitUntil: (promise) => pending.push(promise) }, fetchImpl);
    await expect(Promise.all(pending)).rejects.toThrow("HTTP 500");
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });
});

describe("08:15 KST check of the morning", () => {
  const TUESDAY = new Date("2026-12-28T23:15:00Z");
  const check = async (instant, market) => {
    const fetchImpl = okFetch();
    await restartMissing({ GITHUB_DISPATCH_TOKEN: TOKEN, MARKET_DATA: market }, instant, fetchImpl);
    return started(fetchImpl);
  };

  it("starts nothing when everything is published", async () => {
    expect(await check(TUESDAY, bucket("2026-12-29", { portfolio: "published", morning: "published" }, "2026-12-28T22:35:00Z"))).toEqual([]);
    expect(await check(TUESDAY, bucket("2026-12-29", { portfolio: "published", morning: "no-new-session" }, "2026-12-28T22:35:00Z"))).toEqual([]);
  });

  it("starts again what failed, is absent or is from an earlier day", async () => {
    expect(await check(TUESDAY, bucket("2026-12-29", { portfolio: "failed", morning: "published" }, "2026-12-28T22:35:00Z"))).toEqual(["daily-portfolio-report.yml"]);
    expect(await check(TUESDAY, bucket("2026-12-28", { portfolio: "published", morning: "published" }, "2026-12-26T02:38:00Z")))
      .toEqual(["daily-portfolio-report.yml", "daily-market-report.yml", "collect-close-prices.yml"]);
    expect(await check(TUESDAY, bucket("2026-12-29", {}, null))).toHaveLength(3);
  });

  it("checks reports only on Korean weekdays and prices only after a US session", async () => {
    expect(await check(new Date("2026-12-27T23:15:00Z"), bucket("2026-12-28", {}, null))).toEqual(["daily-portfolio-report.yml", "daily-market-report.yml"]);
    expect(await check(new Date("2027-01-01T23:15:00Z"), bucket("2027-01-02", {}, null))).toEqual(["collect-close-prices.yml"]);
  });

  it("runs from the review cron at 23:15 UTC in summer too, when the review itself is at 22:15", async () => {
    const run = async (time) => {
      const fetchImpl = okFetch();
      const pending = [];
      handleScheduled({ cron: SWING_REVIEW_CRON, scheduledTime: Date.parse(time) }, { GITHUB_DISPATCH_TOKEN: TOKEN, MARKET_DATA: bucket("", {}, null) }, { waitUntil: (promise) => pending.push(promise) }, fetchImpl);
      await Promise.all(pending);
      return started(fetchImpl);
    };
    expect(await run("2026-07-06T22:15:00Z")).toEqual(["swing-review.yml"]);
    expect(await run("2026-07-06T23:15:00Z")).toHaveLength(3);
  });
});
