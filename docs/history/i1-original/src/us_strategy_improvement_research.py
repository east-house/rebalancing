"""Sequential robustness study for the concentrated US portfolio.

The module implements the eight-step improvement plan without silently
optimising on the final holdout.  All classifications and signals are rebuilt
at each signal date from trailing prices.  The final 2025+ interval is shown
only after the rules have been declared.

This remains research rather than proof of future returns.  Free data cannot
recover every delisted symbol. Incomplete histories and unknown terminal
prices block the backtest; stale quotes are never executable settlements.
"""

from __future__ import annotations

import argparse
import json
import logging
import math
from dataclasses import dataclass, replace
from pathlib import Path
from typing import Any

import numpy as np
import pandas as pd

from src.us_long_only_research import PricePanel, build_monthly_snapshots
from src.us_broker_costs import BrokerCostModel
from src.us_recent_robustness import load_recent_panel
from src.us_theme_hybrid_research import (
    INITIAL_CAPITAL,
    build_theme_strength,
    ensure_theme_proxy_history,
    load_theme_definitions,
    score_snapshots,
)
from src.utils import atomic_write_csv, atomic_write_parquet, write_json
from src.us_security_lifecycle import (
    MarketDataError, action_conversion, actions_on, members_for_decision,
    require_complete_history, require_price, non_trading_status,
)


LOGGER = logging.getLogger(__name__)
PROJECT_ROOT = Path(__file__).resolve().parents[1]
DEFAULT_OUTPUT = PROJECT_ROOT / "data" / "results" / "strategy_improvement"
MACRO_PATH = PROJECT_ROOT / "data" / "raw" / "us_market" / "fred_market_macro.parquet"
LIVE_MACRO_PATH = PROJECT_ROOT / "data" / "raw" / "us_live" / "macro.parquet"

MAX_POSITIONS = 5
HOLD_RANK = 10
MAX_NAMES_PER_SECTOR = 2
MAX_CORRELATION = 0.80
EACH_SIDE_COST = 0.001
DRIFT_THRESHOLD = 0.03
HOLDOUT_START = pd.Timestamp("2025-01-02")


@dataclass(frozen=True)
class StageSpec:
    name: str
    label: str
    use_sector_residual: bool = False
    max_per_theme: int | None = None
    weighting: str = "equal"
    exposure: str = "always"
    stop: str = "fixed"
    macro_overlay: bool = False


SECTOR_PROXIES: dict[str, str] = {
    "Communication Services": "XLC",
    "Consumer Discretionary": "XLY",
    "Consumer Staples": "XLP",
    "Energy": "XLE",
    "Financials": "XLF",
    "Health Care": "XLV",
    "Industrials": "XLI",
    "Information Technology": "XLK",
    "Materials": "XLB",
    "Real Estate": "XLRE",
    "Utilities": "XLU",
}


def _proxy_definition(symbols: dict[str, str]) -> dict[str, dict[str, Any]]:
    return {name: {"proxy": symbol, "members": []} for name, symbol in symbols.items()}


def _rank_proxy_strength(
    panel: PricePanel,
    signal_dates: list[pd.Timestamp],
    definitions: dict[str, dict[str, Any]],
    histories: dict[str, pd.Series],
) -> pd.DataFrame:
    """Rank past-only 5/20/60-day proxy leadership versus IVV."""

    benchmark = panel.close["IVV"].astype(float)
    rows: list[dict[str, Any]] = []
    for name, definition in definitions.items():
        symbol = str(definition["proxy"])
        if symbol not in histories:
            continue
        close = histories[symbol].reindex(panel.calendar).ffill()
        for date in signal_dates:
            item: dict[str, Any] = {"signal_date": date, "group": name, "proxy": symbol}
            for days in (5, 20, 60):
                item[f"relative_{days}"] = (
                    close.pct_change(days, fill_method=None).get(date, np.nan)
                    - benchmark.pct_change(days, fill_method=None).get(date, np.nan)
                )
            average = close.rolling(50, min_periods=45).mean()
            item["above_ma50"] = float(close.get(date, np.nan) > average.get(date, np.nan))
            rows.append(item)
    frame = pd.DataFrame(rows)
    if frame.empty:
        return frame
    frame["strength"] = 0.0
    for column, weight in {
        "relative_5": 0.20,
        "relative_20": 0.35,
        "relative_60": 0.25,
        "above_ma50": 0.20,
    }.items():
        frame["strength"] += weight * frame.groupby("signal_date")[column].rank(pct=True)
    return frame


def _aligned_proxy_close(
    calendar: pd.DatetimeIndex, histories: dict[str, pd.Series]
) -> pd.DataFrame:
    return pd.DataFrame(
        {symbol: series.reindex(calendar).ffill() for symbol, series in histories.items()},
        index=calendar,
    )


def _best_proxy_assignments(
    stock_excess: pd.DataFrame,
    proxy_excess: pd.DataFrame,
    *,
    minimum_observations: int = 60,
    minimum_correlation: float = 0.15,
) -> tuple[pd.Series, pd.Series]:
    proxy_labels = {proxy: f"Proxy::{proxy}" for proxy in proxy_excess}
    joined = stock_excess.join(proxy_excess.rename(columns=proxy_labels), how="inner")
    full_correlation = joined.corr(min_periods=minimum_observations)
    correlations = full_correlation.reindex(
        index=stock_excess.columns,
        columns=list(proxy_labels.values()),
    )
    correlations.columns = list(proxy_labels)
    best_proxy = correlations.idxmax(axis=1)
    best_correlation = correlations.max(axis=1)
    best_proxy = best_proxy.where(best_correlation.ge(minimum_correlation))
    return best_proxy, best_correlation


