import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";

import worker from "./index.js";
import { DAILY_REPORT_CRON, SWING_CRON, dispatchDailyReport, handleScheduled, swingDue } from "./scheduledDispatch.js";

const TOKEN = "test-token";

function okFetch(status = 204) {
  return vi.fn().mockResolvedValue(new Response(null, { status }));
}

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

  it("runs at 07:30 KST on Korean weekdays: 22:30 UTC Sunday–Thursday", () => {
    expect(DAILY_REPORT_CRON).toBe("30 22 * * SUN-THU");
    const config = readFileSync("wrangler.jsonc", "utf8");
    expect(config).toContain(`"${DAILY_REPORT_CRON}"`);
  });

  it("only the daily report cron dispatches, through the Worker's scheduled handler", async () => {
    const fetchImpl = okFetch();
    const pending = [];
    const context = { waitUntil: (promise) => pending.push(promise) };

    handleScheduled({ cron: "0 0 * * *" }, { GITHUB_DISPATCH_TOKEN: TOKEN }, context, fetchImpl);
    expect(pending).toHaveLength(0);

    handleScheduled({ cron: DAILY_REPORT_CRON }, { GITHUB_DISPATCH_TOKEN: TOKEN }, context, fetchImpl);
    await Promise.all(pending);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(typeof worker.scheduled).toBe("function");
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
