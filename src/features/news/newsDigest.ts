/**
 * News flow: the news clusters of the latest reports, gathered by topic with the price check the
 * report made on the same day. Built once by the prerender (scripts/site/buildSite.tsx) into
 * /data/site/news.json, so the page costs no Worker or R2 requests.
 *
 * Dates are the reports' own displayDate/marketDate strings; nothing here converts dates.
 */
import type { MarketReportBundle, MarketReportRow } from "../../api/marketReports";
import { slugify } from "../../app/routes";
import { REFLECTION_TERMS } from "../../lib/marketTerms";
import { themeSectorKeys } from "../market-report/themeLinks";

export const NEWS_PATH = "/data/site/news.json";
/** How many of the latest reports the news flow covers (about one month of trading days). */
export const NEWS_REPORT_LIMIT = 20;

export const CONFIRMATIONS = ["주가 반영", "일부 반영", "미반영", "지수 반응"] as const;
export type Confirmation = (typeof CONFIRMATIONS)[number] | "확인 불가";

/** What each result means (the pipeline's rule in us_market_html_report.py). */
export const CONFIRMATION_HELP: Record<Confirmation, string> = {
  "주가 반영": "관련 테마가 그날 오르고 S&P 500 대비 20일 수익률도 플러스",
  "일부 반영": "당일 상승과 20일 상대 강세 중 하나만 충족",
  "미반영": "관련 테마가 당일 하락했고 S&P 500 대비 20일 수익률도 마이너스",
  "지수 반응": "연결된 테마가 없어 S&P 500·나스닥100의 당일 등락만 표시",
  "확인 불가": "가격 자료가 없어 확인하지 못함",
};

/** News topic → theme page, the same pairs the pipeline uses for its price check. */
export const TOPIC_THEME: Record<string, string> = {
  "AI·반도체": "AI 반도체",
  "사이버보안": "사이버보안",
  "우주·위성": "우주·위성",
  "원전·전력망": "원전·전력망",
  "데이터센터": "데이터센터",
  "로봇·자동화": "로봇·자동화",
  "바이오테크": "바이오테크",
  "지정학·방산": "방산",
};

export interface NewsItem {
  date: string;
  marketDate: string;
  topic: string;
  headline: string;
  url: string;
  sources: string;
  tone: string;
  interpretation: string;
  confirmation: Confirmation;
  /** The measured part after the label, e.g. "AI 반도체 1일 -3.4%, 20일 상대 -5.9%". */
  priceNote: string;
  itemCount: number;
}

export interface NewsDigest {
  schemaVersion: 1;
  builtAt: string;
  reports: Array<{ displayDate: string; marketDate: string }>;
  items: NewsItem[];
}

/**
 * A news group is a theme when its topic has a theme in the report (same name as the theme
 * ranking), otherwise a market issue (rates, jobs, oil, earnings...) that no theme measures.
 */
export type NewsGroupKind = "theme" | "issue";
export const NEWS_GROUP_TITLES: Record<NewsGroupKind, string> = { theme: "테마", issue: "시장 이슈" };

/** The pipeline's news topic shown under its report theme name ("AI·반도체" → "AI 반도체"). */
export const topicLabel = (topic: string): string => TOPIC_THEME[topic] ?? topic;

export interface NewsTopic {
  /** Display name: the theme name for theme groups, the topic otherwise. */
  topic: string;
  kind: NewsGroupKind;
  slug: string;
  theme?: string;
  items: NewsItem[];
  counts: Record<Confirmation, number>;
}

const text = (row: MarketReportRow, key: string): string => {
  const value = row[key];
  return value === null || value === undefined ? "" : String(value).trim();
};

export function parseConfirmation(value: string): { confirmation: Confirmation; priceNote: string } {
  const [label, ...rest] = value.split(":");
  // Reports loaded through the site carry display terms; raw pipeline labels are mapped the same way.
  const term = REFLECTION_TERMS[label.trim()] ?? label.trim();
  return (CONFIRMATIONS as readonly string[]).includes(term)
    ? { confirmation: term as Confirmation, priceNote: rest.join(":").trim() }
    : { confirmation: "확인 불가", priceNote: "" };
}

/** Google News titles end with " - Source"; drop it when the source is already listed. */
export function cleanHeadline(headline: string, sources: string): string {
  const match = /^(.*\S)\s+-\s+([^-]{1,80})$/.exec(headline);
  return match && sources.includes(match[2].trim()) ? match[1] : headline;
}

