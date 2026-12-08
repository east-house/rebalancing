"""Bias-aware research for a concentrated US long-only portfolio.

This module is intentionally separate from the market and portfolio reports.  It
does not create Markdown or HTML.  Its only job is to compare a small set of
pre-declared, explainable five-stock strategies against an adjusted SPY buy-and-
hold benchmark.

The primary study uses Qlib's historical S&P 500 membership ranges through
2020-11-10.  A current-constituent study is produced only as a secondary check
and is explicitly labelled as survivorship biased.
"""

from __future__ import annotations

import argparse
import json
import logging
import math
from dataclasses import asdict, dataclass
from pathlib import Path
from typing import Any, Iterable

import numpy as np
import pandas as pd

from src.us_concentrated_strategy import PROJECT_ROOT, STOCK_CACHE, UNIVERSE_CACHE
from src.utils import atomic_write_csv, atomic_write_parquet, write_json


LOGGER = logging.getLogger(__name__)
QLIB_PROVIDER = PROJECT_ROOT / "data" / "qlib" / "us_data"
DEFAULT_OUTPUT = PROJECT_ROOT / "data" / "results" / "long_only_research"


@dataclass(frozen=True)
class StrategySpec:
    """One pre-declared signal and turnover policy."""

    name: str
    label: str
    frequency: str
    hold_rank: int
    score_weights: dict[str, float]
    max_pairwise_correlation: float | None = None


@dataclass
class PricePanel:
    """Adjusted price matrices plus point-in-time eligibility intervals."""

    calendar: pd.DatetimeIndex
    open: pd.DataFrame
    close: pd.DataFrame
    raw_close: pd.DataFrame
    dollar_volume: pd.DataFrame
    membership: pd.DataFrame
    source: str
    survivorship_bias: bool
    limitation: str
    quality_audit: dict[str, Any] | None = None
    high: pd.DataFrame | None = None
    low: pd.DataFrame | None = None


STRATEGIES: tuple[StrategySpec, ...] = (
    StrategySpec(
        name="momentum_12_1_quarterly",
        label="12-1 momentum, quarterly top five",
        frequency="quarterly",
        hold_rank=5,
        score_weights={"rank_mom_12_1": 1.0},
    ),
    StrategySpec(
        name="multi_momentum_quarterly",
        label="12-1/6-1/3-1 momentum, quarterly top five",
        frequency="quarterly",
        hold_rank=5,
        score_weights={
            "rank_mom_12_1": 0.50,
            "rank_mom_6_1": 0.30,
            "rank_mom_3_1": 0.20,
        },
    ),
    StrategySpec(
        name="multi_momentum_quarterly_buffer",
        label="Multi-horizon momentum, quarterly rank-10 hold buffer",
        frequency="quarterly",
        hold_rank=10,
        score_weights={
            "rank_mom_12_1": 0.50,
            "rank_mom_6_1": 0.30,
            "rank_mom_3_1": 0.20,
        },
    ),
    StrategySpec(
        name="multi_momentum_monthly_buffer",
        label="Multi-horizon momentum, monthly rank-10 hold buffer",
        frequency="monthly",
        hold_rank=10,
        score_weights={
            "rank_mom_12_1": 0.50,
            "rank_mom_6_1": 0.30,
            "rank_mom_3_1": 0.20,
        },
    ),
    StrategySpec(
        name="stable_momentum_quarterly_buffer",
        label="Momentum plus trend and stability, quarterly rank-10 buffer",
        frequency="quarterly",
        hold_rank=10,
        score_weights={
            "rank_mom_12_1": 0.50,
            "rank_mom_6_1": 0.25,
            "rank_trend_200": 0.15,
            "rank_low_vol_63": 0.10,
        },
    ),
    StrategySpec(
        name="risk_adjusted_momentum_quarterly_buffer",
        label="Risk-adjusted momentum, quarterly rank-10 buffer",
        frequency="quarterly",
        hold_rank=10,
        score_weights={
            "rank_risk_adjusted_momentum": 0.65,
            "rank_mom_6_1": 0.20,
            "rank_trend_200": 0.15,
        },
    ),
    # Round-two turnover controls.  The first research pass showed that the
    # quarterly rank-10 rules repeatedly sold long-lived winners after ordinary
    # pullbacks.  These variants change only holding patience, not the signal.
    StrategySpec(
        name="momentum_12_1_quarterly_hold20",
        label="12-1 momentum, quarterly rank-20 hold buffer",
        frequency="quarterly",
        hold_rank=20,
        score_weights={"rank_mom_12_1": 1.0},
    ),
    StrategySpec(
        name="multi_momentum_quarterly_hold20",
        label="Multi-horizon momentum, quarterly rank-20 hold buffer",
        frequency="quarterly",
        hold_rank=20,
        score_weights={
            "rank_mom_12_1": 0.50,
            "rank_mom_6_1": 0.30,
            "rank_mom_3_1": 0.20,
        },
    ),
    StrategySpec(
        name="multi_momentum_semiannual_hold20",
        label="Multi-horizon momentum, semiannual rank-20 hold buffer",
        frequency="semiannual",
        hold_rank=20,
        score_weights={
            "rank_mom_12_1": 0.50,
            "rank_mom_6_1": 0.30,
            "rank_mom_3_1": 0.20,
        },
    ),
    StrategySpec(
        name="momentum_12_1_annual",
        label="12-1 momentum, annual top five",
        frequency="annual",
        hold_rank=5,
        score_weights={"rank_mom_12_1": 1.0},
    ),
    StrategySpec(
        name="multi_momentum_annual",
        label="Multi-horizon momentum, annual top five",
        frequency="annual",
        hold_rank=5,
        score_weights={
            "rank_mom_12_1": 0.50,
            "rank_mom_6_1": 0.30,
            "rank_mom_3_1": 0.20,
        },
    ),
    StrategySpec(
        name="stable_momentum_annual_hold10",
        label="Momentum plus trend and stability, annual rank-10 buffer",
        frequency="annual",
        hold_rank=10,
        score_weights={
            "rank_mom_12_1": 0.50,
            "rank_mom_6_1": 0.25,
            "rank_trend_200": 0.15,
            "rank_low_vol_63": 0.10,
        },
    ),
    StrategySpec(
        name="stable_momentum_annual_corr80_hold10",
        label="Annual stable momentum with 0.80 correlation cap and rank-10 buffer",
        frequency="annual",
        hold_rank=10,
        score_weights={
            "rank_mom_12_1": 0.50,
            "rank_mom_6_1": 0.25,
            "rank_trend_200": 0.15,
            "rank_low_vol_63": 0.10,
        },
        max_pairwise_correlation=0.80,
    ),
)


