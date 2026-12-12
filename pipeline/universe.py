"""Universe: current S&P 500 members (Wikipedia, with a CSV fallback) + the contract's ETFs."""
from __future__ import annotations

import io
from pathlib import Path

import pandas as pd
import requests

WIKI_URL = "https://en.wikipedia.org/wiki/List_of_S%26P_500_companies"
FALLBACK_CSV = Path(__file__).with_name("sp500_fallback.csv")
USER_AGENT = (
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) "
    "Chrome/131.0.0.0 Safari/537.36"
)

INDEX_ETFS = [
    ("SPY", "S&P 500", "SPDR S&P 500 ETF"),
    ("QQQ", "Nasdaq-100", "Invesco QQQ Trust (Nasdaq-100)"),
    ("DIA", "Dow 30", "SPDR Dow Jones Industrial Average ETF"),
    ("IWM", "Russell 2000", "iShares Russell 2000 ETF"),
]
SECTOR_ETFS = [
    ("XLK", "Information Technology"),
    ("XLF", "Financials"),
    ("XLV", "Health Care"),
    ("XLY", "Consumer Discretionary"),
    ("XLP", "Consumer Staples"),
    ("XLE", "Energy"),
    ("XLI", "Industrials"),
    ("XLB", "Materials"),
    ("XLU", "Utilities"),
    ("XLRE", "Real Estate"),
    ("XLC", "Communication Services"),
]
ETF_SYMBOLS = [s for s, _, _ in INDEX_ETFS] + [s for s, _ in SECTOR_ETFS]


def to_yahoo(symbol: str) -> str:
    return symbol.replace(".", "-")


def etf_entries() -> list[dict]:
    out = [{"symbol": s, "name": full, "type": "etf", "sector": None, "industry": None} for s, _, full in INDEX_ETFS]
    out += [
        {"symbol": s, "name": f"{sector} Select Sector SPDR ETF", "type": "etf", "sector": None, "industry": None}
        for s, sector in SECTOR_ETFS
    ]
    return out


def _fetch_wikipedia() -> pd.DataFrame:
    resp = requests.get(WIKI_URL, headers={"User-Agent": USER_AGENT, "Accept-Language": "en"}, timeout=30)
    resp.raise_for_status()
    tables = pd.read_html(io.StringIO(resp.text), attrs={"id": "constituents"})
    t = tables[0]
    t.columns = [str(c).strip() for c in t.columns]
    df = pd.DataFrame(
        {
            "symbol": t["Symbol"].astype(str).str.strip().str.upper().str.replace("-", ".", regex=False),
            "name": t["Security"].astype(str).str.strip(),
            "sector": t["GICS Sector"].astype(str).str.strip(),
            "industry": t["GICS Sub-Industry"].astype(str).str.strip(),
        }
    )
    df = df[df["symbol"].str.fullmatch(r"[A-Z]{1,5}(\.[A-Z])?")].drop_duplicates("symbol")
    if len(df) < 480:
        raise ValueError(f"Wikipedia table looks wrong: only {len(df)} rows")
    return df.sort_values("symbol").reset_index(drop=True)


def load_sp500(log=print) -> tuple[pd.DataFrame, str]:
    """Returns (frame, source) where source is 'wikipedia' or 'fallback'."""
    try:
        df = _fetch_wikipedia()
        try:
            df.to_csv(FALLBACK_CSV, index=False, encoding="utf-8", lineterminator="\n")
        except OSError as exc:  # read-only checkout etc.
            log(f"  (could not refresh fallback csv: {exc})")
        return df, "wikipedia"
    except Exception as exc:  # noqa: BLE001
        log(f"  Wikipedia fetch failed ({type(exc).__name__}: {exc}); using {FALLBACK_CSV.name}")
        if not FALLBACK_CSV.exists():
            raise RuntimeError("Wikipedia failed and no fallback CSV exists") from exc
        df = pd.read_csv(FALLBACK_CSV, dtype=str, keep_default_na=False, encoding="utf-8")
        return df, "fallback"


def build_universe(only: list[str] | None = None, log=print) -> tuple[list[dict], str]:
    """Full list of universe entries (stocks first, alphabetical, then ETFs).
    `only`: optional list of symbols (dot form) for a small build; SPY is always kept."""
    sp, source = load_sp500(log)
    entries = [
        {"symbol": r.symbol, "name": r.name, "type": "stock", "sector": r.sector or None, "industry": r.industry or None}
        for r in sp.itertuples(index=False)
    ]
    etfs = etf_entries()
    if only is not None:
        wanted = {s.strip().upper().replace("-", ".") for s in only if s.strip()} | {"SPY"}
        known = {e["symbol"] for e in entries} | set(ETF_SYMBOLS)
        entries = [e for e in entries if e["symbol"] in wanted]
        etfs = [e for e in etfs if e["symbol"] in wanted]
        for s in sorted(wanted - known):  # not an S&P member: still allowed in a small build
            entries.append({"symbol": s, "name": s, "type": "stock", "sector": None, "industry": None})
    return entries + etfs, source
