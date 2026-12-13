"""Companion: a rule-based daily "stocks to watch" briefing (data/companion.json).

No AI and no forecasts: a fixed set of rules (written down in docs/data-format.md, section
"data/companion.json") looks for a few well-known chart setups among the S&P 500 stocks, ranks
them by the quality of the evidence, and explains each pick in plain words.

The same function (`Panel.select`) produces today's picks and the picks of every past date in the
replay ("how did the companion's picks do?"). On a past day it only reads rows of that day or
earlier, and the historical statistics it uses only count cases whose outcome was already known
on that day, so the replay has no look-ahead bias. `pipeline/tests` checks this by rebuilding
from truncated price history.
"""
from __future__ import annotations

import numpy as np
import pandas as pd

from .earnings import BADGE_DAYS, SOON_DAYS, upcoming
from .indicators import HORIZONS
from .jsonio import pct, price

RULES_VERSION = 2     # 2: earnings penalty on the latest briefing (when an earnings calendar is available)
WINDOW = 5            # a setup signal must have fired in the last 5 trading days (days_ago 0..4)
H_EDGE = 20           # horizon of the "historical edge" numbers (about 1 month)
MIN_STOCK_CASES = 10  # the stock's own record is used when it has at least this many finished cases
MAX_PICKS = 8
MAX_PER_SECTOR = 2
MIN_POINTS = 40       # below this a setup is not shown at all
LEVELS = (("stronger", "Stronger evidence", 58), ("some", "Some evidence", 48), ("thin", "Thin evidence", MIN_POINTS))
REPLAY_WARMUP = 756   # trading days of history before the first replay date (about 3 years)
REPLAY_STEP = 5       # replay one briefing every 5 trading days: each signal is looked at once
RECENT_REPLAY = 12
EARNINGS_PENALTY = -8  # points, when the stock reports earnings within SOON_DAYS calendar days (latest briefing only)
SCOREBOARD_DAYS = 20   # "recent": the briefings of the last 20 trading days before as_of
SCOREBOARD_SPANS = (5, 20)

SETUP_SIGNALS = ("new_52w_high", "pullback_bounce", "golden_cross", "cross_above_200", "macd_bull_cross", "rsi_oversold")
CONFIRM_SIGNAL = "volume_surge_up"

SETUPS = [
    {"id": "breakout", "label": "Breakout to a new high", "risk": "normal", "signals": ["new_52w_high"],
     "criteria": "The stock closed at a new [[52-week-high|52-week high]] in the last 5 trading days, it is in an "
                 "[[uptrend|uptrend]] (price above its [[50-day-average|50-day average]], which is above the "
                 "[[200-day-average|200-day average]]), and the price is still at or above the old high it broke."},
    {"id": "pullback", "label": "Pullback in an uptrend", "risk": "normal", "signals": ["pullback_bounce"],
     "criteria": "A stock in an [[uptrend|uptrend]] dipped below its [[50-day-average|50-day average]] and closed back "
                 "above it in the last 5 trading days (a [[pullback|pullback]] bounce), and it is still in an uptrend today."},
    {"id": "trend_turn", "label": "Trend turning up", "risk": "normal",
     "signals": ["golden_cross", "cross_above_200", "macd_bull_cross"],
     "criteria": "In the last 5 trading days there was a [[golden-cross|golden cross]] or a close back above the "
                 "[[200-day-average|200-day average]], and the price is above both its 50-day and 200-day averages today. "
                 "A bullish [[macd|MACD]] cross also counts, but only for a recovering stock: price above both averages, "
                 "the 50-day average still below the 200-day average, and the 50-day average rising over the last 10 days."},
    {"id": "oversold", "label": "Oversold bounce candidate", "risk": "higher", "signals": ["rsi_oversold"],
     "criteria": "[[rsi|RSI]] dropped below 30 ([[oversold|oversold]]) in the last 5 trading days in a stock whose long-term "
                 "trend is still up: the 50-day average is above the 200-day average and the price has not closed below "
                 "the 200-day average. Buying falling stocks is riskier, so this type is labelled higher risk and never "
                 "gets the top evidence level."},
]
SETUP_BY_ID = {s["id"]: s for s in SETUPS}

RANKING = [
    "Freshness: the newer the signal, the more it counts (15 points if it fired on the latest day, down to 3 points at 4 days old).",
    "Trend: 15 points for a full [[uptrend|uptrend]], 8 if the price is above both averages but they have not lined up yet, 4 if it is only above the [[200-day-average|200-day average]].",
    "[[momentum-score|Momentum score]]: up to 15 points (the 0–100 score times 0.15).",
    "[[relative-strength|Relative strength]]: up to 10 points for beating the S&P 500 over the last 3 months (half a point per percentage point, capped at 20).",
    "Historical edge, from −20 to +20 points: how the same signal did 1 month later compared with a random day "
    "([[win-rate|win rate]] gap plus 5 times the average-return gap, both capped). The stock's own record is used when it has "
    "at least 10 finished cases (counted in full from 30 cases); otherwise the record of all S&P 500 stocks is used at half weight.",
    "[[volume|Volume]] confirmation: +5 if the signal day had at least 1.5 times normal volume or a [[volume-surge|volume surge]] fired in the same 5 days.",
    "[[sector|Sector]]: +5 if at least 60% of the stocks in its sector are above their 50-day average, −5 if fewer than 40% are.",
    "Overextension penalties: −10 if [[rsi|RSI]] is above 75 ([[overbought|overbought]]); −5 if the price is more than 8% above its 50-day average, −10 if more than 15%.",
    "Thin history: −3 if the stock itself has fewer than 5 finished cases of this signal.",
    f"[[earnings|Earnings]] risk: −{abs(EARNINGS_PENALTY)} if the company reports earnings within the next {SOON_DAYS} days, because the report can "
    "overturn any chart setup overnight. This applies only to the latest briefing and only when the earnings calendar is available; "
    "the replays of past briefings have no earnings dates, so they never include it.",
]
LIMITS = [
    f"Only S&P 500 stocks with at least 200 days of price history. A setup needs at least {MIN_POINTS} points to be shown.",
    f"At most {MAX_PICKS} picks a day and at most {MAX_PER_SECTOR} from the same sector ([[diversification|diversification]]); a stock appears once, under its best setup.",
    f"Evidence level: Stronger evidence from {LEVELS[0][2]} points (and only if the signal's history beat a random day and the setup is not higher risk), "
    f"Some evidence from {LEVELS[1][2]}, Thin evidence from {LEVELS[2][2]}.",
    "On a day with few good setups the list is shorter, or empty. It is never filled up with weaker ideas.",
]

