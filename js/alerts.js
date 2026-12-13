// Alerts engine. Rules and history live in localStorage ("tr-alerts", versioned). Everything runs in the browser:
// alerts can only be checked while Trend Radar is open in a tab (no server, no e-mail, no push).
//  (a) evaluateEod(): on every app load, against the end-of-day data (snapshot signals/prices + earnings calendar);
//  (b) live: while the app is open with a Finnhub key and the market is open, price and day-move rules are also
//      checked against live prices from js/live.js (one quote per symbol, then the shared trades WebSocket).
// Delivery: an in-app toast, the bell badge (unseen count), the history on #/alerts, and a browser Notification
// when the user switched that on.
import { esc, fmtPrice, fmtPct, fmtDate, isNum, daysBetween, approxMarketStatus, easternNow, stockHref } from './util.js';
import { getJson, setJson, getWatchlist, getKey, onStoreChange } from './store.js';
import { SIGNALS, signalMeta } from './signals.js';
import { getEarnings, nextOf, todayEt, hourText } from './earnings.js';
import * as live from './live.js';

const KEY = 'tr-alerts';
const VERSION = 1;
const MAX_HISTORY = 100;
const MAX_RULES = 50;
const MAX_LIVE_SYMBOLS = 20;      // live checks: at most this many symbols (free plan: 50 streams, 60 calls/min)
const LIVE_REFRESH_MS = 5 * 60_000; // REST fallback between WebSocket ticks: 20 symbols / 5 min = 4 calls/min
export const WATCHLIST = '*watchlist';

export const RULE_TYPES = [
  { id: 'price_above', label: 'Price goes above…', needs: 'price', live: true },
  { id: 'price_below', label: 'Price goes below…', needs: 'price', live: true },
  { id: 'day_move', label: 'Moves more than ±…% in a day', needs: 'pct', live: true },
  { id: 'signal_bullish', label: 'Any bullish signal fires', needs: null, live: false },
  { id: 'signal_bearish', label: 'Any bearish signal fires', needs: null, live: false },
  { id: 'signal', label: 'A specific signal fires…', needs: 'signal', live: false },
  { id: 'earnings', label: 'Earnings report within … days', needs: 'days', live: false },
];
const TYPE = Object.fromEntries(RULE_TYPES.map((t) => [t.id, t]));

// ---------- storage ----------
function blank() { return { v: VERSION, rules: [], history: [], notify: false }; }
function load() {
  const s = getJson(KEY, null);
  if (!s || typeof s !== 'object' || s.v !== VERSION) return blank(); // unknown or older layout: start clean
  return { v: VERSION, rules: Array.isArray(s.rules) ? s.rules.filter((r) => r && TYPE[r.type] && typeof r.target === 'string') : [],
    history: Array.isArray(s.history) ? s.history.filter((h) => h && typeof h.text === 'string') : [], notify: s.notify === true };
}
function save(s) { setJson(KEY, s, 'alerts'); }
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);

export const getRules = () => load().rules;
export const getHistory = () => load().history;
export const unseenCount = () => load().history.filter((h) => !h.seen).length;
export function markAllSeen() { const s = load(); if (s.history.some((h) => !h.seen)) { s.history.forEach((h) => { h.seen = true; }); save(s); } }
export function clearHistory() { const s = load(); s.history = []; save(s); }

/** Check and tidy a rule draft. Returns { rule } or { error }. `info` is core.info (symbol lookup). */
export function validateRule(d, info) {
  const t = TYPE[d?.type];
  if (!t) return { error: 'Choose what to watch for.' };
  let target = String(d.target || '').trim().toUpperCase();
  if (d.target === WATCHLIST) target = WATCHLIST;
  else if (!target) return { error: 'Type a stock symbol, for example AAPL.' };
  else if (info && !info.has(target)) return { error: `"${target}" is not in Trend Radar's list (S&P 500 stocks and the main ETFs).` };
  const rule = { type: t.id, target };
  if (t.needs === 'price' || t.needs === 'pct' || t.needs === 'days') {
    const v = Number(d.value);
    if (!Number.isFinite(v) || v <= 0) return { error: t.needs === 'price' ? 'Enter a price above 0.' : t.needs === 'pct' ? 'Enter a percentage above 0, for example 5.' : 'Enter a number of days, for example 7.' };
    if (t.needs === 'pct' && v > 100) return { error: 'A day move cannot be more than 100%.' };
    if (t.needs === 'days' && v > 45) return { error: 'The earnings calendar only looks 45 days ahead.' };
    if (t.needs === 'price' && target === WATCHLIST) return { error: 'A price level only makes sense for one stock. Choose a symbol.' };
    rule.value = t.needs === 'days' ? Math.round(v) : Math.round(v * 100) / 100;
  }
  if (t.needs === 'signal') {
    if (!SIGNALS.some((x) => x.id === d.signal)) return { error: 'Choose a signal.' };
    rule.signal = d.signal;
  }
  if (info && t.id === 'earnings' && target !== WATCHLIST && info.get(target)?.type === 'etf') return { error: 'Funds (ETFs) do not report earnings. Choose a company.' };
  return { rule };
}

