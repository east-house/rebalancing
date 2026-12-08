"""Point-in-time validation of an institutional-style concentrated US strategy.

The experiment deliberately separates signals which can be reproduced with
free historical data from signals which cannot.  SEC CompanyFacts are filtered
by their filing date, monthly portfolio decisions execute at the next close,
and news/LLM output remains a zero-weight shadow feature until a historical
document archive exists.
"""

from __future__ import annotations

import argparse
import json
import logging
import math
import os
from concurrent.futures import ProcessPoolExecutor, as_completed
from dataclasses import dataclass
from pathlib import Path
from typing import Any

import numpy as np
import pandas as pd
from sklearn.covariance import LedoitWolf

from src.us_long_only_research import PricePanel, build_monthly_snapshots
from src.us_recent_robustness import load_recent_panel
from src.us_strategy_improvement_research import (
    HOLDOUT_START,
    SECTOR_PROXIES,
    StageSpec,
    _proxy_definition,
    _scored_for_stage,
    build_point_in_time_scores,
    run_policy_backtest,
    window_metrics,
)
from src.us_theme_hybrid_research import ensure_theme_proxy_history, load_theme_definitions
from src.utils import atomic_write_csv, atomic_write_parquet, write_json


LOGGER = logging.getLogger(__name__)
PROJECT_ROOT = Path(__file__).resolve().parents[1]
LIVE_ROOT = PROJECT_ROOT / "data" / "raw" / "us_live"
COMPANYFACTS_ROOT = LIVE_ROOT / "sec_companyfacts"
DEFAULT_OUTPUT = PROJECT_ROOT / "data" / "results" / "institutional_hybrid_validation_20260817"
SEC_FEATURE_CACHE = LIVE_ROOT / "sec_institutional_point_in_time.parquet"
SEC_FEATURE_PARTS = LIVE_ROOT / "sec_institutional_feature_parts"

INITIAL_CAPITAL = 21_000.0
MINIMUM_FUNDAMENTAL_COVERAGE = 0.70
DEVELOPMENT_END = pd.Timestamp("2024-12-31")


ANNUAL_TAGS: dict[str, list[str]] = {
    "net_income": ["NetIncomeLoss", "ProfitLoss"],
    "revenue": [
        "RevenueFromContractWithCustomerExcludingAssessedTax",
        "Revenues",
        "SalesRevenueNet",
    ],
    "operating_cash_flow": ["NetCashProvidedByUsedInOperatingActivities"],
    "capex": [
        "PaymentsToAcquirePropertyPlantAndEquipment",
        "PaymentsForAdditionsToPropertyPlantAndEquipment",
    ],
}
INSTANT_TAGS: dict[str, list[str]] = {
    "assets": ["Assets"],
    "equity": [
        "StockholdersEquity",
        "StockholdersEquityIncludingPortionAttributableToNoncontrollingInterest",
    ],
    "liabilities": ["Liabilities"],
}
QUARTERLY_TAGS = {"quarter_net_income": ANNUAL_TAGS["net_income"], "quarter_revenue": ANNUAL_TAGS["revenue"]}


@dataclass(frozen=True)
class Candidate:
    name: str
    label: str
    score_kind: str
    ivv_anchor: bool = False
    risk_weighted: bool = False
    macro_overlay: bool = False
    shadow_llm: bool = False


def _values_for_first_available_tag(
    payload: dict[str, Any], tags: list[str], *, duration: str
) -> pd.DataFrame:
    """Extract one comparable XBRL concept without mixing synonymous tags."""

    facts = payload.get("facts", {}).get("us-gaap", {})
    for tag in tags:
        fact = facts.get(tag)
        if not fact:
            continue
        rows: list[dict[str, Any]] = []
        for unit, values in fact.get("units", {}).items():
            if unit not in {"USD", "USD/shares", "shares"}:
                continue
            for item in values:
                if item.get("form") not in {"10-K", "10-K/A", "10-Q", "10-Q/A"}:
                    continue
                start = pd.to_datetime(item.get("start"), errors="coerce")
                end = pd.to_datetime(item.get("end"), errors="coerce")
                filed = pd.to_datetime(item.get("filed"), errors="coerce")
                value = pd.to_numeric(item.get("val"), errors="coerce")
                if pd.isna(end) or pd.isna(filed) or pd.isna(value):
                    continue
                days = (end - start).days if pd.notna(start) else np.nan
                form = str(item.get("form"))
                if duration == "annual" and not (form.startswith("10-K") and pd.notna(days) and 240 <= days <= 430):
                    continue
                if duration == "quarter" and not (form.startswith("10-Q") and pd.notna(days) and 60 <= days <= 120):
                    continue
                if duration == "instant" and pd.notna(start):
                    continue
                rows.append(
                    {
                        "end": pd.Timestamp(end).normalize(),
                        "filed": pd.Timestamp(filed).normalize(),
                        "value": float(value),
                        "fp": str(item.get("fp", "")),
                        "form": form,
                    }
                )
        if rows:
            return pd.DataFrame(rows).sort_values(["filed", "end"]).drop_duplicates(
                ["end", "filed", "value"], keep="last"
            )
    return pd.DataFrame(columns=["end", "filed", "value", "fp", "form"])