PHRASE = {
    "golden_cross": "a [[golden-cross|golden cross]]",
    "new_52w_high": "a new [[52-week-high|52-week high]]",
    "rsi_oversold": "an [[oversold|oversold]] RSI reading",
    "macd_bull_cross": "a bullish [[macd|MACD]] cross",
    "cross_above_200": "a close back above the [[200-day-average|200-day average]]",
    "pullback_bounce": "a [[pullback|pullback]] bounce",
}


# ----------------------------------------------------------------------------- small helpers

def money(v: float) -> str:
    return f"${v:,.4f}" if abs(v) < 1 else f"${v:,.2f}"


def signed(v: float, nd: int = 1) -> str:
    """+1.2% / −1.2% with a real minus sign, like the web app."""
    s = f"{abs(v):.{nd}f}"
    if float(s) == 0:
        return f"{s}%"
    return f"{'+' if v > 0 else '−'}{s}%"


def clamp(v: float, lo: float, hi: float) -> float:
    return max(lo, min(hi, v))


def short_date(ts) -> str:
    ts = pd.Timestamp(ts)
    return f"{ts.strftime('%b')} {ts.day}"


def weekday_date(d: str) -> str:
    """'2026-12-15' -> 'Tue, Dec 15'"""
    ts = pd.Timestamp(d)
    return f"{ts.strftime('%a')}, {ts.strftime('%b')} {ts.day}"


EARNINGS_HOUR = {"bmo": " before the market opens", "amc": " after the close", "dmh": " during market hours", "": ""}


def plural(n: int, word: str) -> str:
    return f"{n:,} {word}{'' if n == 1 else 's'}"


def _summ(vals: np.ndarray) -> dict:
    vals = np.asarray(vals, dtype=float)
    vals = vals[~np.isnan(vals)]
    if not vals.size:
        return {"n": 0, "avg": None, "med": None, "win": None}
    return {"n": int(vals.size), "avg": pct(vals.mean()), "med": pct(np.median(vals)), "win": pct((vals > 0).mean() * 100.0)}


# ----------------------------------------------------------------------------- the panel

