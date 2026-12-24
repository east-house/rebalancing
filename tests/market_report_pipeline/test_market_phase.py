import numpy as np
import pandas as pd

from market_report_pipeline import market_phase as mp

CONFIG = {
    "indices": {"S&P 500": "^GSPC"},
    "risk_assets": {"VIX": "^VIX"},
    "sector_proxies": {"Technology": "XLK", "Energy": "XLE", "Utilities": "XLU", "Health Care": "XLV"},
    "themes": {"AI 반도체": {"proxy": "SMH", "members": ["NVDA"]}},
}
DAYS = pd.bdate_range("2024-01-01", periods=320)


def frame(ticker: str, closes) -> pd.DataFrame:
    closes = np.asarray(closes, dtype=float)
    return pd.DataFrame({"date": DAYS[: len(closes)], "ticker": ticker, "open": closes, "high": closes * 1.01,
                         "low": closes * 0.99, "close": closes, "volume": 1})


def panel(index, vix, etfs: dict[str, np.ndarray], extra: dict[str, np.ndarray] | None = None) -> pd.DataFrame:
    parts = [frame("^GSPC", index), frame("^VIX", vix), frame("SPY", index)]
    parts += [frame(ticker, closes) for ticker, closes in {**etfs, **(extra or {})}.items()]
    return pd.concat(parts, ignore_index=True)


def rising(rate: float, n: int = len(DAYS)) -> np.ndarray:
    return 100 * (1 + rate) ** np.arange(n)


def test_raw_phase_follows_the_report_rules():
    assert mp.raw_phase(0.04, 0.10, -0.01, 15) == mp.TREND_UP
    assert mp.raw_phase(0.02, 0.10, -0.01, 15) == mp.RANGE  # 상승 but not more than 2.8% above the 50-day line
    assert mp.raw_phase(0.04, 0.10, -0.06, 15) == mp.RANGE  # a correction is not 상승
    assert mp.raw_phase(-0.01, -0.02, -0.04, 20) == mp.DOWN_MILD
    assert mp.raw_phase(0.01, 0.02, -0.10, 25) == mp.DOWN_FEAR  # 10% below the high is 하락 even above the lines


def test_confirm_switches_only_after_three_dates_in_a_row():
    raw = ["보합", "추세 상승", "추세 상승", "보합", "추세 상승", "추세 상승", "추세 상승", "보합"]
    assert mp.confirm(raw) == ["보합", "보합", "보합", "보합", "보합", "보합", "추세 상승", "추세 상승"]
    assert mp.confirm([]) == []


def test_trend_up_buys_the_strongest_etfs_above_their_50_day_line():
    etfs = {"XLK": rising(0.003), "SMH": rising(0.004), "XLE": rising(0.001), "XLU": rising(-0.001), "XLV": rising(0.002)}
    prices = panel(rising(0.002), np.full(len(DAYS), 14.0), etfs)
    out = mp.build_market_phase(prices, CONFIG, DAYS[-1], [], [], {"XLK": "기술 ETF"})
    assert out["phase"] == mp.TREND_UP and out["exits"] == mp.EXIT_TRAIL and out["sizeMultiplier"] is None
    assert [item["ticker"] for item in out["candidates"]] == ["SMH", "XLK", "XLV"]  # XLU is below its 50-day line
    item = out["candidates"][1]
    assert item["name"] == "기술 ETF" and item["setup"] == "모멘텀"
    assert abs(item["stop"] - (item["reference"] - 2 * item["atr"])) < 1e-3
    assert abs(item["target2"] - (item["reference"] + 4 * item["atr"])) < 1e-3
    assert out["marketDate"] == DAYS[-1].strftime("%Y-%m-%d") and len(out["history"]) == mp.HISTORY_SHOWN


def test_a_holiday_row_of_another_symbol_does_not_blank_the_etf_windows():
    etfs = {"XLK": rising(0.003), "SMH": rising(0.004), "XLE": rising(0.001), "XLU": rising(0.0005), "XLV": rising(0.002)}
    prices = panel(rising(0.002), np.full(len(DAYS), 14.0), etfs)
    holiday = pd.DataFrame({"date": [DAYS[-30] + pd.Timedelta(days=1)], "ticker": ["XLK"], "open": [np.nan],
                            "high": [np.nan], "low": [np.nan], "close": [np.nan], "volume": [0]})
    out = mp.build_market_phase(pd.concat([prices, holiday]), CONFIG, DAYS[-1], [], [])
    assert len(out["candidates"]) == 3


