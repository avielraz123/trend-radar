"""Validate a Trend Radar output folder against docs/data-format.md.

    python -m pipeline.check_data data                 # full build (expects > 450 symbols, all ETFs)
    python -m pipeline.check_data out --partial        # small --symbols build

Exit code 0 = OK, 1 = problems found (they are printed).
"""
from __future__ import annotations

import argparse
import json
import re
import sys
from pathlib import Path

SIGNAL_IDS = [
    "golden_cross", "death_cross", "new_52w_high", "new_52w_low", "rsi_oversold", "rsi_overbought",
    "macd_bull_cross", "macd_bear_cross", "volume_surge_up", "volume_surge_down",
    "cross_above_200", "cross_below_200", "pullback_bounce",
]
HORIZONS = ("5", "20", "60")
INDEX_ETFS = ["SPY", "QQQ", "DIA", "IWM"]
SECTOR_ETFS = ["XLK", "XLF", "XLV", "XLY", "XLP", "XLE", "XLI", "XLB", "XLU", "XLRE", "XLC"]
DATE_RE = re.compile(r"^\d{4}-\d{2}-\d{2}$")
TS_RE = re.compile(r"^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$")
SNAP_KEYS = ["symbol", "close", "chg1d", "chg5d", "chg1m", "chg3m", "chg6m", "chg1y", "ytd", "rsi14", "sma50",
             "sma200", "pct_from_52w_high", "pct_from_52w_low", "vol_ratio", "trend", "score", "rs3m", "signals"]
MAX_ERRORS = 60


class Checker:
    def __init__(self) -> None:
        self.errors: list[str] = []

    def err(self, msg: str) -> None:
        self.errors.append(msg)

    def ok(self, cond: bool, msg: str) -> bool:
        if not cond:
            self.err(msg)
        return bool(cond)

    def load(self, path: Path):
        """Strict JSON: NaN / Infinity are rejected."""
        def bad_constant(name):
            raise ValueError(f"invalid JSON constant {name}")
        if not path.exists():
            self.err(f"missing file: {path}")
            return None
        try:
            return json.loads(path.read_text(encoding="utf-8"), parse_constant=bad_constant)
        except ValueError as exc:
            self.err(f"{path.name}: invalid JSON ({exc})")
            return None

    def keys(self, obj, keys, where: str) -> bool:
        if not isinstance(obj, dict):
            self.err(f"{where}: expected an object")
            return False
        missing = [k for k in keys if k not in obj]
        return self.ok(not missing, f"{where}: missing keys {missing}")

    def num(self, v, where: str, lo=None, hi=None, nullable=True, integer=False) -> None:
        if v is None:
            self.ok(nullable, f"{where}: null not allowed")
            return
        if isinstance(v, bool) or not isinstance(v, (int, float)):
            self.err(f"{where}: not a number ({v!r})")
            return
        if integer and not isinstance(v, int):
            self.err(f"{where}: not an integer ({v!r})")
        if (lo is not None and v < lo) or (hi is not None and v > hi):
            self.err(f"{where}: {v} outside [{lo}, {hi}]")

    def date(self, v, where: str) -> bool:
        return self.ok(isinstance(v, str) and bool(DATE_RE.match(v)), f"{where}: bad date {v!r}")

    def stat(self, s, where: str, with_n: bool) -> None:
        need = ["n", "avg", "med", "win", "xs"] if with_n else ["avg", "win"]
        if not self.keys(s, need, where):
            return
        if with_n:
            self.num(s["n"], f"{where}.n", lo=0, nullable=False, integer=True)
            empty = s["n"] == 0
            for k in ("avg", "med", "win"):
                self.ok((s[k] is None) == empty, f"{where}.{k}: null must match n == 0")
            self.num(s["med"], f"{where}.med", -100, 10000)
            self.num(s["xs"], f"{where}.xs", -10000, 10000)
        self.num(s["avg"], f"{where}.avg", -100, 10000)
        self.num(s["win"], f"{where}.win", 0, 100)


