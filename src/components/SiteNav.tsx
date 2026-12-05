import { BookOpen, Briefcase, ChartLine, Crosshair, Home, Layers, Wrench } from "lucide-react";

import { Link } from "../app/navigation";
import type { Section } from "../app/routes";
import { cn } from "../lib/utils";

/** `short` is the phone tab-bar label, where seven tabs share one row. */
export const NAV_ITEMS: ReadonlyArray<{ section: Section; href: string; label: string; short: string; icon: typeof Home }> = [
  { section: "home", href: "/", label: "홈", short: "홈", icon: Home },
  { section: "market", href: "/market", label: "시장 리포트", short: "시장", icon: ChartLine },
  { section: "trading", href: "/trading", label: "매매 리포트", short: "매매", icon: Crosshair },
  { section: "portfolio", href: "/portfolio-report/mine", label: "포트폴리오 리포트", short: "포트폴리오", icon: Briefcase },
  { section: "themes", href: "/stocks", label: "테마 및 섹터", short: "테마·섹터", icon: Layers },
  { section: "tools", href: "/tools", label: "투자 도구", short: "도구", icon: Wrench },
  { section: "guide", href: "/guide", label: "가이드", short: "가이드", icon: BookOpen },
];

/** Top-level navigation: seven sections by visitor intent. Real links so crawlers can follow them. */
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

/** Phone navigation: the same seven sections as a tab bar fixed to the bottom of the screen. */
export function BottomTabs({ current }: { current?: Section }) {
  return (
    <nav className="bottom-tabs fixed inset-x-0 bottom-0 z-30 border-t bg-card/95 backdrop-blur md:hidden" aria-label="하단 메뉴">
      <ul className="m-0 grid list-none grid-cols-7 p-0">
        {NAV_ITEMS.map(({ section, href, short, icon: Icon }) => (
          <li key={section}>
            <Link
              href={href}
              aria-current={current === section ? "page" : undefined}
              className={cn(
                "flex h-14 min-w-0 flex-col items-center justify-center gap-0.5 text-[10px] font-semibold text-muted-foreground no-underline [&_svg]:size-5",
                current === section && "text-primary",
              )}
            >
              <Icon aria-hidden />
              <span className="max-w-full truncate px-0.5">{short}</span>
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}
