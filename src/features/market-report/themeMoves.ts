import type { MarketReportBundle } from "../../api/marketReports";
import { number, pct, text } from "./reportFormat";

/** Same label the pipeline writes when no collected article mentions the moving theme. */
export const UNEXPLAINED = "원인 미확인";

export interface ThemeMove {
  theme: string;
  /** "사이버보안 5일 +8.3% · S&P 500 대비 +5.6%p" */
  summary: string;
  explained: boolean;
  newsCount: number;
  headline: string;
  url: string;
}

function relativeText(value: number | null): string {
  if (value === null) return "—";
  const sign = value > 0 ? "+" : value < 0 ? "−" : "";
  return `${sign}${Math.abs(value * 100).toFixed(1)}%p`;
}

/**
 * Themes that moved far from the S&P 500 (pipeline: 1-day gap ≥ 2%p or 5-day relative ≥ 5%p),
 * with the related article when the news search found one. Reports built before 2026-12 have none.
 */
export function themeMoves(report: MarketReportBundle): ThemeMove[] {
  return report.themes.flatMap((row) => {
    const window = text(row, "move_window", "");
    if (!window) return [];
    const theme = text(row, "theme");
    const headline = text(row, "move_headline", "");
    const url = text(row, "move_url", "");
    return [{
      theme,
      summary: `${theme} ${window} ${pct(number(row, "move_return"))} · S&P 500 대비 ${relativeText(number(row, "move_relative"))}`,
      // Only http(s) links are rendered; anything else is shown as unexplained.
      explained: text(row, "move_cause", "") !== UNEXPLAINED && Boolean(headline) && /^https?:\/\//.test(url),
      newsCount: number(row, "move_news_count") ?? 0,
      headline,
      url,
    }];
  });
}