def _residual_momentum(
    stock_returns: pd.DataFrame,
    market_returns: pd.Series,
    proxy_returns: pd.DataFrame,
    assignments: pd.Series,
) -> pd.Series:
    """126-to-21-day residual momentum with betas fitted on the same past window."""

    result: dict[str, float] = {}
    for ticker in stock_returns:
        proxy = assignments.get(ticker)
        if pd.isna(proxy) or proxy not in proxy_returns:
            result[ticker] = np.nan
            continue
        joined = pd.concat(
            [
                stock_returns[ticker].rename("stock"),
                market_returns.rename("market"),
                (proxy_returns[str(proxy)] - market_returns).rename("sector_excess"),
            ],
            axis=1,
        ).dropna()
        if len(joined) < 80:
            result[ticker] = np.nan
            continue
        x = np.column_stack(
            [np.ones(len(joined)), joined["market"].to_numpy(), joined["sector_excess"].to_numpy()]
        )
        coefficients = np.linalg.lstsq(x, joined["stock"].to_numpy(), rcond=None)[0]
        residual = joined["stock"].to_numpy() - x @ coefficients
        result[ticker] = float(np.expm1(np.log1p(np.clip(residual, -0.99, None)).sum()))
    return pd.Series(result, dtype=float)


def build_point_in_time_scores(
    panel: PricePanel,
    snapshots: dict[pd.Timestamp, pd.DataFrame],
    theme_definitions: dict[str, dict[str, Any]],
    theme_histories: dict[str, pd.Series],
    sector_histories: dict[str, pd.Series],
) -> tuple[dict[pd.Timestamp, pd.DataFrame], pd.DataFrame]:
    """Assign themes/sectors from trailing residual-return correlations only."""

    dates = sorted(snapshots)
    theme_strength = _rank_proxy_strength(panel, dates, theme_definitions, theme_histories)
    sector_definitions = _proxy_definition(SECTOR_PROXIES)
    sector_strength = _rank_proxy_strength(panel, dates, sector_definitions, sector_histories)
    theme_strength_lookup = theme_strength.set_index(["signal_date", "proxy"])["strength"].to_dict()
    sector_strength_lookup = sector_strength.set_index(["signal_date", "proxy"])["strength"].to_dict()
    theme_name_by_proxy = {str(value["proxy"]): name for name, value in theme_definitions.items()}
    sector_name_by_proxy = {proxy: name for name, proxy in SECTOR_PROXIES.items()}

    stock_returns = panel.close.pct_change(fill_method=None)
    market_returns = stock_returns["IVV"]
    theme_returns = _aligned_proxy_close(panel.calendar, theme_histories).pct_change(fill_method=None)
    sector_returns = _aligned_proxy_close(panel.calendar, sector_histories).pct_change(fill_method=None)
    scored: dict[pd.Timestamp, pd.DataFrame] = {}
    assignment_rows: list[dict[str, Any]] = []

    for date, raw in sorted(snapshots.items()):
        frame = raw.copy()
        candidates = [ticker for ticker in frame["ticker"].astype(str) if ticker in stock_returns]
        assignment_window = stock_returns.loc[:date, candidates].tail(126)
        market_window = market_returns.reindex(assignment_window.index)
        stock_excess = assignment_window.sub(market_window, axis=0)
        theme_window = theme_returns.reindex(assignment_window.index).sub(market_window, axis=0)
        sector_window = sector_returns.reindex(assignment_window.index).sub(market_window, axis=0)
        # Niche theme ETFs need a stronger relationship than broad sector ETFs;
        # otherwise every stock is forcibly labelled as the "least bad" theme.
        theme_proxy, theme_correlation = _best_proxy_assignments(
            stock_excess, theme_window, minimum_correlation=0.30
        )
        sector_proxy, sector_correlation = _best_proxy_assignments(
            stock_excess, sector_window, minimum_correlation=0.20
        )

        residual_window = stock_returns.loc[:date].iloc[:-21].tail(126)
        residual = _residual_momentum(
            residual_window.reindex(columns=candidates),
            market_returns.reindex(residual_window.index),
            sector_returns.reindex(residual_window.index),
            sector_proxy,
        )
        residual_rank = residual.rank(pct=True).fillna(0.50)
        frame["base_score"] = (
            0.50 * frame["rank_mom_12_1"]
            + 0.25 * frame["rank_mom_6_1"]
            + 0.15 * frame["rank_trend_200"]
            + 0.10 * frame["rank_low_vol_63"]
        )
        frame["theme_proxy"] = frame["ticker"].map(theme_proxy)
        frame["theme_correlation"] = frame["ticker"].map(theme_correlation)
        frame["theme"] = frame["theme_proxy"].map(theme_name_by_proxy)
        frame["theme"] = frame.apply(
            lambda row: row["theme"] if pd.notna(row["theme"]) else f"Unmapped::{row['ticker']}", axis=1
        )
        frame["theme_strength"] = [
            theme_strength_lookup.get((date, proxy), 0.50) if pd.notna(proxy) else 0.50
            for proxy in frame["theme_proxy"]
        ]
        frame["sector_proxy"] = frame["ticker"].map(sector_proxy)
        frame["sector_correlation"] = frame["ticker"].map(sector_correlation)
        frame["sector"] = frame["sector_proxy"].map(sector_name_by_proxy)
        frame["sector"] = frame.apply(
            lambda row: row["sector"] if pd.notna(row["sector"]) else f"Unknown::{row['ticker']}", axis=1
        )
        frame["sector_strength"] = [
            sector_strength_lookup.get((date, proxy), 0.50) if pd.notna(proxy) else 0.50
            for proxy in frame["sector_proxy"]
        ]
        frame["residual_momentum"] = frame["ticker"].map(residual)
        frame["rank_residual_momentum"] = frame["ticker"].map(residual_rank).fillna(0.50)
        frame["pit_hybrid_score"] = 0.85 * frame["base_score"] + 0.15 * frame["theme_strength"]
        frame["sector_residual_score"] = (
            0.80 * frame["base_score"]
            + 0.12 * frame["theme_strength"]
            + 0.04 * frame["sector_strength"]
            + 0.04 * frame["rank_residual_momentum"]
        )
        scored[date] = frame
        assignment_rows.extend(
            frame[
                [
                    "ticker",
                    "theme",
                    "theme_proxy",
                    "theme_correlation",
                    "sector",
                    "sector_proxy",
                    "sector_correlation",
                    "residual_momentum",
                ]
            ]
            .assign(signal_date=date)
            .to_dict("records")
        )
    return scored, pd.DataFrame(assignment_rows)