def _read_qlib_field(
    provider: Path, ticker: str, field: str, calendar: pd.DatetimeIndex
) -> pd.Series:
    path = provider / "features" / ticker.lower() / f"{field}.day.bin"
    if not path.exists():
        return pd.Series(dtype="float32")
    values = np.fromfile(path, dtype="<f4")
    if len(values) < 2:
        return pd.Series(dtype="float32")
    start = int(values[0])
    data = values[1:]
    dates = calendar[start : start + len(data)]
    return pd.Series(data, index=dates, dtype="float32")


def _repair_qlib_stock_series(
    stored_close: pd.Series,
    stored_open: pd.Series,
    factor: pd.Series,
) -> tuple[pd.Series, pd.Series, pd.Series, int, bool]:
    """Repair discontinuous adjustment factors and flag unresolved price jumps."""

    raw_close = stored_close / factor
    raw_open = stored_open / factor
    stored_return = stored_close.pct_change(fill_method=None)
    raw_return = raw_close.pct_change(fill_method=None)
    repair = stored_return.abs().gt(0.50) | raw_return.abs().gt(0.50)
    use_raw = repair & raw_return.abs().lt(stored_return.abs())
    clean_return = stored_return.where(~use_raw, raw_return)
    unresolved = bool(clean_return.abs().max(skipna=True) >= 1.0)
    if unresolved:
        return pd.Series(dtype=float), pd.Series(dtype=float), raw_close, int(use_raw.sum()), True
    wealth = (1 + clean_return.fillna(0.0)).cumprod()
    valid = stored_close.notna() & raw_close.notna()
    wealth = wealth.where(valid)
    latest_date = wealth.last_valid_index()
    if latest_date is None or wealth.loc[latest_date] <= 0:
        return pd.Series(dtype=float), pd.Series(dtype=float), raw_close, int(use_raw.sum()), True
    clean_close = wealth / float(wealth.loc[latest_date]) * float(raw_close.loc[latest_date])
    clean_open = clean_close * (raw_open / raw_close)
    return clean_close, clean_open, raw_close, int(use_raw.sum()), False


def load_qlib_panel(provider: Path = QLIB_PROVIDER) -> PricePanel:
    """Load adjusted prices and historical S&P membership from local Qlib data."""

    calendar_path = provider / "calendars" / "day.txt"
    membership_path = provider / "instruments" / "sp500.txt"
    if not calendar_path.exists() or not membership_path.exists():
        raise FileNotFoundError("Qlib US provider or S&P 500 membership file is missing")

    calendar = pd.DatetimeIndex(pd.to_datetime(calendar_path.read_text().splitlines()))
    membership = pd.read_csv(
        membership_path,
        sep="\t",
        names=["ticker", "start", "end"],
        dtype={"ticker": str},
    )
    membership["start"] = pd.to_datetime(membership["start"])
    membership["end"] = pd.to_datetime(membership["end"])
    tickers = sorted(set(membership["ticker"].astype(str)))

    open_columns: dict[str, pd.Series] = {}
    close_columns: dict[str, pd.Series] = {}
    raw_close_columns: dict[str, pd.Series] = {}
    dollar_volume_columns: dict[str, pd.Series] = {}
    excluded_tickers: list[str] = []
    repaired_return_rows = 0
    requested = tickers + ["SPY"]
    for number, ticker in enumerate(requested, start=1):
        factor = _read_qlib_field(provider, ticker, "factor", calendar).replace(0, np.nan)
        stored_close = _read_qlib_field(provider, ticker, "close", calendar)
        stored_open = _read_qlib_field(provider, ticker, "open", calendar)
        stored_volume = _read_qlib_field(provider, ticker, "volume", calendar)
        usable_factor = factor.dropna()
        if stored_close.empty or usable_factor.empty:
            continue
        raw_close = stored_close / factor
        raw_open = stored_open / factor
        if ticker == "SPY":
            # SPY's factor path is stable, so retain its dividend-adjusted total
            # return series as the conservative benchmark.
            anchor_factor = float(usable_factor.iloc[-1])
            clean_close = stored_close / anchor_factor
            clean_open = stored_open / anchor_factor
        else:
            # Several old/delisted Qlib names contain discontinuous adjustment
            # factors.  On corporate-action-sized days choose the less extreme
            # of stored and raw returns, then rebuild one continuous adjusted
            # series.  If both alternatives still imply a >=100% daily move,
            # exclude the ticker as unusable rather than accept fake wealth.
            clean_close, clean_open, raw_close, repaired, unresolved = _repair_qlib_stock_series(
                stored_close, stored_open, factor
            )
            repaired_return_rows += repaired
            if unresolved:
                excluded_tickers.append(ticker)
                continue
        close_columns[ticker] = clean_close.astype("float32")
        open_columns[ticker] = clean_open.astype("float32")
        raw_close_columns[ticker] = raw_close.astype("float32")
        dollar_volume_columns[ticker] = (stored_close * stored_volume).astype("float32")
        if number % 150 == 0:
            LOGGER.info("Loaded Qlib fields for %d/%d symbols", number, len(requested))

    if "SPY" not in close_columns:
        raise RuntimeError("Adjusted SPY data is required for the benchmark")
    available = sorted(set(close_columns) - {"SPY"})
    membership = membership.loc[membership["ticker"].isin(available)].copy()
    return PricePanel(
        calendar=calendar,
        open=pd.DataFrame(open_columns, index=calendar, dtype="float32"),
        close=pd.DataFrame(close_columns, index=calendar, dtype="float32"),
        raw_close=pd.DataFrame(raw_close_columns, index=calendar, dtype="float32"),
        dollar_volume=pd.DataFrame(dollar_volume_columns, index=calendar, dtype="float32"),
        membership=membership,
        source="Qlib US daily data with historical S&P 500 membership ranges",
        survivorship_bias=False,
        limitation="Qlib calendar ends on 2020-11-10; fundamentals and sectors are unavailable point-in-time",
        quality_audit={
            "corporate_action_rows_repaired": repaired_return_rows,
            "tickers_excluded_for_unresolved_100pct_daily_moves": sorted(excluded_tickers),
            "stock_return_basis": "repaired adjusted return series",
            "benchmark_return_basis": "SPY adjusted total return",
        },
    )


