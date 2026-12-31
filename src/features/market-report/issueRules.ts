/**
 * 오늘의 이슈: the report's main news topics as picture cards. The pictures are fixed per topic
 * (public/issues); every word and number on them comes from the report shown, so nothing on a
 * card is drawn into the image. Sentences come from the report's checked briefs (issue_checks.py). No dates are converted: they are only compared or re-punctuated.
 */
import type { IssueBrief, MarketReportBundle, MarketReportRow } from "../../api/marketReports";
import { cleanHeadline, topicLabel, TOPIC_THEME } from "../news/newsDigest";
import { koreanDate, number, pct, signedChange, text } from "./reportFormat";
import { rateIsSameSession } from "./summaryRules";

export type IssueTone = "up" | "down" | "flat";
export interface IssueFigure { value: string; label: string; tone: IssueTone }
export interface IssueArticle { title: string; source: string; url: string; license?: string }
export interface IssueCard {
  topic: string;
  label: string;
  image: string;
  /** Says what happened: the brief's headline, or the event and the move of the report's figure. */
  title: string;
  figure: IssueFigure | null;
  rows: Array<[label: string, value: string]>;
  /** What happened, why and what follows, as far as the sources say it. */
  facts: Array<[label: string, sentence: string]>;
  /** True when the sentences are put into Korean from the listed sources. */
  written: boolean;
  interpretation: string;
  articles: IssueArticle[];
}

export const ISSUE_CARD_LIMIT = 3;
const PICTURES_PER_TOPIC = 2;
/** Events come first: they are what moved the day even when fewer articles cover them. */
const GENERAL_TOPIC = "시장 일반";
const EVENT_TOPICS = new Set(["전쟁·분쟁", "관세·무역"]);
/** The pipeline's label for the large news agencies (news_source_tier). */
const MAJOR_SOURCE = "주요 금융매체";

const PICTURES: Record<string, string> = {
  "전쟁·분쟁": "conflict", "관세·무역": "trade", "시장 일반": "general", "물가·금리": "inflation", "연준·금리": "fed",
  "고용": "jobs", "원유": "oil", "AI·반도체": "chip", "사이버보안": "cyber", "데이터센터": "datacenter", "우주·위성": "space",
  "원전·전력망": "power", "로봇·자동화": "robot", "바이오테크": "bio", "지정학·방산": "defense", "금융·보험": "finance", "기업실적": "earnings",
};

const PLACES: Array<[RegExp, string]> = [
  [/\bcuban?\b/i, "쿠바"], [/\biran(?:ian)?\b|\bhormuz\b/i, "이란"], [/\bisraeli?\b|\bgaza\b/i, "이스라엘"],
  [/\bukrain(?:e|ian)\b/i, "우크라이나"], [/\brussian?\b/i, "러시아"], [/\bchin(?:a|ese)\b/i, "중국"],
  [/\btaiwan(?:ese)?\b/i, "대만"], [/\bvenezuelan?\b/i, "베네수엘라"], [/\bnorth korean?\b/i, "북한"],
  [/\bhouthis?\b|\byemen\b|\bred sea\b/i, "홍해"], [/\blebanon\b|\bhezbollah\b/i, "레바논"], [/\bsyrian?\b/i, "시리아"],
  [/\bindian?\b/i, "인도"], [/\bpakistani?\b/i, "파키스탄"], [/\bmexic(?:o|an)\b/i, "멕시코"], [/\bcanad(?:a|ian)\b/i, "캐나다"],
];
const ACTIONS: Array<[RegExp, string]> = [
  [/\bceasefire\b|\btruce\b/i, "휴전"], [/\binva(?:sion|des?|ded)\b/i, "침공"], [/\bblockade\b/i, "봉쇄"],
  // A bare "strikes" is also a deal struck or a walkout, so it needs a target or a weapon.
  [/\bstrikes? on (?!mon|tue|wed|thu|fri|sat|sun|pay|wage)|\b(?:air|military|missile|drone)[ -]?strikes?\b|\battack(?:s|ed|ing)?\b/i, "공격"],
  [/\btrade war\b|\btariff war\b/i, "무역 갈등"], [/\bsanctions?\b|\bembargo\b/i, "제재"],
  [/\btariffs?\b/i, "관세"], [/\bwar\b/i, "전쟁"], [/\btensions?\b/i, "긴장"],
];

