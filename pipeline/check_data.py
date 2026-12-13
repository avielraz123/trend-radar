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

from .earnings import BADGE_DAYS, DAYS_AHEAD, DAYS_BACK, HOURS, SOON_DAYS, upcoming, window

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

# ---- companion.json (see "data/companion.json" in docs/data-format.md)
TERM_IDS = {
    "golden-cross", "death-cross", "52-week-high", "52-week-low", "rsi", "overbought", "oversold", "macd", "volume",
    "volume-surge", "moving-average", "50-day-average", "200-day-average", "uptrend", "downtrend", "pullback", "breakout",
    "momentum", "momentum-score", "relative-strength", "win-rate", "baseline", "backtest", "sector", "breadth", "support",
    "resistance", "volatility", "stop-loss", "risk-reward", "diversification", "earnings",
}
TERM_RE = re.compile(r"\[\[([^\]|]*)\|([^\]|]*)\]\]")
COMPANION_SETUPS = {
    "breakout": ("normal", ["new_52w_high"]),
    "pullback": ("normal", ["pullback_bounce"]),
    "trend_turn": ("normal", ["golden_cross", "cross_above_200", "macd_bull_cross"]),
    "oversold": ("higher", ["rsi_oversold"]),
}
COMPANION_LEVELS = {"stronger": 58, "some": 48, "thin": 40}
COMPANION_LABELS = {"stronger": "Stronger evidence", "some": "Some evidence", "thin": "Thin evidence"}
COMPANION_MAX_PICKS, COMPANION_MAX_PER_SECTOR, COMPANION_MIN_STOCK_CASES = 8, 2, 10
COMPANION_RULES_VERSION = 2
COMPANION_EARNINGS_FACTOR = (f"Earnings report within {SOON_DAYS} days", -8)
SCOREBOARD_DAYS, SCOREBOARD_SPANS = 20, ("5", "20")
EARNINGS_KEYS = ["symbol", "date", "hour", "eps_estimate", "eps_actual", "quarter", "year"]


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


def check_text(c: Checker, text, where: str) -> None:
    """Plain text with optional [[term-id|visible words]] markers (ids from the fixed list)."""
    if not c.ok(isinstance(text, str) and text.strip() != "", f"{where}: must be a non-empty string"):
        return
    for tid, words in TERM_RE.findall(text):
        c.ok(tid in TERM_IDS, f"{where}: unknown term id {tid!r}")
        c.ok(words.strip() != "", f"{where}: empty visible words for term {tid!r}")
    rest = TERM_RE.sub("", text)
    c.ok("[[" not in rest and "]]" not in rest, f"{where}: malformed [[term|words]] marker")
    c.ok("<" not in text and ">" not in text, f"{where}: must be plain text (no HTML)")


def check_earnings(c: Checker, folder: Path, as_of: str, universe: list):
    """data/earnings.json is optional: validated when present. Returns its content (or None)."""
    path = folder / "earnings.json"
    if not path.exists():
        return None
    doc = c.load(path)
    if doc is None or not c.keys(doc, ["as_of", "generated_at", "source", "from", "to", "items"], "earnings"):
        return None
    c.ok(doc["as_of"] == as_of, "earnings.as_of != meta.as_of")
    c.ok(isinstance(doc["generated_at"], str) and bool(TS_RE.match(doc["generated_at"])), "earnings.generated_at: bad timestamp")
    c.ok(isinstance(doc["source"], str) and doc["source"] != "", "earnings.source empty")
    if not (c.date(doc["from"], "earnings.from") and c.date(doc["to"], "earnings.to") and c.date(doc["as_of"], "earnings.as_of")):
        return None
    c.ok((doc["from"], doc["to"]) == window(doc["as_of"]),
         f"earnings: from/to must be as_of - {DAYS_BACK} days and as_of + {DAYS_AHEAD} days")
    if not c.ok(isinstance(doc["items"], list), "earnings.items must be a list"):
        return None
    stocks = {e["symbol"] for e in universe if isinstance(e, dict) and e.get("type") == "stock"}
    prev, good = None, True
    for i, it in enumerate(doc["items"]):
        w = f"earnings.items[{i}] {it.get('symbol') if isinstance(it, dict) else ''}"
        if not c.keys(it, EARNINGS_KEYS, w) or not c.date(it["date"], f"{w}.date"):
            good = False
            continue
        c.ok(set(it) == set(EARNINGS_KEYS), f"{w}: unexpected keys {sorted(set(it) - set(EARNINGS_KEYS))}")
        c.ok(it["symbol"] in stocks, f"{w}: not a stock of the universe")
        c.ok(doc["from"] <= it["date"] <= doc["to"], f"{w}: date {it['date']} outside from/to")
        c.ok(it["hour"] in HOURS + ("",), f"{w}.hour: {it['hour']!r}")
        for k in ("eps_estimate", "eps_actual"):
            c.num(it[k], f"{w}.{k}", -1e5, 1e5)
        c.num(it["quarter"], f"{w}.quarter", 1, 4, integer=True)
        c.num(it["year"], f"{w}.year", 2000, 2100, integer=True)
        key = (it["date"], it["symbol"])
        c.ok(prev is None or key > prev, f"{w}: items must be sorted by date then symbol, one per symbol and date")
        prev = key
    return doc if good else None