def load_current_snapshot_panel() -> PricePanel:
    """Load cached current S&P members for a labelled secondary backtest."""

    snapshots = sorted(UNIVERSE_CACHE.glob("sp500_*.parquet"))
    if not snapshots:
        raise FileNotFoundError("Current S&P 500 snapshot cache is missing")
    universe = pd.read_parquet(snapshots[-1])
    universe["date_added"] = pd.to_datetime(universe["date_added"], errors="coerce")
    tickers = sorted(set(universe["ticker"].astype(str)))
    rows: list[pd.DataFrame] = []
    for ticker in tickers + ["SPY"]:
        path = STOCK_CACHE / f"{ticker.replace('.', '_')}.parquet"
        if not path.exists():
            continue
        item = pd.read_parquet(path)
        required = {"date", "open", "close", "volume"}
        if not required.issubset(item.columns):
            continue
        item = item[["date", "open", "close", "volume"]].copy()
        item["date"] = pd.to_datetime(item["date"])
        item["ticker"] = ticker
        rows.append(item)
    if not rows:
        raise RuntimeError("No cached current-constituent prices were available")

    prices = pd.concat(rows, ignore_index=True).drop_duplicates(["date", "ticker"], keep="last")
    calendar = pd.DatetimeIndex(sorted(prices["date"].unique()))
    open_matrix = prices.pivot(index="date", columns="ticker", values="open").reindex(calendar)
    close_matrix = prices.pivot(index="date", columns="ticker", values="close").reindex(calendar)
    volume_matrix = prices.pivot(index="date", columns="ticker", values="volume").reindex(calendar)
    membership = universe[["ticker", "date_added"]].rename(columns={"date_added": "start"})
    membership["start"] = membership["start"].fillna(calendar.min())
    membership["end"] = calendar.max()
    return PricePanel(
        calendar=calendar,
        open=open_matrix.astype("float32"),
        close=close_matrix.astype("float32"),
        raw_close=close_matrix.astype("float32"),
        dollar_volume=(close_matrix * volume_matrix).astype("float32"),
        membership=membership[["ticker", "start", "end"]],
        source=f"Cached current S&P 500 snapshot {snapshots[-1].name}",
        survivorship_bias=True,
        limitation=(
            "Removed constituents are absent. Published addition dates reduce but do not remove "
            "current-constituent survivorship bias."
        ),
        quality_audit={
            "corporate_action_rows_repaired": 0,
            "tickers_excluded_for_unresolved_100pct_daily_moves": [],
            "stock_return_basis": "cached Yahoo adjusted OHLC",
            "benchmark_return_basis": "cached Yahoo adjusted SPY",
        },
    )


def _month_end_dates(
    calendar: pd.DatetimeIndex, start: pd.Timestamp, end: pd.Timestamp
) -> list[pd.Timestamp]:
    dates = pd.Series(calendar[(calendar >= start) & (calendar <= end)])
    if dates.empty:
        return []
    result = dates.groupby(dates.dt.to_period("M")).max()
    return [pd.Timestamp(value) for value in result]


def _members_on_date(membership: pd.DataFrame, date: pd.Timestamp) -> set[str]:
    active = membership.loc[
        membership["start"].le(date) & membership["end"].ge(date), "ticker"
    ]
    return set(active.astype(str))


