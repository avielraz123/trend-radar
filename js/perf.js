// Performance math shared by My investments, What if and Compare. Pure functions, no DOM, no storage:
// they run unchanged under node (tests/perf.test.mjs).
// Conventions: dates are "YYYY-MM-DD" strings in ascending order, prices are adjusted closes,
// and every percentage is in percent units (1.5 means +1.5 %).

export const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const DAY = 86400000;
const toUtc = (d) => Date.UTC(+d.slice(0, 4), +d.slice(5, 7) - 1, +d.slice(8, 10));
const toStr = (ms) => new Date(ms).toISOString().slice(0, 10);

// ---------- dates ----------

/** Index of the first date >= `date`, or -1 when every date is earlier. */
export function indexOnOrAfter(dates, date) {
  let lo = 0, hi = dates.length;
  while (lo < hi) { const m = (lo + hi) >> 1; if (dates[m] < date) lo = m + 1; else hi = m; }
  return lo < dates.length ? lo : -1;
}

/** Index of the last date <= `date`, or -1 when every date is later. */
export function indexOnOrBefore(dates, date) {
  let lo = 0, hi = dates.length;
  while (lo < hi) { const m = (lo + hi) >> 1; if (dates[m] <= date) lo = m + 1; else hi = m; }
  return lo - 1;
}

/** Calendar shift. The day is clamped to the month's length (Mar 31 minus 1 month = Feb 28/29). */
export function shiftDate(date, { years = 0, months = 0, days = 0 } = {}) {
  const y = +date.slice(0, 4), m = +date.slice(5, 7) - 1, d = +date.slice(8, 10);
  const total = y * 12 + m + years * 12 + months;
  const ny = Math.floor(total / 12), nm = total - ny * 12;
  const last = new Date(Date.UTC(ny, nm + 1, 0)).getUTCDate();
  return toStr(Date.UTC(ny, nm, Math.min(d, last)) + days * DAY);
}

export const daysBetween = (a, b) => Math.round((toUtc(b) - toUtc(a)) / DAY);
export const yearsBetween = (a, b) => daysBetween(a, b) / 365.25;
export const isDate = (s) => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(toUtc(s)) && toStr(toUtc(s)) === s;

// ---------- returns ----------

export const pctChange = (from, to) => (isNum(from) && isNum(to) && from > 0 ? (to / from - 1) * 100 : null);

/** Value of a sorted (ascending) array at quantile p (0..1), linear interpolation between neighbours. */
export function quantile(sorted, p) {
  const n = sorted.length;
  if (!n) return null;
  const x = Math.min(1, Math.max(0, p)) * (n - 1);
  const lo = Math.floor(x), hi = Math.ceil(x);
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (x - lo);
}

/** Every return of holding for h bars: close[i+h] / close[i] - 1, in percent, for each i with a full window. */
export function holdingReturns(closes, h) {
  const out = [];
  for (let i = 0; i + h < closes.length; i++) {
    const a = closes[i], b = closes[i + h];
    if (isNum(a) && isNum(b) && a > 0) out.push((b / a - 1) * 100);
  }
  return out;
}

/**
 * Distribution of h-bar holding-period returns over the whole history (overlapping windows, one per start day):
 * { h, n, up (% of windows that ended higher), median, p10 ("typical bad case"), p90 ("typical good case"), avg }.
 * null when there are fewer than `minN` windows.
 */
export function holdingStats(closes, h, minN = 30) {
  const r = holdingReturns(closes, h);
  if (r.length < minN) return null;
  const s = [...r].sort((a, b) => a - b);
  return {
    h, n: r.length,
    up: (r.filter((x) => x > 0).length / r.length) * 100,
    median: quantile(s, 0.5), p10: quantile(s, 0.1), p90: quantile(s, 0.9),
    avg: r.reduce((a, b) => a + b, 0) / r.length,
  };
}

