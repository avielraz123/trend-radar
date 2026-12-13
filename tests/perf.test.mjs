// Unit tests of js/perf.js. Run: node --test tests/perf.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as P from '../js/perf.js';

const near = (a, b, eps = 1e-6) => assert.ok(Math.abs(a - b) <= eps, `${a} is not within ${eps} of ${b}`);
const D = ['2024-01-02', '2024-01-03', '2024-01-05', '2024-01-08', '2024-02-01', '2024-02-02', '2024-03-01'];

test('indexOnOrAfter / indexOnOrBefore', () => {
  assert.equal(P.indexOnOrAfter(D, '2024-01-03'), 1);
  assert.equal(P.indexOnOrAfter(D, '2024-01-04'), 2);      // a holiday: next trading day
  assert.equal(P.indexOnOrAfter(D, '2023-01-01'), 0);
  assert.equal(P.indexOnOrAfter(D, '2024-03-02'), -1);     // after the data
  assert.equal(P.indexOnOrBefore(D, '2024-01-04'), 1);
  assert.equal(P.indexOnOrBefore(D, '2024-01-05'), 2);
  assert.equal(P.indexOnOrBefore(D, '2030-01-01'), D.length - 1);
  assert.equal(P.indexOnOrBefore(D, '2023-12-31'), -1);
  assert.equal(P.indexOnOrAfter([], '2024-01-01'), -1);
  assert.equal(P.indexOnOrBefore([], '2024-01-01'), -1);
});

test('shiftDate, daysBetween, isDate', () => {
  assert.equal(P.shiftDate('2026-12-11', { years: -1 }), '2025-12-11');
  assert.equal(P.shiftDate('2024-03-31', { months: -1 }), '2024-02-29');
  assert.equal(P.shiftDate('2024-02-29', { years: -1 }), '2023-02-28');
  assert.equal(P.shiftDate('2026-01-15', { months: -3 }), '2025-10-15');
  assert.equal(P.shiftDate('2026-01-01', { days: -1 }), '2025-12-31');
  assert.equal(P.daysBetween('2024-01-01', '2024-03-01'), 60);
  near(P.yearsBetween('2020-01-01', '2021-01-01'), 366 / 365.25);
  assert.ok(P.isDate('2024-02-29'));
  assert.ok(!P.isDate('2023-02-29'));
  assert.ok(!P.isDate('2024-2-9'));
  assert.ok(!P.isDate(null));
});

test('quantile interpolates', () => {
  const s = [1, 2, 3, 4, 5];
  assert.equal(P.quantile(s, 0), 1);
  assert.equal(P.quantile(s, 1), 5);
  assert.equal(P.quantile(s, 0.5), 3);
  near(P.quantile(s, 0.1), 1.4);
  near(P.quantile([10, 20], 0.5), 15);
  assert.equal(P.quantile([], 0.5), null);
});

test('holdingReturns and holdingStats', () => {
  const c = [100, 110, 99, 108.9];
  const r1 = P.holdingReturns(c, 1);
  assert.equal(r1.length, 3);
  near(r1[0], 10); near(r1[1], -10); near(r1[2], 10);
  near(P.holdingReturns(c, 3)[0], 8.9);
  assert.equal(P.holdingReturns(c, 4).length, 0);
  assert.equal(P.holdingStats(c, 1), null);                 // too few windows
  const st = P.holdingStats(c, 1, 3);
  assert.equal(st.n, 3);
  near(st.up, 200 / 3); near(st.median, 10); near(st.p10, -6); near(st.p90, 10); near(st.avg, 10 / 3);
  // a steady +1 % a day: every 5-day window gains the same
  const g = Array.from({ length: 100 }, (_, i) => 100 * 1.01 ** i);
  const s5 = P.holdingStats(g, 5);
  assert.equal(s5.n, 95); near(s5.up, 100); near(s5.median, (1.01 ** 5 - 1) * 100, 1e-9); near(s5.p10, s5.p90, 1e-9);
});

