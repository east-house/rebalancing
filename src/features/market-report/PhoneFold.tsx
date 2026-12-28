import { useEffect, useRef, useState, type ReactNode } from "react";
import { flushSync } from "react-dom";
import { ChevronDown } from "lucide-react";

/**
 * A report section that starts folded on phones (marketReportPage.css); wider screens always show
 * it. A link to an anchor inside opens it before the browser scrolls there.
 */
export default function PhoneFold({ title, children }: { title: string; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const body = useRef<HTMLDivElement>(null);
  const arrival = useRef("");
  useEffect(() => {
    const holds = (hash: string) => {
      const target = hash.length > 1 ? document.getElementById(decodeURIComponent(hash.slice(1))) : null;
      return Boolean(target && body.current?.contains(target));
    };
    const onClick = (event: MouseEvent) => {
      const link = event.target instanceof Element ? event.target.closest<HTMLAnchorElement>("a[href*='#']") : null;
      if (link && link.pathname === window.location.pathname && holds(link.hash)) flushSync(() => setOpen(true));
    };
    if (holds(window.location.hash)) {
      arrival.current = window.location.hash;
      setOpen(true);
    }
    document.addEventListener("click", onClick, true);
    return () => document.removeEventListener("click", onClick, true);
  }, []);
  // Opened by the page's own address: go there once the section is visible.
  useEffect(() => {
    if (!open || !arrival.current) return;
    document.getElementById(decodeURIComponent(arrival.current.slice(1)))?.scrollIntoView?.();
    arrival.current = "";
  }, [open]);
  return (
    <div className="phone-fold" data-open={open ? "true" : undefined}>
      <button type="button" className="phone-fold__toggle" aria-expanded={open} onClick={() => setOpen((value) => !value)}>
        <span>{title}</span><small>{open ? "접기" : "펼치기"}</small><ChevronDown aria-hidden size={18} />
      </button>
      <div ref={body} className="phone-fold__body">{children}</div>
    </div>
  );
}
