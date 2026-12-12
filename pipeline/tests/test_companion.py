"""Tests of the companion (pipeline/companion.py): the rules, the wording contract and,
most importantly, that the replay of past briefings has no look-ahead bias.

Run from the project root:  python -m pytest pipeline/tests -q
"""
from __future__ import annotations

import json

import numpy as np
import pandas as pd
import pytest

from pipeline import companion as C
from pipeline.build import analyze, build, prepare_bars
from pipeline.check_data import TERM_IDS, TERM_RE, Checker, check, check_text

SECTORS = ["Information Technology", "Financials", "Health Care", "Energy"]
N_BARS = 1150
WARMUP = 500


def make_frames(n_stocks=28, n=N_BARS, seed=7):
    """Random walks with a shared market factor and slow regimes, so every setup type appears."""
    rng = np.random.default_rng(seed)
    idx = pd.bdate_range("2020-01-01", periods=n)
    market = rng.normal(0.0004, 0.008, n)
    frames, universe = {}, []

    def bars(ret, start):
        close = start * np.exp(np.cumsum(ret))
        vol = rng.integers(200_000, 2_000_000, n) * np.where(rng.random(n) < 0.03, 3, 1)
        return pd.DataFrame({"o": close, "h": close * 1.01, "l": close * 0.99, "c": close, "v": vol.astype("int64")}, index=idx)

    frames["SPY"] = bars(market, 400.0)
    universe.append({"symbol": "SPY", "name": "SPDR S&P 500 ETF", "type": "etf", "sector": None, "industry": None})
    for k in range(n_stocks):
        regime = np.repeat(rng.normal(0.0003, 0.0015, n // 115 + 1), 115)[:n]
        sym = f"S{k:02d}"
        frames[sym] = bars(regime + rng.uniform(0.5, 1.3) * market + rng.normal(0, 0.013, n), float(rng.uniform(20, 300)))
        universe.append({"symbol": sym, "name": f"Stock {k}", "type": "stock", "sector": SECTORS[k % len(SECTORS)], "industry": "Test"})
    frames["S03"] = frames["S03"].iloc[300:]  # a later listing: shorter history than the calendar
    return frames, universe


def make_panel(frames, universe, upto=None):
    cut = {s: (df if upto is None else df[df.index <= upto]) for s, df in frames.items()}
    spy = prepare_bars(cut["SPY"])
    analyses = {s: analyze(spy if s == "SPY" else prepare_bars(df), None if s == "SPY" else spy["c"]) for s, df in cut.items()}
    return C.Panel(universe, analyses, spy.index), analyses


@pytest.fixture(scope="module")
def world():
    frames, universe = make_frames()
    panel, analyses = make_panel(frames, universe)
    return {"frames": frames, "universe": universe, "panel": panel, "analyses": analyses}


def key(c):
    return (c["symbol"], c["setup"], c["signal"], c["days_ago"], c["points"], c["level"], tuple(c["factors"]),
            c["edge"]["source"], c["edge"]["n"], c["edge"]["stock_n"], c["edge"]["win"], c["edge"]["avg"],
            c["edge"]["base_win"], c["edge"]["base_avg"])


# ------------------------------------------------------------------ no look-ahead

def test_replayed_day_equals_a_build_that_stops_on_that_day(world):
    """The picks of a past day, taken from the full history, must be exactly the picks a build
    would have produced on that day with no later prices available."""
    panel = world["panel"]
    compared = 0
    for t in (WARMUP, 640, 777, 901, panel.T - 61, panel.T - 6):
        past, _ = make_panel(world["frames"], world["universe"], upto=panel.calendar[t])
        assert past.T == t + 1
        full_c = sorted(panel.candidates(t), key=lambda c: c["symbol"])
        past_c = sorted(past.candidates(past.T - 1), key=lambda c: c["symbol"])
        assert [key(c) for c in full_c] == [key(c) for c in past_c]
        assert [key(c) for c in panel.select(t)[0]] == [key(c) for c in past.select(past.T - 1)[0]]
        compared += len(full_c)
    assert compared > 10  # the comparison must not be vacuous


def test_future_prices_do_not_change_past_picks(world):
    """Wreck every price after day t: nothing selected on or before t may change."""
    panel = world["panel"]
    t = 800
    frames = {}
    for s, df in world["frames"].items():
        df = df.copy()
        late = df.index > panel.calendar[t]
        df.loc[late, ["o", "h", "l", "c"]] = df.loc[late, ["o", "h", "l", "c"]].to_numpy() * np.linspace(1, 5, late.sum())[:, None]
        frames[s] = df
    wrecked, _ = make_panel(frames, world["universe"])
    for day in (t, t - 37, WARMUP):
        assert [key(c) for c in panel.select(day)[0]] == [key(c) for c in wrecked.select(day)[0]]


def test_edge_counts_only_outcomes_known_on_that_day(world):
    panel, analyses = world["panel"], world["analyses"]
    checked = 0
    for j, sym in enumerate(panel.syms[:12]):
        a = analyses[sym]
        dates = a["df"].index
        f20 = a["fwd"][20].to_numpy()
        for sig in ("macd_bull_cross", "pullback_bounce"):
            ev = np.nonzero(a["events"][sig].to_numpy())[0]
            for t in (600, 850, panel.T - 1):
                day = panel.calendar[t]
                pos = int(dates.searchsorted(day, side="right")) - 1          # the stock's last bar on/before day t
                known = [i for i in ev if i + 20 <= pos]                       # close[i+20] exists on day t
                e = panel.edge(j, sig, t)
                assert e["stock_n"] == len(known)
                if len(known) >= C.MIN_STOCK_CASES:
                    assert e["source"] == "stock" and e["n"] == len(known)
                    assert e["avg"] == pytest.approx(f20[known].mean())
                    assert e["win"] == pytest.approx((f20[known] > 0).mean() * 100)
                    assert e["base_avg"] == pytest.approx(f20[: pos - 20 + 1].mean())
                    checked += 1
                else:
                    assert e["source"] == "pooled"
    assert checked > 5


def test_pooled_edge_matches_a_direct_count(world):
    panel, analyses = world["panel"], world["analyses"]
    t = 700
    day = panel.calendar[t]
    vals, base = [], []
    for sym in panel.syms:
        a = analyses[sym]
        dates, f20 = a["df"].index, a["fwd"][20].to_numpy()
        pos = int(dates.searchsorted(day, side="right")) - 1
        ev = np.nonzero(a["events"]["golden_cross"].to_numpy())[0]
        vals += [f20[i] for i in ev if i + 20 <= pos]
        base += f20[: max(0, pos - 20 + 1)].tolist()
    j = next(j for j in range(panel.N) if panel.edge(j, "golden_cross", t)["source"] == "pooled")
    e = panel.edge(j, "golden_cross", t)
    assert e["n"] == len(vals) and e["avg"] == pytest.approx(np.mean(vals))
    assert e["win"] == pytest.approx((np.array(vals) > 0).mean() * 100)
    assert e["base_avg"] == pytest.approx(np.mean(base)) and e["base_win"] == pytest.approx((np.array(base) > 0).mean() * 100)


# ------------------------------------------------------------------ the rules

def test_candidates_follow_the_setup_criteria(world):
    panel = world["panel"]
    seen = set()
    for t in range(WARMUP, panel.T, 9):
        for c in panel.candidates(t):
            j, d = c["j"], c["days_ago"]
            close, s50, s200 = panel.c[t, j], panel.sma50[t, j], panel.sma200[t, j]
            assert 0 <= d <= 4 and panel.ev[c["signal"]][t - d, j]
            assert c["signal"] in C.SETUP_BY_ID[c["setup"]]["signals"]
            if c["setup"] in ("breakout", "pullback"):
                assert close > s50 > s200
            if c["setup"] == "breakout":
                assert close >= panel.hi52[t - d, j]
            if c["setup"] == "trend_turn":
                assert close > s50 and close > s200
                if c["signal"] == "macd_bull_cross":
                    assert s50 < s200 and s50 > panel.sma50[t - 10, j]
            if c["setup"] == "oversold":
                assert s50 > s200 and close >= s200 and c["level"] != "stronger"
            assert c["points"] == pytest.approx(sum(p for _, p in c["factors"]), abs=0.051)
            if c["level"] == "stronger":
                assert c["points"] >= 58 and c["d_win"] > 0 and c["d_avg"] > 0
            elif c["level"] is None:
                assert c["points"] < C.MIN_POINTS
            seen.add(c["setup"])
    assert {"breakout", "pullback", "trend_turn"} <= seen


def test_selection_limits_and_order(world):
    panel = world["panel"]
    some = 0
    for t in range(WARMUP, panel.T, 7):
        picks, n_cand, n_qual = panel.select(t)
        assert len(picks) <= min(C.MAX_PICKS, n_qual) and n_qual <= n_cand
        assert len({p["symbol"] for p in picks}) == len(picks)
        pts = [p["points"] for p in picks]
        assert pts == sorted(pts, reverse=True) and all(p >= C.MIN_POINTS for p in pts)
        for sector in SECTORS:
            assert sum(p["sector"] == sector for p in picks) <= C.MAX_PER_SECTOR
        some += len(picks)
    assert some > 20


def test_score_and_rs_match_the_snapshot(tmp_path, world):
    """The panel's momentum score / relative strength on the last day are the snapshot's."""
    build(world["frames"], world["universe"], tmp_path, log=lambda *_: None)
    snap = {r["symbol"]: r for r in json.loads((tmp_path / "snapshot.json").read_text())["rows"]}
    panel = world["panel"]
    for j, sym in enumerate(panel.syms):
        assert panel.score[-1, j] == snap[sym]["score"]
        assert round(float(panel.rs3m[-1, j]), 2) == snap[sym]["rs3m"]


# ------------------------------------------------------------------ output + wording

def test_build_writes_a_valid_companion_file(tmp_path, world):
    res = build(world["frames"], world["universe"], tmp_path, log=lambda *_: None)
    assert check(tmp_path, partial=True) == []
    comp = json.loads((tmp_path / "companion.json").read_text(encoding="utf-8"))
    assert comp == json.loads(json.dumps(res["companion"]))  # what build() returns is what it wrote
    assert comp["track_record"] is not None and comp["track_record_note"] is None
    tr = comp["track_record"]
    assert tr["dates"] == len(range(N_BARS - 1 - 5, C.REPLAY_WARMUP - 1, -5)) and tr["to"] < comp["as_of"]
    assert tr["horizons"]["5"]["n"] >= tr["horizons"]["20"]["n"] >= tr["horizons"]["60"]["n"] > 0
    assert "NaN" not in (tmp_path / "companion.json").read_text(encoding="utf-8")


def test_track_record_numbers_can_be_recomputed(world):
    panel = world["panel"]
    tr = panel.replay(WARMUP)
    dates = list(range(panel.T - 1 - 5, WARMUP - 1, -5))
    r20, picks = [], 0
    for t in dates:
        chosen = panel.select(t)[0]
        picks += len(chosen)
        r20 += [panel.fwd[20][t, p["j"]] for p in chosen]
    r20 = np.array(r20)
    r20 = r20[~np.isnan(r20)]
    assert tr["dates"] == len(dates) and tr["picks"] == picks
    assert tr["horizons"]["20"]["n"] == len(r20)
    assert tr["horizons"]["20"]["avg"] == pytest.approx(r20.mean(), abs=0.006)
    assert tr["horizons"]["20"]["win"] == pytest.approx((r20 > 0).mean() * 100, abs=0.006)
    assert tr["from"] == panel.calendar[dates[-1]].strftime("%Y-%m-%d") and tr["to"] == panel.calendar[dates[0]].strftime("%Y-%m-%d")
    # the last replayed day lies 5 bars before the end, so its 5-day outcome is known and nothing later is used
    assert dates[0] + 5 == panel.T - 1


def test_all_texts_use_only_known_terms(world):
    panel = world["panel"]
    c = Checker()
    n = 0
    for t in range(WARMUP, panel.T, 5):
        for cand in panel.select(t)[0]:
            pick = C.describe(panel, t, cand)
            for text in [pick["headline"], pick["track"]["text"], *pick["why"], *pick["watch"], *pick["risks"]]:
                check_text(c, text, f"{pick['symbol']}@{t}")
                n += 1
            assert 2 <= len(pick["why"]) <= 4 and 2 <= len(pick["watch"]) <= 3 and 1 <= len(pick["risks"]) <= 3
    for s in C.SETUPS:
        check_text(c, s["criteria"], s["id"])
    for text in C.RANKING + C.LIMITS:
        check_text(c, text, "rules")
    assert c.errors == [] and n > 100
    used = {tid for s in C.SETUPS for tid, _ in TERM_RE.findall(s["criteria"])}
    assert used and used <= TERM_IDS


def test_check_text_rejects_bad_markers():
    for bad in ("uses [[not-a-term|words]]", "broken [[rsi|RSI] marker", "html <b>bold</b>", "", "empty [[rsi|]] words"):
        c = Checker()
        check_text(c, bad, "x")
        assert c.errors, bad
    c = Checker()
    check_text(c, "fine [[rsi|RSI]] and [[50-day-average|50-day average]] text", "x")
    assert c.errors == []


def test_intro_is_honest_about_short_and_empty_lists():
    assert "nothing to put on the list" in C.intro_text([], 0, 0, 55.0)
    assert "An empty list is a normal result" in C.intro_text([], 6, 0, 55.0)
    pick = {"setup_label": "Pullback in an uptrend", "sector": "Energy"}
    text = C.intro_text([pick, pick], 9, 2, 31.0)
    assert "short list" in text and "be pickier than usual" in text and "only 31%" in text
    full = C.intro_text([pick] * 8, 40, 15, 70.0)
    assert "best 8" in full and "short list" not in full


def test_short_history_gives_no_track_record(tmp_path):
    frames, universe = make_frames(n_stocks=4, n=420)
    frames["S03"] = make_frames(n_stocks=4, n=420)[0]["S02"]
    res = build(frames, universe, tmp_path, log=lambda *_: None)
    assert res["companion"]["track_record"] is None and res["companion"]["track_record_note"]
    assert check(tmp_path, partial=True) == []
