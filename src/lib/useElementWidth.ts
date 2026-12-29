import { useLayoutEffect, useState, type RefCallback } from "react";

/** Rendered width (px) of an element (also one that appears later), so a chart can be drawn at its real size and its text does not shrink on phones. */
export function useElementWidth<T extends HTMLElement>(fallback: number, min = 0): [RefCallback<T>, number] {
  const [element, setElement] = useState<T | null>(null);
  const [width, setWidth] = useState(fallback);
  useLayoutEffect(() => {
    if (!element) return;
    if (element.clientWidth > 0) setWidth(Math.max(min, element.clientWidth));
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(([entry]) => {
      const next = Math.round(entry.contentRect.width);
      if (next > 0) setWidth(Math.max(min, next));
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, [element, min]);
  return [setElement, width];
}