class Panel:
    """Everything the rules need, for all stocks on the SPY calendar (rows = trading days,
    columns = stocks). Row t only holds values that were known at the close of day t."""

    def __init__(self, universe: list[dict], analyses: dict[str, dict], calendar: pd.DatetimeIndex):
        stocks = [e for e in universe if e["type"] == "stock" and e["symbol"] in analyses]
        self.calendar = calendar
        self.syms = [e["symbol"] for e in stocks]
        self.names = [e["name"] for e in stocks]
        self.sectors = [e["sector"] or "Other" for e in stocks]
        T, N = len(calendar), len(stocks)
        self.T, self.N = T, N
        nan = lambda: np.full((T, N), np.nan)  # noqa: E731
        self.c, self.sma50, self.sma200, self.rsi, self.volr, self.hi52 = nan(), nan(), nan(), nan(), nan(), nan()
        self.hi60, self.lo20 = nan(), nan()
        chg3m, chg6m, chg1y = nan(), nan(), nan()
        self.ev = {g: np.zeros((T, N), dtype=bool) for g in SETUP_SIGNALS + (CONFIRM_SIGNAL,)}
        self.fwd = {h: nan() for h in HORIZONS}
        self.own = []          # per stock: its own dates, 20-day forward returns, event positions per signal

        base_sum, base_win, base_n = np.zeros(T), np.zeros(T), np.zeros(T)
        pooled: dict[str, list] = {g: [] for g in SETUP_SIGNALS}
        for j, sym in enumerate(self.syms):
            a = analyses[sym]
            ind, close = a["ind"], a["df"]["c"]
            pos = calendar.get_indexer(ind.index)
            ok = pos >= 0
            rows = pos[ok]
            put = lambda arr, s: arr.__setitem__((rows, j), np.asarray(s, dtype=float)[ok])  # noqa: E731
            put(self.c, close)
            put(self.sma50, ind["sma50"])
            put(self.sma200, ind["sma200"])
            put(self.rsi, ind["rsi14"])
            put(self.volr, ind["vol_ratio"])
            put(self.hi52, ind["hi52"])
            put(self.hi60, close.rolling(60, min_periods=20).max())
            put(self.lo20, close.rolling(20, min_periods=20).min())
            put(chg3m, (close / close.shift(63) - 1.0) * 100.0)
            put(chg6m, (close / close.shift(126) - 1.0) * 100.0)
            put(chg1y, (close / close.shift(252) - 1.0) * 100.0)
            for h in HORIZONS:
                put(self.fwd[h], a["fwd"][h])
            events = a["events"]
            f20 = a["fwd"][H_EDGE].to_numpy(dtype=float)
            ev_pos = {}
            for g in self.ev:
                mask = events[g].to_numpy()
                self.ev[g][rows, j] = mask[ok]
                if g in pooled:
                    ev_pos[g] = np.nonzero(mask)[0]
            dates = ind.index.to_numpy()
            self.own.append({"dates": dates, "f20": f20, "ev": ev_pos})

            # Pooled history, filed under the day the outcome became known (event day + 20 bars).
            done = np.nonzero(~np.isnan(f20))[0]
            if done.size:
                known = calendar.searchsorted(dates[done + H_EDGE])  # first calendar row on/after that date
                keep = known < T
                np.add.at(base_sum, known[keep], f20[done][keep])
                np.add.at(base_win, known[keep], (f20[done][keep] > 0).astype(float))
                np.add.at(base_n, known[keep], 1.0)
                for g, p in ev_pos.items():
                    p = p[p + H_EDGE < len(f20)]
                    if p.size:
                        k = calendar.searchsorted(dates[p + H_EDGE])
                        pooled[g].append(np.column_stack([k, f20[p]]))
        self._base = (np.cumsum(base_n), np.cumsum(base_sum), np.cumsum(base_win))
        self._pooled = {}
        for g, parts in pooled.items():
            arr = np.concatenate(parts) if parts else np.zeros((0, 2))
            arr = arr[np.argsort(arr[:, 0], kind="stable")]
            self._pooled[g] = (arr[:, 0], np.cumsum(arr[:, 1]), np.cumsum(arr[:, 1] > 0))

        # Momentum score and relative strength, exactly as in snapshot.json but for every day.
        with np.errstate(invalid="ignore", divide="ignore"):
            dist200 = (self.c / self.sma200 - 1.0) * 100.0
        ranks = []
        for field in (chg3m, chg6m, chg1y, dist200):
            frame = pd.DataFrame(field)
            counts = frame.notna().sum(axis=1)
            ranks.append(((frame.rank(axis=1, method="average") - 1.0).div((counts - 1.0).where(counts > 1), axis=0)).to_numpy())
        stack = np.stack(ranks)
        valid = (~np.isnan(stack)).sum(axis=0)
        with np.errstate(invalid="ignore", divide="ignore"):
            mean = np.nansum(stack, axis=0) / np.where(valid > 0, valid, np.nan)
        self.score = np.round(mean * 100.0)
        spy_close = analyses["SPY"]["df"]["c"].reindex(calendar)
        self.spy_c = spy_close.to_numpy(dtype=float)
        spy_3m = ((spy_close / spy_close.shift(63) - 1.0) * 100.0).to_numpy()
        self.rs3m = chg3m - spy_3m[:, None]
        self.spy_fwd = {h: analyses["SPY"]["fwd"][h].reindex(calendar).to_numpy(dtype=float) for h in HORIZONS}

        # Breadth: share of stocks above their 50-day average, per sector and for the whole market.
        have = ~np.isnan(self.c) & ~np.isnan(self.sma50)
        above = (self.c > self.sma50) & have
        self.sector_names = sorted(set(self.sectors))
        self.sec_idx = np.array([self.sector_names.index(s) for s in self.sectors], dtype=int) if N else np.zeros(0, dtype=int)
        self.sec_above50 = np.full((T, len(self.sector_names)), np.nan)
        with np.errstate(invalid="ignore", divide="ignore"):
            for k in range(len(self.sector_names)):
                cols = self.sec_idx == k
                n = have[:, cols].sum(axis=1)
                self.sec_above50[:, k] = np.where(n > 0, above[:, cols].sum(axis=1) / np.where(n > 0, n, 1) * 100.0, np.nan)
            n = have.sum(axis=1)
            self.breadth50 = np.where(n > 0, above.sum(axis=1) / np.where(n > 0, n, 1) * 100.0, np.nan)

    # ------------------------------------------------------------------ history known on day t

    def edge(self, j: int, sig: str, t: int) -> dict:
        """How `sig` did 1 month later, using only outcomes already known at the close of day t.
        The stock's own record when it has >= MIN_STOCK_CASES finished cases, else all stocks pooled."""
        own = self.own[j]
        day = self.calendar[t].to_datetime64()
        k = int(np.searchsorted(own["dates"], day, side="right")) - H_EDGE  # own bars whose 20-day outcome is known
        p = own["ev"][sig]
        vals = own["f20"][p[p < k]] if k > 0 else np.zeros(0)
        stock_n = int(vals.size)
        if stock_n >= MIN_STOCK_CASES:
            base = own["f20"][:k]
            return {"source": "stock", "n": stock_n, "stock_n": stock_n,
                    "win": float((vals > 0).mean() * 100.0), "avg": float(vals.mean()),
                    "base_win": float((base > 0).mean() * 100.0), "base_avg": float(base.mean())}
        known, csum, cwin = self._pooled[sig]
        m = int(np.searchsorted(known, t, side="right"))
        bn, bsum, bwin = (x[t] for x in self._base)
        if m == 0 or bn == 0:
            return {"source": "pooled", "n": 0, "stock_n": stock_n, "win": None, "avg": None, "base_win": None, "base_avg": None}
        return {"source": "pooled", "n": m, "stock_n": stock_n,
                "win": float(cwin[m - 1] / m * 100.0), "avg": float(csum[m - 1] / m),
                "base_win": float(bwin / bn * 100.0), "base_avg": float(bsum / bn)}

    # ------------------------------------------------------------------ the rules

    def candidates(self, t: int, earnings: dict | None = None) -> list[dict]:
        """Every stock with a qualifying setup on day t (one entry per stock: its best setup).
        `earnings` (symbol -> {"date", "hour", "days"}, the next report) is only given for the
        latest day; the replays of past days never have it."""
        lo = max(0, t - WINDOW + 1)
        win = {g: self.ev[g][lo:t + 1] for g in self.ev}
        fired = np.zeros(self.N, dtype=bool)
        for g in SETUP_SIGNALS:
            fired |= win[g].any(axis=0)
        out = []
        for j in np.nonzero(fired)[0].tolist():
            c, s50, s200 = self.c[t, j], self.sma50[t, j], self.sma200[t, j]
            if np.isnan(c) or np.isnan(s50) or np.isnan(s200):
                continue

            def ago(g):
                r = np.nonzero(win[g][:, j])[0]
                return None if not r.size else int(t - (lo + r[-1]))

            trend = "up" if c > s50 > s200 else "down" if c < s50 < s200 else "mixed"
            options = []  # (setup, signal, days_ago)
            d = ago("new_52w_high")
            if d is not None and trend == "up" and c >= self.hi52[t - d, j]:
                options.append(("breakout", "new_52w_high", d))
            d = ago("pullback_bounce")
            if d is not None and trend == "up":
                options.append(("pullback", "pullback_bounce", d))
            if c > s50 and c > s200:
                for g in ("golden_cross", "cross_above_200"):
                    d = ago(g)
                    if d is not None:
                        options.append(("trend_turn", g, d))
                d = ago("macd_bull_cross")
                if d is not None and s50 < s200 and t >= 10 and s50 > self.sma50[t - 10, j]:
                    options.append(("trend_turn", "macd_bull_cross", d))
            d = ago("rsi_oversold")
            if d is not None and s50 > s200 and c >= s200:
                options.append(("oversold", "rsi_oversold", d))
            if not options:
                continue
            vol_fired = ago(CONFIRM_SIGNAL) is not None
            best = None
            for setup, sig, d in options:
                cand = self._score(t, j, setup, sig, d, trend, vol_fired, (earnings or {}).get(self.syms[j]))
                if best is None or cand["points"] > best["points"]:
                    best = cand
            out.append(best)
        return out

    def _score(self, t, j, setup, sig, d, trend, vol_fired, earn=None) -> dict:
        c, s50, s200 = self.c[t, j], self.sma50[t, j], self.sma200[t, j]
        rsi, score, rs = self.rsi[t, j], self.score[t, j], self.rs3m[t, j]
        ext50 = (c / s50 - 1.0) * 100.0
        sec = self.sec_above50[t, self.sec_idx[j]]
        vol_day = self.volr[t - d, j]
        e = self.edge(j, sig, t)
        f = []  # (label, points)
        f.append((f"Fresh signal ({'latest day' if d == 0 else plural(d, 'trading day') + ' old'})", (15, 12, 9, 6, 3)[d]))
        if trend == "up":
            f.append(("Full uptrend", 15))
        elif c > s50 and c > s200:
            f.append(("Price above both averages", 8))
        elif c > s200:
            f.append(("Price above its 200-day average", 4))
        if not np.isnan(score):
            f.append((f"Momentum score {int(score)}", round(float(score) * 0.15, 1)))
        if not np.isnan(rs) and rs > 0:
            f.append(("Beat the market over 3 months", round(clamp(float(rs), 0, 20) * 0.5, 1)))
        edge_pts, d_win, d_avg = 0.0, None, None
        if e["n"]:
            d_win, d_avg = e["win"] - e["base_win"], e["avg"] - e["base_avg"]
            weight = min(1.0, e["n"] / 30.0) if e["source"] == "stock" else 0.5
            edge_pts = round((clamp(d_win, -10, 10) + 5.0 * clamp(d_avg, -2, 2)) * weight, 1)
            who = "this stock's own history" if e["source"] == "stock" else "all S&P 500 stocks"
            f.append((f"History of this signal vs a random day ({who})", edge_pts))
        vol_ok = vol_fired or (not np.isnan(vol_day) and vol_day >= 1.5)
        if vol_ok:
            f.append(("Volume confirmation", 5))
        if not np.isnan(sec):
            if sec >= 60:
                f.append(("Healthy sector", 5))
            elif sec < 40:
                f.append(("Weak sector", -5))
        if not np.isnan(rsi) and rsi > 75:
            f.append(("Overbought (RSI above 75)", -10))
        if ext50 > 15:
            f.append(("Far above its 50-day average", -10))
        elif ext50 > 8:
            f.append(("Stretched above its 50-day average", -5))
        if e["stock_n"] < 5:
            f.append(("Very few past cases on this stock", -3))
        if earn is not None and earn["days"] <= SOON_DAYS:
            f.append((f"Earnings report within {SOON_DAYS} days", EARNINGS_PENALTY))
        points = round(sum(p for _, p in f), 1)
        level = None
        for lid, _, bar in LEVELS:
            if points >= bar:
                level = lid
                break
        if level == "stronger" and not (SETUP_BY_ID[setup]["risk"] == "normal" and d_win is not None and d_win > 0 and d_avg > 0):
            level = "some"
        return {"j": j, "symbol": self.syms[j], "sector": self.sectors[j], "setup": setup, "signal": sig, "days_ago": d,
                "points": points, "level": level, "factors": f, "edge": e, "d_win": d_win, "d_avg": d_avg,
                "trend": trend, "close": float(c), "sma50": float(s50), "sma200": float(s200),
                "rsi": None if np.isnan(rsi) else float(rsi), "score": None if np.isnan(score) else int(score),
                "rs3m": None if np.isnan(rs) else float(rs), "ext50": float(ext50),
                "sector_above50": None if np.isnan(sec) else float(sec),
                "vol_day": None if np.isnan(vol_day) else float(vol_day), "vol_ok": bool(vol_ok), "earnings": earn}

    def select(self, t: int, earnings: dict | None = None) -> tuple[list[dict], int, int]:
        """The picks of day t (best first), the number of stocks with a setup, and how many of
        those reached the minimum number of points."""
        cands = self.candidates(t, earnings)
        ranked = sorted((c for c in cands if c["level"] is not None), key=lambda c: (-c["points"], c["symbol"]))
        picks, per_sector = [], {}
        for c in ranked:
            if per_sector.get(c["sector"], 0) >= MAX_PER_SECTOR:
                continue
            per_sector[c["sector"]] = per_sector.get(c["sector"], 0) + 1
            picks.append(c)
            if len(picks) == MAX_PICKS:
                break
        return picks, len(cands), len(ranked)

    # ------------------------------------------------------------------ replay (track record)

    def replay(self, warmup: int = REPLAY_WARMUP, step: int = REPLAY_STEP) -> dict | None:
        last = self.T - 1
        dates = [t for t in range(last - step, warmup - 1, -step)][::-1]
        if len(dates) < 20:
            return None
        rec = []  # one row per pick
        per_date = []
        for t in dates:
            picks = self.select(t)[0]
            elig = ~np.isnan(self.sma200[t])
            base = {}
            for h in HORIZONS:
                v = self.fwd[h][t][elig]
                v = v[~np.isnan(v)]
                base[h] = (float(v.mean()), float((v > 0).mean() * 100.0)) if v.size else (np.nan, np.nan)
            per_date.append(len(picks))
            for p in picks:
                row = {"t": t, "symbol": p["symbol"], "setup": p["setup"], "level": p["level"]}
                for h in HORIZONS:
                    row[f"r{h}"] = self.fwd[h][t, p["j"]]
                    row[f"b{h}"], row[f"bw{h}"] = base[h]
                    row[f"s{h}"] = self.spy_fwd[h][t]
                rec.append(row)
        if len(rec) < 30:
            return None
        df = pd.DataFrame(rec)

        def block(sub: pd.DataFrame, h: int) -> dict:
            sub = sub[sub[f"r{h}"].notna() & sub[f"b{h}"].notna() & sub[f"s{h}"].notna()]
            if sub.empty:
                return {"n": 0, "avg": None, "med": None, "win": None, "base_avg": None, "base_win": None,
                        "spy_avg": None, "spy_win": None, "beat_spy": None, "dates": 0, "dates_beat_base": None}
            r = sub[f"r{h}"].to_numpy()
            by_date = sub.groupby("t").agg(r=(f"r{h}", "mean"), b=(f"b{h}", "first"))
            return {
                **_summ(r),
                "base_avg": pct(sub[f"b{h}"].mean()), "base_win": pct(sub[f"bw{h}"].mean()),
                "spy_avg": pct(sub[f"s{h}"].mean()), "spy_win": pct((sub[f"s{h}"] > 0).mean() * 100.0),
                "beat_spy": pct((r > sub[f"s{h}"].to_numpy()).mean() * 100.0),
                "dates": int(len(by_date)), "dates_beat_base": pct((by_date["r"] > by_date["b"]).mean() * 100.0),
            }

        def slim(sub: pd.DataFrame) -> dict:
            b = block(sub, H_EDGE)
            return {k: b[k] for k in ("n", "avg", "win", "base_avg", "spy_avg")}

        years = self.calendar[df["t"].to_numpy()].year
        done = df[df[f"r{H_EDGE}"].notna()]
        recent = [
            {"d": self.calendar[int(r.t)].strftime("%Y-%m-%d"), "symbol": r.symbol, "setup": r.setup,
             "r20": pct(getattr(r, f"r{H_EDGE}")), "base20": pct(getattr(r, f"b{H_EDGE}"))}
            for r in done.tail(RECENT_REPLAY).iloc[::-1].itertuples()
        ]
        horizons = {str(h): block(df, h) for h in HORIZONS}
        return {
            "verdict": _verdict(horizons[str(H_EDGE)], len(dates)),
            "from": self.calendar[dates[0]].strftime("%Y-%m-%d"),
            "to": self.calendar[dates[-1]].strftime("%Y-%m-%d"),
            "step_days": step,
            "dates": len(dates),
            "dates_without_picks": int(sum(1 for n in per_date if n == 0)),
            "picks": int(len(df)),
            "avg_picks": pct(len(df) / len(dates), 1),
            "horizons": horizons,
            "by_setup": {s["id"]: slim(df[df["setup"] == s["id"]]) for s in SETUPS},
            "by_level": {lid: slim(df[df["level"] == lid]) for lid, _, _ in LEVELS},
            "by_year": [{"year": int(y), **slim(df[years == y])} for y in sorted(set(years.tolist()))],
            "recent": recent,
            "notes": [
                "No look-ahead: each past briefing was rebuilt from prices up to that day only. The signal history used "
                "for ranking counted only cases whose 1-month outcome was already known on that day.",
                f"One briefing was replayed every {step} trading days, so each signal is judged once and not on five days in a row.",
                "Baseline = the average of all stocks in this app's universe over exactly the same days. SPY = the S&P 500 fund over the same days.",
                "Survivorship: the stock list is today's S&P 500. Companies that were removed from the index or went bankrupt are missing, "
                "which flatters every number here, picks and baseline alike. Compare the picks with the baseline, not with zero.",
                "The rules were fixed before this replay was run and were not tuned afterwards to make it look better. "
                "Returns ignore trading costs and taxes. Past results do not guarantee future results.",
                "The evidence level says how many boxes a setup ticks. It is not a probability of profit: check the table "
                "by evidence level to see whether higher levels really did better.",
            ],
        }


    # ------------------------------------------------------------------ scoreboard (recent briefings)

    def scoreboard(self, days: int = SCOREBOARD_DAYS) -> dict | None:
        """The briefings of the last `days` trading days before the latest one, rebuilt with the
        same look-ahead-free rules (and without earnings dates), and what each pick has done from
        its briefing-day close to the latest close."""
        last = self.T - 1
        ts = list(range(last - 1, max(last - days, 0) - 1, -1))  # newest first
        if not ts or not self.N:
            return None
        briefings = []
        for t in ts:
            picks = self.select(t)[0]
            with np.errstate(invalid="ignore", divide="ignore"):
                ret_all = (self.c[last] / self.c[t] - 1.0) * 100.0
            v = ret_all[~np.isnan(self.sma200[t]) & ~np.isnan(ret_all)]
            rows = [{"symbol": p["symbol"], "setup": p["setup"], "level": p["level"], "close": price(p["close"]),
                     "ret": pct(ret_all[p["j"]])} for p in picks]
            rets = [r["ret"] for r in rows if r["ret"] is not None]
            briefings.append({
                "d": self.calendar[t].strftime("%Y-%m-%d"), "days_ago": last - t,
                "spy": pct((self.spy_c[last] / self.spy_c[t] - 1.0) * 100.0),
                "base": pct(v.mean()) if v.size else None,
                "avg": pct(float(np.mean(rets))) if rets else None,
                "up": sum(r > 0 for r in rets), "down": sum(r < 0 for r in rets),
                "picks": rows,
            })

        def span(n: int) -> dict:
            part = [b for b in briefings if b["days_ago"] <= n]
            rows = [(r["ret"], b["spy"], b["base"]) for b in part for r in b["picks"]
                    if r["ret"] is not None and b["spy"] is not None and b["base"] is not None]
            rets = [r for r, _, _ in rows]
            return {"briefings": len(part), "briefings_without_picks": sum(1 for b in part if not b["picks"]),
                    "picks": len(rows), "up": sum(r > 0 for r in rets), "down": sum(r < 0 for r in rets),
                    "avg": pct(float(np.mean(rets))) if rows else None,
                    "spy_avg": pct(float(np.mean([x for _, x, _ in rows]))) if rows else None,
                    "base_avg": pct(float(np.mean([x for _, _, x in rows]))) if rows else None}

        return {
            "days": days,
            "to": self.calendar[last].strftime("%Y-%m-%d"),
            "summary": {str(n): span(n) for n in SCOREBOARD_SPANS},
            "briefings": briefings,
            "notes": [
                "Each return runs from the closing price on the briefing day to the latest close, so the newest briefings have had "
                "only a day or two to move. SPY and the average stock are measured over exactly the same days.",
                "A few days or weeks are mostly noise: a good or bad stretch here says little about the rules. The long track "
                "record below, over hundreds of briefings, is the better guide.",
                "A signal stays fresh for 5 trading days, so the same stock can be on several briefings in a row. It is counted "
                "once for each briefing it was on.",
                "These past briefings were rebuilt from prices alone, with nothing known after their day. Earnings dates are not "
                "available for past days, so they follow the rules without the earnings penalty and can differ slightly from the "
                "briefing that was shown on that day.",
            ],
        }


