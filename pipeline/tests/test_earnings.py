"""Tests of the earnings calendar (pipeline/earnings.py), with a mocked HTTP session (no network),
and of what the companion does with it: the penalty, the risk bullet and the scoreboard.

Run from the project root:  python -m pytest pipeline/tests -q
"""
from __future__ import annotations

import json

import pytest

from pipeline import companion as C
from pipeline import earnings as E
from pipeline.build import build
from pipeline.check_data import Checker, check, check_text

from .test_companion import WARMUP, make_frames, make_panel

FAKE_KEY = "test-key-not-real-123"
AS_OF = "2026-12-11"
UNIVERSE = [
    {"symbol": "AAPL", "name": "Apple", "type": "stock", "sector": "Information Technology", "industry": "x"},
    {"symbol": "BRK.B", "name": "Berkshire", "type": "stock", "sector": "Financials", "industry": "x"},
    {"symbol": "MSFT", "name": "Microsoft", "type": "stock", "sector": "Information Technology", "industry": "x"},
    {"symbol": "SPY", "name": "SPDR S&P 500 ETF", "type": "etf", "sector": None, "industry": None},
]


def row(symbol, date, hour="amc", est=1.5, act=None, quarter=4, year=2026):
    return {"symbol": symbol, "date": date, "hour": hour, "epsEstimate": est, "epsActual": act, "quarter": quarter, "year": year,
            "revenueEstimate": 1e9, "revenueActual": None}


class FakeResponse:
    def __init__(self, status=200, body=None, bad_json=False):
        self.status_code, self._body, self._bad = status, body, bad_json

    def json(self):
        if self._bad:
            raise ValueError("no json")
        return self._body


class FakeSession:
    """Answers /calendar/earnings from a list of rows, like Finnhub: only rows inside from..to,
    and never more than `cap` rows per answer."""

    def __init__(self, rows=(), cap=10_000, status=200, exc=None, bad_json=False):
        self.rows, self.cap, self.status, self.exc, self.bad_json = list(rows), cap, status, exc, bad_json
        self.calls = []

    def get(self, url, params=None, headers=None, timeout=None):
        self.calls.append({"url": url, "params": dict(params or {}), "headers": dict(headers or {}), "timeout": timeout})
        if self.exc:
            raise self.exc
        if self.status != 200:
            return FakeResponse(self.status, {"error": "nope"})
        inside = [r for r in self.rows if params["from"] <= r["date"] <= params["to"]]
        return FakeResponse(200, {"earningsCalendar": inside[: self.cap]}, self.bad_json)


RAW = [
    row("MSFT", "2026-12-15", "amc", 3.1),
    row("AAPL", "2026-12-15", "bmo", 2.35),
    row("AAPL", "2026-12-15", "", None),              # duplicate row that says less: dropped
    row("BRK-B", "2026-12-08", "weird", None, 5.5),   # dash form -> dot form; unknown hour -> ""
    row("SPY", "2026-12-16"),                         # an ETF: not kept
    row("ZZZZ", "2026-12-16"),                        # not in the universe
    row("AAPL", "2027-03-01"),                        # outside the window
    {"symbol": None, "date": "2026-12-16"}, {"symbol": "MSFT", "date": "soon"}, "junk",
    row("MSFT", "2027-01-20", "dmh", float("nan"), None, None, None),
]


# ------------------------------------------------------------------ fetch

def test_one_request_with_the_key_in_a_header_only():
    session = FakeSession(RAW[:3])
    rows, n_req = E.fetch_calendar(FAKE_KEY, AS_OF, session=session, pause=0)
    assert n_req == 1 and len(rows) == 3
    call = session.calls[0]
    assert call["params"] == {"from": "2026-12-04", "to": "2027-01-25"}          # as_of - 7 days .. as_of + 45 days
    assert call["headers"] == {"X-Finnhub-Token": FAKE_KEY}
    assert FAKE_KEY not in call["url"] and FAKE_KEY not in json.dumps(call["params"])
    assert call["timeout"]