export function addRule(draft, info) {
  const { rule, error } = validateRule(draft, info);
  if (error) return { error };
  const s = load();
  if (s.rules.length >= MAX_RULES) return { error: `You already have ${MAX_RULES} alerts. Delete one first.` };
  const full = { id: uid(), ...rule, paused: false, created: Date.now(), seenAsOf: null, fired: {}, on: {} };
  s.rules.push(full); save(s);
  return { rule: full };
}
export function updateRule(id, draft, info) {
  const { rule, error } = validateRule(draft, info);
  if (error) return { error };
  const s = load(); const i = s.rules.findIndex((r) => r.id === id);
  if (i < 0) return { error: 'That alert no longer exists.' };
  // A changed rule starts fresh: it may fire again on the latest data.
  s.rules[i] = { ...s.rules[i], ...rule, value: rule.value, signal: rule.signal, seenAsOf: null, fired: {}, on: {} };
  save(s);
  return { rule: s.rules[i] };
}
export function deleteRule(id) { const s = load(); s.rules = s.rules.filter((r) => r.id !== id); save(s); }
export function setPaused(id, paused) { const s = load(); const r = s.rules.find((x) => x.id === id); if (r) { r.paused = !!paused; save(s); } }

/** Plain-English description of a rule, e.g. "AAPL: price goes above $200.00". */
export function describeRule(r) {
  const who = r.target === WATCHLIST ? 'Any stock in my watchlist' : r.target;
  switch (r.type) {
    case 'price_above': return `${who}: price goes above $${fmtPrice(r.value)}`;
    case 'price_below': return `${who}: price goes below $${fmtPrice(r.value)}`;
    case 'day_move': return `${who}: moves more than ±${r.value}% in one day`;
    case 'signal_bullish': return `${who}: any bullish signal fires`;
    case 'signal_bearish': return `${who}: any bearish signal fires`;
    case 'signal': return `${who}: ${signalMeta(r.signal).name} fires`;
    case 'earnings': return `${who}: earnings report within ${r.value} day${r.value === 1 ? '' : 's'}`;
    default: return who;
  }
}
export const isLiveType = (type) => !!TYPE[type]?.live;

// ---------- evaluation helpers ----------
const targets = (rule, has) => (rule.target === WATCHLIST ? getWatchlist() : [rule.target]).filter((s) => has(s));
// The calendar date of a signal that fired `daysAgo` trading days before `asOf` (weekends skipped; holidays are not known).
function eventDate(asOf, daysAgo) {
  const d = new Date(`${asOf}T00:00:00Z`);
  for (let n = daysAgo; n > 0;) { d.setUTCDate(d.getUTCDate() - 1); const w = d.getUTCDay(); if (w !== 0 && w !== 6) n--; }
  return d.toISOString().slice(0, 10);
}

/** Price / day-move check of one rule for one symbol. Mutates rule.on / rule.fired; returns the trigger text or null. */
function checkPrice(rule, sym, price, pct, day, isLive) {
  if (rule.fired?.[sym] && rule.fired[sym] > day) return null; // never go back in time
  rule.on = rule.on || {}; rule.fired = rule.fired || {};
  if (rule.type === 'day_move') {
    if (!isNum(pct) || Math.abs(pct) < rule.value || rule.fired[sym] === day) return null;
    rule.fired[sym] = day;
    return isLive ? `${sym} is ${pct > 0 ? 'up' : 'down'} ${fmtPct(pct)} today, more than your ±${rule.value}% limit.`
      : `${sym} moved ${fmtPct(pct)} on ${fmtDate(day)}, more than your ±${rule.value}% limit.`;
  }
  if (!isNum(price)) return null;
  const above = rule.type === 'price_above';
  const hit = above ? price > rule.value : price < rule.value;
  if (!hit) { rule.on[sym] = false; return null; } // back on the other side: the alert is armed again
  if (rule.on[sym] || rule.fired[sym] === day) { rule.on[sym] = true; return null; }
  rule.on[sym] = true; rule.fired[sym] = day;
  return `${sym} ${isLive ? 'is trading at' : 'closed at'} $${fmtPrice(price)}, ${above ? 'above' : 'below'} your $${fmtPrice(rule.value)} level${isLive ? '' : ` (${fmtDate(day)})`}.`;
}

