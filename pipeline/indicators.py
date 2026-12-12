"""Indicators, signals, cooldown, forward returns and event statistics.

Everything here follows docs/data-format.md. All functions are pure (no I/O) and work on
one symbol's daily series at a time, so they are easy to test with synthetic prices.
"""
from __future__ import annotations

import numpy as np
import pandas as pd

SIGNAL_IDS = [
    "golden_cross",
    "death_cross",
    "new_52w_high",
    "new_52w_low",
    "rsi_oversold",
    "rsi_overbought",
    "macd_bull_cross",
    "macd_bear_cross",
    "volume_surge_up",
    "volume_surge_down",
    "cross_above_200",
    "cross_below_200",
    "pullback_bounce",
]
HORIZONS = (5, 20, 60)
COOLDOWN_DAYS = 10
WINDOW_52W = 252
MACD_WARMUP = 34  # bars needed before MACD crosses are trusted (26 + 9 - 1)


# ----------------------------------------------------------------------------- indicators

def sma(close: pd.Series, n: int) -> pd.Series:
    return close.rolling(n, min_periods=n).mean()


def rsi_wilder(close: pd.Series, n: int = 14) -> pd.Series:
    """Wilder's RSI: first average = simple mean of the first n changes, then
    avg = (prev_avg * (n-1) + current) / n   (i.e. EMA with alpha = 1/n)."""
    c = close.to_numpy(dtype=float)
    out = np.full(len(c), np.nan)
    if len(c) <= n:
        return pd.Series(out, index=close.index)
    delta = np.diff(c)
    gain = np.clip(delta, 0, None)
    loss = np.clip(-delta, 0, None)

    def smooth(x: np.ndarray) -> np.ndarray:
        seeded = np.concatenate(([x[:n].mean()], x[n:]))
        return pd.Series(seeded).ewm(alpha=1.0 / n, adjust=False).mean().to_numpy()

    ag, al = smooth(gain), smooth(loss)
    with np.errstate(divide="ignore", invalid="ignore"):
        rsi = 100.0 - 100.0 / (1.0 + ag / al)
    rsi = np.where(al == 0, np.where(ag == 0, 50.0, 100.0), rsi)
    out[n:] = rsi
    return pd.Series(out, index=close.index)


def macd(close: pd.Series) -> tuple[pd.Series, pd.Series, pd.Series]:
    """Returns (macd, signal, histogram); EMA with adjust=False."""
    ema12 = close.ewm(span=12, adjust=False).mean()
    ema26 = close.ewm(span=26, adjust=False).mean()
    line = ema12 - ema26
    sig = line.ewm(span=9, adjust=False).mean()
    return line, sig, line - sig


def vol_ratio(volume: pd.Series) -> pd.Series:
    """Today's volume / average volume of the previous 20 days."""
    avg = volume.astype(float).shift(1).rolling(20, min_periods=20).mean()
    return (volume / avg.where(avg > 0)).astype(float)


def prev_high(close: pd.Series, n: int = WINDOW_52W) -> pd.Series:
    """Highest close of the previous n days, excluding today."""
    return close.shift(1).rolling(n, min_periods=n).max()


def prev_low(close: pd.Series, n: int = WINDOW_52W) -> pd.Series:
    return close.shift(1).rolling(n, min_periods=n).min()


def compute_indicators(df: pd.DataFrame) -> pd.DataFrame:
    """df has columns o,h,l,c,v (oldest first). Returns a frame with indicator columns."""
    c = df["c"]
    ind = pd.DataFrame(index=df.index)
    ind["c"] = c
    ind["sma50"] = sma(c, 50)
    ind["sma200"] = sma(c, 200)
    ind["rsi14"] = rsi_wilder(c, 14)
    ind["macd"], ind["macd_signal"], ind["macd_hist"] = macd(c)
    ind["vol_ratio"] = vol_ratio(df["v"])
    ind["hi52"] = prev_high(c)
    ind["lo52"] = prev_low(c)
    ind["chg1d"] = (c / c.shift(1) - 1.0) * 100.0
    return ind


# ----------------------------------------------------------------------------- signals

def _became_true(cond: pd.Series) -> pd.Series:
    cond = cond.fillna(False).astype(bool)
    return cond & ~cond.shift(1, fill_value=False)