def test_a_capped_answer_is_split_into_smaller_windows(monkeypatch):
    monkeypatch.setattr(E, "CAP_HINT", 5)
    many = [row(f"S{i:03d}", f"2026-12-{4 + i % 20:02d}") for i in range(40)] + [row("LATE", "2027-01-20")]
    session = FakeSession(many, cap=5)
    rows, n_req = E.fetch_calendar(FAKE_KEY, AS_OF, session=session, pause=0)
    assert n_req > 1 and n_req == len(session.calls)
    assert sorted((r["symbol"], r["date"]) for r in rows) == sorted((r["symbol"], r["date"]) for r in many)  # nothing lost, nothing twice
    spans = sorted((c["params"]["from"], c["params"]["to"]) for c in session.calls)
    assert spans[0][0] == "2026-12-04" and max(to for _, to in spans) == "2027-01-25"


def test_too_many_requests_stops(monkeypatch):
    monkeypatch.setattr(E, "CAP_HINT", 1)
    monkeypatch.setattr(E, "MAX_REQUESTS", 6)
    session = FakeSession([row("AAPL", f"2026-12-{d:02d}") for d in range(4, 30)], cap=1)
    with pytest.raises(E.EarningsError):
        E.fetch_calendar(FAKE_KEY, AS_OF, session=session, pause=0)
    assert len(session.calls) == 6


# ------------------------------------------------------------------ the file

def test_make_doc_follows_the_contract():
    doc = E.make_doc(RAW, UNIVERSE, AS_OF)
    assert list(doc) == ["as_of", "generated_at", "source", "from", "to", "items"]
    assert (doc["as_of"], doc["from"], doc["to"], doc["source"]) == (AS_OF, "2026-12-04", "2027-01-25", "Finnhub earnings calendar")
    assert doc["items"] == [
        {"symbol": "BRK.B", "date": "2026-12-08", "hour": "", "eps_estimate": None, "eps_actual": 5.5, "quarter": 4, "year": 2026},
        {"symbol": "AAPL", "date": "2026-12-15", "hour": "bmo", "eps_estimate": 2.35, "eps_actual": None, "quarter": 4, "year": 2026},
        {"symbol": "MSFT", "date": "2026-12-15", "hour": "amc", "eps_estimate": 3.1, "eps_actual": None, "quarter": 4, "year": 2026},
        {"symbol": "MSFT", "date": "2027-01-20", "hour": "dmh", "eps_estimate": None, "eps_actual": None, "quarter": None, "year": None},
    ]
    json.dumps(doc, allow_nan=False)  # valid JSON: no NaN


def test_upcoming_is_the_next_report_still_ahead():
    doc = E.make_doc([row("AAPL", "2026-12-11", "bmo"), row("AAPL", "2026-12-18", "amc"), row("MSFT", "2026-12-11", "amc"),
                      row("BRK.B", "2026-12-10", "amc"), row("BRK.B", "2026-12-26", "")], UNIVERSE, AS_OF)
    nxt = E.upcoming(doc, AS_OF, 14)
    assert nxt["AAPL"] == {"date": "2026-12-18", "hour": "amc", "days": 7}   # this morning's report is already in the close
    assert nxt["MSFT"] == {"date": "2026-12-11", "hour": "amc", "days": 0}   # tonight's report is still ahead
    assert "BRK.B" not in nxt                                               # 15 days away: beyond the limit
    assert E.upcoming(doc, AS_OF, 15)["BRK.B"]["days"] == 15
    assert E.upcoming(None, AS_OF) == {}


# ------------------------------------------------------------------ never fails, never leaks

def collect():
    lines = []
    return lines, lambda *a: lines.append(" ".join(str(x) for x in a))