def _scored_for_stage(
    features: dict[pd.Timestamp, pd.DataFrame], spec: StageSpec
) -> dict[pd.Timestamp, pd.DataFrame]:
    result: dict[pd.Timestamp, pd.DataFrame] = {}
    score_column = "sector_residual_score" if spec.use_sector_residual else "pit_hybrid_score"
    for date, raw in features.items():
        frame = raw.copy()
        frame["score"] = frame[score_column]
        frame = frame.sort_values(["score", "adv_63", "ticker"], ascending=[False, False, True]).reset_index(drop=True)
        frame["rank"] = np.arange(1, len(frame) + 1)
        result[date] = frame
    return result


def select_names(
    frame: pd.DataFrame,
    close: pd.DataFrame,
    date: pd.Timestamp,
    existing: list[str],
    *,
    max_per_theme: int | None,
) -> tuple[list[str], list[dict[str, Any]]]:
    """Rank-buffered selection with strict sector/theme/absolute-correlation caps."""

    indexed = frame.set_index("ticker")
    candidates = [ticker for ticker in frame["ticker"].astype(str) if ticker in close]
    correlation = close.loc[:date, candidates].tail(127).pct_change(fill_method=None).corr(min_periods=60)
    retained = sorted(
        [ticker for ticker in existing if ticker in indexed.index and indexed.loc[ticker, "rank"] <= HOLD_RANK],
        key=lambda ticker: int(indexed.loc[ticker, "rank"]),
    )
    order = retained + [ticker for ticker in frame["ticker"].astype(str) if ticker not in retained]
    selected: list[str] = []
    sector_counts: dict[str, int] = {}
    theme_counts: dict[str, int] = {}
    trace: list[dict[str, Any]] = []
    for ticker in order:
        if len(selected) >= MAX_POSITIONS:
            break
        row = indexed.loc[ticker]
        sector = str(row["sector"])
        theme = str(row["theme"])
        values = correlation.reindex(index=selected, columns=[ticker])[ticker].dropna() if selected else pd.Series(dtype=float)
        maximum = float(values.abs().max()) if not values.empty else np.nan
        if sector_counts.get(sector, 0) >= MAX_NAMES_PER_SECTOR:
            decision = "sector_cap"
        elif max_per_theme is not None and not theme.startswith("Unmapped::") and theme_counts.get(theme, 0) >= max_per_theme:
            decision = "theme_cap"
        elif not values.empty and maximum > MAX_CORRELATION:
            decision = "absolute_correlation_cap"
        else:
            selected.append(ticker)
            sector_counts[sector] = sector_counts.get(sector, 0) + 1
            theme_counts[theme] = theme_counts.get(theme, 0) + 1
            decision = "retained" if ticker in retained else "selected"
        trace.append(
            {
                "signal_date": date,
                "ticker": ticker,
                "rank": int(row["rank"]),
                "score": float(row["score"]),
                "theme": theme,
                "sector": sector,
                "max_absolute_correlation": maximum,
                "decision": decision,
            }
        )
    return selected, trace


def _capped_inverse_volatility(frame: pd.DataFrame, names: list[str]) -> dict[str, float]:
    if not names:
        return {}
    volatility = frame.set_index("ticker").reindex(names)["vol_63"].clip(lower=0.10)
    weights = (1 / volatility).replace([np.inf, -np.inf], np.nan).fillna(1.0)
    weights /= weights.sum()
    cap = 0.30 if len(names) >= 4 else 1.0
    for _ in range(10):
        over = weights.gt(cap)
        if not over.any():
            break
        excess = float((weights[over] - cap).sum())
        weights.loc[over] = cap
        under = ~over
        if under.any() and weights.loc[under].sum() > 0:
            weights.loc[under] += excess * weights.loc[under] / weights.loc[under].sum()
    weights /= weights.sum()
    return {str(ticker): float(weight) for ticker, weight in weights.items()}


def target_weights(frame: pd.DataFrame, names: list[str], mode: str) -> dict[str, float]:
    if not names:
        return {}
    if mode == "risk_adjusted":
        return _capped_inverse_volatility(frame, names)
    return {ticker: 1 / len(names) for ticker in names}


def load_macro_risk(calendar: pd.DatetimeIndex) -> pd.DataFrame:
    frames: list[pd.DataFrame] = []
    for path in (MACRO_PATH, LIVE_MACRO_PATH):
        if not path.exists():
            continue
        frame = pd.read_parquet(path).copy()
        frame["date"] = pd.to_datetime(frame["date"])
        frames.append(frame.set_index("date"))
    combined = pd.concat(frames, axis=1, sort=True)
    combined = combined.loc[:, ~combined.columns.duplicated(keep="first")]
    combined = combined.reindex(calendar).ffill().shift(2)
    result = pd.DataFrame(index=calendar)
    high_yield = pd.to_numeric(combined.get("BAMLH0A0HYM2"), errors="coerce")
    vix = pd.to_numeric(combined.get("VIXCLS"), errors="coerce")
    curve = pd.to_numeric(combined.get("DGS10"), errors="coerce") - pd.to_numeric(
        combined.get("DGS2"), errors="coerce"
    )
    spread_jump = high_yield.diff(20)
    result["high_yield_spread"] = high_yield
    result["vix"] = vix
    result["yield_curve_10y_2y"] = curve
    result["macro_risk_score"] = (
        high_yield.gt(4.5).astype(int)
        + spread_jump.gt(0.75).astype(int)
        + vix.gt(25).astype(int)
        + curve.lt(-0.50).astype(int)
    )
    result["macro_cap"] = np.select(
        [high_yield.gt(6.0) | vix.gt(40), result["macro_risk_score"].ge(2), result["macro_risk_score"].eq(1)],
        [0.25, 0.50, 0.75],
        default=1.0,
    )
    return result


