/**
 * Post-build step: static HTML per page, the site snapshot and sitemap.xml.
 *
 *   npx vite-node scripts/site/buildSite.tsx -- --out dist [--require-data]   (after `vite build`)
 *   npx vite-node scripts/site/buildSite.tsx -- --out public --snapshot-only   (local preview data)
 *
 * Report data is read (GET only) from SITE_DATA_SOURCE (default https://tm-reports.com). Reports
 * are chosen with the app's own rule, reportsAvailableForKoreaDate(index, now); this script does
 * not compute or convert any date itself. Every page's <body> is replaced by React on load
 * (createRoot), so the static HTML only has to carry the same content for crawlers and first paint.
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { renderToString } from "react-dom/server";
import type { ReactElement } from "react";

import { reportsAvailableForKoreaDate, type MarketReportBundle, type MarketReportIndex, type MarketReportIndexItem, type MarketReportRow } from "../../src/api/marketReports";
import { canonicalUrl, pathOf, robotsContent, routeMeta, slugify, SITE_ORIGIN, type CalculatorKind, type Route } from "../../src/app/routes";
import { setServerPath } from "../../src/app/navigation";
import { GLOSSARY } from "../../src/content/glossary";
import { GUIDES } from "../../src/content/guides";
import { GlossaryPage, GuideIndexPage, GuidePage } from "../../src/features/guide/GuidePages";
import { WEEKLY_RECAPS } from "../../src/content/weeklyRecaps";
import { WeeklyIndexPage, WeeklyPage } from "../../src/features/market-report/WeeklyPages";
import { previousSessionReport, sessionChanges } from "../../src/features/market-report/sessionChanges";
import { eventTimeText, rowNumber, rowText } from "../../src/features/market-report/rowValues";
import { reportSummary } from "../../src/features/market-report/summaryRules";
import { buildNewsDigest, primeNewsDigest, type NewsDigest } from "../../src/features/news/newsDigest";
import { EmptyEvents } from "../../src/features/market-report/EmptySchedule";
import SiteInfoPage from "../../src/features/site-info/SiteInfoPage";
import PageNotes from "../../src/components/PageNotes";
import GroupPage, { groupSummary } from "../../src/features/stocks/GroupPage";
import StockPage, { instrumentSummary } from "../../src/features/stocks/StockPage";
import StocksPage from "../../src/features/stocks/StocksPage";
import { buildSnapshot, primeSiteSnapshot, type SiteSnapshot } from "../../src/features/stocks/siteSnapshot";
import { displayBundle, displayIndexItem } from "../../src/lib/marketTerms";
import { standardTicker } from "../../src/lib/ticker";
import CalculatorPage from "../../src/features/tools/CalculatorPage";
import ToolsPage from "../../src/features/tools/ToolsPage";
import { fixed, signedPct } from "../../src/lib/format";

const args = process.argv.slice(2);
const option = (name: string, fallback: string) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : fallback; };
const OUT = path.resolve(option("--out", "dist"));
const SNAPSHOT_ONLY = args.includes("--snapshot-only");
const SOURCE = (process.env.SITE_DATA_SOURCE ?? "https://tm-reports.com").replace(/\/+$/, "");
const REQUIRE_DATA = args.includes("--require-data") || process.env.SITE_REQUIRE_DATA === "1";

const esc = (value: unknown) => String(value ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

async function getJson<T>(url: string): Promise<T> {
  let last: unknown;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const response = await fetch(url, { headers: { accept: "application/json", "user-agent": "tm-reports-site-build" } });
      if (!response.ok) throw new Error(`${response.status} ${url}`);
      return await response.json() as T;
    } catch (error) { last = error; await new Promise((r) => setTimeout(r, 500 * (attempt + 1))); }
  }
  throw last;
}

async function loadReports(): Promise<{ index: MarketReportIndex; reports: MarketReportBundle[] } | null> {
  try {
    const index = await getJson<MarketReportIndex>(`${SOURCE}/api/market-reports`);
    const available = reportsAvailableForKoreaDate(index.reports, new Date());
    const reports: MarketReportBundle[] = new Array(available.length);
    let next = 0;
    await Promise.all(Array.from({ length: 6 }, async () => {
      while (next < available.length) {
        const i = next++;
        reports[i] = displayBundle(await getJson<MarketReportBundle>(`${SOURCE}/api/market-reports/${available[i].displayDate}`));
      }
    }));
    return { index: { ...index, reports: available.map(displayIndexItem) }, reports };
  } catch (error) {
    const message = `report data unavailable from ${SOURCE}: ${error instanceof Error ? error.message : error}`;
    if (REQUIRE_DATA) throw new Error(message);
    console.warn(`[site] WARNING ${message}. Data pages are skipped; static pages are still written.`);
    return null;
  }
}

function write(relative: string, content: string) {
  const file = path.join(OUT, relative);
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, content);
}

// ---------- static HTML for report-driven pages (handwritten, semantic)
const table = (head: string[], rows: string[][]) =>
  `<table><thead><tr>${head.map((h) => `<th>${esc(h)}</th>`).join("")}</tr></thead><tbody>${rows.map((r) => `<tr>${r.map((c) => `<td>${c}</td>`).join("")}</tr>`).join("")}</tbody></table>`;
const link = (href: string, label: string) => `<a href="${esc(href)}">${esc(label)}</a>`;
const shell = (body: string) => `<div class="mx-auto flex max-w-page flex-col gap-4 px-4 py-6 md:px-6">${body}</div>`;

/** 핵심 요약 and 전일 대비 달라진 점: the same rule-written text the report page shows above its tables. */
function commentaryHtml(report: MarketReportBundle, previous: MarketReportBundle | undefined, items: MarketReportIndexItem[]): string {
  const summary = reportSummary(report);
  const changes = sessionChanges(report, previous, items);
  const summaryHtml = `<h2>핵심 요약</h2><p><strong>${esc(summary.headline)}</strong></p><ul>${summary.points.map((p) => `<li><b>${esc(p.label)}</b> ${esc(p.text)}</li>`).join("")}</ul>`;
  const changesHtml = changes.length ? `<h2>전일 대비 변화</h2>${changes.map((c) => `<h3>${esc(c.title)}</h3><p>${esc(c.text)}</p>`).join("")}` : "";
  return `${summaryHtml}${changesHtml}<p>정해진 규칙과 리포트 수치로 정리한 해설이며 매수·매도 추천이 아닙니다.</p>`;
}

