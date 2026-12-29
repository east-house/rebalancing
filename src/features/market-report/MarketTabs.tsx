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
    <nav aria-label="시장 리포트 종류" className="inline-flex max-w-full gap-5 self-start">
      {TABS.map(({ tab, href, label }) => {
        const active = tab === current;
        return (
          <Link key={tab} href={href} aria-current={active ? "page" : undefined}
            className={cn("inline-flex h-10 shrink-0 items-center border-b-[3px] border-transparent text-md font-bold whitespace-nowrap text-muted-foreground no-underline transition-colors hover:text-foreground",
              active && "border-primary text-foreground")}>
            {label}
          </Link>
        );
      })}
    </nav>
  );
}