def _known_series(frame: pd.DataFrame, date: pd.Timestamp) -> pd.DataFrame:
    if frame.empty:
        return frame
    return (
        frame.loc[frame["filed"].le(date)]
        .sort_values(["end", "filed"])
        .drop_duplicates("end", keep="last")
        .sort_values("end")
    )


def _safe_growth(latest: float, prior: float) -> float:
    if not np.isfinite(latest) or not np.isfinite(prior):
        return np.nan
    scale = max(abs(prior), abs(latest) * 0.10, 1.0)
    return float(np.clip((latest - prior) / scale, -2.0, 2.0))


def _metric_at_date(parsed: dict[str, pd.DataFrame], date: pd.Timestamp) -> dict[str, Any]:
    annual = {name: _known_series(parsed[name], date) for name in ANNUAL_TAGS}
    instant = {name: _known_series(parsed[name], date) for name in INSTANT_TAGS}
    quarterly = {name: _known_series(parsed[name], date) for name in QUARTERLY_TAGS}

    def latest(name: str, group: dict[str, pd.DataFrame]) -> float:
        frame = group[name]
        return float(frame.iloc[-1]["value"]) if not frame.empty else np.nan

    def annual_growth(name: str) -> float:
        frame = annual[name]
        if len(frame) < 2:
            return np.nan
        return _safe_growth(float(frame.iloc[-1]["value"]), float(frame.iloc[-2]["value"]))

    def quarterly_growth(name: str) -> float:
        frame = quarterly[name]
        if frame.empty:
            return np.nan
        current = frame.iloc[-1]
        earlier = frame.loc[
            frame["end"].between(current["end"] - pd.Timedelta(days=410), current["end"] - pd.Timedelta(days=320))
        ]
        if earlier.empty:
            return np.nan
        return _safe_growth(float(current["value"]), float(earlier.iloc[-1]["value"]))

    net_income = latest("net_income", annual)
    revenue = latest("revenue", annual)
    cfo = latest("operating_cash_flow", annual)
    capex = abs(latest("capex", annual))
    assets = latest("assets", instant)
    equity = latest("equity", instant)
    liabilities = latest("liabilities", instant)
    fcf = cfo - capex if np.isfinite(cfo) and np.isfinite(capex) else np.nan
    filed_dates = [frame.iloc[-1]["filed"] for frame in (*annual.values(), *quarterly.values()) if not frame.empty]
    return {
        "knowledge_filed": max(filed_dates) if filed_dates else pd.NaT,
        "roe": net_income / equity if np.isfinite(net_income) and np.isfinite(equity) and equity > 0 else np.nan,
        "cash_conversion": cfo / max(abs(net_income), 1.0) if np.isfinite(cfo) and np.isfinite(net_income) else np.nan,
        "accrual_quality": (cfo - net_income) / assets if np.isfinite(cfo) and np.isfinite(net_income) and assets > 0 else np.nan,
        "fcf_on_assets": fcf / assets if np.isfinite(fcf) and np.isfinite(assets) and assets > 0 else np.nan,
        "low_liabilities": -liabilities / assets if np.isfinite(liabilities) and np.isfinite(assets) and assets > 0 else np.nan,
        "annual_net_income_growth": annual_growth("net_income"),
        "annual_revenue_growth": annual_growth("revenue"),
        "quarter_net_income_growth": quarterly_growth("quarter_net_income"),
        "quarter_revenue_growth": quarterly_growth("quarter_revenue"),
        "latest_annual_period": annual["net_income"].iloc[-1]["end"] if not annual["net_income"].empty else pd.NaT,
    }


def _parse_sec_company_file(
    path_text: str, ticker: str, signal_date_text: list[str]
) -> tuple[str, list[dict[str, Any]], str | None]:
    """Process one large CompanyFacts document in an isolated worker."""

    try:
        with Path(path_text).open("r", encoding="utf-8") as file:
            payload = json.load(file)
        parsed = {
            name: _values_for_first_available_tag(payload, tags, duration="annual")
            for name, tags in ANNUAL_TAGS.items()
        }
        parsed.update(
            {
                name: _values_for_first_available_tag(payload, tags, duration="instant")
                for name, tags in INSTANT_TAGS.items()
            }
        )
        parsed.update(
            {
                name: _values_for_first_available_tag(payload, tags, duration="quarter")
                for name, tags in QUARTERLY_TAGS.items()
            }
        )
        records = [
            {
                "signal_date": pd.Timestamp(date_text),
                "ticker": ticker,
                **_metric_at_date(parsed, pd.Timestamp(date_text)),
            }
            for date_text in signal_date_text
        ]
        return ticker, records, None
    except (OSError, json.JSONDecodeError, ValueError) as error:
        return ticker, [], str(error)


