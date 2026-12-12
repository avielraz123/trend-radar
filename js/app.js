// App shell: hash router, global search, banner, footer status.
import { esc, fmtDate, daysBetween, debounce, stockHref } from './util.js';
import { applyTheme } from './store.js';
import { loadCore, DATA_BASE } from './data.js';
import * as live from './live.js';
import './terms.js'; // tap-a-term pop-ups (glossary), works on any [data-term] element

const ROUTES = {
  '': () => import('./pages/overview.js'),
  scanner: () => import('./pages/scanner.js'),
  stock: () => import('./pages/stock.js'),
  signals: () => import('./pages/signals.js'),
  companion: () => import('./pages/companion.js'),
  learn: () => import('./pages/learn.js'),
  glossary: () => import('./pages/glossary.js'),
  settings: () => import('./pages/settings.js'),
};
const NEEDS_DATA = new Set(['', 'scanner', 'stock', 'signals', 'companion']);
const TITLES = { '': 'Overview', scanner: 'Scanner', signals: 'Signal check', companion: 'Companion', learn: 'Learn', glossary: 'Glossary', settings: 'Settings' };

const app = document.getElementById('app');
let cleanup = null;
let renderToken = 0;
let currentPath = null;

// Errors are collected so the smoke test can read them.
window.__trErrors = [];
window.addEventListener('error', (e) => window.__trErrors.push(String(e.message || e.error)));
window.addEventListener('unhandledrejection', (e) => window.__trErrors.push('unhandled: ' + String(e.reason && e.reason.message || e.reason)));

export function parseHash() {
  const raw = location.hash.replace(/^#\/?/, '');
  const [path, qs = ''] = raw.split('?');
  const parts = path.split('/').filter(Boolean).map((p) => { try { return decodeURIComponent(p); } catch { return p; } });
  return { route: parts[0] || '', parts: parts.slice(1), query: new URLSearchParams(qs), path };
}

function skeleton() {
  return `<div class="page" aria-busy="true"><div class="skeleton sk-title"></div><div class="grid cols-4">${'<div class="skeleton sk-card"></div>'.repeat(4)}</div><div class="skeleton sk-block"></div><span class="sr-only">Loading…</span></div>`;
}

function dataErrorHtml(err) {
  const file = err && err.file ? esc(DATA_BASE + err.file) : 'the data files';
  return `<div class="page"><div class="card empty-state" role="alert">
    <h1>Market data isn't available yet</h1>
    <p>Trend Radar could not load <code>${file}</code>.</p>
    <p class="muted">The data is produced once a day by the data pipeline. If this is a fresh install, run the pipeline (or wait for the scheduled update) and reload. If you are offline, check your connection.</p>
    <p><button class="btn" id="retry-btn">Try again</button> <a class="btn ghost" href="#/learn">Read the guide meanwhile</a></p>
  </div></div>`;
}

async function route() {
  const { route: name, parts, query, path } = parseHash();
  const token = ++renderToken;
  window.__trReady = false;
  if (cleanup) { try { cleanup(); } catch (e) { console.error(e); } cleanup = null; }
  const loader = ROUTES[name];
  document.querySelectorAll('.site-nav a').forEach((a) => {
    const on = a.dataset.route === (name === 'stock' ? 'scanner' : name) && !!loader;
    a.classList.toggle('active', on);
    if (on && name !== 'stock') a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
  });
  closeNav();
  if (!loader) {
    app.innerHTML = `<div class="page"><div class="card empty-state"><h1>Page not found</h1><p>There is nothing at this address.</p><p><a class="btn" href="#/">Go to the overview</a></p></div></div>`;
    window.__trReady = true;
    return;
  }
  app.innerHTML = skeleton();
  const samePage = currentPath === path;
  currentPath = path;
  try {
    let core = null;
    if (NEEDS_DATA.has(name)) {
      try { core = await loadCore(); }
      catch (err) {
        if (token !== renderToken) return;
        app.innerHTML = dataErrorHtml(err);
        document.getElementById('retry-btn')?.addEventListener('click', () => location.reload());
        window.__trReady = true;
        return;
      }
    } else {
      loadCore().catch(() => {});
    }
    const mod = await loader();
    if (token !== renderToken) return;
    const page = document.createElement('div');
    page.className = 'page';
    const result = await mod.render(page, { parts, query, core, isCurrent: () => token === renderToken });
    if (token !== renderToken) { if (typeof result === 'function') result(); return; }
    app.replaceChildren(page);
    cleanup = typeof result === 'function' ? result : null;
    if (mod.mounted) mod.mounted(page);
    document.title = `${name === 'stock' ? (parts[0] || 'Stock') : TITLES[name]} · Trend Radar`;
    if (!samePage) window.scrollTo(0, 0);
  } catch (err) {
    console.error(err);
    window.__trErrors.push('route: ' + String(err && err.message || err));
    if (token !== renderToken) return;
    app.innerHTML = `<div class="page"><div class="card empty-state" role="alert"><h1>Something went wrong</h1><p>This page could not be shown. Reloading usually helps.</p><p class="muted">${esc(err && err.message || '')}</p><p><button class="btn" onclick="location.reload()">Reload</button></p></div></div>`;
  }
  window.__trReady = token === renderToken;
}

// ---------- nav (mobile) ----------
const navToggle = document.getElementById('nav-toggle');
const nav = document.getElementById('site-nav');
function closeNav() { nav.classList.remove('open'); navToggle.setAttribute('aria-expanded', 'false'); }
navToggle.addEventListener('click', () => {
  const open = nav.classList.toggle('open');
  navToggle.setAttribute('aria-expanded', String(open));
});

// ---------- search autocomplete ----------
function setupSearch() {
  const input = document.getElementById('search-input');
  const list = document.getElementById('search-list');
  let items = []; let active = -1; let universe = null;
  loadCore().then((c) => { universe = c.universe; }).catch(() => {});

  const close = () => { list.hidden = true; input.setAttribute('aria-expanded', 'false'); input.removeAttribute('aria-activedescendant'); active = -1; };
  const go = (sym) => { close(); input.value = ''; input.blur(); location.hash = stockHref(sym); };
  function find(q) {
    q = q.trim().toLowerCase();
    if (!q || !universe) return [];
    const scored = [];
    for (const u of universe) {
      const s = u.symbol.toLowerCase(), n = (u.name || '').toLowerCase();
      let score = -1;
      if (s === q) score = 0; else if (s.startsWith(q)) score = 1; else if (n.startsWith(q)) score = 2;
      else if (n.split(/[\s(.,&-]+/).some((w) => w.startsWith(q))) score = 3; else if (s.includes(q)) score = 4; else if (n.includes(q)) score = 5;
      if (score >= 0) scored.push([score, u]);
    }
    scored.sort((a, b) => a[0] - b[0] || a[1].symbol.localeCompare(b[1].symbol));
    return scored.slice(0, 8).map((x) => x[1]);
  }
  function show() {
    items = find(input.value); active = items.length ? 0 : -1;
    if (!input.value.trim()) { close(); return; }
    list.innerHTML = items.length
      ? items.map((u, i) => `<li role="option" id="search-opt-${i}" data-sym="${esc(u.symbol)}" aria-selected="${i === active}"><span class="sym">${esc(u.symbol)}</span><span class="nm">${esc(u.name)}</span><span class="tp">${u.type === 'etf' ? 'ETF' : esc(u.sector || '')}</span></li>`).join('')
      : `<li class="none" role="option" aria-disabled="true">${universe ? 'No matching symbol in the S&amp;P 500 list' : 'Data not loaded yet'}</li>`;
    list.hidden = false; input.setAttribute('aria-expanded', 'true');
    if (active >= 0) input.setAttribute('aria-activedescendant', 'search-opt-0');
  }
  function mark() {
    [...list.children].forEach((li, i) => li.setAttribute('aria-selected', String(i === active)));
    if (active >= 0) { input.setAttribute('aria-activedescendant', `search-opt-${active}`); list.children[active]?.scrollIntoView({ block: 'nearest' }); }
  }
  input.addEventListener('input', debounce(show, 80));
  input.addEventListener('focus', () => { if (input.value.trim()) show(); });
  input.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown' && items.length) { e.preventDefault(); if (list.hidden) show(); else { active = (active + 1) % items.length; mark(); } }
    else if (e.key === 'ArrowUp' && items.length) { e.preventDefault(); active = (active - 1 + items.length) % items.length; mark(); }
    else if (e.key === 'Enter') { e.preventDefault(); const r = list.hidden ? find(input.value) : items; const pick = r[Math.max(active, 0)]; if (pick) go(pick.symbol); }
    else if (e.key === 'Escape') { close(); }
  });
  list.addEventListener('mousedown', (e) => { const li = e.target.closest('li[data-sym]'); if (li) { e.preventDefault(); go(li.dataset.sym); } });
  input.addEventListener('blur', () => setTimeout(close, 120));
  document.addEventListener('keydown', (e) => {
    if (e.key === '/' && !/^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName || '')) { e.preventDefault(); input.focus(); }
  });
}

