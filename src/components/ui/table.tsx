import { useEffect, useRef, useState, type HTMLAttributes, type TdHTMLAttributes, type ThHTMLAttributes } from "react";

import { cn } from "../../lib/utils";

/**
 * Horizontally scrollable table: cells 10px x 10px, outer edges flush with the section, numbers tabular. Cells wrap only
 * between words (the body uses overflow-wrap:anywhere, which would let columns collapse to one letter).
 * When the table is wider than its box, edge shadows and a short note show that it scrolls sideways.
 *
 * `stack`: below the md breakpoint each row becomes a card. The first cell is the card title and
 * every other cell is shown under its column header, which is copied into `data-label`.
 */
export function Table({ className, minWidth = 720, stack = false, ...props }: HTMLAttributes<HTMLTableElement> & { minWidth?: number; stack?: boolean }) {
  const scroller = useRef<HTMLDivElement>(null);
  const [overflows, setOverflows] = useState(false);
  useEffect(() => {
    if (stack && scroller.current) labelCells(scroller.current);
  });
  useEffect(() => {
    const element = scroller.current;
    if (!element || typeof ResizeObserver === "undefined") return;
    const update = () => setOverflows(element.scrollWidth > element.clientWidth + 1);
    update();
    const observer = new ResizeObserver(update);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  return <div className={cn("-mx-4 md:mx-0", stack && "table-stack")}>
    <div ref={scroller} className="table-scroll overflow-x-auto px-4 md:px-0">
      <table className={cn("w-full border-collapse text-sm tabular-nums md:text-[13px]", className)} style={{ minWidth }} {...props} />
    </div>
    {overflows && <p className="m-0 mt-1 px-4 text-right text-xs text-muted-foreground md:hidden" aria-hidden="true">← 옆으로 밀어 더 보기 →</p>}
  </div>;
}
/** The same phone cards for a table written with plain elements (market report, VR ledgers). */
export function StackTable({ className, ...props }: HTMLAttributes<HTMLDivElement>) {
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => { if (root.current) labelCells(root.current); });
  return <div ref={root} className={cn("table-stack", className)} {...props} />;
}

/** Copies each column header's text onto the body cells under it (colSpan aware). */
function labelCells(root: HTMLElement) {
  const headers: string[] = [];
  root.querySelectorAll("thead tr:first-child th").forEach((th) => {
    const span = (th as HTMLTableCellElement).colSpan || 1;
    for (let i = 0; i < span; i += 1) headers.push(th.textContent?.trim() ?? "");
  });
  root.querySelectorAll("tbody tr").forEach((row) => {
    let column = 0;
    Array.from(row.children).forEach((cell) => {
      const label = headers[column] ?? "";
      if (cell.getAttribute("data-label") !== label) cell.setAttribute("data-label", label);
      column += (cell as HTMLTableCellElement).colSpan || 1;
    });
  });
}

export const THead = (props: HTMLAttributes<HTMLTableSectionElement>) => <thead {...props} />;
export const TBody = (props: HTMLAttributes<HTMLTableSectionElement>) => <tbody {...props} />;
export function Tr({ className, ...props }: HTMLAttributes<HTMLTableRowElement>) {
  return <tr className={cn("border-b last:border-b-0", className)} {...props} />;
}
export function Th({ className, ...props }: ThHTMLAttributes<HTMLTableCellElement>) {
  return <th className={cn("border-b border-input px-2.5 py-2 text-left first:pl-0 last:pr-0 text-xs font-semibold whitespace-nowrap text-muted-foreground", className)} {...props} />;
}
export function Td({ className, ...props }: TdHTMLAttributes<HTMLTableCellElement>) {
  return <td className={cn("px-2.5 py-2.5 align-top first:pl-0 last:pr-0 whitespace-nowrap [overflow-wrap:break-word] [&_small]:block [&_small]:text-xs [&_small]:whitespace-normal [&_small]:text-muted-foreground", className)} {...props} />;
}
