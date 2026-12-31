"""Builds the report's issue briefs: read the sources, write, check. Never stops a report."""
from __future__ import annotations

import logging
from typing import Any

import pandas as pd

from .issue_sources import collect_sentences
from .issue_writer import Chat, WriterError, chat_from_environment, write_issue_briefs

LOGGER = logging.getLogger(__name__)

#: Days before the market date whose event pages are read: a weekend event still moves Monday.
EVENT_DAYS_BEFORE_MARKET = 2


def _skipped(reason: str) -> tuple[list[dict[str, Any]], dict[str, Any]]:
    LOGGER.info("Issue briefs skipped: %s", reason)
    return [], {"written": 0, "skipped": reason}


def build_issue_briefs(
    news: pd.DataFrame,
    *,
    as_of: pd.Timestamp,
    market_date: pd.Timestamp,
    lookback_days: int,
    reconstructed: bool,
    chat: Chat | None = None,
) -> tuple[list[dict[str, Any]], dict[str, Any]]:
    """The briefs and an audit record. A reconstructed report gets none: the sources are read as
    they stand now and could tell what was not known when the report was due."""
    if reconstructed:
        return _skipped("reconstructed report")
    writer = chat or chat_from_environment()
    if writer is None:
        return _skipped("CLOUDFLARE_AI_TOKEN is not set")
    try:
        return _write(news, as_of, market_date, lookback_days, writer)
    except WriterError as error:
        LOGGER.warning("Issue briefs failed: %s", error)
        return [], {"written": 0, "failures": [f"writer: {error}"]}
    except Exception as error:  # noqa: BLE001 - an unforeseen answer must not cost the whole report
        LOGGER.warning("Issue briefs failed: %s", type(error).__name__)
        return [], {"written": 0, "failures": [type(error).__name__]}


def _write(news: pd.DataFrame, as_of: pd.Timestamp, market_date: pd.Timestamp, lookback_days: int,
           writer: Chat) -> tuple[list[dict[str, Any]], dict[str, Any]]:
    first = market_date - pd.Timedelta(EVENT_DAYS_BEFORE_MARKET, unit="D")
    days = list(pd.date_range(first, as_of, freq="D"))
    start = market_date - pd.Timedelta(lookback_days, unit="D")
    sentences, failures = collect_sentences(news.to_dict(orient="records"), days, start)
    briefs, audit = write_issue_briefs(sentences, writer, f"{first:%Y-%m-%d} to {as_of:%Y-%m-%d}")
    return briefs, {**audit, "sentences": len(sentences), "failures": failures}