def raw_signals(ind: pd.DataFrame) -> pd.DataFrame:
    """Boolean frame (one column per signal id): raw firings, before the cooldown."""
    c, s50, s200 = ind["c"], ind["sma50"], ind["sma200"]
    rsi, m, ms = ind["rsi14"], ind["macd"], ind["macd_signal"]
    vr, chg = ind["vol_ratio"], ind["chg1d"]
    p = lambda s: s.shift(1)  # yesterday  # noqa: E731

    out = pd.DataFrame(index=ind.index)
    # Comparisons with NaN are False, so warm-up periods never fire.
    out["golden_cross"] = (s50 > s200) & (p(s50) <= p(s200))
    out["death_cross"] = (s50 < s200) & (p(s50) >= p(s200))
    out["new_52w_high"] = _became_true(c > ind["hi52"])
    out["new_52w_low"] = _became_true(c < ind["lo52"])
    out["rsi_oversold"] = (rsi < 30) & (p(rsi) >= 30)
    out["rsi_overbought"] = (rsi > 70) & (p(rsi) <= 70)
    macd_ok = pd.Series(np.arange(len(ind)) >= MACD_WARMUP, index=ind.index)
    out["macd_bull_cross"] = (m > ms) & (p(m) <= p(ms)) & macd_ok
    out["macd_bear_cross"] = (m < ms) & (p(m) >= p(ms)) & macd_ok
    out["volume_surge_up"] = _became_true((vr >= 2) & (chg >= 2))
    out["volume_surge_down"] = _became_true((vr >= 2) & (chg <= -2))
    out["cross_above_200"] = (c > s200) & (p(c) <= p(s200))
    out["cross_below_200"] = (c < s200) & (p(c) >= p(s200))
    below50 = (c < s50).astype(float)
    dipped = below50.shift(1).rolling(5, min_periods=1).max() > 0
    out["pullback_bounce"] = _became_true((s50 > s200) & (c > s200) & (c > s50) & dipped)
    return out[SIGNAL_IDS].fillna(False).astype(bool)


def apply_cooldown(fired, cooldown: int = COOLDOWN_DAYS) -> np.ndarray:
    """A firing on day t is an event only if the same signal did NOT fire on any of the
    previous `cooldown` trading days (t-1 .. t-cooldown). Works on 1-D or 2-D bool arrays
    (time on axis 0)."""
    f = np.asarray(fired, dtype=bool)
    cs = np.cumsum(f, axis=0, dtype=np.int64)
    pad = np.zeros((1,) + f.shape[1:], dtype=np.int64)
    upto_prev = np.concatenate([pad, cs[:-1]], axis=0)  # firings on days < t
    older = np.concatenate([np.repeat(pad, cooldown + 1, axis=0), cs], axis=0)[: len(f)]  # days < t-cooldown
    return f & ((upto_prev - older) == 0)


def events_frame(ind: pd.DataFrame) -> pd.DataFrame:
    """Boolean frame of events (raw firings with the cooldown applied)."""
    raw = raw_signals(ind)
    return pd.DataFrame(apply_cooldown(raw.to_numpy()), index=raw.index, columns=raw.columns)


# ----------------------------------------------------------------------------- backtests

def forward_returns(close: pd.Series, horizons=HORIZONS) -> pd.DataFrame:
    """close[t+h] / close[t] - 1 in percent; NaN where the forward window is incomplete."""
    return pd.DataFrame({h: (close.shift(-h) / close - 1.0) * 100.0 for h in horizons})


def benchmark_forward_returns(bench_close: pd.Series, index: pd.Index, horizons=HORIZONS) -> pd.DataFrame:
    """Benchmark (SPY) forward returns measured over the SAME dates as the symbol's bars:
    from date[t] to date[t+h] of the symbol's own calendar."""
    aligned = bench_close.reindex(index.union(bench_close.index)).ffill().reindex(index)
    return forward_returns(aligned, horizons)


def summarize(fwd: np.ndarray, bench: np.ndarray | None) -> dict:
    """Stats of one (signal, horizon): fwd = forward returns of the events (may hold NaN)."""
    fwd = np.asarray(fwd, dtype=float)
    ok = ~np.isnan(fwd)
    vals = fwd[ok]
    n = int(vals.size)
    if n == 0:
        return {"n": 0, "avg": None, "med": None, "win": None, "xs": None}
    xs = None
    if bench is not None:
        diff = vals - np.asarray(bench, dtype=float)[ok]
        diff = diff[~np.isnan(diff)]
        xs = float(diff.mean()) if diff.size else None
    return {
        "n": n,
        "avg": float(vals.mean()),
        "med": float(np.median(vals)),
        "win": float((vals > 0).mean() * 100.0),
        "xs": xs,
    }


def baseline(fwd: pd.DataFrame) -> dict:
    """Per horizon over ALL days with a full window: avg and win."""
    out = {}
    for h in fwd.columns:
        v = fwd[h].to_numpy(dtype=float)
        v = v[~np.isnan(v)]
        out[str(h)] = (
            {"avg": float(v.mean()), "win": float((v > 0).mean() * 100.0)} if v.size else {"avg": None, "win": None}
        )
    return out


def event_stats(events: pd.DataFrame, fwd: pd.DataFrame, bench_fwd: pd.DataFrame | None) -> dict:
    """stats[signal][str(h)] for signals with at least one event."""
    stats = {}
    for sig in events.columns:
        mask = events[sig].to_numpy()
        if not mask.any():
            continue
        stats[sig] = {
            str(h): summarize(
                fwd[h].to_numpy()[mask], None if bench_fwd is None else bench_fwd[h].to_numpy()[mask]
            )
            for h in fwd.columns
        }
    return stats