def test_missing_key_is_skipped_with_one_line():
    for env in ({}, {"FINNHUB_KEY": ""}, {"FINNHUB_KEY": "   "}):
        lines, log = collect()
        session = FakeSession(RAW)
        assert E.load_from_env(AS_OF, log=log, session=session, env=env) is None
        assert len(lines) == 1 and "skipped" in lines[0] and session.calls == []


@pytest.mark.parametrize("session", [
    FakeSession(status=401), FakeSession(status=403), FakeSession(status=500), FakeSession(RAW, bad_json=True),
    FakeSession(exc=ConnectionError(f"GET https://finnhub.io/api/v1/calendar/earnings?token={FAKE_KEY} failed")),
    FakeSession(exc=RuntimeError(f"boom {FAKE_KEY}")),
])
def test_failed_request_is_skipped_without_leaking_the_key(session, monkeypatch):
    monkeypatch.setattr(E.time, "sleep", lambda s: None)
    lines, log = collect()
    assert E.load_from_env(AS_OF, log=log, session=session, env={"FINNHUB_KEY": FAKE_KEY}) is None
    assert len(lines) == 1 and "skipped" in lines[0]
    assert FAKE_KEY not in lines[0] and "http" not in lines[0].lower().replace("http 4", "").replace("http 5", "")


def test_rate_limit_is_retried_once(monkeypatch):
    monkeypatch.setattr(E.time, "sleep", lambda s: None)
    session = FakeSession(RAW[:2])
    statuses = iter([429, 200])
    real_get = session.get

    def get(url, **kw):
        session.status = next(statuses)
        return real_get(url, **kw)

    session.get = get
    rows, n_req = E.fetch_calendar(FAKE_KEY, AS_OF, session=session, pause=0)
    assert len(rows) == 2 and n_req == 1 and len(session.calls) == 2


def test_successful_load_logs_no_key():
    lines, log = collect()
    rows = E.load_from_env(AS_OF, log=log, session=FakeSession(RAW[:3]), env={"FINNHUB_KEY": FAKE_KEY})
    assert len(rows) == 3 and len(lines) == 1 and FAKE_KEY not in lines[0] and "1 request" in lines[0]


# ------------------------------------------------------------------ build + companion

@pytest.fixture(scope="module")
def world():
    frames, universe = make_frames()
    panel, analyses = make_panel(frames, universe)
    return {"frames": frames, "universe": universe, "panel": panel, "analyses": analyses}


def plus_days(day: str, n: int) -> str:
    return (E._day(day) + E.timedelta(days=n)).isoformat()


def test_build_without_earnings_writes_no_file_and_removes_an_old_one(tmp_path, world):
    (tmp_path / "earnings.json").write_text("{}", encoding="utf-8")   # left over from an older build
    res = build(world["frames"], world["universe"], tmp_path, log=lambda *_: None)
    assert not (tmp_path / "earnings.json").exists() and res["earnings"] is None
    comp = res["companion"]
    assert comp["earnings_checked"] is False and all(p["earnings"] is None for p in comp["picks"])
    assert check(tmp_path, partial=True) == []