def build_sec_point_in_time_features(
    signal_dates: list[pd.Timestamp], universe: pd.DataFrame, *, refresh: bool = False
) -> tuple[pd.DataFrame, dict[str, Any]]:
    """Build filing-date filtered SEC features for current CIK-mapped names.

    Historical removed constituents without a current CIK map are intentionally
    left missing.  They receive a neutral cross-sectional score later and the
    coverage shortfall is reported as a promotion gate.
    """

    requested = pd.MultiIndex.from_product(
        [pd.DatetimeIndex(signal_dates), universe["ticker"].astype(str).unique()], names=["signal_date", "ticker"]
    )
    if SEC_FEATURE_CACHE.exists() and not refresh:
        cached = pd.read_parquet(SEC_FEATURE_CACHE)
        cached["signal_date"] = pd.to_datetime(cached["signal_date"])
        keys = pd.MultiIndex.from_frame(cached[["signal_date", "ticker"]])
        if requested.isin(keys).all():
            return cached.loc[cached["signal_date"].isin(signal_dates)].copy(), {
                "source": "cache",
                "rows": int(len(cached)),
                "mapped_tickers": int(cached["ticker"].nunique()),
                "companyfacts_files": int(len(list(COMPANYFACTS_ROOT.glob("CIK*.json")))),
            }

    SEC_FEATURE_PARTS.mkdir(parents=True, exist_ok=True)
    frames: list[pd.DataFrame] = []
    failures: list[dict[str, str]] = []
    metadata = universe.drop_duplicates("ticker")[["ticker", "cik"]]
    pending: list[tuple[str, Path, Path]] = []
    for item in metadata.itertuples(index=False):
        path = COMPANYFACTS_ROOT / f"CIK{str(item.cik).zfill(10)}.json"
        if not path.exists():
            failures.append({"ticker": str(item.ticker), "reason": "companyfacts cache missing"})
            continue
        safe_ticker = str(item.ticker).replace(".", "_").replace("/", "_")
        part_path = SEC_FEATURE_PARTS / f"{safe_ticker}.parquet"
        if part_path.exists() and not refresh:
            part = pd.read_parquet(part_path)
            part["signal_date"] = pd.to_datetime(part["signal_date"])
            if set(signal_dates).issubset(set(part["signal_date"])):
                frames.append(part.loc[part["signal_date"].isin(signal_dates)])
                continue
        pending.append((str(item.ticker), path, part_path))

    date_text = [str(pd.Timestamp(date).date()) for date in signal_dates]
    if pending:
        workers = min(4, max(1, os.cpu_count() or 1))
        with ProcessPoolExecutor(max_workers=workers) as executor:
            futures = {
                executor.submit(_parse_sec_company_file, str(path), ticker, date_text): (ticker, part_path)
                for ticker, path, part_path in pending
            }
            for number, future in enumerate(as_completed(futures), start=1):
                expected_ticker, part_path = futures[future]
                ticker, records, error = future.result()
                if error:
                    failures.append({"ticker": expected_ticker, "reason": error})
                else:
                    part = pd.DataFrame(records)
                    atomic_write_parquet(part, part_path)
                    frames.append(part)
                if number % 25 == 0:
                    LOGGER.info("Parsed SEC CompanyFacts %d/%d", number, len(pending))
    result = pd.concat(frames, ignore_index=True) if frames else pd.DataFrame()
    if not result.empty:
        atomic_write_parquet(result, SEC_FEATURE_CACHE)
    return result, {
        "source": "SEC CompanyFacts JSON cache",
        "rows": int(len(result)),
        "mapped_tickers": int(result["ticker"].nunique()) if not result.empty else 0,
        "companyfacts_files": int(len(list(COMPANYFACTS_ROOT.glob("CIK*.json")))),
        "failures": failures,
        "point_in_time_rule": "fact filed date <= monthly signal date",
        "historical_removed_constituent_limitation": True,
    }


def _rank_within_group(frame: pd.DataFrame, column: str) -> pd.Series:
    ranked = frame.groupby("sector", observed=True)[column].rank(pct=True, method="average")
    global_rank = frame[column].rank(pct=True, method="average")
    counts = frame.groupby("sector", observed=True)[column].transform("count")
    return ranked.where(counts.ge(5), global_rank)


def add_institutional_scores(
    price_scores: dict[pd.Timestamp, pd.DataFrame], sec: pd.DataFrame
) -> tuple[dict[pd.Timestamp, pd.DataFrame], pd.DataFrame]:
    indexed = sec.set_index(["signal_date", "ticker"]) if not sec.empty else pd.DataFrame()
    output: dict[pd.Timestamp, pd.DataFrame] = {}
    audits: list[dict[str, Any]] = []
    quality_columns = ["roe", "cash_conversion", "accrual_quality", "fcf_on_assets", "low_liabilities"]
    earnings_columns = [
        "annual_net_income_growth",
        "annual_revenue_growth",
        "quarter_net_income_growth",
        "quarter_revenue_growth",
    ]
    for date, raw in sorted(price_scores.items()):
        frame = raw.copy()
        if not sec.empty:
            available = indexed.loc[date].reset_index() if date in indexed.index.get_level_values(0) else pd.DataFrame()
            frame = frame.merge(available, on="ticker", how="left")
        for column in quality_columns + earnings_columns:
            if column not in frame:
                frame[column] = np.nan
            frame[f"rank_{column}"] = _rank_within_group(frame, column)
        frame["quality_score_raw"] = frame[[f"rank_{column}" for column in quality_columns]].mean(axis=1, skipna=True)
        frame["earnings_score_raw"] = frame[[f"rank_{column}" for column in earnings_columns]].mean(axis=1, skipna=True)
        frame["value_proxy_raw"] = frame["rank_fcf_on_assets"]
        frame["quality_score"] = frame["quality_score_raw"].fillna(0.50)
        frame["earnings_score"] = frame["earnings_score_raw"].fillna(0.50)
        frame["value_proxy_score"] = frame["value_proxy_raw"].fillna(0.50)
        frame["fundamental_fields_available"] = frame[quality_columns + earnings_columns].notna().sum(axis=1)
        frame["has_fundamentals"] = frame["fundamental_fields_available"].gt(0)
        frame["institutional_score"] = (
            0.30 * frame["earnings_score"]
            + 0.25 * frame["rank_residual_momentum"]
            + 0.20 * frame["quality_score"]
            + 0.15 * frame["sector_strength"]
            + 0.10 * frame["value_proxy_score"]
        )
        output[date] = frame
        audits.append(
            {
                "signal_date": date,
                "eligible_names": int(len(frame)),
                "names_with_any_fundamental": int(frame["has_fundamentals"].sum()),
                "fundamental_coverage": float(frame["has_fundamentals"].mean()),
                "median_fields_available": float(frame["fundamental_fields_available"].median()),
            }
        )
    return output, pd.DataFrame(audits)


