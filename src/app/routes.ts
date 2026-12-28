/**
 * URL structure of the site. One place decides which page a path opens, which top-level
 * section is highlighted and which title/description/canonical URL the page carries.
 * The prerender script (scripts/site/buildSite.ts) uses the same functions, so the static
 * HTML and the client app can never disagree about a page's metadata.
 */
import { standardTicker } from "../lib/ticker";
export const SITE_ORIGIN = "https://tm-reports.com";

export type SiteInfoKind = "about" | "privacy" | "terms" | "contact";
export type CalculatorKind = "dca" | "dividend" | "fx-return";

export type Route =
  | { page: "home" }
  | { page: "market"; date?: string }
  | { page: "weekly"; week?: string }
  | { page: "trading"; date?: string }
  | { page: "calendar" }
  | { page: "stocks" }
  | { page: "stock"; ticker: string }
  | { page: "sector"; slug: string }
  | { page: "theme"; slug: string }
  | { page: "tools" }
  | { page: "vr" }
  | { page: "portfolio"; month?: string }
  | { page: "calculator"; kind: CalculatorKind }
  | { page: "guides" }
  | { page: "glossary" }
  | { page: "guide"; slug: string }
  | { page: "info"; kind: SiteInfoKind };

/** Top-level menu: home, the three reports, themes and sectors, tools, guides. */
export type Section = "home" | "market" | "trading" | "portfolio" | "themes" | "tools" | "guide";

const DATE = /^\d{4}-\d{2}-\d{2}$/;
/** A Korean report month of the C1 monthly report. */
const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;
const CALCULATORS: readonly CalculatorKind[] = ["dca", "dividend", "fx-return"];
const INFO: readonly SiteInfoKind[] = ["about", "privacy", "terms", "contact"];

function decode(part: string): string {
  try { return decodeURIComponent(part); } catch { return part; }
}

export function parseRoute(pathname: string): Route {
  const path = pathname.replace(/\/+$/, "") || "/";
  const parts = path.split("/").filter(Boolean).map(decode);
  const [first, second] = parts;
  if (!first) return { page: "home" };
  if (parts.length === 1) {
    if (first === "market" || first === "report") return { page: "market" };
    if (first === "trading") return { page: "trading" };
    if (first === "news") return { page: "stocks" }; // news merged into 테마 및 섹터
    if (first === "calendar") return { page: "calendar" };
    if (first === "stocks") return { page: "stocks" };
    if (first === "watchlist") return { page: "stocks" }; // removed until sign-in exists
    if (first === "tools") return { page: "tools" };
    if (first === "vr") return { page: "vr" };
    if (first === "portfolio-report") return { page: "portfolio" };
    if (first === "guide") return { page: "guides" };
    if ((INFO as readonly string[]).includes(first)) return { page: "info", kind: first as SiteInfoKind };
  }
  if (parts.length === 2) {
    if (first === "market" && DATE.test(second)) return { page: "market", date: second };
    if (first === "market" && second === "weekly") return { page: "weekly" };
    if (first === "trading" && DATE.test(second)) return { page: "trading", date: second };
    if (first === "market" && second === "news") return { page: "stocks" }; // early link; news now lives in 테마 및 섹터
    if (first === "stocks" && /^[A-Za-z0-9.^=-]{1,12}$/.test(second)) return { page: "stock", ticker: standardTicker(second) };
    if (first === "sectors") return { page: "sector", slug: second };
    if (first === "themes") return { page: "theme", slug: second };
    if (first === "tools" && second === "vr") return { page: "vr" };
    if (first === "tools" && second === "portfolio") return { page: "portfolio" };
    // The reader-holdings page was removed on 2026-12-28; its address opens the portfolio report.
    if (first === "portfolio-report" && MONTH.test(second)) return { page: "portfolio", month: second };
    if (first === "portfolio-report" && second === "mine") return { page: "portfolio" };
    // The swing account was its own page until 2026-12-28; it is now part of the trading report.
    if ((first === "trading" || first === "portfolio-report") && second === "swing") return { page: "trading" };
    if (first === "tools" && (CALCULATORS as readonly string[]).includes(second)) return { page: "calculator", kind: second as CalculatorKind };
    if (first === "guide" && second === "glossary") return { page: "glossary" };
    if (first === "guide" && /^[a-z0-9-]+$/.test(second)) return { page: "guide", slug: second };
  }
  if (parts.length === 3 && first === "market" && second === "weekly" && DATE.test(parts[2])) return { page: "weekly", week: parts[2] };
  // Removed pages (/rebalancing, /etf-research, /soxl-loc, ...) and typos land on the home page.
  return { page: "home" };
}

/**
 * Whether a path is one of the site's pages (parseRoute does not fall back to home for it).
 * The Worker answers other paths with a 404 page, so search engines do not index copies of home.
 */
export function isSitePath(pathname: string): boolean {
  return (pathname.replace(/\/+$/, "") || "/") === "/" || parseRoute(pathname).page !== "home";
}