/** "war" and "attack" in another sense, cut before the event words are read (as in news_classification.py). */
const FIGURATIVE = /\b(?:price|bidding|chip|streaming) wars?\b|\bwar chests?\b|\b(?:heart|cyber)[ -]?attacks?\b/gi;

/**
 * "쿠바 공격" when a headline names exactly one place and an event, otherwise "": with two
 * places the words alone cannot tell which one the event belongs to.
 */
export function eventWord(headline: string): string {
  const literal = headline.replace(FIGURATIVE, " ");
  const places = PLACES.filter(([pattern]) => pattern.test(literal));
  const action = ACTIONS.find(([pattern]) => pattern.test(literal));
  return places.length === 1 && action ? `${places[0][1]} ${action[1]}` : "";
}

const toneOf = (value: number | null): IssueTone => (value === null || value === 0 ? "flat" : value > 0 ? "up" : "down");
const byTicker = (rows: MarketReportRow[] | undefined, ticker: string) => rows?.find((row) => text(row, "ticker", "") === ticker);
const macro = (report: MarketReportBundle, series: string) => report.macro.find((row) => text(row, "series", "") === series);
const byChange = (change: number | null, up: string, flat: string, down: string) => (change === null ? "" : change > 0 ? up : change < 0 ? down : flat);
const priceFigure = (value: number | null, label: string): IssueFigure | null => (value === null ? null : { value: pct(value), label, tone: toneOf(value) });

interface Reading { title: string; figure: IssueFigure | null; rows: Array<[string, number | string | null]> }

const day = (report: MarketReportBundle, list: "indices" | "risks", ticker: string) => number(byTicker(report[list], ticker), "return_1d");
const indexRows = (report: MarketReportBundle): Reading["rows"] => [["S&P 500 1일", day(report, "indices", "^GSPC")], ["나스닥100 1일", day(report, "indices", "^NDX")]];
const shelterRows = (report: MarketReportBundle): Reading["rows"] => [["WTI 원유 1일", day(report, "risks", "CL=F")], ["금 1일", day(report, "risks", "GC=F")], ["VIX 1일", day(report, "risks", "^VIX")]];

function againstMarket(value: number | null, market: number | null): string {
  if (value === null || market === null) return "";
  // Compared as printed, so "+0.7% against +0.7%" never reads as stronger.
  const gap = Number((value * 100).toFixed(1)) - Number((market * 100).toFixed(1));
  return byChange(gap, "시장보다 강한 흐름", "시장과 비슷한 흐름", "시장보다 약한 흐름");
}

const named = (name: string, reading: string) => (reading ? `${name}, ${reading}` : "");

function themeReading(report: MarketReportBundle, theme: string): Reading {
  const row = report.themes.find((item) => text(item, "theme", "") === theme);
  const value = number(row, "return_1d");
  const [spx, ndx] = indexRows(report);
  return {
    title: named(theme, againstMarket(value, day(report, "indices", "^GSPC"))),
    figure: priceFigure(value, `${theme} 테마 1일`),
    rows: [spx, ["20일 시장 대비", number(row, "relative_20d")], ndx, ["대장주", text(row, "leader", "") || null]],
  };
}

function rateReading(report: MarketReportBundle): Reading {
  const ten = macro(report, "DGS10");
  const value = number(ten, "value");
  const change = number(ten, "change");
  const sameDay = rateIsSameSession(report);
  const two = number(macro(report, "DGS2"), "value");
  return {
    title: `미국 10년물 금리${sameDay ? byChange(change, " 상승", " 제자리", " 하락") : ""}`,
    figure: value === null ? null : {
      value: `${value.toFixed(2)}%`,
      label: sameDay ? "미국 10년물 금리" : `미국 10년물 금리 (${koreanDate(text(ten, "observation_date", ""))})`,
      tone: sameDay ? toneOf(change) : "flat",
    },
    rows: [["10년물 변화", change === null ? null : signedChange(change, "%p")], ["2년물 금리", two === null ? null : `${two.toFixed(2)}%`], ...indexRows(report)],
  };
}