def build_exposure(panel: PricePanel, spec: StageSpec) -> pd.DataFrame:
    ivv = panel.close["IVV"].astype(float)
    volatility = ivv.pct_change(fill_method=None).rolling(63, min_periods=50).std() * math.sqrt(252)
    raw = (0.18 / volatility).clip(lower=0.40, upper=1.0)
    bucket = pd.Series(
        np.select([raw.le(0.50), raw.le(0.70), raw.le(0.90)], [0.40, 0.60, 0.80], default=1.0),
        index=panel.calendar,
        dtype=float,
    )
    result = pd.DataFrame(index=panel.calendar)
    result["ivv_volatility_63"] = volatility
    result["volatility_exposure"] = bucket if spec.exposure == "volatility" else 1.0
    macro = load_macro_risk(panel.calendar)
    result = result.join(macro)
    result["target_exposure"] = result["volatility_exposure"]
    if spec.macro_overlay:
        result["target_exposure"] = np.minimum(result["target_exposure"], result["macro_cap"].fillna(1.0))
    result["news_llm_cap"] = 1.0
    return result


def _stop_thresholds(mode: str, annualized_volatility: float) -> tuple[float, float]:
    if mode == "none":
        return math.inf, math.inf
    if mode == "volatility":
        value = annualized_volatility if np.isfinite(annualized_volatility) else 0.30
        return float(np.clip(0.50 * value, 0.10, 0.20)), float(np.clip(0.60 * value, 0.12, 0.25))
    return 0.12, 0.15


