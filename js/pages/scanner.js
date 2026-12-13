// Scanner: sortable, filterable table over snapshot.json. Filters live in the URL.
// Saved scans (a name + the filter URL + the symbols it matched when last opened) live in localStorage "tr-saved-scans".
import { esc, fmtPrice, pctHtml, isNum, debounce, stockHref, fmtDate } from '../util.js';
import { SIGNALS, chipHtml } from '../signals.js';
import { trendBadge } from './overview.js';
import { inWatchlist, toggleWatch, getJson, setJson } from '../store.js';
import { term } from '../terms.js';
import { getEarnings, nextOf, earningsBadgeHtml, isSoon, todayEt, NO_EARNINGS_HINT } from '../earnings.js';

const SAVED_KEY = 'tr-saved-scans';
const MAX_SAVED = 12;
function getSaved() {
  const s = getJson(SAVED_KEY, null);
  return s && s.v === 1 && Array.isArray(s.scans) ? s.scans.filter((x) => x && typeof x.name === 'string' && typeof x.qs === 'string') : [];
}
const setSaved = (scans) => setJson(SAVED_KEY, { v: 1, scans });

const PRESETS = [
  { id: 'strong', label: 'Strong uptrends', tip: 'Stocks in a clear uptrend (price above its 50-day average, which is above the 200-day) whose momentum score is in the top 20% (80 or more).', set: { trend: 'up', score: [80, 100], sort: 'score', dir: 'desc' } },
  { id: 'breakouts', label: 'Fresh breakouts', tip: 'Stocks that closed at a new 1-year high in the last 5 trading days.', set: { sig: ['new_52w_high'] } },
  { id: 'pullbacks', label: 'Pullbacks in uptrends', tip: 'Stocks in an uptrend that dipped below their 50-day average and just closed back above it.', set: { sig: ['pullback_bounce'] } },
  { id: 'oversold', label: 'Oversold bounce candidates', tip: 'Stocks whose RSI just dropped below 30: they fell fast and may bounce. Risky: falling stocks often keep falling.', set: { sig: ['rsi_oversold'] } },
  { id: 'golden', label: 'Golden crosses', tip: 'Stocks whose 50-day average just rose above the 200-day average, a classic sign of a new long-term uptrend.', set: { sig: ['golden_cross'] } },
  { id: 'weakening', label: 'Weakening', tip: 'Stocks that just fell below their 200-day average or had a death cross: the long-term trend may be breaking.', set: { sig: ['cross_below_200', 'death_cross'] } },
];

const COLS = [
  { k: 'symbol', label: 'Symbol', type: 's', tip: '' },
  { k: 'name', label: 'Name', type: 's' },
  { k: 'close', label: 'Price', num: 1, tip: 'Last closing price (USD)' },
  { k: 'chg1d', label: '1D', num: 1, tip: 'Change on the latest trading day' },
  { k: 'chg1m', label: '1M', num: 1, tip: 'Change over about one month (21 trading days)' },
  { k: 'chg3m', label: '3M', num: 1, tip: 'Change over about three months' },
  { k: 'chg1y', label: '1Y', num: 1, tip: 'Change over about one year' },
  { k: 'trend', label: 'Trend', type: 's', tip: 'Up: price > 50-day average > 200-day average. Down: the reverse. Mixed: anything else.' },
  { k: 'score', label: 'Score', num: 1, tip: 'Momentum score 0–100: how this stock\'s 3-, 6- and 12-month performance ranks against the other S&P 500 stocks. 80+ means top 20%.' },
  { k: 'rsi14', label: 'RSI', num: 1, tip: 'RSI(14): 0–100 speedometer of recent moves. Below 30 = oversold, above 70 = overbought.' },
  { k: 'pct_from_52w_high', label: 'From high', num: 1, tip: 'How far the price is below its highest close of the past year' },
  { k: 'signals', label: 'Signals (last 5 days)', nosort: 1 },
];

