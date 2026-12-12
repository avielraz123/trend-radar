"""Tests of the tricky contract definitions on synthetic price series.

Run from the project root:  python -m pytest pipeline/tests -q
"""
from __future__ import annotations

import json
import math
from datetime import datetime
from zoneinfo import ZoneInfo

import numpy as np
import pandas as pd
import pytest

from pipeline import indicators as I
from pipeline import jsonio
from pipeline.build import build
from pipeline.check_data import check
from pipeline.download import drop_unfinished_session
from pipeline.universe import to_yahoo


def series(values, start="2020-01-01"):
    return pd.Series(np.asarray(values, dtype=float), index=pd.bdate_range(start, periods=len(values)))


def frame(close, volume=None):
    c = series(close)
    v = pd.Series(1_000_000 if volume is None else np.asarray(volume), index=c.index).astype("int64")
    return pd.DataFrame({"o": c, "h": c, "l": c, "c": c, "v": v})


def random_walk(n, seed, drift=0.0004, vol=0.015, start=100.0):
    rng = np.random.default_rng(seed)
    return start * np.exp(np.cumsum(rng.normal(drift, vol, n)))


# ------------------------------------------------------------------ RSI (Wilder)

def wilder_reference(close, n=14):
    """Textbook loop implementation."""
    out = [math.nan] * len(close)
    deltas = [close[i] - close[i - 1] for i in range(1, len(close))]
    gains = [max(d, 0) for d in deltas]
    losses = [max(-d, 0) for d in deltas]
    ag, al = sum(gains[:n]) / n, sum(losses[:n]) / n
    for i in range(n, len(close)):
        if i > n:
            ag = (ag * (n - 1) + gains[i - 1]) / n
            al = (al * (n - 1) + losses[i - 1]) / n
        out[i] = 100.0 if al == 0 else 100 - 100 / (1 + ag / al)
    return out


def test_rsi_matches_wilder_reference():
    close = random_walk(300, seed=1)
    got = I.rsi_wilder(series(close)).to_numpy()
    want = np.array(wilder_reference(list(close)))
    assert np.isnan(got[:14]).all() and not np.isnan(got[14:]).any()
    np.testing.assert_allclose(got[14:], want[14:], rtol=0, atol=1e-9)


def test_rsi_known_textbook_value():
    # Wilder's classic example data: first RSI (after 14 changes) is about 70.46
    close = [44.34, 44.09, 44.15, 43.61, 44.33, 44.83, 45.10, 45.42, 45.84, 46.08, 45.89, 46.03, 45.61,
             46.28, 46.28, 46.00, 46.03, 46.41, 46.22, 45.64]
    rsi = I.rsi_wilder(series(close)).to_numpy()
    assert rsi[14] == pytest.approx(70.46, abs=0.05)
    assert rsi[15] == pytest.approx(66.25, abs=0.05)


def test_rsi_extremes():
    assert I.rsi_wilder(series(np.arange(1, 40))).iloc[-1] == 100.0
    assert I.rsi_wilder(series(np.arange(40, 1, -1))).iloc[-1] == 0.0
    assert I.rsi_wilder(series([5.0] * 40)).iloc[-1] == 50.0


def test_rsi_oversold_fires_only_on_the_crossing_day():
    close = np.concatenate([100 + np.arange(30) * 0.5, 114.5 - np.arange(1, 31) * 1.0])
    ind = I.compute_indicators(frame(close))
    raw = I.raw_signals(ind)["rsi_oversold"].to_numpy()
    rsi = ind["rsi14"].to_numpy()
    days = np.nonzero(raw)[0]
    assert len(days) == 1
    t = days[0]
    assert rsi[t] < 30 <= rsi[t - 1]


# ------------------------------------------------------------------ MACD

