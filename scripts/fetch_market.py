#!/usr/bin/env python3
"""Fetch a public-market snapshot for the terminal ticker tape.

The live tape in the browser refreshes from Tencent (A/HK/US indices),
Sina (China futures main continuous) and Gate.io (crypto, with fallbacks).
This script writes the small build-time fallback snapshot read first by
assets/js/market.js, so the tape still shows recent quotes if live endpoints
are unreachable.

Usage:
    python scripts/fetch_market.py

Data is relayed from public quote endpoints for reference only and may be
delayed. It is not investment advice.
"""

from __future__ import annotations

import concurrent.futures
import datetime as dt
import json
import re
import sys
import urllib.parse
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "assets" / "data" / "market.json"

# id, region, display name, kind, decimals, provider symbol (optional)
INSTRUMENTS = [
    ("sh000001", "A股", "上证指数", "index", 2, None),
    ("hkHSI", "港股", "恒生指数", "index", 2, None),
    ("usDJI", "美股", "道琼斯", "index", 2, None),
    ("nf_IF0", "期货", "沪深300主连", "future", 2, "IF0"),
    ("BTCUSDT", "加密", "BTC/USDT", "crypto", 2, None),
    ("sz399001", "A股", "深证成指", "index", 2, None),
    ("sz399006", "A股", "创业板指", "index", 2, None),
    ("sh000300", "A股", "沪深300", "index", 2, None),
    ("sh000688", "A股", "科创50", "index", 2, None),
    ("hkHSTECH", "港股", "恒生科技", "index", 2, None),
    ("hkHSCEI", "港股", "国企指数", "index", 2, None),
    ("usIXIC", "美股", "纳斯达克", "index", 2, None),
    ("usINX", "美股", "标普500", "index", 2, None),
    ("nf_IC0", "期货", "中证500主连", "future", 2, "IC0"),
    ("nf_RB0", "期货", "螺纹钢主连", "future", 2, "RB0"),
    ("nf_AU0", "期货", "沪金主连", "future", 2, "AU0"),
    ("nf_SC0", "期货", "原油主连", "future", 2, "SC0"),
    ("nf_CU0", "期货", "沪铜主连", "future", 2, "CU0"),
    ("ETHUSDT", "加密", "ETH/USDT", "crypto", 2, None),
    ("SOLUSDT", "加密", "SOL/USDT", "crypto", 2, None),
    ("BNBUSDT", "加密", "BNB/USDT", "crypto", 2, None),
]

CRYPTO_SYMBOL = {
    "BTCUSDT": "BTC_USDT",
    "ETHUSDT": "ETH_USDT",
    "SOLUSDT": "SOL_USDT",
    "BNBUSDT": "BNB_USDT",
}

UA = "Mozilla/5.0 (compatible; LanguangxunMarketTape/1.0)"


def http_text(url: str, headers: dict[str, str] | None = None, timeout: int = 15) -> bytes:
    req = urllib.request.Request(url, headers={"User-Agent": UA, **(headers or {})})
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        return resp.read()


def normalize_index_asof(value: str) -> str:
    s = (value or "").strip()
    if re.fullmatch(r"\d{14}", s):
        return f"{s[0:4]}-{s[4:6]}-{s[6:8]} {s[8:10]}:{s[10:12]}:{s[12:14]}"
    if re.fullmatch(r"\d{4}/\d{2}/\d{2} \d{2}:\d{2}:\d{2}", s):
        return s.replace("/", "-")
    return s


def fetch_indices() -> dict[str, dict]:
    codes = [row[0] for row in INSTRUMENTS if row[3] == "index"]
    url = "https://qt.gtimg.cn/q=" + ",".join(codes)
    raw = http_text(url, {"Referer": "https://finance.qq.com/"})
    text = raw.decode("gbk", errors="replace")
    out: dict[str, dict] = {}
    for match in re.finditer(r'v_([A-Za-z0-9_]+)="([^"]*)";', text):
        code = match.group(1)
        parts = match.group(2).split("~")
        if len(parts) < 33:
            continue
        try:
            price = float(parts[3])
            prev = float(parts[4])
            pct = float(parts[32])
            chg = float(parts[31])
        except ValueError:
            continue
        if price <= 0:
            continue
        if prev <= 0 and chg == 0 and pct == 0:
            continue
        out[code] = {
            "id": code,
            "value": round(price, 3),
            "change": round(chg, 3),
            "changePct": round(pct, 3),
            "asof": normalize_index_asof(parts[30]),
            "source": "腾讯行情",
        }
    return out