# ----------------------------------------------------------------------------- wording

def _verdict(b: dict, n_dates: int) -> dict:
    """One honest sentence about the 1-month results of the replayed picks."""
    if not b["n"]:
        return {"kind": "na", "text": "No replayed pick has a finished 1-month result yet."}
    diff = b["avg"] - b["base_avg"]
    nums = (f"One month later the average pick had moved {signed(b['avg'])} and {b['win']:.0f}% of the picks were higher. "
            f"The average stock over the same days moved {signed(b['base_avg'])}, with {b['base_win']:.0f}% higher. "
            f"SPY moved {signed(b['spy_avg'])}.")
    if diff >= 0.3 and (b["dates_beat_base"] or 0) >= 52:
        kind = "better"
        tail = ("So far the picks have done somewhat better than the average stock. The gap is small, it comes from the past, "
                "and it may not last.")
    elif diff <= -0.3 or (b["dates_beat_base"] or 0) < 45:
        kind = "worse"
        tail = ("In plain words: the picks have NOT beaten the average stock; they did slightly worse. Treat this list as a way "
                "to find charts worth studying, not as a way to beat the market.")
    else:
        kind = "same"
        tail = ("In plain words: the picks did about the same as the average stock, so the rules have shown no real edge. "
                "Treat this list as a way to find charts worth studying, not as a way to beat the market.")
    beat = f" The picks beat the average stock in {b['dates_beat_base']:.0f}% of the {b['dates']} replayed briefings." if b["dates_beat_base"] is not None else ""
    return {"kind": kind, "text": f"{nums}{beat} {tail}"}