/** Monthly series: the label carries the month the figure covers. */
function monthlyReading(report: MarketReportBundle, series: string, name: string, words: [string, string, string]): Reading {
  const row = macro(report, series);
  const value = number(row, "value");
  const change = number(row, "change");
  const month = Number(text(row, "observation_date", "").slice(5, 7));
  return {
    title: byChange(change, ...words) || name,
    figure: value === null ? null : { value: `${value.toFixed(1)}%`, label: month ? `${name} (${month}월분)` : name, tone: toneOf(change) },
    rows: [["직전 대비", change === null ? null : signedChange(change, "%p")], ...indexRows(report)],
  };
}

function oilReading(report: MarketReportBundle): Reading {
  const row = byTicker(report.risks, "CL=F");
  const value = number(row, "return_1d");
  const close = number(row, "close");
  const energy = report.sectors.find((item) => text(item, "sector", "") === "Energy");
  return {
    title: byChange(value, "국제유가 상승", "국제유가 제자리", "국제유가 하락"),
    figure: priceFigure(value, "WTI 원유 1일"),
    rows: [["WTI", close === null ? null : `${close.toFixed(2)}달러`], ["에너지 업종 1일", number(energy, "return_1d")], ...indexRows(report)],
  };
}

function financeReading(report: MarketReportBundle): Reading {
  const value = number(report.sectors.find((item) => text(item, "sector", "") === "Financials"), "return_1d");
  return { title: named("금융주", againstMarket(value, day(report, "indices", "^GSPC"))), figure: priceFigure(value, "금융 업종 1일"), rows: indexRows(report) };
}

function marketReading(report: MarketReportBundle, topic: string, headline: string): Reading {
  const [spx, ndx] = indexRows(report);
  const value = spx[1] as number | null;
  const event = eventWord(headline) || (EVENT_TOPICS.has(topic) ? `${topic} 보도` : "");
  const move = byChange(value, "S&P 500 상승", "S&P 500 제자리", "S&P 500 하락");
  return {
    title: event && move ? `${event} 속 ${move}` : event || move,
    figure: priceFigure(value, "S&P 500 1일"),
    rows: [...shelterRows(report), ndx],
  };
}

function reading(report: MarketReportBundle, topic: string, headline: string): Reading {
  if (TOPIC_THEME[topic]) return themeReading(report, TOPIC_THEME[topic]);
  switch (topic) {
    case "연준·금리": return rateReading(report);
    case "물가·금리": return monthlyReading(report, "CPIAUCSL", "소비자물가 전년 대비", ["소비자물가 오름폭 확대", "소비자물가 오름폭 제자리", "소비자물가 오름폭 축소"]);
    case "고용": return monthlyReading(report, "UNRATE", "실업률", ["실업률 상승", "실업률 제자리", "실업률 하락"]);
    case "원유": return oilReading(report);
    case "금융·보험": return financeReading(report);
    default: return marketReading(report, topic, headline);
  }
}