def _ledoit_wolf_volatility(panel: PricePanel, date: pd.Timestamp, tickers: list[str]) -> pd.Series:
    candidates = [ticker for ticker in tickers if ticker in panel.close]
    returns = panel.close.loc[:date, candidates].tail(253).pct_change(fill_method=None).iloc[1:]
    usable = returns.columns[returns.notna().sum().ge(100)]
    if len(usable) < 2:
        return pd.Series(dtype=float)
    matrix = returns[usable].fillna(0.0).to_numpy(dtype=float)
    covariance = LedoitWolf().fit(matrix).covariance_
    return pd.Series(np.sqrt(np.maximum(np.diag(covariance), 1e-12) * 252), index=usable)


def scored_for_candidate(
    panel: PricePanel,
    price_scores: dict[pd.Timestamp, pd.DataFrame],
    institutional_scores: dict[pd.Timestamp, pd.DataFrame],
    candidate: Candidate,
) -> dict[pd.Timestamp, pd.DataFrame]:
    output: dict[pd.Timestamp, pd.DataFrame] = {}
    for date in sorted(price_scores):
        frame = (institutional_scores if candidate.score_kind == "institutional" else price_scores)[date].copy()
        score_column = "institutional_score" if candidate.score_kind == "institutional" else "pit_hybrid_score"
        frame["score"] = frame[score_column]
        if candidate.risk_weighted:
            shrink_vol = _ledoit_wolf_volatility(panel, date, frame["ticker"].astype(str).tolist() + ["IVV"])
            frame["vol_63"] = frame["ticker"].map(shrink_vol).fillna(frame["vol_63"])
        if candidate.ivv_anchor:
            ivv_returns = panel.close["IVV"].loc[:date].tail(64).pct_change(fill_method=None)
            ivv_vol = float(ivv_returns.std() * math.sqrt(252))
            ivv_row = {column: np.nan for column in frame.columns}
            ivv_row.update(
                {
                    "ticker": "IVV",
                    "sector": "Benchmark",
                    "theme": "Benchmark",
                    "score": float(frame["score"].max()) + 1.0,
                    "adv_63": np.inf,
                    "vol_63": float(_ledoit_wolf_volatility(panel, date, ["IVV", frame.iloc[0]["ticker"]]).get("IVV", ivv_vol))
                    if candidate.risk_weighted
                    else ivv_vol,
                }
            )
            frame = pd.concat([pd.DataFrame([ivv_row]), frame], ignore_index=True)
        frame = frame.sort_values(["score", "adv_63", "ticker"], ascending=[False, False, True]).reset_index(drop=True)
        frame["rank"] = np.arange(1, len(frame) + 1)
        output[date] = frame
    return output


def _period_rows(candidate: Candidate, result: dict[str, Any], as_of: pd.Timestamp) -> list[dict[str, Any]]:
    windows = [
        (pd.Timestamp("2019-01-01"), DEVELOPMENT_END, "development_through_2024"),
        (HOLDOUT_START, as_of, "post_2025_already_inspected"),
        (as_of - pd.DateOffset(years=5), as_of, "recent_5y"),
    ]
    return [{"strategy": candidate.name, "label": candidate.label, **window_metrics(result, start, end, label)} for start, end, label in windows]


def _rolling_three_year_beat_rate(
    result: dict[str, Any], *, start: pd.Timestamp
) -> dict[str, Any]:
    equity = result["equity"].set_index("date")[["equity", "benchmark_equity"]].astype(float)
    equity = equity.loc[start:]
    month_ends = equity.resample("ME").last()
    strategy = month_ends["equity"].pct_change(36, fill_method=None)
    benchmark = month_ends["benchmark_equity"].pct_change(36, fill_method=None)
    valid = (strategy - benchmark).dropna()
    calmar_beats: list[bool] = []
    for end in month_ends.index:
        window = equity.loc[end - pd.DateOffset(years=3) : end]
        if len(window) < 600:
            continue

        def calmar(values: pd.Series) -> float:
            years = max((values.index[-1] - values.index[0]).days / 365.25, 1 / 252)
            cagr = float((values.iloc[-1] / values.iloc[0]) ** (1 / years) - 1)
            drawdown = float((values / values.cummax() - 1).min())
            return cagr / abs(drawdown) if drawdown else np.nan

        strategy_calmar = calmar(window["equity"])
        benchmark_calmar = calmar(window["benchmark_equity"])
        if np.isfinite(strategy_calmar) and np.isfinite(benchmark_calmar):
            calmar_beats.append(strategy_calmar > benchmark_calmar)
    return {
        "rolling_3y_observations": int(len(valid)),
        "rolling_3y_beat_rate": float(valid.gt(0).mean()) if not valid.empty else np.nan,
        "rolling_3y_median_excess": float(valid.median()) if not valid.empty else np.nan,
        "rolling_3y_calmar_observations": int(len(calmar_beats)),
        "rolling_3y_calmar_beat_rate": float(np.mean(calmar_beats)) if calmar_beats else np.nan,
    }