export function pathOf(route: Route): string {
  switch (route.page) {
    case "home": return "/";
    case "market": return route.date ? `/market/${route.date}` : "/market";
    case "weekly": return route.week ? `/market/weekly/${route.week}` : "/market/weekly";
    case "trading": return route.date ? `/trading/${route.date}` : "/trading";
    case "calendar": return "/calendar";
    case "stocks": return "/stocks";
    case "stock": return `/stocks/${encodeURIComponent(route.ticker)}`;
    case "sector": return `/sectors/${encodeURIComponent(route.slug)}`;
    case "theme": return `/themes/${encodeURIComponent(route.slug)}`;
    case "tools": return "/tools";
    case "vr": return "/vr";
    case "portfolio": return route.month ? `/portfolio-report/${route.month}` : "/portfolio-report";
    case "calculator": return `/tools/${route.kind}`;
    case "guides": return "/guide";
    case "glossary": return "/guide/glossary";
    case "guide": return `/guide/${route.slug}`;
    case "info": return `/${route.kind}`;
  }
}

export function sectionOf(route: Route): Section | undefined {
  switch (route.page) {
    case "home": return "home";
    case "market": case "weekly": case "calendar": return "market";
    case "trading": return "trading";
    case "portfolio": return "portfolio";
    case "stocks": case "stock": case "sector": case "theme": return "themes";
    case "tools": case "vr": case "calculator": return "tools";
    case "guides": case "glossary": case "guide": return "guide";
    case "info": return undefined;
  }
}

/** URL-safe key for sector/theme names ("유틸리티 (Utilities)" → "utilities", "AI 반도체" → "ai-반도체"). */
export function slugify(name: string): string {
  const english = /\(([^)]+)\)\s*$/.exec(name)?.[1] ?? name;
  return english.trim().toLowerCase().replace(/&/g, "and").replace(/[^\p{L}\p{N}]+/gu, "-").replace(/^-+|-+$/g, "");
}

export interface PageMeta { title: string; description: string; noindex?: boolean }

/** robots meta value used by both the client and the prerendered HTML. */
export function robotsContent(noindex: boolean | undefined): string {
  return noindex ? "noindex,follow" : "index,follow,max-image-preview:large";
}

const BRAND = "TM Reports";

/**
 * Ticker, sector and theme pages, and the dated report archive (/market/YYYY-MM-DD), are assembled
 * from report data with the same template, so they stay reachable for visitors but carry
 * `noindex,follow` and are left out of sitemap.xml. Search engines (and AdSense review) then judge
 * the site by the latest report (/market), guides and tools.
 */
const GENERATED_PAGE_NOINDEX = true;

const STATIC_META: Partial<Record<Route["page"], PageMeta>> = {
  home: { title: `${BRAND} — 미국 주식 시장 정보와 투자 도구`, description: "매일 정리하는 미국 시장 리포트, 섹터·테마·종목 흐름, 적립식·배당·환율 계산기와 투자 가이드를 한곳에서 확인합니다." },
  market: { title: `미국 시장 데일리 리포트 — ${BRAND}`, description: "미국 시장의 흐름, 위험자산, 주도 섹터·테마와 경제 일정을 날짜별로 정리한 리포트입니다." },
  weekly: { title: `미국 시장 주간 정리 — ${BRAND}`, description: "한 주 동안의 데일리 리포트를 묶어 지수·시장 폭·위험 수준·섹터와 테마 순위가 어떻게 바뀌었는지 정리합니다." },
  trading: { title: `매매 리포트 — ${BRAND}`, description: "스윙 4국면으로 정한 시장 환경, 그 규칙이 고른 매매 대상, 같은 규칙으로 운용하는 스윙 모의계좌의 보유·체결과 따라 하기 계산기를 한 화면에서 봅니다." },
  calendar: { title: `미국 경제 발표 일정 — ${BRAND}`, description: "최신 시장 리포트에 수집된 미국 공식 경제 발표 일정과 해석 기준을 정리합니다." },
  stocks: { title: `테마 및 섹터 — ${BRAND}`, description: "섹터·테마 상대강도 순위와 대장주, 테마별 뉴스와 그날의 가격 반응, 리포트에 등장한 종목·ETF 기록을 한곳에서 봅니다." },
  tools: { title: `투자 도구 — ${BRAND}`, description: "VR 적립식 계산기와 적립식·배당·환율 수익률 계산기를 제공합니다." },
  vr: { title: `${BRAND} — 라오어 VR 적립식`, description: "VR 5.0 적립식의 2주 사이클 V·밴드와 예약 주문표를 계산하고 브라우저에 원장을 이어서 기록합니다.", noindex: true },
  portfolio: { title: `포트폴리오 리포트 · C1 — ${BRAND}`, description: "장기 매매법 C1(I1 종목 + 하프 켈리 비중 + 남는 몫은 단기국채 ETF)이 지금 읽는 시장 판단, 규칙이 정한 목표 종목과 비중, 같은 규칙으로 운용하는 가상계좌의 보유·체결·손익을 한 화면에서 봅니다." },
  guides: { title: `투자 가이드 — ${BRAND}`, description: "시장 리포트 읽는 법, 이동평균선과 차트 단계, 섹터·테마 강도, 매크로 지표, 적립식 투자의 원리를 설명합니다." },
  glossary: { title: `투자 용어사전 — ${BRAND}`, description: "시장 리포트와 투자 도구에 나오는 용어를 쉬운 말로 풀이합니다." },
  info: { title: BRAND, description: "" },
};

