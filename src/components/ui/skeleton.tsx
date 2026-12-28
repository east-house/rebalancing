import { cn } from "../../lib/utils";

/**
 * Grey blocks that hold a page's room while its data loads. Together they are taller than the
 * screen, so nothing the reader can already see moves when the real content replaces them.
 */
export function PageSkeleton({ label, blocks }: { label: string; blocks: readonly string[] }) {
  return (
    <div role="status" className="flex flex-col gap-4 md:gap-6">
      <span className="sr-only">{label}</span>
      {blocks.map((height, index) => <div key={index} aria-hidden className={cn("w-full animate-pulse rounded-lg bg-border/70", height)} />)}
    </div>
  );
}