def build_monthly_snapshots(
    panel: PricePanel,
    *,
    start: pd.Timestamp,
    end: pd.Timestamp,
    top_liquid_names: int = 200,
    minimum_price: float = 10.0,
    minimum_dollar_volume: float = 25_000_000.0,
    maximum_annualized_volatility: float = 0.80,
) -> dict[pd.Timestamp, pd.DataFrame]:
    """Build monthly cross-sections using information available on each date."""

    stock_columns = [column for column in panel.close.columns if column != "SPY"]
    close = panel.close[stock_columns]
    daily_returns = close.pct_change(fill_method=None)
    features = {
        "mom_12_1": close.shift(21) / close.shift(252) - 1,
        "mom_6_1": close.shift(21) / close.shift(126) - 1,
        "mom_3_1": close.shift(21) / close.shift(63) - 1,
        "vol_63": daily_returns.rolling(63, min_periods=50).std() * math.sqrt(252),
        "trend_200": close / close.rolling(200, min_periods=180).mean() - 1,
        "adv_63": panel.dollar_volume[stock_columns].rolling(63, min_periods=40).mean(),
    }
    snapshots: dict[pd.Timestamp, pd.DataFrame] = {}
    for date in _month_end_dates(panel.calendar, start, end):
        members = _members_on_date(panel.membership, date)
        frame = pd.DataFrame(
            {name: matrix.loc[date] for name, matrix in features.items()}
        )
        frame["raw_close"] = panel.raw_close.loc[date, stock_columns]
        frame.index.name = "ticker"
        frame = frame.loc[frame.index.isin(members)].dropna(
            subset=["mom_12_1", "mom_6_1", "mom_3_1", "vol_63", "trend_200", "adv_63", "raw_close"]
        )
        frame = frame.loc[
            frame["raw_close"].ge(minimum_price)
            & frame["adv_63"].ge(minimum_dollar_volume)
            & frame["vol_63"].le(maximum_annualized_volatility)
        ]
        frame = frame.nlargest(top_liquid_names, "adv_63").copy()
        if len(frame) < 5:
            continue
        frame["risk_adjusted_momentum"] = frame["mom_12_1"] / frame["vol_63"].clip(lower=0.08)
        higher_is_better = {
            "mom_12_1": "rank_mom_12_1",
            "mom_6_1": "rank_mom_6_1",
            "mom_3_1": "rank_mom_3_1",
            "trend_200": "rank_trend_200",
            "risk_adjusted_momentum": "rank_risk_adjusted_momentum",
        }
        for source, target in higher_is_better.items():
            frame[target] = frame[source].rank(pct=True, method="average")
        frame["rank_low_vol_63"] = (-frame["vol_63"]).rank(pct=True, method="average")
        snapshots[date] = frame.reset_index()
    return snapshots


def _uses_signal_date(date: pd.Timestamp, frequency: str) -> bool:
    if frequency == "monthly":
        return True
    if frequency == "quarterly":
        return date.month in {3, 6, 9, 12}
    if frequency == "semiannual":
        return date.month in {6, 12}
    if frequency == "annual":
        return date.month == 12
    raise ValueError(f"Unknown frequency: {frequency}")


def build_selections(
    snapshots: dict[pd.Timestamp, pd.DataFrame],
    spec: StrategySpec,
    *,
    max_positions: int = 5,
    close_history: pd.DataFrame | None = None,
) -> tuple[dict[pd.Timestamp, list[str]], pd.DataFrame]:
    """Apply one score and optional rank buffer without looking forward."""

    held: list[str] = []
    selections: dict[pd.Timestamp, list[str]] = {}
    rows: list[dict[str, Any]] = []
    for date, raw in sorted(snapshots.items()):
        if not _uses_signal_date(date, spec.frequency):
            continue
        frame = raw.copy()
        frame["score"] = 0.0
        for column, weight in spec.score_weights.items():
            frame["score"] += float(weight) * frame[column]
        frame = frame.sort_values(["score", "adv_63", "ticker"], ascending=[False, False, True])
        frame["rank"] = np.arange(1, len(frame) + 1)
        rank_map = frame.set_index("ticker")["rank"].to_dict()
        correlation: pd.DataFrame | None = None
        if spec.max_pairwise_correlation is not None:
            if close_history is None:
                raise ValueError("Correlation-capped strategies require close history")
            candidates = [ticker for ticker in frame["ticker"].astype(str) if ticker in close_history]
            correlation = (
                close_history.loc[:date, candidates]
                .tail(127)
                .pct_change(fill_method=None)
                .corr(min_periods=60)
            )

        def compatible(existing: list[str], ticker: str) -> bool:
            if correlation is None or not existing:
                return True
            values = correlation.reindex(index=existing, columns=[ticker])[ticker].dropna()
            return bool(values.empty or values.abs().max() < float(spec.max_pairwise_correlation))

        kept_candidates = [
            ticker for ticker in held if rank_map.get(ticker, math.inf) <= spec.hold_rank
        ]
        kept_candidates.sort(key=lambda ticker: rank_map[ticker])
        kept: list[str] = []
        for ticker in kept_candidates:
            if compatible(kept, ticker):
                kept.append(ticker)
        selected = kept[:max_positions]
        for ticker in frame["ticker"].astype(str):
            if ticker not in selected and compatible(selected, ticker):
                selected.append(ticker)
            if len(selected) == max_positions:
                break
        held = selected
        selections[date] = selected
        selected_set = set(selected)
        for row in frame.head(max(spec.hold_rank, max_positions)).itertuples(index=False):
            rows.append(
                {
                    "strategy": spec.name,
                    "signal_date": date,
                    "ticker": row.ticker,
                    "rank": int(row.rank),
                    "score": float(row.score),
                    "selected": row.ticker in selected_set,
                }
            )
    return selections, pd.DataFrame(rows)


def _next_trading_date(calendar: pd.DatetimeIndex, date: pd.Timestamp) -> pd.Timestamp | None:
    location = int(calendar.searchsorted(date, side="right"))
    return pd.Timestamp(calendar[location]) if location < len(calendar) else None


