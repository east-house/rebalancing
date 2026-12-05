import { Link } from "../app/navigation";
import { cn } from "../lib/utils";

export interface SectionTab { id: string; href: string; label: string }

/** Link tabs between sibling pages of one section; each tab is its own route. */
export default function SectionTabs({ label, tabs, current, className }: { label: string; tabs: readonly SectionTab[]; current: string; className?: string }) {
  return (
    <nav aria-label={label} className={cn("inline-flex max-w-full gap-1 self-start overflow-x-auto rounded-md border bg-card p-1 text-sm font-semibold", className)}>
      {tabs.map((tab) => (
        <Link key={tab.id} href={tab.href} aria-current={tab.id === current ? "page" : undefined}
          className={cn("shrink-0 whitespace-nowrap rounded px-3 py-1.5 no-underline", tab.id === current ? "bg-primary text-primary-foreground" : "text-subtle-foreground hover:bg-muted")}>
          {tab.label}
        </Link>
      ))}
    </nav>
  );
}