function checkSignals(rule, sym, row, asOf) {
  const out = [];
  rule.fired = rule.fired || {};
  for (const s of row.signals || []) {
    const m = signalMeta(s.id);
    if (rule.type === 'signal' ? s.id !== rule.signal : m.dir !== (rule.type === 'signal_bullish' ? 'bullish' : 'bearish')) continue;
    const when = eventDate(asOf, s.days_ago || 0);
    // First look of a new rule: only the latest day counts. Later: everything since the data it last saw.
    if (rule.seenAsOf ? when <= rule.seenAsOf : s.days_ago !== 0) continue;
    const k = `${sym}|${s.id}`;
    if (rule.fired[k] && Math.abs(daysBetween(rule.fired[k], when)) <= 6) continue; // the same event, seen before
    rule.fired[k] = when;
    out.push(`${sym}: ${m.name} (${m.dir}) fired on ${fmtDate(when)}.`);
  }
  return out;
}

function checkEarnings(rule, sym, earnings, today) {
  const it = nextOf(earnings, sym, today);
  if (!it) return null;
  const d = daysBetween(today, it.date);
  rule.fired = rule.fired || {};
  if (d > rule.value || rule.fired[sym] === it.date) return null; // once per report
  rule.fired[sym] = it.date;
  const hour = hourText(it, true);
  return `${sym} reports earnings ${d === 0 ? 'today' : d === 1 ? 'tomorrow' : `in ${d} days`} (${fmtDate(it.date)}${hour ? `, ${hour}` : ''}). Big moves are common around earnings.`;
}

// ---------- delivery ----------
function record(s, rule, sym, text, source, away) {
  const h = { id: uid(), ruleId: rule.id, type: rule.type, symbol: sym, text, t: Date.now(), source, seen: false, away: !!away };
  s.history.unshift(h);
  if (s.history.length > MAX_HISTORY) s.history.length = MAX_HISTORY;
  return h;
}

function deliver(found, { away = false } = {}) {
  if (!found.length) return;
  const one = found.length === 1;
  const title = one ? 'Alert' : away ? 'While you were away' : 'Alerts';
  const text = one ? found[0].text : `${found.length} alerts triggered${away ? ' on the latest data' : ''}: ${[...new Set(found.map((f) => f.symbol))].slice(0, 6).join(', ')}.`;
  toast(text, { title, href: '#/alerts', linkText: one ? 'Open alerts' : 'See them all' });
  notify(one ? `Trend Radar alert: ${found[0].symbol}` : `Trend Radar: ${found.length} alerts`, text, one ? found[0].id : 'batch');
}

// ---------- (a) end-of-day evaluation ----------
let core = null;
let evalRunning = null;

/**
 * Check every active rule against the end-of-day data. Safe to call often: a rule fires at most once per
 * symbol per day (signals: once per event, earnings: once per report). Returns the new history entries.
 */
export function evaluateEod(coreData = core, opts = {}) {
  if (!coreData) return Promise.resolve([]);
  const next = (evalRunning || Promise.resolve()).then(() => runEod(coreData, opts)).catch((e) => { console.warn('alerts: evaluation failed', e); return []; });
  evalRunning = next;
  return next;
}

