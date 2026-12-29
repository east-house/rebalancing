"""What the market report hands to the trading report: changes, event risks, and data caveats.

The market report describes the market. The trading report needs a compact view of what changed
since the previous session, which scheduled events fall on the session the reader trades, and
which parts of today's data are weaker than usual. Everything here is read from artifacts the
pipeline already wrote; the only date used is the bundle's existing ``tradeDate``.
"""

from __future__ import annotations

import math
from typing import Any, Mapping, Sequence

# A rank change this large in a day (of 11 sectors / 8 themes) is shown as a rotation.
MIN_RANK_SHIFT = 2


def _number(value: Any) -> float | None:
    try:
        number = float(value)
    except (TypeError, ValueError):
        return None
    return number if math.isfinite(number) else None


def state_change(state: Mapping[str, Any]) -> dict[str, Any]:
    previous = state.get("previous") or {}
    day = previous.get("1d") or {}
    week = previous.get("5d") or {}
    current = state.get("state")
    return {
        "current": current,
        "riskLevel": state.get("risk_level"),
        "previous1d": day.get("state"),
        "previous5d": week.get("state"),
        "previousRisk1d": day.get("risk_level"),
        # Unknown (reports before 2026-12) is not a change.
        "changed1d": bool(day.get("state")) and day.get("state") != current,
        "changed5d": bool(week.get("state")) and week.get("state") != current,
    }


def rank_shifts(rows: Sequence[Mapping[str, Any]], name_key: str) -> list[dict[str, Any]]:
    """Groups whose one-day rank moved by ``MIN_RANK_SHIFT`` or more, biggest move first."""

    shifts = []
    for row in rows:
        change = _number(row.get("rank_change_1d"))
        if change is None or abs(change) < MIN_RANK_SHIFT:
            continue
        shifts.append({
            "name": row.get(name_key),
            "rank": row.get("rank"),
            "change1d": int(change),
            "change5d": None if _number(row.get("rank_change_5d")) is None else int(row["rank_change_5d"]),
        })
    return sorted(shifts, key=lambda item: -abs(item["change1d"]))


def theme_moves(themes: Sequence[Mapping[str, Any]]) -> list[dict[str, Any]]:
    return [
        {
            "theme": row.get("theme"),
            "window": row.get("move_window"),
            "return": row.get("move_return"),
            "relative": row.get("move_relative"),
            "cause": row.get("move_cause"),
            "headline": row.get("move_headline"),
            "url": row.get("move_url"),
        }
        for row in themes
        if row.get("move_window")
    ]


def event_risks(
    trade_date: str,
    upcoming_events: Sequence[Mapping[str, Any]],
    earnings: Sequence[Mapping[str, Any]],
) -> list[dict[str, Any]]:
    """Official releases (US Eastern time) and earnings dated on the session the reader trades."""

    risks: list[dict[str, Any]] = []
    for row in upcoming_events:
        when = str(row.get("event_time") or "")
        if when[:10] == trade_date:
            risks.append({"kind": "경제지표", "time": when[11:16], "label": row.get("event"), "source": row.get("source")})
    for row in earnings:
        # An estimated date is shown in the market report only; it is no reason to skip a trade.
        if row.get("estimated") is True:
            continue
        if str(row.get("report_date") or "")[:10] == trade_date:
            risks.append({"kind": "실적", "time": row.get("timing"), "label": row.get("name"), "symbol": row.get("symbol")})
    return risks


def _flag(code: str, detail: str) -> dict[str, str]:
    return {"code": code, "detail": detail}


def quality_flags(quality: Mapping[str, Any]) -> list[dict[str, str]]:
    """Machine-readable caveats; an empty list means nothing weaker than usual."""

    flags: list[dict[str, str]] = []
    prices = quality.get("prices") or {}
    excluded = prices.get("delisted_members_excluded") or []
    if excluded:
        flags.append(_flag("delisted_excluded", ", ".join(map(str, excluded))))
    rounds = prices.get("rounds") or []
    unresolved = (rounds[-1].get("unresolved_symbols") if rounds else None) or []
    if unresolved:
        flags.append(_flag("stale_symbols", ", ".join(map(str, unresolved))))
    if (quality.get("treasury_yields") or {}).get("matches_market_date") is False:
        flags.append(_flag("rates_other_session", "국채금리 관측일이 시장일과 다름"))
    for name, calendar in (quality.get("calendars") or {}).items():
        if isinstance(calendar, Mapping) and calendar.get("fallback_used"):
            flags.append(_flag("calendar_fallback", f"{name.upper()} 공식 일정을 대체 목록으로 사용"))
    news = quality.get("news") or {}
    if news.get("failures"):
        flags.append(_flag("news_feed_failures", f"뉴스 피드 {len(news['failures'])}개 수집 실패"))
    earnings = quality.get("earnings") or {}
    if earnings.get("ok") is False:
        flags.append(_flag("earnings_missing", "실적 일정 수집 실패"))
    elif earnings.get("estimated"):
        flags.append(_flag("earnings_missing", "확정 일정을 받지 못해 매매일 실적을 확인하지 않음"))
    if (quality.get("rotation_history") or {}).get("failures"):
        flags.append(_flag("rotation_incomplete", "전일·5일 전 순위 비교 일부 실패"))
    return flags


def build_trading_context(
    *,
    trade_date: str,
    state: Mapping[str, Any],
    sectors: Sequence[Mapping[str, Any]],
    themes: Sequence[Mapping[str, Any]],
    upcoming_events: Sequence[Mapping[str, Any]],
    earnings: Sequence[Mapping[str, Any]],
    quality: Mapping[str, Any],
) -> dict[str, Any]:
    return {
        "tradeDate": trade_date,
        "stateChange": state_change(state),
        "sectorShifts": rank_shifts(sectors, "sector_display"),
        "themeShifts": rank_shifts(themes, "theme"),
        "themeMoves": theme_moves(themes),
        "eventRisks": event_risks(trade_date, upcoming_events, earnings),
        "qualityFlags": quality_flags(quality),
    }