def test_build_with_earnings_penalises_and_warns(tmp_path, world):
    plain = build(world["frames"], world["universe"], tmp_path / "plain", log=lambda *_: None)["companion"]
    picks = plain["picks"]
    assert len(picks) >= 2, "the synthetic world must have a few picks on its last day"
    as_of = plain["as_of"]
    soon, later = picks[0], picks[1]
    other = next(e["symbol"] for e in world["universe"] if e["type"] == "stock" and e["symbol"] not in {p["symbol"] for p in picks})
    raw = [row(soon["symbol"], plus_days(as_of, 4), "amc"), row(later["symbol"], plus_days(as_of, 10), "bmo"),
           row(later["symbol"], plus_days(as_of, -3), "amc", 1.0, 1.2), row(other, plus_days(as_of, 30), "")]
    res = build(world["frames"], world["universe"], tmp_path / "earn", log=lambda *_: None, earnings_raw=raw)
    assert check(tmp_path / "earn", partial=True) == []
    doc = json.loads((tmp_path / "earn" / "earnings.json").read_text(encoding="utf-8"))
    assert doc == json.loads(json.dumps(res["earnings"])) and len(doc["items"]) == 4 and doc["as_of"] == as_of
    comp = res["companion"]
    assert comp["earnings_checked"] is True
    by_sym = {p["symbol"]: p for p in comp["picks"]}

    # 8-14 days away: the date is shown, nothing else changes
    p = by_sym[later["symbol"]]
    assert p["earnings"] == {"date": plus_days(as_of, 10), "hour": "bmo"}
    assert p["evidence"] == later["evidence"] and p["risks"] == later["risks"]
    # within 7 days: penalty (fewer points, maybe a lower level or dropped from the list) + an honest risk bullet
    penalty = {"label": "Earnings report within 7 days", "points": C.EARNINGS_PENALTY}
    if soon["evidence"]["points"] + C.EARNINGS_PENALTY >= C.MIN_POINTS:
        p = by_sym[soon["symbol"]]
        assert p["earnings"] == {"date": plus_days(as_of, 4), "hour": "amc"}
        assert "1 of them reports [[earnings|earnings]] within the next 7 days" in comp["intro"]
        assert p["evidence"]["factors"] == soon["evidence"]["factors"] + [penalty]
        assert p["evidence"]["points"] == pytest.approx(soon["evidence"]["points"] + C.EARNINGS_PENALTY, abs=0.051)
        risk = [r for r in p["risks"] if "[[earnings|earnings]]" in r]
        assert len(risk) == 1 and "after the close" in risk[0] and "in either direction" in risk[0] and len(p["risks"]) <= 3
        assert risk[0].startswith(f"Reports [[earnings|earnings]] on {C.weekday_date(plus_days(as_of, 4))} after the close:")
    else:
        assert soon["symbol"] not in by_sym and comp["qualified"] == plain["qualified"] - 1
        assert "[[earnings|earnings]]" not in comp["intro"]
    pts = [p["evidence"]["points"] for p in comp["picks"]]
    assert pts == sorted(pts, reverse=True)

    # the replay and the scoreboard never see earnings: identical with and without the calendar
    assert comp["track_record"] == plain["track_record"] and comp["recent"] == plain["recent"]


def test_earnings_penalty_in_the_panel(world):
    panel = world["panel"]
    t = panel.T - 1
    base = {c["symbol"]: c for c in panel.candidates(t)}
    sym = panel.select(t)[0][0]["symbol"]
    for days, hit in ((0, True), (7, True), (8, False), (14, False)):
        got = {c["symbol"]: c for c in panel.candidates(t, {sym: {"date": "2026-01-05", "hour": "", "days": days}})}
        assert got[sym]["points"] == pytest.approx(base[sym]["points"] + (C.EARNINGS_PENALTY if hit else 0), abs=0.051)
        assert got[sym]["earnings"]["days"] == days
        assert all(got[s]["points"] == base[s]["points"] and got[s]["earnings"] is None for s in base if s != sym)
    c = Checker()
    for hour, words in C.EARNINGS_HOUR.items():
        cand = dict(base[sym], earnings={"date": "2026-01-06", "hour": hour, "days": 3})
        risks = C.describe(panel, t, cand)["risks"]
        text = next(r for r in risks if "[[earnings|earnings]]" in r)
        assert text.startswith(f"Reports [[earnings|earnings]] on Tue, Jan 6{words}:")
        check_text(c, text, hour)
    assert c.errors == []


# ------------------------------------------------------------------ scoreboard