/**
 * Largest peak-to-trough fall of `values` between indexes from..to (inclusive).
 * { pct (0 or negative), peak, trough } with the indexes of the high before the fall and of the low.
 */
export function maxDrawdown(values, from = 0, to = values.length - 1) {
  let peak = -1, best = { pct: 0, peak: from, trough: from };
  for (let i = Math.max(0, from); i <= to && i < values.length; i++) {
    const v = values[i];
    if (!isNum(v)) continue;
    if (peak < 0 || v > values[peak]) { peak = i; continue; }
    const dd = (v / values[peak] - 1) * 100;
    if (dd < best.pct) best = { pct: dd, peak, trough: i };
  }
  return best;
}

/** Compound annual growth rate in percent: (end / start)^(1 / years) - 1. null when not computable. */
export function cagr(start, end, years) {
  if (!isNum(start) || !isNum(end) || !isNum(years) || start <= 0 || end < 0 || years <= 0) return null;
  return (Math.pow(end / start, 1 / years) - 1) * 100;
}

/** Annualized volatility in percent: sample standard deviation of daily returns x sqrt(252). */
export function annualVolatility(closes, from = 0, to = closes.length - 1) {
  const r = [];
  for (let i = Math.max(1, from + 1); i <= to && i < closes.length; i++) {
    if (isNum(closes[i]) && isNum(closes[i - 1]) && closes[i - 1] > 0) r.push(closes[i] / closes[i - 1] - 1);
  }
  if (r.length < 5) return null;
  const mean = r.reduce((a, b) => a + b, 0) / r.length;
  const varr = r.reduce((a, b) => a + (b - mean) ** 2, 0) / (r.length - 1);
  return Math.sqrt(varr) * Math.sqrt(252) * 100;
}

/** Percent change from closes[base] for every bar base..to: the first value is 0. */
export function normalizedSeries(closes, base = 0, to = closes.length - 1) {
  const out = [], b = closes[base];
  for (let i = base; i <= to && i < closes.length; i++) out.push(isNum(closes[i]) && isNum(b) && b > 0 ? (closes[i] / b - 1) * 100 : null);
  return out;
}

// ---------- plans (lump sum and monthly investing) ----------

/**
 * Simulate "put `lump` in on the start day and/or `monthly` every month".
 * The start day is the first bar on or after `start`; the last day is the last bar on or before `end`.
 * The monthly amount is invested on the start day and then on the first trading day of every later calendar month.
 * Fractional shares, no fees. Returns null when the window holds no bar or nothing is invested, else
 * { i0, i1, dates, value[], invested[], contributions: [{ i, date, amount }], shares, final, totalIn, gain, gainPct }.
 */
export function simulatePlan({ dates, closes, start, end, lump = 0, monthly = 0 }) {
  lump = isNum(lump) && lump > 0 ? lump : 0;
  monthly = isNum(monthly) && monthly > 0 ? monthly : 0;
  const i0 = indexOnOrAfter(dates, start);
  const i1 = end ? indexOnOrBefore(dates, end) : dates.length - 1;
  if (i0 < 0 || i1 < i0 || lump + monthly <= 0) return null;
  let shares = 0, totalIn = 0;
  const value = [], invested = [], contributions = [];
  for (let i = i0; i <= i1; i++) {
    let amt = 0;
    if (i === i0) amt = lump + monthly;
    else if (monthly && dates[i].slice(0, 7) !== dates[i - 1].slice(0, 7)) amt = monthly;
    if (amt > 0 && isNum(closes[i]) && closes[i] > 0) {
      shares += amt / closes[i]; totalIn += amt;
      contributions.push({ i, date: dates[i], amount: amt });
    }
    value.push(shares * closes[i]);
    invested.push(totalIn);
  }
  const final = value[value.length - 1];
  return { i0, i1, dates: dates.slice(i0, i1 + 1), value, invested, contributions, shares, final, totalIn,
    gain: final - totalIn, gainPct: totalIn > 0 ? (final / totalIn - 1) * 100 : null };
}