def run_backtest(
    panel: PricePanel,
    selections: dict[pd.Timestamp, list[str]],
    *,
    strategy_name: str,
    initial_capital: float = 21_000.0,
    each_side_cost: float = 0.001,
    integer_shares: bool = True,
    max_positions: int = 5,
) -> dict[str, Any]:
    """Trade at the next open, remain long-only, and never use market timing."""

    execution_map: dict[pd.Timestamp, tuple[pd.Timestamp, list[str]]] = {}
    for signal_date, names in selections.items():
        execution_date = _next_trading_date(panel.calendar, signal_date)
        if execution_date is not None:
            execution_map[execution_date] = (signal_date, names)
    if not execution_map:
        raise ValueError("No executable selections")

    first_date = min(execution_map)
    dates = panel.calendar[(panel.calendar >= first_date)]
    last_close: dict[str, float] = {}
    shares: dict[str, float] = {}
    cash = float(initial_capital)
    equity_rows: list[dict[str, Any]] = []
    transactions: list[dict[str, Any]] = []

    for date in dates:
        open_row = panel.open.loc[date]
        close_row = panel.close.loc[date]
        if date in execution_map:
            signal_date, desired = execution_map[date]
            desired = desired[:max_positions]
            marked_open = cash
            for ticker, quantity in shares.items():
                price = open_row.get(ticker, np.nan)
                if pd.isna(price):
                    price = last_close.get(ticker, np.nan)
                if pd.notna(price):
                    marked_open += quantity * float(price)
            target_value = marked_open / max(len(desired), 1)
            target_shares: dict[str, float] = {}
            for ticker in desired:
                price = open_row.get(ticker, np.nan)
                if pd.isna(price) or price <= 0:
                    continue
                quantity = target_value / float(price)
                target_shares[ticker] = math.floor(quantity) if integer_shares else quantity

            orders: list[tuple[str, float, float]] = []
            for ticker in sorted(set(shares) | set(target_shares)):
                price = open_row.get(ticker, np.nan)
                if pd.isna(price) or price <= 0:
                    price = last_close.get(ticker, np.nan)
                if pd.isna(price) or price <= 0:
                    continue
                delta = target_shares.get(ticker, 0.0) - shares.get(ticker, 0.0)
                if abs(delta) > 1e-12:
                    orders.append((ticker, float(delta), float(price)))
            orders.sort(key=lambda item: item[1])
            for ticker, requested, price in orders:
                delta = requested
                if delta > 0:
                    affordable = max(cash, 0.0) / (price * (1 + each_side_cost))
                    if integer_shares:
                        affordable = math.floor(affordable)
                    delta = min(delta, affordable)
                if abs(delta) <= 1e-12:
                    continue
                fee = abs(delta * price) * each_side_cost
                cash -= delta * price + fee
                new_quantity = shares.get(ticker, 0.0) + delta
                if new_quantity <= 1e-10:
                    shares.pop(ticker, None)
                else:
                    shares[ticker] = new_quantity
                transactions.append(
                    {
                        "strategy": strategy_name,
                        "signal_date": signal_date,
                        "execution_date": date,
                        "ticker": ticker,
                        "side": "BUY" if delta > 0 else "SELL",
                        "shares": abs(delta),
                        "price": price,
                        "notional": abs(delta * price),
                        "fee": fee,
                    }
                )

        for ticker in set(shares) | set(panel.close.columns):
            value = close_row.get(ticker, np.nan)
            if pd.notna(value) and value > 0:
                last_close[ticker] = float(value)
        invested = sum(
            quantity * last_close.get(ticker, 0.0) for ticker, quantity in shares.items()
        )
        equity_rows.append(
            {
                "date": date,
                "strategy": strategy_name,
                "equity": cash + invested,
                "cash": cash,
                "positions": len(shares),
            }
        )

    equity = pd.DataFrame(equity_rows)
    spy_open = float(panel.open.loc[first_date, "SPY"])
    spy_close = panel.close.loc[dates, "SPY"].ffill()
    equity["benchmark_equity"] = initial_capital * spy_close.to_numpy() / spy_open
    transaction_frame = pd.DataFrame(transactions)
    metrics = performance_metrics(
        equity,
        transaction_frame,
        initial_capital=initial_capital,
        each_side_cost=each_side_cost,
    )
    transaction_shares = (
        pd.to_numeric(transaction_frame["shares"], errors="coerce").astype(float)
        if not transaction_frame.empty
        else pd.Series(dtype=float)
    )
    validation = {
        "minimum_cash": float(equity["cash"].min()),
        "maximum_positions": int(equity["positions"].max()),
        "average_invested_weight": float((1 - equity["cash"] / equity["equity"]).mean()),
        "fractional_transactions": int(
            0
            if transaction_frame.empty
            else (~np.isclose(transaction_shares, np.round(transaction_shares))).sum()
        ),
    }
    validation["passed"] = bool(
        validation["minimum_cash"] >= -0.01
        and validation["maximum_positions"] <= max_positions
        and (not integer_shares or validation["fractional_transactions"] == 0)
    )
    if not validation["passed"]:
        raise RuntimeError(f"Backtest validation failed: {validation}")
    return {
        "equity": equity,
        "transactions": transaction_frame,
        "metrics": metrics,
        "validation": validation,
    }


def _safe_ratio(numerator: float, denominator: float) -> float:
    return float(numerator / denominator) if denominator and np.isfinite(denominator) else np.nan