/** One news item: the report's own Korean reading first, the source headline only as the link to it. */
function newsItemHtml(row: MarketReportRow): string {
  const source = rowText(row, "sources", rowText(row, "source", "원문"));
  const reading = [rowText(row, "interpretation", ""), rowText(row, "price_confirmation", "")].filter(Boolean).join(" · ");
  return `<li><b>${esc(rowText(row, "topic", "뉴스"))}</b> ${esc(reading)} (출처: ${esc(source)}, <a href="${esc(rowText(row, "url", "#"))}" rel="nofollow noopener noreferrer">${esc(rowText(row, "headline", rowText(row, "title")))}</a>)</li>`;
}

function issueBriefsHtml(report: MarketReportBundle): string {
  if (!report.issueBriefs?.length) return "";
  const items = report.issueBriefs.map((brief) => `<li><b>${esc(brief.headline)}</b> ${esc([brief.what, brief.why, brief.next].filter(Boolean).join(" "))} (근거: ${brief.sources.map((source) => `<a href="${esc(source.url)}" rel="nofollow noopener noreferrer">${esc(source.title)}</a>, ${esc([source.publisher, source.license].filter(Boolean).join(" "))}`).join("; ")})</li>`);
  return `<h2>오늘의 이슈</h2><ul>${items.join("")}</ul>`;
}