async function runEod(c, { away = false } = {}) {
  const asOf = c.snapshot?.as_of || c.meta?.as_of;
  if (!asOf || !load().rules.some((r) => !r.paused)) return [];
  const needEarnings = load().rules.some((r) => !r.paused && r.type === 'earnings');
  const earnings = needEarnings ? await getEarnings() : null;
  const today = todayEt();
  const s = load(); // re-read after the await: the user may have edited rules meanwhile
  const found = [];
  let changed = false;
  for (const rule of s.rules) {
    if (rule.paused) continue;
    const before = JSON.stringify([rule.fired, rule.on, rule.seenAsOf]);
    const isAway = away && !!rule.seenAsOf && rule.seenAsOf < asOf;
    for (const sym of targets(rule, (x) => c.rowBySymbol.has(x))) {
      const row = c.rowBySymbol.get(sym);
      let texts = [];
      if (rule.type === 'earnings') { if (earnings?.source) { const t = checkEarnings(rule, sym, earnings, today); if (t) texts = [t]; } }
      else if (rule.type.startsWith('signal')) texts = checkSignals(rule, sym, row, asOf);
      else { const t = checkPrice(rule, sym, row.close, row.chg1d, asOf, false); if (t) texts = [t]; }
      for (const t of texts) found.push({ ...record(s, rule, sym, t, 'eod', isAway), isAway });
    }
    if (rule.type !== 'earnings') rule.seenAsOf = asOf;
    if (JSON.stringify([rule.fired, rule.on, rule.seenAsOf]) !== before) changed = true;
  }
  if (changed || found.length) save(s);
  deliver(found, { away: found.some((f) => f.isAway) });
  return found;
}

// ---------- (b) live evaluation ----------
let liveUnsubs = [];
let liveTimer = null;
let liveTick = null;
let liveOn = false;
const prevClose = new Map();

function liveSymbols() {
  if (!core) return [];
  const out = new Set();
  for (const r of load().rules) {
    if (r.paused || !isLiveType(r.type)) continue;
    for (const sym of targets(r, (x) => core.rowBySymbol.has(x))) { if (out.size < MAX_LIVE_SYMBOLS) out.add(sym); }
  }
  return [...out];
}

function checkLive(sym, price) {
  if (!isNum(price) || price <= 0) return;
  const day = easternNow().date;
  const pc = prevClose.get(sym);
  const pct = isNum(pc) && pc > 0 ? (price / pc - 1) * 100 : null;
  const s = load();
  const found = [];
  let changed = false;
  for (const rule of s.rules) {
    if (rule.paused || !isLiveType(rule.type)) continue;
    if (!(rule.target === WATCHLIST ? getWatchlist().includes(sym) : rule.target === sym)) continue;
    const before = JSON.stringify([rule.fired, rule.on]);
    const t = checkPrice(rule, sym, price, pct, day, true);
    if (t) found.push(record(s, rule, sym, t, 'live', false));
    if (JSON.stringify([rule.fired, rule.on]) !== before) changed = true;
  }
  if (changed || found.length) save(s);
  deliver(found);
}

/** A live price arrived for `sym` (from the live layer; also the entry point the smoke test uses). */
export function onLivePrice(sym, price, prevClosePrice) {
  if (isNum(prevClosePrice) && prevClosePrice > 0) prevClose.set(sym, prevClosePrice);
  checkLive(sym, price);
}

function stopLive() {
  liveUnsubs.forEach((f) => { try { f(); } catch { /* ignore */ } });
  liveUnsubs = [];
  clearInterval(liveTimer); liveTimer = null;
  liveOn = false;
}

async function refreshQuotes(symbols) {
  const qs = await live.quotes(symbols);
  for (const [sym, q] of qs) {
    if (!q) continue;
    if (isNum(q.prevClose) && q.prevClose > 0) prevClose.set(sym, q.prevClose);
    // Only today's prices count: outside trading days the quote is the last close, which the daily data already covers.
    if (q.t && easternNow(new Date(q.t * 1000)).date === easternNow().date) checkLive(sym, q.price);
  }
}

async function syncLive() {
  const symbols = getKey() && approxMarketStatus().isOpen && !document.hidden ? liveSymbols() : [];
  if (!symbols.length) { if (liveOn) stopLive(); return; }
  const sig = symbols.join(',');
  if (liveOn === sig) return;
  stopLive();
  liveOn = sig;
  try { const st = await live.marketStatus(); if (!st.isOpen) { liveOn = false; return; } } catch { /* fall back to the clock */ }
  if (liveOn !== sig) return;
  liveUnsubs = symbols.map((sym) => live.subscribe(sym, (t) => checkLive(sym, t.price)));
  refreshQuotes(symbols).catch(() => {});
  liveTimer = setInterval(() => { if (!document.hidden) refreshQuotes(symbols).catch(() => {}); }, LIVE_REFRESH_MS);
}

/** What the live checker is doing right now, for the alerts page. */
export function liveState() {
  const hasKey = !!getKey();
  const symbols = liveSymbols();
  return { hasKey, marketOpen: approxMarketStatus().isOpen, running: !!liveOn, symbols, max: MAX_LIVE_SYMBOLS };
}