def test_scoreboard_matches_a_direct_recount(world):
    panel = world["panel"]
    sb = panel.scoreboard()
    last = panel.T - 1
    assert sb["days"] == 20 and sb["to"] == panel.calendar[last].strftime("%Y-%m-%d")
    assert [b["days_ago"] for b in sb["briefings"]] == list(range(1, 21))
    rows = []
    for b in sb["briefings"]:
        t = last - b["days_ago"]
        assert b["d"] == panel.calendar[t].strftime("%Y-%m-%d")
        chosen = panel.select(t)[0]
        assert [p["symbol"] for p in b["picks"]] == [p["symbol"] for p in chosen]
        assert b["spy"] == pytest.approx((panel.spy_c[last] / panel.spy_c[t] - 1) * 100, abs=0.006)
        for p, c in zip(b["picks"], chosen):
            assert p["ret"] == pytest.approx((panel.c[last, c["j"]] / panel.c[t, c["j"]] - 1) * 100, abs=0.006)
            assert (p["setup"], p["level"]) == (c["setup"], c["level"])
            rows.append((b["days_ago"], p["ret"], b["spy"], b["base"]))
    assert len(rows) > 10
    for n in (5, 20):
        part = [r for r in rows if r[0] <= n]
        s = sb["summary"][str(n)]
        assert (s["briefings"], s["picks"]) == (n, len(part))
        assert (s["up"], s["down"]) == (sum(r[1] > 0 for r in part), sum(r[1] < 0 for r in part))
        if part:
            assert s["avg"] == pytest.approx(sum(r[1] for r in part) / len(part), abs=0.006)
            assert s["spy_avg"] == pytest.approx(sum(r[2] for r in part) / len(part), abs=0.006)
            assert s["base_avg"] == pytest.approx(sum(r[3] for r in part) / len(part), abs=0.006)
    c = Checker()
    for i, note in enumerate(sb["notes"]):
        check_text(c, note, f"note {i}")
    assert c.errors == [] and any("earnings" in n.lower() for n in sb["notes"]) and any("noise" in n for n in sb["notes"])


def test_scoreboard_briefings_have_no_look_ahead(world):
    """A scoreboard briefing is exactly what a build that stopped on that day would have picked."""
    panel = world["panel"]
    sb = panel.scoreboard()
    for b in (sb["briefings"][0], sb["briefings"][7], sb["briefings"][19]):
        past, _ = make_panel(world["frames"], world["universe"], upto=b["d"])
        assert [(p["symbol"], p["setup"], p["level"]) for p in past.select(past.T - 1)[0]] == \
               [(p["symbol"], p["setup"], p["level"]) for p in b["picks"]]
    assert WARMUP < panel.T - 21


def test_checker_catches_a_wrong_scoreboard_and_bad_earnings(tmp_path, world):
    picks = build(world["frames"], world["universe"], tmp_path / "a", log=lambda *_: None)["companion"]["picks"]
    as_of = json.loads((tmp_path / "a" / "meta.json").read_text())["as_of"]
    raw = [row(picks[0]["symbol"], plus_days(as_of, 2))]
    out = tmp_path / "b"
    build(world["frames"], world["universe"], out, log=lambda *_: None, earnings_raw=raw)
    assert check(out, partial=True) == []
    comp_path, earn_path = out / "companion.json", out / "earnings.json"
    comp_text, earn_text = comp_path.read_text(encoding="utf-8"), earn_path.read_text(encoding="utf-8")

    comp = json.loads(comp_text)
    b = next(b for b in comp["recent"]["briefings"] if b["picks"])
    b["picks"][0]["ret"] += 1.0
    comp_path.write_text(json.dumps(comp), encoding="utf-8")
    assert any("ret=" in e for e in check(out, partial=True))
    comp_path.write_text(comp_text, encoding="utf-8")

    doc = json.loads(earn_text)
    doc["items"][0]["hour"] = "noon"
    earn_path.write_text(json.dumps(doc), encoding="utf-8")
    assert any("hour" in e for e in check(out, partial=True))
    doc["items"][0].update(hour="amc", symbol="SPY")
    earn_path.write_text(json.dumps(doc), encoding="utf-8")
    assert any("not a stock" in e for e in check(out, partial=True))

    earn_path.unlink()   # the calendar is gone but the companion still claims it was used
    assert any("earnings" in e for e in check(out, partial=True))