def test_macd_definition_and_cross():
    close = np.concatenate([np.linspace(100, 60, 80), np.linspace(60, 110, 80), np.linspace(110, 70, 80)])
    c = series(close)
    line, sig, hist = I.macd(c)
    # explicit recursive EMA (adjust=False)
    def ema(x, span):
        a, out = 2 / (span + 1), [x[0]]
        for v in x[1:]:
            out.append(a * v + (1 - a) * out[-1])
        return np.array(out)
    want_line = ema(close, 12) - ema(close, 26)
    want_sig = ema(want_line, 9)
    np.testing.assert_allclose(line.to_numpy(), want_line, atol=1e-9)
    np.testing.assert_allclose(sig.to_numpy(), want_sig, atol=1e-9)
    np.testing.assert_allclose(hist.to_numpy(), want_line - want_sig, atol=1e-9)

    raw = I.raw_signals(I.compute_indicators(frame(close)))
    bull = np.nonzero(raw["macd_bull_cross"].to_numpy())[0]
    bear = np.nonzero(raw["macd_bear_cross"].to_numpy())[0]
    assert len(bull) >= 1 and len(bear) >= 1
    for t in bull:
        assert want_line[t] > want_sig[t] and want_line[t - 1] <= want_sig[t - 1]
    for t in bear:
        assert want_line[t] < want_sig[t] and want_line[t - 1] >= want_sig[t - 1]
    # the turn up after the long decline (bottom at day 80) is caught within a few days
    assert any(80 <= t <= 95 for t in bull)


# ------------------------------------------------------------------ golden / death cross

def test_golden_and_death_cross():
    close = np.concatenate([np.linspace(200, 100, 260), np.linspace(100, 260, 260), np.linspace(260, 90, 300)])
    ind = I.compute_indicators(frame(close))
    raw = I.raw_signals(ind)
    s50, s200 = ind["sma50"].to_numpy(), ind["sma200"].to_numpy()
    golden = np.nonzero(raw["golden_cross"].to_numpy())[0]
    death = np.nonzero(raw["death_cross"].to_numpy())[0]
    assert len(golden) == 1 and len(death) == 1
    g, d = golden[0], death[0]
    assert s50[g] > s200[g] and s50[g - 1] <= s200[g - 1]
    assert s50[d] < s200[d] and s50[d - 1] >= s200[d - 1]
    assert 260 < g < 520 < d
    # brute-force scan agrees
    brute = [t for t in range(200, len(close)) if s50[t] > s200[t] and s50[t - 1] <= s200[t - 1]]
    assert brute == [g]


def test_no_cross_signal_during_warmup():
    # SMA200 does not exist for the first 199 bars: nothing may fire there
    raw = I.raw_signals(I.compute_indicators(frame(random_walk(199, seed=3))))
    for sig in ("golden_cross", "death_cross", "cross_above_200", "cross_below_200", "pullback_bounce",
                "new_52w_high", "new_52w_low"):
        assert not raw[sig].any(), sig


# ------------------------------------------------------------------ 52-week high / low

def test_52w_high_uses_previous_252_closes_excluding_today():
    close = np.full(300, 100.0)
    close[10] = 150.0       # old spike: leaves the 252-day window after day 262
    close[270] = 120.0      # below the spike, but the spike is out of the window by now
    close[271] = 119.0
    close[272] = 121.0
    c = series(close)
    hi = I.prev_high(c).to_numpy()
    assert np.isnan(hi[:252]).all()                 # needs 252 previous closes
    assert hi[252] == 150.0                          # window = days 0..251, includes the spike
    assert hi[262] == 150.0 and hi[263] == 100.0     # day 263 window = days 11..262
    assert hi[270] == 100.0                          # today's own close (120) is excluded
    assert hi[271] == 120.0

    raw = I.raw_signals(I.compute_indicators(frame(close)))["new_52w_high"].to_numpy()
    assert np.nonzero(raw)[0].tolist() == [270, 272]  # 271 is not above 120; 272 is a new firing


def test_52w_high_does_not_refire_on_consecutive_days():
    close = np.concatenate([np.full(260, 100.0), 101 + np.arange(8.0)])
    raw = I.raw_signals(I.compute_indicators(frame(close)))["new_52w_high"].to_numpy()
    assert np.nonzero(raw)[0].tolist() == [260]


