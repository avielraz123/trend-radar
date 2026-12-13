"""Trend Radar data build. Writes the files described in docs/data-format.md.

Run from the project root:

    python -m pipeline.build                      # full build (S&P 500 + ETFs) into data/
    python -m pipeline.build --use-cache          # reuse downloaded prices (pipeline/.cache/)
    python -m pipeline.build --symbols AAPL,MSFT  # quick small build (SPY is always added)
    python -m pipeline.build --out some/folder    # other output folder

Then validate with:  python -m pipeline.check_data data
"""
from __future__ import annotations

import argparse
import sys
import time
from datetime import datetime, timezone
from pathlib import Path

import numpy as np
import pandas as pd

from . import earnings as earnings_mod
from . import indicators as ind_mod
from .companion import build_companion
from .download import drop_unfinished_session, get_prices
from .indicators import HORIZONS, SIGNAL_IDS
from .jsonio import float_list, pct, price, round_prices, write_json
from .universe import INDEX_ETFS, SECTOR_ETFS, build_universe

SCHEMA_VERSION = 1
SOURCE = "Yahoo Finance (via yfinance), end-of-day"
CHG_WINDOWS = {"chg1d": 1, "chg5d": 5, "chg1m": 21, "chg3m": 63, "chg6m": 126, "chg1y": 252}
RECENT_DAYS = 5      # snapshot "signals": last 5 trading days (days_ago 0..4)
STALE_DAYS = 5       # a symbol whose last bar is older than this many sessions is treated as failed
BREADTH_DAYS = 252
SPARK_DAYS = 60
TOP_N = 10


def dstr(ts) -> str:
    return pd.Timestamp(ts).strftime("%Y-%m-%d")


# ----------------------------------------------------------------------------- per symbol

def prepare_bars(df: pd.DataFrame) -> pd.DataFrame:
    """Round prices as they are published, so every number in the output can be
    reproduced from the bars in stocks/<SYMBOL>.json."""
    out = df.copy()
    for col in ("o", "h", "l", "c"):
        out[col] = round_prices(out[col].to_numpy())
    return out


def analyze(df: pd.DataFrame, spy_close: pd.Series | None) -> dict:
    """All per-symbol series: indicators, events, forward returns, stats, baseline."""
    ind = ind_mod.compute_indicators(df)
    events = ind_mod.events_frame(ind)
    fwd = ind_mod.forward_returns(df["c"])
    bench = None if spy_close is None else ind_mod.benchmark_forward_returns(spy_close, df.index)
    return {
        "df": df,
        "ind": ind,
        "events": events,
        "fwd": fwd,
        "bench": bench,
        "stats": ind_mod.event_stats(events, fwd, bench),
        "baseline": ind_mod.baseline(fwd),
    }


def round_stats(stats: dict) -> dict:
    return {
        sig: {
            h: {"n": s["n"], "avg": pct(s["avg"]), "med": pct(s["med"]), "win": pct(s["win"]), "xs": pct(s["xs"])}
            for h, s in per_h.items()
        }
        for sig, per_h in stats.items()
    }


def round_baseline(base: dict) -> dict:
    return {h: {"avg": pct(b["avg"]), "win": pct(b["win"])} for h, b in base.items()}


def event_list(a: dict) -> list[dict]:
    """Every event of every signal, oldest first (ties: contract signal order)."""
    ev = a["events"].to_numpy()
    rows, cols = np.nonzero(ev)  # row-major: sorted by date, then by signal order
    if rows.size == 0:
        return []
    dates = a["df"].index.strftime("%Y-%m-%d").to_numpy()
    close = a["df"]["c"].to_numpy()
    fwd = {h: a["fwd"][h].to_numpy() for h in HORIZONS}
    return [
        {
            "s": SIGNAL_IDS[j],
            "d": dates[i],
            "p": price(close[i]),
            **{f"r{h}": pct(fwd[h][i]) for h in HORIZONS},
        }
        for i, j in zip(rows.tolist(), cols.tolist())
    ]


def stock_file(entry: dict, a: dict) -> dict:
    df = a["df"]
    return {
        "symbol": entry["symbol"],
        "name": entry["name"],
        "type": entry["type"],
        "sector": entry["sector"],
        "industry": entry["industry"],
        "bars": {
            "d": df.index.strftime("%Y-%m-%d").tolist(),
            "o": float_list(df["o"], None),
            "h": float_list(df["h"], None),
            "l": float_list(df["l"], None),
            "c": float_list(df["c"], None),
            "v": [int(v) for v in df["v"].tolist()],
        },
        "events": event_list(a),
        "stats": round_stats(a["stats"]),
        "baseline": round_baseline(a["baseline"]),
    }


