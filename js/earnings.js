// Earnings calendar: when companies report their results. Big price moves are common around these dates.
// Source 1: data/earnings.json (written by the pipeline when it has a Finnhub key; may be absent:
//           companion.json's "earnings_checked" tells whether it exists).
// Source 2: the user's own Finnhub key, ONE /calendar/earnings request through js/live.js, cached 12 hours.
// With neither, source is null and pages show a quiet hint. Nothing here ever throws to the caller.
import { esc, fmtDate, daysBetween, easternNow } from './util.js';
import { DATA_BASE, loadCore, loadCompanion } from './data.js';
import { getJson, setJson, getKey, onStoreChange } from './store.js';
import * as live from './live.js';

const CACHE_KEY = 'tr-earnings-cache';
const CACHE_MS = 12 * 3600_000;
const DAYS_BACK = 7, DAYS_AHEAD = 45;
const HOURS = { bmo: 'before open', amc: 'after close', dmh: 'during market hours' };
const HOURS_LONG = { bmo: 'before the market opens', amc: 'after the market closes', dmh: 'during market hours' };

/** Today's date in US Eastern time ("YYYY-MM-DD"): the calendar the earnings dates use. */
export const todayEt = () => easternNow().date;

const isoPlus = (d, n) => { const x = new Date(`${d}T00:00:00Z`); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };
const okDate = (d) => typeof d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d);
const numOrNull = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);

function shape(items, source, asOf) {
  const seen = new Set();
  const clean = [];
  for (const it of items || []) {
    if (!it || typeof it.symbol !== 'string' || !okDate(it.date)) continue;
    const k = `${it.symbol}|${it.date}`;
    if (seen.has(k)) continue;
    seen.add(k);
    clean.push({ symbol: it.symbol, date: it.date, hour: HOURS[it.hour] ? it.hour : '', eps_estimate: numOrNull(it.eps_estimate), eps_actual: numOrNull(it.eps_actual),
      quarter: numOrNull(it.quarter), year: numOrNull(it.year) });
  }
  clean.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.symbol.localeCompare(b.symbol)));
  const bySymbol = new Map();
  for (const it of clean) { if (!bySymbol.has(it.symbol)) bySymbol.set(it.symbol, []); bySymbol.get(it.symbol).push(it); }
  return { items: clean, bySymbol, source, asOf: asOf || null };
}
const NONE = () => shape([], null, null);

async function fromDataFile() {
  // companion.json says whether this data build has an earnings calendar ("earnings_checked"), so a missing
  // earnings.json is never requested (no 404 in the console).
  let meta = null;
  try {
    const [core, comp] = await Promise.all([loadCore(), loadCompanion()]);
    if (!comp || comp.earnings_checked !== true) return null;
    meta = core.meta;
  } catch { return null; }
  try {
    const res = await fetch(`${DATA_BASE}earnings.json?v=${encodeURIComponent(meta.generated_at || meta.as_of || '')}`);
    if (!res.ok) return null;
    const j = await res.json();
    if (!j || !Array.isArray(j.items)) return null;
    return shape(j.items, 'data', j.as_of || meta.as_of);
  } catch { return null; }
}

async function fromLive() {
  if (!getKey()) return null;
  const today = todayEt();
  const cache = getJson(CACHE_KEY, {}) || {};
  const c = cache.live;
  if (c && Array.isArray(c.items) && Date.now() - c.t < CACHE_MS && c.t <= Date.now()) return shape(c.items, 'live', c.asOf);
  try {
    const [rows, core] = await Promise.all([live.earningsCalendar(isoPlus(today, -DAYS_BACK), isoPlus(today, DAYS_AHEAD)), loadCore()]);
    const items = rows.filter((r) => r && core.info.has(r.symbol) && core.info.get(r.symbol).type !== 'etf')
      .map((r) => ({ symbol: r.symbol, date: r.date, hour: r.hour || '', eps_estimate: r.epsEstimate, eps_actual: r.epsActual, quarter: r.quarter, year: r.year }));
    const out = shape(items, 'live', today);
    setJson(CACHE_KEY, { ...(getJson(CACHE_KEY, {}) || {}), live: { t: Date.now(), asOf: today, items: out.items } });
    return out;
  } catch {
    // Network or rate-limit trouble: an older cached calendar is still better than nothing.
    return c && Array.isArray(c.items) ? shape(c.items, 'live', c.asOf) : null;
  }
}