// ---------- browser notifications ----------
export const notifySupported = () => typeof window !== 'undefined' && 'Notification' in window;
/** 'unsupported' | 'default' | 'granted' | 'denied' */
export function notifyPermission() { try { return notifySupported() ? Notification.permission : 'unsupported'; } catch { return 'unsupported'; } }
export const notifyEnabled = () => load().notify && notifyPermission() === 'granted';
export function setNotifyEnabled(on) { const s = load(); s.notify = !!on; save(s); }

/** Ask the browser for permission. Call ONLY from a click. Resolves to the resulting permission state. */
export async function requestNotifyPermission() {
  if (!notifySupported()) return 'unsupported';
  let p = notifyPermission();
  if (p === 'default') {
    try { p = await new Promise((res, rej) => { const r = Notification.requestPermission(res); if (r && r.then) r.then(res, rej); }); }
    catch { p = notifyPermission(); }
  }
  setNotifyEnabled(p === 'granted');
  return p;
}

function notify(title, body, tag) {
  if (!notifyEnabled()) return false;
  try {
    const n = new Notification(title, { body, tag: `tr-${tag}`, icon: 'assets/favicon.svg' });
    n.onclick = () => { try { window.focus(); location.hash = '#/alerts'; n.close(); } catch { /* ignore */ } };
    return true;
  } catch { return false; } // some mobile browsers only allow notifications from a service worker
}

/** The "test notification" button: always shows the in-app toast; also a browser notification when enabled. */
export function sendTest() {
  toast('This is what an alert looks like. Real ones also appear under the bell.', { title: 'Test alert', href: '#/alerts', linkText: 'Open alerts' });
  return notify('Trend Radar: test alert', 'Notifications work. You will see one like this when an alert triggers while the site is open.', 'test');
}

// ---------- toasts ----------
let toastBox = null;
export function toast(text, { title = '', href = '', linkText = 'Open', ms = 9000 } = {}) {
  if (typeof document === 'undefined') return;
  if (!toastBox) {
    toastBox = document.createElement('div');
    toastBox.className = 'toasts'; toastBox.id = 'toasts';
    toastBox.setAttribute('role', 'region'); toastBox.setAttribute('aria-label', 'Alerts'); toastBox.setAttribute('aria-live', 'polite');
    document.body.appendChild(toastBox);
  }
  const el = document.createElement('div');
  el.className = 'toast';
  el.innerHTML = `<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" class="toast-ico"><path d="M6 16V11a6 6 0 0 1 12 0v5l1.5 2h-15L6 16Z" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/><path d="M10 20.5a2 2 0 0 0 4 0" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>
    <div class="toast-body">${title ? `<strong>${esc(title)}</strong>` : ''}<p>${esc(text)}</p>${href ? `<a href="${esc(href)}">${esc(linkText)} →</a>` : ''}</div>
    <button type="button" class="toast-close" aria-label="Dismiss">×</button>`;
  const close = () => { clearTimeout(timer); el.remove(); };
  let timer = setTimeout(close, ms);
  el.addEventListener('mouseenter', () => clearTimeout(timer));
  el.addEventListener('mouseleave', () => { timer = setTimeout(close, 4000); });
  el.addEventListener('focusin', () => clearTimeout(timer));
  el.querySelector('.toast-close').addEventListener('click', close);
  el.querySelector('a')?.addEventListener('click', close);
  while (toastBox.children.length >= 3) toastBox.firstElementChild.remove();
  toastBox.appendChild(el);
}

// ---------- start-up ----------
let started = false;
/** Called once by the app shell when the core data is loaded. */
export function init(coreData) {
  core = coreData;
  if (started) return;
  started = true;
  evaluateEod(core, { away: true });
  syncLive();
  setInterval(syncLive, 60_000); // market opens / closes, tab hidden / shown
  document.addEventListener('visibilitychange', syncLive);
  let last = JSON.stringify(liveSymbols());
  onStoreChange((what) => {
    if (what === 'key') { stopLive(); prevClose.clear(); syncLive(); return; }
    if (what === 'watchlist') evaluateEod();
    if (what === 'alerts' || what === 'watchlist') { const now = JSON.stringify(liveSymbols()); if (now !== last) { last = now; syncLive(); } }
  });
}
export const linkFor = (h) => (h.symbol ? stockHref(h.symbol) : '#/alerts');