def test_52w_low():
    close = np.full(280, 100.0)
    close[265] = 90.0
    raw = I.raw_signals(I.compute_indicators(frame(close)))
    assert np.nonzero(raw["new_52w_low"].to_numpy())[0].tolist() == [265]
    assert I.prev_low(series(close)).iloc[266] == 90.0


# ------------------------------------------------------------------ volume

def test_vol_ratio_and_volume_surge():
    close = np.full(60, 100.0)
    vol = np.full(60, 1000)
    close[40:] = 103.0      # +3 % on day 40
    vol[40] = 2000          # exactly 2x the previous 20-day average
    close[50:] = 99.0       # about -3.9 % on day 50
    vol[50] = 5000
    ind = I.compute_indicators(frame(close, vol))
    vr = ind["vol_ratio"].to_numpy()
    assert np.isnan(vr[:20]).all()
    assert vr[40] == pytest.approx(2.0)
    assert vr[41] == pytest.approx(1000 / 1050)   # day 40's volume is now inside the average
    raw = I.raw_signals(ind)
    assert np.nonzero(raw["volume_surge_up"].to_numpy())[0].tolist() == [40]
    assert np.nonzero(raw["volume_surge_down"].to_numpy())[0].tolist() == [50]


# ------------------------------------------------------------------ cooldown

def test_cooldown_10_trading_days():
    fired = np.zeros(60, dtype=bool)
    fired[[5, 15, 16, 27, 40, 50, 51, 62 - 3]] = True
    ev = I.apply_cooldown(fired)
    # 5: event. 15: 10 days after 5 -> inside the window (t-10) -> skipped.
    # 16: 15 fired 1 day before -> skipped. 27: 11 days after 16 -> event.
    # 40: event. 50: exactly 10 days after 40 -> skipped. 51: skipped (50 fired). 59: skipped (51 fired 8 days before).
    assert np.nonzero(ev)[0].tolist() == [5, 27, 40]


def test_cooldown_boundary():
    for gap, expect in ((10, [0]), (11, [0, 11])):
        fired = np.zeros(30, dtype=bool)
        fired[[0, gap]] = True
        assert np.nonzero(I.apply_cooldown(fired))[0].tolist() == expect


def test_cooldown_is_per_signal_column():
    fired = np.zeros((30, 2), dtype=bool)
    fired[3, 0] = fired[5, 1] = fired[8, 0] = fired[20, 1] = True
    ev = I.apply_cooldown(fired)
    assert np.nonzero(ev[:, 0])[0].tolist() == [3]
    assert np.nonzero(ev[:, 1])[0].tolist() == [5, 20]


def test_events_are_never_closer_than_11_days():
    ind = I.compute_indicators(frame(random_walk(2500, seed=7), np.random.default_rng(7).integers(1e5, 1e6, 2500)))
    ev = I.events_frame(ind)
    raw = I.raw_signals(ind)
    assert ev.to_numpy().sum() > 100
    for sig in I.SIGNAL_IDS:
        days = np.nonzero(ev[sig].to_numpy())[0]
        assert (np.diff(days) > 10).all(), sig
        assert (raw[sig] | ~ev[sig]).all()  # events are a subset of the raw firings


# ------------------------------------------------------------------ forward returns / stats / xs

def test_forward_returns_and_null_at_the_end():
    close = series(100 * 1.01 ** np.arange(100))
    fwd = I.forward_returns(close)
    for h in (5, 20, 60):
        v = fwd[h].to_numpy()
        assert np.isnan(v[-h:]).all() and not np.isnan(v[:-h]).any()
        assert v[0] == pytest.approx((1.01 ** h - 1) * 100)
    assert fwd[5].iloc[94] == pytest.approx((close.iloc[99] / close.iloc[94] - 1) * 100)


