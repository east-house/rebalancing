import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { ChevronDown, PanelLeftClose, PanelLeftOpen } from "lucide-react";

import { Link, useLocationPath } from "../app/navigation";
import { cn } from "../lib/utils";

export interface SidebarItem {
  href: string;
  label: string;
  detail?: string;
  /** Overrides the default "href equals the current path" check. */
  active?: boolean;
  onClick?: () => void;
  /** In-page anchors shown under the item (an article's sections). */
  children?: SidebarItem[];
}

export interface SidebarGroup {
  /** With a title the group is a foldable sub-menu; without one its items are top-level links. */
  title?: string;
  items: SidebarItem[];
}

/** Desktop collapse is a site-wide preference; index.html applies it before the first paint. */
export const SIDEBAR_STORAGE_KEY = "tm-sidebar";
/** Sub-menus the reader folded, as "section/group title" keys. */
export const SIDEBAR_GROUPS_STORAGE_KEY = "tm-sidebar-groups";
const DESKTOP = "(min-width: 1024px)";

// Folded sub-menus are restored before paint on client navigation; the prerender has no window.
const useIsomorphicLayoutEffect = typeof window === "undefined" ? useEffect : useLayoutEffect;

function isDesktop(): boolean {
  return typeof window !== "undefined" && typeof window.matchMedia === "function" && window.matchMedia(DESKTOP).matches;
}

function readCollapsed(): boolean {
  return typeof document !== "undefined" && document.documentElement.dataset.sidebar === "collapsed";
}

function writeCollapsed(collapsed: boolean): void {
  if (collapsed) document.documentElement.dataset.sidebar = "collapsed";
  else delete document.documentElement.dataset.sidebar;
  try {
    if (collapsed) window.localStorage.setItem(SIDEBAR_STORAGE_KEY, "collapsed");
    else window.localStorage.removeItem(SIDEBAR_STORAGE_KEY);
  } catch {
    // Storage can be blocked (private mode); the choice then lasts for this page only.
  }
}

function readFoldedGroups(): string[] {
  try {
    const parsed: unknown = JSON.parse(window.localStorage.getItem(SIDEBAR_GROUPS_STORAGE_KEY) ?? "[]");
    return Array.isArray(parsed) ? parsed.filter((key): key is string => typeof key === "string") : [];
  } catch {
    return [];
  }
}

function writeFoldedGroups(keys: string[]): void {
  try {
    if (keys.length) window.localStorage.setItem(SIDEBAR_GROUPS_STORAGE_KEY, JSON.stringify(keys));
    else window.localStorage.removeItem(SIDEBAR_GROUPS_STORAGE_KEY);
  } catch {
    // Blocked storage: the fold lasts for this page only.
  }
}

const isItemActive = (item: SidebarItem, current: string) => item.active ?? item.href === current;

function SidebarLink({ item, current, primary, onNavigate }: { item: SidebarItem; current: string; primary: boolean; onNavigate: () => void }) {
  const active = isItemActive(item, current);
  return (
    <li>
      <Link
        href={item.href}
        aria-current={active ? "page" : undefined}
        onClick={() => { item.onClick?.(); onNavigate(); }}
        className={cn(
          "flex flex-col gap-0.5 rounded-md px-2.5 no-underline transition-colors hover:bg-muted hover:text-foreground",
          primary ? "py-2 text-sm font-semibold text-foreground" : "py-1.5 text-[13px] text-subtle-foreground",
          active && "bg-primary-soft font-semibold text-primary hover:bg-primary-soft hover:text-primary",
        )}
      >
        <span>{item.label}</span>
        {item.detail && <small className="text-xs font-normal text-muted-foreground">{item.detail}</small>}
      </Link>
      {item.children?.length ? (
        <ul className="m-0 mt-1 mb-1 ml-3 flex list-none flex-col gap-0.5 border-l pl-2">
          {item.children.map((child) => (
            <li key={child.href}>
              <a href={child.href} onClick={onNavigate} className="block rounded px-2 py-1 text-xs text-muted-foreground no-underline hover:bg-muted hover:text-foreground">{child.label}</a>
            </li>
          ))}
        </ul>
      ) : null}
    </li>
  );
}

