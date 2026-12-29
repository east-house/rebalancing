// Cloudflare Cron Trigger → GitHub workflow_dispatch for the daily market report.
//
// GitHub's own `schedule` events are best-effort and were starting hours late or not at all, so
// the Worker's cron asks GitHub to start the same workflow at 07:30 KST. The workflow runs exactly
// as a manual run with an empty `as_of`: it reconciles the missing report dates by its existing
// rules, so nothing about report dates changes here. The GitHub schedule stays as a backup; the
// shared concurrency group and the reconcile step keep a second start from publishing twice.
// A start time is requested, not guaranteed.

// 22:30 UTC Sunday–Thursday = 07:30 KST Monday–Friday (Korea has no daylight saving time).
export const DAILY_REPORT_CRON = "30 22 * * SUN-THU";

// 22:00 UTC Sunday–Thursday = 07:00 KST Monday–Friday: the I1/C1 portfolio report (user request of
// 2026-12-29, before that 19:00 KST). The US close is at 05:00 or 06:00 KST, so it is always past.
export const PORTFOLIO_REPORT_CRON = "0 22 * * SUN-THU";

// Swing mock account (.github/workflows/swing-trading.yml): fires at :35 of 13–21 UTC on weekdays and
// dispatches when it is 09:35–16:35 in New York, so daylight saving time needs no second cron. The
// workflow itself decides from the XNYS calendar whether to buy, check or settle (holidays: no-op).
export const SWING_CRON = "35 13-21 * * MON-FRI";
const SWING_HOURS = { first: 9, last: 16 };

// Swing daily review (.github/workflows/swing-review.yml): the workflow's own schedule (18:15 New
// York) is its backup, since GitHub started it 13 hours late or not at all. Fires at :15 of 22–23
// UTC on weekdays and dispatches only when it is 18:15 in New York (23:15 UTC in standard time,
// 22:15 UTC in daylight time). The workflow posts at most one issue per session.
export const SWING_REVIEW_CRON = "15 22-23 * * MON-FRI";
const SWING_REVIEW_HOUR = 18;

const REPOSITORY = "east-house/rebalancing";
const WORKFLOW_FILE = "daily-market-report.yml";
const PORTFOLIO_WORKFLOW_FILE = "daily-portfolio-report.yml";
const SWING_WORKFLOW_FILE = "swing-trading.yml";
const SWING_REVIEW_WORKFLOW_FILE = "swing-review.yml";
const REF = "main";
const dispatchUrl = (file) => `https://api.github.com/repos/${REPOSITORY}/actions/workflows/${file}/dispatches`;

/**
 * Ask GitHub to start the daily market report workflow. Throws on failure so the cron run is
 * recorded as failed in Cloudflare; the token is never included in errors or logs.
 * @param {{ GITHUB_DISPATCH_TOKEN?: string }} env
 * @param {typeof fetch} [fetchImpl]
 * @returns {Promise<number>} the GitHub response status
 */
export function dispatchDailyReport(env, fetchImpl = fetch) {
  return dispatchWorkflow(WORKFLOW_FILE, env, fetchImpl);
}

/** Ask GitHub to start the swing account workflow (same token and error handling). */
export function dispatchSwing(env, fetchImpl = fetch) {
  return dispatchWorkflow(SWING_WORKFLOW_FILE, env, fetchImpl);
}

/** New York wall-clock hour, minute and weekday (0 = Sunday) of an instant. */
export function newYorkClock(instant) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat("en-US", {
    timeZone: "America/New_York", hour: "numeric", minute: "numeric", weekday: "short", hourCycle: "h23",
  }).formatToParts(instant).map((part) => [part.type, part.value]));
  return { hour: Number(parts.hour), minute: Number(parts.minute), weekday: ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].indexOf(parts.weekday) };
}

/** True when a swing cron firing falls on a New York weekday between 09:35 and 16:35. */
export function swingDue(instant) {
  const { hour, weekday } = newYorkClock(instant);
  return weekday >= 1 && weekday <= 5 && hour >= SWING_HOURS.first && hour <= SWING_HOURS.last;
}

/** True when a swing review cron firing falls on a New York weekday at 18:xx. */
export function swingReviewDue(instant) {
  const { hour, weekday } = newYorkClock(instant);
  return weekday >= 1 && weekday <= 5 && hour === SWING_REVIEW_HOUR;
}

async function dispatchWorkflow(file, env, fetchImpl) {
  const token = env.GITHUB_DISPATCH_TOKEN;
  if (!token) throw new Error("GITHUB_DISPATCH_TOKEN is not configured.");
  const response = await fetchImpl(dispatchUrl(file), {
    method: "POST",
    headers: {
      authorization: `Bearer ${token}`,
      accept: "application/vnd.github+json",
      "x-github-api-version": "2022-11-28",
      "user-agent": "rebalancing-worker-cron",
      "content-type": "application/json",
    },
    body: JSON.stringify({ ref: REF }),
  });
  if (!response.ok) {
    throw new Error(`GitHub workflow dispatch failed with HTTP ${response.status}.`);
  }
  return response.status;
}

/**
 * Cron entry point: the portfolio and daily-report crons start their reports; the swing cron starts
 * the swing account during New York market hours.
 * @param {{ cron: string, scheduledTime?: number }} controller
 * @param {{ GITHUB_DISPATCH_TOKEN?: string }} env
 * @param {{ waitUntil(promise: Promise<unknown>): void }} context
 * @param {typeof fetch} [fetchImpl]
 */
export function handleScheduled(controller, env, context, fetchImpl = fetch) {
  if (controller.cron === PORTFOLIO_REPORT_CRON) {
    context.waitUntil(dispatchWorkflow(PORTFOLIO_WORKFLOW_FILE, env, fetchImpl));
  } else if (controller.cron === DAILY_REPORT_CRON) {
    context.waitUntil(dispatchDailyReport(env, fetchImpl));
  } else if (controller.cron === SWING_CRON && swingDue(new Date(controller.scheduledTime ?? Date.now()))) {
    context.waitUntil(dispatchSwing(env, fetchImpl));
  } else if (controller.cron === SWING_REVIEW_CRON && swingReviewDue(new Date(controller.scheduledTime ?? Date.now()))) {
    context.waitUntil(dispatchWorkflow(SWING_REVIEW_WORKFLOW_FILE, env, fetchImpl));
  }
}
