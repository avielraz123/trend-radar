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

## Companion: `data/companion.json` (the "stocks to watch" briefing)

Written by `pipeline/companion.py` on every build. Rule-based (no AI, no forecast): a few S&P 500 stocks worth
*watching* (never "buy"), each with an explanation, plus an honest replay of how the same rules did in the past.
Stocks only (no ETFs). `rules_version` is 2 (1 = before the earnings penalty); change it when a rule below changes.

### Text markers

Every text field may mark jargon as `[[term-id|visible words]]`, e.g. `[[golden-cross|golden cross]]`. The web app turns
each marker into `<button type="button" class="term" data-term="term-id">visible words</button>` (visible words HTML-escaped).
Texts are plain text otherwise (no HTML). Only these ids are allowed: `golden-cross`, `death-cross`, `52-week-high`,
`52-week-low`, `rsi`, `overbought`, `oversold`, `macd`, `volume`, `volume-surge`, `moving-average`, `50-day-average`,
`200-day-average`, `uptrend`, `downtrend`, `pullback`, `breakout`, `momentum`, `momentum-score`, `relative-strength`,
`win-rate`, `baseline`, `backtest`, `sector`, `breadth`, `support`, `resistance`, `volatility`, `stop-loss`, `risk-reward`,
`diversification`, `earnings`.

### Picking rules (day t = `as_of`; the replay applies the same rules to past days)

A stock is a **candidate** when it has a close, SMA50 and SMA200 on day t and at least one setup below is true.
"Fired in the last 5 trading days" means an event (cooldown applied) with `days_ago` 0–4; the most recent one is used.
`trend` is the snapshot definition.

| setup id | label | risk | true when |
|---|---|---|---|
| `breakout` | Breakout to a new high | normal | `new_52w_high` fired in the last 5 days, trend is `up`, and close ≥ the 52-week high that was broken (the previous-252-day high on the event day) |
| `pullback` | Pullback in an uptrend | normal | `pullback_bounce` fired in the last 5 days and trend is `up` |
| `trend_turn` | Trend turning up | normal | close > SMA50 and close > SMA200, and one of: `golden_cross` fired; `cross_above_200` fired; `macd_bull_cross` fired while SMA50 < SMA200 and SMA50 is higher than 10 trading days ago |
| `oversold` | Oversold bounce candidate | higher | `rsi_oversold` fired in the last 5 days, SMA50 > SMA200 and close ≥ SMA200 |

**Evidence points** of one (stock, setup, signal); a stock with several options keeps the one with the most points:

