// Signal check: one card per signal with a plain-English explanation and pooled backtest stats vs the baseline.
import { esc, fmtPct, pctHtml, isNum, fmtDate } from '../util.js';
import { loadSignalStats } from '../data.js';
import { SIGNALS, HORIZONS, pooledVerdict, illustration } from '../signals.js';

function card(s, data) {
  const st = data.signals?.[s.id] || {}, base = data.baseline || {};
  const v = pooledVerdict(s.id, st, base);
  const recent = data.recent_count?.[s.id] ?? 0;
  const n20 = st['20']?.n || 0;
  const rows = HORIZONS.map(({ h, label }) => {
    const x = st[h] || {}, b = base[h] || {};
    const diff = x.n && isNum(x.avg) && isNum(b.avg) ? x.avg - b.avg : null;
    return `<tr><th scope="row">${label}</th><td class="r num">${x.n ? pctHtml(x.avg, 1) : '–'}</td><td class="r num muted">${fmtPct(b.avg, 1)}</td><td class="r num strong">${isNum(diff) ? fmtPct(diff, 1).replace('%', ' pts') : '–'}</td><td class="r num">${x.n && isNum(x.win) ? x.win.toFixed(0) + '%' : '–'}</td><td class="r num muted">${isNum(b.win) ? b.win.toFixed(0) + '%' : '–'}</td><td class="r num">${isNum(x.n) ? x.n.toLocaleString('en-US') : '0'}</td></tr>`;
  }).join('');
  const vIcon = { edge: '✓', strong: '✓', worse: '✗', none: '≈', na: '?' }[v.kind];
  return `<article class="card signal-card" id="sig-${s.id}">
    <header class="sc-head"><h2><span class="chip ${s.dir}"><span aria-hidden="true">${s.dir === 'bullish' ? '▲' : '▼'}</span> ${s.dir === 'bullish' ? 'Bullish' : 'Bearish'}</span> ${esc(s.name)}</h2></header>
    <div class="sc-body">
      <div class="sc-text"><p><b>What it is.</b> ${esc(s.what)}</p><p><b>Why traders watch it.</b> ${esc(s.why)}</p></div>
      <figure class="sc-art">${illustration(s.id)}<figcaption class="muted small">Schematic, not real data</figcaption></figure>
    </div>
    <p class="verdict big v-${v.kind}"><span class="v-icon" aria-hidden="true">${vIcon}</span> <span><b>Verdict:</b> ${esc(v.text)}</span></p>
    ${n20 > 0 && n20 < 30 ? `<p class="warn-badge">⚠ Based on only ${n20} cases: treat with caution</p>` : ''}
    <div class="table-wrap"><table class="mini-table stats"><thead><tr><th scope="col">Later</th><th scope="col" class="r">After signal</th><th scope="col" class="r">Random day</th><th scope="col" class="r">Difference</th><th scope="col" class="r">Higher after signal</th><th scope="col" class="r">Higher on random day</th><th scope="col" class="r">Cases</th></tr></thead><tbody>${rows}</tbody></table></div>
    <footer class="sc-foot"><span><b class="num">${recent}</b> stock${recent === 1 ? '' : 's'} fired this signal in the last 5 trading days</span><a class="btn small" href="#/scanner?sig=${s.id}">See them in the scanner →</a></footer>
  </article>`;
}

export async function render(el) {
  let data = null, err = null;
  try { data = await loadSignalStats(); } catch (e) { err = e; }
  const head = `<div class="page-head"><div><h1>Signal check: do these signals actually work?</h1>
    <p class="muted">Chart signals are popular, but popular is not the same as profitable. For each of the 13 signals Trend Radar tracks, this page looks at every time it fired on any S&amp;P 500 stock${data ? ` since ${esc(fmtDate(data.history_start))}` : ''} and compares what happened next with the <b>baseline</b>: simply buying a stock on a random day.</p></div></div>`;
  if (!data) {
    el.innerHTML = head + `<div class="card empty-state" role="alert"><h2>The backtest statistics are not available</h2><p class="muted">${esc(err?.message || '')}. The explanations below still apply.</p></div>`
      + `<div class="signal-list">${SIGNALS.map((s) => card(s, { signals: {}, baseline: {}, recent_count: {} })).join('')}</div>`;
    return;
  }
  const b = data.baseline || {};
  el.innerHTML = head + `
  <section class="card callout" aria-label="How to read this page">
    <h2>How to read this</h2>
    <ul class="plain">
      <li><b>The baseline is hard to beat.</b> Stocks in this list went up on most random days: ${HORIZONS.map(({ h, label }) => `${fmtPct(b[h]?.avg, 1)} on average after ${label} (higher ${isNum(b[h]?.win) ? b[h].win.toFixed(0) : '–'}% of the time)`).join(', ')}. A signal that "worked 58% of the time" is worthless if a random day also worked 58% of the time.</li>
      <li><b>Bullish signals</b> should beat the baseline. <b>Bearish signals</b> are warnings, so they are "useful" when returns afterwards were <em>worse</em> than the baseline.</li>
      <li><b>The past looks better than it was.</b> The data uses today's S&amp;P 500 members, so companies that failed or were removed are missing (survivorship bias). Real results would have been somewhat worse. <a href="#/learn">More in Learn</a>.</li>
      <li>Small edges can vanish after trading costs and taxes, and what worked in the past can stop working.</li>
    </ul>
  </section>
  <nav class="jump small" aria-label="Jump to a signal">${SIGNALS.map((s) => `<a class="chip ${s.dir}" href="#/signals" data-jump="sig-${s.id}"><span aria-hidden="true">${s.dir === 'bullish' ? '▲' : '▼'}</span> ${esc(s.short.replace(/ [▲▼]$/, ''))}</a>`).join('')}</nav>
  <div class="signal-list">${SIGNALS.map((s) => card(s, data)).join('')}</div>`;
  el.addEventListener('click', (e) => {
    const j = e.target.closest('[data-jump]'); if (!j) return;
    e.preventDefault();
    const t = el.querySelector('#' + j.dataset.jump);
    if (t) { t.scrollIntoView({ behavior: 'smooth', block: 'start' }); t.setAttribute('tabindex', '-1'); t.focus({ preventScroll: true }); }
  });
}
