// Cloudflare Cron Trigger → GitHub workflow_dispatch for the daily market report.
//
// GitHub's own `schedule` events are best-effort and were starting hours late or not at all, so
// the Worker's cron asks GitHub to start the same workflow at 07:30 KST. The workflow runs exactly
// as a manual run with an empty `as_of`: it reconciles the missing report dates by its existing
// rules, so nothing about report dates changes here. The GitHub schedule stays as a backup; the
// shared concurrency group and the reconcile step keep a second start from publishing twice.
// A start time is requested, not guaranteed.

// 22:30 UTC Sunday–Friday = 07:30 KST Monday–Saturday (Korea has no daylight saving time). One cron,
// since the free plan allows five: the market report runs Monday–Friday KST, and the closing-price
// collection after each US session, Tuesday–Saturday KST (user request of 2026-12-29).
export const DAILY_REPORT_CRON = "30 22 * * SUN-FRI";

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
// UTC and dispatches only on weekdays when it is 18:15 in New York (23:15 UTC in standard time,
// 22:15 UTC in daylight time). The workflow posts at most one issue per session.
// The 23:15 UTC firing (08:15 KST) also checks the morning's publications: see restartMissing.
export const SWING_REVIEW_CRON = "15 22-23 * * SUN-FRI";
export const CHECK_UTC_HOUR = 23;
const SWING_REVIEW_HOUR = 18;

const REPOSITORY = "east-house/rebalancing";
const WORKFLOW_FILE = "daily-market-report.yml";
const PORTFOLIO_WORKFLOW_FILE = "daily-portfolio-report.yml";
const CLOSE_PRICES_WORKFLOW_FILE = "collect-close-prices.yml";
export const LATEST_QUOTES_KEY = "market-data/latest/quotes/all.json.gz";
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

const HOUR_MS = 60 * 60 * 1000;
/** Job statuses that need no further run (market_report_pipeline/daily_reports.py). */
const FINISHED = new Set(["published", "no-new-session"]);

/** What an instant's Korean morning covers: its date, whether reports are due, and whether a US session just closed. */
export function koreanMorning(instant) {
  const korea = new Date(instant.getTime() + 9 * HOUR_MS);
  const weekday = korea.getUTCDay();
  return { date: korea.toISOString().slice(0, 10), reports: weekday >= 1 && weekday <= 5, closePrices: weekday >= 2 && weekday <= 6 };
}

/** Workflows whose result for this morning is not in R2 yet. */
export async function missingThisMorning(bucket, instant) {
  const morning = koreanMorning(instant);
  const published = async (product) => {
    const pointer = await bucket.get(`report-publications/${product}/current.json`);
    const manifest = pointer ? JSON.parse(await new Response(pointer.body).text()) : null;
    return FINISHED.has(manifest?.jobs?.[morning.date]?.status);
  };
  const collected = async () => {
    const quotes = await bucket.head(LATEST_QUOTES_KEY);
    return Boolean(quotes) && instant.getTime() - new Date(quotes.uploaded).getTime() < HOUR_MS;
  };
  const missing = [];
  if (morning.reports && !await published("portfolio")) missing.push(PORTFOLIO_WORKFLOW_FILE);
  if (morning.reports && !await published("morning")) missing.push(WORKFLOW_FILE);
  if (morning.closePrices && !await collected()) missing.push(CLOSE_PRICES_WORKFLOW_FILE);
  return missing;
}

/**
 * Start again whatever the morning has not published. Safe when a run is still going: each workflow
 * has one concurrency group, and a run with nothing left to publish does nothing.
 */
export async function restartMissing(env, instant, fetchImpl = fetch) {
  const missing = await missingThisMorning(env.MARKET_DATA, instant);
  await startAll(missing, env, fetchImpl);
  return missing;
}

/** Start every workflow even when one is refused, then fail so Cloudflare records the cron run as failed. */
async function startAll(files, env, fetchImpl) {
  const results = await Promise.allSettled(files.map((file) => dispatchWorkflow(file, env, fetchImpl)));
  const failed = results.find((result) => result.status === "rejected");
  if (failed) throw failed.reason;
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
 * the swing account during New York market hours, and the review cron also checks the morning.
 * @param {{ cron: string, scheduledTime?: number }} controller
 * @param {{ GITHUB_DISPATCH_TOKEN?: string, MARKET_DATA?: any }} env
 * @param {{ waitUntil(promise: Promise<unknown>): void }} context
 * @param {typeof fetch} [fetchImpl]
 */
export function handleScheduled(controller, env, context, fetchImpl = fetch) {
  const instant = new Date(controller.scheduledTime ?? Date.now());
  if (controller.cron === PORTFOLIO_REPORT_CRON) {
    context.waitUntil(dispatchWorkflow(PORTFOLIO_WORKFLOW_FILE, env, fetchImpl));
  } else if (controller.cron === DAILY_REPORT_CRON) {
    const { reports, closePrices } = koreanMorning(instant);
    context.waitUntil(startAll([...(reports ? [WORKFLOW_FILE] : []), ...(closePrices ? [CLOSE_PRICES_WORKFLOW_FILE] : [])], env, fetchImpl));
  } else if (controller.cron === SWING_CRON && swingDue(instant)) {
    context.waitUntil(dispatchSwing(env, fetchImpl));
  } else if (controller.cron === SWING_REVIEW_CRON) {
    if (swingReviewDue(instant)) context.waitUntil(dispatchWorkflow(SWING_REVIEW_WORKFLOW_FILE, env, fetchImpl));
    if (instant.getUTCHours() === CHECK_UTC_HOUR) context.waitUntil(restartMissing(env, instant, fetchImpl));
  }
}