def _block_bootstrap_excess(
    result: dict[str, Any], *, start: pd.Timestamp, trials: int = 2000, block: int = 21
) -> dict[str, Any]:
    equity = result["equity"].set_index("date")[["equity", "benchmark_equity"]].astype(float)
    equity = equity.loc[start:]
    excess = (equity["equity"].pct_change(fill_method=None) - equity["benchmark_equity"].pct_change(fill_method=None)).dropna().to_numpy()
    if len(excess) < block:
        return {"bootstrap_trials": 0, "probability_annual_excess_positive": np.nan}
    rng = np.random.default_rng(20260817)
    means = np.empty(trials)
    starts = np.arange(0, len(excess) - block + 1)
    blocks_needed = math.ceil(len(excess) / block)
    for index in range(trials):
        chosen = rng.choice(starts, size=blocks_needed, replace=True)
        sample = np.concatenate([excess[start : start + block] for start in chosen])[: len(excess)]
        means[index] = sample.mean() * 252
    return {
        "bootstrap_trials": trials,
        "probability_annual_excess_positive": float((means > 0).mean()),
        "annual_excess_ci_low": float(np.quantile(means, 0.025)),
        "annual_excess_ci_high": float(np.quantile(means, 0.975)),
    }


def _format_pct(value: Any) -> str:
    return "-" if pd.isna(value) else f"{float(value) * 100:.2f}%"


def _write_report(
    output_dir: Path,
    comparison: pd.DataFrame,
    decisions: pd.DataFrame,
    promotions: pd.DataFrame,
    coverage: pd.DataFrame,
    diagnostics: pd.DataFrame,
    audit: dict[str, Any],
) -> None:
    periods = comparison.loc[comparison["period"].isin(["recent_5y", "post_2025_already_inspected"])]
    lines = [
        "# 기관형 혼합 전략 검증 결과",
        "",
        f"- 검증 기준일: {audit['as_of']}",
        "- 체결 가정: 월말 신호를 다음 거래일 종가에 체결, 편도 비용 0.10%, 소수점 주식, 최대 5개",
        "- 벤치마크: IVV 총수익 조정가격",
        "- 중요한 한계: 2025년 이후 구간도 이전 연구에서 이미 확인했으므로 진정한 미사용 홀드아웃이 아니다.",
        "",
        "## 결론",
        "",
        audit["conclusion"],
        "",
        "## 5년 및 최근 구간 비교",
        "",
        "|전략|구간|CAGR|IVV CAGR|초과 CAGR|MDD|IVV MDD|Calmar|IVV Calmar|",
        "|---|---:|---:|---:|---:|---:|---:|---:|---:|",
    ]
    for row in periods.itertuples(index=False):
        lines.append(
            f"|{row.strategy}|{row.period}|{_format_pct(row.cagr)}|{_format_pct(row.benchmark_cagr)}|{float(row.excess_cagr_pp):.2f}%p|{_format_pct(row.max_drawdown)}|{_format_pct(row.benchmark_max_drawdown)}|{float(row.calmar):.2f}|{float(row.benchmark_calmar):.2f}|"
        )
    lines.extend(
        [
            "",
            "## 단계별 채택 판단",
            "",
        "|단계|직전 단계|2024년까지 연구 판단|이유|",
            "|---|---|---|---|",
        ]
    )
    for row in decisions.itertuples(index=False):
        lines.append(f"|{row.strategy}|{row.parent}|{'다음 단계에 유지' if row.accepted else '단계 탈락'}|{row.reason}|")
    median_coverage = float(coverage["fundamental_coverage"].median())
    earliest_coverage = float(coverage.iloc[0]["fundamental_coverage"])
    latest_coverage = float(coverage.iloc[-1]["fundamental_coverage"])
    lines.extend(
        [
            "",
            "## 데이터와 방법 감사",
            "",
            f"- SEC 재무 신호 커버리지: 최초 {_format_pct(earliest_coverage)}, 중앙값 {_format_pct(median_coverage)}, 최신 {_format_pct(latest_coverage)}.",
            "- 모든 SEC 값은 `filed <= signal_date`만 사용했다. 하지만 현재 구성종목 CIK로 역추적했기 때문에 과거 편출기업 재무자료가 비어 있는 문제가 남는다.",
            "- 가치 10%는 진짜 FCF/시가총액이 아니라 FCF/자산 대용치다. 무료 조정가격과 당시 발행주식수의 분할 정합성을 보증하지 못해 가치 팩터로 채택할 수 없다.",
            "- 거시 위험 신호는 당시 관측 가능한 VIX·하이일드 스프레드·금리곡선과 가격 신호만 사용했다. FRED API 키가 없어 ALFRED 빈티지 CPI·고용·GDP는 제외했다.",
            "- 뉴스/LLM은 과거 원문·수집시각·모델 버전 기록이 없어 점수 0%의 shadow로만 정의했다. 백테스트 수익률에는 영향을 주지 않는다.",
            "- 후보 가중치는 문헌에서 정한 단일 세트만 시험했으며, 추가 조합 탐색은 새 과최적화가 되므로 수행하지 않았다.",
            "",
            "## 강건성 진단",
            "",
            "|전략|3년 롤링 수익률 우위|3년 롤링 Calmar 우위|5년 부트스트랩 초과수익>0 확률|95% 연 초과수익 구간|",
            "|---|---:|---:|---:|---:|",
        ]
    )
    for row in diagnostics.itertuples(index=False):
        lines.append(
            f"|{row.strategy}|{_format_pct(row.rolling_3y_beat_rate)}|{_format_pct(row.rolling_3y_calmar_beat_rate)}|{_format_pct(row.probability_annual_excess_positive)}|{_format_pct(row.annual_excess_ci_low)} ~ {_format_pct(row.annual_excess_ci_high)}|"
        )
    lines.extend(
        [
            "",
            "## 후보 제시 기준",
            "",
            "성장형은 5년 CAGR·Calmar가 IVV 이상, 3년 롤링 수익률 우위 50% 이상, 5년 부트스트랩 초과수익 확률 70% 이상을 요구한다. 방어형은 5년 CAGR이 IVV의 70% 이상이면서 MDD 30% 이상 개선, Calmar 1.25배 이상, 3년 롤링 Calmar 우위 60% 이상을 요구한다. 통과 후보 중 수익률과 MDD가 동시에 열등한 후보는 제외한다.",
            "",
            "|전략|분류|성장형|방어형|파레토 후보|최종 제시|",
            "|---|---|---:|---:|---:|---:|",
        ]
    )
    for row in promotions.itertuples(index=False):
        lines.append(
            f"|{row.strategy}|{row.candidate_class}|{'통과' if row.growth_gate_passed else '탈락'}|{'통과' if row.defensive_gate_passed else '탈락'}|{'예' if row.pareto_efficient else '아니오'}|{'후보' if row.recommended else '-'}|"
        )
    lines.extend(["", "## 임시·대용 구현", ""])
    for item in audit["temporary_components"]:
        lines.append(f"- {item}")
    (output_dir / "VALIDATION_REPORT.md").write_text("\n".join(lines) + "\n", encoding="utf-8")


