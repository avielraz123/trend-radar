// Live layer: the ONLY module that talks to Finnhub.
// - REST queue limited to 50 calls / minute, with caching and in-flight de-duplication
// - one shared trades WebSocket with ref-counted subscriptions (max 50 symbols), auto-reconnect with backoff
// - a status ("off" | "connecting" | "live" | "error") that the footer shows
// The API key is read from localStorage and used only inside request URLs. It is never logged.
import { getKey, onStoreChange } from './store.js';

const REST = 'https://finnhub.io/api/v1';
const WS_URL = 'wss://ws.finnhub.io';
const MAX_PER_MIN = 50;
const MAX_SUBS = 50;
const QUOTE_TTL = 15_000;

let status = 'off';
let statusDetail = '';
const statusListeners = new Set();

function setStatus(s, detail = '') {
  if (s === status && detail === statusDetail) return;
  status = s; statusDetail = detail;
  statusListeners.forEach((fn) => { try { fn(status, statusDetail); } catch { /* ignore */ } });
}
export function getStatus() { return { status, detail: statusDetail }; }
export function onStatus(fn) { statusListeners.add(fn); fn(status, statusDetail); return () => statusListeners.delete(fn); }
export function hasKey() { return !!getKey(); }

// ---------- REST queue ----------
const sent = [];          // timestamps of calls in the last minute
const queue = [];         // pending { url, resolve, reject }
const cache = new Map();  // cacheKey -> { t, data }
const inflight = new Map();
let timer = null;
let authBad = false;     // the saved key was rejected: stop retrying the WebSocket until the key changes

function pump() {
  timer = null;
  const now = Date.now();
  while (sent.length && now - sent[0] > 60_000) sent.shift();
  while (queue.length && sent.length < MAX_PER_MIN) {
    const job = queue.shift();
    sent.push(Date.now());
    run(job);
  }
  if (queue.length && !timer) timer = setTimeout(pump, Math.max(250, 60_000 - (Date.now() - sent[0]) + 50));
}

async function run(job) {
  try {
    const res = await fetch(job.url);
    if (res.status === 401 || res.status === 403) { if (!job.test) { authBad = true; disconnect(); } throw new LiveError('The API key was rejected by Finnhub.', 'auth'); }
    if (res.status === 429) throw new LiveError('Finnhub rate limit reached. Try again in a minute.', 'rate');
    if (!res.ok) throw new LiveError(`Finnhub returned an error (${res.status}).`, 'http');
    const data = await res.json();
    job.resolve(data);
  } catch (e) {
    // Never pass through messages that could contain the request URL.
    job.reject(e instanceof LiveError ? e : new LiveError('Could not reach Finnhub (network problem).', 'network'));
  }
}

export class LiveError extends Error { constructor(msg, kind) { super(msg); this.kind = kind; } }

function request(path, params, { ttl = 0, key = null } = {}) {
  const k = key || getKey();
  if (!k) return Promise.reject(new LiveError('No Finnhub key saved.', 'nokey'));
  const qs = new URLSearchParams(params || {}).toString();
  const cacheKey = `${path}?${qs}`;
  const hit = cache.get(cacheKey);
  if (!key && hit && Date.now() - hit.t < ttl) return Promise.resolve(hit.data);
  if (!key && inflight.has(cacheKey)) return inflight.get(cacheKey);
  const p = new Promise((resolve, reject) => {
    queue.push({ test: !!key, url: `${REST}${path}?${qs}${qs ? '&' : ''}token=${encodeURIComponent(k)}`, resolve, reject });
    pump();
  }).then((data) => {
    if (!key) { cache.set(cacheKey, { t: Date.now(), data }); if (status !== 'live') setStatus('live'); }
    return data;
  }, (e) => {
    if (!key && e.kind !== 'cancel') setStatus('error', e.message);
    throw e;
  }).finally(() => inflight.delete(cacheKey));
  if (!key) inflight.set(cacheKey, p);
  return p;
}

/** Latest quote: { price, change, changePct, high, low, open, prevClose, t } or null if Finnhub has no data. */
export async function quote(symbol) {
  const q = await request('/quote', { symbol }, { ttl: QUOTE_TTL });
  if (!q || !q.c) return null;
  return { symbol, price: q.c, change: q.d, changePct: q.dp, high: q.h, low: q.l, open: q.o, prevClose: q.pc, t: q.t };
}

/** Quotes for several symbols; failures become null. Returns Map(symbol -> quote|null). */
export async function quotes(symbols) {
  const out = new Map();
  await Promise.all(symbols.map(async (s) => { try { out.set(s, await quote(s)); } catch { out.set(s, null); } }));
  return out;
}

export async function marketStatus() {
  const m = await request('/stock/market-status', { exchange: 'US' }, { ttl: 60_000 });
  return { isOpen: !!m.isOpen, session: m.session || (m.isOpen ? 'regular' : 'closed'), holiday: m.holiday || null };
}

