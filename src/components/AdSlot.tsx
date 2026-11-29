import { useEffect, useRef } from "react";

import { cn } from "../lib/utils";

declare global {
  interface Window { adsbygoogle?: unknown[] }
}

const CLIENT = "ca-pub-9500507826753973";
const SLOTS = {
  inArticle: import.meta.env.VITE_ADSENSE_SLOT_IN_ARTICLE as string | undefined,
  sidebar: import.meta.env.VITE_ADSENSE_SLOT_SIDEBAR as string | undefined,
};

/**
 * Reserved ad position between content sections. Renders nothing until a slot id is configured
 * (VITE_ADSENSE_SLOT_*) and the AdSense script is on the page, so there are never empty boxes and
 * never ads on pages without content. Never place it next to form controls or buttons.
 */
export default function AdSlot({ slot = "inArticle", className }: { slot?: keyof typeof SLOTS; className?: string }) {
  const id = SLOTS[slot];
  const pushed = useRef(false);
  useEffect(() => {
    if (!id || pushed.current || !document.querySelector('script[src*="adsbygoogle.js"]')) return;
    pushed.current = true;
    try { (window.adsbygoogle = window.adsbygoogle || []).push({}); } catch { /* blocked by the browser */ }
  }, [id]);
  if (!id) return null;
  return (
    <aside aria-label="광고" className={cn("min-h-[120px] overflow-hidden", className)}>
      <ins className="adsbygoogle block" data-ad-client={CLIENT} data-ad-slot={id} data-ad-format="auto" data-full-width-responsive="true" />
    </aside>
  );
}