def change_fields(close: pd.Series, as_of: pd.Timestamp) -> dict:
    """Raw (unrounded) % changes over the contract's windows + ytd."""
    c = close.to_numpy()
    out = {k: ((c[-1] / c[-1 - n] - 1.0) * 100.0 if len(c) > n else None) for k, n in CHG_WINDOWS.items()}
    prev_year = close[close.index.year == as_of.year - 1]
    out["ytd"] = (c[-1] / prev_year.iloc[-1] - 1.0) * 100.0 if len(prev_year) else None
    return out


def snapshot_row(entry: dict, a: dict, calendar: pd.DatetimeIndex, as_of: pd.Timestamp) -> dict:
    """Raw (unrounded) snapshot row; rounding happens after score / rs3m are added."""
    df, ind = a["df"], a["ind"]
    last = ind.iloc[-1]
    close = float(last["c"])
    nz = lambda x: None if pd.isna(x) else float(x)  # noqa: E731
    s50, s200, hi, lo = nz(last["sma50"]), nz(last["sma200"]), nz(last["hi52"]), nz(last["lo52"])

    trend = "mixed"
    if s50 is not None and s200 is not None:
        if close > s50 > s200:
            trend = "up"
        elif close < s50 < s200:
            trend = "down"

    # Signals of the last 5 trading days of the market calendar, newest first.
    recent = []
    first_recent = calendar[-RECENT_DAYS] if len(calendar) >= RECENT_DAYS else calendar[0]
    ev = a["events"]
    tail = ev[ev.index >= first_recent]
    for ts, flags in zip(tail.index, tail.to_numpy()):
        days_ago = int((calendar > ts).sum())
        recent += [(days_ago, j) for j in np.nonzero(flags)[0].tolist()]
    recent.sort()

    row = {"symbol": entry["symbol"], "close": close}
    row.update(change_fields(df["c"], as_of))
    row.update(
        {
            "rsi14": nz(last["rsi14"]),
            "sma50": s50,
            "sma200": s200,
            # Distance from the 52-week extreme. On a day that sets a new extreme the close
            # itself is the extreme, so the value is 0 (never above the high / below the low).
            "pct_from_52w_high": None if hi is None else (close / max(hi, close) - 1.0) * 100.0,
            "pct_from_52w_low": None if lo is None else (close / min(lo, close) - 1.0) * 100.0,
            "vol_ratio": nz(last["vol_ratio"]),
            "trend": trend,
            "score": None,
            "rs3m": None,
            "signals": [{"id": SIGNAL_IDS[j], "days_ago": d} for d, j in recent],
            # private helpers (removed before writing)
            "_dist200": None if s200 is None else (close / s200 - 1.0) * 100.0,
            "_new_high": hi is not None and close > hi,
            "_new_low": lo is not None and close < lo,
            "_current": df.index[-1] == as_of,
        }
    )
    return row


def add_scores(rows: dict[str, dict], stock_syms: list[str]) -> None:
    """score: mean percentile rank (stocks only) of chg3m, chg6m, chg1y, % above SMA200."""
    if not stock_syms:
        return
    fields = ["chg3m", "chg6m", "chg1y", "_dist200"]
    frame = pd.DataFrame(
        {f: [rows[s][f] for s in stock_syms] for f in fields}, index=stock_syms, dtype=float
    )
    counts = frame.notna().sum()
    ranks = (frame.rank(method="average") - 1.0) / (counts - 1.0).where(counts > 1)  # 0 = worst, 1 = best
    mean = ranks.mean(axis=1, skipna=True)
    for sym, val in mean.items():
        rows[sym]["score"] = None if pd.isna(val) else int(round(float(val) * 100.0))


SNAP_PCT = ["chg1d", "chg5d", "chg1m", "chg3m", "chg6m", "chg1y", "ytd", "rsi14",
            "pct_from_52w_high", "pct_from_52w_low", "vol_ratio", "rs3m"]


def public_row(row: dict) -> dict:
    out = {k: v for k, v in row.items() if not k.startswith("_")}
    out["close"] = price(out["close"])
    out["sma50"] = price(out["sma50"])
    out["sma200"] = price(out["sma200"])
    for k in SNAP_PCT:
        out[k] = pct(out[k])
    return out


# ----------------------------------------------------------------------------- market-wide

