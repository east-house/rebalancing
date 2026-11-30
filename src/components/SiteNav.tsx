import { BookOpen, ChartCandlestick, ChartLine, Home, Newspaper, Wrench } from "lucide-react";

import { Link } from "../app/navigation";
import type { Section } from "../app/routes";
import { cn } from "../lib/utils";

export const NAV_ITEMS: ReadonlyArray<{ section: Section; href: string; label: string; icon: typeof Home }> = [
  { section: "home", href: "/", label: "홈", icon: Home },
  { section: "market", href: "/market", label: "시장", icon: ChartLine },
  { section: "news", href: "/news", label: "뉴스", icon: Newspaper },
  { section: "stocks", href: "/stocks", label: "종목·ETF", icon: ChartCandlestick },
  { section: "tools", href: "/tools", label: "투자 도구", icon: Wrench },
  { section: "guide", href: "/guide", label: "투자 가이드", icon: BookOpen },
];

/** Top-level navigation: five sections by visitor intent. Real links so crawlers can follow them. */
export default function SiteNav({ current }: { current?: Section }) {
  return (
    <nav className="hidden min-w-0 items-center md:flex gap-0.5 overflow-x-auto [scrollbar-width:none] sm:gap-1" aria-label="주요 메뉴">
      {NAV_ITEMS.map(({ section, href, label, icon: Icon }) => (
        <Link
          key={section}
          href={href}
          aria-current={current === section ? "page" : undefined}
          className={cn(
            "inline-flex h-9 shrink-0 items-center gap-1.5 rounded-md px-2.5 text-sm font-semibold whitespace-nowrap text-subtle-foreground no-underline transition-colors hover:bg-muted hover:text-foreground sm:px-3 [&_svg]:size-4",
            current === section && "is-active bg-primary-soft text-primary hover:bg-primary-soft hover:text-primary",
          )}
        >
          <Icon aria-hidden className="hidden md:block" />
          <span>{label}</span>
        </Link>
      ))}
    </nav>
  );
}

/** Phone navigation: the same five sections as a tab bar fixed to the bottom of the screen. */
export function BottomTabs({ current }: { current?: Section }) {
  return (
    <nav className="bottom-tabs fixed inset-x-0 bottom-0 z-30 border-t bg-card/95 backdrop-blur md:hidden" aria-label="하단 메뉴">
      <ul className="m-0 grid list-none grid-cols-6 p-0">
        {NAV_ITEMS.map(({ section, href, label, icon: Icon }) => (
          <li key={section}>
            <Link
              href={href}
              aria-current={current === section ? "page" : undefined}
              className={cn(
                "flex h-14 flex-col items-center justify-center gap-0.5 text-[11px] font-semibold text-muted-foreground no-underline [&_svg]:size-5",
                current === section && "text-primary",
              )}
            >
              <Icon aria-hidden />
              <span>{label}</span>
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}