const day = (d) => d.toISOString().slice(0, 10);
export async function companyNews(symbol, days = 7) {
  const to = new Date(); const from = new Date(to.getTime() - days * 86400_000);
  const a = await request('/company-news', { symbol, from: day(from), to: day(to) }, { ttl: 600_000 });
  return Array.isArray(a) ? a : [];
}
export async function marketNews() {
  const a = await request('/news', { category: 'general' }, { ttl: 600_000 });
  return Array.isArray(a) ? a : [];
}

/**
 * Earnings calendar between two dates ("YYYY-MM-DD"), all companies, one request.
 * Returns Finnhub's rows: { symbol, date, hour, epsEstimate, epsActual, quarter, year, ... }. Cached for 12 hours.
 */
export async function earningsCalendar(from, to) {
  const r = await request('/calendar/earnings', { from, to }, { ttl: 12 * 3600_000 });
  return Array.isArray(r?.earningsCalendar) ? r.earningsCalendar : [];
}

/** Check a key without saving it. Resolves true, or throws a LiveError with a friendly message. */
export async function testKey(key) {
  const q = await request('/quote', { symbol: 'SPY' }, { key: key.trim() });
  if (!q || typeof q.c !== 'number') throw new LiveError('Finnhub answered, but not with a quote.', 'http');
  return true;
}

// ---------- WebSocket (trades) ----------
let ws = null;
let wsOpen = false;
let backoff = 1000;
let reconnectTimer = null;
let idleTimer = null;
const subs = new Map(); // symbol -> Set(callback)

function wsSend(obj) { if (ws && wsOpen) { try { ws.send(JSON.stringify(obj)); } catch { /* ignore */ } } }

function connect() {
  const k = getKey();
  if (!k || ws || !subs.size || authBad) return;
  clearTimeout(reconnectTimer);
  if (status !== 'live') setStatus('connecting');
  let sock;
  try { sock = new WebSocket(`${WS_URL}?token=${encodeURIComponent(k)}`); }
  catch { setStatus('error', 'Could not open the live connection.'); return; }
  ws = sock;
  sock.onopen = () => {
    if (ws !== sock) return;
    wsOpen = true; backoff = 1000; setStatus('live');
    for (const s of subs.keys()) wsSend({ type: 'subscribe', symbol: s });
  };
  sock.onmessage = (ev) => {
    let msg; try { msg = JSON.parse(ev.data); } catch { return; }
    if (msg.type !== 'trade' || !Array.isArray(msg.data)) return;
    const latest = new Map();
    for (const t of msg.data) { const cur = latest.get(t.s); if (!cur || t.t >= cur.t) latest.set(t.s, t); }
    for (const [sym, t] of latest) {
      const set = subs.get(sym); if (!set) continue;
      const trade = { symbol: sym, price: t.p, t: t.t, volume: t.v };
      set.forEach((cb) => { try { cb(trade); } catch { /* ignore */ } });
    }
  };
  sock.onclose = () => {
    if (ws !== sock) return;
    ws = null; wsOpen = false;
    if (subs.size && getKey()) {
      setStatus('connecting', 'Live connection lost, retrying…');
      reconnectTimer = setTimeout(connect, backoff);
      backoff = Math.min(backoff * 2, 30_000);
    }
  };
  sock.onerror = () => { /* onclose follows and handles the retry */ };
}

function disconnect() {
  clearTimeout(reconnectTimer);
  const s = ws; ws = null; wsOpen = false;
  if (s) { try { s.close(); } catch { /* ignore */ } }
}

/**
 * Subscribe to live trades of a symbol. Returns an unsubscribe function.
 * Ref-counted: many callers can share one symbol. Beyond 50 symbols the request is ignored
 * (free-plan limit) and the returned function is a no-op.
 */
export function subscribe(symbol, cb) {
  if (!getKey()) return () => {};
  let set = subs.get(symbol);
  if (!set) {
    if (subs.size >= MAX_SUBS) return () => {};
    set = new Set(); subs.set(symbol, set);
    wsSend({ type: 'subscribe', symbol });
  }
  set.add(cb);
  clearTimeout(idleTimer);
  connect();
  let done = false;
  return () => {
    if (done) return; done = true;
    set.delete(cb);
    if (!set.size && subs.get(symbol) === set) {
      subs.delete(symbol);
      wsSend({ type: 'unsubscribe', symbol });
      if (!subs.size) { clearTimeout(idleTimer); idleTimer = setTimeout(() => { if (!subs.size) disconnect(); }, 5000); }
    }
  };
}

// React to the key being saved / removed in Settings.
onStoreChange((what) => {
  if (what !== 'key') return;
  cache.clear(); authBad = false;
  queue.splice(0).forEach((j) => j.reject(new LiveError('Cancelled.', 'cancel')));
  disconnect();
  if (getKey()) { setStatus('connecting'); connect(); request('/quote', { symbol: 'SPY' }, { ttl: QUOTE_TTL }).catch(() => {}); }
  else { subs.clear(); setStatus('off'); }
});

/** Called once at startup: a cheap call so the footer can show whether the key works. */
export function init() {
  if (!getKey()) { setStatus('off'); return; }
  setStatus('connecting');
  request('/quote', { symbol: 'SPY' }, { ttl: QUOTE_TTL }).catch(() => {});
}