const INFO_META: Record<SiteInfoKind, PageMeta> = {
  about: { title: `사이트 소개 — ${BRAND}`, description: "TM Reports의 시장 분석 방식, 콘텐츠 작성 원칙과 운영 목적을 안내합니다." },
  privacy: { title: `개인정보처리방침 — ${BRAND}`, description: "TM Reports의 브라우저 저장 정보, 접속 정보와 광고 쿠키 처리 방침입니다." },
  terms: { title: `이용약관·투자 유의사항 — ${BRAND}`, description: "TM Reports의 이용 조건과 금융정보 및 계산 결과의 한계를 안내합니다." },
  contact: { title: `문의 — ${BRAND}`, description: "TM Reports의 오류 정정, 개인정보, 저작권과 광고 관련 문의 안내입니다." },
};

export const CALCULATOR_META: Record<CalculatorKind, PageMeta & { name: string }> = {
  dca: { name: "적립식 수익 계산기", title: `적립식 투자 수익 계산기 — ${BRAND}`, description: "매월 같은 금액을 투자할 때 기간과 가정 수익률에 따른 평가금액·원금·수익을 연도별로 계산합니다." },
  dividend: { name: "배당 계산기", title: `미국 주식 배당 계산기 — ${BRAND}`, description: "투자금, 배당수익률, 배당 성장률, 원천징수 세율과 재투자 여부에 따른 연도별 세후 배당을 계산합니다." },
  "fx-return": { name: "환율 반영 수익률 계산기", title: `환율 반영 해외주식 수익률 계산기 — ${BRAND}`, description: "달러 기준 주가 수익률과 원화 환산 수익률을 나눠 환차익·환차손이 수익에 준 영향을 계산합니다." },
};

/** Metadata for a route. Dynamic pages pass the extra facts they know (report date, ticker name, ...). */
export function routeMeta(route: Route, detail: { name?: string; date?: string; title?: string; description?: string } = {}): PageMeta {
  switch (route.page) {
    case "market":
      return route.date
        ? { title: `${route.date} 미국 시장 리포트 — ${BRAND}`, description: detail.description ?? `${route.date} 한국 보고일 기준 미국 시장 흐름, 주도 섹터·테마, 위험자산과 경제 일정을 정리했습니다.`, noindex: GENERATED_PAGE_NOINDEX }
        : STATIC_META.market!;
    case "stock": {
      const name = detail.name ? `${detail.name} (${route.ticker})` : route.ticker;
      return { title: `${name} 리포트 기록 — ${BRAND}`, description: detail.description ?? `${name}가 시장 리포트에서 섹터·테마 대장주로 선정된 기록과 수익률·추세 지표를 날짜별로 모았습니다.`, noindex: GENERATED_PAGE_NOINDEX };
    }
    case "sector": case "theme": {
      const kind = route.page === "sector" ? "섹터" : "테마";
      const name = detail.name ?? route.slug;
      return { title: `${name} ${kind} 흐름 — ${BRAND}`, description: detail.description ?? `${name} ${kind}의 순위·점수·대장주 변화를 최근 시장 리포트 기준으로 정리했습니다.`, noindex: GENERATED_PAGE_NOINDEX };
    }
    case "calculator": return CALCULATOR_META[route.kind];
    case "guide": return { title: `${detail.title ?? "투자 가이드"} — ${BRAND}`, description: detail.description ?? STATIC_META.guides!.description };
    case "weekly":
      return route.week
        ? { title: `${detail.title ?? `${route.week} 주간 정리`} — ${BRAND}`, description: detail.description ?? STATIC_META.weekly!.description }
        : STATIC_META.weekly!;
    case "portfolio":
      return route.month
        ? { title: `${route.month} C1 월간 보고서 — ${BRAND}`, description: `${route.month} 한국 보고월의 C1 월간 점검 환경과 매매 대상, 가상계좌의 한 달 결과입니다.`, noindex: GENERATED_PAGE_NOINDEX }
        : STATIC_META.portfolio!;
    case "info": return INFO_META[route.kind];
    default: return STATIC_META[route.page]!;
  }
}

export function canonicalUrl(route: Route): string {
  return `${SITE_ORIGIN}${pathOf(route)}`;
}