def check(folder: Path, partial: bool = False, min_universe: int = 450) -> list[str]:
    c = Checker()

    # ---- meta
    meta = c.load(folder / "meta.json")
    universe = c.load(folder / "universe.json")
    snapshot = c.load(folder / "snapshot.json")
    market = c.load(folder / "market.json")
    sigstats = c.load(folder / "signal-stats.json")
    if None in (meta, universe, snapshot, market, sigstats):
        return c.errors

    if c.keys(meta, ["schema_version", "generated_at", "as_of", "history_start", "source", "universe_count",
                     "signal_ids", "failed_symbols"], "meta"):
        c.ok(meta["schema_version"] == 1, "meta.schema_version must be 1")
        c.ok(isinstance(meta["generated_at"], str) and bool(TS_RE.match(meta["generated_at"])), "meta.generated_at: bad timestamp")
        c.date(meta["as_of"], "meta.as_of")
        c.date(meta["history_start"], "meta.history_start")
        c.ok(meta["signal_ids"] == SIGNAL_IDS, "meta.signal_ids differ from the contract")
        c.ok(isinstance(meta["failed_symbols"], list), "meta.failed_symbols must be a list")
        c.ok(meta["universe_count"] == len(universe), "meta.universe_count != len(universe)")
        c.ok(meta["history_start"] < meta["as_of"], "meta.history_start must be before as_of")
        if not partial:
            c.ok(meta["universe_count"] > min_universe, f"universe_count {meta['universe_count']} <= {min_universe}")
            c.ok(len(meta["failed_symbols"]) <= 25, f"too many failed symbols: {len(meta['failed_symbols'])}")
    else:
        return c.errors
    as_of = meta["as_of"]

    # ---- universe
    symbols, types = [], {}
    for i, e in enumerate(universe):
        if not c.keys(e, ["symbol", "name", "type", "sector", "industry"], f"universe[{i}]"):
            continue
        symbols.append(e["symbol"])
        types[e["symbol"]] = e["type"]
        c.ok(e["type"] in ("stock", "etf"), f"universe {e['symbol']}: bad type")
        c.ok(isinstance(e["name"], str) and e["name"] != "", f"universe {e['symbol']}: empty name")
        c.ok("-" not in e["symbol"], f"universe {e['symbol']}: symbols must use the dot form")
        if e["type"] == "etf":
            c.ok(e["sector"] is None and e["industry"] is None, f"universe {e['symbol']}: ETF sector/industry must be null")
        elif not partial:
            c.ok(bool(e["sector"]) and bool(e["industry"]), f"universe {e['symbol']}: stock without sector/industry")
    c.ok(len(set(symbols)) == len(symbols), "universe: duplicate symbols")
    c.ok("SPY" in types, "universe: SPY missing")
    c.ok(not (set(meta["failed_symbols"]) & set(symbols)), "failed symbols must not be in the universe")
    stock_syms = {s for s, t in types.items() if t == "stock"}
    if not partial:
        for s in INDEX_ETFS + SECTOR_ETFS:
            c.ok(types.get(s) == "etf", f"universe: ETF {s} missing")

    # ---- snapshot
    c.keys(snapshot, ["as_of", "rows"], "snapshot")
    c.ok(snapshot.get("as_of") == as_of, "snapshot.as_of != meta.as_of")
    rows = snapshot.get("rows") or []
    c.ok([r.get("symbol") for r in rows] == symbols, "snapshot rows must match universe symbols (same order)")
    recent = {s: 0 for s in SIGNAL_IDS}
    snap = {}
    for r in rows:
        w = f"snapshot {r.get('symbol')}"
        if not c.keys(r, SNAP_KEYS, w):
            continue
        snap[r["symbol"]] = r
        c.num(r["close"], f"{w}.close", lo=0.0001, hi=1e6, nullable=False)
        c.num(r["chg1d"], f"{w}.chg1d", -60, 100)
        for k in ("chg5d", "chg1m", "chg3m", "chg6m", "chg1y", "ytd"):
            c.num(r[k], f"{w}.{k}", -99, 3000)
        c.num(r["rsi14"], f"{w}.rsi14", 0, 100)
        c.num(r["sma50"], f"{w}.sma50", lo=0.0001)
        c.num(r["sma200"], f"{w}.sma200", lo=0.0001)
        c.num(r["pct_from_52w_high"], f"{w}.pct_from_52w_high", -100, 0)
        c.num(r["pct_from_52w_low"], f"{w}.pct_from_52w_low", 0, 5000)
        c.num(r["vol_ratio"], f"{w}.vol_ratio", 0, 500)
        c.num(r["rs3m"], f"{w}.rs3m", -500, 3000)
        c.ok(r["trend"] in ("up", "down", "mixed"), f"{w}.trend: {r['trend']!r}")
        if r["sma50"] is not None and r["sma200"] is not None:
            want = "up" if r["close"] > r["sma50"] > r["sma200"] else "down" if r["close"] < r["sma50"] < r["sma200"] else "mixed"
            c.ok(r["trend"] == want, f"{w}.trend should be {want}")
        if types.get(r["symbol"]) == "etf":
            c.ok(r["score"] is None, f"{w}.score must be null for ETFs")
        else:
            c.num(r["score"], f"{w}.score", 0, 100, integer=True)
        prev = -1
        for s in r["signals"]:
            if not c.keys(s, ["id", "days_ago"], f"{w}.signals"):
                continue
            c.ok(s["id"] in SIGNAL_IDS, f"{w}.signals: unknown id {s['id']!r}")
            c.num(s["days_ago"], f"{w}.signals.days_ago", 0, 4, nullable=False, integer=True)
            c.ok(s["days_ago"] >= prev, f"{w}.signals must be newest first")
            prev = s["days_ago"]
        if r["symbol"] in stock_syms:
            for sid in {s.get("id") for s in r["signals"]}:
                if sid in recent:
                    recent[sid] += 1
    if not partial:
        scores = [r["score"] for r in rows if r.get("score") is not None]
        c.ok(len(scores) > 400 and min(scores) < 10 and max(scores) > 90, "snapshot scores do not span 0-100")
    spy = snap.get("SPY")
    if spy:
        c.ok(spy["chg1y"] is not None and -60 < spy["chg1y"] < 100, f"SPY chg1y not believable: {spy['chg1y']}")
        c.ok(spy["rs3m"] in (0, 0.0), "SPY rs3m must be 0")

    # ---- market
    if c.keys(market, ["as_of", "indices", "sectors", "breadth", "movers"], "market"):
        c.ok(market["as_of"] == as_of, "market.as_of != meta.as_of")
        idx = [x.get("symbol") for x in market["indices"]]
        sec = [x.get("etf") for x in market["sectors"]]
        if partial:
            c.ok(set(idx) <= set(symbols) and set(sec) <= set(symbols), "market: indices/sectors not in universe")
        else:
            c.ok(idx == INDEX_ETFS, f"market.indices must be {INDEX_ETFS}, got {idx}")
            c.ok(sec == SECTOR_ETFS, f"market.sectors must be the 11 sector ETFs in contract order, got {sec}")
        for x in market["indices"]:
            w = f"market.indices {x.get('symbol')}"
            if c.keys(x, ["symbol", "name", "close", "chg1d", "chg5d", "chg1m", "chg3m", "chg1y", "ytd", "spark"], w):
                c.num(x["close"], f"{w}.close", lo=0.0001, nullable=False)
                c.ok(isinstance(x["spark"], list) and 2 <= len(x["spark"]) <= 60, f"{w}.spark length")
                c.ok(all(isinstance(v, (int, float)) for v in x["spark"]), f"{w}.spark has non-numbers")
                if not partial:
                    c.ok(len(x["spark"]) == 60, f"{w}.spark must hold 60 closes")
                c.ok(x["spark"][-1] == x["close"], f"{w}.spark must end at close")
        n_sector_stocks = 0
        for x in market["sectors"]:
            w = f"market.sectors {x.get('etf')}"
            if c.keys(x, ["etf", "sector", "close", "chg1d", "chg5d", "chg1m", "chg3m", "ytd", "stocks",
                          "pct_above_50", "pct_above_200", "avg_chg1d"], w):
                c.num(x["stocks"], f"{w}.stocks", lo=0, nullable=False, integer=True)
                n_sector_stocks += x["stocks"]
                c.num(x["pct_above_50"], f"{w}.pct_above_50", 0, 100)
                c.num(x["pct_above_200"], f"{w}.pct_above_200", 0, 100)
                c.num(x["avg_chg1d"], f"{w}.avg_chg1d", -60, 100)
        if not partial:
            c.ok(n_sector_stocks == len(stock_syms), f"sector member counts ({n_sector_stocks}) != stocks ({len(stock_syms)})")
        b = market["breadth"]
        if c.keys(b, ["advancers", "decliners", "unchanged", "pct_above_50", "pct_above_200", "new_highs",
                      "new_lows", "history"], "market.breadth"):
            for k in ("advancers", "decliners", "unchanged", "new_highs", "new_lows"):
                c.num(b[k], f"breadth.{k}", 0, len(stock_syms), nullable=False, integer=True)
            c.ok(b["advancers"] + b["decliners"] + b["unchanged"] <= len(stock_syms), "breadth counts exceed stocks")
            if not partial:
                c.ok(b["advancers"] + b["decliners"] + b["unchanged"] >= len(stock_syms) - 10, "breadth counts too low")
            c.num(b["pct_above_50"], "breadth.pct_above_50", 0, 100)
            c.num(b["pct_above_200"], "breadth.pct_above_200", 0, 100)
            h = b["history"]
            if c.keys(h, ["d", "pct_above_50", "pct_above_200"], "breadth.history"):
                n = len(h["d"])
                c.ok(len(h["pct_above_50"]) == n and len(h["pct_above_200"]) == n, "breadth.history arrays differ in length")
                c.ok(h["d"] == sorted(set(h["d"])), "breadth.history dates not sorted/unique")
                c.ok(n > 0 and h["d"][-1] == as_of, "breadth.history must end at as_of")
                if not partial:
                    c.ok(n == 252, f"breadth.history must hold 252 days, has {n}")
                for k in ("pct_above_50", "pct_above_200"):
                    for v in h[k]:
                        c.num(v, f"breadth.history.{k}", 0, 100)
        mv = market["movers"]
        if c.keys(mv, ["gainers", "losers", "volume"], "market.movers"):
            for k, field, sign in (("gainers", "chg1d", -1), ("losers", "chg1d", 1), ("volume", "vol_ratio", -1)):
                lst = mv[k]
                c.ok(len(lst) <= 10, f"movers.{k}: more than 10")
                if not partial:
                    c.ok(len(lst) == 10, f"movers.{k}: expected 10 entries")
                for m in lst:
                    if c.keys(m, ["symbol", "name", "close", "chg1d", "vol_ratio"], f"movers.{k}"):
                        c.ok(m["symbol"] in stock_syms, f"movers.{k}: {m['symbol']} is not a stock")
                vals = [m.get(field) for m in lst if m.get(field) is not None]
                c.ok(vals == sorted(vals, reverse=(sign == -1)), f"movers.{k} not sorted by {field}")

    # ---- signal stats
    if c.keys(sigstats, ["as_of", "history_start", "baseline", "signals", "recent_count"], "signal-stats"):
        c.ok(sigstats["as_of"] == as_of, "signal-stats.as_of != meta.as_of")
        c.ok(sigstats["history_start"] == meta["history_start"], "signal-stats.history_start != meta")
        for h in HORIZONS:
            c.stat(sigstats["baseline"].get(h), f"signal-stats.baseline.{h}", with_n=False)
        c.ok(list(sigstats["signals"]) == SIGNAL_IDS, "signal-stats.signals must hold every signal id in order")
        for sid, per_h in sigstats["signals"].items():
            for h in HORIZONS:
                c.stat(per_h.get(h), f"signal-stats.{sid}.{h}", with_n=True)
            if not partial and all(isinstance(per_h.get(h), dict) for h in HORIZONS):
                c.ok(per_h["5"]["n"] >= 100, f"signal-stats.{sid}: suspiciously few events")
                c.ok(per_h["5"]["n"] >= per_h["20"]["n"] >= per_h["60"]["n"], f"signal-stats.{sid}: n must not grow with horizon")
        c.ok(sigstats["recent_count"] == recent, "signal-stats.recent_count does not match the snapshot signals")
        if not partial:
            w20 = (sigstats["baseline"].get("20") or {}).get("win")
            c.ok(w20 is not None and 45 <= w20 <= 70, f"pooled baseline 20d win rate not believable: {w20}")

    # ---- stock files
    stocks_dir = folder / "stocks"
    on_disk = {p.name[:-5] for p in stocks_dir.glob("*.json")} if stocks_dir.exists() else set()
    c.ok(on_disk == set(symbols), f"stocks/ files differ from universe: missing {sorted(set(symbols) - on_disk)[:10]}, "
                                  f"extra {sorted(on_disk - set(symbols))[:10]}")
    uni = {e["symbol"]: e for e in universe if "symbol" in e}
    for sym in symbols:
        if len(c.errors) > MAX_ERRORS or sym not in on_disk:
            continue
        s = c.load(stocks_dir / f"{sym}.json")
        w = f"stocks/{sym}"
        if s is None or not c.keys(s, ["symbol", "name", "type", "sector", "industry", "bars", "events", "stats", "baseline"], w):
            continue
        for k in ("symbol", "name", "type", "sector", "industry"):
            c.ok(s[k] == uni[sym][k], f"{w}.{k} differs from universe.json")
        bars = s["bars"]
        if not c.keys(bars, ["d", "o", "h", "l", "c", "v"], f"{w}.bars"):
            continue
        n = len(bars["d"])
        c.ok(n >= 2 and all(len(bars[k]) == n for k in "ohlcv"), f"{w}.bars: arrays differ in length")
        c.ok(all(isinstance(d, str) and DATE_RE.match(d) for d in bars["d"]), f"{w}.bars.d: bad dates")
        c.ok(all(a < b for a, b in zip(bars["d"], bars["d"][1:])), f"{w}.bars.d: not strictly increasing")
        c.ok(bars["d"][0] >= meta["history_start"] and bars["d"][-1] <= as_of, f"{w}.bars: dates outside history range")
        for k in "ohlc":
            c.ok(all(isinstance(v, (int, float)) and not isinstance(v, bool) and v > 0 for v in bars[k]), f"{w}.bars.{k}: non-positive or null")
        c.ok(all(isinstance(v, int) and not isinstance(v, bool) and v >= 0 for v in bars["v"]), f"{w}.bars.v: not non-negative integers")
        if sym in snap and len(bars["c"]) == n and n:
            c.ok(bars["c"][-1] == snap[sym]["close"], f"{w}: last close != snapshot close")
        pos = {d: i for i, d in enumerate(bars["d"])}
        last = {}
        counts = {}
        prev_d = ""
        for e in s["events"]:
            if not c.keys(e, ["s", "d", "p", "r5", "r20", "r60"], f"{w}.events"):
                break
            i = pos.get(e["d"])
            if not c.ok(e["s"] in SIGNAL_IDS and i is not None, f"{w}.events: bad signal/date {e['s']} {e['d']}"):
                break
            c.ok(e["d"] >= prev_d, f"{w}.events: not oldest first")
            prev_d = e["d"]
            c.ok(e["p"] == bars["c"][i], f"{w}.events {e['s']} {e['d']}: p != close")
            if e["s"] in last:
                c.ok(i - last[e["s"]] > 10, f"{w}.events {e['s']} {e['d']}: inside the 10-day cooldown")
            last[e["s"]] = i
            for hh in (5, 20, 60):
                r = e[f"r{hh}"]
                if i + hh < n:
                    want = round((bars["c"][i + hh] / bars["c"][i] - 1) * 100, 2)
                    c.ok(r is not None and abs(r - want) < 0.011, f"{w}.events {e['s']} {e['d']}: r{hh}={r}, expected {want}")
                    counts[(e["s"], str(hh))] = counts.get((e["s"], str(hh)), 0) + 1
                else:
                    c.ok(r is None, f"{w}.events {e['s']} {e['d']}: r{hh} must be null (window incomplete)")
        c.ok(set(s["stats"]) == set(last), f"{w}.stats must hold exactly the signals that have events")
        for sid, per_h in s["stats"].items():
            for h in HORIZONS:
                st = per_h.get(h)
                c.stat(st, f"{w}.stats.{sid}.{h}", with_n=True)
                if isinstance(st, dict) and "n" in st:
                    c.ok(st["n"] == counts.get((sid, h), 0), f"{w}.stats.{sid}.{h}.n != events with a full window")
                    if sym == "SPY":
                        c.ok(st.get("xs") is None, f"{w}.stats.{sid}.{h}.xs must be null for SPY")
                    elif st["n"] > 0:
                        c.ok(st.get("xs") is not None, f"{w}.stats.{sid}.{h}.xs missing")
        for h in HORIZONS:
            c.stat(s["baseline"].get(h), f"{w}.baseline.{h}", with_n=False)
    return c.errors


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description="Validate Trend Radar data files.")
    ap.add_argument("folder", nargs="?", default="data")
    ap.add_argument("--partial", action="store_true", help="small --symbols build: skip full-universe checks")
    ap.add_argument("--min-universe", type=int, default=450)
    args = ap.parse_args(argv)
    errors = check(Path(args.folder), args.partial, args.min_universe)
    if errors:
        print(f"FAILED: {len(errors)} problem(s) in {args.folder}")
        for e in errors[:MAX_ERRORS]:
            print("  -", e)
        return 1
    meta = json.loads((Path(args.folder) / "meta.json").read_text(encoding="utf-8"))
    print(f"OK: {args.folder} as_of {meta['as_of']}, {meta['universe_count']} symbols, "
          f"{len(meta['failed_symbols'])} failed")
    return 0


if __name__ == "__main__":
    sys.exit(main())
