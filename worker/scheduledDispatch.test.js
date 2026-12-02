import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";

import worker from "./index.js";
import { DAILY_REPORT_CRON, dispatchDailyReport, handleScheduled } from "./scheduledDispatch.js";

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
