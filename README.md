# Trend Radar

A personal web app for spotting trends and patterns in US stocks (the S&P 500 plus index and sector ETFs),
and for checking whether a pattern has actually worked in the past.

**Educational tool, not financial advice.** Past patterns do not guarantee future results.

## What it does

- **Overview**: indices, sector performance, market breadth, top movers, watchlist, signals fired today, market news.
- **Scanner**: every S&P 500 stock with trend, momentum score, RSI and recent signals; filters and one-click presets.
- **Stock page**: candlestick chart with moving averages, RSI, MACD and signal markers; a plain-English summary;
  how each signal did on this stock compared with buying on a random day.
- **Signal check**: what each of the 13 signals means and whether it beat a random day across all stocks.
- **Companion**: a daily "stocks to watch" briefing, rule-based: 5–8 setups with why, what to watch next and what could go wrong,
  plus the companion's own look-ahead-free track record (so far: no edge over the average stock).
- **My investments**: a practice portfolio; each position is tracked from its start date next to the same money in the S&P 500,
  with "what usually happens next" holding-period stats from history. Stored in the browser (export/import backup).
- **What if**: one-time and monthly investing since any date, vs the same plan in the S&P 500.
- **Compare**: up to 5 symbols on one %-change chart, with drawdown and volatility.
- **Alerts**: in-app only (toast, bell, optional browser notifications) for price levels, big moves, signals and earnings;
  checked against end-of-day data on every visit and against live prices while the site is open (with a Finnhub key).
- **Earnings warnings** on stock pages, the watchlist, the scanner and companion picks. **Saved scans** in the scanner.
- **Learn**: a beginner's guide.
- **Glossary**: 123 terms, searchable; underlined terms anywhere in the app open a short explanation when tapped.

## How it works

- `pipeline/` (Python) downloads 10 years of daily prices with yfinance, computes indicators, signals and backtests,
  and writes JSON files to `data/` (format: `docs/data-format.md`).
- `.github/workflows/deploy.yml` runs the pipeline every weekday after the US close and deploys the site to GitHub Pages.
  `data/` is generated there and never committed.
- The site (`index.html`, `js/`, `css/`) is plain HTML/CSS/JS with no build step.
- Live prices and news are optional: add your own free [Finnhub](https://finnhub.io) API key in Settings.
  The key is stored only in your browser.
- Earnings dates: the daily build fetches them from Finnhub when the repository secret `FINNHUB_KEY` is set
  (Settings → Secrets and variables → Actions). Without it, the browser fetches them with the user's own key.
- Browser storage keys: `tr-watchlist`, `tr-finnhub-key`, `tr-theme`, `tr-portfolio`, `tr-alerts`, `tr-saved-scans`, `tr-earnings-cache`.

## Run locally

```sh
python -m venv .venv
.venv/Scripts/python -m pip install -r pipeline/requirements.txt
.venv/Scripts/python -m pipeline.build          # full build into data/ (about a minute)
python -m http.server 8000                       # then open http://127.0.0.1:8000/
```

## Tests

```sh
.venv/Scripts/python -m pytest pipeline/tests -q     # pipeline unit tests
.venv/Scripts/python -m pipeline.check_data data     # validate generated data
node tests/check-glossary.mjs                        # glossary consistency
node --test tests/perf.test.mjs                      # investment math
node tests/make_fixtures.mjs                         # synthetic test data
node tests/smoke.mjs --data=data/                    # headless browser smoke test + screenshots
```

Set `TR_FINNHUB_KEY` in the environment to also run the live-data checks (`--only=live`).

## Credits

Charts by [TradingView Lightweight Charts™](https://www.tradingview.com/lightweight-charts/) (Apache-2.0, see `vendor/LICENSE`).
Market data: Yahoo Finance (end of day) and Finnhub (live, optional).
