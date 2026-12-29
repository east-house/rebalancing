import type { ReactNode } from "react";
import { LineChart } from "lucide-react";

import { cn } from "../lib/utils";
import { Link } from "../app/navigation";
import type { Section } from "../app/routes";
import SceneArt, { type SceneName } from "./SceneArt";
import SiteNav, { BottomTabs } from "./SiteNav";
import SiteFooter from "./SiteFooter";

/** Legacy tab names still passed by older pages; mapped onto the new sections. */
export type ProductTab = "report" | "vr" | "portfolio-report";
const LEGACY: Record<ProductTab, Section> = { report: "market", vr: "tools", "portfolio-report": "portfolio" };

/** Kept so existing pages/tests that pass navigation callbacks still type-check; navigation now uses links. */
export interface ProductNavigation {
  onOpenReport?: () => void;
  onOpenPortfolioReport?: () => void;
  onOpenVr?: () => void;
}

interface AppShellProps extends ProductNavigation {
  /** Highlighted top-level section. Omitted on secondary pages (site info). */
  current?: Section | ProductTab;
  children: ReactNode;
  /** Wide pages (report with archive sidebar) use 1280px; everything else 1200px. */
  wide?: boolean;
  footerNote?: string;
  mainClassName?: string;
  /** Section sub-navigation (a SectionSidebar). Pages with one use the wide container. */
  sidebar?: ReactNode;
}

/** One header, container and footer for every product page so switching tabs never moves the chrome. */
export default function AppShell({ current, children, wide = false, footerNote, mainClassName, sidebar }: AppShellProps) {
  const section = current && current in LEGACY ? LEGACY[current as ProductTab] : current as Section | undefined;
  const width = wide || sidebar ? "max-w-page-wide" : "max-w-page";
  return (
    <div className="has-bottom-tabs flex min-h-screen flex-col bg-background">
      <header className="sticky top-0 z-30 border-b bg-card/95 backdrop-blur">
        <div className={cn("mx-auto flex h-14 items-center justify-between gap-3 px-4 md:px-6", width)}>
          <Link href="/" className="flex shrink-0 items-center gap-2 text-md font-extrabold tracking-tight text-foreground no-underline" aria-label="TM Reports 홈">
            <LineChart aria-hidden className="size-5 text-primary" />
            <span className="md:hidden lg:inline">TM Reports</span>
          </Link>
          <SiteNav current={section} />
        </div>
      </header>
      <main className={cn("mx-auto flex w-full flex-1 flex-col gap-8 px-4 pt-4 pb-14 md:gap-11 md:px-6 md:pt-6 md:pb-20", width, mainClassName)}>
        {sidebar ? <div className="shell-layout">{sidebar}<div className="shell-content">{children}</div></div> : children}
      </main>
      <SiteFooter note={footerNote} wide={wide || Boolean(sidebar)} />
      <BottomTabs current={section} />
    </div>
  );
}

interface PageHeaderProps {
  eyebrow?: ReactNode;
  title: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
  className?: string;
  /** Drawn scene of the page's subject beside the words. */
  scene?: SceneName;
}

/** Eyebrow, title, description and actions at the top of a page. */
export function PageHeader({ eyebrow, title, description, actions, className, scene }: PageHeaderProps) {
  const words = (
    <div className={cn("flex min-w-0 flex-col gap-1", scene && "justify-center gap-2 px-5 pt-5 md:py-6 md:pr-0 md:pl-7")}>
      {eyebrow && <span className="text-xs font-semibold text-primary-hover">{eyebrow}</span>}
      <h1 className="m-0 text-xl font-extrabold tracking-tight md:text-2xl">{title}</h1>
      {description && <p className={cn("m-0 max-w-3xl text-sm", scene ? "text-subtle-foreground" : "text-muted-foreground")}>{description}</p>}
      {scene && actions && <div className="mt-1 flex flex-wrap gap-2">{actions}</div>}
    </div>
  );
  if (scene) return <div className={cn("scene-header", className)}>{words}<div className="scene-header__art"><SceneArt name={scene} /></div></div>;
  return (
    <div className={cn("flex flex-wrap items-end justify-between gap-3", className)}>
      {words}
      {actions && <div className="flex shrink-0 flex-wrap gap-2">{actions}</div>}
    </div>
  );
}