// ---------- footer + banner ----------
function setupFooter() {
  const text = document.getElementById('foot-live-text');
  const el = document.getElementById('foot-live');
  const LABEL = { off: 'Live data: off (add a free key in Settings)', connecting: 'Live data: connecting…', live: 'Live data: on (Finnhub)', error: 'Live data: error' };
  live.onStatus((s, detail) => {
    el.dataset.status = s;
    text.textContent = LABEL[s] + (s === 'error' && detail ? `. ${detail}` : '');
  });
  loadCore().then(({ meta }) => {
    const src = /synthetic|fixture/i.test(meta.source || '') ? 'SYNTHETIC TEST DATA' : 'Yahoo Finance';
    document.getElementById('foot-data').textContent = `Data: end-of-day as of ${fmtDate(meta.as_of)} (${src})`;
    const banner = document.getElementById('banner');
    const today = new Date().toISOString().slice(0, 10);
    const age = meta.as_of ? daysBetween(meta.as_of, today) : 0;
    const msgs = [];
    if (age > 4) msgs.push(`<strong>The data looks out of date.</strong> The last update was ${esc(fmtDate(meta.as_of))} (${age} days ago). Prices and signals below may no longer be current.`);
    if (src !== 'Yahoo Finance') msgs.push('<strong>Test mode:</strong> these are made-up prices for testing, not real market data.');
    if (msgs.length) { banner.innerHTML = msgs.map((m) => `<p>⚠ ${m}</p>`).join(''); banner.hidden = false; }
  }).catch(() => {});
}

applyTheme();
setupSearch();
setupFooter();
live.init();
window.addEventListener('hashchange', route);
route();
