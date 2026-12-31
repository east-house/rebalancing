"""The report's issue briefs: the morning's drafts, tested again. Never stops a report."""
from __future__ import annotations

import logging
from typing import Any

import pandas as pd

from .issue_drafts import briefs_from_drafts, event_days, read_drafts
from .issue_sources import collect_sentences

LOGGER = logging.getLogger(__name__)


def _skipped(reason: str) -> tuple[list[dict[str, Any]], dict[str, Any]]:
    LOGGER.info("Issue briefs skipped: %s", reason)
    return [], {"written": 0, "skipped": reason}


def build_issue_briefs(
    news: pd.DataFrame,
    *,
    as_of: pd.Timestamp,
    market_date: pd.Timestamp,
    lookback_days: int,
    drafts_issue: int,
    reconstructed: bool,
) -> tuple[list[dict[str, Any]], dict[str, Any]]:
    """The briefs and an audit record. A reconstructed report gets none: the sources are read as
    they stand now and could tell what was not known when the report was due."""
    if reconstructed:
        return _skipped("reconstructed report")
    try:
        stories = read_drafts(as_of, drafts_issue)
        if stories is None:
            return _skipped("no draft for this report date")
        sentences, failures = collect_sentences(
            news.to_dict(orient="records"), event_days(as_of, market_date), market_date - pd.Timedelta(lookback_days, unit="D"))
        briefs, problems = briefs_from_drafts(stories, sentences)
    except Exception as error:  # noqa: BLE001 - an unforeseen draft or answer must not cost the whole report
        LOGGER.warning("Issue briefs failed: %s", type(error).__name__)
        return [], {"written": 0, "failures": [type(error).__name__]}
    return briefs, {"drafted": len(stories), "written": len(briefs), "problems": problems, "failures": failures}
