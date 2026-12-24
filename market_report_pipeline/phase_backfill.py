"""The four-phase plan for a market report published before reports carried it (user decision, 2026-12-23).

Reports from 2026-12-23 on carry ``marketPhase`` (market_phase.py, written by the report itself). The swing
account's rebuild from its first session (2026-12-07), and a session whose report was published before the
change, need the same plan for earlier reports: this downloads the daily prices the plan reads (the S&P 500,
VIX, SPY and the 19 ETFs from the report's own history start; the S&P 500 members only on a 하락·완만 date)
and runs the same function on closes up to the report's market date. The market date is the report's own;
no date is converted.
"""

from __future__ import annotations

import json
import logging
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from typing import Any

import pandas as pd

from . import market_phase as mp

LOGGER = logging.getLogger(__name__)
#: The daily report's own history start (config/market-report.yaml settings.history_start).
HISTORY_START = pd.Timestamp("2024-01-01")
WORKERS = 4


#: Daily prices downloaded in this process, per symbol (to the latest session): a rebuild over many
#: sessions downloads each symbol once. Every function of market_phase reads only rows up to its market date.
_CACHE: dict[str, pd.DataFrame] = {}


def _download(symbols: list[str]) -> pd.DataFrame:
    from .support import _download_yahoo_frame

    end = pd.Timestamp.now(tz="UTC").tz_convert(None).normalize() + pd.Timedelta(days=1)

    def one(symbol: str) -> tuple[str, pd.DataFrame | None]:
        try:
            return symbol, _download_yahoo_frame(symbol, HISTORY_START, end, timeout=20, max_retries=3)
        except Exception as error:  # noqa: BLE001 - a missing member only drops out of the 80th percentile
            LOGGER.warning("phase backfill: %s not downloaded (%s)", symbol, error)
            return symbol, None

    missing = sorted({symbol for symbol in symbols if symbol not in _CACHE})
    with ThreadPoolExecutor(max_workers=WORKERS) as pool:
        for symbol, frame in pool.map(one, missing):
            frame = frame if frame is not None else pd.DataFrame(columns=["date", "ticker", "open", "high", "low", "close", "volume"])
            _CACHE[symbol] = frame.assign(date=pd.to_datetime(frame["date"]).dt.normalize())
    frames = [_CACHE[symbol] for symbol in sorted(set(symbols)) if not _CACHE[symbol].empty]
    if not frames:
        return pd.DataFrame(columns=["date", "ticker", "open", "high", "low", "close", "volume"])
    return pd.concat(frames, ignore_index=True)


def _prices(symbols: list[str], stored: pd.DataFrame | None) -> pd.DataFrame:
    """Daily prices of ``symbols``: the report's own stored input prices when given (what the report itself
    read), with only the symbols they lack downloaded."""

    if stored is None:
        return _download(symbols)
    stored = stored.assign(date=pd.to_datetime(stored["date"]).dt.normalize())
    wanted = set(symbols)
    have = set(stored["ticker"].astype(str))
    extra = sorted(wanted - have)
    frames = [stored.loc[stored["ticker"].astype(str).isin(wanted)]]
    if extra:
        frames.append(_download(extra))
    return pd.concat(frames, ignore_index=True)


def _config() -> dict[str, Any]:
    from .us_market_report import DEFAULT_CONFIG, load_config

    return load_config(DEFAULT_CONFIG)


def _base() -> list[str]:
    config = _config()
    dollar = config["risk_assets"].get(mp.DOLLAR_KEY)
    warning = [config["indices"].get(mp.SMALL_CAP_KEY), config["risk_assets"].get(mp.GOLD_KEY)]
    return [str(config["indices"]["S&P 500"]), str(config["risk_assets"]["VIX"]), mp.BENCHMARK, *mp.etf_tickers(config),
            *([str(dollar)] if dollar else []), *(str(t) for t in warning if t), *mp.SAFE_ASSETS]


def market_phase_for(bundle: dict[str, Any], members: list[str] | None = None,
                     stored: pd.DataFrame | None = None) -> dict[str, Any] | None:
    """The ``marketPhase`` the report of ``bundle`` would have carried; None when the prices are not complete.
    ``members`` (the S&P 500 tickers) is looked up when a 하락·완만 date needs it and none is given. ``stored``
    is the report's own input prices (report-inputs/morning/<day>/input_prices.parquet), when available."""

    from .support import fetch_sp500_snapshot
    from .us_market_report import SECTOR_DISPLAY_NAMES

    config = _config()
    market_date = pd.Timestamp(bundle["marketDate"]).normalize()
    base = _base()
    prices = _prices(base, stored)
    history = mp.phase_history(prices, config, market_date)
    if history.empty or history.index[-1] != market_date:
        LOGGER.warning("phase backfill: S&P 500 or VIX close of %s is not available", market_date.date())
        return None
    candidates: list[str] = []
    if history.iloc[-1]["phase"] != mp.DOWN_MILD:
        members = []
    else:
        if members is None:
            members = fetch_sp500_snapshot(market_date)["ticker"].astype(str).tolist()
        candidates = mp.bundle_candidate_tickers(bundle)
        prices = _prices([*base, *members, *candidates], stored)
    return mp.build_market_phase(prices, config, market_date, members, candidates, mp.etf_names(config, SECTOR_DISPLAY_NAMES))


def with_market_phase(bundle: dict[str, Any], stored: pd.DataFrame | None = None) -> dict[str, Any]:
    """``bundle`` with ``marketPhase``: the bundle's own when it is of the current PHASE_VERSION, otherwise one
    made from daily prices (a report published before the current rules, e.g. before the R3 warning of
    2026-12-24); unchanged when it cannot be made."""

    if (bundle.get("marketPhase") or {}).get("version", 0) >= mp.PHASE_VERSION:
        return bundle
    phase = market_phase_for(bundle, stored=stored)
    if phase is None:
        return bundle
    return {**bundle, "marketPhase": {**phase, "backfilled": True}}


def fill_bundles(folder: Path) -> int:
    """Write ``marketPhase`` into every cached bundle of ``folder`` that lacks it (the local copy only; the
    published reports are never changed). Returns how many bundles got one. The swing backtest and the
    daily review build their plans from these copies, so their replay buys what the account bought."""

    from .support import fetch_sp500_snapshot

    paths = sorted(folder.glob("*.json"))
    missing = [(path, json.loads(path.read_text(encoding="utf-8"))) for path in paths]
    missing = [(path, bundle) for path, bundle in missing
               if (bundle.get("marketPhase") or {}).get("version", 0) < mp.PHASE_VERSION and bundle.get("marketDate")]
    if not missing:
        return 0
    try:
        members = fetch_sp500_snapshot(pd.Timestamp.now(tz="UTC").tz_convert(None).normalize())["ticker"].astype(str).tolist()
    except Exception:  # noqa: BLE001 - without members 하락·완만 leaves no candidate out
        LOGGER.exception("phase backfill: S&P 500 members not available")
        members = []
    candidates = sorted({ticker for _, bundle in missing for ticker in mp.bundle_candidate_tickers(bundle)})
    _download([*_base(), *members, *candidates])
    filled = 0
    for path, bundle in missing:
        phase = market_phase_for(bundle, members)
        if phase is None:
            continue
        path.write_text(json.dumps({**bundle, "marketPhase": {**phase, "backfilled": True}}, ensure_ascii=False), encoding="utf-8")
        filled += 1
    LOGGER.info("phase backfill: %d of %d bundles", filled, len(missing))
    return filled
