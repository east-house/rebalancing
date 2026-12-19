import { Link } from "../../app/navigation";
import { cn } from "../../lib/utils";

export type MarketTab = "daily" | "weekly";

const TABS: ReadonlyArray<{ tab: MarketTab; href: string; label: string }> = [
  { tab: "daily", href: "/market", label: "Daily" },
  { tab: "weekly", href: "/market/weekly", label: "Weekly" },
];

/** Switch between the daily report and the weekly recaps; both are pages, so these are links. */
export default function MarketTabs({ current }: { current: MarketTab }) {
  return (
    <nav aria-label="시장 리포트 종류" className="inline-flex max-w-full gap-1 self-start rounded-md bg-muted p-1">
      {TABS.map(({ tab, href, label }) => {
        const active = tab === current;
        return (
          <Link key={tab} href={href} aria-current={active ? "page" : undefined}
            className={cn("inline-flex h-8 shrink-0 items-center rounded-[5px] px-4 text-sm font-semibold whitespace-nowrap text-subtle-foreground no-underline transition-colors hover:text-foreground",
              active && "bg-card text-primary shadow-[0_1px_2px_rgb(16_24_40/8%)]")}>
            {label}
          </Link>
        );
      })}
    </nav>
  );
}
