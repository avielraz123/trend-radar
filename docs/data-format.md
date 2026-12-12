# Trend Radar — data contract (schema_version 1)

The Python pipeline (`pipeline/`) writes these files into `data/`. The web app (`index.html`, `js/`) only reads them.
Both sides must follow this file exactly. If something must change, change this file first.

## General rules

- Universe: current S&P 500 members (from Wikipedia's "List of S&P 500 companies") + these ETFs:
  - Indices: `SPY` (S&P 500), `QQQ` (Nasdaq-100), `DIA` (Dow 30), `IWM` (Russell 2000)
  - Sectors: `XLK` Information Technology, `XLF` Financials, `XLV` Health Care, `XLY` Consumer Discretionary,
    `XLP` Consumer Staples, `XLE` Energy, `XLI` Industrials, `XLB` Materials, `XLU` Utilities,
    `XLRE` Real Estate, `XLC` Communication Services (names = GICS sector names used by Wikipedia's list)
- Symbols use the dot form everywhere in data and file names: `BRK.B`, `BF.B` (the pipeline maps to `BRK-B` for yfinance).
- Dates: `"YYYY-MM-DD"` strings (exchange local date). Timestamps: ISO 8601 UTC (`"2026-12-11T21:40:12Z"`).
- Prices: split- and dividend-adjusted daily closes (yfinance `auto_adjust=True`), rounded to 2 decimals (4 if price < 1).
- Percent values are in percent units: `1.23` means +1.23 %. Rounded to 2 decimals.
- Missing / not computable values are `null`, never `NaN` (JSON must be valid).
- History: up to 10 years of daily bars.
- Trading-day horizons: 5 d ≈ 1 week, 20 d ≈ 1 month, 60 d ≈ 3 months, 63 d ≈ 3 months, 126 d ≈ 6 months, 252 d ≈ 1 year.
- All files are minified JSON (no indentation) except `meta.json`.

## Indicators (definitions both sides use)

- `SMA_n`: simple moving average of close over n days.
- `RSI14`: Wilder's RSI, 14 days (Wilder smoothing, alpha = 1/14).
- `MACD`: EMA12 − EMA26 of close; signal = EMA9 of MACD; histogram = MACD − signal (EMA with adjust=False).
- `vol_ratio`: today's volume / average volume of the previous 20 days.
- `52-week high/low`: highest/lowest close of the previous 252 trading days (excluding today).

## Signals (ids are fixed)

A signal "fires" on day t when its condition becomes true on t. Event cooldown: if the same signal fired on the same symbol
in the previous 10 trading days, the new firing is not a separate event (it is skipped in events and backtests).

| id | direction | fires on day t when |
|---|---|---|
| `golden_cross` | bullish | SMA50 > SMA200 today and SMA50 <= SMA200 yesterday |
| `death_cross` | bearish | SMA50 < SMA200 today and SMA50 >= SMA200 yesterday |
| `new_52w_high` | bullish | close > 52-week high (previous 252 closes), and it did not on day t−1 |
| `new_52w_low` | bearish | close < 52-week low (previous 252 closes), and it did not on day t−1 |
| `rsi_oversold` | bullish | RSI14 < 30 today and >= 30 yesterday (contrarian: "bounce candidate") |
| `rsi_overbought` | bearish | RSI14 > 70 today and <= 70 yesterday (contrarian: "stretched") |
| `macd_bull_cross` | bullish | MACD > signal today and MACD <= signal yesterday |
| `macd_bear_cross` | bearish | MACD < signal today and MACD >= signal yesterday |
| `volume_surge_up` | bullish | vol_ratio >= 2 and day change >= +2 % |
| `volume_surge_down` | bearish | vol_ratio >= 2 and day change <= −2 % |
| `cross_above_200` | bullish | close > SMA200 today and close <= SMA200 yesterday |
| `cross_below_200` | bearish | close < SMA200 today and close >= SMA200 yesterday |
| `pullback_bounce` | bullish | uptrend (SMA50 > SMA200 and close > SMA200), close > SMA50 today, and at least one of the previous 5 closes < its SMA50 |

## Backtest definitions

- Forward return for horizon h on day t: `close[t+h] / close[t] − 1`, in percent. Only days with a full forward window count.
- Event stats per (symbol, signal, h ∈ {5, 20, 60}) over the full history:
  `n` (events counted), `avg` (mean fwd return %), `med` (median %), `win` (% of events with fwd return > 0),
  `xs` (mean of fwd return minus SPY's fwd return over the same dates, %; `null` for SPY itself).
- Baseline per (symbol, h): over ALL days with a full window: `avg`, `win`. This is "what you got by buying on any random day".
- A signal "has an edge" only if it beats its baseline; the app shows both side by side.

## Files

### `data/meta.json` (pretty-printed)
```json
{
  "schema_version": 1,
  "generated_at": "2026-12-11T21:40:12Z",
  "as_of": "2026-12-11",
  "history_start": "2016-12-12",
  "source": "Yahoo Finance (via yfinance), end-of-day",
  "universe_count": 517,
  "signal_ids": ["golden_cross", "death_cross", "..."],
  "failed_symbols": []
}
```

### `data/universe.json`
Array, one entry per symbol (stocks and ETFs):
```json
[{"symbol":"AAPL","name":"Apple Inc.","type":"stock","sector":"Information Technology","industry":"Technology Hardware, Storage & Peripherals"},
 {"symbol":"SPY","name":"SPDR S&P 500 ETF","type":"etf","sector":null,"industry":null}]
```

### `data/snapshot.json` (the scanner table, latest day)
```json
{"as_of":"2026-12-11","rows":[
 {"symbol":"AAPL","close":231.45,"chg1d":0.85,"chg5d":2.1,"chg1m":4.3,"chg3m":-1.2,"chg6m":8.9,"chg1y":15.2,"ytd":12.0,
  "rsi14":58.3,"sma50":225.1,"sma200":210.7,"pct_from_52w_high":-3.4,"pct_from_52w_low":38.2,"vol_ratio":1.15,
  "trend":"up","score":74,"rs3m":2.5,
  "signals":[{"id":"macd_bull_cross","days_ago":1}]}
]}
```
- `rows` covers every symbol in universe.json (stocks and ETFs).
- `chgXd` = % change over 1/5/21/63/126/252 trading days; `ytd` from the last close of the previous year.
- `trend`: `"up"` if close > SMA50 > SMA200, `"down"` if close < SMA50 < SMA200, else `"mixed"`.
- `score` (0–100, integer): relative momentum rank among stocks only (ETFs get `null`): mean of the percentile ranks of
  chg3m, chg6m, chg1y and % distance of close above SMA200, times 100, rounded.
- `rs3m`: chg3m minus SPY's chg3m (relative strength vs the market).
- `signals`: signals that fired in the last 5 trading days (`days_ago` 0 = as_of day), newest first, cooldown applied.

### `data/market.json` (the overview page)
```json
{"as_of":"2026-12-11",
 "indices":[{"symbol":"SPY","name":"S&P 500","close":600.1,"chg1d":0.4,"chg5d":1.1,"chg1m":2.0,"chg3m":4.0,"chg1y":18.0,"ytd":17.5,
             "spark":[590.2, "... last 60 closes"]}],
 "sectors":[{"etf":"XLK","sector":"Information Technology","close":250.3,"chg1d":0.9,"chg5d":1.5,"chg1m":3.2,"chg3m":6.0,"ytd":20.1,
             "stocks":68,"pct_above_50":62.0,"pct_above_200":71.0,"avg_chg1d":0.8}],
 "breadth":{"advancers":312,"decliners":180,"unchanged":11,"pct_above_50":58.1,"pct_above_200":64.3,
            "new_highs":24,"new_lows":5,
            "history":{"d":["..."],"pct_above_50":["..."],"pct_above_200":["..."]}},
 "movers":{"gainers":[{"symbol":"XYZ","name":"...","close":10.0,"chg1d":8.1,"vol_ratio":3.2}],
           "losers":["... same shape"],
           "volume":["... same shape, sorted by vol_ratio"]}}
```
- `indices`: SPY, QQQ, DIA, IWM in that order. `sectors`: the 11 sector ETFs, `stocks` = number of S&P members in that sector,
  `pct_above_*` and `avg_chg1d` are computed from those member stocks.
- `breadth` uses stocks only. `history` = last 252 trading days. `new_highs`/`new_lows` = stocks whose `new_52w_high`/`new_52w_low`
  condition (close beyond the previous 252-day extreme) is true on as_of (no cooldown).
- `movers`: top 10 each, stocks only.

### `data/signal-stats.json` (the "does this signal work?" page)
Pooled over all stocks (not ETFs) and all events:
```json
{"as_of":"2026-12-11","history_start":"2016-12-12",
 "baseline":{"5":{"avg":0.3,"win":55.1},"20":{"avg":1.2,"win":58.0},"60":{"avg":3.5,"win":61.2}},
 "signals":{"golden_cross":{"5":{"n":1234,"avg":0.4,"med":0.3,"win":56.0,"xs":0.1},"20":{"...":0},"60":{"...":0}}},
 "recent_count":{"golden_cross":7}}
```
- `recent_count`: how many stocks have this signal in their snapshot `signals` (last 5 trading days).

### `data/stocks/<SYMBOL>.json` (one per symbol; loaded on the stock page)
```json
{"symbol":"AAPL","name":"Apple Inc.","type":"stock","sector":"Information Technology","industry":"...",
 "bars":{"d":["2016-12-12","..."],"o":[...],"h":[...],"l":[...],"c":[...],"v":[...]},
 "events":[{"s":"golden_cross","d":"2024-03-01","p":178.2,"r5":1.2,"r20":3.4,"r60":null}],
 "stats":{"golden_cross":{"5":{"n":6,"avg":0.9,"med":0.7,"win":66.7,"xs":0.3},"20":{"...":0},"60":{"...":0}}},
 "baseline":{"5":{"avg":0.4,"win":56.0},"20":{"...":0},"60":{"...":0}}}
```
- `bars` is columnar (same length arrays), oldest first, volumes as integers.
- `events`: every event of every signal over the full history (cooldown applied), oldest first; `rN` is null when the window is not complete.
- `stats`: only signals with at least 1 event; `stats[sig][h].n` may be small: the app must warn when n < 10.

## Live layer (browser only, optional)

The app works fully from the files above (end-of-day). If the user saves a free Finnhub API key in Settings
(stored only in their browser's localStorage, key `tr-finnhub-key`), the app adds live data from https://finnhub.io:
`/quote`, `/stock/market-status?exchange=US`, `/company-news`, `/news?category=general`, and the trades WebSocket
`wss://ws.finnhub.io?token=…`. Free-plan limit: 60 REST calls/min (the app stays under 50/min with a queue).
