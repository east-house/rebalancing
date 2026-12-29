import type { CandleBar } from "../../api/marketReports";
import { useElementWidth } from "../../lib/useElementWidth";
import LevelLegend from "./LevelLegend";
import { maxDrawdown } from "./tradingRules";

const FULL_WIDTH = 640;
/** Narrower charts are drawn at their real size, with the level labels listed below instead of beside. */
const COMPACT_WIDTH = 480;
const MIN_WIDTH = 240;
const HEIGHT = 240;
const FULL_PAD = { top: 12, right: 96, bottom: 22, left: 8 };
/** The right side keeps room for the period's high and low prices. */
const COMPACT_PAD = { ...FULL_PAD, right: 52 };
/** The range's price label is left out when a stop or target label sits this close (px) to it. */
const LABEL_GAP = 14;
/** Smallest vertical distance (px) between two level labels, so close levels never print over each other. */
const LABEL_LINE = 13;
/** Each take-profit line gets its own dash, so lines at nearly the same price stay apart. */
const DASHES = ["5 4", "2 3", "10 4"];

type Mark = { key: string; y: number; labelY: number; text: string; color: string };

/** Push level labels apart (top to bottom, then back up from the bottom edge) while keeping their order. */
export function spreadLabels(marks: Omit<Mark, "labelY">[], top: number, bottom: number): Mark[] {
  const placed = [...marks].sort((a, b) => a.y - b.y).map((mark) => ({ ...mark, labelY: mark.y }));
  const down = placed.reduce<Mark[]>((out, mark) => {
    const prev = out[out.length - 1];
    return [...out, { ...mark, labelY: Math.max(mark.labelY, top, prev ? prev.labelY + LABEL_LINE : top) }];
  }, []);
  return down.reduceRight<Mark[]>((out, mark) => {
    const next = out[0];
    return [{ ...mark, labelY: Math.min(mark.labelY, next ? next.labelY - LABEL_LINE : bottom) }, ...out];
  }, []);
}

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

/** Daily candles (up red, down blue, as Korean charts) with the stop and take-profit points as dashed lines. */
export default function CandleChart({ ticker, bars, stop = null, stopLabel = null, targets = [] }: Props) {
  const [figure, measured] = useElementWidth<HTMLElement>(FULL_WIDTH, MIN_WIDTH);
  if (!bars.length) return null;
  const WIDTH = Math.min(FULL_WIDTH, measured);
  const compact = WIDTH < COMPACT_WIDTH;
  const PAD = compact ? COMPACT_PAD : FULL_PAD;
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
  const marks = [
    ...goals.map((target, index) => ({ key: target.label, dash: DASHES[index % DASHES.length], y: y(target.price), text: `${target.label.replace(" 익절", "")} ${price(target.price)}`, color: "var(--color-success)" })),
    ...(stopPrice === null ? [] : [{ key: "stop", dash: DASHES[0], y: y(stopPrice), text: `손절 ${price(stopPrice)}`, color: "var(--color-destructive)" }]),
  ];

  return (
    <figure ref={figure} className="m-0 grid min-w-0 gap-1">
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
        {goals.map((target, index) => (
          <g key={target.label} data-testid="target-line">
            <title>{target.label} {price(target.price)}</title>
            <line x1={PAD.left} x2={WIDTH - PAD.right} y1={y(target.price)} y2={y(target.price)} stroke="var(--color-success)" strokeDasharray={DASHES[index % DASHES.length]} strokeWidth="1.5" />
          </g>
        ))}
        {stopPrice !== null && (
          <g data-testid="stop-line">
            <title>손절 기준 {price(stopPrice)}{stopLabel ? ` (${stopLabel})` : ""}</title>
            <line x1={PAD.left} x2={WIDTH - PAD.right} y1={y(stopPrice)} y2={y(stopPrice)} stroke="var(--color-destructive)" strokeDasharray="5 4" strokeWidth="1.5" />
          </g>
        )}
        {!compact && spreadLabels(marks, PAD.top + 4, HEIGHT - PAD.bottom - 2).map((mark) => (
          <g key={mark.key} data-testid="level-label" fill={mark.color} stroke={mark.color}>
            {Math.abs(mark.labelY - mark.y) > 1 && <line x1={WIDTH - PAD.right} x2={WIDTH - PAD.right + 3} y1={mark.y} y2={mark.labelY} strokeWidth="1" />}
            <text x={WIDTH - PAD.right + 4} y={mark.labelY + 4} fontSize="11" fontWeight="600" stroke="none">{mark.text}</text>
          </g>
        ))}
      </svg>
      {compact && <LevelLegend items={marks} />}
      <figcaption className="text-xs text-muted-foreground">
        최대 낙폭(MDD) {(drawdown * 100).toFixed(1).replace("-", "−")}%
        {stopPrice === null && " · 손절 기준 없음"}
      </figcaption>
    </figure>
  );
}