def run_policy_backtest(
    panel: PricePanel,
    scored: dict[pd.Timestamp, pd.DataFrame],
    spec: StageSpec,
    *,
    initial_capital: float = INITIAL_CAPITAL,
    each_side_cost: float = EACH_SIDE_COST,
    broker_cost_model: BrokerCostModel | None = None,
) -> dict[str, Any]:
    """Next-close monthly policy with daily stops and daily risk overrides."""

    signal_dates = set(scored)
    first_signal = min(signal_dates)
    first_index = int(panel.calendar.searchsorted(first_signal, side="right"))
    dates = panel.calendar[first_index:]
    require_complete_history(panel, {field: getattr(panel, field, None) for field in ("open", "high", "low", "close")}, first_signal, dates.max())
    exposure = build_exposure(panel, spec)
    stock_volatility = panel.close.pct_change(fill_method=None).rolling(63, min_periods=50).std() * math.sqrt(252)
    positions: dict[str, dict[str, Any]] = {}
    receivables: list[dict[str, Any]] = []
    cash = float(initial_capital)
    pending: dict[pd.Timestamp, dict[str, Any]] = {}
    active_names: list[str] = []
    active_weights: dict[str, float] = {}
    active_exposure = 0.0
    equity_rows: list[dict[str, Any]] = []
    transaction_rows: list[dict[str, Any]] = []
    selection_rows: list[dict[str, Any]] = []

    def price_at(date: pd.Timestamp, ticker: str) -> float:
        if non_trading_status(panel, date, ticker):
            raise MarketDataError(f"Held {ticker} is not tradable on {date.date()}; verified settlement or explicit halt valuation is required")
        return require_price(panel.close, date, ticker)

    def trade(date: pd.Timestamp, ticker: str, delta: float, price: float, reason: str, signal_date: pd.Timestamp) -> None:
        nonlocal cash
        old = positions.get(ticker)
        old_shares = float(old["shares"]) if old else 0.0
        if delta > 0:
            affordable = (
                broker_cost_model.affordable_shares(cash, price)
                if broker_cost_model is not None
                else math.floor((max(cash, 0.0) / (price * (1 + each_side_cost))) * 1000) / 1000
            )
            delta = min(delta, affordable)
        if abs(delta) < 0.0005:
            return
        side = "BUY" if delta > 0 else "SELL"
        fee = (
            broker_cost_model.fee(side, abs(delta * price), abs(delta))
            if broker_cost_model is not None
            else abs(delta * price) * each_side_cost
        )
        realized = np.nan
        if delta < 0 and old:
            realized = (price - float(old["average_cost"])) * abs(delta) - fee
        cash -= delta * price + fee
        new_shares = old_shares + delta
        if new_shares < 0.0005:
            positions.pop(ticker, None)
        elif delta > 0:
            old_cost = float(old["average_cost"]) if old else 0.0
            positions[ticker] = {
                "shares": new_shares,
                "average_cost": (old_shares * old_cost + delta * price) / new_shares,
                "high_watermark": max(float(old["high_watermark"]) if old else 0.0, price),
            }
        else:
            positions[ticker]["shares"] = new_shares
        transaction_rows.append(
            {
                "strategy": spec.name,
                "signal_date": signal_date,
                "execution_date": date,
                "ticker": ticker,
                "side": "BUY" if delta > 0 else "SELL",
                "shares": abs(delta),
                "price": price,
                "notional": abs(delta * price),
                "fee": fee,
                "realized_pnl": realized,
                "reason": reason,
            }
        )

    def execute(date: pd.Timestamp, event: dict[str, Any]) -> None:
        nonlocal active_names, active_weights, active_exposure
        marked = cash + sum(item["amount"] for item in receivables) + sum(float(item["shares"]) * price_at(date, ticker) for ticker, item in positions.items())
        targets: dict[str, float] = {}
        members = members_for_decision(panel, event["signal_date"])
        for ticker in event["names"]:
            if non_trading_status(panel, date, ticker):
                continue
            if (panel.quality_audit or {}).get("membership_effective_dates") and ticker not in members and ticker != "IVV":
                continue
            price = price_at(date, ticker)
            if not np.isfinite(price) or price <= 0 or pd.isna(panel.close.at[date, ticker]):
                continue
            targets[ticker] = math.floor(
                (marked * float(event["weights"].get(ticker, 0.0)) * float(event["exposure"]) / price) * 1000
            ) / 1000
        orders: list[tuple[str, float, float]] = []
        for ticker in sorted(set(positions) | set(targets)):
            price = price_at(date, ticker)
            if not np.isfinite(price) or price <= 0:
                continue
            delta = targets.get(ticker, 0.0) - float(positions.get(ticker, {}).get("shares", 0.0))
            if event["reason"] == "monthly_review" and ticker in targets and ticker in positions:
                current_weight = float(positions[ticker]["shares"]) * price / max(marked, 1.0)
                target_weight = float(event["weights"].get(ticker, 0.0)) * float(event["exposure"])
                if abs(current_weight - target_weight) < DRIFT_THRESHOLD:
                    delta = 0.0
            if abs(delta) >= 0.0005:
                orders.append((ticker, delta, price))
        orders.sort(key=lambda item: item[1])
        for ticker, delta, price in orders:
            trade(date, ticker, delta, price, event["reason"], event["signal_date"])
        active_names = list(targets)
        active_weights = {ticker: event["weights"][ticker] for ticker in targets}
        active_exposure = float(event["exposure"])

    initial_names, initial_trace = select_names(
        scored[first_signal], panel.close, first_signal, [], max_per_theme=spec.max_per_theme
    )
    for row in initial_trace:
        row["strategy"] = spec.name
    selection_rows.extend(initial_trace)
    initial_weights = target_weights(scored[first_signal], initial_names, spec.weighting)
    pending[pd.Timestamp(dates[0])] = {
        "names": initial_names,
        "weights": initial_weights,
        "exposure": float(exposure.at[first_signal, "target_exposure"]),
        "signal_date": first_signal,
        "reason": "initial_portfolio",
    }

    for date in dates:
        close_row = panel.close.loc[date]
        for event in actions_on(panel, date):
            ticker = str(event["ticker"])
            if ticker not in positions:
                continue
            old = positions.pop(ticker)
            conversion = action_conversion(old["shares"], event)
            amount, successor = conversion["cash"], conversion["successor"]
            if amount:
                receivables.append({"payment_date": pd.Timestamp(event["payment_date"]), "amount": amount})
            if conversion["shares"]:
                if successor in positions:
                    raise MarketDataError(f"Corporate action {event['id']}: successor already held; lot-level reconciliation required")
                ratio = conversion["shares"] / old["shares"]
                positions[successor] = {
                    "shares": conversion["shares"],
                    "average_cost": old["average_cost"] / ratio,
                    "high_watermark": old["high_watermark"] / ratio,
                }
            active_names = [successor if name == ticker and conversion["shares"] else name for name in active_names if name != ticker or conversion["shares"]]
            weight = active_weights.pop(ticker, 0.0)
            if conversion["shares"]:
                active_weights[successor] = weight
            for pending_event in pending.values():
                pending_event["names"] = [successor if name == ticker and conversion["shares"] else name for name in pending_event["names"] if name != ticker or conversion["shares"]]
                old_weight = pending_event["weights"].pop(ticker, 0.0)
                if conversion["shares"]:
                    pending_event["weights"][successor] = old_weight
            transaction_rows.append({
                "strategy": spec.name, "signal_date": pd.Timestamp(event["known_date"]),
                "execution_date": date, "ticker": ticker,
                "side": "TRANSFER" if conversion["shares"] else "SETTLEMENT",
                "shares": old["shares"], "price": amount / old["shares"],
                "notional": amount, "fee": 0.0, "event_id": event["id"],
                "successor": successor, "successor_shares": conversion["shares"],
                "realized_pnl": amount if conversion["shares"] else amount - old["shares"] * old["average_cost"],
                "reason": event["kind"],
            })
        cash += sum(item["amount"] for item in receivables if item["payment_date"] <= date)
        receivables = [item for item in receivables if item["payment_date"] > date]

        if date in pending:
            execute(date, pending.pop(date))

        newly_stopped: set[str] = set()
        if (panel.quality_audit or {}).get("membership_effective_dates"):
            members = members_for_decision(panel, date)
            # IVV is the explicit ETF anchor of i1, not an index constituent.
            newly_stopped.update(ticker for ticker in positions if ticker not in members and ticker != "IVV")
        for ticker, item in positions.items():
            price = price_at(date, ticker)
            item["high_watermark"] = max(float(item["high_watermark"]), float(price))
            annual_vol = float(stock_volatility.at[date, ticker]) if pd.notna(stock_volatility.at[date, ticker]) else np.nan
            entry_limit, trailing_limit = _stop_thresholds(spec.stop, annual_vol)
            if float(price) / float(item["average_cost"]) - 1 <= -entry_limit:
                newly_stopped.add(ticker)
            elif float(price) / float(item["high_watermark"]) - 1 <= -trailing_limit:
                newly_stopped.add(ticker)

        next_index = int(panel.calendar.searchsorted(date, side="right"))
        next_date = pd.Timestamp(panel.calendar[next_index]) if next_index < len(panel.calendar) else None
        wanted_exposure = float(exposure.at[date, "target_exposure"])
        if next_date is not None and date in signal_dates:
            existing = [ticker for ticker in positions if ticker not in newly_stopped]
            names, trace = select_names(
                scored[date], panel.close, date, existing, max_per_theme=spec.max_per_theme
            )
            for row in trace:
                row["strategy"] = spec.name
            selection_rows.extend(trace)
            weights = target_weights(scored[date], names, spec.weighting)
            pending[next_date] = {
                "names": names,
                "weights": weights,
                "exposure": wanted_exposure,
                "signal_date": date,
                "reason": "monthly_review",
            }
        elif next_date is not None and newly_stopped:
            names = [ticker for ticker in active_names if ticker not in newly_stopped]
            weights = {ticker: weight for ticker, weight in active_weights.items() if ticker in names}
            pending[next_date] = {
                "names": names,
                "weights": weights,
                "exposure": wanted_exposure,
                "signal_date": date,
                "reason": "daily_stop_or_index_removal",
            }
        elif next_date is not None and active_names and abs(wanted_exposure - active_exposure) >= 0.15:
            pending[next_date] = {
                "names": active_names,
                "weights": active_weights,
                "exposure": wanted_exposure,
                "signal_date": date,
                "reason": "risk_exposure_change",
            }

        invested = sum(item["amount"] for item in receivables) + sum(float(item["shares"]) * price_at(date, ticker) for ticker, item in positions.items())
        equity_rows.append(
            {
                "date": date,
                "strategy": spec.name,
                "equity": cash + invested,
                "cash": cash,
                "positions": len(positions),
                "target_exposure": active_exposure,
                "macro_risk_score": exposure.at[date, "macro_risk_score"],
            }
        )

    equity = pd.DataFrame(equity_rows)
    benchmark = panel.close.loc[equity["date"], "IVV"].ffill()
    equity["benchmark_equity"] = initial_capital * benchmark.to_numpy() / float(benchmark.iloc[0])
    transactions = pd.DataFrame(transaction_rows)
    selections = pd.DataFrame(selection_rows)
    validation = {
        "minimum_cash": float(equity["cash"].min()),
        "maximum_positions": int(equity["positions"].max()),
        "maximum_target_exposure": float(equity["target_exposure"].max()),
        "delisted_last_quote_sales": int(transactions["reason"].eq("delisted_last_quote").sum()) if not transactions.empty else 0,
    }
    validation["passed"] = bool(
        validation["minimum_cash"] >= -0.01
        and validation["maximum_positions"] <= MAX_POSITIONS
        and validation["maximum_target_exposure"] <= 1.0
    )
    if not validation["passed"]:
        raise RuntimeError(f"Backtest validation failed: {validation}")
    return {
        "equity": equity,
        "transactions": transactions,
        "selections": selections,
        "validation": validation,
    }