def pooled_stats(analyses: dict[str, dict], stock_syms: list[str]) -> tuple[dict, dict]:
    """Pooled over all stocks (not ETFs): baseline over all stock-days, stats over all events."""
    base = {}
    for h in HORIZONS:
        parts = [analyses[s]["fwd"][h].to_numpy() for s in stock_syms]
        v = np.concatenate(parts) if parts else np.array([])
        v = v[~np.isnan(v)]
        base[str(h)] = (
            {"avg": pct(v.mean()), "win": pct((v > 0).mean() * 100.0)} if v.size else {"avg": None, "win": None}
        )
    signals = {}
    for j, sig in enumerate(SIGNAL_IDS):
        per_h = {}
        for h in HORIZONS:
            f_parts, b_parts = [], []
            for s in stock_syms:
                a = analyses[s]
                mask = a["events"].iloc[:, j].to_numpy()
                if mask.any():
                    f_parts.append(a["fwd"][h].to_numpy()[mask])
                    b_parts.append(a["bench"][h].to_numpy()[mask])
            if f_parts:
                per_h[str(h)] = ind_mod.summarize(np.concatenate(f_parts), np.concatenate(b_parts))
            else:
                per_h[str(h)] = {"n": 0, "avg": None, "med": None, "win": None, "xs": None}
        signals[sig] = per_h
    return base, round_stats(signals)


def pct_true(flags: list[bool | None]) -> float | None:
    vals = [f for f in flags if f is not None]
    return pct(100.0 * sum(vals) / len(vals)) if vals else None


def above(row: dict, key: str) -> bool | None:
    return None if row[key] is None else row["close"] > row[key]


def build_market(universe, rows, analyses, calendar, as_of) -> dict:
    stocks = [e for e in universe if e["type"] == "stock"]
    stock_syms = [e["symbol"] for e in stocks]
    names = {e["symbol"]: e["name"] for e in universe}

    indices = []
    for sym, short, _ in INDEX_ETFS:
        if sym not in rows:
            continue
        r = rows[sym]
        indices.append(
            {
                "symbol": sym, "name": short, "close": price(r["close"]),
                **{k: pct(r[k]) for k in ("chg1d", "chg5d", "chg1m", "chg3m", "chg1y", "ytd")},
                "spark": float_list(analyses[sym]["df"]["c"].to_numpy()[-SPARK_DAYS:], None),
            }
        )

    sectors = []
    for sym, sector in SECTOR_ETFS:
        if sym not in rows:
            continue
        r = rows[sym]
        members = [rows[e["symbol"]] for e in stocks if e["sector"] == sector]
        day = [m["chg1d"] for m in members if m["chg1d"] is not None and m["_current"]]
        sectors.append(
            {
                "etf": sym, "sector": sector, "close": price(r["close"]),
                **{k: pct(r[k]) for k in ("chg1d", "chg5d", "chg1m", "chg3m", "ytd")},
                "stocks": len(members),
                "pct_above_50": pct_true([above(m, "sma50") for m in members]),
                "pct_above_200": pct_true([above(m, "sma200") for m in members]),
                "avg_chg1d": pct(float(np.mean(day))) if day else None,
            }
        )

    srows = [rows[s] for s in stock_syms]
    today = [r for r in srows if r["_current"] and r["chg1d"] is not None]

    # Breadth history: % of stocks above their SMA50 / SMA200 on each of the last 252 sessions.
    window = calendar[-BREADTH_DAYS:]
    hist = {"d": [dstr(d) for d in window], "pct_above_50": [], "pct_above_200": []}
    if stock_syms:
        tail = {s: analyses[s]["ind"].loc[analyses[s]["ind"].index >= window[0], ["c", "sma50", "sma200"]] for s in stock_syms}
        close = pd.DataFrame({s: t["c"] for s, t in tail.items()}).reindex(window)
        for key, col in (("pct_above_50", "sma50"), ("pct_above_200", "sma200")):
            avg = pd.DataFrame({s: t[col] for s, t in tail.items()}).reindex(window)
            valid = (close.notna() & avg.notna()).sum(axis=1)
            share = (close > avg).sum(axis=1) / valid.where(valid > 0) * 100.0
            hist[key] = float_list(share.to_numpy(), 2)
    else:
        hist["pct_above_50"] = [None] * len(window)
        hist["pct_above_200"] = [None] * len(window)

    def mover(r):
        return {"symbol": r["symbol"], "name": names[r["symbol"]], "close": price(r["close"]),
                "chg1d": pct(r["chg1d"]), "vol_ratio": pct(r["vol_ratio"])}

    with_vol = [r for r in today if r["vol_ratio"] is not None]
    return {
        "as_of": dstr(as_of),
        "indices": indices,
        "sectors": sectors,
        "breadth": {
            "advancers": sum(r["chg1d"] > 0 for r in today),
            "decliners": sum(r["chg1d"] < 0 for r in today),
            "unchanged": sum(r["chg1d"] == 0 for r in today),
            "pct_above_50": pct_true([above(r, "sma50") for r in srows]),
            "pct_above_200": pct_true([above(r, "sma200") for r in srows]),
            "new_highs": sum(r["_new_high"] and r["_current"] for r in srows),
            "new_lows": sum(r["_new_low"] and r["_current"] for r in srows),
            "history": hist,
        },
        "movers": {
            "gainers": [mover(r) for r in sorted(today, key=lambda r: -r["chg1d"])[:TOP_N]],
            "losers": [mover(r) for r in sorted(today, key=lambda r: r["chg1d"])[:TOP_N]],
            "volume": [mover(r) for r in sorted(with_vol, key=lambda r: -r["vol_ratio"])[:TOP_N]],
        },
    }


