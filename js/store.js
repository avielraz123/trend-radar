// User state in localStorage (prefix "tr-"). Everything fails soft if storage is unavailable.
const listeners = new Set();
const get = (k) => { try { return localStorage.getItem(k); } catch { return null; } };
const set = (k, v) => { try { v === null ? localStorage.removeItem(k) : localStorage.setItem(k, v); } catch { /* private mode */ } };

export function onStoreChange(fn) { listeners.add(fn); return () => listeners.delete(fn); }
function emit(what) { listeners.forEach((fn) => { try { fn(what); } catch (e) { console.error(e); } }); }

export function getWatchlist() {
  try { const a = JSON.parse(get('tr-watchlist') || '[]'); return Array.isArray(a) ? a.filter((s) => typeof s === 'string') : []; } catch { return []; }
}
export function inWatchlist(sym) { return getWatchlist().includes(sym); }
export function toggleWatch(sym) {
  const w = getWatchlist(); const i = w.indexOf(sym);
  if (i >= 0) w.splice(i, 1); else w.push(sym);
  set('tr-watchlist', JSON.stringify(w)); emit('watchlist');
  return i < 0;
}
export function clearWatchlist() { set('tr-watchlist', null); emit('watchlist'); }

export function getTheme() { return get('tr-theme') === 'light' ? 'light' : 'dark'; }
export function setTheme(t) { set('tr-theme', t === 'light' ? 'light' : 'dark'); applyTheme(); emit('theme'); }
export function applyTheme() { document.documentElement.dataset.theme = getTheme(); }

export function getKey() { return (get('tr-finnhub-key') || '').trim(); }
export function setKey(k) { set('tr-finnhub-key', k ? k.trim() : null); emit('key'); }

// Generic JSON values (alerts, saved scans, caches). `what` is the change name listeners receive.
export function getJson(k, def = null) {
  try { const v = JSON.parse(get(k) ?? 'null'); return v === null || v === undefined ? def : v; } catch { return def; }
}
export function setJson(k, v, what = null) { set(k, v === null ? null : JSON.stringify(v)); if (what) emit(what); }
