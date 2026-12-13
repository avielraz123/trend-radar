"""Earnings calendar (data/earnings.json): upcoming and very recent earnings reports of the
universe stocks, from Finnhub's /calendar/earnings. See "Earnings calendar" in docs/data-format.md.

Optional: it needs a Finnhub API key in the environment variable FINNHUB_KEY. Without a key,
or when a request fails, the calendar is skipped with one log line and the build goes on
(the web app then falls back to the user's own key, or shows "not available").

The key is sent in a request header, never in a URL, and nothing here prints or logs the key,
a URL or the text of an exception (exception texts of HTTP libraries can contain request details).
"""
from __future__ import annotations

import math
import os
import time
from datetime import date, datetime, timedelta, timezone

ENV_KEY = "FINNHUB_KEY"
API_URL = "https://finnhub.io/api/v1/calendar/earnings"
SOURCE = "Finnhub earnings calendar"
DAYS_BACK = 7         # calendar days before as_of
DAYS_AHEAD = 45       # calendar days after as_of
CAP_HINT = 1400       # Finnhub cuts long answers (about 1,500 rows): at or above this many rows, split the range
MAX_REQUESTS = 40     # hard stop, far below the free plan's 60 calls a minute
PAUSE = 0.35          # seconds between requests
TIMEOUT = 20
HOURS = ("bmo", "amc", "dmh")
SOON_DAYS = 7         # "earnings soon": a report at most this many calendar days after as_of
BADGE_DAYS = 14       # the companion shows the date of a report at most this many days after as_of


class EarningsError(Exception):
    """A failed calendar request. The message never contains the key or a URL."""


def _day(s: str) -> date:
    return date(int(s[:4]), int(s[5:7]), int(s[8:10]))


def window(as_of: str) -> tuple[str, str]:
    d = _day(as_of)
    return (d - timedelta(days=DAYS_BACK)).isoformat(), (d + timedelta(days=DAYS_AHEAD)).isoformat()


def _get(session, key: str, start: date, end: date) -> list[dict]:
    """One request for [start, end]. Raises EarningsError with a short, key-free reason."""
    for attempt in (1, 2):
        try:
            resp = session.get(API_URL, params={"from": start.isoformat(), "to": end.isoformat()},
                               headers={"X-Finnhub-Token": key}, timeout=TIMEOUT)
        except Exception as exc:  # network trouble: only the class name is safe to show
            raise EarningsError(f"network error ({type(exc).__name__})") from None
        status = getattr(resp, "status_code", 0)
        if status == 429 and attempt == 1:
            time.sleep(5)
            continue
        if status != 200:
            raise EarningsError(f"HTTP {status}")
        try:
            body = resp.json()
        except Exception:
            raise EarningsError("the answer was not JSON") from None
        rows = body.get("earningsCalendar") if isinstance(body, dict) else None
        if not isinstance(rows, list):
            raise EarningsError("unexpected answer format")
        return [r for r in rows if isinstance(r, dict)]
    raise EarningsError("HTTP 429")


def fetch_calendar(key: str, as_of: str, session=None, pause: float = PAUSE) -> tuple[list[dict], int]:
    """All raw calendar rows for [as_of - 7 days, as_of + 45 days] and the number of requests.
    One request when the answer is complete; a range whose answer looks cut off is split in two
    (down to single days)."""
    if session is None:
        import requests
        session = requests.Session()
    lo, hi = (_day(x) for x in window(as_of))
    rows: list[dict] = []
    todo = [(lo, hi)]
    n_req = 0
    while todo:
        start, end = todo.pop()
        if n_req >= MAX_REQUESTS:
            raise EarningsError("too many requests needed")
        if n_req:
            time.sleep(pause)
        part = _get(session, key, start, end)
        n_req += 1
        if len(part) >= CAP_HINT and start < end:
            mid = start + (end - start) // 2
            todo += [(mid + timedelta(days=1), end), (start, mid)]
        else:
            rows += part
    return rows, n_req


def _num(v, integer: bool = False):
    if isinstance(v, bool) or not isinstance(v, (int, float)) or not math.isfinite(v):
        return None
    return int(v) if integer else round(float(v), 4)


def make_doc(raw: list[dict], universe: list[dict], as_of: str, generated_at: datetime | None = None) -> dict:
    """The content of data/earnings.json: universe stocks only, inside the window, sorted by
    date then symbol, one entry per symbol and date."""
    stocks = {e["symbol"] for e in universe if e.get("type") == "stock"}
    lo, hi = window(as_of)
    seen: dict[tuple[str, str], dict] = {}
    for r in raw:
        if not isinstance(r, dict):
            continue
        sym, day = r.get("symbol"), r.get("date")
        if not isinstance(sym, str) or not isinstance(day, str) or len(day) != 10:
            continue
        sym = sym.strip().upper().replace("-", ".")
        if sym not in stocks or not (lo <= day <= hi):
            continue
        try:
            _day(day)
        except ValueError:
            continue
        hour = r.get("hour") if r.get("hour") in HOURS else ""
        item = {"symbol": sym, "date": day, "hour": hour,
                "eps_estimate": _num(r.get("epsEstimate")), "eps_actual": _num(r.get("epsActual")),
                "quarter": _num(r.get("quarter"), True), "year": _num(r.get("year"), True)}
        old = seen.get((day, sym))
        # a duplicate row: keep the one that says more (a known hour, an estimate)
        if old is None or (not old["hour"] and hour) or (old["eps_estimate"] is None and item["eps_estimate"] is not None and old["hour"] == hour):
            seen[(day, sym)] = item
    generated_at = generated_at or datetime.now(timezone.utc)
    return {"as_of": as_of, "generated_at": generated_at.astimezone(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
            "source": SOURCE, "from": lo, "to": hi, "items": [seen[k] for k in sorted(seen)]}


def load_from_env(as_of: str, log=print, session=None, env=None) -> list[dict] | None:
    """Raw calendar rows, or None when there is no key or the request failed. Never raises,
    and logs exactly one line (without the key)."""
    key = ((os.environ if env is None else env).get(ENV_KEY) or "").strip()
    if not key:
        log(f"  earnings: skipped (no {ENV_KEY} in the environment)")
        return None
    try:
        rows, n_req = fetch_calendar(key, as_of, session=session)
    except EarningsError as exc:
        log(f"  earnings: skipped ({exc})")
        return None
    except Exception as exc:  # never let the calendar break a build
        log(f"  earnings: skipped (unexpected {type(exc).__name__})")
        return None
    log(f"  earnings: {len(rows)} calendar rows from Finnhub in {n_req} request{'' if n_req == 1 else 's'}")
    return rows


def upcoming(doc: dict | None, as_of: str, max_days: int = BADGE_DAYS) -> dict[str, dict]:
    """symbol -> {"date", "hour", "days"}: each stock's next report that is still ahead on the
    evening of as_of and at most `max_days` calendar days away. A report dated as_of itself only
    counts when it comes after the close ("amc") or its time is unknown: a report from before or
    during that session is already in the closing price."""
    out: dict[str, dict] = {}
    if not doc:
        return out
    base = _day(as_of)
    for it in doc.get("items", []):  # sorted by date: the first hit per symbol is the next report
        days = (_day(it["date"]) - base).days
        if days < 0 or days > max_days or it["symbol"] in out:
            continue
        if days == 0 and it["hour"] in ("bmo", "dmh"):
            continue
        out[it["symbol"]] = {"date": it["date"], "hour": it["hour"], "days": days}
    return out