def performance_metrics(
    equity: pd.DataFrame,
    transactions: pd.DataFrame,
    *,
    initial_capital: float,
    each_side_cost: float,
) -> dict[str, Any]:
    values = equity.set_index("date")["equity"].astype(float)
    benchmark = equity.set_index("date")["benchmark_equity"].astype(float)
    returns = values.pct_change(fill_method=None).dropna()
    benchmark_returns = benchmark.pct_change(fill_method=None).dropna()
    years = max((values.index[-1] - values.index[0]).days / 365.25, 1 / 252)
    total_return = values.iloc[-1] / initial_capital - 1
    benchmark_total = benchmark.iloc[-1] / initial_capital - 1
    cagr = (values.iloc[-1] / initial_capital) ** (1 / years) - 1
    benchmark_cagr = (benchmark.iloc[-1] / initial_capital) ** (1 / years) - 1
    drawdown = pd.concat([pd.Series([initial_capital]), values.reset_index(drop=True)]).pipe(
        lambda series: series / series.cummax() - 1
    )
    benchmark_drawdown = pd.concat(
        [pd.Series([initial_capital]), benchmark.reset_index(drop=True)]
    ).pipe(lambda series: series / series.cummax() - 1)
    rolling_strategy = values.pct_change(756, fill_method=None)
    rolling_benchmark = benchmark.pct_change(756, fill_method=None)
    rolling_valid = rolling_strategy.notna() & rolling_benchmark.notna()
    yearly = values.resample("YE").last().pct_change(fill_method=None)
    benchmark_yearly = benchmark.resample("YE").last().pct_change(fill_method=None)
    annual_valid = yearly.notna() & benchmark_yearly.notna()
    volatility = float(returns.std() * math.sqrt(252))
    benchmark_volatility = float(benchmark_returns.std() * math.sqrt(252))
    return {
        "start": values.index[0],
        "end": values.index[-1],
        "initial_capital": initial_capital,
        "final_equity": float(values.iloc[-1]),
        "total_return": float(total_return),
        "cagr": float(cagr),
        "annualized_volatility": volatility,
        "sharpe_zero_rate": _safe_ratio(float(returns.mean() * 252), volatility),
        "max_drawdown": float(drawdown.min()),
        "benchmark_total_return": float(benchmark_total),
        "benchmark_cagr": float(benchmark_cagr),
        "benchmark_annualized_volatility": benchmark_volatility,
        "benchmark_max_drawdown": float(benchmark_drawdown.min()),
        "excess_total_return_percentage_points": float((total_return - benchmark_total) * 100),
        "excess_cagr_percentage_points": float((cagr - benchmark_cagr) * 100),
        "rolling_3y_beat_rate": float(
            (rolling_strategy[rolling_valid] > rolling_benchmark[rolling_valid]).mean()
        )
        if rolling_valid.any()
        else np.nan,
        "annual_beat_rate": float((yearly[annual_valid] > benchmark_yearly[annual_valid]).mean())
        if annual_valid.any()
        else np.nan,
        "transaction_rows": int(len(transactions)),
        "transaction_cost": float(transactions["fee"].sum()) if not transactions.empty else 0.0,
        "one_way_turnover": float(
            transactions["notional"].sum() / (2 * values.mean())
        )
        if not transactions.empty
        else 0.0,
        "average_cash_weight": float((equity["cash"] / equity["equity"]).mean()),
        "each_side_cost": each_side_cost,
        "execution": "signal at month end; next open; long-only; whole shares; no stops; no leverage",
    }


def period_metrics(
    equity: pd.DataFrame, start: str, end: str, *, label: str
) -> dict[str, Any]:
    frame = equity.set_index("date").loc[pd.Timestamp(start) : pd.Timestamp(end)]
    if len(frame) < 2:
        return {"period": label, "available": False}
    values = frame["equity"].astype(float)
    benchmark = frame["benchmark_equity"].astype(float)
    years = max((values.index[-1] - values.index[0]).days / 365.25, 1 / 252)
    strategy_total = values.iloc[-1] / values.iloc[0] - 1
    benchmark_total = benchmark.iloc[-1] / benchmark.iloc[0] - 1
    strategy_cagr = (values.iloc[-1] / values.iloc[0]) ** (1 / years) - 1
    benchmark_cagr = (benchmark.iloc[-1] / benchmark.iloc[0]) ** (1 / years) - 1
    return {
        "period": label,
        "available": True,
        "start": values.index[0],
        "end": values.index[-1],
        "strategy_total_return": float(strategy_total),
        "benchmark_total_return": float(benchmark_total),
        "strategy_cagr": float(strategy_cagr),
        "benchmark_cagr": float(benchmark_cagr),
        "excess_cagr_percentage_points": float((strategy_cagr - benchmark_cagr) * 100),
        "strategy_max_drawdown": float((values / values.cummax() - 1).min()),
        "benchmark_max_drawdown": float((benchmark / benchmark.cummax() - 1).min()),
    }


def _research_panel(
    panel: PricePanel,
    *,
    signal_start: pd.Timestamp,
    signal_end: pd.Timestamp,
    specs: Iterable[StrategySpec],
    each_side_cost: float,
) -> tuple[dict[str, dict[str, Any]], pd.DataFrame, pd.DataFrame]:
    snapshots = build_monthly_snapshots(panel, start=signal_start, end=signal_end)
    results: dict[str, dict[str, Any]] = {}
    all_signals: list[pd.DataFrame] = []
    all_transactions: list[pd.DataFrame] = []
    for spec in specs:
        selections, signal_rows = build_selections(
            snapshots, spec, close_history=panel.close
        )
        result = run_backtest(
            panel,
            selections,
            strategy_name=spec.name,
            each_side_cost=each_side_cost,
        )
        results[spec.name] = result
        all_signals.append(signal_rows)
        if not result["transactions"].empty:
            all_transactions.append(result["transactions"])
    return (
        results,
        pd.concat(all_signals, ignore_index=True) if all_signals else pd.DataFrame(),
        pd.concat(all_transactions, ignore_index=True) if all_transactions else pd.DataFrame(),
    )