function reportHtml(report: MarketReportBundle, previous: MarketReportBundle | undefined, items: MarketReportIndexItem[]): string {
  const state = report.summary.state;
  const groupRows = (rows: MarketReportRow[], kind: "sector" | "theme") => rows.slice(0, 11).map((row) => {
    const name = rowText(row, kind === "sector" ? "sector_display" : "theme");
    return [esc(rowText(row, "rank")), link(`/${kind === "sector" ? "sectors" : "themes"}/${encodeURIComponent(slugify(name))}`, name), esc(fixed(rowNumber(row, kind === "sector" ? "sector_score" : "theme_score"), 1)), esc(signedPct(rowNumber(row, "return_20d"))), esc(rowText(row, "leader")), esc(rowText(row, "leadership_quality"))];
  });
  return shell(`
    <p>${esc(report.displayDate)} 한국 보고일 · 미국장 ${esc(report.marketDate)} 종가 기준</p>
    <h1>${esc(report.displayDate)} 미국 시장 리포트: ${esc(rowText(state, "state"))}</h1>
    <p>시장 상태 ${esc(rowText(state, "state"))}, 위험 수준 ${esc(rowText(state, "risk_level"))}, VIX ${esc(fixed(rowNumber(state, "vix"), 1))}. ${esc(rowText(state, "interpretation", ""))}</p>
    ${commentaryHtml(report, previous, items)}
    ${issueBriefsHtml(report)}
    <h2>주요 지수</h2>${table(["지수", "종가", "1일", "20일", "차트 단계"], [...report.indices, ...report.risks].map((row) => [link(`/stocks/${encodeURIComponent(standardTicker(rowText(row, "ticker")))}`, rowText(row, "name")), esc(fixed(rowNumber(row, "close"))), esc(signedPct(rowNumber(row, "return_1d"))), esc(signedPct(rowNumber(row, "return_20d"))), esc(rowText(row, "chart_phase"))]))}
    <h2>섹터 순위</h2>${table(["순위", "섹터", "점수", "20일", "대장주", "흐름"], groupRows(report.sectors, "sector"))}
    <h2>테마 순위</h2>${table(["순위", "테마", "점수", "20일", "대장주", "흐름"], groupRows(report.themes, "theme"))}
    <h2>대장주와 차트 위치</h2>${table(["구분", "대장주", "20일", "60일", "차트 단계", "확인할 위험"], report.leaders.map((row) => [esc(rowText(row, "group_display")), link(`/stocks/${encodeURIComponent(standardTicker(rowText(row, "ticker")))}`, rowText(row, "company_ticker")), esc(signedPct(rowNumber(row, "return_20d"))), esc(signedPct(rowNumber(row, "return_60d"))), esc(rowText(row, "chart_phase")), esc(rowText(row, "risk_note"))]))}
    <h2>금리·물가·경기 지표</h2>${table(["지표", "최신값", "관측일", "의미"], report.macro.map((row) => [esc(rowText(row, "indicator")), esc(`${fixed(rowNumber(row, "value"))}${rowText(row, "unit", "")}`), esc(rowText(row, "observation_date")), esc(rowText(row, "interpretation"))]))}
    <h2>주요 뉴스와 가격 확인</h2><ul>${(report.newsClusters?.length ? report.newsClusters : report.news).map(newsItemHtml).join("")}</ul>
    <h2>공식 경제 발표 일정 (미 동부시간)</h2><ul>${[...report.todayEvents, ...report.upcomingEvents].map((row) => `<li>${esc(eventTimeText(row))} ${esc(rowText(row, "event"))} — ${esc(rowText(row, "interpretation"))}</li>`).join("") || `<li>${renderToString(<EmptyEvents report={report} />)}</li>`}</ul>
    <p>모든 자료는 일반적인 정보 제공 목적이며 특정 금융상품의 매수·매도를 권유하지 않습니다.</p>`);
}

function homeHtml(latest: MarketReportBundle | undefined): string {
  const nav = `<ul>${[["/market", "시장 리포트"], ["/trading", "매매 리포트"], ["/portfolio-report", "포트폴리오 리포트"], ["/stocks", "테마 및 섹터"], ["/calendar", "경제 발표 일정"], ["/tools", "투자 도구"], ["/guide", "가이드"]].map(([h, l]) => `<li>${link(h, l)}</li>`).join("")}</ul>`;
  const guides = `<h2>투자 가이드</h2><ul>${GUIDES.map((g) => `<li>${link(`/guide/${g.slug}`, g.title)} — ${esc(g.description)}</li>`).join("")}</ul>`;
  if (!latest) return shell(`<h1>오늘의 미국 시장</h1>${nav}${guides}`);
  const state = latest.summary.state;
  return shell(`<p>${esc(latest.displayDate)} 리포트 · 미국장 ${esc(latest.marketDate)} 종가 기준</p><h1>오늘의 미국 시장</h1>
    <p>시장 상태 ${esc(rowText(state, "state"))}, 위험 수준 ${esc(rowText(state, "risk_level"))}. ${esc(rowText(state, "interpretation", ""))}</p>
    <p>${link(`/market/${latest.displayDate}`, `${latest.displayDate} 리포트 전체 보기`)}</p>${nav}${guides}`);
}

