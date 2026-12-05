import { useEffect, useState, type AnchorHTMLAttributes, type MouseEvent } from "react";

const CHANGE = "tm:navigate";

/** Client-side navigation: updates the URL and notifies the router without a full reload. */
export function navigate(path: string, options: { replace?: boolean } = {}): void {
  const current = `${window.location.pathname}${window.location.search}${window.location.hash}`;
  if (current !== path) {
    if (options.replace) window.history.replaceState({}, "", path);
    else window.history.pushState({}, "", path);
  }
  window.dispatchEvent(new Event(CHANGE));
  // jsdom (tests) has no layout and logs scrollTo as unimplemented.
  if (options.replace || navigator.userAgent.includes("jsdom")) return;
  const hash = path.includes("#") ? path.slice(path.indexOf("#")) : "";
  if (hash) scrollToHash(hash);
  else window.scrollTo({ top: 0 });
}

/** How long to wait for an anchor whose section renders after data arrives (news, rankings). */
const ANCHOR_WAIT_MS = 4000;

/** Scrolls to `#id` once that element exists; pages that load data render their anchors late. */
export function scrollToHash(hash: string): void {
  const id = decodeURIComponent(hash.replace(/^#/, ""));
  if (!id || typeof document === "undefined") return;
  const started = Date.now();
  const attempt = () => {
    const target = document.getElementById(id);
    if (target) target.scrollIntoView({ block: "start" });
    else if (Date.now() - started < ANCHOR_WAIT_MS) window.setTimeout(attempt, 100);
  };
  attempt();
}

let serverPath = "/";

/** Prerender only (no window): the path of the page being rendered, for active-link marks. */
export function setServerPath(path: string): void {
  serverPath = path;
}

export function useLocationPath(): string {
  const [path, setPath] = useState(() => typeof window === "undefined" ? serverPath : window.location.pathname);
  useEffect(() => {
    const update = () => setPath(window.location.pathname);
    window.addEventListener("popstate", update);
    window.addEventListener(CHANGE, update);
    return () => {
      window.removeEventListener("popstate", update);
      window.removeEventListener(CHANGE, update);
    };
  }, []);
  return path;
}

function isInternal(href: string): boolean {
  return href.startsWith("/") && !href.startsWith("//") && !href.startsWith("/api/") && !href.startsWith("/data/");
}

/**
 * A real <a href> (crawlable, opens in a new tab with modifier keys) that navigates inside the
 * app on a plain left click.
 */
export function Link({ href, onClick, ...props }: AnchorHTMLAttributes<HTMLAnchorElement> & { href: string }) {
  const handle = (event: MouseEvent<HTMLAnchorElement>) => {
    onClick?.(event);
    if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    if (props.target && props.target !== "_self") return;
    if (!isInternal(href)) return;
    event.preventDefault();
    navigate(href);
  };
  return <a href={href} onClick={handle} {...props} />;
}
