// The practice portfolio ("My investments"), kept in this browser's localStorage under "tr-portfolio".
//
// Schema v1:
// { v: 1, budget: 10000,
//   positions: [{ id, symbol, amount, created,
//                 buy:    { date, anchor, px, anchorClose, src, spyPx, spyAnchor, spyAnchorClose },
//                 closed: null | { ...same shape as buy } }] }
// - amount: practice dollars put in. Shares are derived (amount / buy price), never stored.
// - date: the day the user chose. anchor: the trading day whose close the price belongs to.
// - px: the price used; anchorClose: that day's adjusted close when the point was saved (see perf.effectivePrice).
// - src: 'close' (that day's closing price), 'latest' (date after the newest data: newest close) or 'live' (Finnhub quote).
// - spy*: the same for SPY, so "the same money in the S&P 500" uses the same day.
const KEY = 'tr-portfolio';
export const SCHEMA = 1;
export const DEFAULT_BUDGET = 10000;

const num = (v) => typeof v === 'number' && Number.isFinite(v);
const date = (s) => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s);
export const emptyPortfolio = () => ({ v: SCHEMA, budget: DEFAULT_BUDGET, positions: [] });
export const newId = () => `p${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;

function cleanPoint(p) {
  if (!p || typeof p !== 'object') return null;
  if (!date(p.date) || !date(p.anchor) || !num(p.px) || p.px <= 0 || !num(p.spyPx) || p.spyPx <= 0) return null;
  return {
    date: p.date, anchor: p.anchor, px: p.px, anchorClose: num(p.anchorClose) && p.anchorClose > 0 ? p.anchorClose : p.px,
    src: ['close', 'latest', 'live'].includes(p.src) ? p.src : 'close',
    spyPx: p.spyPx, spyAnchor: date(p.spyAnchor) ? p.spyAnchor : p.anchor, spyAnchorClose: num(p.spyAnchorClose) && p.spyAnchorClose > 0 ? p.spyAnchorClose : p.spyPx,
  };
}

/** Validate anything (storage, an imported file) into a clean portfolio. Throws when it is not a portfolio at all. */
export function sanitize(raw) {
  if (!raw || typeof raw !== 'object' || !Array.isArray(raw.positions)) throw new Error('This file is not a Trend Radar backup.');
  if (num(raw.v) && raw.v > SCHEMA) throw new Error('This backup was made by a newer version of Trend Radar.');
  const seen = new Set();
  const positions = [];
  for (const p of raw.positions) {
    if (!p || typeof p !== 'object' || typeof p.symbol !== 'string' || !/^[A-Z0-9.\-]{1,10}$/.test(p.symbol)) continue;
    if (!num(p.amount) || p.amount <= 0) continue;
    const buy = cleanPoint(p.buy);
    if (!buy) continue;
    let id = typeof p.id === 'string' && /^[\w-]{1,40}$/.test(p.id) ? p.id : newId();
    while (seen.has(id)) id = newId();
    seen.add(id);
    positions.push({ id, symbol: p.symbol, amount: p.amount, created: typeof p.created === 'string' ? p.created.slice(0, 30) : null, buy, closed: p.closed ? cleanPoint(p.closed) : null });
  }
  return { v: SCHEMA, budget: num(raw.budget) && raw.budget >= 0 ? raw.budget : DEFAULT_BUDGET, positions };
}

export function loadPortfolio() {
  try {
    const raw = localStorage.getItem(KEY);
    return raw ? sanitize(JSON.parse(raw)) : emptyPortfolio();
  } catch { return emptyPortfolio(); }
}

/** Returns false when the browser refused to store it (private mode, storage full). */
export function savePortfolio(pf) {
  try { localStorage.setItem(KEY, JSON.stringify({ v: SCHEMA, budget: pf.budget, positions: pf.positions })); return true; } catch { return false; }
}

/** The backup file's text. */
export function exportJson(pf) {
  return JSON.stringify({ app: 'trend-radar', kind: 'practice-portfolio', v: SCHEMA, exported_at: new Date().toISOString(), budget: pf.budget, positions: pf.positions }, null, 2);
}

/** Parse a backup file's text into a portfolio. Throws an Error with a message fit to show. */
export function importJson(text) {
  let raw;
  try { raw = JSON.parse(text); } catch { throw new Error('This file is not valid JSON.'); }
  const pf = sanitize(raw);
  const dropped = raw.positions.length - pf.positions.length;
  return { pf, dropped };
}
