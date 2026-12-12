// Small shared helpers: escaping, number formatting, DOM.

export function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

export const isNum = (v) => typeof v === 'number' && Number.isFinite(v);

export function fmtPrice(v) {
  if (!isNum(v)) return '–';
  const d = Math.abs(v) < 1 ? 4 : 2;
  return v.toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d });
}

export function fmtNum(v, d = 1) {
  if (!isNum(v)) return '–';
  return v.toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d });
}

// "+1.23%" / "−1.23%" (real minus sign), no arrow.
export function fmtPct(v, d = 2) {
  if (!isNum(v)) return '–';
  const s = Math.abs(v).toFixed(d);
  if (Number(s) === 0) return `0.${'0'.repeat(d)}%`;
  return `${v > 0 ? '+' : '−'}${s}%`;
}

export function dirClass(v) {
  if (!isNum(v) || Number(Math.abs(v).toFixed(2)) === 0) return 'flat';
  return v > 0 ? 'up' : 'down';
}

// Colored change with arrow + sign, so color is never the only signal.
export function pctHtml(v, d = 2) {
  if (!isNum(v)) return '<span class="chg flat">–</span>';
  const c = dirClass(v);
  const arrow = c === 'up' ? '▲' : c === 'down' ? '▼' : '•';
  return `<span class="chg ${c}"><span class="arr" aria-hidden="true">${arrow}</span>${fmtPct(v, d)}</span>`;
}

export function fmtVol(v) {
  if (!isNum(v)) return '–';
  if (v >= 1e9) return (v / 1e9).toFixed(2) + 'B';
  if (v >= 1e6) return (v / 1e6).toFixed(2) + 'M';
  if (v >= 1e3) return (v / 1e3).toFixed(1) + 'K';
  return String(Math.round(v));
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
// "2026-12-11" -> "Dec 11, 2026"
export function fmtDate(d) {
  if (!d || typeof d !== 'string') return '–';
  const [y, m, day] = d.split('-').map(Number);
  if (!y || !m || !day) return d;
  return `${MONTHS[m - 1]} ${day}, ${y}`;
}

export const dateToTs = (d) => Date.UTC(+d.slice(0, 4), +d.slice(5, 7) - 1, +d.slice(8, 10)) / 1000;
export const tsToDate = (ts) => new Date(ts * 1000).toISOString().slice(0, 10);

export function daysBetween(a, b) {
  return Math.round((dateToTs(b) - dateToTs(a)) / 86400);
}

// Current date/time parts in US Eastern time.
export function easternNow(now = new Date()) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/New_York', hour12: false, weekday: 'short',
    year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit',
  }).formatToParts(now).reduce((o, p) => { o[p.type] = p.value; return o; }, {});
  const hour = Number(parts.hour) % 24;
  return {
    date: `${parts.year}-${parts.month}-${parts.day}`,
    weekday: parts.weekday,
    minutes: hour * 60 + Number(parts.minute),
    label: `${String(hour).padStart(2, '0')}:${parts.minute} ET`,
  };
}

// Approximate US market status from the clock only (no holiday calendar).
export function approxMarketStatus(now = new Date()) {
  const e = easternNow(now);
  const weekend = e.weekday === 'Sat' || e.weekday === 'Sun';
  let session = 'closed';
  if (!weekend) {
    if (e.minutes >= 570 && e.minutes < 960) session = 'open';
    else if (e.minutes >= 240 && e.minutes < 570) session = 'pre';
    else if (e.minutes >= 960 && e.minutes < 1200) session = 'post';
  }
  return { session, isOpen: session === 'open', time: e.label, date: e.date };
}

export function debounce(fn, ms = 200) {
  let t;
  return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); };
}

export function timeAgo(unixSec) {
  const s = Math.max(0, Date.now() / 1000 - unixSec);
  if (s < 3600) return `${Math.max(1, Math.round(s / 60))} min ago`;
  if (s < 86400) return `${Math.round(s / 3600)} h ago`;
  return `${Math.round(s / 86400)} d ago`;
}

export const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

// Only allow http(s) links coming from outside data (news feeds).
export function safeUrl(u) {
  try { const x = new URL(u); return x.protocol === 'https:' || x.protocol === 'http:' ? x.href : '#'; } catch { return '#'; }
}

export function stockHref(symbol) { return `#/stock/${encodeURIComponent(symbol)}`; }