def window_metrics(result: dict[str, Any], start: pd.Timestamp, end: pd.Timestamp, label: str) -> dict[str, Any]:
    frame = result["equity"].set_index("date").loc[start:end]
    if len(frame) < 2:
        return {"period": label, "available": False}
    values = frame["equity"].astype(float)
    benchmark = frame["benchmark_equity"].astype(float)
    returns = values.pct_change(fill_method=None).dropna()
    benchmark_returns = benchmark.pct_change(fill_method=None).dropna()
    years = max((values.index[-1] - values.index[0]).days / 365.25, 1 / 252)
    cagr = float((values.iloc[-1] / values.iloc[0]) ** (1 / years) - 1)
    benchmark_cagr = float((benchmark.iloc[-1] / benchmark.iloc[0]) ** (1 / years) - 1)
    mdd = float((values / values.cummax() - 1).min())
    benchmark_mdd = float((benchmark / benchmark.cummax() - 1).min())
    volatility = float(returns.std() * math.sqrt(252))
    downside = float(returns.loc[returns.lt(0)].std() * math.sqrt(252))
    transactions = result["transactions"]
    period_transactions = transactions.loc[
        pd.to_datetime(transactions["execution_date"]).between(values.index[0], values.index[-1])
    ] if not transactions.empty else transactions
    realized = pd.to_numeric(period_transactions.get("realized_pnl"), errors="coerce").dropna()
    gross_profit = float(realized.loc[realized.gt(0)].sum())
    gross_loss = float(-realized.loc[realized.lt(0)].sum())
    return {
        "period": label,
        "available": True,
        "start": values.index[0],
        "end": values.index[-1],
        "years": years,
        "total_return": float(values.iloc[-1] / values.iloc[0] - 1),
        "cagr": cagr,
        "benchmark_cagr": benchmark_cagr,
        "excess_cagr_pp": (cagr - benchmark_cagr) * 100,
        "max_drawdown": mdd,
        "benchmark_max_drawdown": benchmark_mdd,
        "drawdown_difference_pp": (mdd - benchmark_mdd) * 100,
        "annualized_volatility": volatility,
        "sharpe_zero_rate": float(returns.mean() * 252 / volatility) if volatility else np.nan,
        "sortino_zero_rate": float(returns.mean() * 252 / downside) if downside else np.nan,
        "calmar": float(cagr / abs(mdd)) if mdd else np.nan,
        "benchmark_calmar": float(benchmark_cagr / abs(benchmark_mdd)) if benchmark_mdd else np.nan,
        "realized_profit_factor": gross_profit / gross_loss if gross_loss else np.nan,
        "average_cash_weight": float((frame["cash"] / frame["equity"]).mean()),
        "transactions": int(len(period_transactions)),
        "transaction_cost": float(period_transactions["fee"].sum()) if not period_transactions.empty else 0.0,
    }


def _legacy_scores(
    panel: PricePanel,
    snapshots: dict[pd.Timestamp, pd.DataFrame],
    theme_definitions: dict[str, dict[str, Any]],
    theme_histories: dict[str, pd.Series],
) -> dict[pd.Timestamp, pd.DataFrame]:
    theme_strength, ticker_themes = build_theme_strength(
        panel, list(snapshots), theme_definitions, theme_histories
    )
    latest = pd.read_parquet(
        sorted((PROJECT_ROOT / "data" / "raw" / "us_live" / "universe_snapshots").glob("sp500_*.parquet"))[-1]
    )
    sector_map = latest.drop_duplicates("ticker").set_index("ticker")["sector"].astype(str).to_dict()
    scored = score_snapshots(
        snapshots, theme_strength, ticker_themes, sector_map, theme_weight=0.15
    )
    for frame in scored.values():
        frame["theme"] = frame["themes"].str.split(", ").str[0]
        frame["theme"] = frame.apply(
            lambda row: row["theme"] if row["theme"] != "unmapped" else f"Unmapped::{row['ticker']}", axis=1
        )
        frame["vol_63"] = frame["vol_63"].astype(float)
    return scored


def _stage_period_rows(
    spec: StageSpec,
    result: dict[str, Any],
    as_of: pd.Timestamp,
) -> list[dict[str, Any]]:
    periods = {
        "development_through_2024": pd.Timestamp("2019-08-14"),
        "holdout_2025_present": HOLDOUT_START,
        "trailing_5y": as_of - pd.DateOffset(years=5),
        "trailing_7y": as_of - pd.DateOffset(years=7),
    }
    rows: list[dict[str, Any]] = []
    for period, start in periods.items():
        end = pd.Timestamp("2024-12-31") if period == "development_through_2024" else as_of
        rows.append({"strategy": spec.name, "label": spec.label, **window_metrics(result, start, end, period)})
    return rows