| factor | points |
|---|---|
| freshness | 15 / 12 / 9 / 6 / 3 for `days_ago` 0 / 1 / 2 / 3 / 4 |
| trend | 15 if trend is `up`; else 8 if close > SMA50 and close > SMA200; else 4 if close > SMA200 |
| momentum | `score` × 0.15 (0–15) |
| relative strength | min(`rs3m`, 20) × 0.5 when `rs3m` > 0 (0–10) |
| historical edge | (clamp(Δwin, −10, 10) + 5 × clamp(Δavg, −2, 2)) × weight, i.e. −20…+20. Δwin / Δavg = the signal's win rate / average return minus the baseline's, 20-day horizon. Source `stock` (this stock's own events and own baseline) when the stock has ≥ 10 finished cases, weight = min(1, n / 30); else source `pooled` (all stocks, as in signal-stats.json), weight 0.5 |
| volume confirmation | +5 if `vol_ratio` on the signal day ≥ 1.5 or `volume_surge_up` fired in the last 5 days |
| sector | +5 if ≥ 60 % of the sector's stocks are above their SMA50; −5 if < 40 % |
| overbought | −10 if RSI14 > 75 |
| overextended | −10 if close is more than 15 % above SMA50; −5 if more than 8 % |
| thin history | −3 if the stock has fewer than 5 finished cases of the signal |
| earnings | −8 ("Earnings report within 7 days") if the stock's next earnings report is 0–7 calendar days after `as_of`. Only on `as_of` and only when `earnings.json` was built (`earnings_checked`); never in a replayed briefing (see "Earnings in the companion") |

Each factor is rounded to 1 decimal, the total too. A "finished case" on day t is an event whose 20-day forward return
is already known on day t (event day + 20 bars ≤ t). On `as_of` these are exactly the `stats[signal]["20"]` numbers of
`stocks/<SYMBOL>.json` (or of `signal-stats.json` for `pooled`).

**Evidence level**: `stronger` ("Stronger evidence") from 58 points, and only if the setup's risk is `normal` and
Δwin > 0 and Δavg > 0 (otherwise it is `some`); `some` ("Some evidence") from 48; `thin` ("Thin evidence") from 40.
Below 40 points the candidate is dropped.

**Selection**: sort by points (best first, ties by symbol), skip a stock when 2 picks of its sector are already in,
stop at 8 picks. Fewer (or zero) picks on a day with few good setups: the list is never padded.

### File format
```json
{"as_of":"2026-12-11","rules_version":2,"earnings_checked":true,
 "intro":"The latest scan found 23 stocks with a fresh bullish setup, and 9 of them had enough evidence ... [[breadth|breadth]] ...",
 "candidates":23,"qualified":9,
 "picks":[
  {"symbol":"LUV","name":"Southwest Airlines","sector":"Industrials",
   "setup":"pullback","setup_label":"Pullback in an uptrend","risk":"normal",
   "signal":"pullback_bounce","days_ago":0,
   "evidence":{"level":"some","label":"Some evidence","points":53.2,
               "factors":[{"label":"Fresh signal (latest day)","points":15},{"label":"Full uptrend","points":15}]},
   "headline":"Dipped below its 50-day average and climbed back above it on the latest trading day",
   "why":["2-4 bullets with concrete numbers"],
   "watch":["2-3 checkable things with price levels"],
   "risks":["1-3 honest risks, always at least one"],
   "track":{"source":"stock","signal":"pullback_bounce","h":20,"n":16,"stock_n":16,
            "win":50.0,"avg":1.21,"base_win":51.36,"base_avg":0.63,
            "text":"After a [[pullback|pullback]] bounce, LUV was higher 1 month later in 50% of 16 cases, vs 51% on [[baseline|a random day]] ..."},
   "close":43.74,"sma50":43.73,"sma200":42.76,"rsi14":52.1,"score":57,"rs3m":17.8,
   "earnings":{"date":"2026-12-15","hour":"amc"}}],
 "rules":{"setups":[{"id":"breakout","label":"Breakout to a new high","risk":"normal","signals":["new_52w_high"],"criteria":"..."}],
          "ranking":["one sentence per ranking factor"],"limits":["one sentence per limit"]},
 "recent":{"days":20,"to":"2026-12-11",
   "summary":{"5":{"briefings":5,"briefings_without_picks":0,"picks":38,"up":23,"down":15,"avg":1.2,"spy_avg":0.8,"base_avg":0.9},"20":{"...":0}},
   "briefings":[{"d":"2026-12-10","days_ago":1,"spy":0.31,"base":0.12,"avg":0.4,"up":5,"down":3,
                 "picks":[{"symbol":"LUV","setup":"pullback","level":"some","close":43.1,"ret":1.48}]}],
   "notes":["caveats shown on the page"]},
 "track_record":{
   "verdict":{"kind":"same","text":"One month later the average pick had moved +1.1% ..."},
   "from":"2019-12-17","to":"2026-12-04","step_days":5,"dates":351,"dates_without_picks":2,"picks":2569,"avg_picks":7.3,
   "horizons":{"5":{"n":2569,"avg":0.29,"med":0.28,"win":53.33,"base_avg":0.32,"base_win":53.78,
                    "spy_avg":0.26,"spy_win":61.62,"beat_spy":49.36,"dates":349,"dates_beat_base":46.7},"20":{"...":0},"60":{"...":0}},
   "by_setup":{"breakout":{"n":964,"avg":0.66,"win":53.94,"base_avg":0.98,"spy_avg":0.8},"pullback":{"...":0},"trend_turn":{"...":0},"oversold":{"...":0}},
   "by_level":{"stronger":{"...":0},"some":{"...":0},"thin":{"...":0}},
   "by_year":[{"year":2020,"n":356,"avg":2.12,"win":56.46,"base_avg":2.28,"spy_avg":1.72}],
   "recent":[{"d":"2026-11-12","symbol":"SNPS","setup":"pullback","r20":-5.98,"base20":-4.16}],
   "notes":["caveats shown on the page"]},
 "track_record_note":null}
```
- `candidates` = stocks with at least one setup; `qualified` = those with ≥ 40 points; `picks` ≤ `qualified` ≤ `candidates`.
- `picks` are sorted best first (≤ 8, ≤ 2 per `sector`, unique symbols). `sector` is the universe sector (`"Other"` if null).
  `close`, `sma50`, `sma200`, `rsi14`, `score`, `rs3m` equal the snapshot row. `signal` + `days_ago` appear in the snapshot row's `signals`.
- `evidence.factors`: the points table above, only the factors that applied; they add up to `evidence.points`.
- `track`: the "historical edge" numbers used for ranking (`h` is always 20). `source` says whose record it is; `n` = cases in that
  record; `stock_n` = the stock's own finished cases (always given). `win`/`avg` vs `base_win`/`base_avg` (the same source's baseline).
  All `null` only when `n` is 0.