def run_research(*, output_dir: Path = DEFAULT_OUTPUT, refresh_sec: bool = False) -> dict[str, Any]:
    output_dir.mkdir(parents=True, exist_ok=True)
    panel, price_coverage, membership_audit, supplemental_failures = load_recent_panel(download_missing=False)
    as_of = pd.Timestamp(panel.calendar.max())
    completed_month_end = as_of.to_period("M").start_time - pd.Timedelta(days=1)
    snapshots = build_monthly_snapshots(panel, start=pd.Timestamp("2018-12-01"), end=completed_month_end)
    theme_definitions = load_theme_definitions()
    theme_histories, theme_failures = ensure_theme_proxy_history(
        theme_definitions, start=pd.Timestamp("2018-01-01"), end=as_of, download_missing=False
    )
    sector_histories, sector_failures = ensure_theme_proxy_history(
        _proxy_definition(SECTOR_PROXIES), start=pd.Timestamp("2018-01-01"), end=as_of, download_missing=False
    )
    price_scores, assignments = build_point_in_time_scores(
        panel, snapshots, theme_definitions, theme_histories, sector_histories
    )
    universe = pd.read_parquet(sorted((LIVE_ROOT / "universe_snapshots").glob("sp500_*.parquet"))[-1])
    sec, sec_audit = build_sec_point_in_time_features(sorted(price_scores), universe, refresh=refresh_sec)
    institutional, fundamental_coverage = add_institutional_scores(price_scores, sec)

    candidates = [
        Candidate("i0_price_control", "corrected price-only control", "price"),
        Candidate("i1_fundamental", "earnings, quality and FCF-asset proxy", "institutional"),
        Candidate("i2_ivv_anchor", "IVV anchor plus four stocks", "institutional", ivv_anchor=True),
        Candidate(
            "i3_shrinkage_risk",
            "IVV anchor plus Ledoit-Wolf shrinkage risk weights",
            "institutional",
            ivv_anchor=True,
            risk_weighted=True,
        ),
        Candidate(
            "i4_macro_cash",
            "market-observable macro risk cash overlay",
            "institutional",
            ivv_anchor=True,
            macro_overlay=True,
        ),
        Candidate(
            "i5_llm_shadow",
            "LLM filing/news event shadow (zero weight)",
            "institutional",
            ivv_anchor=True,
            shadow_llm=True,
        ),
    ]
    results: dict[str, dict[str, Any]] = {}
    comparison_rows: list[dict[str, Any]] = []
    decision_rows: list[dict[str, Any]] = []
    diagnostic_rows: list[dict[str, Any]] = []
    parent: Candidate | None = None
    for candidate in candidates:
        LOGGER.info("Backtesting %s", candidate.name)
        scored = scored_for_candidate(panel, price_scores, institutional, candidate)
        spec = StageSpec(
            candidate.name,
            candidate.label,
            weighting="risk_adjusted" if candidate.risk_weighted else "equal",
            exposure="always",
            stop="none",
            macro_overlay=candidate.macro_overlay,
        )
        result = run_policy_backtest(panel, scored, spec, initial_capital=INITIAL_CAPITAL)
        results[candidate.name] = result
        comparison_rows.extend(_period_rows(candidate, result, as_of))
        validation_start = as_of - pd.DateOffset(years=5)
        diagnostics = {
            "strategy": candidate.name,
            **_rolling_three_year_beat_rate(result, start=validation_start),
            **_block_bootstrap_excess(result, start=validation_start),
        }
        diagnostic_rows.append(diagnostics)

        development = window_metrics(result, pd.Timestamp("2019-01-01"), DEVELOPMENT_END, "development")
        if parent is None:
            accepted = True
            reason = "비교 기준선"
            parent_name = "-"
        elif candidate.shadow_llm:
            accepted = False
            reason = "과거 원문·수집시각·고정 모델 기록이 없어 수익률 검증 불가; 0% shadow 유지"
            parent_name = parent.name
        else:
            parent_result = results[parent.name]
            prior = window_metrics(parent_result, pd.Timestamp("2019-01-01"), DEVELOPMENT_END, "development")
            accepted = bool(
                development["calmar"] >= prior["calmar"]
                and development["cagr"] >= prior["cagr"] - 0.005
            )
            reason = (
                f"개발 CAGR {_format_pct(development['cagr'])} vs {_format_pct(prior['cagr'])}, "
                f"Calmar {development['calmar']:.2f} vs {prior['calmar']:.2f}"
            )
            parent_name = parent.name
        decision_rows.append(
            {"strategy": candidate.name, "parent": parent_name, "accepted": accepted, "reason": reason}
        )
        if accepted:
            parent = candidate

    comparison = pd.DataFrame(comparison_rows)
    decisions = pd.DataFrame(decision_rows)
    diagnostics = pd.DataFrame(diagnostic_rows)
    coverage_median = float(fundamental_coverage["fundamental_coverage"].median())

    promotion_rows: list[dict[str, Any]] = []
    for candidate in candidates:
        period = comparison.loc[
            comparison["strategy"].eq(candidate.name) & comparison["period"].eq("recent_5y")
        ].iloc[0]
        diag = diagnostics.set_index("strategy").loc[candidate.name]
        shared_checks = {
            "SEC 커버리지 70% 미만": coverage_median >= MINIMUM_FUNDAMENTAL_COVERAGE,
            "LLM 과거자료가 없어 후보 부적격": not candidate.shadow_llm,
        }
        growth_checks = {
            **shared_checks,
            "5년 CAGR가 IVV 미만": float(period["cagr"]) >= float(period["benchmark_cagr"]),
            "5년 Calmar가 IVV 미만": float(period["calmar"]) >= float(period["benchmark_calmar"]),
            "3년 롤링 수익률 우위 50% 미만": float(diag["rolling_3y_beat_rate"]) >= 0.50,
            "5년 부트스트랩 초과수익 확률 70% 미만": float(diag["probability_annual_excess_positive"]) >= 0.70,
        }
        defensive_checks = {
            **shared_checks,
            "5년 CAGR가 IVV의 70% 미만": float(period["cagr"]) >= 0.70 * float(period["benchmark_cagr"]),
            "MDD가 IVV보다 30% 이상 개선되지 않음": abs(float(period["max_drawdown"])) <= 0.70 * abs(float(period["benchmark_max_drawdown"])),
            "Calmar가 IVV의 1.25배 미만": float(period["calmar"]) >= 1.25 * float(period["benchmark_calmar"]),
            "3년 롤링 Calmar 우위 60% 미만": float(diag["rolling_3y_calmar_beat_rate"]) >= 0.60,
        }
        growth_failed = [label for label, passed_check in growth_checks.items() if not passed_check]
        defensive_failed = [label for label, passed_check in defensive_checks.items() if not passed_check]
        growth_passed = not growth_failed
        defensive_passed = not defensive_failed
        candidate_class = "성장형" if growth_passed else ("방어형" if defensive_passed else "탈락")
        promotion_rows.append(
            {
                "strategy": candidate.name,
                "candidate_class": candidate_class,
                "growth_gate_passed": growth_passed,
                "defensive_gate_passed": defensive_passed,
                "promotion_gate_passed": growth_passed or defensive_passed,
                "growth_failed_reasons": "; ".join(growth_failed),
                "defensive_failed_reasons": "; ".join(defensive_failed),
                "cagr_5y": float(period["cagr"]),
                "max_drawdown_5y": float(period["max_drawdown"]),
                "calmar_5y": float(period["calmar"]),
            }
        )
    promotions = pd.DataFrame(promotion_rows)

    # Retain the non-dominated five-year choices: no other eligible strategy
    # may have both a higher CAGR and a smaller drawdown with one strict gain.
    promotions["pareto_efficient"] = False
    eligible = promotions.loc[promotions["promotion_gate_passed"]]
    for index, row in eligible.iterrows():
        dominated = (
            eligible["cagr_5y"].ge(row["cagr_5y"])
            & eligible["max_drawdown_5y"].ge(row["max_drawdown_5y"])
            & (
                eligible["cagr_5y"].gt(row["cagr_5y"])
                | eligible["max_drawdown_5y"].gt(row["max_drawdown_5y"])
            )
        ).any()
        promotions.loc[index, "pareto_efficient"] = not bool(dominated)
    promotions["recommended"] = promotions["promotion_gate_passed"] & promotions["pareto_efficient"]
    recommended = promotions.loc[promotions["recommended"], ["strategy", "candidate_class"]]
    names = [f"{row.strategy}({row.candidate_class})" for row in recommended.itertuples(index=False)]
    conclusion = (
        f"5년 기준 최종 후보는 {', '.join(names)}이다. 후보 제시만 하며 현재 운영 설정은 자동 변경하지 않는다."
        if names
        else "5년 성장형·방어형 기준을 통과한 후보가 없다. 현재 운영 설정은 변경하지 않는다."
    )
    audit = {
        "as_of": str(as_of.date()),
        "conclusion": conclusion,
        "fundamental_coverage_median": coverage_median,
        "minimum_required_coverage": MINIMUM_FUNDAMENTAL_COVERAGE,
        "sec": sec_audit,
        "price_quality": panel.quality_audit,
        "supplemental_failures": supplemental_failures,
        "theme_failures": theme_failures,
        "sector_failures": sector_failures,
        "fred_api_key_available": False,
        "alfred_vintage_macroeconomics_used": False,
        "llm_weight": 0.0,
        "news_archive_reproducible": False,
        "selection_trial_count": len(candidates) - 1,
        "validation_horizon_years": 5,
        "candidate_policy": {
            "growth": "CAGR and Calmar >= IVV; rolling 3y return beat >= 50%; bootstrap P(excess>0) >= 70%",
            "defensive": "CAGR >= 70% of IVV; MDD >= 30% better; Calmar >= 1.25x IVV; rolling 3y Calmar beat >= 60%",
            "final_filter": "non-dominated by five-year CAGR and maximum drawdown",
        },
        "temporary_components": [
            "LLM·뉴스는 실제 모델이 아니라 가중치 0% shadow이며, 재현 가능한 과거 원문 저장소가 필요하다.",
            "가치 10%는 진짜 FCF/시가총액이 아닌 FCF/자산 대용치다.",
            "거시 신호는 ALFRED 빈티지 CPI·고용·GDP 없이 VIX·하이일드·금리곡선만 사용한 제한 버전이다.",
            "과거 편출기업 SEC CIK 매핑이 완전하지 않아 현재 구성종목 CompanyFacts 중심이다.",
            "Ledoit-Wolf는 전체 최적화가 아니라 축소 공분산의 대각 위험을 이용한 역변동성 가중이다.",
            "초기자금 21,000달러와 결과 폴더 날짜는 연구 실행 상수이며 운영 설정과 연결되지 않았다.",
            "이 모듈은 연구 전용이며 일일 포트폴리오 보고서의 운영 전략을 변경하지 않는다.",
        ],
    }

    atomic_write_csv(comparison, output_dir / "period_comparison.csv")
    atomic_write_csv(decisions, output_dir / "stage_decisions.csv")
    atomic_write_csv(diagnostics, output_dir / "robustness_diagnostics.csv")
    atomic_write_csv(promotions, output_dir / "promotion_gates.csv")
    atomic_write_csv(fundamental_coverage, output_dir / "fundamental_coverage.csv")
    atomic_write_csv(price_coverage, output_dir / "price_coverage.csv")
    atomic_write_csv(assignments, output_dir / "point_in_time_assignments.csv")
    atomic_write_parquet(sec, output_dir / "sec_point_in_time_features.parquet")
    atomic_write_parquet(
        pd.concat([result["equity"] for result in results.values()], ignore_index=True),
        output_dir / "equity_curves.parquet",
    )
    transaction_frames = [result["transactions"] for result in results.values() if not result["transactions"].empty]
    selection_frames = [result["selections"] for result in results.values() if not result["selections"].empty]
    atomic_write_csv(
        pd.concat(transaction_frames, ignore_index=True) if transaction_frames else pd.DataFrame(),
        output_dir / "transactions.csv",
    )
    atomic_write_csv(
        pd.concat(selection_frames, ignore_index=True) if selection_frames else pd.DataFrame(),
        output_dir / "selection_audit.csv",
    )
    write_json(
        {name: result["validation"] for name, result in results.items()},
        output_dir / "execution_validation.json",
    )
    write_json(audit, output_dir / "audit.json")
    _write_report(output_dir, comparison, decisions, promotions, fundamental_coverage, diagnostics, audit)
    return {
        "comparison": comparison,
        "decisions": decisions,
        "diagnostics": diagnostics,
        "promotions": promotions,
        "audit": audit,
    }


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output-dir", type=Path, default=DEFAULT_OUTPUT)
    parser.add_argument("--refresh-sec", action="store_true")
    parser.add_argument("--log-level", default="INFO")
    args = parser.parse_args()
    logging.basicConfig(level=getattr(logging, str(args.log_level).upper()))
    result = run_research(output_dir=args.output_dir, refresh_sec=args.refresh_sec)
    print(result["audit"]["conclusion"])
    print(result["comparison"].loc[result["comparison"]["period"].eq("recent_5y")].to_string(index=False))


if __name__ == "__main__":
    main()