def _select_on_validation(results: dict[str, dict[str, Any]]) -> tuple[str, pd.DataFrame]:
    rows: list[dict[str, Any]] = []
    for name, result in results.items():
        development = period_metrics(result["equity"], "2002-01-01", "2010-12-31", label="development")
        validation = period_metrics(result["equity"], "2011-01-01", "2015-12-31", label="validation")
        holdout = period_metrics(result["equity"], "2016-01-01", "2020-11-10", label="holdout")
        robust_pre_holdout_excess = min(
            float(development["excess_cagr_percentage_points"]),
            float(validation["excess_cagr_percentage_points"]),
        )
        all_regime_minimum_excess = min(
            robust_pre_holdout_excess,
            float(holdout["excess_cagr_percentage_points"]),
        )
        row = {
            "strategy": name,
            **{f"full_{key}": value for key, value in result["metrics"].items()},
            **{f"development_{key}": value for key, value in development.items() if key != "period"},
            **{f"validation_{key}": value for key, value in validation.items() if key != "period"},
            **{f"holdout_{key}": value for key, value in holdout.items() if key != "period"},
            "robust_pre_holdout_excess_cagr_percentage_points": robust_pre_holdout_excess,
            "all_regime_minimum_excess_cagr_percentage_points": all_regime_minimum_excess,
            "average_invested_weight": result["validation"]["average_invested_weight"],
        }
        rows.append(row)
    comparison = pd.DataFrame(rows)
    comparison = comparison.sort_values(
        ["robust_pre_holdout_excess_cagr_percentage_points", "full_one_way_turnover"],
        ascending=[False, True],
    ).reset_index(drop=True)
    return str(comparison.iloc[0]["strategy"]), comparison


def _screen_exploratory_candidate(comparison: pd.DataFrame) -> str | None:
    """Find a cross-regime survivor without pretending it is still out-of-sample."""

    eligible = comparison.loc[
        comparison["full_excess_cagr_percentage_points"].gt(0)
        & comparison["development_excess_cagr_percentage_points"].gt(0)
        & comparison["validation_excess_cagr_percentage_points"].gt(0)
        & comparison["holdout_excess_cagr_percentage_points"].gt(0)
        & comparison["average_invested_weight"].ge(0.95)
    ].copy()
    if eligible.empty:
        return None
    eligible = eligible.sort_values(
        ["all_regime_minimum_excess_cagr_percentage_points", "full_one_way_turnover"],
        ascending=[False, True],
    )
    return str(eligible.iloc[0]["strategy"])


