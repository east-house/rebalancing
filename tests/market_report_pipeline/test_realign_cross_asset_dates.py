import copy

import numpy as np
import pandas as pd
import pytest

from market_report_pipeline.realign_cross_asset_dates import ahead_rows, realign_bundle, run


def history(last: str, days: int = 320, start_price: float = 80.0) -> pd.DataFrame:
    dates = pd.bdate_range(end=pd.Timestamp(last), periods=days)
    close = start_price + np.arange(days) * 0.1
    return pd.DataFrame({"date": dates, "open": close, "high": close, "low": close, "close": close, "volume": 1000.0})


def risk_row(name: str, ticker: str, date: str, close: float) -> dict:
    return {"name": name, "ticker": ticker, "category": "위험·자산", "date": date, "close": close, "return_1d": 0.0,
            "return_5d": 0.0, "ma50_gap": 0.0, "ma200_gap": 0.0, "chart_phase": "old"}


def bundle(ahead: bool = True) -> dict:
    date = "2026-08-27" if ahead else "2026-08-26"
    return {
        "displayDate": "2026-08-27", "marketDate": "2026-08-26",
        "summary": {"state": {"state": "상승 추세", "risk_level": "보통", "breadth_above_ma50": 0.6, "vix": 15.0}},
        "macro": [{"series": "DGS10", "value": 4.0, "change": 0.01, "observation_date": "2026-08-26"}], "sectors": [{"sector": "Energy", "relative_1d": 0.01}],
        "indices": [{"name": "S&P 500", "return_1d": 0.0}, {"name": "Russell 2000", "return_1d": 0.0}],
        "risks": [risk_row("VIX", "^VIX", "2026-08-26", 15.0), risk_row("WTI Crude Oil", "CL=F", date, 999.0), risk_row("Gold", "GC=F", date, 999.0)],
        "transmissions": [{"driver": "장기금리", "change": "keep"}, {"driver": "유가", "change": "old"}],
    }


HISTORIES = {"CL=F": history("2026-08-27"), "GC=F": history("2026-08-27", start_price=4000.0)}


def test_uses_the_bar_of_the_market_date_and_keeps_the_rest():
    original = bundle()
    frozen = copy.deepcopy(original)

    result = realign_bundle(original, HISTORIES)

    assert original == frozen
    oil = next(row for row in result["risks"] if row["name"] == "WTI Crude Oil")
    expected = HISTORIES["CL=F"].loc[HISTORIES["CL=F"]["date"].le("2026-08-26"), "close"].iloc[-1]
    assert oil["date"] == "2026-08-26" and oil["close"] == pytest.approx(expected)
    assert set(oil) == set(original["risks"][1])  # same fields as published
    assert result["risks"][0] == original["risks"][0]
    assert result["transmissions"][0] == original["transmissions"][0]
    assert result["transmissions"][1]["change"] != "old"
    assert result["crossAssetRevision"]["previous"]["WTI Crude Oil"]["date"] == "2026-08-27"
    assert (result["displayDate"], result["marketDate"]) == ("2026-08-27", "2026-08-26")


def test_leaves_aligned_or_revised_reports_alone():
    aligned = bundle(ahead=False)
    assert ahead_rows(aligned) == []
    assert realign_bundle(aligned, HISTORIES) is aligned
    revised = realign_bundle(bundle(), HISTORIES)
    assert realign_bundle(revised, HISTORIES) is revised


def test_refuses_when_the_market_date_bar_is_missing():
    gap = {key: frame.loc[frame["date"].ne(pd.Timestamp("2026-08-26"))] for key, frame in HISTORIES.items()}
    with pytest.raises(ValueError, match="no CL=F bar for 2026-08-26"):
        realign_bundle(bundle(), gap)


def test_dry_run_writes_the_comparison_and_stages_nothing(tmp_path):
    class Store:
        staged = []
        def load(self, key):
            return {"reports": [{"displayDate": "2026-08-27"}]} if key.endswith("index.json") else bundle()
        def stage(self, *args):
            self.staged.append(args)

    store = Store()
    result = run(store, tmp_path, dry_run=True, fetch=lambda ticker, start, end: HISTORIES[ticker].copy())

    assert result == {"dryRun": True, "reports": 1, "updated": 1}
    assert store.staged == []
    assert (tmp_path / "realign_cross_assets_summary.json").exists()