def run_improvement_research(
    *,
    output_dir: Path = DEFAULT_OUTPUT,
    download_missing: bool = False,
) -> dict[str, Any]:
    output_dir.mkdir(parents=True, exist_ok=True)
    panel, coverage, _, supplemental_failures = load_recent_panel(
        download_missing=download_missing
    )
    as_of = pd.Timestamp(panel.calendar.max())
    completed_month_end = as_of.to_period("M").start_time - pd.Timedelta(days=1)
    snapshots = build_monthly_snapshots(
        panel, start=pd.Timestamp("2018-12-01"), end=completed_month_end
    )
    theme_definitions = load_theme_definitions()
    theme_histories, theme_failures = ensure_theme_proxy_history(
        theme_definitions, start=pd.Timestamp("2018-01-01"), end=as_of, download_missing=download_missing
    )
    sector_histories, sector_failures = ensure_theme_proxy_history(
        _proxy_definition(SECTOR_PROXIES), start=pd.Timestamp("2018-01-01"), end=as_of, download_missing=download_missing
    )
    point_in_time, assignments = build_point_in_time_scores(
        panel, snapshots, theme_definitions, theme_histories, sector_histories
    )

    legacy = StageSpec("s0_legacy_mapping", "reference: current fixed theme mapping")
    results: dict[str, dict[str, Any]] = {}
    comparison_rows: list[dict[str, Any]] = []

    def record(spec: StageSpec, scores: dict[pd.Timestamp, pd.DataFrame] | None = None) -> dict[str, Any]:
        LOGGER.info("Backtesting %s", spec.name)
        result = run_policy_backtest(
            panel,
            scores if scores is not None else _scored_for_stage(point_in_time, spec),
            spec,
        )
        results[spec.name] = result
        comparison_rows.extend(_stage_period_rows(spec, result, as_of))
        return result

    def development_row(name: str) -> pd.Series:
        frame = pd.DataFrame(comparison_rows)
        return frame.loc[
            frame["strategy"].eq(name)
            & frame["period"].eq("development_through_2024")
        ].iloc[0]

    def passes_increment(candidate_name: str, parent_name: str) -> bool:
        candidate = development_row(candidate_name)
        parent = development_row(parent_name)
        return bool(
            float(candidate["calmar"]) >= float(parent["calmar"])
            and float(candidate["cagr"]) >= float(parent["cagr"]) - 0.005
        )

    record(legacy, _legacy_scores(panel, snapshots, theme_definitions, theme_histories))
    stage2 = StageSpec("s2_pit_hybrid", "2. corrected point-in-time hybrid")
    record(stage2)
    active_spec = stage2
    active_result = results[stage2.name]
    first_development = development_row(stage2.name)
    decision_rows: list[dict[str, Any]] = [
        {
            "strategy": stage2.name,
            "parent": "corrected baseline",
            "development_cagr": float(first_development["cagr"]),
            "development_max_drawdown": float(first_development["max_drawdown"]),
            "development_calmar": float(first_development["calmar"]),
            "accepted_vs_parent": True,
        }
    ]

    incremental_changes = [
        {
            "name": "s3_sector_residual",
            "label": "3. candidate: sector strength and residual momentum",
            "changes": {"use_sector_residual": True},
        },
        {
            "name": "s4_theme_cap",
            "label": "4. candidate: maximum one name per mapped theme",
            "changes": {"max_per_theme": 1},
        },
        {
            "name": "s5_risk_weighted",
            "label": "5. candidate: capped inverse-volatility weights",
            "changes": {"weighting": "risk_adjusted"},
        },
        {
            "name": "s6_volatility_cash",
            "label": "6. candidate: volatility-based cash allocation",
            "changes": {"exposure": "volatility"},
        },
    ]
    for change in incremental_changes:
        parent_name = active_spec.name
        candidate = replace(
            active_spec,
            name=str(change["name"]),
            label=str(change["label"]),
            **dict(change["changes"]),
        )
        record(candidate)
        accepted = passes_increment(candidate.name, parent_name)
        row = development_row(candidate.name)
        decision_rows.append(
            {
                "strategy": candidate.name,
                "parent": parent_name,
                "development_cagr": float(row["cagr"]),
                "development_max_drawdown": float(row["max_drawdown"]),
                "development_calmar": float(row["calmar"]),
                "accepted_vs_parent": accepted,
            }
        )
        if accepted:
            active_spec = candidate
            active_result = results[candidate.name]

    stop_candidates = [
        replace(active_spec, name="s7_stop_keep", label="7a. stop validation: keep prior rule"),
        replace(active_spec, name="s7_stop_none", label="7b. stop validation: none", stop="none"),
        replace(active_spec, name="s7_stop_fixed", label="7c. stop validation: fixed 12/15", stop="fixed"),
        replace(active_spec, name="s7_stop_volatility", label="7d. stop validation: volatility adjusted", stop="volatility"),
    ]
    for spec in stop_candidates:
        record(spec)

    comparison = pd.DataFrame(comparison_rows)
    development = comparison.loc[
        comparison["period"].eq("development_through_2024")
        & comparison["strategy"].isin([spec.name for spec in stop_candidates])
    ].copy()
    active_development = development_row(active_spec.name)
    eligible_stops = development.loc[
        development["cagr"].ge(float(active_development["cagr"]) - 0.005)
        & development["calmar"].ge(float(active_development["calmar"]))
    ]
    chosen_stop_name = str(
        (eligible_stops if not eligible_stops.empty else development)
        .sort_values(["calmar", "cagr"], ascending=False)
        .iloc[0]["strategy"]
    )
    chosen_stop = next(spec for spec in stop_candidates if spec.name == chosen_stop_name)
    chosen_stop_row = development_row(chosen_stop.name)
    decision_rows.append(
        {
            "strategy": chosen_stop.name,
            "parent": active_spec.name,
            "development_cagr": float(chosen_stop_row["cagr"]),
            "development_max_drawdown": float(chosen_stop_row["max_drawdown"]),
            "development_calmar": float(chosen_stop_row["calmar"]),
            "accepted_vs_parent": bool(chosen_stop.name != "s7_stop_keep"),
        }
    )
    active_spec = chosen_stop
    active_result = results[chosen_stop.name]

    final_spec = replace(
        chosen_stop,
        name="s8_macro_full_stack",
        label="8. candidate: lagged market-macro overlay; news/LLM shadow only",
        macro_overlay=True,
    )
    record(final_spec)
    comparison = pd.DataFrame(comparison_rows)
    macro_accepted = passes_increment(final_spec.name, active_spec.name)
    macro_row = development_row(final_spec.name)
    decision_rows.append(
        {
            "strategy": final_spec.name,
            "parent": active_spec.name,
            "development_cagr": float(macro_row["cagr"]),
            "development_max_drawdown": float(macro_row["max_drawdown"]),
            "development_calmar": float(macro_row["calmar"]),
            "accepted_vs_parent": macro_accepted,
        }
    )
    if macro_accepted:
        active_spec = final_spec
        active_result = results[final_spec.name]

    final_periods = comparison.loc[
        comparison["strategy"].eq(active_spec.name)
        & comparison["period"].isin(["trailing_5y", "trailing_7y"])
    ]
    performance_gate = bool(
        final_periods["excess_cagr_pp"].ge(0).all()
        and final_periods["calmar"].ge(final_periods["benchmark_calmar"]).all()
    )
    data_gate = bool(coverage["price_coverage"].min() >= 0.98)
    gate = performance_gate and data_gate
    news_files = sorted(
        (PROJECT_ROOT / "data" / "raw" / "us_market" / "news").glob("news_*.json")
    )
    decision = {
        "as_of": as_of,
        "benchmark": "IVV adjusted total return",
        "initial_capital": INITIAL_CAPITAL,
        "maximum_positions": MAX_POSITIONS,
        "execution": "signals at close, execution at next close, 0.10% each side, fractional 0.001 shares",
        "point_in_time_membership": True,
        "point_in_time_theme_and_sector_method": "trailing 126-session residual-return correlation to ETF proxies; no current constituent label used",
        "minimum_monthly_price_coverage": float(coverage["price_coverage"].min()),
        "supplemental_failures": len(supplemental_failures),
        "delisted_price_convention": "verified dated corporate actions only; unknown missing prices block the backtest; cash is spendable only on payment date",
        "chosen_stop_using_data_through_2024": chosen_stop.name,
        "accepted_strategy_using_data_through_2024": active_spec.name,
        "news_llm_status": "shadow_only_not_backtested",
        "news_archive_files": len(news_files),
        "news_llm_reason": "No timestamped historical archive covering the test period; contribution is fixed at zero to prevent fabricated hindsight.",
        "strict_production_gate": "net CAGR >= IVV and Calmar >= IVV in both trailing 5y and 7y",
        "performance_gate_passed": performance_gate,
        "data_coverage_gate_passed": data_gate,
        "strict_production_gate_passed": gate,
        "production_change_recommended": gate,
        "data_quality_status": "provisional" if coverage["price_coverage"].min() < 0.98 else "passed",
        "theme_proxy_failures": theme_failures,
        "sector_proxy_failures": sector_failures,
    }

    equity_frames = [result["equity"] for result in results.values()]
    transaction_frames = [result["transactions"] for result in results.values() if not result["transactions"].empty]
    selection_frames = [result["selections"] for result in results.values() if not result["selections"].empty]
    atomic_write_csv(comparison, output_dir / "stage_comparison.csv")
    atomic_write_csv(pd.DataFrame(decision_rows), output_dir / "stage_acceptance.csv")
    atomic_write_csv(coverage, output_dir / "membership_price_coverage.csv")
    atomic_write_csv(assignments, output_dir / "point_in_time_assignments.csv")
    atomic_write_parquet(pd.concat(equity_frames, ignore_index=True), output_dir / "equity_curves.parquet")
    atomic_write_csv(pd.concat(transaction_frames, ignore_index=True), output_dir / "transactions.csv")
    atomic_write_csv(pd.concat(selection_frames, ignore_index=True), output_dir / "selection_audit.csv")
    atomic_write_parquet(active_result["equity"], output_dir / "adopted_equity.parquet")
    atomic_write_csv(active_result["transactions"], output_dir / "adopted_transactions.csv")
    atomic_write_csv(active_result["selections"], output_dir / "adopted_selection_audit.csv")
    write_json(decision, output_dir / "decision.json")
    write_json(
        {
            "status": "shadow_only",
            "backtest_weight": 0.0,
            "required_fields": ["published_at", "retrieved_at", "source", "url", "text_hash", "llm_model", "prompt_version", "risk_score"],
            "activation_requirement": "at least one full timestamped market cycle followed by walk-forward validation",
        },
        output_dir / "news_llm_shadow_policy.json",
    )
    return {
        "comparison": comparison,
        "decision": decision,
        "output_dir": output_dir,
        "results": results,
    }


def parse_args(argv: list[str] | None = None) -> argparse.Namespace:
    parser = argparse.ArgumentParser(description="Run sequential US strategy improvements")
    parser.add_argument("--output-dir", type=Path, default=DEFAULT_OUTPUT)
    parser.add_argument("--download-missing", action="store_true")
    return parser.parse_args(argv)


def main(argv: list[str] | None = None) -> int:
    args = parse_args(argv)
    logging.basicConfig(level=logging.INFO, format="%(asctime)s | %(levelname)s | %(message)s")
    result = run_improvement_research(
        output_dir=args.output_dir, download_missing=args.download_missing
    )
    print(json.dumps(result["decision"], ensure_ascii=False, default=str, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
