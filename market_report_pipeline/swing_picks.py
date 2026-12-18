"""Which of a trading report's swing candidates become its priority candidates, under other orders (read only).

The trading report (src/features/trading/tradingRules.ts, ``priorityCandidates``) keeps candidates with
an actionable setup, a chart stop that is not too wide and no earnings on the trade date, orders them
best setup first, then strongest group, then shortest stop, and keeps the first PRIORITY_LIMIT; the
swing plan (src/features/swing-account/swingPlan.ts) then drops any without a stop basis or two
take-profit points. The account buys exactly those (each plan's ``candidates``).

Here the same filter can be ordered otherwise, from the plan's own ``research.universe`` (every
candidate the report had that day), so the record replay and the backtest can ask "had the report
picked by another order, would the account have done better?" before the report itself is changed.
``REPORT_ORDER`` mirrors the report's order; the selection review checks it reproduces the plans.
Nothing here reads or converts dates.
"""

from __future__ import annotations

from collections.abc import Callable

# Mirrors of src/features/trading/tradingRules.ts (SETUP_ORDER, ACTIONABLE, PRIORITY_LIMIT).
SETUP_ORDER = ("돌파", "눌림 매수", "추세 추종", "전환 관찰", "추격 금지", "제외")
ACTIONABLE = ("돌파", "눌림 매수", "추세 추종")
PRIORITY_LIMIT = 5
EARNINGS_WARNING = "매매일 실적"
REPORT_ORDER = "리포트 순서"
INF = float("inf")


def _setup_rank(row: dict) -> int:
    setup = row.get("setup")
    return SETUP_ORDER.index(setup) if setup in SETUP_ORDER else len(SETUP_ORDER)


def _stop_distance(row: dict) -> float:
    value = (row.get("plan") or {}).get("stopPct")
    return abs(value) if isinstance(value, (int, float)) else INF


def _group_rank(row: dict) -> float:
    value = row.get("groupRank")
    return value if isinstance(value, (int, float)) else INF


def reward_risk(row: dict) -> float | None:
    """(first take-profit − entry) / (entry − stop) of a universe row, None when it cannot be had."""

    plan = row.get("plan") or {}
    targets, entry, stop = plan.get("targets") or [], plan.get("entry"), plan.get("stop")
    if not targets or entry is None or stop is None or entry <= stop:
        return None
    return (targets[0]["price"] - entry) / (entry - stop)


def _rr_key(row: dict) -> tuple:
    value = reward_risk(row)
    return (INF,) if value is None else (-value,)


def _wide_first(row: dict) -> tuple:
    distance = _stop_distance(row)
    return (INF,) if distance == INF else (-distance,)


def _momentum(row: dict) -> tuple:
    value = row.get("return20d")
    return (-value,) if isinstance(value, (int, float)) else (INF,)


def _group_rank_low_first(row: dict) -> tuple:
    value = _group_rank(row)
    return (INF,) if value == INF else (-value,)


_TREND_FIRST = {"추세 추종": 0, "눌림 매수": 1, "돌파": 2}

#: Orders to pick by: name -> sort key of a universe row (smallest first; ties keep the report's order).
ORDERS: dict[str, Callable[[dict], tuple]] = {
    REPORT_ORDER: lambda row: (_setup_rank(row), _group_rank(row), _stop_distance(row)),
    "그룹 순위 우선": lambda row: (_group_rank(row), _setup_rank(row), _stop_distance(row)),
    "그룹 순위 낮은 순": lambda row: (_group_rank_low_first(row), _setup_rank(row), _stop_distance(row)),  # S-05
    "손익비 높은 순": _rr_key,
    "손절폭 넓은 순": _wide_first,
    "20일 수익률 높은 순": _momentum,
    "추세 추종 우선": lambda row: (_TREND_FIRST.get(row.get("setup"), 9), _group_rank(row), _stop_distance(row)),
}


def eligible(row: dict) -> bool:
    """The report's priority filter: actionable setup, a stop, not too wide, no earnings that day."""

    plan = row.get("plan") or {}
    return (row.get("setup") in ACTIONABLE and plan.get("stop") is not None and not plan.get("wide")
            and not any(str(warning).startswith(EARNINGS_WARNING) for warning in row.get("warnings") or []))


def plan_item(row: dict) -> dict | None:
    """A universe row as the swing plan's buy item (swingPlan.ts), None when the plan would drop it."""

    plan = row.get("plan") or {}
    targets = plan.get("targets") or []
    if plan.get("stop") is None or plan.get("stopBasis") is None or len(targets) < 2 or not targets[0].get("atr"):
        return None
    first, second = targets[0], targets[1]
    return {"ticker": row["ticker"], "name": row.get("name") or row["ticker"], "kind": row.get("kind"),
            "setup": row["setup"], "reference": plan["entry"], "stop": plan["stop"], "stopBasis": plan["stopBasis"],
            "atr": (first["price"] - plan["entry"]) / first["atr"], "target1": first["price"],
            "target2": second["price"], "mddTarget": (row.get("mddTarget") or {}).get("price")}


def ranked(plan: dict, order: str) -> list[dict]:
    """The eligible universe rows of a plan in ``order``, best first (all of them, not only the first five)."""

    rows = [row for row in (plan.get("research") or {}).get("universe") or [] if eligible(row)]
    return sorted(rows, key=ORDERS[order])


def picked(plan: dict, order: str = "") -> list[dict]:
    """The candidates a plan buys under ``order``: the report's own (``candidates``) when it is empty."""

    if not order:
        return plan["candidates"]
    items = (plan_item(row) for row in ranked(plan, order)[:PRIORITY_LIMIT])
    return [item for item in items if item is not None]
