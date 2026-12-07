import type { IntradayBar, SwingTrade } from "../../api/swingAccount";
import { spreadLabels } from "../trading/CandleChart";

const WIDTH = 640;
const HEIGHT = 240;
const PAD = { top: 14, right: 96, bottom: 22, left: 8 };
const MARKER = 6;

const price = (value: number) => value.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
/** Bar times are shown in New York time, the session's own clock. */
const nyTime = (seconds: number) => new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(new Date(seconds * 1000));

type Level = { price: number; label: string; tone: "stop" | "target" };
type Props = { ticker: string; bars: IntradayBar[]; trades: SwingTrade[]; levels: Level[] };

/** 5-minute candles of one session with the account's buys (▲) and sells (▼) at their bar and price. */
export default function IntradayChart({ ticker, bars, trades, levels }: Props) {
  if (!bars.length) return <p className="m-0 text-sm text-muted-foreground">{ticker}의 5분 봉 자료가 없습니다.</p>;
  const shown = levels.filter((level) => Number.isFinite(level.price));
  const values = [...bars.flatMap((bar) => [bar[2], bar[3]]), ...trades.map((trade) => trade.price), ...shown.map((level) => level.price)];
  const min = Math.min(...values);
  const max = Math.max(...values);
  const span = max - min || max || 1;
  const plotWidth = WIDTH - PAD.left - PAD.right;
  const y = (value: number) => PAD.top + ((max - value) / span) * (HEIGHT - PAD.top - PAD.bottom);
  const step = plotWidth / bars.length;
  const x = (index: number) => PAD.left + step * index + step / 2;
  const body = Math.max(1, step * 0.6);
  const indexAt = (iso: string) => {
    const seconds = Date.parse(iso) / 1000;
    const found = bars.findIndex((bar) => bar[0] > seconds);
    return found === -1 ? bars.length - 1 : Math.max(0, found - 1);
  };
  const color = (tone: Level["tone"]) => (tone === "stop" ? "var(--color-destructive)" : "var(--color-success)");
  const marks = shown.map((level) => ({ key: level.label, y: y(level.price), text: `${level.label} ${price(level.price)}`, color: color(level.tone) }));
  const summary = `${ticker} 5분 봉 ${bars.length}개, ${nyTime(bars[0][0])}~${nyTime(bars[bars.length - 1][0])} (미 동부시간)`
    + trades.map((trade) => `, ${nyTime(Date.parse(trade.at) / 1000)} ${trade.side === "BUY" ? "매수" : "매도"} ${price(trade.price)}`).join("");

  return (
    <figure className="m-0 grid gap-1">
      <svg viewBox={`0 0 ${WIDTH} ${HEIGHT}`} role="img" aria-label={summary} className="h-auto w-full max-w-[720px]">
        <line x1={PAD.left} x2={WIDTH - PAD.right} y1={HEIGHT - PAD.bottom} y2={HEIGHT - PAD.bottom} stroke="var(--color-border)" />
        {bars.map(([stamp, open, high, low, close], index) => {
          const fill = close >= open ? "var(--color-up)" : "var(--color-down)";
          const top = y(Math.max(open, close));
          return (
            <g key={stamp} stroke={fill} fill={fill}>
              <line x1={x(index)} x2={x(index)} y1={y(high)} y2={y(low)} />
              <rect x={x(index) - body / 2} y={top} width={body} height={Math.max(1, y(Math.min(open, close)) - top)} />
            </g>
          );
        })}
        {shown.map((level) => (
          <line key={level.label} x1={PAD.left} x2={WIDTH - PAD.right} y1={y(level.price)} y2={y(level.price)}
            stroke={color(level.tone)} strokeDasharray="5 4" strokeWidth="1.2" opacity="0.8" />
        ))}
        {spreadLabels(marks, PAD.top + 4, HEIGHT - PAD.bottom - 2).map((mark) => (
          <text key={mark.key} x={WIDTH - PAD.right + 4} y={mark.labelY + 4} fontSize="11" fontWeight="600" fill={mark.color}>{mark.text}</text>
        ))}
        {trades.map((trade) => {
          const cx = x(indexAt(trade.at));
          const cy = y(trade.price);
          const buy = trade.side === "BUY";
          const points = buy
            ? `${cx},${cy} ${cx - MARKER},${cy + MARKER * 1.6} ${cx + MARKER},${cy + MARKER * 1.6}`
            : `${cx},${cy} ${cx - MARKER},${cy - MARKER * 1.6} ${cx + MARKER},${cy - MARKER * 1.6}`;
          return (
            <polygon key={trade.id} data-testid={buy ? "buy-marker" : "sell-marker"} points={points}
              fill={buy ? "var(--color-buy, var(--color-up))" : "var(--color-sell, var(--color-down))"} stroke="var(--color-card)" strokeWidth="1">
              <title>{`${nyTime(Date.parse(trade.at) / 1000)} ${buy ? "매수" : "매도"} ${trade.shares}주 @ ${price(trade.price)} · ${trade.reason}`}</title>
            </polygon>
          );
        })}
        <text x={PAD.left} y={HEIGHT - 6} fontSize="11" fill="var(--color-muted-foreground)">{nyTime(bars[0][0])}</text>
        <text x={WIDTH - PAD.right} y={HEIGHT - 6} fontSize="11" textAnchor="end" fill="var(--color-muted-foreground)">{nyTime(bars[bars.length - 1][0])}</text>
      </svg>
      <figcaption className="text-xs text-muted-foreground">▲ 매수 · ▼ 매도 · 시각은 미 동부시간</figcaption>
    </figure>
  );
}
