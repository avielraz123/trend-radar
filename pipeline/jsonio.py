"""JSON output helpers: rounding per the contract and NaN/Infinity -> null."""
from __future__ import annotations

import json
import math
from pathlib import Path

import numpy as np


def clean(obj):
    """Recursively convert numpy types to Python and NaN/Infinity/NaT to None."""
    if obj is None or isinstance(obj, (str, bool, int)):
        return obj
    if isinstance(obj, float):
        return obj if math.isfinite(obj) else None
    if isinstance(obj, dict):
        return {str(k): clean(v) for k, v in obj.items()}
    if isinstance(obj, (list, tuple)):
        return [clean(v) for v in obj]
    if isinstance(obj, np.ndarray):
        return clean(obj.tolist())
    if isinstance(obj, np.bool_):
        return bool(obj)
    if isinstance(obj, np.integer):
        return int(obj)
    if isinstance(obj, np.floating):
        f = float(obj)
        return f if math.isfinite(f) else None
    try:  # pandas NA / NaT
        if obj != obj:
            return None
    except Exception:
        pass
    raise TypeError(f"cannot serialise {type(obj)!r}")


def dumps(obj, pretty: bool = False) -> str:
    """Valid JSON only: allow_nan=False guarantees no NaN/Infinity can slip through."""
    if pretty:
        return json.dumps(clean(obj), allow_nan=False, indent=2, ensure_ascii=False)
    return json.dumps(clean(obj), allow_nan=False, separators=(",", ":"), ensure_ascii=False)


def write_json(path: Path, obj, pretty: bool = False) -> int:
    text = dumps(obj, pretty)
    path.parent.mkdir(parents=True, exist_ok=True)
    data = text.encode("utf-8")
    path.write_bytes(data)
    return len(data)


def pct(x, nd: int = 2):
    """Round a percent-like / ratio value; None when missing."""
    if x is None:
        return None
    x = float(x)
    return round(x, nd) if math.isfinite(x) else None


def price(x):
    """Prices: 2 decimals, 4 if |price| < 1."""
    if x is None:
        return None
    x = float(x)
    if not math.isfinite(x):
        return None
    return round(x, 4) if abs(x) < 1 else round(x, 2)


def round_prices(arr) -> np.ndarray:
    """Vectorised version of price(); NaN stays NaN."""
    a = np.asarray(arr, dtype=float)
    return np.where(np.abs(a) < 1, np.round(a, 4), np.round(a, 2))


def float_list(arr, nd: int | None = 2) -> list:
    """Array -> list of rounded floats with None for NaN/inf."""
    a = np.asarray(arr, dtype=float)
    if nd is not None:
        a = np.round(a, nd)
    return [v if math.isfinite(v) else None for v in a.tolist()]