# ----------------------------------------------------------------------------- main build

def build(frames: dict[str, pd.DataFrame], universe: list[dict], out: Path,
          failed: list[str] | None = None, generated_at: datetime | None = None, log=print,
          earnings_raw: list[dict] | None = None) -> dict:
    """Compute everything from price frames (columns o,h,l,c,v) and write the output files.
    Returns a small summary dict. Symbols without usable data are added to failed_symbols.
    `earnings_raw`: rows of Finnhub's earnings calendar (pipeline.earnings), or None when there is
    none: then no earnings.json is written and the companion ignores earnings."""
    failed = list(failed or [])
    if "SPY" not in frames:
        raise RuntimeError("SPY has no data: cannot build (it is the market calendar and benchmark)")

    spy = prepare_bars(frames["SPY"])
    calendar = spy.index
    as_of = calendar[-1]
    stale_before = calendar[-min(STALE_DAYS + 1, len(calendar))]

    analyses: dict[str, dict] = {}
    kept: list[dict] = []
    for entry in universe:
        sym = entry["symbol"]
        df = frames.get(sym)
        if df is not None:
            df = df[df.index <= as_of]
        if df is None or len(df) < 2 or df.index[-1] < stale_before:
            if sym not in failed:
                failed.append(sym)
            continue
        bars = spy if sym == "SPY" else prepare_bars(df)
        analyses[sym] = analyze(bars, None if sym == "SPY" else spy["c"])
        kept.append(entry)
    universe = kept
    stock_syms = [e["symbol"] for e in universe if e["type"] == "stock"]

    # snapshot
    rows = {e["symbol"]: snapshot_row(e, analyses[e["symbol"]], calendar, as_of) for e in universe}
    add_scores(rows, stock_syms)
    spy_3m = rows["SPY"]["chg3m"]
    for r in rows.values():
        r["rs3m"] = None if r["chg3m"] is None or spy_3m is None else r["chg3m"] - spy_3m

    market = build_market(universe, rows, analyses, calendar, as_of)
    base, pooled = pooled_stats(analyses, stock_syms)
    recent_count = {sig: 0 for sig in SIGNAL_IDS}
    for s in stock_syms:
        for sig in {x["id"] for x in rows[s]["signals"]}:
            recent_count[sig] += 1

    history_start = dstr(min(a["df"].index[0] for a in analyses.values()))
    generated_at = generated_at or datetime.now(timezone.utc)
    earnings = None if earnings_raw is None else earnings_mod.make_doc(earnings_raw, universe, dstr(as_of), generated_at)

    t_comp = time.time()
    companion = build_companion(universe, analyses, calendar, market["breadth"]["pct_above_50"], earnings=earnings)
    companion_secs = time.time() - t_comp

    out.mkdir(parents=True, exist_ok=True)
    stocks_dir = out / "stocks"
    stocks_dir.mkdir(exist_ok=True)
    wanted = {f"{e['symbol']}.json" for e in universe}
    for old in stocks_dir.glob("*.json"):  # symbols that left the universe
        if old.name not in wanted:
            old.unlink()

    size = 0
    for e in universe:
        size += write_json(stocks_dir / f"{e['symbol']}.json", stock_file(e, analyses[e["symbol"]]))
    size += write_json(out / "universe.json", universe)
    size += write_json(out / "snapshot.json", {"as_of": dstr(as_of), "rows": [public_row(rows[e["symbol"]]) for e in universe]})
    size += write_json(out / "market.json", market)
    size += write_json(
        out / "signal-stats.json",
        {"as_of": dstr(as_of), "history_start": history_start, "baseline": base, "signals": pooled,
         "recent_count": recent_count},
    )
    size += write_json(out / "companion.json", companion)
    if earnings is not None:
        size += write_json(out / "earnings.json", earnings)
    else:  # never leave a calendar of an older build behind
        (out / "earnings.json").unlink(missing_ok=True)
    meta = {
        "schema_version": SCHEMA_VERSION,
        "generated_at": generated_at.astimezone(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "as_of": dstr(as_of),
        "history_start": history_start,
        "source": SOURCE,
        "universe_count": len(universe),
        "signal_ids": SIGNAL_IDS,
        "failed_symbols": sorted(failed),
    }
    size += write_json(out / "meta.json", meta, pretty=True)  # written last: marks a complete build
    return {"meta": meta, "bytes": size, "stocks": len(stock_syms), "etfs": len(universe) - len(stock_syms),
            "baseline": base, "companion": companion, "companion_secs": companion_secs, "earnings": earnings}


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description="Build the Trend Radar data files.")
    ap.add_argument("--symbols", help="comma-separated symbols for a quick small build (SPY always included)")
    ap.add_argument("--out", default="data", help="output folder (default: data/)")
    ap.add_argument("--use-cache", action="store_true", help="reuse prices cached in pipeline/.cache/")
    ap.add_argument("--years", type=int, default=10, help="years of history (default 10)")
    ap.add_argument("--max-failed-pct", type=float, default=10.0,
                    help="abort when more than this %% of symbols have no data (default 10)")
    args = ap.parse_args(argv)
    t0 = time.time()

    print("[1/3] universe")
    only = args.symbols.split(",") if args.symbols else None
    universe, source = build_universe(only)
    symbols = [e["symbol"] for e in universe]
    print(f"  {len(symbols)} symbols (S&P list from {source})")

    print("[2/3] prices")
    frames = get_prices(symbols, args.years, args.use_cache)
    dropped = drop_unfinished_session(frames)
    if dropped:
        print(f"  market still open: dropped the unfinished {dropped} bar")
    missing = [s for s in symbols if s not in frames]
    if "SPY" not in frames:
        print("ERROR: SPY could not be downloaded; aborting.", file=sys.stderr)
        return 1
    if len(missing) > len(symbols) * args.max_failed_pct / 100.0:
        print(f"ERROR: {len(missing)}/{len(symbols)} symbols failed to download; aborting.", file=sys.stderr)
        return 1

    print("[3/3] compute + write")
    # Optional earnings calendar (needs FINNHUB_KEY). It can never fail the build: no key or a failed request = skipped.
    earnings_raw = earnings_mod.load_from_env(dstr(frames["SPY"].index[-1]))
    res = build(frames, universe, Path(args.out), failed=missing, earnings_raw=earnings_raw)
    meta = res["meta"]
    print("\nDone.")
    print(f"  as_of {meta['as_of']}, history from {meta['history_start']}")
    print(f"  universe: {meta['universe_count']} ({res['stocks']} stocks + {res['etfs']} ETFs)")
    print(f"  failed symbols ({len(meta['failed_symbols'])}): {', '.join(meta['failed_symbols']) or 'none'}")
    print(f"  pooled baseline 20d: {res['baseline']['20']}")
    comp = res["companion"]
    tr = comp["track_record"]
    print(f"  companion: {len(comp['picks'])} picks from {comp['candidates']} setups "
          f"({', '.join(p['symbol'] for p in comp['picks']) or 'none'}); "
          f"replay: {str(tr['picks']) + ' picks on ' + str(tr['dates']) + ' dates' if tr else 'not available'}; "
          f"{res['companion_secs']:.1f}s")
    sb = (comp.get("recent") or {}).get("summary", {})
    for n, b in sb.items():
        if b["picks"]:
            print(f"  scoreboard, last {n} briefings: {b['up']} of {b['picks']} picks up, avg {b['avg']}% "
                  f"(SPY {b['spy_avg']}%, average stock {b['base_avg']}%)")
    earn = res["earnings"]
    if earn is not None:
        soon = [p["symbol"] for p in comp["picks"] if p["earnings"]]
        print(f"  earnings: {len(earn['items'])} reports of {len({i['symbol'] for i in earn['items']})} universe stocks "
              f"from {earn['from']} to {earn['to']}; picks with a report in the next {earnings_mod.BADGE_DAYS} days: {', '.join(soon) or 'none'}")
    print(f"  output: {res['bytes'] / 1e6:.1f} MB in {Path(args.out).resolve()}")
    print(f"  time: {time.time() - t0:.1f}s")
    return 0


if __name__ == "__main__":
    sys.exit(main())