function calendarHtml(latest: MarketReportBundle | undefined): string {
  const rows = latest ? [...latest.todayEvents.map((r) => ["해당 거래일", r] as const), ...latest.upcomingEvents.map((r) => ["예정", r] as const)] : [];
  return shell(`<h1>미국 경제 발표 일정</h1><p>${latest ? `${esc(latest.displayDate)} 리포트 기준 · ` : ""}시간은 미 동부시간이며 발표 기관 사정으로 바뀔 수 있습니다.</p>
    ${table(["구분", "미 동부시간", "발표", "해석 기준"], rows.map(([kind, r]) => [esc(kind), esc(eventTimeText(r)), esc(rowText(r, "event")), esc(rowText(r, "interpretation"))]))}${latest && !rows.length ? `<p>${renderToString(<EmptyEvents report={latest} />)}</p>` : ""}${renderToString(<PageNotes kind="calendar" />)}`);
}

/** /market: the latest report in full (the page readers land on), then links to the dated archive. */
function marketHubHtml(index: MarketReportIndex, latestHtml: string): string {
  const tabs = shell(`<nav aria-label="시장 리포트 종류">${link("/market", "Daily")} · ${link("/market/weekly", "Weekly")}</nav>`);
  return `${tabs}${latestHtml}${shell(`<h2>주간 정리</h2><ul>${WEEKLY_RECAPS.map((recap) => `<li>${link(`/market/weekly/${recap.week}`, recap.title)}</li>`).join("")}</ul><h2>지난 리포트</h2><ul>${index.reports.map((r) => `<li>${link(`/market/${r.displayDate}`, `${r.displayDate} 리포트`)} · 미국장 ${esc(r.marketDate)} · ${esc(r.state)} · 위험 ${esc(r.riskLevel)}</li>`).join("")}</ul>`)}`;
}

/** Static 404 page: the site's head and styles without the app script, so it never turns into home. */
function notFoundHtml(): string {
  const body = shell(`<h1>페이지를 찾을 수 없습니다</h1><p>주소가 바뀌었거나 없어진 페이지입니다. 아래에서 찾는 내용을 골라 주세요.</p><ul>${[["/", "홈"], ["/market", "오늘의 미국 시장 리포트"], ["/trading", "매매 리포트"], ["/stocks", "테마 및 섹터"], ["/tools", "투자 도구"], ["/guide", "투자 가이드"], ["/about", "사이트 소개"]].map(([h, l]) => `<li>${link(h, l)}</li>`).join("")}</ul>`);
  return template
    .replace(/<title>[\s\S]*?<\/title>/, "<title>페이지를 찾을 수 없습니다 — TM Reports</title>")
    .replace(/<meta name="robots" content="[^"]*" \/>/, `<meta name="robots" content="${robotsContent(true)}" />`)
    .replace(/\s*<link rel="canonical" href="[^"]*" \/>/, "")
    .replace(/<script type="module"[^>]*><\/script>\s*/g, "")
    .replace('<div id="root"></div>', `<div id="root">${body}</div>`);
}

// ---------- page writer
const template = SNAPSHOT_ONLY ? "" : readFileSync(path.join(OUT, "index.html"), "utf8");

interface PageOut { route: Route; body: string; meta?: { title: string; description: string; noindex?: boolean }; jsonLd?: object; lastmod?: string }

function htmlFor({ route, body, meta, jsonLd }: PageOut): string {
  const m = meta ?? routeMeta(route);
  const url = canonicalUrl(route);
  let html = template
    .replace(/<title>[\s\S]*?<\/title>/, `<title>${esc(m.title)}</title>`)
    .replace(/<meta\s+name="description"[\s\S]*?\/>/, `<meta name="description" content="${esc(m.description)}" />`)
    .replace(/<meta name="robots" content="[^"]*" \/>/, `<meta name="robots" content="${robotsContent(m.noindex)}" />`)
    .replace(/<meta property="og:title" content="[^"]*" \/>/, `<meta property="og:title" content="${esc(m.title)}" />`)
    .replace(/<meta\s+property="og:description"[\s\S]*?\/>/, `<meta property="og:description" content="${esc(m.description)}" />`)
    .replace(/<meta property="og:url" content="[^"]*" \/>/, `<meta property="og:url" content="${esc(url)}" />`)
    .replace(/<link rel="canonical" href="[^"]*" \/>/, `<link rel="canonical" href="${esc(url)}" />`)
    .replace('<div id="root"></div>', `<div id="root">${body}</div>`);
  if (jsonLd) html = html.replace("</head>", `<script type="application/ld+json">${JSON.stringify(jsonLd).replace(/</g, "\\u003c")}</script>\n  </head>`);
  return html;
}

