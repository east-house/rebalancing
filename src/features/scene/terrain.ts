import type { ClosePoint } from "../../api/marketData";

/** US sessions in the picture: about one year. */
export const TERRAIN_SESSIONS = 252;
const AVERAGE_SESSIONS = 200;
export interface TerrainPoint { date: string; close: number; x: number; y: number }
export interface Terrain {
  points: TerrainPoint[];
  peak: TerrainPoint;
  last: TerrainPoint;
  /** Latest 200-session average (the water level); null when the history is too short. */
  average: { value: number; y: number } | null;
}

/**
 * One year of closes as a ridge: x and y are percent of the picture (y grows downwards).
 * Sessions after the report's own market date are left out, so the picture never shows more than the report.
 */
export function buildTerrain(prices: readonly ClosePoint[], marketDate: string): Terrain | null {
  const known = prices.filter((point) => point.date <= marketDate);
  const shown = known.slice(-TERRAIN_SESSIONS);
  if (shown.length < 2) return null;
  const window = known.slice(-AVERAGE_SESSIONS);
  const average = window.length === AVERAGE_SESSIONS ? window.reduce((sum, point) => sum + point.close, 0) / AVERAGE_SESSIONS : null;
  const closes = shown.map((point) => point.close);
  const low = Math.min(...closes, average ?? Infinity);
  const high = Math.max(...closes, average ?? -Infinity);
  const height = (value: number): number => (high === low ? 50 : 12 + ((high - value) / (high - low)) * 68);
  const points = shown.map((point, index) => ({
    date: point.date, close: point.close, x: (index / (shown.length - 1)) * 100, y: height(point.close),
  }));
  const peak = points.reduce((best, point) => (point.close > best.close ? point : best));
  return { points, peak, last: points[points.length - 1], average: average === null ? null : { value: average, y: height(average) } };
}

export type Weather = "clear" | "partly" | "cloudy" | "rain";

/** Sky for a market reading. The words beside the picture carry the meaning; the sky only repeats it. */
export function weatherOf(state: string, risk = ""): Weather {
  if (risk === "높음" || /하락|약세|급락/.test(state)) return "rain";
  if (/상승 추세|상승·|강세|고점 돌파/.test(state)) return "clear";
  if (/반등|전환|회복|눌림|상승/.test(state)) return "partly";
  return "cloudy";
}