test('maxDrawdown', () => {
  const v = [100, 120, 90, 95, 130, 117];
  const dd = P.maxDrawdown(v);
  near(dd.pct, -25); assert.equal(dd.peak, 1); assert.equal(dd.trough, 2);
  const sub = P.maxDrawdown(v, 3);
  near(sub.pct, -10); assert.equal(sub.peak, 4); assert.equal(sub.trough, 5);
  assert.equal(P.maxDrawdown([1, 2, 3]).pct, 0);
  assert.equal(P.maxDrawdown([5]).pct, 0);
});

test('cagr', () => {
  near(P.cagr(100, 200, 1), 100);
  near(P.cagr(100, 121, 2), 10);
  near(P.cagr(100, 50, 1), -50);
  assert.equal(P.cagr(0, 100, 1), null);
  assert.equal(P.cagr(100, 100, 0), null);
});

test('annualVolatility', () => {
  const flat = Array.from({ length: 30 }, (_, i) => 100 * 1.001 ** i);
  near(P.annualVolatility(flat), 0, 1e-9);
  const c = [100]; for (let i = 0; i < 100; i++) c.push(c[i] * (i % 2 ? 0.99 : 1.01));
  const sd = Math.sqrt((100 / 99) * 0.01 ** 2);             // returns are +-1 %, mean 0, sample std
  near(P.annualVolatility(c), sd * Math.sqrt(252) * 100, 1e-9);
  assert.equal(P.annualVolatility([1, 2, 3]), null);
  assert.ok(P.annualVolatility(c, 50) > 0);
});

test('normalizedSeries and pctChange', () => {
  const n = P.normalizedSeries([50, 100, 110, 90], 1);
  assert.equal(n.length, 3); near(n[0], 0); near(n[1], 10); near(n[2], -10);
  near(P.pctChange(80, 100), 25);
  assert.equal(P.pctChange(0, 5), null);
});

test('simulatePlan: lump sum', () => {
  const c = [10, 11, 12, 9, 10, 20, 25];
  const p = P.simulatePlan({ dates: D, closes: c, start: '2024-01-04', end: '2024-02-02', lump: 1200 });
  assert.equal(p.i0, 2); assert.equal(p.i1, 5);
  assert.deepEqual(p.dates, D.slice(2, 6));
  near(p.shares, 100); near(p.final, 2000); near(p.totalIn, 1200); near(p.gain, 800); near(p.gainPct, 200 / 3);
  assert.deepEqual(p.invested, [1200, 1200, 1200, 1200]);
  near(p.value[1], 900);
  assert.equal(p.contributions.length, 1);
  assert.equal(P.simulatePlan({ dates: D, closes: c, start: '2025-01-01', lump: 1 }), null);
  assert.equal(P.simulatePlan({ dates: D, closes: c, start: '2024-01-02', lump: 0, monthly: 0 }), null);
  assert.equal(P.simulatePlan({ dates: D, closes: c, start: '2024-02-02', end: '2024-01-02', lump: 5 }), null);
});

test('simulatePlan: monthly buys on the start day and the first trading day of each later month', () => {
  const c = [10, 10, 10, 10, 20, 20, 40];
  const p = P.simulatePlan({ dates: D, closes: c, start: '2024-01-02', monthly: 100 });
  assert.deepEqual(p.contributions.map((x) => x.date), ['2024-01-02', '2024-02-01', '2024-03-01']);
  near(p.shares, 10 + 5 + 2.5); near(p.totalIn, 300); near(p.final, 700);
  assert.deepEqual(p.invested, [100, 100, 100, 100, 200, 200, 300]);
  const both = P.simulatePlan({ dates: D, closes: c, start: '2024-01-03', lump: 1000, monthly: 100 });
  near(both.contributions[0].amount, 1100); near(both.totalIn, 1300);
});

