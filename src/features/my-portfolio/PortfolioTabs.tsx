import { Link } from "../../app/navigation";
import { cn } from "../../lib/utils";

const TABS = [
  { id: "mine", href: "/portfolio-report/mine", label: "내 포트폴리오" },
  { id: "strategies", href: "/portfolio-report", label: "전략 모의계좌" },
] as const;

/** Switches between the reader's own holdings and the strategy mock accounts (two routes, one section). */
export default function PortfolioTabs({ current }: { current: (typeof TABS)[number]["id"] }) {
  return (
    <nav aria-label="포트폴리오 리포트" className="flex gap-1 self-start rounded-md border bg-card p-1 text-sm font-semibold">
      {TABS.map((tab) => (
        <Link key={tab.id} href={tab.href} aria-current={tab.id === current ? "page" : undefined}
          className={cn("rounded px-3 py-1.5 no-underline", tab.id === current ? "bg-primary text-primary-foreground" : "text-subtle-foreground hover:bg-muted")}>
          {tab.label}
        </Link>
      ))}
    </nav>
  );
}