def check_scoreboard(c: Checker, folder: Path, as_of: str, sb, uni: dict, partial: bool) -> None:
    """companion.recent: the briefings of the last 20 trading days and their returns to date."""
    w = "companion.recent"
    if sb is None:
        c.ok(partial, f"{w} is missing in a full build")
        return
    if not c.keys(sb, ["days", "to", "summary", "briefings", "notes"], w):
        return
    c.ok(sb["days"] == SCOREBOARD_DAYS and sb["to"] == as_of, f"{w}: days must be {SCOREBOARD_DAYS} and to must be as_of")
    c.ok(isinstance(sb["notes"], list) and len(sb["notes"]) >= 3, f"{w}.notes: the caveats are missing")
    for i, t in enumerate(sb["notes"] if isinstance(sb["notes"], list) else []):
        check_text(c, t, f"{w}.notes[{i}]")
    bs = sb["briefings"] if isinstance(sb["briefings"], list) else []
    c.ok(isinstance(sb["briefings"], list) and 1 <= len(bs) <= SCOREBOARD_DAYS, f"{w}.briefings: expected 1-{SCOREBOARD_DAYS} entries")
    if not partial:
        c.ok(len(bs) == SCOREBOARD_DAYS, f"{w}.briefings: a full build must hold {SCOREBOARD_DAYS}")
    files: dict = {}

    def bars(sym):
        if sym not in files:
            path = folder / "stocks" / f"{sym}.json"
            data = c.load(path) if path.exists() else None
            b = (data or {}).get("bars") or {}
            files[sym] = dict(zip(b.get("d", []), b.get("c", []))) if b else {}
        return files[sym]

    def ret_to_date(sym, d):
        b = bars(sym)
        return round((b[as_of] / b[d] - 1) * 100, 2) if d in b and as_of in b else None

    spy_days = sorted(bars("SPY"))
    rows = []  # (days_ago, ret, spy, base)
    for i, b in enumerate(bs):
        wb = f"{w}.briefings[{i}]"
        if not c.keys(b, ["d", "days_ago", "spy", "base", "avg", "up", "down", "picks"], wb) or not c.date(b["d"], f"{wb}.d"):
            continue
        c.ok(b["days_ago"] == i + 1, f"{wb}.days_ago must be {i + 1} (newest first, every trading day)")
        if len(spy_days) > i + 1:
            c.ok(b["d"] == spy_days[-(i + 2)], f"{wb}.d={b['d']} is not the trading day {i + 1} before as_of")
            want = ret_to_date("SPY", b["d"])
            c.ok(b["spy"] is not None and want is not None and abs(b["spy"] - want) < 0.011, f"{wb}.spy={b['spy']}, expected {want}")
        c.num(b["base"], f"{wb}.base", -100, 1000)
        picks = b["picks"] if isinstance(b["picks"], list) else []
        c.ok(isinstance(b["picks"], list) and len(picks) <= COMPANION_MAX_PICKS, f"{wb}.picks: a list of at most {COMPANION_MAX_PICKS}")
        per_sector, rets = {}, []
        for p in picks:
            wp = f"{wb} {p.get('symbol') if isinstance(p, dict) else ''}"
            if not c.keys(p, ["symbol", "setup", "level", "close", "ret"], wp):
                continue
            u = uni.get(p["symbol"])
            if not c.ok(u is not None and u["type"] == "stock", f"{wp}: not a stock of the universe"):
                continue
            sector = u["sector"] or "Other"
            per_sector[sector] = per_sector.get(sector, 0) + 1
            c.ok(p["setup"] in COMPANION_SETUPS and p["level"] in COMPANION_LEVELS, f"{wp}: unknown setup/level")
            c.num(p["ret"], f"{wp}.ret", -100, 1000)
            day_close = bars(p["symbol"]).get(b["d"])
            c.ok(p["close"] == day_close, f"{wp}.close={p['close']} != the close of {b['d']} ({day_close})")
            want = ret_to_date(p["symbol"], b["d"])
            same = p["ret"] == want if None in (p["ret"], want) else abs(p["ret"] - want) < 0.011
            c.ok(same, f"{wp}.ret={p['ret']}, expected {want} (briefing-day close to the latest close)")
            if p["ret"] is not None:
                rets.append(p["ret"])
                rows.append((b["days_ago"], p["ret"], b["spy"], b["base"]))
        c.ok(len({p.get("symbol") for p in picks if isinstance(p, dict)}) == len(picks), f"{wb}: a symbol is listed twice")
        c.ok(all(n <= COMPANION_MAX_PER_SECTOR for n in per_sector.values()), f"{wb}: more than {COMPANION_MAX_PER_SECTOR} picks of one sector")
        c.ok((b["up"], b["down"]) == (sum(r > 0 for r in rets), sum(r < 0 for r in rets)), f"{wb}: up/down do not match the picks")
        if rets:
            c.ok(b["avg"] is not None and abs(b["avg"] - sum(rets) / len(rets)) < 0.011, f"{wb}.avg does not match the picks")
        else:
            c.ok(b["avg"] is None, f"{wb}.avg must be null without picks")
    if not c.ok(isinstance(sb["summary"], dict) and list(sb["summary"]) == list(SCOREBOARD_SPANS), f"{w}.summary must hold {list(SCOREBOARD_SPANS)}"):
        return
    for n in SCOREBOARD_SPANS:
        sm, ws = sb["summary"][n], f"{w}.summary.{n}"
        if not c.keys(sm, ["briefings", "briefings_without_picks", "picks", "up", "down", "avg", "spy_avg", "base_avg"], ws):
            continue
        part = [r for r in rows if r[0] <= int(n) and r[2] is not None and r[3] is not None]
        c.ok(sm["briefings"] == sum(1 for b in bs if isinstance(b, dict) and b.get("days_ago", 99) <= int(n)), f"{ws}.briefings does not match the list")
        c.ok((sm["picks"], sm["up"], sm["down"]) == (len(part), sum(r[1] > 0 for r in part), sum(r[1] < 0 for r in part)),
             f"{ws}: picks/up/down do not match the briefings")
        for k, col in (("avg", 1), ("spy_avg", 2), ("base_avg", 3)):
            if part:
                want = sum(r[col] for r in part) / len(part)
                c.ok(sm[k] is not None and abs(sm[k] - want) < 0.011, f"{ws}.{k}={sm[k]}, expected {want:.2f}")
            else:
                c.ok(sm[k] is None, f"{ws}.{k} must be null without picks")


