// Generates synthetic fixture data that follows docs/data-format.md exactly.
// Usage: node tests/make_fixtures.mjs [outDir]   (default: tests/fixtures/data)
// Prices are a seeded random walk: realistic in shape, NOT real market data.
import { mkdirSync, writeFileSync, rmSync, copyFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { sma, rsi, macd, rollingExtremes } from '../js/indicators.js';

const here = dirname(fileURLToPath(import.meta.url));
const out = resolve(process.argv[2] || join(here, 'fixtures', 'data'));
const N_DAYS = 780;

const SIGNAL_IDS = ['golden_cross', 'death_cross', 'new_52w_high', 'new_52w_low', 'rsi_oversold', 'rsi_overbought',
  'macd_bull_cross', 'macd_bear_cross', 'volume_surge_up', 'volume_surge_down', 'cross_above_200', 'cross_below_200', 'pullback_bounce'];

const ETFS = [
  ['SPY', 'S&P 500', 'SPDR S&P 500 ETF', 520], ['QQQ', 'Nasdaq-100', 'Invesco QQQ Trust', 440], ['DIA', 'Dow 30', 'SPDR Dow Jones Industrial Average ETF', 390], ['IWM', 'Russell 2000', 'iShares Russell 2000 ETF', 200],
  ['XLK', 'Information Technology', 'Technology Select Sector SPDR', 190], ['XLF', 'Financials', 'Financial Select Sector SPDR', 40], ['XLV', 'Health Care', 'Health Care Select Sector SPDR', 140],
  ['XLY', 'Consumer Discretionary', 'Consumer Discretionary Select Sector SPDR', 180], ['XLP', 'Consumer Staples', 'Consumer Staples Select Sector SPDR', 75], ['XLE', 'Energy', 'Energy Select Sector SPDR', 88],
  ['XLI', 'Industrials', 'Industrial Select Sector SPDR', 120], ['XLB', 'Materials', 'Materials Select Sector SPDR', 85], ['XLU', 'Utilities', 'Utilities Select Sector SPDR', 70],
  ['XLRE', 'Real Estate', 'Real Estate Select Sector SPDR', 40], ['XLC', 'Communication Services', 'Communication Services Select Sector SPDR', 80],
];
const STOCKS = [
  ['AAPL', 'Apple Inc.', 'Information Technology', 'Technology Hardware, Storage & Peripherals', 150, 0.0007, 0.016],
  ['MSFT', 'Microsoft', 'Information Technology', 'Systems Software', 300, 0.0006, 0.015],
  ['NVDA', 'Nvidia', 'Information Technology', 'Semiconductors', 40, 0.0016, 0.03],
  ['AMZN', 'Amazon', 'Consumer Discretionary', 'Broadline Retail', 120, 0.0006, 0.02],
  ['TSLA', 'Tesla, Inc.', 'Consumer Discretionary', 'Automobile Manufacturers', 220, 0.0003, 0.035],
  ['GOOGL', 'Alphabet Inc. (Class A)', 'Communication Services', 'Interactive Media & Services', 110, 0.0006, 0.018],
  ['META', 'Meta Platforms', 'Communication Services', 'Interactive Media & Services', 250, 0.0009, 0.022],
  ['JPM', 'JPMorgan Chase', 'Financials', 'Diversified Banks', 140, 0.0005, 0.014],
  ['BRK.B', 'Berkshire Hathaway', 'Financials', 'Multi-Sector Holdings', 330, 0.0004, 0.01],
  ['JNJ', 'Johnson & Johnson', 'Health Care', 'Pharmaceuticals', 160, 0.0000, 0.01],
  ['PFE', 'Pfizer', 'Health Care', 'Pharmaceuticals', 42, -0.0007, 0.015],
  ['XOM', 'ExxonMobil', 'Energy', 'Integrated Oil & Gas', 105, 0.0002, 0.016],
  ['KO', 'Coca-Cola Company (The)', 'Consumer Staples', 'Soft Drinks & Non-alcoholic Beverages', 60, 0.0002, 0.009],
  ['CAT', 'Caterpillar Inc.', 'Industrials', 'Construction Machinery & Heavy Transportation Equipment', 240, 0.0007, 0.018],
  ['INTC', 'Intel', 'Information Technology', 'Semiconductors', 34, -0.0006, 0.025],
  ['NEE', 'NextEra Energy', 'Utilities', 'Multi-Utilities', 75, 0.0001, 0.014],
  ['LIN', 'Linde plc', 'Materials', 'Industrial Gases', 350, 0.0004, 0.012],
  ['PLD', 'Prologis', 'Real Estate', 'Industrial REITs', 120, 0.0000, 0.016],
];

function mulberry32(a) {
  return () => { a |= 0; a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
const rand = mulberry32(20261212);
const gauss = () => { let u = 0, v = 0; while (!u) u = rand(); while (!v) v = rand(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v); };
const r2 = (v) => (v === null || !Number.isFinite(v) ? null : Math.round(v * 100) / 100);
const rp = (v) => (v === null || !Number.isFinite(v) ? null : (Math.abs(v) < 1 ? Math.round(v * 1e4) / 1e4 : Math.round(v * 100) / 100));
const mean = (a) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : null);
const median = (a) => { if (!a.length) return null; const s = [...a].sort((x, y) => x - y); const m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };

// trading days: weekdays ending at the last weekday on or before today (UTC)
const days = [];
{ const d = new Date(); d.setUTCHours(0, 0, 0, 0);
  while (days.length < N_DAYS) { const wd = d.getUTCDay(); if (wd !== 0 && wd !== 6) days.unshift(d.toISOString().slice(0, 10)); d.setUTCDate(d.getUTCDate() - 1); } }
const asOf = days[days.length - 1];

// shared market factor with slow regime drift so trends and crosses appear
const mkt = []; { let regime = 0.0005; for (let i = 0; i < N_DAYS; i++) { if (i % 90 === 0) regime = 0.0005 + gauss() * 0.0009; mkt.push(regime + gauss() * 0.008); } }

function makeBars(start, drift, vol, beta) {
  const o = [], h = [], l = [], c = [], v = [];
  let price = start; const baseVol = Math.round(2e6 + rand() * 4e7);
  let own = 0;
  for (let i = 0; i < N_DAYS; i++) {
    if (i % 70 === 0) own = gauss() * 0.0012;
    let ret = drift + own + beta * mkt[i] + gauss() * vol * 0.8;
    let vmul = Math.exp(gauss() * 0.3);
    if (rand() < 0.012) { ret += (rand() < 0.5 ? -1 : 1) * (0.04 + rand() * 0.06); vmul *= 2.5 + rand() * 2; } // "earnings" days
    const open = price * (1 + gauss() * vol * 0.25);
    const close = Math.max(0.5, price * (1 + ret));
    const hi = Math.max(open, close) * (1 + Math.abs(gauss()) * vol * 0.4);
    const lo = Math.min(open, close) * (1 - Math.abs(gauss()) * vol * 0.4);
    o.push(rp(open)); h.push(rp(hi)); l.push(rp(lo)); c.push(rp(close)); v.push(Math.round(baseVol * vmul));
    price = close;
  }
  return { d: days, o, h, l, c, v };
}

function analyse(bars) {
  const c = bars.c, v = bars.v, n = c.length;
  const s50 = sma(c, 50), s200 = sma(c, 200), r = rsi(c, 14), m = macd(c), ext = rollingExtremes(c, 252);
  const volRatio = c.map((_, i) => { if (i < 20) return null; let s = 0; for (let j = i - 20; j < i; j++) s += v[j]; return v[i] / (s / 20); });
  const chg = c.map((x, i) => (i ? (x / c[i - 1] - 1) * 100 : null));
  const ok = (...xs) => xs.every((x) => x !== null && x !== undefined);
  const cond = {
    golden_cross: (i) => ok(s50[i], s200[i], s50[i - 1], s200[i - 1]) && s50[i] > s200[i] && s50[i - 1] <= s200[i - 1],
    death_cross: (i) => ok(s50[i], s200[i], s50[i - 1], s200[i - 1]) && s50[i] < s200[i] && s50[i - 1] >= s200[i - 1],
    new_52w_high: (i) => ok(ext.hi[i]) && c[i] > ext.hi[i] && !(ok(ext.hi[i - 1]) && c[i - 1] > ext.hi[i - 1]),
    new_52w_low: (i) => ok(ext.lo[i]) && c[i] < ext.lo[i] && !(ok(ext.lo[i - 1]) && c[i - 1] < ext.lo[i - 1]),
    rsi_oversold: (i) => ok(r[i], r[i - 1]) && r[i] < 30 && r[i - 1] >= 30,
    rsi_overbought: (i) => ok(r[i], r[i - 1]) && r[i] > 70 && r[i - 1] <= 70,
    macd_bull_cross: (i) => ok(m.line[i], m.line[i - 1]) && m.line[i] > m.signal[i] && m.line[i - 1] <= m.signal[i - 1],
    macd_bear_cross: (i) => ok(m.line[i], m.line[i - 1]) && m.line[i] < m.signal[i] && m.line[i - 1] >= m.signal[i - 1],
    volume_surge_up: (i) => ok(volRatio[i]) && volRatio[i] >= 2 && chg[i] >= 2,
    volume_surge_down: (i) => ok(volRatio[i]) && volRatio[i] >= 2 && chg[i] <= -2,
    cross_above_200: (i) => ok(s200[i], s200[i - 1]) && c[i] > s200[i] && c[i - 1] <= s200[i - 1],
    cross_below_200: (i) => ok(s200[i], s200[i - 1]) && c[i] < s200[i] && c[i - 1] >= s200[i - 1],
    pullback_bounce: (i) => { if (!ok(s50[i], s200[i]) || i < 5 || !ok(s50[i - 5])) return false;
      if (!(s50[i] > s200[i] && c[i] > s200[i] && c[i] > s50[i])) return false;
      for (let j = i - 5; j < i; j++) if (c[j] < s50[j]) return true; return false; },
  };
  const fwd = (i, hz) => (i + hz < n ? (c[i + hz] / c[i] - 1) * 100 : null);
  const events = [];
  for (const id of SIGNAL_IDS) {
    let last = -99; let prevTrue = false;
    for (let i = 1; i < n; i++) {
      const t = cond[id](i);
      // pullback_bounce is a state; it "fires" when the condition becomes true
      const fires = id === 'pullback_bounce' ? t && !prevTrue : t;
      prevTrue = t;
      if (!fires) continue;
      if (i - last <= 10) continue; // cooldown
      last = i;
      events.push({ s: id, i, d: days[i], p: c[i], r5: r2(fwd(i, 5)), r20: r2(fwd(i, 20)), r60: r2(fwd(i, 60)) });
    }
  }
  events.sort((a, b) => a.i - b.i);
  return { s50, s200, r, volRatio, chg, ext, events, fwd };
}

const universe = [];
const all = {};
for (const [sym, , name, start] of ETFS) {
  universe.push({ symbol: sym, name, type: 'etf', sector: null, industry: null });
  all[sym] = { bars: makeBars(start, 0.0002, sym === 'SPY' ? 0.003 : 0.007, 1) };
}
for (const [sym, name, sector, industry, start, drift, vol] of STOCKS) {
  universe.push({ symbol: sym, name, type: 'stock', sector, industry });
  all[sym] = { bars: makeBars(start, drift, vol, 0.6 + rand() * 0.8) };
}
for (const u of universe) Object.assign(all[u.symbol], analyse(all[u.symbol].bars), { info: u });

const spy = all.SPY;
function statsFor(a, isSpy) {
  const stats = {}; const baseline = {};
  for (const hz of [5, 20, 60]) {
    const allF = []; for (let i = 0; i < N_DAYS - hz; i++) allF.push(a.fwd(i, hz));
    baseline[hz] = { avg: r2(mean(allF)), win: r2(allF.filter((x) => x > 0).length / allF.length * 100) };
  }
  for (const id of SIGNAL_IDS) {
    const evs = a.events.filter((e) => e.s === id); if (!evs.length) continue;
    stats[id] = {};
    for (const hz of [5, 20, 60]) {
      const done = evs.filter((e) => e.i + hz < N_DAYS); const f = done.map((e) => a.fwd(e.i, hz));
      stats[id][hz] = { n: f.length, avg: r2(mean(f)), med: r2(median(f)), win: f.length ? r2(f.filter((x) => x > 0).length / f.length * 100) : null,
        xs: isSpy || !f.length ? null : r2(mean(done.map((e) => a.fwd(e.i, hz) - spy.fwd(e.i, hz)))) };
    }
  }
  return { stats, baseline };
}

rmSync(out, { recursive: true, force: true });
mkdirSync(join(out, 'stocks'), { recursive: true });
const L = N_DAYS - 1;
const pct = (c, k) => (L - k >= 0 ? r2((c[L] / c[L - k] - 1) * 100) : null);
const yearStartIdx = days.findIndex((d) => d.slice(0, 4) === asOf.slice(0, 4)) - 1;
const rows = [];
for (const u of universe) {
  const a = all[u.symbol]; const c = a.bars.c;
  const { stats, baseline } = statsFor(a, u.symbol === 'SPY');
  writeFileSync(join(out, 'stocks', `${u.symbol}.json`), JSON.stringify({ ...u, bars: a.bars,
    events: a.events.map(({ i, ...e }) => e), stats, baseline }));
  let hi = -Infinity, lo = Infinity; for (let j = L - 252; j < L; j++) { hi = Math.max(hi, c[j]); lo = Math.min(lo, c[j]); }
  const trend = c[L] > a.s50[L] && a.s50[L] > a.s200[L] ? 'up' : c[L] < a.s50[L] && a.s50[L] < a.s200[L] ? 'down' : 'mixed';
  const sigs = a.events.filter((e) => L - e.i <= 4).map((e) => ({ id: e.s, days_ago: L - e.i })).sort((x, y) => x.days_ago - y.days_ago);
  rows.push({ symbol: u.symbol, close: c[L], chg1d: pct(c, 1), chg5d: pct(c, 5), chg1m: pct(c, 21), chg3m: pct(c, 63), chg6m: pct(c, 126), chg1y: pct(c, 252),
    ytd: yearStartIdx >= 0 ? r2((c[L] / c[yearStartIdx] - 1) * 100) : null,
    rsi14: r2(a.r[L]), sma50: rp(a.s50[L]), sma200: rp(a.s200[L]), pct_from_52w_high: r2((c[L] / hi - 1) * 100), pct_from_52w_low: r2((c[L] / lo - 1) * 100),
    vol_ratio: r2(a.volRatio[L]), trend, score: null, rs3m: null, signals: sigs });
}
const bySym = Object.fromEntries(rows.map((r) => [r.symbol, r]));
const stockRows = rows.filter((r) => all[r.symbol].info.type === 'stock');
const rank = (key) => { const vals = stockRows.map(key); return (v) => vals.filter((x) => x <= v).length / vals.length; };
const above200 = (r) => (r.close / r.sma200 - 1) * 100;
const rk = [rank((r) => r.chg3m), rank((r) => r.chg6m), rank((r) => r.chg1y), rank(above200)];
for (const r of rows) {
  r.rs3m = r2(r.chg3m - bySym.SPY.chg3m);
  if (all[r.symbol].info.type === 'stock') r.score = Math.round((rk[0](r.chg3m) + rk[1](r.chg6m) + rk[2](r.chg1y) + rk[3](above200(r))) / 4 * 100);
}
writeFileSync(join(out, 'snapshot.json'), JSON.stringify({ as_of: asOf, rows }));
writeFileSync(join(out, 'universe.json'), JSON.stringify(universe));

// market.json
const stocks = STOCKS.map((s) => all[s[0]]);
const breadthAt = (i, arr) => r2(stocks.filter((a) => a[arr][i] !== null && a.bars.c[i] > a[arr][i]).length / stocks.length * 100);
const hist = { d: [], pct_above_50: [], pct_above_200: [] };
for (let i = N_DAYS - 252; i < N_DAYS; i++) { hist.d.push(days[i]); hist.pct_above_50.push(breadthAt(i, 's50')); hist.pct_above_200.push(breadthAt(i, 's200')); }
const mover = (r) => ({ symbol: r.symbol, name: all[r.symbol].info.name, close: r.close, chg1d: r.chg1d, vol_ratio: r.vol_ratio });
const market = {
  as_of: asOf,
  indices: ETFS.slice(0, 4).map(([sym, short]) => { const r = bySym[sym]; return { symbol: sym, name: short, close: r.close, chg1d: r.chg1d, chg5d: r.chg5d, chg1m: r.chg1m, chg3m: r.chg3m, chg1y: r.chg1y, ytd: r.ytd, spark: all[sym].bars.c.slice(-60) }; }),
  sectors: ETFS.slice(4).map(([sym, sector]) => { const r = bySym[sym]; const mem = stockRows.filter((x) => all[x.symbol].info.sector === sector);
    return { etf: sym, sector, close: r.close, chg1d: r.chg1d, chg5d: r.chg5d, chg1m: r.chg1m, chg3m: r.chg3m, ytd: r.ytd, stocks: mem.length,
      pct_above_50: mem.length ? r2(mem.filter((x) => x.close > x.sma50).length / mem.length * 100) : null,
      pct_above_200: mem.length ? r2(mem.filter((x) => x.close > x.sma200).length / mem.length * 100) : null,
      avg_chg1d: mem.length ? r2(mean(mem.map((x) => x.chg1d))) : null }; }),
  breadth: { advancers: stockRows.filter((r) => r.chg1d > 0).length, decliners: stockRows.filter((r) => r.chg1d < 0).length, unchanged: stockRows.filter((r) => r.chg1d === 0).length,
    pct_above_50: breadthAt(L, 's50'), pct_above_200: breadthAt(L, 's200'),
    new_highs: stocks.filter((a) => a.bars.c[L] > a.ext.hi[L]).length, new_lows: stocks.filter((a) => a.bars.c[L] < a.ext.lo[L]).length, history: hist },
  movers: { gainers: [...stockRows].sort((a, b) => b.chg1d - a.chg1d).slice(0, 10).map(mover), losers: [...stockRows].sort((a, b) => a.chg1d - b.chg1d).slice(0, 10).map(mover),
    volume: [...stockRows].sort((a, b) => b.vol_ratio - a.vol_ratio).slice(0, 10).map(mover) },
};
writeFileSync(join(out, 'market.json'), JSON.stringify(market));

// signal-stats.json (pooled over stocks)
const pooled = { as_of: asOf, history_start: days[0], baseline: {}, signals: {}, recent_count: {} };
for (const hz of [5, 20, 60]) { const f = []; for (const a of stocks) for (let i = 0; i < N_DAYS - hz; i++) f.push(a.fwd(i, hz)); pooled.baseline[hz] = { avg: r2(mean(f)), win: r2(f.filter((x) => x > 0).length / f.length * 100) }; }
for (const id of SIGNAL_IDS) {
  pooled.signals[id] = {};
  for (const hz of [5, 20, 60]) { const f = [], x = [];
    for (const a of stocks) for (const e of a.events) if (e.s === id && e.i + hz < N_DAYS) { f.push(a.fwd(e.i, hz)); x.push(a.fwd(e.i, hz) - spy.fwd(e.i, hz)); }
    pooled.signals[id][hz] = { n: f.length, avg: r2(mean(f)), med: r2(median(f)), win: f.length ? r2(f.filter((v) => v > 0).length / f.length * 100) : null, xs: r2(mean(x)) }; }
  pooled.recent_count[id] = stockRows.filter((r) => r.signals.some((s) => s.id === id)).length;
}
writeFileSync(join(out, 'signal-stats.json'), JSON.stringify(pooled));
writeFileSync(join(out, 'meta.json'), JSON.stringify({ schema_version: 1, generated_at: new Date().toISOString().replace(/\.\d+Z$/, 'Z'), as_of: asOf, history_start: days[0],
  source: 'SYNTHETIC FIXTURE DATA (random walk), not real prices', universe_count: universe.length, signal_ids: SIGNAL_IDS, failed_symbols: [] }, null, 2));

// ---------------------------------------------------------------------------------------------
// companion.json ("data/companion.json" in docs/data-format.md). The picks follow the contract's
// rules and formulas on the fixture prices. The track record is NOT a real replay here: its
// numbers are made up (but shaped exactly like the real file) so the page can be tested.
const r1 = (v) => Math.round(v * 10) / 10;
const clampN = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const money = (v) => '$' + v.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const signedPct = (v) => (Number(Math.abs(v).toFixed(1)) === 0 ? '0.0%' : `${v > 0 ? '+' : '−'}${Math.abs(v).toFixed(1)}%`);
const A50 = (v) => `[[50-day-average|50-day average]] (${money(v)})`;
const A200 = (v) => `[[200-day-average|200-day average]] (${money(v)})`;
const C_SETUPS = [
  { id: 'breakout', label: 'Breakout to a new high', risk: 'normal', signals: ['new_52w_high'],
    criteria: 'The stock closed at a new [[52-week-high|52-week high]] in the last 5 trading days, it is in an [[uptrend|uptrend]], and the price is still at or above the old high it broke.' },
  { id: 'pullback', label: 'Pullback in an uptrend', risk: 'normal', signals: ['pullback_bounce'],
    criteria: 'A stock in an [[uptrend|uptrend]] dipped below its [[50-day-average|50-day average]] and closed back above it in the last 5 trading days (a [[pullback|pullback]] bounce).' },
  { id: 'trend_turn', label: 'Trend turning up', risk: 'normal', signals: ['golden_cross', 'cross_above_200', 'macd_bull_cross'],
    criteria: 'A [[golden-cross|golden cross]], a close back above the [[200-day-average|200-day average]], or a bullish [[macd|MACD]] cross in a recovering stock, with the price above both averages.' },
  { id: 'oversold', label: 'Oversold bounce candidate', risk: 'higher', signals: ['rsi_oversold'],
    criteria: '[[rsi|RSI]] dropped below 30 ([[oversold|oversold]]) in a stock whose long-term trend is still up. Labelled higher risk.' },
];
const C_PHRASE = { golden_cross: 'a [[golden-cross|golden cross]]', new_52w_high: 'a new [[52-week-high|52-week high]]', rsi_oversold: 'an [[oversold|oversold]] RSI reading',
  macd_bull_cross: 'a bullish [[macd|MACD]] cross', cross_above_200: 'a close back above the [[200-day-average|200-day average]]', pullback_bounce: 'a [[pullback|pullback]] bounce' };
const C_RULES = { setups: C_SETUPS,
  ranking: ['Freshness: the newer the signal, the more it counts.', 'Trend: 15 points for a full [[uptrend|uptrend]].', '[[momentum-score|Momentum score]]: up to 15 points.',
    '[[relative-strength|Relative strength]]: up to 10 points.', 'Historical edge, from −20 to +20 points: the signal\'s [[win-rate|win rate]] and average return 1 month later vs a random day.',
    '[[volume|Volume]] confirmation: +5.', '[[sector|Sector]]: +5 if healthy, −5 if weak.', 'Overextension penalties: [[rsi|RSI]] above 75 ([[overbought|overbought]]) or far above the 50-day average.',
    '[[earnings|Earnings]] risk: −8 if the company reports earnings within the next 7 days. Only on the latest briefing; the replays of past briefings have no earnings dates.'],
  limits: ['Only S&P 500 stocks. A setup needs at least 40 points to be shown.', 'At most 8 picks a day and at most 2 from the same sector ([[diversification|diversification]]).',
    'On a day with few good setups the list is shorter, or empty.'] };

const sectorAbove = Object.fromEntries(market.sectors.map((x) => [x.sector, x.pct_above_50]));
function edgeFor(sym, sig) {
  const own = statsFor(all[sym], false);
  const st = own.stats[sig]?.[20];
  const stockN = st ? st.n : 0;
  if (stockN >= 10) return { source: 'stock', n: st.n, stock_n: stockN, win: st.win, avg: st.avg, base_win: own.baseline[20].win, base_avg: own.baseline[20].avg };
  const ps = pooled.signals[sig][20];
  if (!ps.n) return { source: 'pooled', n: 0, stock_n: stockN, win: null, avg: null, base_win: null, base_avg: null };
  return { source: 'pooled', n: ps.n, stock_n: stockN, win: ps.win, avg: ps.avg, base_win: pooled.baseline[20].win, base_avg: pooled.baseline[20].avg };
}
function scoreOption(r, a, setup, sig, d, earn) {
  const c = r.close, s50 = a.s50[L], s200 = a.s200[L], e = edgeFor(r.symbol, sig), f = [];
  f.push([`Fresh signal (${d === 0 ? 'latest day' : `${d} trading day${d === 1 ? '' : 's'} old`})`, [15, 12, 9, 6, 3][d]]);
  if (r.trend === 'up') f.push(['Full uptrend', 15]); else if (c > s50 && c > s200) f.push(['Price above both averages', 8]); else if (c > s200) f.push(['Price above its 200-day average', 4]);
  if (r.score !== null) f.push([`Momentum score ${r.score}`, r1(r.score * 0.15)]);
  if (r.rs3m > 0) f.push(['Beat the market over 3 months', r1(clampN(r.rs3m, 0, 20) * 0.5)]);
  let dWin = null, dAvg = null;
  if (e.n) { dWin = e.win - e.base_win; dAvg = e.avg - e.base_avg;
    f.push([`History of this signal vs a random day (${e.source === 'stock' ? "this stock's own history" : 'all S&P 500 stocks'})`, r1((clampN(dWin, -10, 10) + 5 * clampN(dAvg, -2, 2)) * (e.source === 'stock' ? Math.min(1, e.n / 30) : 0.5))]); }
  const volDay = a.volRatio[L - d];
  if (r.signals.some((x) => x.id === 'volume_surge_up') || (volDay !== null && volDay >= 1.5)) f.push(['Volume confirmation', 5]);
  const sec = sectorAbove[a.info.sector];
  if (sec >= 60) f.push(['Healthy sector', 5]); else if (sec < 40) f.push(['Weak sector', -5]);
  if (r.rsi14 > 75) f.push(['Overbought (RSI above 75)', -10]);
  const ext50 = (c / s50 - 1) * 100;
  if (ext50 > 15) f.push(['Far above its 50-day average', -10]); else if (ext50 > 8) f.push(['Stretched above its 50-day average', -5]);
  if (e.stock_n < 5) f.push(['Very few past cases on this stock', -3]);
  if (earn && earn.days <= 7) f.push(['Earnings report within 7 days', -8]);
  const pts = r1(f.reduce((x, y) => x + y[1], 0));
  const risk = C_SETUPS.find((x) => x.id === setup).risk;
  let level = pts >= 58 ? 'stronger' : pts >= 48 ? 'some' : pts >= 40 ? 'thin' : null;
  if (level === 'stronger' && !(risk === 'normal' && dWin > 0 && dAvg > 0)) level = 'some';
  return { r, a, setup, sig, d, e, f, pts, level, risk, dWin, dAvg, ext50, earn: earn || null };
}
function selectPicks(earnMap) {
  const cCands = [];
  for (const r of stockRows) {
  const a = all[r.symbol], c = r.close, s50 = a.s50[L], s200 = a.s200[L];
  if (s50 === null || s200 === null) continue;
  const ago = (id) => { const x = r.signals.find((y) => y.id === id); return x ? x.days_ago : null; };
  const opts = []; let d;
  if ((d = ago('new_52w_high')) !== null && r.trend === 'up' && c >= a.ext.hi[L - d]) opts.push(['breakout', 'new_52w_high', d]);
  if ((d = ago('pullback_bounce')) !== null && r.trend === 'up') opts.push(['pullback', 'pullback_bounce', d]);
  if (c > s50 && c > s200) {
    for (const g of ['golden_cross', 'cross_above_200']) if ((d = ago(g)) !== null) opts.push(['trend_turn', g, d]);
    if ((d = ago('macd_bull_cross')) !== null && s50 < s200 && s50 > a.s50[L - 10]) opts.push(['trend_turn', 'macd_bull_cross', d]);
  }
  if ((d = ago('rsi_oversold')) !== null && s50 > s200 && c >= s200) opts.push(['oversold', 'rsi_oversold', d]);
  if (!opts.length) continue;
  cCands.push(opts.map(([setup, sig, dd]) => scoreOption(r, a, setup, sig, dd, earnMap?.[r.symbol])).sort((x, y) => y.pts - x.pts)[0]);
}
const cQualified = cCands.filter((x) => x.level).sort((x, y) => y.pts - x.pts || (x.r.symbol < y.r.symbol ? -1 : 1));
  const cPicks = []; const perSector = {};
  for (const x of cQualified) { const sct = x.a.info.sector; if ((perSector[sct] || 0) >= 2) continue; perSector[sct] = (perSector[sct] || 0) + 1; cPicks.push(x); if (cPicks.length === 8) break; }
  return { cCands, cQualified, cPicks };
}
// ---------------------------------------------------------------------------------------------
// earnings.json ("Earnings calendar" in docs/data-format.md). Dates are relative to TODAY so the
// "earnings soon" features always have something to show. Made-up dates, not a real calendar.
const todayUtc = new Date(); todayUtc.setUTCHours(0, 0, 0, 0);
const isoPlus = (base, n) => { const d = new Date(base); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
// a weekday n calendar days from today (weekends roll forward for future dates, back for past ones)
const weekdayFromToday = (n) => { const d = new Date(todayUtc); d.setUTCDate(d.getUTCDate() + n);
  while (d.getUTCDay() === 0 || d.getUTCDay() === 6) d.setUTCDate(d.getUTCDate() + (n < 0 ? -1 : 1)); return d.toISOString().slice(0, 10); };
const pickSyms = selectPicks(null).cPicks.map((x) => x.r.symbol); // the picks before any earnings penalty
const stockSyms = STOCKS.map((s) => s[0]);
const uniq = (a) => [...new Set(a.filter(Boolean))];
// the first pick reports within 7 days (risk bullet + penalty), the second in 8-14 days (badge only)
const nonPicks = stockSyms.filter((x) => !pickSyms.includes(x));
const soonSyms = uniq([pickSyms[0], ...nonPicks.slice(0, 3)]);
const laterSyms = uniq([pickSyms[1], ...nonPicks.slice(3, 5)]);
const pastSym = nonPicks[5];
const earnItem = (symbol, off, hour, est, act = null) => { const date = weekdayFromToday(off); const m = +date.slice(5, 7);
  return { symbol, date, hour, eps_estimate: est, eps_actual: act, quarter: Math.ceil(m / 3), year: +date.slice(0, 4) }; };
const earningsItems = [
  earnItem(pastSym, -3, 'amc', 1.12, 1.2),
  ...soonSyms.map((s, i) => earnItem(s, [1, 2, 3, 4][i], ['amc', 'bmo', 'dmh', ''][i], [2.35, 3.1, null, 0.84][i])),
  ...laterSyms.map((s, i) => earnItem(s, [9, 20, 35][i], ['bmo', 'amc', ''][i], [0.72, 1.95, null][i])),
].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.symbol < b.symbol ? -1 : 1));
const earnings = { as_of: asOf, generated_at: new Date().toISOString().replace(/\.\d+Z$/, 'Z'), source: 'SYNTHETIC FIXTURE DATA (made-up dates), not a real earnings calendar',
  from: isoPlus(asOf, -7), to: isoPlus(asOf, 45), items: earningsItems };
writeFileSync(join(out, 'earnings.json'), JSON.stringify(earnings));

// what the companion does with it: each stock's next report still ahead on the evening of as_of (see "Earnings in the companion")
const earnMap = {};
for (const it of earningsItems) { const days = Math.round((Date.parse(it.date) - Date.parse(asOf)) / 864e5);
  if (days < 0 || days > 14 || earnMap[it.symbol] || (days === 0 && (it.hour === 'bmo' || it.hour === 'dmh'))) continue;
  earnMap[it.symbol] = { date: it.date, hour: it.hour, days }; }
const { cCands, cQualified, cPicks } = selectPicks(earnMap);
const WD = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'], MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const weekdayDate = (d) => { const x = new Date(d + 'T00:00:00Z'); return `${WD[x.getUTCDay()]}, ${MON[x.getUTCMonth()]} ${x.getUTCDate()}`; };
const EARN_HOUR = { bmo: ' before the market opens', amc: ' after the close', dmh: ' during market hours', '': '' };

function describePick(x) {
  const { r, a, setup, sig, d, e } = x, sym = r.symbol, c = r.close, s50 = r.sma50, s200 = r.sma200;
  const when = d === 0 ? 'on the latest trading day' : `${d} trading day${d === 1 ? '' : 's'} ago`;
  const hi60 = Math.max(...a.bars.c.slice(-60)), lo20 = Math.min(...a.bars.c.slice(-20));
  const why = [], watch = [], risks = []; let headline;
  if (setup === 'breakout') {
    headline = `Closed at a new 1-year high ${when}`;
    why.push(`It closed above its previous [[52-week-high|52-week high]] of ${money(a.ext.hi[L - d])} ${when}. That is a [[breakout|breakout]]; the price is now ${money(c)}.`);
    watch.push(`The price stays above the old high of ${money(a.ext.hi[L - d])}. Old [[resistance|resistance]] often turns into [[support|support]].`, `If it dips, it holds above its ${A50(s50)}.`);
    risks.push(`Failed breakout: if the price falls back below ${money(a.ext.hi[L - d])}, the move has not held.`);
  } else if (setup === 'pullback') {
    headline = `Dipped below its 50-day average and climbed back above it ${when}`;
    why.push(`It closed back above its ${A50(s50)} ${when} after a dip below it. That is a [[pullback|pullback]] bounce; the price is now ${money(c)}.`);
    watch.push(`The price stays above its ${A50(s50)}.`, `It does not close below the recent low of ${money(lo20)}.`);
    risks.push(`The bounce can fail: a close back below the 50-day average (${money(s50)}) would mean the dip is not over.`);
  } else if (setup === 'trend_turn') {
    headline = sig === 'golden_cross' ? `Its 50-day average crossed above the 200-day average ${when}` : sig === 'cross_above_200' ? `Closed back above its 200-day average ${when}` : `Momentum turned up ${when} while the price is back above both averages`;
    why.push(sig === 'macd_bull_cross' ? `A bullish [[macd|MACD]] cross fired ${when}: short-term [[momentum|momentum]] turned up. The price (${money(c)}) is above both its ${A50(s50)} and its ${A200(s200)}.`
      : sig === 'golden_cross' ? `A [[golden-cross|golden cross]] happened ${when}: the ${A50(s50)} moved above the ${A200(s200)}.` : `It closed back above its ${A200(s200)} ${when}; the price is now ${money(c)}.`);
    watch.push(`The price stays above its ${A200(s200)}.`, hi60 > c * 1.002 ? `It breaks above its recent high of ${money(hi60)}.` : `It also holds above its ${A50(s50)}.`);
    risks.push(`Early turns often fail. A close back below ${money(s200)} would cancel the idea.`);
  } else {
    headline = `Sold off into oversold territory ${when}, while the long-term trend is still up`;
    why.push(`[[rsi|RSI]] fell below 30 ${when}, which is called [[oversold|oversold]]. RSI is ${r.rsi14.toFixed(0)} now and the price is ${money(c)}.`);
    watch.push(`RSI climbs back above 30 and the price stops making new lows below ${money(lo20)}.`, `The price holds above its ${A200(s200)}.`);
    risks.push('Higher risk: a falling stock can keep falling. Check the news first.');
  }
  if (r.trend === 'up' && setup !== 'oversold') why.push(`It is in an [[uptrend|uptrend]]: the price (${money(c)}) is above its ${A50(s50)}, which is above its ${A200(s200)}.`);
  why.push(`[[momentum-score|Momentum score]] ${r.score} out of 100. Over the last 3 months it ${r.rs3m > 0 ? 'beat' : 'trailed'} the S&P 500 by ${Math.abs(r.rs3m).toFixed(1)} percentage points ([[relative-strength|relative strength]]).`);
  if (x.earn && x.earn.days <= 7) risks.push(`Reports [[earnings|earnings]] on ${weekdayDate(x.earn.date)}${EARN_HOUR[x.earn.hour]}: stocks often move sharply on earnings, in either direction, and the report can cancel a chart setup overnight.`);
  if (r.rsi14 > 70) risks.push(`It has already run a lot: [[rsi|RSI]] is ${r.rsi14.toFixed(0)} ([[overbought|overbought]] above 70).`);
  if (e.source === 'pooled') risks.push(`Thin history: ${sym} has only ${e.stock_n} finished case${e.stock_n === 1 ? '' : 's'} of this signal.`);
  const vs = e.n ? `vs ${e.base_win.toFixed(0)}% on [[baseline|a random day]] (average move ${signedPct(e.avg)} vs ${signedPct(e.base_avg)})` : '';
  const text = !e.n ? `There is no finished history of ${C_PHRASE[sig]} to compare with yet.`
    : e.source === 'stock' ? `After ${C_PHRASE[sig]}, ${sym} was higher 1 month later in ${e.win.toFixed(0)}% of ${e.n} cases, ${vs}.`
      : `${sym} has only ${e.stock_n} finished case${e.stock_n === 1 ? '' : 's'} of its own, too few to judge, so this is the record of all S&P 500 stocks: after ${C_PHRASE[sig]}, a stock was higher 1 month later in ${e.win.toFixed(0)}% of ${e.n.toLocaleString('en-US')} cases, ${vs}.`;
  return { symbol: sym, name: a.info.name, sector: a.info.sector, setup, setup_label: C_SETUPS.find((s) => s.id === setup).label, risk: x.risk, signal: sig, days_ago: d,
    evidence: { level: x.level, label: { stronger: 'Stronger evidence', some: 'Some evidence', thin: 'Thin evidence' }[x.level], points: x.pts, factors: x.f.map(([label, points]) => ({ label, points })) },
    headline, why: why.slice(0, 4), watch: watch.slice(0, 3), risks: risks.slice(0, 3),
    track: { source: e.source, signal: sig, h: 20, n: e.n, stock_n: e.stock_n, win: e.win, avg: e.avg, base_win: e.base_win, base_avg: e.base_avg, text },
    close: r.close, sma50: r.sma50, sma200: r.sma200, rsi14: r.rsi14, score: r.score, rs3m: r.rs3m,
    earnings: x.earn ? { date: x.earn.date, hour: x.earn.hour } : null };
}
const breadthLine = `Market context ([[breadth|breadth]]): ${market.breadth.pct_above_50.toFixed(0)}% of S&P 500 stocks are above their [[50-day-average|50-day average]].`;
const replayDates = []; for (let i = L - 5; i >= 300; i -= 5) replayDates.unshift(days[i]);
const blk = (n, avg, base, spy) => ({ n, avg, win: 54.1, base_avg: base, spy_avg: spy });
const hz = (n, avg, med, base, spy, dates) => ({ n, avg, med, win: 54.3, base_avg: base, base_win: 55.6, spy_avg: spy, spy_win: 63.2, beat_spy: 48.1, dates, dates_beat_base: 46.2 });
const nDates = replayDates.length, n20 = nDates * 3 - 12;
const trackRecord = {
  verdict: { kind: 'same', text: 'FIXTURE NUMBERS (made up for testing). One month later the average pick had moved +1.1% and 54% of the picks were higher. The average stock over the same days moved +1.4%, with 56% higher. SPY moved +1.1%. In plain words: the picks did about the same as the average stock, so the rules have shown no real edge.' },
  from: replayDates[0], to: replayDates[nDates - 1], step_days: 5, dates: nDates, dates_without_picks: 4, picks: nDates * 3, avg_picks: 3,
  horizons: { 5: hz(nDates * 3, 0.29, 0.28, 0.32, 0.26, nDates - 4), 20: hz(n20, 1.13, 0.78, 1.36, 1.12, nDates - 8), 60: hz(n20 - 24, 3.49, 2.1, 3.87, 3.43, nDates - 16) },
  by_setup: { breakout: blk(n20 - 3 * Math.floor(n20 / 4), 0.66, 0.98, 0.8), pullback: blk(Math.floor(n20 / 4), 1.27, 1.62, 1.37), trend_turn: blk(Math.floor(n20 / 4), 1.72, 1.37, 1.02), oversold: blk(Math.floor(n20 / 4), -0.4, 1.1, 0.9) },
  by_level: { stronger: blk(n20 - 2 * Math.floor(n20 / 3), 1.76, 1.56, 1.47), some: blk(Math.floor(n20 / 3), 0.69, 1.37, 1.17), thin: blk(Math.floor(n20 / 3), 1.49, 1.26, 0.92) },
  by_year: [...new Set(replayDates.map((x) => +x.slice(0, 4)))].sort().map((year, i) => ({ year, ...blk(40 + i, 1.2 - i, 1.1, 0.9) })),
  recent: STOCKS.slice(0, 6).map((st, i) => ({ d: replayDates[nDates - 5 - Math.floor(i / 2)], symbol: st[0], setup: C_SETUPS[i % 4].id, r20: r2(3.1 - i * 1.7), base20: r2(0.8 - Math.floor(i / 2) * 0.5) })),
  notes: ['FIXTURE: these track-record numbers are made up for testing the page.', 'No look-ahead: each past briefing was rebuilt from prices up to that day only.',
    'Baseline = the average of all stocks in this app over exactly the same days. SPY = the S&P 500 fund over the same days.', 'Past results do not guarantee future results.'],
};
// "recent" (scoreboard). The briefings are NOT a real replay here: the picks are made up, but every
// return is computed from the fixture prices, so the numbers are consistent with the stock files.
const retToDate = (sym, t) => r2((all[sym].bars.c[L] / all[sym].bars.c[t] - 1) * 100);
const sbBriefings = [];
for (let k = 1; k <= 20; k++) { const t = L - k, n = [3, 2, 0, 4, 1][k % 5];
  const picks = Array.from({ length: n }, (_, i) => { const sym = STOCKS[(k * 3 + i * 5) % STOCKS.length][0], setup = C_SETUPS[(k + i) % 4].id;
    let level = ['stronger', 'some', 'thin'][(k + i) % 3]; if (setup === 'oversold' && level === 'stronger') level = 'some';
    return { symbol: sym, setup, level, close: all[sym].bars.c[t], ret: retToDate(sym, t) }; });
  const rets = picks.map((x) => x.ret);
  sbBriefings.push({ d: days[t], days_ago: k, spy: retToDate('SPY', t), base: r2(mean(STOCKS.map((st) => (all[st[0]].bars.c[L] / all[st[0]].bars.c[t] - 1) * 100))),
    avg: rets.length ? r2(mean(rets)) : null, up: rets.filter((v) => v > 0).length, down: rets.filter((v) => v < 0).length, picks }); }
const sbSpan = (n) => { const part = sbBriefings.filter((b) => b.days_ago <= n); const rows = part.flatMap((b) => b.picks.map((x) => [x.ret, b.spy, b.base]));
  return { briefings: part.length, briefings_without_picks: part.filter((b) => !b.picks.length).length, picks: rows.length, up: rows.filter((x) => x[0] > 0).length, down: rows.filter((x) => x[0] < 0).length,
    avg: rows.length ? r2(mean(rows.map((x) => x[0]))) : null, spy_avg: rows.length ? r2(mean(rows.map((x) => x[1]))) : null, base_avg: rows.length ? r2(mean(rows.map((x) => x[2]))) : null }; };
const recentBoard = { days: 20, to: asOf, summary: { 5: sbSpan(5), 20: sbSpan(20) }, briefings: sbBriefings,
  notes: ['FIXTURE: these past briefings are made up for testing the page (the returns are computed from the fixture prices).',
    'Each return runs from the closing price on the briefing day to the latest close. SPY and the average stock are measured over exactly the same days.',
    'A few days or weeks are mostly noise: a good or bad stretch here says little about the rules. The long track record below is the better guide.',
    'A signal stays fresh for 5 trading days, so the same stock can be on several briefings in a row. It is counted once for each briefing it was on.',
    'Earnings dates are not available for past days, so these past briefings follow the rules without the earnings penalty.'] };
const nSoon = cPicks.filter((x) => x.earn && x.earn.days <= 7).length;
const companion = { as_of: asOf, rules_version: 2, earnings_checked: true,
  intro: `The latest scan found ${cCands.length} stock${cCands.length === 1 ? '' : 's'} with a fresh bullish setup, and ${cQualified.length} of them had enough evidence to clear the bar.${nSoon ? ` ${nSoon} of them ${nSoon === 1 ? 'reports' : 'report'} [[earnings|earnings]] within the next 7 days, which is flagged on the card.` : ''} ${breadthLine}`,
  candidates: cCands.length, qualified: cQualified.length, picks: cPicks.map(describePick), rules: C_RULES, recent: recentBoard, track_record: trackRecord, track_record_note: null };
writeFileSync(join(out, 'companion.json'), JSON.stringify(companion));

// A second, tiny data folder with an empty briefing (tests the "nothing to watch today" state).
const outEmpty = `${out}-nopicks`;
rmSync(outEmpty, { recursive: true, force: true });
mkdirSync(outEmpty, { recursive: true });
for (const f of ['meta.json', 'universe.json', 'snapshot.json', 'market.json', 'signal-stats.json', 'earnings.json']) copyFileSync(join(out, f), join(outEmpty, f));
writeFileSync(join(outEmpty, 'companion.json'), JSON.stringify({ as_of: asOf, rules_version: 2, earnings_checked: true,
  intro: `The latest scan found 3 stocks with a fresh bullish setup, but none had enough evidence behind it to be worth your attention. An empty list is a normal result, not an error. ${breadthLine}`,
  candidates: 3, qualified: 0, picks: [], rules: C_RULES, recent: null, track_record: null,
  track_record_note: 'There is not enough price history in this build to replay past briefings, so no track record is shown.' }));

console.log(`fixtures written to ${out}: ${universe.length} symbols, ${N_DAYS} bars, as_of ${asOf}; companion: ${cPicks.length} picks from ${cCands.length} setups (${cPicks.map((x) => x.r.symbol + ' ' + x.pts).join(', ')}); earnings: ${earningsItems.length} items (soon: ${soonSyms.join(', ')}; later: ${laterSyms.join(', ')}; on picks: ${cPicks.filter((x) => x.earn).map((x) => x.r.symbol).join(', ') || 'none'})`);