/**
 * Money-weighted yearly return (internal rate of return) in percent.
 * flows: [{ t: years since the first payment, amount }], T: years from the first payment to the end, finalValue: what it is worth at T.
 * Solves  sum(amount x (1 + r)^(T - t)) = finalValue  for r by bisection. null when not computable.
 */
export function irr(flows, finalValue, T) {
  const f = (flows || []).filter((x) => isNum(x.amount) && x.amount > 0 && isNum(x.t));
  if (!f.length || !isNum(finalValue) || finalValue < 0 || !isNum(T) || T <= 0) return null;
  const fv = (r) => f.reduce((s, x) => s + x.amount * Math.pow(1 + r, Math.max(0, T - x.t)), 0) - finalValue;
  let lo = -0.9999, hi = 100;
  if (fv(lo) > 0 || fv(hi) < 0) return null;
  for (let k = 0; k < 200; k++) { const m = (lo + hi) / 2; if (fv(m) > 0) hi = m; else lo = m; }
  return ((lo + hi) / 2) * 100;
}

/**
 * Yearly growth of a simulatePlan() result: { kind: 'cagr' | 'irr', pct, years }.
 * One payment: CAGR. Several payments: the money-weighted return (IRR).
 * pct is null for periods clearly shorter than a year (annualizing a few weeks exaggerates wildly).
 */
export function planGrowth(plan) {
  if (!plan || !plan.contributions.length) return null;
  const first = plan.contributions[0].date, last = plan.dates[plan.dates.length - 1];
  const years = yearsBetween(first, last);
  const kind = plan.contributions.length > 1 ? 'irr' : 'cagr';
  if (years < 0.95) return { kind, pct: null, years }; // "1 year ago" can be a day or two short of 365.25 days
  const pct = kind === 'cagr' ? cagr(plan.totalIn, plan.final, years)
    : irr(plan.contributions.map((c) => ({ t: yearsBetween(first, c.date), amount: c.amount })), plan.final, years);
  return { kind, pct, years };
}

// ---------- positions ----------

/**
 * Price of a stored buy/sell point in TODAY's adjusted prices.
 * Adjusted closes are rescaled backwards whenever a dividend is paid, so a price saved last year no longer matches
 * the current file. A point therefore stores the price used (`px`), the bar date it belongs to (`anchor`) and that
 * bar's close when it was saved (`anchorClose`); the price is rescaled by how much that bar's close has changed since.
 * For a point taken at a close (px === anchorClose) this is simply the bar's current close.
 */
export function effectivePrice(point, dates, closes) {
  if (!point || !isNum(point.px)) return null;
  const i = dates.indexOf(point.anchor);
  if (i < 0 || !isNum(closes[i]) || !isNum(point.anchorClose) || point.anchorClose <= 0) return point.px;
  return point.px * (closes[i] / point.anchorClose);
}

/**
 * Value of `shares` on every day of `calendar` (ascending dates), using the last close on or before that day.
 * Days before `from` or after `to` are null. Used to line positions up on one shared calendar.
 */
export function valueOnCalendar(calendar, dates, closes, shares, from = null, to = null) {
  const out = new Array(calendar.length).fill(null);
  let j = -1;
  for (let k = 0; k < calendar.length; k++) {
    const d = calendar[k];
    while (j + 1 < dates.length && dates[j + 1] <= d) j++;
    if ((from && d < from) || (to && d > to) || j < 0 || !isNum(closes[j])) continue;
    out[k] = shares * closes[j];
  }
  return out;
}

/** Add several calendar-aligned series; a day counts when at least one series has a value. */
export function sumSeries(list, length) {
  const out = new Array(length).fill(null);
  for (const s of list) for (let k = 0; k < length; k++) if (isNum(s[k])) out[k] = (out[k] ?? 0) + s[k];
  return out;
}