- `intro`: one paragraph: how many setups were found and passed, the dominant setup type / sectors, and one line of market
  context from `market.json` (`breadth.pct_above_50`).
- `rules`: the texts of the "How the companion picks" box (same content as the tables above, in plain words).
- `earnings_checked`: `true` when this build had an earnings calendar (`earnings.json` exists), else `false`.
- `picks[].earnings`: `{date, hour}` of the stock's next earnings report when it is 0–14 calendar days after `as_of`,
  else `null` (always `null` when `earnings_checked` is `false`). Same `date` / `hour` as the item in `earnings.json`.

### Earnings in the companion

- "Next report" of a stock = its first item in `earnings.json` with `date` ≥ `as_of`; an item dated `as_of` itself only counts
  when its `hour` is `"amc"` or `""` (a report from before or during that session is already in the closing price).
- 0–14 calendar days after `as_of`: the pick carries `earnings` (the page shows the date as a badge).
- 0–7 calendar days after `as_of`: also the −8 points factor "Earnings report within 7 days" (it can lower the evidence level,
  move the stock down the list, or drop it below 40 points), one extra entry in `risks`
  ("Reports [[earnings|earnings]] on Tue, Dec 15 after the close: stocks often move sharply on earnings, in either direction, ..."),
  placed right after the setup's own risk, and a sentence in `intro`. `hour` words: `bmo` "before the market opens",
  `amc` "after the close", `dmh` "during market hours", `""` nothing.
- Earnings dates are not available for past days. `recent` and `track_record` therefore replay the rules WITHOUT the earnings
  factor, for every day. A replayed briefing can differ slightly from the one that was shown on that day.

### `recent` (scoreboard: how the briefings of the last 20 trading days are doing)

- The picking rules (without earnings) are replayed for each of the 20 trading days before `as_of` (`days_ago` 1 … 20; `as_of`
  itself is left out because its return would be 0), with the same no-look-ahead guarantee as `track_record`.
  `briefings` is newest first and holds every trading day, also the days without picks (`picks: []`, `avg: null`).
- Per pick: `close` = its close on the briefing day `d`, `ret` = % change from that close to the latest close (`as_of`);
  `null` only if the stock has no bar on `as_of`. Picks are in briefing order (best first).
- Per briefing: `spy` = SPY over the same span, `base` = the average of all stocks that had an SMA200 on day `d` over the same
  span ("the average stock"), `avg` = mean `ret` of its picks, `up` / `down` = picks with `ret` > 0 / < 0.
