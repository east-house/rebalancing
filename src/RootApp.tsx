import { Suspense, useEffect, type ReactNode } from "react";

import { lazyPage } from "./app/lazyPage";
import { navigate, useLocationPath } from "./app/navigation";
import { canonicalUrl, parseRoute, pathOf, robotsContent, routeMeta, type Route } from "./app/routes";
import SiteInfoPage from "./features/site-info/SiteInfoPage";

// Every page except the small site-info pages loads its own chunk; main.tsx preloads the chunk
// for the first URL before rendering, so prerendered HTML is never replaced by a loading message.
const HomePage = lazyPage(() => import("./features/home/HomePage"));
const MarketReportPage = lazyPage(() => import("./features/market-report/MarketReportPage"));
const TradingPage = lazyPage(() => import("./features/trading/TradingPage"));
const PortfolioReportPage = lazyPage(() => import("./features/portfolio-report/PortfolioReportPage"));
const MyPortfolioPage = lazyPage(() => import("./features/my-portfolio/MyPortfolioPage"));
const SwingAccountPage = lazyPage(() => import("./features/swing-account/SwingAccountPage"));
const VrPage = lazyPage(() => import("./features/vr/VrPage"));
const CalendarPage = lazyPage(() => import("./features/calendar/CalendarPage"));
const StocksPage = lazyPage(() => import("./features/stocks/StocksPage"));
const StockPage = lazyPage(() => import("./features/stocks/StockPage"));
const GroupPage = lazyPage(() => import("./features/stocks/GroupPage"));
const ToolsPage = lazyPage(() => import("./features/tools/ToolsPage"));
const CalculatorPage = lazyPage(() => import("./features/tools/CalculatorPage"));
const GuideIndexPage = lazyPage(async () => ({ default: (await import("./features/guide/GuidePages")).GuideIndexPage }));
const GuidePage = lazyPage(async () => ({ default: (await import("./features/guide/GuidePages")).GuidePage }));
const GlossaryPage = lazyPage(async () => ({ default: (await import("./features/guide/GuidePages")).GlossaryPage }));
const WeeklyIndexPage = lazyPage(async () => ({ default: (await import("./features/market-report/WeeklyPages")).WeeklyIndexPage }));
const WeeklyPage = lazyPage(async () => ({ default: (await import("./features/market-report/WeeklyPages")).WeeklyPage }));

const PAGE_CHUNKS: Partial<Record<Route["page"], { preload: () => Promise<void> }>> = {
  home: HomePage, market: MarketReportPage, weekly: { preload: () => Promise.all([WeeklyIndexPage.preload(), WeeklyPage.preload()]).then(() => undefined) }, trading: TradingPage, portfolio: PortfolioReportPage, myPortfolio: MyPortfolioPage, swing: SwingAccountPage, vr: VrPage, calendar: CalendarPage,
  stocks: StocksPage, stock: StockPage, sector: GroupPage, theme: GroupPage,
  tools: ToolsPage, calculator: CalculatorPage, guides: GuideIndexPage, guide: GuidePage, glossary: GlossaryPage,
};

/** Loads the code for the page at `path` (no-op for pages in the entry bundle). Never rejects. */
export function preloadRoute(path: string): Promise<void> {
  return PAGE_CHUNKS[parseRoute(path).page]?.preload().catch(() => undefined) ?? Promise.resolve();
}

function ensureMeta(attribute: "name" | "property", value: string): HTMLMetaElement {
  const existing = document.querySelector<HTMLMetaElement>(`meta[${attribute}="${value}"]`);
  if (existing) return existing;
  const meta = document.createElement("meta");
  meta.setAttribute(attribute, value);
  document.head.append(meta);
  return meta;
}

function ensureCanonical(): HTMLLinkElement {
  const existing = document.querySelector<HTMLLinkElement>('link[rel="canonical"]');
  if (existing) return existing;
  const link = document.createElement("link");
  link.rel = "canonical";
  document.head.append(link);
  return link;
}

function applyMeta(route: Route): void {
  if (route.page === "weekly" && route.week) {
    // Like guides, the recap text stays out of the entry bundle.
    const week = route.week;
    void import("./content/weeklyRecaps")
      .then(({ findWeeklyRecap }) => findWeeklyRecap(week))
      .catch(() => undefined)
      .then((recap) => {
        const current = parseRoute(window.location.pathname);
        if (current.page === "weekly" && current.week === week) writeMeta(route, recap && { title: recap.title, description: recap.description });
      });
    return;
  }
  if (route.page !== "guide") { writeMeta(route); return; }
  // Guide titles live with the article text, which stays out of the entry bundle.
  const slug = route.slug;
  void import("./content/guides")
    .then(({ findGuide }) => findGuide(slug))
    .catch(() => undefined)
    .then((guide) => {
      const current = parseRoute(window.location.pathname);
      if (current.page === "guide" && current.slug === slug) writeMeta(route, guide && { title: guide.title, description: guide.description });
    });
}

function writeMeta(route: Route, detail: { title: string; description: string } = { title: "", description: "" }): void {
  const meta = routeMeta(route, detail.title ? detail : {});
  const url = canonicalUrl(route);
  document.title = meta.title;
  ensureMeta("name", "description").setAttribute("content", meta.description);
  ensureMeta("name", "robots").setAttribute("content", robotsContent(meta.noindex));
  ensureCanonical().setAttribute("href", url);
  ensureMeta("property", "og:title").setAttribute("content", meta.title);
  ensureMeta("property", "og:description").setAttribute("content", meta.description);
  ensureMeta("property", "og:url").setAttribute("content", url);
}

function page(route: Route): ReactNode {
  switch (route.page) {
    case "home": return <HomePage />;
    case "market": return <MarketReportPage initialDate={route.date} />;
    case "weekly": return route.week ? <WeeklyPage key={route.week} week={route.week} /> : <WeeklyIndexPage />;
    case "trading": return <TradingPage date={route.date} />;
    case "calendar": return <CalendarPage />;
    case "stocks": return <StocksPage />;
    case "stock": return <StockPage key={route.ticker} ticker={route.ticker} />;
    case "sector": case "theme": return <GroupPage key={`${route.page}-${route.slug}`} kind={route.page} slug={route.slug} />;
    case "tools": return <ToolsPage />;
    case "vr": return <VrPage />;
    case "portfolio": return <PortfolioReportPage />;
    case "myPortfolio": return <MyPortfolioPage />;
    case "swing": return <SwingAccountPage />;
    case "calculator": return <CalculatorPage key={route.kind} kind={route.kind} />;
    case "guides": return <GuideIndexPage />;
    case "glossary": return <GlossaryPage />;
    case "guide": return <GuidePage key={route.slug} slug={route.slug} />;
    case "info": return <SiteInfoPage kind={route.kind} />;
  }
}

export default function RootApp() {
  const path = useLocationPath();
  const route = parseRoute(path);
  useEffect(() => { applyMeta(route); }, [path]); // eslint-disable-line react-hooks/exhaustive-deps
  // Old ticker addresses (/stocks/%5EGSPC) move to the common symbol (/stocks/SPX) in place.
  useEffect(() => {
    if (route.page === "stock" && pathOf(route) !== path) navigate(pathOf(route) + window.location.search, { replace: true });
  }, [path]); // eslint-disable-line react-hooks/exhaustive-deps
  return <Suspense fallback={<main aria-busy="true" className="p-6 text-sm text-muted-foreground">화면을 불러오는 중…</main>}>{page(route)}</Suspense>;
}
