import type { CandleBar } from "../../api/marketReports";

const WIDTH = 640;
const HEIGHT = 240;
const PAD = { top: 12, right: 64, bottom: 22, left: 8 };
/** The range's price label is left out when a stop or target label sits this close (px) to it. */
const LABEL_GAP = 14;

const price = (value: number) => value.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const shortDate = (date: string) => `${Number(date.slice(5, 7))}/${Number(date.slice(8, 10))}`;

type Props = {
  ticker: string;
  bars: CandleBar[];
  /** Chart stop of the setup; without one only the candles are drawn. */
  stop?: number | null;
  stopLabel?: string | null;
  /** Take-profit points, drawn as green dashed lines. */
  targets?: { price: number; label: string }[];
};

/** Largest close-to-close fall from a running peak over the bars, as a negative ratio (0 if none). */
export function maxDrawdown(bars: CandleBar[]): number {
  let peak = -Infinity;
  let worst = 0;
  for (const bar of bars) {
    peak = Math.max(peak, bar[4]);
    worst = Math.min(worst, bar[4] / peak - 1);
  }
  return worst;
}

/** Daily candles (up red, down blue, as Korean charts) with the stop and take-profit points as dashed lines. */
export default function CandleChart({ ticker, bars, stop = null, stopLabel = null, targets = [] }: Props) {
  if (!bars.length) return null;
  const stopPrice = typeof stop === "number" && Number.isFinite(stop) ? stop : null;
  const goals = targets.filter((target) => Number.isFinite(target.price));
  const levels = [...(stopPrice === null ? [] : [stopPrice]), ...goals.map((target) => target.price)];
  const min = Math.min(...bars.map((bar) => bar[3]), ...levels);
  const max = Math.max(...bars.map((bar) => bar[2]), ...levels);
  const span = max - min || max || 1;
  const plotWidth = WIDTH - PAD.left - PAD.right;
  const plotHeight = HEIGHT - PAD.top - PAD.bottom;
  const y = (value: number) => PAD.top + ((max - value) / span) * plotHeight;
  const step = plotWidth / bars.length;
  const body = Math.max(1, step * 0.6);
  const x = (index: number) => PAD.left + step * index + step / 2;
  const last = bars[bars.length - 1];
  const summary = `${ticker} 일봉 ${bars.length}개, ${bars[0][0]}~${last[0]}, 마지막 종가 ${price(last[4])}${stopPrice === null ? "" : `, 손절 ${price(stopPrice)}`}${goals.map((target) => `, ${target.label} ${price(target.price)}`).join("")}`;
  const drawdown = maxDrawdown(bars);
  const muted = "var(--color-muted-foreground)";

  return (
    <figure className="m-0 grid gap-1">
      <svg viewBox={`0 0 ${WIDTH} ${HEIGHT}`} role="img" aria-label={summary} className="h-auto w-full max-w-[720px]">
        <line x1={PAD.left} x2={WIDTH - PAD.right} y1={HEIGHT - PAD.bottom} y2={HEIGHT - PAD.bottom} stroke="var(--color-border)" />
        {bars.map(([date, open, high, low, close], index) => {
          const color = close >= open ? "var(--color-up)" : "var(--color-down)";
          const top = y(Math.max(open, close));
          return (
            <g key={date} stroke={color} fill={color} data-testid="candle">
              <line x1={x(index)} x2={x(index)} y1={y(high)} y2={y(low)} />
              <rect x={x(index) - body / 2} y={top} width={body} height={Math.max(1, y(Math.min(open, close)) - top)} />
            </g>
          );
        })}
        {!levels.some((level) => Math.abs(y(level) - y(max)) < LABEL_GAP) && <text x={WIDTH - PAD.right + 4} y={y(max) + 4} fontSize="11" fill={muted}>{price(max)}</text>}
        {!levels.some((level) => Math.abs(y(level) - y(min)) < LABEL_GAP) && <text x={WIDTH - PAD.right + 4} y={y(min)} fontSize="11" fill={muted}>{price(min)}</text>}
        <text x={PAD.left} y={HEIGHT - 6} fontSize="11" fill={muted}>{shortDate(bars[0][0])}</text>
        <text x={WIDTH - PAD.right} y={HEIGHT - 6} fontSize="11" textAnchor="end" fill={muted}>{shortDate(last[0])}</text>
        {goals.map((target) => (
          <g key={target.label} data-testid="target-line">
            <line x1={PAD.left} x2={WIDTH - PAD.right} y1={y(target.price)} y2={y(target.price)} stroke="var(--color-success)" strokeDasharray="5 4" strokeWidth="1.5" />
            <text x={WIDTH - PAD.right + 4} y={y(target.price) + 4} fontSize="11" fontWeight="600" fill="var(--color-success)">{target.label}</text>
          </g>
        ))}
        {stopPrice !== null && (
          <g data-testid="stop-line">
            <line x1={PAD.left} x2={WIDTH - PAD.right} y1={y(stopPrice)} y2={y(stopPrice)} stroke="var(--color-destructive)" strokeDasharray="5 4" strokeWidth="1.5" />
            <text x={WIDTH - PAD.right + 4} y={y(stopPrice) + 4} fontSize="11" fontWeight="600" fill="var(--color-destructive)">손절</text>
          </g>
        )}
      </svg>
      <figcaption className="text-xs text-muted-foreground">
        미국장 일봉 {bars.length}개 ({shortDate(bars[0][0])}~{shortDate(last[0])}) · 빨강 상승, 파랑 하락
        {stopPrice === null
          ? " · 이 셋업은 손절 기준이 없어 캔들만 표시합니다"
          : ` · 빨간 점선: 손절 기준 ${price(stopPrice)}${stopLabel ? ` (${stopLabel})` : ""}`}
        {goals.length > 0 && ` · 초록 점선: 익절 예상 ${goals.map((target) => `${target.label} ${price(target.price)}`).join(", ")}`}
        {` · 이 기간 최대 낙폭(MDD) ${(drawdown * 100).toFixed(1).replace("-", "−")}%`}
      </figcaption>
    </figure>
  );
}