def test_mild_downtrend_lists_only_the_strong_candidates_to_leave_out():
    index = np.concatenate([rising(0.002, 260), rising(0.002, 260)[-1] * rising(-0.004, 60)])
    members = {f"M{i}": rising(0.0002 * i) for i in range(10)}
    prices = panel(index, np.full(len(DAYS), 20.0), {}, {**members, "HOT": rising(0.01), "COLD": rising(-0.002)})
    out = mp.build_market_phase(prices, CONFIG, DAYS[-1], list(members), ["HOT", "COLD"])
    assert out["phase"] == mp.DOWN_MILD and out["sizeMultiplier"] == 0.5
    assert out["excluded"] == ["HOT"] and out["candidates"] == []
    assert out["rebound"]["on"] is False and out["rebound"]["dollarBelowAvg"] is None  # no dollar series configured


def dip_then_thrust() -> np.ndarray:
    """Up for 300 dates, −1%/date for 10, then +3%/date for the last 10: below the 20-day line 10 dates ago, above it now."""

    base = rising(0.001, 300)
    dip = base[-1] * rising(-0.01, 11)[1:] / 100
    return np.concatenate([base, dip, dip[-1] * rising(0.03, 11)[1:] / 100])


def mild_downtrend_index() -> np.ndarray:
    return np.concatenate([rising(0.002, 260), rising(0.002, 260)[-1] * rising(-0.004, 60)])


SECTOR_ETFS = {"XLK": rising(0.003), "XLE": rising(0.001), "XLU": rising(-0.001), "XLV": rising(0.002), "SMH": rising(0.006)}


def test_mild_downtrend_rebound_buys_the_strongest_sector_etfs_when_breadth_jumps():
    members = {f"M{i}": dip_then_thrust() for i in range(10)}
    prices = panel(mild_downtrend_index(), np.full(len(DAYS), 20.0), SECTOR_ETFS, members)
    out = mp.build_market_phase(prices, CONFIG, DAYS[-1], list(members), [], {"XLK": "기술 ETF"})
    assert out["phase"] == mp.DOWN_MILD and out["sizeMultiplier"] == 0.5
    assert out["rebound"]["on"] is True and out["rebound"]["breadthChange"] >= mp.REBOUND_BREADTH_GAIN
    # sector ETFs only (SMH is a theme), above the 50-day line, by 60-day return
    assert [item["ticker"] for item in out["candidates"]] == ["XLK", "XLV", "XLE"]
    assert out["candidates"][0]["setup"] == "반등 모멘텀" and out["candidates"][0]["name"] == "기술 ETF"


def test_mild_downtrend_rebound_also_turns_on_when_the_dollar_is_below_its_20_day_average():
    config = {**CONFIG, "risk_assets": {"VIX": "^VIX", "US Dollar ETF proxy": "UUP"}}
    members = {f"M{i}": rising(0.0002 * i) for i in range(10)}
    prices = panel(mild_downtrend_index(), np.full(len(DAYS), 20.0), SECTOR_ETFS, {**members, "UUP": rising(-0.001)})
    out = mp.build_market_phase(prices, config, DAYS[-1], list(members), [])
    assert out["rebound"] == {**out["rebound"], "on": True, "dollarBelowAvg": True}
    assert len(out["candidates"]) == 3
    rising_dollar = panel(mild_downtrend_index(), np.full(len(DAYS), 20.0), SECTOR_ETFS, {**members, "UUP": rising(0.001)})
    off = mp.build_market_phase(rising_dollar, config, DAYS[-1], list(members), [])
    assert off["rebound"]["on"] is False and off["candidates"] == []


def test_other_phases_carry_no_rebound_signal():
    prices = panel(rising(0.002), np.full(len(DAYS), 14.0), SECTOR_ETFS)
    assert mp.build_market_phase(prices, CONFIG, DAYS[-1], [], [])["rebound"] is None


