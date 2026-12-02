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

const REPOSITORY = "east-house/rebalancing";
const WORKFLOW_FILE = "daily-market-report.yml";
const REF = "main";
const DISPATCH_URL = `https://api.github.com/repos/${REPOSITORY}/actions/workflows/${WORKFLOW_FILE}/dispatches`;

/**
 * Ask GitHub to start the daily market report workflow. Throws on failure so the cron run is
 * recorded as failed in Cloudflare; the token is never included in errors or logs.
 * @param {{ GITHUB_DISPATCH_TOKEN?: string }} env
 * @param {typeof fetch} [fetchImpl]
 * @returns {Promise<number>} the GitHub response status
 */
export async function dispatchDailyReport(env, fetchImpl = fetch) {
  const token = env.GITHUB_DISPATCH_TOKEN;
  if (!token) throw new Error("GITHUB_DISPATCH_TOKEN is not configured.");
  const response = await fetchImpl(DISPATCH_URL, {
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
 * Cron entry point. Only the daily-report cron starts the workflow.
 * @param {{ cron: string }} controller
 * @param {{ GITHUB_DISPATCH_TOKEN?: string }} env
 * @param {{ waitUntil(promise: Promise<unknown>): void }} context
 * @param {typeof fetch} [fetchImpl]
 */
export function handleScheduled(controller, env, context, fetchImpl = fetch) {
  if (controller.cron !== DAILY_REPORT_CRON) return;
  context.waitUntil(dispatchDailyReport(env, fetchImpl));
}