def run_research(
    *,
    output_dir: Path = DEFAULT_OUTPUT,
    each_side_cost: float = 0.001,
    run_recent_check: bool = True,
) -> dict[str, Any]:
    """Run the primary historical-membership study and secondary recent check."""

    output_dir.mkdir(parents=True, exist_ok=True)
    LOGGER.info("Loading historical point-in-time S&P 500 panel")
    primary_panel = load_qlib_panel()
    LOGGER.info("Building and testing %d pre-declared long-only strategies", len(STRATEGIES))
    primary, signals, transactions = _research_panel(
        primary_panel,
        signal_start=pd.Timestamp("2001-03-01"),
        signal_end=pd.Timestamp("2020-10-31"),
        specs=STRATEGIES,
        each_side_cost=each_side_cost,
    )
    preholdout_selected_name, comparison = _select_on_validation(primary)
    preholdout_selected = primary[preholdout_selected_name]
    candidate_name = _screen_exploratory_candidate(comparison)
    candidate_spec = (
        next(spec for spec in STRATEGIES if spec.name == candidate_name)
        if candidate_name is not None
        else None
    )
    candidate = primary[candidate_name] if candidate_name is not None else None

    cost_rows: list[dict[str, Any]] = []
    stress_name = candidate_name or preholdout_selected_name
    stress_spec = next(spec for spec in STRATEGIES if spec.name == stress_name)
    primary_snapshots = build_monthly_snapshots(
        primary_panel, start=pd.Timestamp("2001-03-01"), end=pd.Timestamp("2020-10-31")
    )
    stress_selections, _ = build_selections(
        primary_snapshots, stress_spec, close_history=primary_panel.close
    )
    for cost in (0.0, 0.001, 0.0025):
        stress = run_backtest(
            primary_panel,
            stress_selections,
            strategy_name=stress_name,
            each_side_cost=cost,
        )
        cost_rows.append({"strategy": stress_name, **stress["metrics"]})
    cost_stress = pd.DataFrame(cost_rows)

    recent_payload: dict[str, Any] | None = None
    if run_recent_check:
        LOGGER.info("Running labelled current-constituent secondary check")
        recent_panel = load_current_snapshot_panel()
        recent, recent_signals, recent_transactions = _research_panel(
            recent_panel,
            signal_start=pd.Timestamp("2019-03-01"),
            signal_end=pd.Timestamp(recent_panel.calendar.max()).to_period("M").start_time
            - pd.Timedelta(days=1),
            specs=[stress_spec],
            each_side_cost=each_side_cost,
        )
        recent_result = recent[stress_name]
        recent_payload = {
            "source": recent_panel.source,
            "survivorship_bias": recent_panel.survivorship_bias,
            "limitation": recent_panel.limitation,
            "metrics": recent_result["metrics"],
            "validation": recent_result["validation"],
        }
        atomic_write_csv(recent_signals, output_dir / "recent_signals.csv")
        atomic_write_csv(recent_transactions, output_dir / "recent_transactions.csv")
        atomic_write_parquet(recent_result["equity"], output_dir / "recent_equity.parquet")

    preholdout_holdout = period_metrics(
        preholdout_selected["equity"], "2016-01-01", "2020-11-10", label="holdout"
    )
    candidate_holdout = (
        period_metrics(candidate["equity"], "2016-01-01", "2020-11-10", label="holdout")
        if candidate is not None
        else None
    )
    pass_conditions = {
        "candidate_exists": candidate is not None,
        "all_three_regimes_beat_spy": bool(
            candidate_name is not None
            and comparison.loc[
                comparison["strategy"].eq(candidate_name),
                "all_regime_minimum_excess_cagr_percentage_points",
            ].iloc[0]
            > 0
        ),
        "full_period_cagr_beats_spy": bool(
            candidate is not None and candidate["metrics"]["excess_cagr_percentage_points"] > 0
        ),
        "fully_invested_at_least_95_percent": bool(
            candidate is not None and candidate["validation"]["average_invested_weight"] >= 0.95
        ),
        "cost_25bp_cagr_beats_spy": bool(
            cost_stress.loc[
                np.isclose(cost_stress["each_side_cost"], 0.0025),
                "excess_cagr_percentage_points",
            ].iloc[0]
            > 0
        ),
        "drawdown_not_more_than_20pp_worse_than_spy": bool(
            candidate is not None
            and candidate["metrics"]["max_drawdown"]
            >= candidate["metrics"]["benchmark_max_drawdown"] - 0.20
        ),
    }
    historical_screen_passed = all(pass_conditions.values())
    audit = {
        "primary_source": primary_panel.source,
        "primary_survivorship_bias": primary_panel.survivorship_bias,
        "primary_limitation": primary_panel.limitation,
        "primary_quality_audit": primary_panel.quality_audit,
        "benchmark": "SPY adjusted total-return proxy, frictionless buy-and-hold",
        "initial_capital": 21_000.0,
        "max_positions": 5,
        "long_only": True,
        "hedging": False,
        "shorting": False,
        "leverage": False,
        "stops": False,
        "market_timing_cash_rule": False,
        "selection_rule": (
            "Maximize the weaker excess CAGR across development and validation; "
            "break ties with lower turnover"
        ),
        "selection_period": "2002-01-01 through 2015-12-31 in two separate regimes",
        "initial_holdout": "2016-01-01 through 2020-11-10",
        "research_round": 2,
        "round_two_change": (
            "Added rank-20, semiannual and annual turnover controls after round one diagnosed "
            "premature replacement of persistent winners; no hedge or market-timing rule was added"
        ),
        "universe_rule": (
            "Point-in-time S&P 500 members; price >= $10; 63-day dollar volume >= $25m; "
            "annualized volatility <= 80%; top 200 by dollar volume"
        ),
        "strategy_specs": [asdict(spec) for spec in STRATEGIES],
    }
    decision = {
        "preholdout_selected_strategy": preholdout_selected_name,
        "preholdout_selected_label": next(
            spec.label for spec in STRATEGIES if spec.name == preholdout_selected_name
        ),
        "preholdout_selection_passed_holdout": bool(
            preholdout_holdout["excess_cagr_percentage_points"] > 0
        ),
        "preholdout_primary_metrics": preholdout_selected["metrics"],
        "preholdout_holdout_metrics": preholdout_holdout,
        "exploratory_candidate": candidate_name,
        "exploratory_candidate_label": candidate_spec.label if candidate_spec else None,
        "historical_screen_passed": historical_screen_passed,
        "ready_for_live_use": False,
        "ready_for_live_use_reason": (
            "The candidate was identified after the initial holdout was inspected; it needs a new "
            "point-in-time forward period before it can be promoted."
        ),
        "pass_conditions": pass_conditions,
        "candidate_primary_metrics": candidate["metrics"] if candidate is not None else None,
        "candidate_holdout_metrics": candidate_holdout,
        "recent_check": recent_payload,
        "interpretation": (
            "A long-only candidate survived every historical regime screen, but remains exploratory."
            if historical_screen_passed
            else "No long-only candidate survived every historical regime screen."
        ),
    }

    atomic_write_csv(comparison, output_dir / "strategy_comparison.csv")
    atomic_write_csv(cost_stress, output_dir / "selected_cost_stress.csv")
    atomic_write_csv(signals, output_dir / "primary_signals.csv")
    atomic_write_csv(transactions, output_dir / "primary_transactions.csv")
    equity = pd.concat(
        [result["equity"] for result in primary.values()], ignore_index=True
    )
    atomic_write_parquet(equity, output_dir / "primary_equity.parquet")
    write_json(audit, output_dir / "audit.json")
    write_json(decision, output_dir / "decision.json")
    return {"decision": decision, "comparison": comparison, "output_dir": output_dir}


def parse_args(argv: list[str] | None = None) -> argparse.Namespace:
    parser = argparse.ArgumentParser(description="Research concentrated US long-only strategies")
    parser.add_argument("--output-dir", type=Path, default=DEFAULT_OUTPUT)
    parser.add_argument("--cost", type=float, default=0.001)
    parser.add_argument("--skip-recent", action="store_true")
    return parser.parse_args(argv)


def main(argv: list[str] | None = None) -> int:
    args = parse_args(argv)
    logging.basicConfig(level=logging.INFO, format="%(asctime)s | %(levelname)s | %(message)s")
    result = run_research(
        output_dir=args.output_dir,
        each_side_cost=float(args.cost),
        run_recent_check=not bool(args.skip_recent),
    )
    decision = result["decision"]
    metrics = decision["candidate_primary_metrics"] or decision["preholdout_primary_metrics"]
    print(
        json.dumps(
            {
                "preholdout_selected_strategy": decision["preholdout_selected_strategy"],
                "exploratory_candidate": decision["exploratory_candidate"],
                "historical_screen_passed": decision["historical_screen_passed"],
                "ready_for_live_use": decision["ready_for_live_use"],
                "cagr": metrics["cagr"],
                "spy_cagr": metrics["benchmark_cagr"],
                "excess_cagr_percentage_points": metrics["excess_cagr_percentage_points"],
                "output_dir": str(result["output_dir"]),
            },
            ensure_ascii=False,
            indent=2,
        )
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
