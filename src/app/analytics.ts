/**
 * Visitor statistics with Cloudflare Web Analytics (cookieless, no consent banner needed).
 *
 * The operator's own browsers are left out: opening any page with `?internal=1` stores a flag in
 * that browser, after which the beacon is never loaded there; `?internal=0` removes the flag.
 * Only the production host is counted, so local development and preview deployments are not.
 */

/**
 * Site token from Cloudflare dashboard → Analytics & Logs → Web Analytics → tm-reports.com →
 * "Manage site" → JS snippet (`"token": "..."`). It is public by design (it ships in every page).
 * Empty: analytics stays off.
 */
export const CF_ANALYTICS_TOKEN = "";

export const BEACON_SRC = "https://static.cloudflareinsights.com/beacon.min.js";
export const INTERNAL_KEY = "tm-internal";
const PRODUCTION_HOSTS = new Set(["tm-reports.com", "www.tm-reports.com"]);

/** Reads `?internal=1|0`, stores or clears the flag, and returns whether this browser is the operator's. */
export function isInternalVisitor(search: string, storage: Storage): boolean {
  const value = new URLSearchParams(search).get("internal");
  try {
    if (value === "1") storage.setItem(INTERNAL_KEY, "1");
    if (value === "0") storage.removeItem(INTERNAL_KEY);
    return storage.getItem(INTERNAL_KEY) === "1";
  } catch {
    // Storage blocked (private mode, policy): fall back to this visit's query only.
    return value === "1";
  }
}

export function shouldTrack({ token, hostname, internal }: { token: string; hostname: string; internal: boolean }): boolean {
  return Boolean(token) && PRODUCTION_HOSTS.has(hostname) && !internal;
}

interface PageContext {
  location: Pick<Location, "hostname" | "search">;
  localStorage: Storage;
  document: Document;
}

/** Loads the Cloudflare beacon once when this visit should be counted. */
export function startAnalytics(page: PageContext = window, token: string = CF_ANALYTICS_TOKEN): void {
  const internal = isInternalVisitor(page.location.search, page.localStorage);
  if (!shouldTrack({ token, hostname: page.location.hostname, internal })) return;
  if (page.document.querySelector(`script[src="${BEACON_SRC}"]`)) return;
  const script = page.document.createElement("script");
  script.defer = true;
  script.src = BEACON_SRC;
  script.setAttribute("data-cf-beacon", JSON.stringify({ token, spa: true }));
  page.document.head.appendChild(script);
}