const safeUrl = (url: string) => (/^https?:\/\//i.test(url) ? url : "");

/** Reports must be newest first (the order of reportsAvailableForKoreaDate). */
export function buildNewsDigest(reports: MarketReportBundle[], builtAt: string, limit = NEWS_REPORT_LIMIT): NewsDigest {
  const covered = reports.slice(0, limit);
  const items: NewsItem[] = [];
  for (const report of covered) {
    for (const row of report.newsClusters ?? []) {
      const headline = text(row, "headline");
      if (!headline) continue;
      const sources = text(row, "sources");
      items.push({
        date: report.displayDate,
        marketDate: report.marketDate,
        topic: text(row, "topic") || "시장 일반",
        headline: cleanHeadline(headline, sources),
        url: safeUrl(text(row, "url")),
        sources,
        tone: text(row, "tone"),
        interpretation: text(row, "interpretation"),
        ...parseConfirmation(text(row, "price_confirmation")),
        itemCount: Number(row.item_count) || 1,
      });
    }
  }
  return {
    schemaVersion: 1,
    builtAt,
    reports: covered.map(({ displayDate, marketDate }) => ({ displayDate, marketDate })),
    items,
  };
}

const emptyCounts = (): Record<Confirmation, number> => ({ "주가 반영": 0, "일부 반영": 0, "미반영": 0, "지수 반응": 0, "확인 불가": 0 });

/** Groups with the most news first; items keep the digest order (newest report first). */
export function groupByTopic(items: NewsItem[]): NewsTopic[] {
  const topics = new Map<string, NewsTopic>();
  for (const item of items) {
    let topic = topics.get(item.topic);
    if (!topic) {
      const theme = TOPIC_THEME[item.topic];
      const label = topicLabel(item.topic);
      topic = { topic: label, kind: theme ? "theme" : "issue", slug: slugify(label), theme, items: [], counts: emptyCounts() };
      topics.set(item.topic, topic);
    }
    topic.items.push(item);
    topic.counts[item.confirmation] += 1;
  }
  return [...topics.values()].sort((a, b) => b.items.length - a.items.length || a.topic.localeCompare(b.topic, "ko"));
}

/** News whose topic is tied to the given theme name (for theme pages). */
/** Non-theme topics that belong to one GICS sector (the pipeline's English sector keys). */
export const TOPIC_SECTORS: Record<string, string[]> = { "원유": ["Energy"], "금융·보험": ["Financials"] };

/**
 * Sectors a topic's news belongs to: a theme's news goes to the sectors holding at least a third
 * of its members (the market report's 관련 섹터 rule); oil and finance news to their own sector.
 */
export function topicSectorKeys(topic: NewsTopic): string[] {
  return topic.theme ? themeSectorKeys(topic.theme) : TOPIC_SECTORS[topic.topic] ?? [];
}

/** Sector key → its news, newest report first, each article once. */
export function sectorNews(topics: readonly NewsTopic[]): Map<string, NewsItem[]> {
  const bySector = new Map<string, NewsItem[]>();
  for (const topic of topics) {
    for (const key of topicSectorKeys(topic)) bySector.set(key, [...(bySector.get(key) ?? []), ...topic.items]);
  }
  return new Map([...bySector].map(([key, items]) => {
    const seen = new Set<string>();
    const unique = items.filter((item) => {
      const id = `${item.date}|${item.url || item.headline}`;
      return seen.has(id) ? false : (seen.add(id), true);
    });
    return [key, unique.sort((a, b) => b.date.localeCompare(a.date))];
  }));
}

/** A list of items as one card's worth of news (counts per price reaction). */
export function topicOf(name: string, slug: string, items: NewsItem[], kind: NewsGroupKind = "theme"): NewsTopic {
  const counts = emptyCounts();
  for (const item of items) counts[item.confirmation] += 1;
  return { topic: name, kind, slug, items, counts };
}

/** Market-wide issue news (rates, inflation, jobs, earnings) from reports up to `displayDate`. */
export function issueTopics(digest: NewsDigest | null, displayDate: string): NewsTopic[] {
  if (!digest) return [];
  return groupByTopic(digest.items.filter((item) => item.date <= displayDate)).filter((topic) => topic.kind === "issue");
}

export function newsForTheme(digest: NewsDigest | null, theme: string): NewsItem[] {
  return (digest?.items ?? []).filter((item) => TOPIC_THEME[item.topic] === theme);
}

/** "2026-11-20" → "2026.11.20" (string only, no time zone involved). */
export function dotDate(value: string): string {
  return /^\d{4}-\d{2}-\d{2}/.test(value) ? value.slice(0, 10).replace(/-/g, ".") : value;
}

let primed: NewsDigest | null = null;
let pending: Promise<NewsDigest> | null = null;

/** Prerender hook: the digest is available synchronously for server rendering. */
export function primeNewsDigest(digest: NewsDigest): void {
  primed = digest;
  pending = Promise.resolve(digest);
}

export function peekNewsDigest(): NewsDigest | null { return primed; }

export function loadNewsDigest(fetcher: typeof fetch = fetch): Promise<NewsDigest> {
  pending ??= fetcher(NEWS_PATH, { headers: { accept: "application/json" } })
    .then(async (response) => {
      if (!response.ok) throw new Error(`뉴스 자료를 불러오지 못했습니다 (${response.status}).`);
      const value = await response.json() as NewsDigest;
      if (value.schemaVersion !== 1 || !Array.isArray(value.items)) throw new Error("지원하지 않는 뉴스 자료 형식입니다.");
      primed = value;
      return value;
    })
    .catch((error: unknown) => { pending = null; throw error; });
  return pending;
}