const range = (s, lo, hi) => {
  const m = /^(-?\d+(?:\.\d+)?)?-(-?\d+(?:\.\d+)?)?$/.exec(s || '');
  if (!m) return [lo, hi];
  return [m[1] !== undefined ? Number(m[1]) : lo, m[2] !== undefined ? Number(m[2]) : hi];
};

function stateFromQuery(q) {
  const ids = new Set(SIGNALS.map((s) => s.id));
  return {
    sig: (q.get('sig') || '').split(',').filter((x) => ids.has(x)),
    trend: ['up', 'down', 'mixed'].includes(q.get('trend')) ? q.get('trend') : '',
    sector: q.get('sector') || '',
    rsi: range(q.get('rsi'), 0, 100),
    score: range(q.get('score'), 0, 100),
    q: q.get('q') || '',
    sort: COLS.some((c) => c.k === q.get('sort') && !c.nosort) ? q.get('sort') : 'score',
    dir: q.get('dir') === 'asc' ? 'asc' : 'desc',
    etf: q.get('etf') === '1',
    earn: q.get('earn') === '1',
  };
}
function stateToQuery(s) {
  const p = new URLSearchParams();
  if (s.sig.length) p.set('sig', s.sig.join(','));
  if (s.trend) p.set('trend', s.trend);
  if (s.sector) p.set('sector', s.sector);
  if (s.rsi[0] > 0 || s.rsi[1] < 100) p.set('rsi', `${s.rsi[0]}-${s.rsi[1]}`);
  if (s.score[0] > 0 || s.score[1] < 100) p.set('score', `${s.score[0]}-${s.score[1]}`);
  if (s.q) p.set('q', s.q);
  if (s.sort !== 'score' || s.dir !== 'desc') { p.set('sort', s.sort); p.set('dir', s.dir); }
  if (s.etf) p.set('etf', '1');
  if (s.earn) p.set('earn', '1');
  return p.toString().replace(/%2C/g, ',');
}
const blank = () => stateFromQuery(new URLSearchParams());
const filterKey = (s) => JSON.stringify([[...s.sig].sort(), s.trend, s.sector, s.rsi, s.score, s.q, !!s.earn]);
function presetState(p) { return { ...blank(), ...p.set, sig: p.set.sig || [], }; }

