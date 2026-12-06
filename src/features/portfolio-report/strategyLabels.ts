/**
 * Display text for the strategy's own classification codes. The strategy assigns a sector or
 * theme from how a stock moves with the sector/theme ETFs (point in time); a stock that moves
 * with none of them closely enough is stored as `Unknown::<ticker>` / `Unmapped::<ticker>` and
 * forms its own diversification group. The stored codes are what the strategy uses and stay as
 * they are; only their text on screen changes.
 */
export const UNCLASSIFIED_SECTOR = "섹터 미분류";
export const UNCLASSIFIED_THEME = "테마 미분류";
export const UNCLASSIFIED_HELP = "어떤 섹터·테마 ETF와도 움직임이 뚜렷하게 같지 않아(상관 기준 미달) 전략이 분류하지 않은 종목입니다. 분산 한도는 이 종목 하나를 별도 묶음으로 보고 적용합니다.";

export function sectorText(value: string | null | undefined): string {
  const text = String(value ?? "");
  return text.startsWith("Unknown::") || text === "Unknown" ? UNCLASSIFIED_SECTOR : text;
}

export function themeText(value: string | null | undefined): string {
  const text = String(value ?? "");
  return text.startsWith("Unmapped::") ? UNCLASSIFIED_THEME : text;
}

export function isUnclassified(value: string | null | undefined): boolean {
  return sectorText(value) === UNCLASSIFIED_SECTOR || themeText(value) === UNCLASSIFIED_THEME;
}