- `summary["5"]` / `summary["20"]`: the briefings with `days_ago` ≤ 5 / ≤ 20 pooled (a stock that was on several briefings
  counts once per briefing): `briefings`, `briefings_without_picks`, `picks` (with a `ret`), `up`, `down`, `avg` (mean `ret`),
  `spy_avg` and `base_avg` (each pick's briefing `spy` / `base`, averaged over the picks). The averages are `null` without picks.
- `notes`: the caveats shown on the page (short spans are mostly noise; overlapping picks; no earnings data in replays).
- `recent` is `null` only when the build has fewer than 2 trading days or no stocks. A small build may hold fewer than 20 briefings.

### `track_record` (replay of past briefings, no look-ahead)

- The picking rules are replayed on every 5th trading day counted back from `as_of` (`step_days` 5, so the last replayed day is
  `as_of` − 5 bars), not earlier than 756 trading days after the start of the history (warm-up, so the statistics have data).
  One briefing per 5 days means every signal is judged once.
- **No look-ahead**: on a replayed day t the rules read only values of day t or earlier. Indicators and `score` are those of
  day t; the "historical edge" uses only finished cases (outcome known on day t), per stock and pooled, and the baselines
  likewise. `pipeline/tests/test_companion.py` rebuilds from price history cut off at day t and requires identical picks.
- `horizons[h]` (h = 5, 20, 60), over the picks whose h-day forward return exists: `n`, `avg`, `med`, `win` of the picks;
  `base_avg` / `base_win` = for each pick, the mean forward return / share of risers among ALL stocks with an SMA200 on the same day
  ("the average stock"), averaged over the picks; `spy_avg` / `spy_win` = SPY over the same days; `beat_spy` = % of picks that beat SPY;
  `dates` = replayed days with at least one such pick; `dates_beat_base` = % of those days on which the picks' mean beat the average stock.
- `by_setup`, `by_level`, `by_year`: the 20-day numbers (`n`, `avg`, `win`, `base_avg`, `spy_avg`) split by setup id, evidence level,
  and calendar year of the replayed day. `recent`: the last (up to 12) replayed picks with a known 20-day return, newest first
  (`r20` = the pick, `base20` = the average stock).
- `verdict`: `kind` is `better` (20-day `avg` − `base_avg` ≥ 0.3 and `dates_beat_base` ≥ 52), `worse` (difference ≤ −0.3 or
  `dates_beat_base` < 45), else `same`; `na` when nothing is finished. `text` says it in plain words.
- Known limits, also listed in `notes`: the universe is today's S&P 500 (survivorship bias lifts picks and baseline alike), no
  trading costs, and past results do not guarantee future results.
- `track_record` is `null` (and `track_record_note` explains why) when there are fewer than 20 replay days or 30 replayed picks,
  e.g. in a small `--symbols` build. A full build must have one.

## Earnings calendar (schema_version 1)

### `data/earnings.json` (optional; written only when the pipeline has a Finnhub key in env `FINNHUB_KEY`)
Upcoming and very recent earnings reports for universe stocks, from Finnhub `/calendar/earnings` (one call covering
7 days back to 45 days ahead of as_of; written by `pipeline/earnings.py`):
```json
{"as_of":"2026-12-11","generated_at":"2026-12-11T21:40:12Z","source":"Finnhub earnings calendar",
 "from":"2026-12-04","to":"2027-01-25",
 "items":[{"symbol":"AAPL","date":"2027-01-29","hour":"amc","eps_estimate":2.35,"eps_actual":null,"quarter":1,"year":2027}]}
```
- `hour`: `"bmo"` (before market open), `"amc"` (after market close), `"dmh"` (during market hours) or `""` (unknown).
- Only universe stocks; sorted by date then symbol; at most one entry per symbol per date.
- If the file is missing (no key in CI), the browser builds the same shape itself from the user's own Finnhub key
  (js/earnings.js), cached in localStorage for 12 hours. With neither, earnings features show "not available".
- "Earnings soon" = a report within the next 7 calendar days (counting today).
- `from` = as_of − 7 calendar days, `to` = as_of + 45 calendar days; every item's `date` lies inside. `eps_estimate` / `eps_actual`
  are numbers (4 decimals) or `null`; `quarter` (1–4) and `year` are the company's fiscal period, or `null`.
- Pipeline behaviour: the key is read from env `FINNHUB_KEY` and sent in the `X-Finnhub-Token` header (never in a URL, never
  logged). One request normally covers the range; if an answer looks cut off (≥ 1,400 rows) the range is split in halves
  (at most 40 requests). No key, an HTTP error or a network error = one log line, no `earnings.json` (an older one in the
  output folder is deleted), and the build continues. `pipeline/check_data.py` validates the file when it exists.
- The companion uses this file for its earnings badge, risk bullet and ranking penalty: see "Earnings in the companion".
