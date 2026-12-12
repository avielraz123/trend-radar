// Scanner: sortable, filterable table over snapshot.json. Filters live in the URL.
import { esc, fmtPrice, pctHtml, isNum, debounce, stockHref, fmtDate } from '../util.js';
import { SIGNALS, chipHtml } from '../signals.js';
import { trendBadge } from './overview.js';
import { inWatchlist, toggleWatch } from '../store.js';
import { term } from '../terms.js';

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
  return p.toString().replace(/%2C/g, ',');
}
const blank = () => stateFromQuery(new URLSearchParams());
const filterKey = (s) => JSON.stringify([[...s.sig].sort(), s.trend, s.sector, s.rsi, s.score, s.q]);
function presetState(p) { return { ...blank(), ...p.set, sig: p.set.sig || [], }; }

export async function render(el, { core, query }) {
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
    <details class="filters" id="filters" open>
      <summary>Filters <span class="muted small" id="filter-count"></span></summary>
      <div class="filter-grid">
        <label class="field"><span>Search</span><input type="search" id="f-q" placeholder="Symbol or name" autocomplete="off"></label>
        <label class="field"><span>Trend</span><select id="f-trend"><option value="">Any</option><option value="up">▲ Uptrend</option><option value="mixed">◆ Mixed</option><option value="down">▼ Downtrend</option></select></label>
        <label class="field"><span>Sector</span><select id="f-sector"><option value="">All sectors</option>${sectors.map((s) => `<option>${esc(s)}</option>`).join('')}</select></label>
        <fieldset class="field"><legend>RSI between</legend><div class="pair"><input type="number" id="f-rsi0" min="0" max="100" step="1" aria-label="RSI minimum"><span>and</span><input type="number" id="f-rsi1" min="0" max="100" step="1" aria-label="RSI maximum"></div></fieldset>
        <fieldset class="field"><legend>Score between</legend><div class="pair"><input type="number" id="f-score0" min="0" max="100" step="1" aria-label="Score minimum"><span>and</span><input type="number" id="f-score1" min="0" max="100" step="1" aria-label="Score maximum"></div></fieldset>
        <label class="field check"><input type="checkbox" id="f-etf"><span>Include ETFs (index and sector funds)</span></label>
      </div>
      <div class="sig-filter"><span class="field-label">${term('signal', 'Signal')} fired in the last 5 days <span class="muted">(any of the selected)</span></span>
        <div class="chips">${sigGroup('bullish')}</div><div class="chips">${sigGroup('bearish')}</div></div>
    </details>
  </section>
  <section class="card flush" aria-label="Results">
    <div class="result-bar"><span id="count" role="status" aria-live="polite"></span><span class="muted small">Click a column header to sort</span></div>
    <p class="muted small term-key scan-key"><span>What the columns mean:</span> ${term('period-returns', '1D · 1M · 3M · 1Y')} ${term('trend', 'Trend')} ${term('momentum-score', 'Score')} ${term('rsi', 'RSI')} ${term('pct-from-high', 'From high')} ${term('signal', 'Signals')} ${term('etf', 'ETF')}</p>
    <div class="table-wrap tall"><table class="data-table" id="scan-table">
      <thead><tr><th class="star-col"><span class="sr-only">Watchlist</span></th>${COLS.map((c) => `<th scope="col" class="${c.num ? 'r' : ''}" data-col="${c.k}"${c.tip ? ` title="${esc(c.tip)}"` : ''}>${c.nosort ? esc(c.label) : `<button type="button" class="th-btn" data-sort="${c.k}">${esc(c.label)}<span class="sort-ind" aria-hidden="true"></span></button>`}</th>`).join('')}</tr></thead>
      <tbody></tbody></table></div>
  </section>`;

  const $ = (s) => el.querySelector(s);
  const tbody = $('tbody');
  if (window.matchMedia('(max-width: 700px)').matches && !stateToQuery(st)) $('#filters').open = false;

  function syncControls() {
    $('#f-q').value = st.q; $('#f-trend').value = st.trend; $('#f-sector').value = st.sector;
    $('#f-rsi0').value = st.rsi[0]; $('#f-rsi1').value = st.rsi[1]; $('#f-score0').value = st.score[0]; $('#f-score1').value = st.score[1];
    $('#f-etf').checked = st.etf;
    el.querySelectorAll('[data-sig]').forEach((b) => b.setAttribute('aria-pressed', String(st.sig.includes(b.dataset.sig))));
    const key = filterKey(st);
    el.querySelectorAll('[data-preset]').forEach((b) => b.setAttribute('aria-pressed', String(filterKey(presetState(PRESETS.find((p) => p.id === b.dataset.preset))) === key)));
    el.querySelectorAll('th[data-col]').forEach((th) => {
      const on = th.dataset.col === st.sort;
      if (on) th.setAttribute('aria-sort', st.dir === 'asc' ? 'ascending' : 'descending'); else th.removeAttribute('aria-sort');
      const ind = th.querySelector('.sort-ind'); if (ind) ind.textContent = on ? (st.dir === 'asc' ? '▲' : '▼') : '';
    });
    const active = [st.sig.length, st.trend, st.sector, st.rsi[0] > 0 || st.rsi[1] < 100, st.score[0] > 0 || st.score[1] < 100, st.q].filter(Boolean).length;
    $('#filter-count').textContent = active ? `(${active} active)` : '';
  }

  function rowHtml(r) {
    const watched = inWatchlist(r.symbol);
    const rsiCls = isNum(r.rsi14) ? (r.rsi14 < 30 ? 'tag-low' : r.rsi14 > 70 ? 'tag-high' : '') : '';
    return `<tr>
      <td class="star-col"><button type="button" class="star ${watched ? 'on' : ''}" data-star="${esc(r.symbol)}" aria-pressed="${watched}" aria-label="${watched ? 'Remove' : 'Add'} ${esc(r.symbol)} ${watched ? 'from' : 'to'} watchlist">${watched ? '★' : '☆'}</button></td>
      <th scope="row"><a class="sym" href="${stockHref(r.symbol)}">${esc(r.symbol)}</a>${r.type === 'etf' ? '<span class="etf-tag">ETF</span>' : ''}</th>
      <td class="ellip name-col" title="${esc(r.sector || '')}">${esc(r.name)}</td>
      <td class="r num">${fmtPrice(r.close)}</td>
      <td class="r num">${pctHtml(r.chg1d)}</td><td class="r num">${pctHtml(r.chg1m, 1)}</td><td class="r num">${pctHtml(r.chg3m, 1)}</td><td class="r num">${pctHtml(r.chg1y, 1)}</td>
      <td>${trendBadge(r.trend)}</td>
      <td class="r num">${isNum(r.score) ? `<span class="score"><span class="score-bar"><i style="width:${r.score}%"></i></span>${r.score}</span>` : '<span class="muted">–</span>'}</td>
      <td class="r num"><span class="${rsiCls}" ${rsiCls ? `title="${r.rsi14 < 30 ? 'Oversold' : 'Overbought'}"` : ''}>${isNum(r.rsi14) ? r.rsi14.toFixed(0) : '–'}${rsiCls ? `<span class="sr-only"> ${r.rsi14 < 30 ? 'oversold' : 'overbought'}</span>` : ''}</span></td>
      <td class="r num">${isNum(r.pct_from_52w_high) ? (r.pct_from_52w_high >= 0 ? '<span class="at-high">at high</span>' : r.pct_from_52w_high.toFixed(1).replace('-', '−') + '%') : '–'}</td>
      <td class="chips">${r.signals.map((s) => chipHtml(s.id, s.days_ago, { link: false })).join('')}</td></tr>`;
  }

  function apply() {
    const q = st.q.trim().toLowerCase();
    const rsiOn = st.rsi[0] > 0 || st.rsi[1] < 100, scoreOn = st.score[0] > 0 || st.score[1] < 100;
    let rows = core.rows.filter((r) => {
      if (!st.etf && r.type === 'etf') return false;
      if (st.trend && r.trend !== st.trend) return false;
      if (st.sector && r.sector !== st.sector) return false;
      if (rsiOn && !(isNum(r.rsi14) && r.rsi14 >= st.rsi[0] && r.rsi14 <= st.rsi[1])) return false;
      if (scoreOn && !(isNum(r.score) && r.score >= st.score[0] && r.score <= st.score[1])) return false;
      if (st.sig.length && !r.signals.some((s) => st.sig.includes(s.id))) return false;
      if (q && !(r.symbol.toLowerCase().includes(q) || r.name.toLowerCase().includes(q))) return false;
      return true;
    });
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
      : `<tr><td colspan="${COLS.length + 1}" class="empty-cell">No stocks match these filters right now. That is normal for rare signals: try a wider filter or press Reset.</td></tr>`;
    const qs = stateToQuery(st);
    history.replaceState(null, '', `${location.pathname}${location.search}#/scanner${qs ? '?' + qs : ''}`);
    syncControls();
  }
  const applySoon = debounce(apply, 180);
  const num = (id, def) => { const v = parseFloat($(id).value); return Number.isFinite(v) ? Math.min(100, Math.max(0, v)) : def; };
  const readInputs = () => {
    st.q = $('#f-q').value; st.trend = $('#f-trend').value; st.sector = $('#f-sector').value; st.etf = $('#f-etf').checked;
    st.rsi = [num('#f-rsi0', 0), num('#f-rsi1', 100)]; st.score = [num('#f-score0', 0), num('#f-score1', 100)];
  };

  el.addEventListener('input', (e) => { if (e.target.matches('#f-q, input[type="number"]')) { readInputs(); applySoon(); } });
  el.addEventListener('change', (e) => { if (e.target.matches('select, #f-etf')) { readInputs(); apply(); } });
  el.addEventListener('click', (e) => {
    const t = e.target;
    const sig = t.closest('[data-sig]');
    if (sig) { const id = sig.dataset.sig; st.sig = st.sig.includes(id) ? st.sig.filter((x) => x !== id) : [...st.sig, id]; apply(); return; }
    const pre = t.closest('[data-preset]');
    if (pre) { const p = PRESETS.find((x) => x.id === pre.dataset.preset); const keepEtf = st.etf; st = presetState(p); st.etf = keepEtf; apply(); return; }
    if (t.closest('#reset')) { st = blank(); apply(); return; }
    const sort = t.closest('[data-sort]');
    if (sort) { const k = sort.dataset.sort; if (st.sort === k) st.dir = st.dir === 'asc' ? 'desc' : 'asc'; else { st.sort = k; st.dir = COLS.find((c) => c.k === k).type === 's' ? 'asc' : 'desc'; } apply(); return; }
    const star = t.closest('[data-star]');
    if (star) { const on = toggleWatch(star.dataset.star); star.classList.toggle('on', on); star.textContent = on ? '★' : '☆'; star.setAttribute('aria-pressed', String(on)); star.setAttribute('aria-label', `${on ? 'Remove' : 'Add'} ${star.dataset.star} ${on ? 'from' : 'to'} watchlist`); }
  });
  apply();
}