def fetch_future(symbol: str) -> dict | None:
    var = "fut_" + symbol
    encoded = urllib.parse.quote(f"var {var}=", safe="")
    url = (
        "https://stock2.finance.sina.com.cn/futures/api/jsonp.php/"
        f"{encoded}/InnerFuturesNewService.getMinLine?symbol={symbol}"
    )
    text = http_text(url, {"Referer": "https://languangxun.github.io/"}).decode("utf-8", errors="replace")
    start = text.find("([")
    end = text.rfind("])")
    if start < 0 or end < 0:
        raise ValueError(f"unexpected sina response for {symbol}")
    rows = json.loads(text[start + 1 : end + 1])
    if not isinstance(rows, list) or len(rows) < 1:
        raise ValueError(f"empty sina futures rows for {symbol}")
    first = rows[0]
    last = rows[-1]
    prev = float(first[5])
    price = float(last[1])
    if price <= 0 or prev <= 0:
        raise ValueError(f"bad futures values for {symbol}")
    asof = " ".join(x for x in (str(first[6]) if len(first) > 6 else "", str(last[0])) if x)
    return {
        "value": round(price, 3),
        "change": round(price - prev, 3),
        "changePct": round((price - prev) / prev * 100.0, 3),
        "asof": asof,
        "source": "新浪期货",
    }


def fetch_futures() -> dict[str, dict]:
    out: dict[str, dict] = {}
    futures = [(row[0], row[5]) for row in INSTRUMENTS if row[3] == "future"]
    with concurrent.futures.ThreadPoolExecutor(max_workers=6) as pool:
        jobs = {pool.submit(fetch_future, sym): (fid, sym) for fid, sym in futures}
        for fut in concurrent.futures.as_completed(jobs):
            fid, sym = jobs[fut]
            try:
                quote = fut.result()
                if quote:
                    out[fid] = {"id": fid, **quote}
            except Exception as exc:  # noqa: BLE001
                print(f"  ! future {sym}: {exc}", file=sys.stderr)
    return out


def fetch_crypto_pair(pair: str, fetched_at: str) -> dict:
    url = "https://api.gateio.ws/api/v4/spot/tickers?currency_pair=" + urllib.parse.quote(pair)
    data = json.loads(http_text(url, timeout=12).decode("utf-8", errors="replace"))
    row = data[0] if isinstance(data, list) and data else None
    if not row:
        raise ValueError(f"empty gate response for {pair}")
    price = float(row["last"])
    pct = float(row["change_percentage"])
    return {
        "value": round(price, 4),
        "changePct": round(pct, 3),
        "asof": fetched_at,
        "source": "Gate.io",
    }


def fetch_crypto() -> dict[str, dict]:
    out: dict[str, dict] = {}
    fetched_at = dt.datetime.now().strftime("%Y-%m-%d %H:%M:%S")
    crypto = [(row[0], CRYPTO_SYMBOL[row[0]]) for row in INSTRUMENTS if row[3] == "crypto"]

    def one(item):
        fid, pair = item
        return fid, fetch_crypto_pair(pair, fetched_at)

    with concurrent.futures.ThreadPoolExecutor(max_workers=4) as pool:
        jobs = [pool.submit(one, item) for item in crypto]
        for job in concurrent.futures.as_completed(jobs):
            try:
                fid, quote = job.result()
                out[fid] = {"id": fid, **quote}
            except Exception as exc:  # noqa: BLE001
                print(f"  ! crypto: {exc}", file=sys.stderr)
    return out


def main() -> None:
    previous: dict[str, dict] = {}
    if OUT.exists():
        try:
            old = json.loads(OUT.read_text(encoding="utf-8"))
            previous = {q["id"]: q for q in old.get("quotes", []) if isinstance(q, dict) and q.get("id")}
        except Exception:  # noqa: BLE001
            previous = {}

    fresh: dict[str, dict] = {}
    for name, fn in (("indices", fetch_indices), ("futures", fetch_futures), ("crypto", fetch_crypto)):
        try:
            got = fn()
            print(f"  {name}: {len(got)} quotes")
            fresh.update(got)
        except Exception as exc:  # noqa: BLE001
            print(f"  ! {name} failed: {exc}", file=sys.stderr)

    quotes = []
    stale = 0
    for row in INSTRUMENTS:
        fid = row[0]
        quote = fresh.get(fid) or previous.get(fid)
        if not quote:
            stale += 1
            continue
        if fid not in fresh:
            stale += 1
        q = dict(quote)
        q["id"] = fid
        quotes.append(q)

    if not quotes:
        raise SystemExit("No market quotes fetched; keeping existing snapshot if any.")

    payload = {
        "updated": dt.datetime.now(dt.timezone.utc).isoformat(timespec="seconds").replace("+00:00", "Z"),
        "source": "snapshot",
        "note": "公开行情源快照，可能延迟，仅供参考，不构成投资建议。",
        "quotes": quotes,
    }
    OUT.parent.mkdir(parents=True, exist_ok=True)
    OUT.write_text(json.dumps(payload, ensure_ascii=False, indent=2) + "\n", encoding="utf-8", newline="\n")
    print(f"Wrote {len(quotes)}/{len(INSTRUMENTS)} quotes to {OUT.relative_to(ROOT)} (stale/fallback: {stale})")


if __name__ == "__main__":
    main()