def test_fear_waits_three_dates_then_buys_the_deepest_high_beta_etfs():
    index = np.concatenate([rising(0.002, 260), rising(0.002, 260)[-1] * rising(-0.006, 60)])
    vix = np.concatenate([np.full(260, 15.0), np.full(60, 30.0)])
    etfs = {"XLK": index * 1.5, "SMH": rising(-0.002), "XLE": rising(0.001), "XLU": rising(0.0005), "XLV": rising(0.0008)}
    prices = panel(index, vix, etfs)
    history = mp.phase_history(prices, CONFIG, DAYS[-1])
    first = history.index[history["phase"].eq(mp.DOWN_FEAR)][0]
    early = mp.build_market_phase(prices, CONFIG, first, [], [])
    assert early["phase"] == mp.DOWN_FEAR and early["age"] == 1 and early["candidates"] == []
    late = mp.build_market_phase(prices, CONFIG, DAYS[-1], [], [])
    assert late["sizeMultiplier"] == 1.33 and len(late["candidates"]) == 3
    assert late["candidates"][0]["setup"] == "반등"


def test_no_phase_without_the_market_dates_close():
    prices = panel(rising(0.002), np.full(len(DAYS), 14.0), {"XLK": rising(0.003)})
    assert mp.build_market_phase(prices, CONFIG, DAYS[-1] + pd.Timedelta(days=1), [], []) is None


WARN_CONFIG = {**CONFIG, "indices": {"S&P 500": "^GSPC", "Russell 2000": "^RUT"},
               "risk_assets": {"VIX": "^VIX", "Gold": "GC=F"}}
SAFE = {"GLD": rising(0.001), "UUP": rising(0.0005), "XLU": rising(0.0008)}


def warning_panel(small, gold, vix=None):
    vix = np.full(len(DAYS), 14.0) if vix is None else vix
    return panel(rising(0.002), vix, SECTOR_ETFS, {**SAFE, "^RUT": small, "GC=F": gold})


def test_a_quiet_date_with_two_signs_buys_gold_dollar_and_utilities_instead():
    # near the high with VIX 14 (quiet), small caps lagging the S&P 500, VIX never at 20 (long calm)
    out = mp.build_market_phase(warning_panel(rising(0.0005), rising(0.0)), WARN_CONFIG, DAYS[-1], [], [])
    assert out["version"] == mp.PHASE_VERSION and out["phase"] == mp.TREND_UP
    warning = out["warning"]
    assert warning["on"] and warning["quiet"] and "고점 근처" in warning["quietBy"]
    assert warning["signs"] == {"smallCap": True, "gold": False, "calm": True}
    assert [item["ticker"] for item in out["candidates"]] == ["GLD", "UUP", "XLU"]
    assert {item["setup"] for item in out["candidates"]} == {mp.SAFE_SETUP} and out["candidates"][0]["name"] == "금 ETF"
    assert out["sizeMultiplier"] is None and out["safeAssets"] == list(mp.SAFE_ASSETS)


def test_one_sign_is_not_a_warning_and_the_phase_keeps_its_own_etfs():
    calm_only = mp.build_market_phase(warning_panel(rising(0.003), rising(0.0)), WARN_CONFIG, DAYS[-1], [], [])
    assert calm_only["warning"]["on"] is False and calm_only["warning"]["signs"] == {"smallCap": False, "gold": False, "calm": True}
    assert [item["ticker"] for item in calm_only["candidates"]] == ["SMH", "XLK", "XLV"]
    # a VIX close at 20 ten dates ago ends the long calm; small caps lagging alone is one sign
    vix = np.full(len(DAYS), 14.0); vix[-10] = 21.0
    recent = mp.build_market_phase(warning_panel(rising(0.0005), rising(0.0), vix), WARN_CONFIG, DAYS[-1], [], [])
    assert recent["warning"]["calmSessions"] == 9 and recent["warning"]["on"] is False


def test_gold_rising_counts_as_a_sign_and_missing_series_count_as_off():
    gold = mp.build_market_phase(warning_panel(rising(0.003), rising(0.003)), WARN_CONFIG, DAYS[-1], [], [])
    assert gold["warning"]["signs"]["gold"] and gold["warning"]["on"]
    plain = mp.build_market_phase(panel(rising(0.002), np.full(len(DAYS), 14.0), SECTOR_ETFS), CONFIG, DAYS[-1], [], [])
    assert plain["warning"]["signs"]["smallCap"] is False and plain["warning"]["signs"]["gold"] is False
    assert plain["warning"]["on"] is False