def test_stats_and_xs_vs_spy():
    n = 120
    spy = series(100 * 1.001 ** np.arange(n))          # +0.1 % per day
    stock = series(50 * 1.003 ** np.arange(n))         # +0.3 % per day
    fwd = I.forward_returns(stock)
    bench = I.benchmark_forward_returns(spy, stock.index)
    events = pd.DataFrame(False, index=stock.index, columns=I.SIGNAL_IDS)
    events.loc[stock.index[[10, 50, 110]], "golden_cross"] = True
    stats = I.event_stats(events, fwd, bench)
    assert list(stats) == ["golden_cross"]            # only signals with at least one event
    s5, s20, s60 = (stats["golden_cross"][h] for h in ("5", "20", "60"))
    assert (s5["n"], s20["n"], s60["n"]) == (3, 2, 2)  # day 110 has no full 20/60-day window
    for h, s in ((5, s5), (20, s20), (60, s60)):
        r_stock, r_spy = (1.003 ** h - 1) * 100, (1.001 ** h - 1) * 100
        assert s["avg"] == pytest.approx(r_stock) and s["med"] == pytest.approx(r_stock)
        assert s["win"] == 100.0
        assert s["xs"] == pytest.approx(r_stock - r_spy)
    # SPY itself: no benchmark -> xs is None
    assert I.event_stats(events, fwd, None)["golden_cross"]["5"]["xs"] is None
    # baseline: all days with a full window
    base = I.baseline(fwd)
    assert base["20"]["avg"] == pytest.approx((1.003 ** 20 - 1) * 100) and base["20"]["win"] == 100.0


def test_xs_uses_the_same_dates_when_the_symbol_has_gaps():
    spy = series(100 * 1.01 ** np.arange(60))
    stock = spy.drop(spy.index[[20, 21, 22]]) * 2     # symbol missing 3 sessions
    bench = I.benchmark_forward_returns(spy, stock.index)
    own = I.forward_returns(stock)
    np.testing.assert_allclose(bench[5].dropna().to_numpy(), own[5].dropna().to_numpy(), atol=1e-9)


def test_summarize_median_win_and_empty():
    s = I.summarize(np.array([1.0, -2.0, 4.0, np.nan]), np.array([0.5, 0.5, 0.5, 0.5]))
    assert s == {"n": 3, "avg": pytest.approx(1.0), "med": 1.0, "win": pytest.approx(200 / 3), "xs": pytest.approx(0.5)}
    assert I.summarize(np.array([np.nan]), None) == {"n": 0, "avg": None, "med": None, "win": None, "xs": None}


# ------------------------------------------------------------------ pullback / 200-day cross

def test_pullback_bounce_and_cross_200():
    up = 100 * 1.004 ** np.arange(400)
    close = up.copy()
    close[300:304] *= 0.90     # 4-day dip below SMA50 (still above SMA200), then back
    ind = I.compute_indicators(frame(close))
    raw = I.raw_signals(ind)
    assert (ind["c"].iloc[300:304] < ind["sma50"].iloc[300:304]).all()
    assert (ind["c"].iloc[300:304] > ind["sma200"].iloc[300:304]).all()
    assert np.nonzero(raw["pullback_bounce"].to_numpy())[0].tolist() == [304]
    assert not raw["cross_below_200"].any()

    close2 = up.copy()
    close2[300:304] *= 0.60    # deep dip through the SMA200
    raw2 = I.raw_signals(I.compute_indicators(frame(close2)))
    assert np.nonzero(raw2["cross_below_200"].to_numpy())[0].tolist() == [300]
    assert np.nonzero(raw2["cross_above_200"].to_numpy())[0].tolist() == [304]


# ------------------------------------------------------------------ JSON output

def test_nan_becomes_null_and_json_is_valid():
    obj = {"a": float("nan"), "b": [1.5, float("inf"), np.float64("nan"), np.int64(3)], "c": np.array([1.0, np.nan]),
           "d": {"e": -float("inf"), "f": np.bool_(True)}, "g": pd.NaT}
    text = jsonio.dumps(obj)
    assert "NaN" not in text and "Infinity" not in text
    assert json.loads(text) == {"a": None, "b": [1.5, None, None, 3], "c": [1.0, None],
                                "d": {"e": None, "f": True}, "g": None}
    assert " " not in text  # minified


def test_rounding_rules():
    assert jsonio.price(231.4549) == 231.45
    assert jsonio.price(0.123456) == 0.1235      # 4 decimals below 1
    assert jsonio.price(float("nan")) is None
    assert jsonio.pct(1.23456) == 1.23 and jsonio.pct(None) is None and jsonio.pct(np.nan) is None
    np.testing.assert_allclose(jsonio.round_prices([231.4549, 0.123456]), [231.45, 0.1235])
    assert jsonio.float_list([1.234, np.nan], 2) == [1.23, None]