def _track(sym: str, sig: str, e: dict) -> dict:
    out = {"source": e["source"], "signal": sig, "h": H_EDGE, "n": e["n"], "stock_n": e["stock_n"],
           "win": pct(e["win"]), "avg": pct(e["avg"]), "base_win": pct(e["base_win"]), "base_avg": pct(e["base_avg"])}
    if not e["n"]:
        out["text"] = f"There is no finished history of {PHRASE[sig]} to compare with yet."
        return out
    vs = f"vs {e['base_win']:.0f}% on [[baseline|a random day]] (average move {signed(e['avg'])} vs {signed(e['base_avg'])})"
    if e["source"] == "stock":
        out["text"] = (f"After {PHRASE[sig]}, {sym} was higher 1 month later in {e['win']:.0f}% of {e['n']} cases, {vs}.")
    else:
        own = "has no finished cases of its own" if e["stock_n"] == 0 else f"has only {plural(e['stock_n'], 'finished case')} of its own, too few to judge"
        out["text"] = (f"{sym} {own}, so this is the record of all S&P 500 stocks: after {PHRASE[sig]}, a stock was higher "
                       f"1 month later in {e['win']:.0f}% of {e['n']:,} cases, {vs}.")
    return out


def _edge_word(c: dict) -> str:
    if c["d_win"] is None:
        return "has no track record yet"
    if c["d_win"] > 0 and c["d_avg"] > 0:
        return "has beaten a random day in the past"
    if c["d_win"] < 0 and c["d_avg"] < 0:
        return "has done worse than a random day in the past"
    return "has been about as good as a random day in the past"


