import { useEffect, useRef, useState } from "react";
import { BookOpen, Briefcase, CalendarDays, ChartLine, Crosshair, Ellipsis, Home, Layers, Wrench } from "lucide-react";

import { Link } from "../app/navigation";
import type { Section } from "../app/routes";
import { cn } from "../lib/utils";

/** `short` is the phone tab-bar label. */
export const NAV_ITEMS: ReadonlyArray<{ section: Section; href: string; label: string; short: string; icon: typeof Home }> = [
  { section: "home", href: "/", label: "홈", short: "홈", icon: Home },
  { section: "market", href: "/market", label: "시장 리포트", short: "시장", icon: ChartLine },
  { section: "trading", href: "/trading", label: "매매 리포트", short: "매매", icon: Crosshair },
  { section: "portfolio", href: "/portfolio-report", label: "포트폴리오 리포트", short: "포트폴리오", icon: Briefcase },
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

const MAIN_TABS: ReadonlySet<Section> = new Set<Section>(["home", "market", "trading", "portfolio"]);
const TAB = "flex h-14 w-full min-w-0 flex-col items-center justify-center gap-0.5 border-0 bg-transparent p-0 text-xs font-semibold text-muted-foreground no-underline [&_svg]:size-5";

/** Phone navigation: four main sections and "더보기", which opens links to the rest. */
export function BottomTabs({ current }: { current?: Section }) {
  const [open, setOpen] = useState(false);
  const bar = useRef<HTMLElement>(null);
  const more = NAV_ITEMS.filter((item) => !MAIN_TABS.has(item.section));
  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => { if (event.key === "Escape") setOpen(false); };
    const onPointer = (event: PointerEvent) => { if (event.target instanceof Node && !bar.current?.contains(event.target)) setOpen(false); };
    document.addEventListener("keydown", onKey);
    document.addEventListener("pointerdown", onPointer);
    return () => { document.removeEventListener("keydown", onKey); document.removeEventListener("pointerdown", onPointer); };
  }, [open]);
  const moreLink = "flex min-h-12 items-center gap-3 rounded-md px-3 text-md font-semibold text-foreground no-underline hover:bg-muted [&_svg]:size-5 [&_svg]:text-primary";
  return (
    <nav ref={bar} className="bottom-tabs fixed inset-x-0 bottom-0 z-30 border-t bg-card/95 backdrop-blur md:hidden" aria-label="하단 메뉴">
      <ul id="bottom-more" hidden={!open} aria-label="더보기 메뉴" className="m-0 list-none border-b bg-card p-2">
        {more.map(({ section, href, label, icon: Icon }) => (
          <li key={section}><Link href={href} aria-current={current === section ? "page" : undefined} onClick={() => setOpen(false)} className={cn(moreLink, current === section && "bg-primary-soft text-primary")}><Icon aria-hidden />{label}</Link></li>
        ))}
        <li><Link href="/calendar" onClick={() => setOpen(false)} className={moreLink}><CalendarDays aria-hidden />경제 일정</Link></li>
      </ul>
      <ul className="m-0 grid list-none grid-cols-5 p-0">
        {NAV_ITEMS.filter((item) => MAIN_TABS.has(item.section)).map(({ section, href, short, icon: Icon }) => (
          <li key={section}>
            <Link href={href} aria-current={current === section ? "page" : undefined} onClick={() => setOpen(false)} className={cn(TAB, current === section && "text-primary")}>
              <Icon aria-hidden /><span className="max-w-full truncate px-0.5">{short}</span>
            </Link>
          </li>
        ))}
        <li>
          <button type="button" aria-expanded={open} aria-controls="bottom-more" onClick={() => setOpen((value) => !value)} className={cn(TAB, (open || more.some((item) => item.section === current)) && "text-primary")}>
            <Ellipsis aria-hidden /><span>더보기</span>
          </button>
        </li>
      </ul>
    </nav>
  );
}