function FoldableGroup({ title, items, folded, onToggle, current, onNavigate }: {
  title: string;
  items: SidebarItem[];
  folded: boolean;
  onToggle: () => void;
  current: string;
  onNavigate: () => void;
}) {
  const listId = useId();
  return (
    <div className="section-sidebar__group" data-folded={folded ? "true" : undefined}>
      <button type="button" className="section-sidebar__group-toggle" aria-expanded={!folded} aria-controls={listId} onClick={onToggle}>
        <span className="min-w-0 flex-1">{title}</span>
        <ChevronDown aria-hidden className="section-sidebar__group-chevron size-3.5" />
      </button>
      <ul id={listId} aria-label={title} hidden={folded} className="section-sidebar__sublist">
        {items.map((item) => <SidebarLink key={item.href} item={item} current={current} primary={false} onNavigate={onNavigate} />)}
      </ul>
    </div>
  );
}

/**
 * Sub-navigation for one section. Desktop (≥1024px): a sticky left column that folds to a thin
 * rail. Smaller screens: a bar above the content that opens the same links. Titled groups are
 * sub-menus the reader can fold. The links are always in the HTML (folded lists are only hidden),
 * so the prerendered pages carry them for crawlers.
 */
export default function SectionSidebar({ label, groups }: {
  /** Section name for assistive tech only; the top menu already shows it on screen. */
  label: string;
  groups: SidebarGroup[];
}) {
  const current = useLocationPath();
  const bodyId = useId();
  const [collapsed, setCollapsed] = useState(false);
  const [open, setOpen] = useState(false);
  const [folded, setFolded] = useState<string[]>([]);
  const asideRef = useRef<HTMLElement>(null);
  const groupKey = (title: string) => `${label}/${title}`;
  const visible = groups.filter((group) => group.items.length);

  useEffect(() => { setCollapsed(readCollapsed()); }, []);
  // The sub-menu holding the current page stays open, so the reader always sees where they are.
  useIsomorphicLayoutEffect(() => {
    const showing = new Set(visible
      .filter((group) => group.title && group.items.some((item) => isItemActive(item, current)))
      .map((group) => groupKey(group.title ?? "")));
    setFolded(readFoldedGroups().filter((key) => !showing.has(key)));
  }, [current]);
  // Long lists (22 guides, the date archive): bring the current link into the sidebar's view.
  useEffect(() => {
    const aside = asideRef.current;
    const link = aside?.querySelector<HTMLElement>('[aria-current="page"]');
    if (aside && link && aside.scrollHeight > aside.clientHeight) aside.scrollTop = Math.max(0, link.offsetTop - aside.clientHeight / 3);
  }, [current]);

  const toggle = () => {
    if (isDesktop()) {
      const next = !readCollapsed();
      writeCollapsed(next);
      setCollapsed(next);
    } else {
      setOpen((value) => !value);
    }
  };
  const toggleGroup = (title: string) => {
    const key = groupKey(title);
    const fold = !folded.includes(key);
    const others = readFoldedGroups().filter((value) => value !== key);
    writeFoldedGroups(fold ? [...others, key] : others);
    setFolded(fold ? [...folded, key] : folded.filter((value) => value !== key));
  };
  const closeOnPhone = () => { if (!isDesktop()) setOpen(false); };
  const expanded = isDesktop() ? !collapsed : open;

  return (
    <aside ref={asideRef} className="section-sidebar" aria-label={label} data-open={open ? "true" : undefined}>
      <button
        type="button"
        className="section-sidebar__toggle"
        aria-controls={bodyId}
        aria-expanded={expanded}
        aria-label={`${label} 메뉴 ${expanded ? "접기" : "펼치기"}`}
        onClick={toggle}
      >
        {/* Phones only: the section name is already in the bottom tab bar. */}
        <span className="section-sidebar__title">메뉴</span>
        <ChevronDown aria-hidden className="section-sidebar__chevron size-4" />
        <PanelLeftClose aria-hidden className="section-sidebar__fold size-4" />
        <PanelLeftOpen aria-hidden className="section-sidebar__unfold size-4" />
      </button>
      <nav id={bodyId} className="section-sidebar__body" aria-label={`${label} 메뉴`}>
        {visible.map((group, index) => group.title ? (
          <FoldableGroup
            key={group.title}
            title={group.title}
            items={group.items}
            folded={folded.includes(groupKey(group.title))}
            onToggle={() => toggleGroup(group.title ?? "")}
            current={current}
            onNavigate={closeOnPhone}
          />
        ) : (
          <ul key={`main-${index}`} className="m-0 flex list-none flex-col gap-0.5 p-0">
            {group.items.map((item) => <SidebarLink key={item.href} item={item} current={current} primary onNavigate={closeOnPhone} />)}
          </ul>
        ))}
      </nav>
    </aside>
  );
}
