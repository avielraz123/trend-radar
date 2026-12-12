"""Daily OHLCV download from Yahoo Finance (yfinance) with batching, retries and a dev cache."""
from __future__ import annotations

import logging
import pickle
import time
from datetime import datetime
from pathlib import Path
from zoneinfo import ZoneInfo

import numpy as np
import pandas as pd

from .universe import to_yahoo

CACHE_DIR = Path(__file__).with_name(".cache")
CACHE_FILE = CACHE_DIR / "prices.pkl"
BATCH_SIZE = 60
RETRY_WAITS = (5, 20, 45)  # seconds before each retry round (back off if Yahoo rate-limits)
NY = ZoneInfo("America/New_York")


def normalize(raw: pd.DataFrame | None) -> pd.DataFrame | None:
    """yfinance frame (Open/High/Low/Close/Volume) -> clean frame with columns o,h,l,c,v."""
    if raw is None or len(raw) == 0 or "Close" not in raw.columns:
        return None
    df = pd.DataFrame(
        {
            "o": pd.to_numeric(raw["Open"], errors="coerce"),
            "h": pd.to_numeric(raw["High"], errors="coerce"),
            "l": pd.to_numeric(raw["Low"], errors="coerce"),
            "c": pd.to_numeric(raw["Close"], errors="coerce"),
            "v": pd.to_numeric(raw["Volume"], errors="coerce"),
        }
    )
    idx = pd.DatetimeIndex(df.index)
    if idx.tz is not None:
        idx = idx.tz_localize(None)
    df.index = idx.normalize()
    df = df[np.isfinite(df["c"]) & (df["c"] > 0)]
    df = df[~df.index.duplicated(keep="last")].sort_index()
    if df.empty:
        return None
    for col in ("o", "h", "l"):  # rare holes in O/H/L: fall back to the close
        df[col] = df[col].where(np.isfinite(df[col]) & (df[col] > 0), df["c"])
    df["v"] = df["v"].fillna(0).clip(lower=0).round().astype("int64")
    return df


def drop_unfinished_session(frames: dict[str, pd.DataFrame], now: datetime | None = None) -> str | None:
    """If the build runs while the US market is still open, Yahoo returns a partial bar for
    today. End-of-day data must not contain it, so it is dropped. Returns the dropped date."""
    now = (now or datetime.now(tz=NY)).astimezone(NY)
    if now.weekday() >= 5 or (now.hour, now.minute) >= (16, 5):
        return None
    today = pd.Timestamp(now.date())
    dropped = False
    for sym, df in list(frames.items()):
        if len(df) and df.index[-1] == today:
            frames[sym] = df.iloc[:-1]
            dropped = True
    return str(today.date()) if dropped else None


def _download_batch(symbols: list[str], years: int) -> dict[str, pd.DataFrame]:
    import yfinance as yf

    ymap = {to_yahoo(s): s for s in symbols}
    raw = yf.download(
        list(ymap),
        period=f"{years}y",
        interval="1d",
        auto_adjust=True,
        group_by="ticker",
        threads=True,
        progress=False,
    )
    out: dict[str, pd.DataFrame] = {}
    if raw is None or raw.empty:
        return out
    for ysym, sym in ymap.items():
        try:
            sub = raw[ysym] if isinstance(raw.columns, pd.MultiIndex) else raw
        except KeyError:
            continue
        df = normalize(sub)
        if df is not None and len(df) >= 2:
            out[sym] = df
    return out


def download_all(symbols: list[str], years: int = 10, log=print) -> dict[str, pd.DataFrame]:
    """Download every symbol; symbols that still fail after the retries are simply absent."""
    logging.getLogger("yfinance").setLevel(logging.CRITICAL)
    frames: dict[str, pd.DataFrame] = {}
    todo = list(symbols)
    for attempt in range(len(RETRY_WAITS) + 1):
        if not todo:
            break
        if attempt:
            wait = RETRY_WAITS[attempt - 1]
            log(f"  retry {attempt}: {len(todo)} symbols missing, waiting {wait}s")
            time.sleep(wait)
        size = BATCH_SIZE if attempt == 0 else 20
        batches = [todo[i : i + size] for i in range(0, len(todo), size)]
        for i, batch in enumerate(batches):
            try:
                got = _download_batch(batch, years)
            except Exception as exc:  # noqa: BLE001 - one bad batch must not kill the build
                log(f"  batch {i + 1}/{len(batches)} failed: {type(exc).__name__}: {exc}")
                got = {}
            frames.update(got)
            if attempt == 0:
                log(f"  batch {i + 1}/{len(batches)}: {len(got)}/{len(batch)} ok")
            if i < len(batches) - 1:
                time.sleep(1.0)  # be polite to Yahoo
        todo = [s for s in todo if s not in frames]
    return frames


def load_cache() -> dict[str, pd.DataFrame]:
    if not CACHE_FILE.exists():
        return {}
    try:
        with CACHE_FILE.open("rb") as fh:
            return pickle.load(fh)["frames"]
    except Exception:  # noqa: BLE001 - a broken cache is just a cache miss
        return {}


def save_cache(frames: dict[str, pd.DataFrame]) -> None:
    CACHE_DIR.mkdir(parents=True, exist_ok=True)
    with CACHE_FILE.open("wb") as fh:
        pickle.dump({"saved_at": time.time(), "frames": frames}, fh, protocol=pickle.HIGHEST_PROTOCOL)


def get_prices(symbols: list[str], years: int = 10, use_cache: bool = False, log=print) -> dict[str, pd.DataFrame]:
    frames: dict[str, pd.DataFrame] = {}
    if use_cache:
        cached = load_cache()
        frames = {s: cached[s] for s in symbols if s in cached}
        log(f"  cache: {len(frames)}/{len(symbols)} symbols")
    missing = [s for s in symbols if s not in frames]
    if missing:
        fresh = download_all(missing, years, log)
        frames.update(fresh)
        if use_cache and fresh:
            merged = load_cache()
            merged.update(fresh)
            save_cache(merged)
    return frames
