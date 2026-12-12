// Generates synthetic fixture data that follows docs/data-format.md exactly.
// Usage: node tests/make_fixtures.mjs [outDir]   (default: tests/fixtures/data)
// Prices are a seeded random walk: realistic in shape, NOT real market data.
import { mkdirSync, writeFileSync, rmSync } from 'node:fs';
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
console.log(`fixtures written to ${out}: ${universe.length} symbols, ${N_DAYS} bars, as_of ${asOf}`);