def describe(panel: Panel, t: int, c: dict) -> dict:
    """Turn one selected candidate into the published pick (plain words + concrete numbers)."""
    j, d, sig, setup = c["j"], c["days_ago"], c["signal"], c["setup"]
    sym = c["symbol"]
    close, s50, s200 = c["close"], c["sma50"], c["sma200"]
    te = t - d
    when = "on the latest trading day" if d == 0 else f"on {short_date(panel.calendar[te])} ({plural(d, 'trading day')} ago)"
    ev_close = float(panel.c[te, j])
    hi60, lo20 = float(panel.hi60[t, j]), float(panel.lo20[t, j])
    old_high = float(panel.hi52[te, j]) if setup == "breakout" else None
    A50 = f"[[50-day-average|50-day average]] ({money(s50)})"
    A200 = f"[[200-day-average|200-day average]] ({money(s200)})"
    why, watch, risks = [], [], []

    if setup == "breakout":
        headline = f"Closed at a new 1-year high {when}"
        why.append(f"It closed at {money(ev_close)} {when}, above its previous [[52-week-high|52-week high]] of {money(old_high)}. "
                   f"That is a [[breakout|breakout]]; the price is now {money(close)}.")
        watch.append(f"The price stays above the old high of {money(old_high)}. Old [[resistance|resistance]] often turns into [[support|support]].")
        watch.append(f"It keeps closing at new highs above {money(max(close, ev_close))} without a sharp reversal on heavy [[volume|volume]].")
        watch.append(f"If it dips, it holds above its {A50}.")
        risks.append(f"Failed breakout: if the price falls back below {money(old_high)}, the move has not held, and buyers at the high are sitting on losses.")
    elif setup == "pullback":
        headline = f"Dipped below its 50-day average and climbed back above it {when}"
        why.append(f"It closed back above its {A50} {when} after a dip below it. That is a [[pullback|pullback]] bounce; the price is now {money(close)}.")
        watch.append(f"The price stays above its {A50}.")
        if hi60 > close * 1.002:
            watch.append(f"It climbs back above its recent high of {money(hi60)}. That would show the [[uptrend|uptrend]] has resumed.")
        watch.append(f"It does not close below the recent low of {money(lo20)}.")
        risks.append(f"The bounce can fail: a close back below the 50-day average ({money(s50)}) would mean the dip is not over.")
    elif setup == "trend_turn":
        if sig == "golden_cross":
            headline = f"Its 50-day average crossed above the 200-day average {when}"
            why.append(f"A [[golden-cross|golden cross]] happened {when}: the {A50} moved above the {A200}. The last few months have been stronger than the last year.")
        elif sig == "cross_above_200":
            headline = f"Closed back above its 200-day average {when}"
            why.append(f"It closed at {money(ev_close)} {when}, back above its {A200}, the most-watched line between a long-term [[uptrend|uptrend]] and [[downtrend|downtrend]].")
        else:
            headline = f"Momentum turned up {when} while the price is back above both averages"
            why.append(f"A bullish [[macd|MACD]] cross fired {when}: short-term [[momentum|momentum]] turned up. The price ({money(close)}) is above both its {A50} and its {A200}, and the 50-day average is rising.")
        watch.append(f"The price stays above its {A200}.")
        if s50 < s200:
            watch.append(f"The 50-day average ({money(s50)}) rises above the 200-day average ({money(s200)}). That would be a [[golden-cross|golden cross]].")
        else:
            watch.append(f"It also holds above its {A50}.")
        if hi60 > close * 1.002:
            watch.append(f"It breaks above its recent high of {money(hi60)}.")
        risks.append(f"Early turns often fail: many stocks cross these lines several times before a real trend starts. A close back below {money(s200)} would cancel the idea.")
    else:  # oversold
        headline = f"Sold off into oversold territory {when}, while the long-term trend is still up"
        rsi_now = f"{c['rsi']:.0f}" if c["rsi"] is not None else "–"
        why.append(f"[[rsi|RSI]] fell below 30 {when}, which is called [[oversold|oversold]]: the stock dropped fast. RSI is {rsi_now} now and the price is {money(close)}.")
        why.append(f"The long-term trend is still up: the 50-day average ({money(s50)}) is above the 200-day average ({money(s200)}), and the price has not closed below the 200-day average.")
        watch.append(f"RSI climbs back above 30 and the price stops making new lows below {money(lo20)}.")
        watch.append(f"The price holds above its {A200}.")
        watch.append(f"A close back above its {A50} would show that buyers have returned.")
        risks.append("Higher risk: a falling stock can keep falling, and oversold can stay oversold. Something may have changed for the company, so check the news first.")

    # shared "why" bullets (kept to 4 in total)
    if setup != "oversold":
        if c["trend"] == "up":
            why.append(f"It is in an [[uptrend|uptrend]]: the price ({money(close)}) is above its {A50}, which is above its {A200}.")
        elif setup == "trend_turn" and sig != "macd_bull_cross":
            why.append(f"The price ({money(close)}) is above both its {A50} and its {A200}.")
    if c["score"] is not None:
        rs = c["rs3m"]
        rs_txt = "" if rs is None else (f" Over the last 3 months it {'beat' if rs > 0 else 'trailed'} the S&P 500 by "
                                        f"{abs(rs):.1f} percentage points ([[relative-strength|relative strength]]).")
        tone = "among the strongest in the index" if c["score"] >= 80 else "stronger than most" if c["score"] >= 60 else \
            "middle of the pack" if c["score"] >= 40 else "weaker than most"
        why.append(f"[[momentum-score|Momentum score]] {c['score']} out of 100 ({tone}).{rs_txt}")
    if c["vol_ok"] and c["vol_day"] is not None and c["vol_day"] >= 1.5:
        why.append(f"[[volume|Volume]] on the signal day was {c['vol_day']:.1f} times normal, a sign that large investors took part.")
    elif c["sector_above50"] is not None and c["sector_above50"] >= 60:
        why.append(f"Its [[sector|sector]] is healthy: {c['sector_above50']:.0f}% of {c['sector']} stocks are above their 50-day average.")
    if len(why) < 2:
        why.append(f"The price is {money(close)}; its 50-day average is {money(s50)} and its 200-day average is {money(s200)}.")
    why = why[:4]
    watch = watch[:3]

    # risks: the setup's own risk first, then the most relevant specific ones (max 3)
    extra = []
    if c["rsi"] is not None and c["rsi"] > 70:
        extra.append(f"It has already run a lot: [[rsi|RSI]] is {c['rsi']:.0f} ([[overbought|overbought]] above 70), so a pause or dip would be normal.")
    elif c["ext50"] > 8:
        extra.append(f"The price is {c['ext50']:.0f}% above its 50-day average, which is stretched. Stocks often drift back toward that average.")
    if c["d_win"] is not None and c["d_win"] < 0 and c["d_avg"] < 0:
        who = sym if c["edge"]["source"] == "stock" else "S&P 500 stocks"
        if c["d_win"] <= -3 or c["d_avg"] <= -0.5:
            extra.append(f"History is not on its side: for {who} this signal was followed by a weaker month than a random day (see the track record below).")
        else:
            extra.append(f"History gives no tailwind: for {who} this signal has been no better than a random day (see the track record below).")
    if c["sector_above50"] is not None and c["sector_above50"] < 40:
        extra.append(f"Its sector is weak: only {c['sector_above50']:.0f}% of {c['sector']} stocks are above their 50-day average.")
    if c["edge"]["source"] == "pooled" and len(extra) < 2:
        extra.append(f"Thin history: {sym} has only {plural(c['edge']['stock_n'], 'finished case')} of this signal, so nobody knows how it usually behaves afterwards.")
    earn = c.get("earnings")
    if earn is not None and earn["days"] <= SOON_DAYS:
        risks.append(f"Reports [[earnings|earnings]] on {weekday_date(earn['date'])}{EARNINGS_HOUR[earn['hour']]}: stocks often move "
                     "sharply on earnings, in either direction, and the report can cancel a chart setup overnight.")
    risks = (risks + extra)[:3]

    level_label = next(lbl for lid, lbl, _ in LEVELS if lid == c["level"])
    return {
        "symbol": sym, "name": panel.names[j], "sector": c["sector"],
        "setup": setup, "setup_label": SETUP_BY_ID[setup]["label"], "risk": SETUP_BY_ID[setup]["risk"],
        "signal": sig, "days_ago": d,
        "evidence": {"level": c["level"], "label": level_label, "points": c["points"],
                     "factors": [{"label": lbl, "points": pts} for lbl, pts in c["factors"]]},
        "headline": headline, "why": why, "watch": watch, "risks": risks,
        "track": _track(sym, sig, c["edge"]),
        "close": price(close), "sma50": price(s50), "sma200": price(s200), "rsi14": pct(c["rsi"]),
        "score": c["score"], "rs3m": pct(c["rs3m"]),
        "earnings": None if earn is None else {"date": earn["date"], "hour": earn["hour"]},
    }