def check_companion(c: Checker, folder: Path, as_of: str, universe: list, snap: dict, sigstats: dict, partial: bool,
                    earnings: dict | None = None) -> None:
    comp = c.load(folder / "companion.json")
    if comp is None or not c.keys(comp, ["as_of", "rules_version", "earnings_checked", "intro", "candidates", "qualified", "picks",
                                         "rules", "recent", "track_record", "track_record_note"], "companion"):
        return
    c.ok(comp["as_of"] == as_of, "companion.as_of != meta.as_of")
    c.ok(comp["rules_version"] == COMPANION_RULES_VERSION, f"companion.rules_version must be {COMPANION_RULES_VERSION}")
    c.ok(comp["earnings_checked"] is (earnings is not None), "companion.earnings_checked must say whether earnings.json exists")
    earn_next = upcoming(earnings, as_of, BADGE_DAYS) if earnings else {}
    check_text(c, comp["intro"], "companion.intro")
    picks = comp["picks"] if isinstance(comp["picks"], list) else []
    c.ok(isinstance(comp["picks"], list), "companion.picks must be a list")
    c.num(comp["candidates"], "companion.candidates", lo=0, nullable=False, integer=True)
    c.num(comp["qualified"], "companion.qualified", lo=0, nullable=False, integer=True)
    if isinstance(comp["candidates"], int) and isinstance(comp["qualified"], int):
        c.ok(len(picks) <= comp["qualified"] <= comp["candidates"], "companion: need picks <= qualified <= candidates")
    c.ok(len(picks) <= COMPANION_MAX_PICKS, f"companion: more than {COMPANION_MAX_PICKS} picks")

    # rules (shown on the page as "How the companion picks")
    rules = comp["rules"]
    if c.keys(rules, ["setups", "ranking", "limits"], "companion.rules"):
        c.ok([s.get("id") for s in rules["setups"]] == list(COMPANION_SETUPS), "companion.rules.setups: ids/order differ from the contract")
        for s in rules["setups"]:
            w = f"companion.rules.setups {s.get('id')}"
            if c.keys(s, ["id", "label", "risk", "signals", "criteria"], w) and s["id"] in COMPANION_SETUPS:
                c.ok((s["risk"], s["signals"]) == COMPANION_SETUPS[s["id"]], f"{w}: risk/signals differ from the contract")
                check_text(c, s["criteria"], f"{w}.criteria")
        for k in ("ranking", "limits"):
            c.ok(isinstance(rules[k], list) and len(rules[k]) > 0, f"companion.rules.{k} must be a non-empty list")
            for i, t in enumerate(rules[k] if isinstance(rules[k], list) else []):
                check_text(c, t, f"companion.rules.{k}[{i}]")

    uni = {e["symbol"]: e for e in universe if isinstance(e, dict) and "symbol" in e}
    seen, per_sector, prev_points = set(), {}, None
    for i, p in enumerate(picks):
        w = f"companion.picks[{i}] {p.get('symbol') if isinstance(p, dict) else ''}"
        if not c.keys(p, ["symbol", "name", "sector", "setup", "setup_label", "risk", "signal", "days_ago", "evidence", "headline",
                          "why", "watch", "risks", "track", "close", "sma50", "sma200", "rsi14", "score", "rs3m", "earnings"], w):
            continue
        sym = p["symbol"]
        u = uni.get(sym)
        if not c.ok(u is not None and u["type"] == "stock", f"{w}: not a stock of the universe"):
            continue
        c.ok(sym not in seen, f"{w}: symbol picked twice")
        seen.add(sym)
        c.ok(p["name"] == u["name"], f"{w}.name differs from universe.json")
        c.ok(p["sector"] == (u["sector"] or "Other"), f"{w}.sector differs from universe.json")
        per_sector[p["sector"]] = per_sector.get(p["sector"], 0) + 1
        setup = COMPANION_SETUPS.get(p["setup"])
        if c.ok(setup is not None, f"{w}.setup: unknown {p['setup']!r}"):
            c.ok(p["risk"] == setup[0], f"{w}.risk must be {setup[0]!r}")
            c.ok(p["signal"] in setup[1], f"{w}.signal {p['signal']!r} does not belong to setup {p['setup']}")
        c.ok(isinstance(p["setup_label"], str) and p["setup_label"] != "", f"{w}.setup_label empty")
        c.num(p["days_ago"], f"{w}.days_ago", 0, 4, nullable=False, integer=True)
        row = snap.get(sym)
        if row:
            c.ok(any(s.get("id") == p["signal"] and s.get("days_ago") == p["days_ago"] for s in row["signals"]),
                 f"{w}: signal {p['signal']} ({p['days_ago']} days ago) is not in the snapshot signals")
            for k in ("close", "sma50", "sma200", "rsi14", "score", "rs3m"):
                c.ok(p[k] == row[k], f"{w}.{k}={p[k]} differs from snapshot ({row[k]})")
        ev = p["evidence"]
        if c.keys(ev, ["level", "label", "points", "factors"], f"{w}.evidence") and c.ok(ev["level"] in COMPANION_LEVELS, f"{w}.evidence.level: {ev['level']!r}"):
            c.ok(ev["label"] == COMPANION_LABELS[ev["level"]], f"{w}.evidence.label does not match the level")
            c.num(ev["points"], f"{w}.evidence.points", -100, 100, nullable=False)
            if isinstance(ev["points"], (int, float)):
                c.ok(ev["points"] >= COMPANION_LEVELS[ev["level"]], f"{w}: {ev['points']} points is too few for level {ev['level']}")
                c.ok(ev["level"] != "thin" or ev["points"] < COMPANION_LEVELS["some"], f"{w}: {ev['points']} points should be level 'some'")
                c.ok(prev_points is None or ev["points"] <= prev_points, f"{w}: picks must be sorted by points, best first")
                prev_points = ev["points"]
                fs = ev["factors"] if isinstance(ev["factors"], list) else []
                c.ok(len(fs) > 0 and all(isinstance(f, dict) and isinstance(f.get("label"), str) and isinstance(f.get("points"), (int, float)) for f in fs),
                     f"{w}.evidence.factors: need a list of {{label, points}}")
                if fs and all(isinstance(f, dict) and isinstance(f.get("points"), (int, float)) for f in fs):
                    c.ok(abs(sum(f["points"] for f in fs) - ev["points"]) < 0.11, f"{w}: factor points do not add up to {ev['points']}")
            c.ok(not (ev["level"] == "stronger" and p["risk"] == "higher"), f"{w}: a higher-risk setup cannot be 'stronger'")
        check_text(c, p["headline"], f"{w}.headline")
        for k, lo, hi in (("why", 2, 4), ("watch", 2, 3), ("risks", 1, 3)):
            lst = p[k] if isinstance(p[k], list) else []
            c.ok(lo <= len(lst) <= hi, f"{w}.{k}: expected {lo}-{hi} entries, got {len(lst)}")
            for j, t in enumerate(lst):
                check_text(c, t, f"{w}.{k}[{j}]")
        if p["setup"] in ("breakout", "pullback") and row:
            c.ok(row["trend"] == "up", f"{w}: setup {p['setup']} needs an uptrend")
        # earnings: the next report within 14 days (from earnings.json); within 7 days = penalty + risk bullet
        nxt = earn_next.get(sym)
        want_e = None if nxt is None else {"date": nxt["date"], "hour": nxt["hour"]}
        c.ok(p["earnings"] == want_e, f"{w}.earnings={p['earnings']} but earnings.json says {want_e}")
        soon = nxt is not None and nxt["days"] <= SOON_DAYS
        fs = ev.get("factors") if isinstance(ev, dict) and isinstance(ev.get("factors"), list) else []
        has_factor = any(isinstance(f, dict) and (f.get("label"), f.get("points")) == COMPANION_EARNINGS_FACTOR for f in fs)
        c.ok(has_factor == soon, f"{w}: the earnings penalty must be applied exactly when a report is within {SOON_DAYS} days")
        said = any(isinstance(t, str) and "[[earnings|earnings]]" in t for t in (p["risks"] if isinstance(p["risks"], list) else []))
        c.ok(said == soon, f"{w}: the risks must mention an earnings report exactly when it is within {SOON_DAYS} days")

        tr = p["track"]
        if not c.keys(tr, ["source", "signal", "h", "n", "stock_n", "win", "avg", "base_win", "base_avg", "text"], f"{w}.track"):
            continue
        check_text(c, tr["text"], f"{w}.track.text")
        c.ok(tr["signal"] == p["signal"] and tr["h"] == 20, f"{w}.track: signal/h must match the pick (h = 20)")
        c.ok(tr["source"] in ("stock", "pooled"), f"{w}.track.source: {tr['source']!r}")
        c.num(tr["n"], f"{w}.track.n", lo=0, nullable=False, integer=True)
        c.num(tr["stock_n"], f"{w}.track.stock_n", lo=0, nullable=False, integer=True)
        for k in ("win", "base_win"):
            c.num(tr[k], f"{w}.track.{k}", 0, 100)
        if ev.get("level") == "stronger" and None not in (tr["win"], tr["base_win"], tr["avg"], tr["base_avg"]):
            c.ok(tr["win"] > tr["base_win"] - 0.011 and tr["avg"] > tr["base_avg"] - 0.011, f"{w}: 'stronger' needs a signal history that beat a random day")
        stock = c.load(folder / "stocks" / f"{sym}.json")
        if stock is None or tr["source"] not in ("stock", "pooled"):
            continue
        own = (stock.get("stats", {}).get(p["signal"]) or {}).get("20") or {"n": 0}
        c.ok(tr["stock_n"] == own["n"], f"{w}.track.stock_n={tr['stock_n']} != {own['n']} in stocks/{sym}.json")
        if tr["source"] == "stock":
            c.ok(own["n"] >= COMPANION_MIN_STOCK_CASES, f"{w}.track: source 'stock' needs at least {COMPANION_MIN_STOCK_CASES} cases")
            want, base = own, (stock.get("baseline") or {}).get("20") or {}
        else:
            c.ok(own["n"] < COMPANION_MIN_STOCK_CASES, f"{w}.track: the stock has {own['n']} cases, so source must be 'stock'")
            want = (sigstats.get("signals", {}).get(p["signal"]) or {}).get("20") or {}
            base = (sigstats.get("baseline") or {}).get("20") or {}
        c.ok(tr["n"] == want.get("n"), f"{w}.track.n={tr['n']} != {want.get('n')} in the {tr['source']} stats")
        for k, ref in (("win", want.get("win")), ("avg", want.get("avg")), ("base_win", base.get("win")), ("base_avg", base.get("avg"))):
            same = tr[k] == ref if None in (tr[k], ref) else abs(tr[k] - ref) < 0.011
            c.ok(same, f"{w}.track.{k}={tr[k]} != {ref} in the {tr['source']} stats")
    for sector, n in per_sector.items():
        c.ok(n <= COMPANION_MAX_PER_SECTOR, f"companion: {n} picks from sector {sector!r} (max {COMPANION_MAX_PER_SECTOR})")

    check_scoreboard(c, folder, as_of, comp["recent"], uni, partial)

    # the companion's own track record (replay)
    tr = comp["track_record"]
    if tr is None:
        c.ok(isinstance(comp["track_record_note"], str) and comp["track_record_note"] != "", "companion.track_record_note must explain a missing track record")
        c.ok(partial, "companion.track_record is missing in a full build")
        return
    c.ok(comp["track_record_note"] is None, "companion.track_record_note must be null when there is a track record")
    if not c.keys(tr, ["verdict", "from", "to", "step_days", "dates", "dates_without_picks", "picks", "avg_picks", "horizons",
                       "by_setup", "by_level", "by_year", "recent", "notes"], "companion.track_record"):
        return
    if c.keys(tr["verdict"], ["kind", "text"], "companion.track_record.verdict"):
        c.ok(tr["verdict"]["kind"] in ("better", "same", "worse", "na"), "companion.track_record.verdict.kind")
        check_text(c, tr["verdict"]["text"], "companion.track_record.verdict.text")
    if c.date(tr["from"], "companion.track_record.from") and c.date(tr["to"], "companion.track_record.to"):
        c.ok(tr["from"] <= tr["to"] < as_of, "companion.track_record: need from <= to < as_of (a replayed day needs a known outcome)")
    c.ok(tr["step_days"] == 5, "companion.track_record.step_days must be 5")
    for k in ("dates", "dates_without_picks", "picks"):
        c.num(tr[k], f"companion.track_record.{k}", lo=0, nullable=False, integer=True)
    c.ok(isinstance(tr["notes"], list) and len(tr["notes"]) >= 3, "companion.track_record.notes: the caveats are missing")
    for i, t in enumerate(tr["notes"] if isinstance(tr["notes"], list) else []):
        check_text(c, t, f"companion.track_record.notes[{i}]")
    c.ok(set(tr["horizons"]) == set(HORIZONS), "companion.track_record.horizons must hold 5, 20 and 60")
    prev_n = None
    for h in HORIZONS:
        b = tr["horizons"].get(h)
        w = f"companion.track_record.horizons.{h}"
        if not c.keys(b, ["n", "avg", "med", "win", "base_avg", "base_win", "spy_avg", "spy_win", "beat_spy", "dates", "dates_beat_base"], w):
            continue
        c.num(b["n"], f"{w}.n", lo=0, nullable=False, integer=True)
        if isinstance(b["n"], int) and isinstance(tr["picks"], int):
            c.ok(b["n"] <= tr["picks"] and (prev_n is None or b["n"] <= prev_n), f"{w}.n must not exceed the picks or grow with the horizon")
            prev_n = b["n"]
        for k in ("avg", "med", "base_avg", "spy_avg"):
            c.num(b[k], f"{w}.{k}", -100, 1000, nullable=b["n"] == 0)
        for k in ("win", "base_win", "spy_win", "beat_spy", "dates_beat_base"):
            c.num(b[k], f"{w}.{k}", 0, 100, nullable=b["n"] == 0)
    for group, ids in (("by_setup", list(COMPANION_SETUPS)), ("by_level", list(COMPANION_LEVELS))):
        c.ok(list(tr[group]) == ids, f"companion.track_record.{group} must hold {ids}")
        total = 0
        for k, b in tr[group].items():
            if c.keys(b, ["n", "avg", "win", "base_avg", "spy_avg"], f"companion.track_record.{group}.{k}"):
                c.num(b["n"], f"companion.track_record.{group}.{k}.n", lo=0, nullable=False, integer=True)
                total += b["n"] if isinstance(b["n"], int) else 0
        if isinstance(tr["horizons"].get("20"), dict):
            c.ok(total == tr["horizons"]["20"].get("n"), f"companion.track_record.{group}: counts must add up to horizons.20.n")
    years = [y.get("year") for y in tr["by_year"]]
    c.ok(years == sorted(set(years)), "companion.track_record.by_year must be sorted by year")
    for y in tr["by_year"]:
        c.keys(y, ["year", "n", "avg", "win", "base_avg", "spy_avg"], "companion.track_record.by_year")
    c.ok(len(tr["recent"]) <= 12, "companion.track_record.recent: at most 12 entries")
    for r in tr["recent"]:
        if c.keys(r, ["d", "symbol", "setup", "r20", "base20"], "companion.track_record.recent"):
            c.ok(tr["from"] <= r["d"] <= tr["to"], "companion.track_record.recent: date outside the replay range")
            c.ok(r["setup"] in COMPANION_SETUPS and r["symbol"] in uni, "companion.track_record.recent: unknown setup/symbol")
            c.num(r["r20"], "companion.track_record.recent.r20", -100, 1000, nullable=False)
    if not partial:
        c.ok(tr["dates"] >= 100 and tr["picks"] >= 300, f"companion.track_record: suspiciously small replay ({tr['dates']} dates, {tr['picks']} picks)")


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

    # ---- earnings calendar (optional file) + companion
    earnings = check_earnings(c, folder, as_of, universe)
    check_companion(c, folder, as_of, universe, snap, sigstats, partial, earnings)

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