const safeUrl = (url: string) => (/^https?:\/\//i.test(url) ? url : "");

function articles(report: MarketReportBundle, cluster: MarketReportRow): IssueArticle[] {
  const own = report.news.filter((row) => text(row, "topic", "") === text(cluster, "topic", ""));
  if (!own.length) return [{ title: cleanHeadline(text(cluster, "headline", ""), text(cluster, "sources", "")), source: text(cluster, "sources", ""), url: safeUrl(text(cluster, "url", "")) }];
  return own.map((row) => ({ title: cleanHeadline(text(row, "title", ""), text(row, "source", "")), source: text(row, "source", ""), url: safeUrl(text(row, "url", "")) }));
}

const topicOf = (cluster: MarketReportRow) => text(cluster, "topic", GENERAL_TOPIC);
const headlineOf = (cluster: MarketReportRow) => cleanHeadline(text(cluster, "headline", ""), text(cluster, "sources", ""));

/**
 * General market news led by a named event ("Cuba attack") is event news too: older reports filed
 * it there. An event topic without a named event or a major source is not put first.
 */
function eventTopic(cluster: MarketReportRow): string | null {
  const topic = topicOf(cluster);
  const word = eventWord(headlineOf(cluster));
  if (EVENT_TOPICS.has(topic)) return word || text(cluster, "source_tier", "") === MAJOR_SOURCE ? topic : null;
  if (topic !== GENERAL_TOPIC || !word) return null;
  return /관세|제재|무역/.test(word) ? "관세·무역" : "전쟁·분쟁";
}

/** The two pictures of a topic alternate with the report's day number, so a repeated topic varies. */
function picture(topic: string, displayDate: string): string {
  const variant = (Number(displayDate.slice(8, 10)) % PICTURES_PER_TOPIC) + 1;
  return `/issues/${PICTURES[topic] ?? PICTURES[GENERAL_TOPIC]}-${variant}.webp`;
}

const printed = (rows: Reading["rows"]) =>
  rows.flatMap(([label, value]): Array<[string, string]> => (value === null ? [] : [[label, typeof value === "number" ? pct(value) : value]]));
const said = (facts: Array<[string, string]>) => facts.filter(([, sentence]) => sentence);

/** A card from the news list alone: the title is read from the report's figures. */
function clusterCard(report: MarketReportBundle, cluster: MarketReportRow): IssueCard {
  const topic = topicOf(cluster);
  const headline = headlineOf(cluster);
  const { title, figure, rows } = reading(report, topic, headline);
  return {
    topic, figure, title: title || topicLabel(topic), label: topicLabel(topic), written: false,
    image: picture(eventTopic(cluster) ?? topic, report.displayDate),
    rows: printed(rows), facts: said([["기사", headline]]),
    interpretation: text(cluster, "interpretation", ""),
    articles: articles(report, cluster),
  };
}

/** A card whose sentences say who did what and why, with the sources they were put into Korean from. */
function briefCard(report: MarketReportBundle, brief: IssueBrief): IssueCard {
  const { figure, rows } = reading(report, brief.topic, "");
  const sources = brief.sources.map((source) => ({ title: source.title, source: source.publisher, url: safeUrl(source.url), license: source.license }));
  const listed = new Set(sources.map((source) => source.url));
  const own = report.news.some((row) => topicOf(row) === brief.topic) ? articles(report, { topic: brief.topic }) : [];
  return {
    topic: brief.topic, figure, title: brief.headline, label: topicLabel(brief.topic), written: true,
    image: picture(brief.topic, report.displayDate),
    rows: printed(rows), facts: said([["무슨 일", brief.what], ["왜", brief.why], ["다음", brief.next]]),
    interpretation: "",
    articles: [...sources, ...own.filter((article) => !listed.has(article.url))],
  };
}

/** The report's topic clusters; a report from before clusters existed uses each topic's first article. */
function topicClusters(report: MarketReportBundle): MarketReportRow[] {
  const clusters = (report.newsClusters ?? []).filter((row) => text(row, "headline", ""));
  if (clusters.length) return clusters;
  const first = new Map<string, MarketReportRow>();
  for (const row of report.news) {
    if (text(row, "title", "") && !first.has(topicOf(row))) first.set(topicOf(row), { ...row, headline: text(row, "title"), sources: text(row, "source", "") });
  }
  return [...first.values()];
}

/** The written briefs first, then the topics they do not cover; one card per event topic. */
export function issueCards(report: MarketReportBundle, limit = ISSUE_CARD_LIMIT): IssueCard[] {
  const briefs = report.issueBriefs ?? [];
  const covered = new Set(briefs.map((brief) => brief.topic));
  const clusters = topicClusters(report).filter((row) => !covered.has(topicOf(row)) && !covered.has(eventTopic(row) ?? ""));
  const ordered = [...clusters.filter(eventTopic), ...clusters.filter((row) => !eventTopic(row))];
  return [...briefs.map((brief) => briefCard(report, brief)), ...ordered.map((row) => clusterCard(report, row))].slice(0, limit);
}