def _join(items: list[str]) -> str:
    return items[0] if len(items) == 1 else ", ".join(items[:-1]) + " and " + items[-1]


def intro_text(picks: list[dict], n_candidates: int, n_qualified: int, breadth50: float | None, n_earnings_soon: int = 0) -> str:
    if not n_candidates:
        first = "The latest scan found no S&P 500 stock with a fresh bullish setup, so there is nothing to put on the list."
    elif not picks:
        first = (f"The latest scan found {plural(n_candidates, 'stock')} with a fresh bullish setup, but none had enough evidence "
                 "behind it to be worth your attention. An empty list is a normal result, not an error.")
    else:
        first = (f"The latest scan found {plural(n_candidates, 'stock')} with a fresh bullish setup, and "
                 f"{n_qualified} of them had enough evidence to clear the bar.")
        if len(picks) < n_qualified:
            first += f" The list shows the best {len(picks)}, with no more than {MAX_PER_SECTOR} from one sector."
        if len(picks) < 5:
            first += " That is a short list: few setups were good enough, and it is not padded with weaker ones."
        by_setup: dict[str, int] = {}
        by_sector: dict[str, int] = {}
        for p in picks:
            by_setup[p["setup_label"]] = by_setup.get(p["setup_label"], 0) + 1
            by_sector[p["sector"]] = by_sector.get(p["sector"], 0) + 1
        top = sorted(by_setup.items(), key=lambda kv: -kv[1])
        if len(top) == 1:
            first += f" {'All are' if len(picks) > 1 else 'It is'} of the type \"{top[0][0]}\"."
        else:
            first += f" The most common type is \"{top[0][0]}\" ({top[0][1]} of {len(picks)})."
        multi = [s for s, n in sorted(by_sector.items(), key=lambda kv: (-kv[1], kv[0])) if n > 1]
        if multi:
            first += f" {_join(multi)} {'shows' if len(multi) == 1 else 'show'} up more than once."
        elif len(picks) > 1:
            first += f" They are spread over {len(by_sector)} different sectors."
        if n_earnings_soon:
            first += (f" {n_earnings_soon} of them {'reports' if n_earnings_soon == 1 else 'report'} [[earnings|earnings]] within "
                      f"the next {SOON_DAYS} days, which is flagged on the card.")
    if breadth50 is None or np.isnan(breadth50):
        return first
    b = f"{breadth50:.0f}%"
    lead = "Market context ([[breadth|breadth]]): "
    if breadth50 < 40:
        ctx = (f"only {b} of S&P 500 stocks are above their [[50-day-average|50-day average]]. Most stocks are falling, and bullish "
               "setups fail more often in a weak market, so be pickier than usual.")
    elif breadth50 < 50:
        ctx = (f"only {b} of S&P 500 stocks are above their [[50-day-average|50-day average]], a soft market, so be a little pickier than usual.")
    elif breadth50 < 65:
        ctx = f"{b} of S&P 500 stocks are above their [[50-day-average|50-day average]], a reasonably healthy backdrop."
    else:
        ctx = (f"{b} of S&P 500 stocks are above their [[50-day-average|50-day average]], a broad advance. That helps bullish setups, "
               "but when almost everything is rising, a rising stock is less special.")
    return f"{first} {lead}{ctx}"