let promise = null;
/**
 * The earnings calendar. Never rejects.
 * @returns {Promise<{ items: Item[], bySymbol: Map<string, Item[]>, source: 'data'|'live'|null, asOf: string|null }>}
 * Item = { symbol, date: "YYYY-MM-DD", hour: "bmo"|"amc"|"dmh"|"", eps_estimate, eps_actual, quarter, year }
 */
export function getEarnings() {
  if (!promise) {
    promise = (async () => (await fromDataFile()) || (await fromLive()) || NONE())().catch(() => NONE());
    // "No source" is not final: the user may add a key later.
    promise.then((r) => { if (!r.source) promise = null; });
  }
  return promise;
}
onStoreChange((what) => { if (what === 'key') promise = null; });

/** The next report of `symbol`, today or later (US Eastern date), or null. */
export async function nextEarnings(symbol) {
  const e = await getEarnings();
  return nextOf(e, symbol);
}
/** Same, for a calendar that is already loaded. */
export function nextOf(earnings, symbol, today = todayEt()) {
  return (earnings?.bySymbol.get(symbol) || []).find((it) => it.date >= today) || null;
}

/** True when the report is within the next `days` calendar days, counting today (the data contract's "earnings soon"). */
export function isSoon(item, today = todayEt(), days = 7) {
  if (!item || !okDate(item.date)) return false;
  const d = daysBetween(today, item.date);
  return d >= 0 && d < days;
}

/** "today" / "tomorrow" / "in 3 days" */
export function whenText(item, today = todayEt()) {
  const d = daysBetween(today, item.date);
  return d === 0 ? 'today' : d === 1 ? 'tomorrow' : `in ${d} days`;
}
export const hourText = (item, long = false) => (long ? HOURS_LONG : HOURS)[item?.hour] || '';

const ICON = '<svg class="earn-ico" viewBox="0 0 16 16" width="12" height="12" aria-hidden="true"><rect x="2" y="3.5" width="12" height="10.5" rx="2" fill="none" stroke="currentColor" stroke-width="1.5"/><path d="M2 7h12M5.5 1.8v3M10.5 1.8v3" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>';

/** Small badge like "Earnings in 3 days · after close". '' when there is no report within 14 days. */
export function earningsBadgeHtml(item, today = todayEt(), { short = false } = {}) {
  if (!item || !okDate(item.date)) return '';
  const d = daysBetween(today, item.date);
  if (d < 0 || d > 14) return '';
  const hour = hourText(item);
  const tip = `Reports earnings on ${fmtDate(item.date)}${hour ? `, ${hourText(item, true)}` : ''}. Big price moves are common around earnings.`;
  const full = `Earnings ${whenText(item, today)}${hour ? ` · ${hour}` : ''}`;
  const cls = `earn-badge${isSoon(item, today) ? ' soon' : ''}${short ? ' short' : ''}`;
  if (short) return `<span class="${cls}" title="${esc(tip)}">${ICON}<span aria-hidden="true">${d === 0 ? 'today' : `${d}d`}</span><span class="sr-only">Earnings ${esc(whenText(item, today))}</span></span>`;
  return `<span class="${cls}" title="${esc(tip)}">${ICON}${esc(full)}</span>`;
}

/** The quiet hint pages show when there is no calendar at all. */
export const NO_EARNINGS_HINT = 'Earnings dates need a Finnhub key in <a href="#/settings">Settings</a>.';