def test_symbol_mapping_and_unfinished_session():
    assert to_yahoo("BRK.B") == "BRK-B" and to_yahoo("AAPL") == "AAPL"
    df = frame(np.arange(1.0, 11.0))               # ends Tue 2020-01-14
    ny = ZoneInfo("America/New_York")
    frames = {"X": df}
    assert drop_unfinished_session(frames, datetime(2020, 1, 14, 17, 0, tzinfo=ny)) is None   # after the close
    assert len(frames["X"]) == 10
    assert drop_unfinished_session(frames, datetime(2020, 1, 14, 11, 0, tzinfo=ny)) == "2020-01-14"
    assert len(frames["X"]) == 9


# ------------------------------------------------------------------ end to end (synthetic, no network)

def test_end_to_end_build_passes_the_checker(tmp_path):
    n = 700
    syms = {"SPY": 11, "AAA": 12, "BBB": 13, "NEW": 14, "XLK": 15}
    frames = {}
    for sym, seed in syms.items():
        rng = np.random.default_rng(seed)
        close = random_walk(n, seed)
        df = frame(close, rng.integers(100_000, 2_000_000, n))
        df["h"] = df["c"] * 1.01
        df["l"] = df["c"] * 0.99
        frames[sym] = df
    frames["NEW"] = frames["NEW"].iloc[-100:]      # recent listing: many values must be null
    universe = [
        {"symbol": "AAA", "name": "Aaa Corp", "type": "stock", "sector": "Information Technology", "industry": "Software"},
        {"symbol": "BBB", "name": "Bbb Corp", "type": "stock", "sector": "Information Technology", "industry": "Software"},
        {"symbol": "NEW", "name": "New Corp", "type": "stock", "sector": "Information Technology", "industry": "Software"},
        {"symbol": "GONE", "name": "No Data Corp", "type": "stock", "sector": "Energy", "industry": "Oil"},
        {"symbol": "SPY", "name": "SPDR S&P 500 ETF", "type": "etf", "sector": None, "industry": None},
        {"symbol": "XLK", "name": "Tech ETF", "type": "etf", "sector": None, "industry": None},
    ]
    res = build(frames, universe, tmp_path, log=lambda *_: None)
    assert res["meta"]["failed_symbols"] == ["GONE"] and res["meta"]["universe_count"] == 5
    assert check(tmp_path, partial=True) == []

    for path in tmp_path.rglob("*.json"):
        text = path.read_text(encoding="utf-8")
        assert "NaN" not in text and "Infinity" not in text
    snap = {r["symbol"]: r for r in json.loads((tmp_path / "snapshot.json").read_text())["rows"]}
    assert snap["NEW"]["sma200"] is None and snap["NEW"]["chg1y"] is None and snap["NEW"]["trend"] == "mixed"
    assert snap["SPY"]["score"] is None and snap["SPY"]["rs3m"] == 0
    assert isinstance(snap["AAA"]["score"], int)
    assert snap["AAA"]["rs3m"] == pytest.approx(snap["AAA"]["chg3m"] - snap["SPY"]["chg3m"], abs=0.011)
    spy = json.loads((tmp_path / "stocks" / "SPY.json").read_text())
    assert all(st[h]["xs"] is None for st in spy["stats"].values() for h in ("5", "20", "60"))
    aaa = json.loads((tmp_path / "stocks" / "AAA.json").read_text())
    assert aaa["events"] and aaa["events"][-1]["d"] >= aaa["events"][0]["d"]
    assert all(isinstance(v, int) for v in aaa["bars"]["v"])
    assert not (tmp_path / "stocks" / "GONE.json").exists()
    market = json.loads((tmp_path / "market.json").read_text())
    assert market["sectors"][0]["etf"] == "XLK" and market["sectors"][0]["stocks"] == 3
    assert len(market["breadth"]["history"]["d"]) == 252