function fileFor(route: Route): string {
  const p = pathOf(route);
  return p === "/" ? "index.html" : `${decodeURIComponent(p.slice(1))}.html`;
}

/** Renders one page with its own path, so section sidebars mark the current link. */
const renderAt = (route: Route, element: ReactElement) => { setServerPath(pathOf(route)); return renderToString(element); };

async function main() {
  const data = await loadReports();
  const builtAt = new Date().toISOString();
  const snapshot: SiteSnapshot | null = data ? buildSnapshot(data.index.reports, data.reports, builtAt) : null;
  if (snapshot) {
    write("data/site/snapshot.json", JSON.stringify(snapshot));
    console.log(`[site] snapshot: ${snapshot.reports.length} reports, ${snapshot.instruments.length} instruments, ${snapshot.groups.length} sectors/themes`);
  }
  const news: NewsDigest | null = data ? buildNewsDigest(data.reports, builtAt) : null;
  if (news) {
    write("data/site/news.json", JSON.stringify(news));
    console.log(`[site] news flow: ${news.items.length} items from ${news.reports.length} reports`);
  }
  if (SNAPSHOT_ONLY) return;
  if (snapshot) primeSiteSnapshot(snapshot);
  if (news) primeNewsDigest(news);

  const latest = data?.reports[0];
  const today = latest?.displayDate;
  const pages: PageOut[] = [
    { route: { page: "home" }, body: homeHtml(latest), lastmod: today },
    { route: { page: "calendar" }, body: calendarHtml(latest), lastmod: today },
    { route: { page: "trading" }, body: shell(`<h1>매매 리포트</h1><p>${esc(routeMeta({ page: "trading" }).description)}</p><p>${link("/market", "시장 리포트 보기")}</p>${renderToString(<PageNotes kind="trading" />)}`), lastmod: today },
    { route: { page: "tools" }, body: renderAt({ page: "tools" }, <ToolsPage />) },
    ...(["dca", "dividend", "fx-return"] as CalculatorKind[]).map((kind) => ({ route: { page: "calculator", kind } as Route, body: renderAt({ page: "calculator", kind } as Route, <CalculatorPage kind={kind} />) })),
    { route: { page: "vr" }, body: shell(`<h1>라오어 VR 적립식</h1><p>${esc(routeMeta({ page: "vr" }).description)}</p><p>${link("/guide/vr-method", "VR 적립식의 원리 알아보기")}</p>${renderToString(<PageNotes kind="vr" />)}`) },
    { route: { page: "portfolio" }, body: shell(`<h1>포트폴리오 리포트 · C1</h1><p>${esc(routeMeta({ page: "portfolio" }).description)}</p><p>${link("/guide/strategy-mock-portfolio", "장기 매매법 이해하기")}</p>${renderToString(<PageNotes kind="portfolio" />)}`) },
    { route: { page: "guides" }, body: renderAt({ page: "guides" }, <GuideIndexPage />) },
    { route: { page: "weekly" }, body: renderAt({ page: "weekly" }, <WeeklyIndexPage />), lastmod: WEEKLY_RECAPS[0]?.updated },
    ...WEEKLY_RECAPS.map((recap) => {
      const route: Route = { page: "weekly", week: recap.week };
      return {
        route, body: renderAt(route, <WeeklyPage week={recap.week} />), lastmod: recap.updated,
        meta: routeMeta(route, { title: recap.title, description: recap.description }),
        jsonLd: { "@context": "https://schema.org", "@type": "Article", headline: recap.title, description: recap.description, dateModified: recap.updated, inLanguage: "ko", mainEntityOfPage: canonicalUrl(route), author: { "@type": "Person", name: "TM (Trade technical Manager)", url: `${SITE_ORIGIN}/about` }, publisher: { "@type": "Organization", name: "TM Reports" } },
      };
    }),
    { route: { page: "glossary" }, body: renderAt({ page: "glossary" }, <GlossaryPage />), jsonLd: { "@context": "https://schema.org", "@type": "DefinedTermSet", name: "투자 용어사전", hasDefinedTerm: GLOSSARY.map((t) => ({ "@type": "DefinedTerm", name: t.term, description: t.definition })) } },
    ...GUIDES.map((guide) => ({
      route: { page: "guide", slug: guide.slug } as Route, body: renderAt({ page: "guide", slug: guide.slug } as Route, <GuidePage slug={guide.slug} />), lastmod: guide.updated,
      meta: routeMeta({ page: "guide", slug: guide.slug }, { title: guide.title, description: guide.description }),
      jsonLd: { "@context": "https://schema.org", "@type": "Article", headline: guide.title, description: guide.description, dateModified: guide.updated, inLanguage: "ko", mainEntityOfPage: `${SITE_ORIGIN}/guide/${guide.slug}`, author: { "@type": "Person", name: "TM (Trade technical Manager)", url: `${SITE_ORIGIN}/about` }, publisher: { "@type": "Organization", name: "TM Reports" } },
    })),
    ...(["about", "privacy", "terms", "contact"] as const).map((kind) => ({ route: { page: "info", kind } as Route, body: renderAt({ page: "info", kind } as Route, <SiteInfoPage kind={kind} />) })),
  ];
  if (data && snapshot) {
    pages.push({ route: { page: "market" }, body: marketHubHtml(data.index, reportHtml(data.reports[0], data.reports[1], data.index.reports)), lastmod: today });
    const byDate = new Map(data.reports.map((report) => [report.displayDate, report]));
    const previousOf = (displayDate: string) => {
      const item = previousSessionReport(data.index.reports, displayDate);
      return item ? byDate.get(item.displayDate) : undefined;
    };
    for (const report of data.reports) {
      const route: Route = { page: "market", date: report.displayDate };
      const state = report.summary.state;
      pages.push({
        route, body: reportHtml(report, previousOf(report.displayDate), data.index.reports), lastmod: report.displayDate,
        meta: routeMeta(route, { description: `${report.displayDate} 미국 시장: ${rowText(state, "state")}, 위험 수준 ${rowText(state, "risk_level")}. ${rowText(state, "interpretation", "")}`.slice(0, 160) }),
        jsonLd: { "@context": "https://schema.org", "@type": "Article", headline: `${report.displayDate} 미국 시장 리포트`, inLanguage: "ko", mainEntityOfPage: canonicalUrl(route), publisher: { "@type": "Organization", name: "TM Reports" } },
      });
    }
    pages.push({ route: { page: "stocks" }, body: renderAt({ page: "stocks" }, <StocksPage />), lastmod: today });
    for (const item of snapshot.instruments) {
      const route: Route = { page: "stock", ticker: item.ticker };
      pages.push({ route, body: renderAt(route, <StockPage ticker={item.ticker} />), lastmod: item.leaderships[0]?.date ?? item.quotes[0]?.date,
        meta: routeMeta(route, { name: item.name !== item.ticker ? item.name : undefined, description: instrumentSummary(item, snapshot).slice(0, 160) }) });
    }
    for (const group of snapshot.groups) {
      const route: Route = { page: group.kind, slug: group.slug };
      pages.push({ route, body: renderAt(route, <GroupPage kind={group.kind} slug={group.slug} />), lastmod: group.history[0]?.date,
        meta: routeMeta(route, { name: group.name, description: groupSummary(group, snapshot).slice(0, 160) }) });
    }
  }

  for (const page of pages) write(fileFor(page.route), htmlFor(page));
  write("404.html", notFoundHtml());

  const urls = pages.filter((page) => !(page.meta ?? routeMeta(page.route)).noindex).map((page) =>
    `  <url><loc>${esc(canonicalUrl(page.route))}</loc>${page.lastmod ? `<lastmod>${esc(page.lastmod)}</lastmod>` : ""}</url>`);
  write("sitemap.xml", `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.join("\n")}\n</urlset>\n`);
  console.log(`[site] wrote ${pages.length} pages and sitemap.xml (${urls.length} urls) to ${OUT}`);
}

main().catch((error) => { console.error(error); process.exit(1); });