# ----------------------------------------------------------------------------- entry point

def build_companion(universe: list[dict], analyses: dict[str, dict], calendar: pd.DatetimeIndex,
                    breadth50: float | None = None, warmup: int = REPLAY_WARMUP, earnings: dict | None = None) -> dict:
    """The content of data/companion.json. `breadth50` is market.json's breadth.pct_above_50;
    `earnings` is the content of data/earnings.json (None when there is no earnings calendar)."""
    panel = Panel(universe, analyses, calendar)
    t = panel.T - 1
    as_of = calendar[-1].strftime("%Y-%m-%d")
    earn_map = upcoming(earnings, as_of, BADGE_DAYS) if earnings else None
    chosen, n_cand, n_qual = panel.select(t, earn_map) if panel.N else ([], 0, 0)
    picks = [describe(panel, t, c) for c in chosen]
    n_soon = sum(1 for c in chosen if c["earnings"] is not None and c["earnings"]["days"] <= SOON_DAYS)
    if breadth50 is None and panel.N:
        breadth50 = float(panel.breadth50[t])
    track = panel.replay(warmup) if panel.N else None
    return {
        "as_of": as_of,
        "rules_version": RULES_VERSION,
        "earnings_checked": earnings is not None,
        "intro": intro_text(picks, n_cand, n_qual, breadth50, n_soon),
        "candidates": n_cand,
        "qualified": n_qual,
        "picks": picks,
        "rules": {"setups": SETUPS, "ranking": RANKING, "limits": LIMITS},
        "recent": panel.scoreboard() if panel.N else None,
        "track_record": track,
        "track_record_note": None if track else
        "There is not enough price history in this build to replay past briefings, so no track record is shown.",
    }