export async function render(el, { core, query, isCurrent }) {
  let st = stateFromQuery(query);
  const sectors = [...new Set(core.rows.map((r) => r.sector).filter(Boolean))].sort();
  const sigGroup = (dir) => SIGNALS.filter((s) => s.dir === dir).map((s) =>
    `<button type="button" class="chip toggle ${s.dir}" data-sig="${s.id}" aria-pressed="false" title="${esc(s.what)}"><span aria-hidden="true">${dir === 'bullish' ? '▲' : '▼'}</span> ${esc(s.short.replace(/ [▲▼]$/, ''))}</button>`).join('');

  el.innerHTML = `
  <div class="page-head"><div><h1>Scanner</h1><p class="muted">Every ${term('sp-500', 'S&P 500')} stock on the latest ${term('trading-day', 'trading day')} (${esc(fmtDate(core.snapshot.as_of))}). Filter, sort, then click a stock to see its chart. A scan is a list of ideas to look at, not a list of things to buy.</p></div></div>
  <section class="card" aria-label="Filters">
    <div class="presets" role="group" aria-label="Quick scans"><span class="muted small">Quick scans:</span>
      ${PRESETS.map((p) => `<button type="button" class="btn small preset" data-preset="${p.id}" data-tip="${esc(p.tip)}" aria-pressed="false">${esc(p.label)}</button>`).join('')}
      <button type="button" class="btn small ghost" id="reset">Reset</button>
    </div>
    <div class="presets saved-scans" role="group" aria-label="Your saved scans"><span class="muted small">My scans:</span>
      <span id="saved-list" class="saved-list"></span>
      <button type="button" class="btn small ghost" id="save-open" aria-expanded="false" aria-controls="save-form">＋ Save this scan</button>
      <form id="save-form" class="save-form" hidden autocomplete="off">
        <label class="sr-only" for="save-name">Name for this scan</label>
        <input type="text" id="save-name" maxlength="40" placeholder="Name, e.g. Strong tech">
        <button type="submit" class="btn small">Save</button> <button type="button" class="btn small ghost" id="save-cancel">Cancel</button>
      </form>
      <span class="small form-msg" id="save-msg" role="status" aria-live="polite"></span>
    </div>
    <p class="scan-new small" id="scan-new" role="status" hidden></p>
    <details class="filters" id="filters" open>
      <summary>Filters <span class="muted small" id="filter-count"></span></summary>
      <div class="filter-grid">
        <label class="field"><span>Search</span><input type="search" id="f-q" placeholder="Symbol or name" autocomplete="off"></label>
        <label class="field"><span>Trend</span><select id="f-trend"><option value="">Any</option><option value="up">▲ Uptrend</option><option value="mixed">◆ Mixed</option><option value="down">▼ Downtrend</option></select></label>
        <label class="field"><span>Sector</span><select id="f-sector"><option value="">All sectors</option>${sectors.map((s) => `<option>${esc(s)}</option>`).join('')}</select></label>
        <fieldset class="field"><legend>RSI between</legend><div class="pair"><input type="number" id="f-rsi0" min="0" max="100" step="1" aria-label="RSI minimum"><span>and</span><input type="number" id="f-rsi1" min="0" max="100" step="1" aria-label="RSI maximum"></div></fieldset>
        <fieldset class="field"><legend>Score between</legend><div class="pair"><input type="number" id="f-score0" min="0" max="100" step="1" aria-label="Score minimum"><span>and</span><input type="number" id="f-score1" min="0" max="100" step="1" aria-label="Score maximum"></div></fieldset>
        <label class="field check"><input type="checkbox" id="f-etf"><span>Include ETFs (index and sector funds)</span></label>
        <label class="field check" title="Companies that publish their results within the next 7 days. Prices often move sharply around these dates."><input type="checkbox" id="f-earn"><span>Earnings within 7 days</span></label>
      </div>
      <div class="sig-filter"><span class="field-label">${term('signal', 'Signal')} fired in the last 5 days <span class="muted">(any of the selected)</span></span>
        <div class="chips">${sigGroup('bullish')}</div><div class="chips">${sigGroup('bearish')}</div></div>
      <p class="muted small" id="earn-hint" hidden></p>
    </details>
  </section>
  <section class="card flush" aria-label="Results">
    <div class="result-bar"><span id="count" role="status" aria-live="polite"></span><span class="muted small">Click a column header to sort</span></div>
    <p class="muted small term-key scan-key"><span>What the columns mean:</span> ${term('period-returns', '1D · 1M · 3M · 1Y')} ${term('trend', 'Trend')} ${term('momentum-score', 'Score')} ${term('rsi', 'RSI')} ${term('pct-from-high', 'From high')} ${term('signal', 'Signals')} ${term('etf', 'ETF')} <span id="earn-key" hidden>${term('earnings', 'Earnings marker')}</span></p>
    <div class="table-wrap tall"><table class="data-table" id="scan-table">
      <thead><tr><th class="star-col"><span class="sr-only">Watchlist</span></th>${COLS.map((c) => `<th scope="col" class="${c.num ? 'r' : ''}" data-col="${c.k}"${c.tip ? ` title="${esc(c.tip)}"` : ''}>${c.nosort ? esc(c.label) : `<button type="button" class="th-btn" data-sort="${c.k}">${esc(c.label)}<span class="sort-ind" aria-hidden="true"></span></button>`}</th>`).join('')}</tr></thead>
      <tbody></tbody></table></div>
  </section>`;

  const $ = (s) => el.querySelector(s);
  const tbody = $('tbody');
  let earn = null;            // the earnings calendar, once loaded
  let today = todayEt();
  let newSyms = new Set();    // symbols that are new in the saved scan that was just opened
  let openSaved = null;       // id of that saved scan
  if (window.matchMedia('(max-width: 700px)').matches && !stateToQuery(st)) $('#filters').open = false;

  function syncControls() {
    $('#f-q').value = st.q; $('#f-trend').value = st.trend; $('#f-sector').value = st.sector;
    $('#f-rsi0').value = st.rsi[0]; $('#f-rsi1').value = st.rsi[1]; $('#f-score0').value = st.score[0]; $('#f-score1').value = st.score[1];
    $('#f-etf').checked = st.etf; $('#f-earn').checked = st.earn;
    el.querySelectorAll('[data-sig]').forEach((b) => b.setAttribute('aria-pressed', String(st.sig.includes(b.dataset.sig))));
    const key = filterKey(st);
    el.querySelectorAll('[data-preset]').forEach((b) => b.setAttribute('aria-pressed', String(filterKey(presetState(PRESETS.find((p) => p.id === b.dataset.preset))) === key)));
    el.querySelectorAll('th[data-col]').forEach((th) => {
      const on = th.dataset.col === st.sort;
      if (on) th.setAttribute('aria-sort', st.dir === 'asc' ? 'ascending' : 'descending'); else th.removeAttribute('aria-sort');
      const ind = th.querySelector('.sort-ind'); if (ind) ind.textContent = on ? (st.dir === 'asc' ? '▲' : '▼') : '';
    });
    const active = [st.sig.length, st.trend, st.sector, st.rsi[0] > 0 || st.rsi[1] < 100, st.score[0] > 0 || st.score[1] < 100, st.q, st.earn].filter(Boolean).length;
    $('#filter-count').textContent = active ? `(${active} active)` : '';
  }

  function rowHtml(r) {
    const watched = inWatchlist(r.symbol);
    const rsiCls = isNum(r.rsi14) ? (r.rsi14 < 30 ? 'tag-low' : r.rsi14 > 70 ? 'tag-high' : '') : '';
    const fresh = newSyms.has(r.symbol);
    const ebadge = earn && r.type === 'stock' ? earningsBadgeHtml(nextOf(earn, r.symbol, today), today, { short: true }) : '';
    return `<tr${fresh ? ' class="is-new"' : ''}>
      <td class="star-col"><button type="button" class="star ${watched ? 'on' : ''}" data-star="${esc(r.symbol)}" aria-pressed="${watched}" aria-label="${watched ? 'Remove' : 'Add'} ${esc(r.symbol)} ${watched ? 'from' : 'to'} watchlist">${watched ? '★' : '☆'}</button></td>
      <th scope="row"><a class="sym" href="${stockHref(r.symbol)}">${esc(r.symbol)}</a>${r.type === 'etf' ? '<span class="etf-tag">ETF</span>' : ''}${ebadge}${fresh ? '<span class="new-tag">new</span>' : ''}</th>
      <td class="ellip name-col" title="${esc(r.sector || '')}">${esc(r.name)}</td>
      <td class="r num">${fmtPrice(r.close)}</td>
      <td class="r num">${pctHtml(r.chg1d)}</td><td class="r num">${pctHtml(r.chg1m, 1)}</td><td class="r num">${pctHtml(r.chg3m, 1)}</td><td class="r num">${pctHtml(r.chg1y, 1)}</td>
      <td>${trendBadge(r.trend)}</td>
      <td class="r num">${isNum(r.score) ? `<span class="score"><span class="score-bar"><i style="width:${r.score}%"></i></span>${r.score}</span>` : '<span class="muted">–</span>'}</td>
      <td class="r num"><span class="${rsiCls}" ${rsiCls ? `title="${r.rsi14 < 30 ? 'Oversold' : 'Overbought'}"` : ''}>${isNum(r.rsi14) ? r.rsi14.toFixed(0) : '–'}${rsiCls ? `<span class="sr-only"> ${r.rsi14 < 30 ? 'oversold' : 'overbought'}</span>` : ''}</span></td>
      <td class="r num">${isNum(r.pct_from_52w_high) ? (r.pct_from_52w_high >= 0 ? '<span class="at-high">at high</span>' : r.pct_from_52w_high.toFixed(1).replace('-', '−') + '%') : '–'}</td>
      <td class="chips">${r.signals.map((s) => chipHtml(s.id, s.days_ago, { link: false })).join('')}</td></tr>`;
  }

  // The rows a filter state matches (sorting aside). Used for the table and for the "N new" count of saved scans.
  function matching(f) {
    const q = f.q.trim().toLowerCase();
    const rsiOn = f.rsi[0] > 0 || f.rsi[1] < 100, scoreOn = f.score[0] > 0 || f.score[1] < 100;
    return core.rows.filter((r) => {
      if (!f.etf && r.type === 'etf') return false;
      if (f.trend && r.trend !== f.trend) return false;
      if (f.sector && r.sector !== f.sector) return false;
      if (rsiOn && !(isNum(r.rsi14) && r.rsi14 >= f.rsi[0] && r.rsi14 <= f.rsi[1])) return false;
      if (scoreOn && !(isNum(r.score) && r.score >= f.score[0] && r.score <= f.score[1])) return false;
      if (f.sig.length && !r.signals.some((x) => f.sig.includes(x.id))) return false;
      if (q && !(r.symbol.toLowerCase().includes(q) || r.name.toLowerCase().includes(q))) return false;
      if (f.earn && !(earn && r.type === 'stock' && isSoon(nextOf(earn, r.symbol, today), today))) return false;
      return true;
    });
  }

  function apply() {
    const rows = matching(st);
    const k = st.sort, mul = st.dir === 'asc' ? 1 : -1;
    const isStr = COLS.find((c) => c.k === k)?.type === 's';
    rows.sort((a, b) => {
      const x = a[k], y = b[k];
      const xn = x === null || x === undefined, yn = y === null || y === undefined;
      if (xn || yn) return xn && yn ? a.symbol.localeCompare(b.symbol) : xn ? 1 : -1; // missing values last
      return (isStr ? String(x).localeCompare(String(y)) : x - y) * mul || a.symbol.localeCompare(b.symbol);
    });
    const total = core.rows.filter((r) => st.etf || r.type !== 'etf').length;
    $('#count').innerHTML = `<b>${rows.length}</b> of ${total} ${st.etf ? 'symbols' : 'stocks'} match`;
    tbody.innerHTML = rows.length ? rows.map(rowHtml).join('')
      : `<tr><td colspan="${COLS.length + 1}" class="empty-cell">${st.earn && !earn ? 'Loading earnings dates…' : st.earn && !earn.source ? 'Earnings dates are not available, so the "Earnings within 7 days" filter cannot match anything. Untick it to see stocks again.' : 'No stocks match these filters right now. That is normal for rare signals: try a wider filter or press Reset.'}</td></tr>`;
    const qs = stateToQuery(st);
    history.replaceState(null, '', `${location.pathname}${location.search}#/scanner${qs ? '?' + qs : ''}`);
    syncControls();
    drawSaved();
  }

  // ----- saved scans -----
  const qsState = (qs) => stateFromQuery(new URLSearchParams(qs));
  const saveMsg = (t, cls = '') => { const m = $('#save-msg'); m.textContent = t; m.className = `small form-msg ${cls}`; };
  const seenDate = (sc) => (sc.seenAt ? ` (${esc(fmtDate(new Date(sc.seenAt).toISOString().slice(0, 10)))})` : '');
  function drawSaved() {
    const scans = getSaved(), key = filterKey(st);
    $('#saved-list').innerHTML = scans.length ? scans.map((sc) => {
      const f = qsState(sc.qs);
      const waiting = f.earn && !earn; // cannot count before the earnings dates are loaded
      const seen = new Set(sc.seen || []);
      const fresh = waiting || sc.id === openSaved ? 0 : matching(f).filter((r) => !seen.has(r.symbol)).length;
      return `<span class="saved-scan"><button type="button" class="btn small preset" data-saved="${esc(sc.id)}" aria-pressed="${filterKey(f) === key}" title="${fresh ? `${fresh} stock${fresh === 1 ? '' : 's'} match now that did not when you last opened this scan` : 'Your saved scan'}">${esc(sc.name)}${fresh ? ` <span class="new-count">${fresh} new</span>` : ''}</button><button type="button" class="saved-del" data-del-saved="${esc(sc.id)}" aria-label="Delete saved scan ${esc(sc.name)}" title="Delete this saved scan">×</button></span>`;
    }).join('') : '<span class="muted small" id="saved-none">none yet. Set some filters, then save them here.</span>';
  }
  function openScan(id) {
    const scans = getSaved(), sc = scans.find((x) => x.id === id); if (!sc) return;
    st = qsState(sc.qs);
    const now = matching(st).map((r) => r.symbol);
    const waiting = st.earn && !earn;
    const seen = new Set(sc.seen || []);
    newSyms = new Set(waiting ? [] : now.filter((x) => !seen.has(x)));
    openSaved = id;
    const note = $('#scan-new');
    note.hidden = false;
    note.innerHTML = newSyms.size
      ? `<b>${newSyms.size} new</b> in "${esc(sc.name)}" since you last opened it${seenDate(sc)}: ${[...newSyms].slice(0, 12).map((x) => `<a class="sym" href="${stockHref(x)}">${esc(x)}</a>`).join(', ')}${newSyms.size > 12 ? ' …' : ''}. They are marked <span class="new-tag">new</span> in the table.`
      : `Nothing new in "${esc(sc.name)}" since you last opened it${seenDate(sc)}.`;
    if (!waiting) { sc.seen = now; sc.seenAt = Date.now(); setSaved(scans); }
    apply();
  }
  const leaveSaved = () => { if (openSaved) { openSaved = null; newSyms = new Set(); $('#scan-new').hidden = true; } };
  function defaultName() {
    const parts = [];
    if (st.trend) parts.push({ up: 'Uptrend', down: 'Downtrend', mixed: 'Mixed trend' }[st.trend]);
    if (st.sector) parts.push(st.sector);
    for (const id of st.sig.slice(0, 2)) parts.push(SIGNALS.find((x) => x.id === id).short.replace(/ [▲▼]$/, ''));
    if (st.score[0] > 0) parts.push(`score ${st.score[0]}+`);
    if (st.earn) parts.push('earnings soon');
    if (st.q) parts.push(`"${st.q}"`);
    return parts.join(', ').slice(0, 40);
  }
  const closeSave = () => { $('#save-form').hidden = true; $('#save-open').hidden = false; $('#save-open').setAttribute('aria-expanded', 'false'); };
  $('#save-open').addEventListener('click', () => {
    if (getSaved().length >= MAX_SAVED) { saveMsg(`You can keep ${MAX_SAVED} saved scans. Delete one first.`, 'bad'); return; }
    saveMsg('');
    $('#save-form').hidden = false; $('#save-open').hidden = true; $('#save-open').setAttribute('aria-expanded', 'true');
    const inp = $('#save-name'); inp.value = defaultName(); inp.focus(); inp.select();
  });
  $('#save-cancel').addEventListener('click', () => { closeSave(); $('#save-open').focus(); });
  $('#save-form').addEventListener('keydown', (e) => { if (e.key === 'Escape') { closeSave(); $('#save-open').focus(); } });
  $('#save-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const name = $('#save-name').value.trim().slice(0, 40);
    if (!name) { saveMsg('Give the scan a name first.', 'bad'); $('#save-name').focus(); return; }
    const scans = getSaved();
    const same = scans.find((x) => x.name.toLowerCase() === name.toLowerCase());
    const entry = { id: same?.id || Date.now().toString(36) + Math.random().toString(36).slice(2, 6), name, qs: stateToQuery(st), created: same?.created || Date.now(),
      seen: st.earn && !earn ? [] : matching(st).map((r) => r.symbol), seenAt: Date.now() };
    setSaved(same ? scans.map((x) => (x === same ? entry : x)) : [...scans, entry]);
    closeSave();
    saveMsg(same ? `✓ Updated "${name}".` : `✓ Saved as "${name}". Open it any time to see what is new.`, 'good');
    drawSaved();
  });
  let delArmed = null;
  const applySoon = debounce(apply, 180);
  const num = (id, def) => { const v = parseFloat($(id).value); return Number.isFinite(v) ? Math.min(100, Math.max(0, v)) : def; };
  const readInputs = () => {
    st.q = $('#f-q').value; st.trend = $('#f-trend').value; st.sector = $('#f-sector').value; st.etf = $('#f-etf').checked; st.earn = $('#f-earn').checked;
    leaveSaved();
    st.rsi = [num('#f-rsi0', 0), num('#f-rsi1', 100)]; st.score = [num('#f-score0', 0), num('#f-score1', 100)];
  };

  el.addEventListener('input', (e) => { if (e.target.matches('#f-q, input[type="number"]')) { readInputs(); applySoon(); } });
  el.addEventListener('change', (e) => { if (e.target.matches('select, #f-etf, #f-earn')) { readInputs(); apply(); } });
  el.addEventListener('click', (e) => {
    const t = e.target;
    const sv = t.closest('[data-saved]');
    if (sv) { saveMsg(''); openScan(sv.dataset.saved); return; }
    const del = t.closest('[data-del-saved]');
    if (del) {
      const id = del.dataset.delSaved;
      if (delArmed !== id) { delArmed = id; del.textContent = 'Delete?'; del.classList.add('armed'); setTimeout(() => { if (delArmed === id) { delArmed = null; if (del.isConnected) { del.textContent = '×'; del.classList.remove('armed'); } } }, 4000); return; }
      delArmed = null;
      const gone = getSaved().find((x) => x.id === id);
      setSaved(getSaved().filter((x) => x.id !== id));
      if (openSaved === id) leaveSaved();
      saveMsg(gone ? `Deleted "${gone.name}".` : '');
      drawSaved();
      return;
    }
    const sig = t.closest('[data-sig]');
    if (sig) { leaveSaved(); const id = sig.dataset.sig; st.sig = st.sig.includes(id) ? st.sig.filter((x) => x !== id) : [...st.sig, id]; apply(); return; }
    const pre = t.closest('[data-preset]');
    if (pre) { leaveSaved(); const p = PRESETS.find((x) => x.id === pre.dataset.preset); const keepEtf = st.etf; st = presetState(p); st.etf = keepEtf; apply(); return; }
    if (t.closest('#reset')) { leaveSaved(); st = blank(); apply(); return; }
    const sort = t.closest('[data-sort]');
    if (sort) { const k = sort.dataset.sort; if (st.sort === k) st.dir = st.dir === 'asc' ? 'desc' : 'asc'; else { st.sort = k; st.dir = COLS.find((c) => c.k === k).type === 's' ? 'asc' : 'desc'; } apply(); return; }
    const star = t.closest('[data-star]');
    if (star) { const on = toggleWatch(star.dataset.star); star.classList.toggle('on', on); star.textContent = on ? '★' : '☆'; star.setAttribute('aria-pressed', String(on)); star.setAttribute('aria-label', `${on ? 'Remove' : 'Add'} ${star.dataset.star} ${on ? 'from' : 'to'} watchlist`); }
  });
  apply();

  // Earnings dates arrive a moment later (a small file, or one Finnhub request); the table is then drawn again with markers.
  getEarnings().then((e) => {
    if (!isCurrent()) return;
    earn = e; today = todayEt();
    if (!e.source) { $('#f-earn').disabled = true; const h = $('#earn-hint'); h.innerHTML = NO_EARNINGS_HINT; h.hidden = false; }
    else $('#earn-key').hidden = false;
    apply();
  });
}