test('irr and planGrowth', () => {
  near(P.irr([{ t: 0, amount: 100 }], 121, 2), 10, 1e-6);
  // 100 now and 100 after a year, both growing 10 % a year, valued after 2 years
  near(P.irr([{ t: 0, amount: 100 }, { t: 1, amount: 100 }], 121 + 110, 2), 10, 1e-6);
  near(P.irr([{ t: 0, amount: 100 }], 50, 1), -50, 1e-6);
  assert.equal(P.irr([], 100, 1), null);
  assert.equal(P.irr([{ t: 0, amount: 100 }], 100, 0), null);

  const dates = [], closes = [];
  for (let y = 2020; y <= 2022; y++) for (let m = 1; m <= 12; m++) { dates.push(`${y}-${String(m).padStart(2, '0')}-01`); closes.push(100 * 1.1 ** P.yearsBetween('2020-01-01', dates.at(-1))); }
  const lump = P.planGrowth(P.simulatePlan({ dates, closes, start: '2020-01-01', lump: 500 }));
  assert.equal(lump.kind, 'cagr'); near(lump.pct, 10, 1e-6);
  const dca = P.planGrowth(P.simulatePlan({ dates, closes, start: '2020-01-01', monthly: 50 }));
  assert.equal(dca.kind, 'irr'); near(dca.pct, 10, 1e-4);          // the asset grows 10 % a year, so every dollar earns 10 % a year
  const short = P.planGrowth(P.simulatePlan({ dates, closes, start: '2020-01-01', end: '2020-06-01', lump: 500 }));
  assert.equal(short.pct, null);                                    // under a year: not annualized
  assert.equal(P.planGrowth(null), null);
});

test('effectivePrice follows later dividend re-adjustment', () => {
  const dates = ['2024-01-02', '2024-01-03'];
  assert.equal(P.effectivePrice({ px: 50, anchor: '2024-01-03', anchorClose: 50 }, dates, [40, 50]), 50);
  near(P.effectivePrice({ px: 50, anchor: '2024-01-03', anchorClose: 50 }, dates, [39, 49]), 49);      // the file was re-adjusted
  near(P.effectivePrice({ px: 51, anchor: '2024-01-03', anchorClose: 50 }, dates, [39, 49]), 49.98);   // a live price, scaled alike
  assert.equal(P.effectivePrice({ px: 51, anchor: '2019-01-01', anchorClose: 50 }, dates, [39, 49]), 51); // bar no longer in the file
  assert.equal(P.effectivePrice(null, dates, [1, 2]), null);
});

test('valueOnCalendar and sumSeries', () => {
  const cal = ['2024-01-02', '2024-01-03', '2024-01-04', '2024-01-05'];
  const v = P.valueOnCalendar(cal, ['2024-01-02', '2024-01-03', '2024-01-05'], [10, 11, 12], 2, '2024-01-03');
  assert.deepEqual(v, [null, 22, 22, 24]);                  // Jan 4 is missing for this symbol: the last close carries over
  const w = P.valueOnCalendar(cal, cal, [1, 2, 3, 4], 1, null, '2024-01-04');
  assert.deepEqual(w, [1, 2, 3, null]);
  assert.deepEqual(P.sumSeries([v, w], 4), [1, 24, 25, 24]);
  assert.deepEqual(P.sumSeries([], 2), [null, null]);
});

test('real data sanity (skipped when data/ is absent)', (t) => {
  const file = join(dirname(fileURLToPath(import.meta.url)), '..', 'data', 'stocks', 'SPY.json');
  if (!existsSync(file)) { t.skip('no data/stocks/SPY.json'); return; }
  const { bars } = JSON.parse(readFileSync(file, 'utf8'));
  const p = P.simulatePlan({ dates: bars.d, closes: bars.c, start: bars.d[0], lump: 1000 });
  near(p.final, 1000 * bars.c.at(-1) / bars.c[0], 1e-6);
  const g = P.planGrowth(p);
  assert.ok(g.pct > 0 && g.pct < 40, `SPY CAGR looks wrong: ${g.pct}`);
  const dd = P.maxDrawdown(bars.c);
  assert.ok(dd.pct < -15 && dd.pct > -60 && bars.d[dd.peak] < bars.d[dd.trough]);
  const y = P.holdingStats(bars.c, 252);
  assert.ok(y.up > 50 && y.p10 < y.median && y.median < y.p90);
  const vol = P.annualVolatility(bars.c);
  assert.ok(vol > 8 && vol < 40, `SPY volatility looks wrong: ${vol}`);
});
