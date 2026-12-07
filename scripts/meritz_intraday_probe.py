"""Temporary read-only probe: can Meritz minute candles back up Yahoo for the swing account?

Prints response codes, bar counts, bar times and prices only; never the app key, secret or token.
Checks: token issuance, 5-minute candles (delayed vs real-time, paging depth, latest-bar delay),
a bar-by-bar comparison with Yahoo for one past session, and which US index codes resolve.
"""

from __future__ import annotations

import json
import os
import sys
import time
import uuid
from datetime import datetime, timedelta, timezone
from zoneinfo import ZoneInfo

import requests

BASE = "https://openapi.imeritz.com:9443"
KST = ZoneInfo("Asia/Seoul")
NEW_YORK = ZoneInfo("America/New_York")
OK = {"0000", "0001"}


def mac() -> str:
    node = uuid.getnode()
    return "".join(f"{(node >> shift) & 0xFF:02X}" for shift in range(40, -1, -8))


def issue_token() -> tuple[str, dict]:
    response = requests.post(f"{BASE}/oauth2/token", timeout=20, headers={"content-type": "application/x-www-form-urlencoded"},
                             data={"grant_type": "client_credentials", "client_id": os.environ["MERITZ_APP_KEY"],
                                   "client_secret": os.environ["MERITZ_APP_SECRET"], "scope": "login"})
    body = response.json()
    return body.get("access_token", ""), {"http": response.status_code, "expires_in": body.get("expires_in"),
                                          "rsp_cd": body.get("rsp_cd"), "rsp_msg": body.get("rsp_msg")}


def get(token: str, path: str, params: dict) -> dict:
    time.sleep(0.15)  # stay under 10 calls per second per API
    response = requests.get(f"{BASE}{path}", params=params, timeout=20, headers={"authorization": f"Bearer {token}", "mac_address": mac()})
    try:
        return response.json() or {}
    except ValueError:
        return {"rsp_cd": f"HTTP{response.status_code}", "rsp_msg": response.text[:120]}


def bar_time(row: dict) -> datetime:
    return datetime.strptime(row["korea_date"] + row["korea_hour"], "%Y%m%d%H%M%S").replace(tzinfo=KST)


def minutes(token: str, exchange: str, symbol: str, delayed: str, pages: int) -> list[dict]:
    rows, key = [], None
    for page in range(pages):
        params = {"mrkt_div_code": "OV", "mrkt_cls_code": exchange, "iscd": symbol, "dely_rltm_cls_code": delayed, "hour_cls_code": "300"}
        if key:
            params.update(tr_cont="1", tr_cont_key=key)
        body = get(token, "/market/v1/overseas/candles/minutes", params)
        code = str(body.get("rsp_cd"))
        if code not in OK:
            print(f"    page {page + 1}: rsp_cd {code} {body.get('rsp_msg')} {body.get('rsp_sub_msg') or ''}")
            break
        data = body.get("data") or []
        rows.extend(data)
        if page == 0:
            print(f"    page 1: {len(data)} bars, fields {sorted(data[0]) if data else []}")
        if body.get("tr_cont") != "1" or not body.get("tr_cont_key"):
            break
        key = body["tr_cont_key"]
    return rows


def yahoo_bars(symbol: str, start: datetime, end: datetime) -> dict[datetime, list[float]]:
    response = requests.get(f"https://query2.finance.yahoo.com/v8/finance/chart/{symbol}", timeout=20,
                            headers={"User-Agent": "rebalancing-meritz-probe/1.0"},
                            params={"period1": int(start.timestamp()), "period2": int(end.timestamp()), "interval": "5m"})
    result = response.json()["chart"]["result"][0]
    quote = result["indicators"]["quote"][0]
    return {datetime.fromtimestamp(stamp, timezone.utc): [quote[k][i] for k in ("open", "high", "low", "close")]
            for i, stamp in enumerate(result.get("timestamp") or []) if quote["close"][i] is not None}


def main() -> int:
    now = datetime.now(timezone.utc)
    print(f"now {now.isoformat()} = New York {now.astimezone(NEW_YORK):%Y-%m-%d %H:%M}")
    token, info = issue_token()
    print("token #1:", json.dumps(info, ensure_ascii=False))
    if not token:
        return 1
    second, info2 = issue_token()
    print("token #2 (immediately after):", json.dumps(info2, ensure_ascii=False), "| same token as #1:", second == token)
    token = second or token

    print("\n== 5-minute candles")
    for exchange, symbol in [("OQ", "IBB"), ("NY", "DD"), ("NY", "AWK")]:
        for delayed in ("1", "0"):
            print(f"  {symbol} ({exchange}) {'delayed' if delayed == '1' else 'real-time'}:")
            rows = minutes(token, exchange, symbol, delayed, pages=12 if delayed == "1" and symbol == "IBB" else 1)
            if not rows:
                continue
            times = sorted(bar_time(row) for row in rows)
            latest = times[-1]
            print(f"    {len(rows)} bars, {times[0].astimezone(NEW_YORK):%m-%d %H:%M} ~ {latest.astimezone(NEW_YORK):%m-%d %H:%M} New York"
                  f" | latest bar is {(now - latest).total_seconds() / 60:.0f} min before now")
            print(f"    latest row: {json.dumps(max(rows, key=bar_time), ensure_ascii=False)}")

    print("\n== Meritz vs Yahoo, IBB 2026-12-04 (first and last bars of the session)")
    rows = minutes(token, "OQ", "IBB", "1", pages=12)
    meritz = {bar_time(row).astimezone(timezone.utc): [float(row[k]) for k in ("oprc", "hprc", "lprc", "prpr")] for row in rows}
    day_open = datetime(2026, 12, 4, 14, 30, tzinfo=timezone.utc)
    yahoo = yahoo_bars("IBB", day_open, day_open + timedelta(hours=7))
    shared = sorted(set(meritz) & set(yahoo))
    shifted = sorted(set(stamp - timedelta(minutes=5) for stamp in meritz) & set(yahoo))
    print(f"  bars on that day: Meritz {sum(1 for s in meritz if s.date() == day_open.date())}, Yahoo {len(yahoo)}, same start time {len(shared)}, Meritz time = bar end {len(shifted)}")
    for stamp in (shared or [])[:2] + (shared or [])[-1:]:
        print(f"  {stamp.astimezone(NEW_YORK):%H:%M} Meritz {meritz[stamp]} Yahoo {[round(v, 4) for v in yahoo[stamp]]}")

    print("\n== US index codes (daily candles)")
    for code in ["NAS@IXIC", "SPI@SPX", "SPX@SPX", "NAS@NDX", "NAS@NDX100", "DJI@DJI", "DJI@.DJI", "RUS@RUT", "RUI@RUT", "NAS@RUT",
                 "CBO@VIX", "VIX@VIX", "CBOE@VIX"]:
        body = get(token, "/market/v1/overseas/index/candles/days", {"iscd": code, "period_cls_code": "D"})
        data = body.get("data") or []
        last = max(data, key=lambda row: row.get("date", "")) if data else {}
        print(f"  {code:12} rsp_cd {body.get('rsp_cd')} rows {len(data)} last {last.get('date')} close {last.get('prpr') or last.get('clpr')} {body.get('rsp_msg') if not data else ''}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
