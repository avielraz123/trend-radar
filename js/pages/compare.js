// Compare (#/compare?s=AAPL,MSFT,SPY&range=1Y): up to 5 symbols as % change from the start of the range.
import { esc, isNum, fmtPct, fmtDate, pctHtml, stockHref } from '../util.js';
import { loadStock } from '../data.js';
import { term } from '../terms.js';
import * as P from '../perf.js';
import { SPY, pickerHtml, attachPicker, lineChart } from '../invest-ui.js';

const MAX = 5;
const RANGES = ['1M', '3M', '6M', 'YTD', '1Y', '3Y', '5Y', 'All'];
const SHIFT = { '1M': { months: -1 }, '3M': { months: -3 }, '6M': { months: -6 }, '1Y': { years: -1 }, '3Y': { years: -3 }, '5Y': { years: -5 } };
const WORDS = { '1M': 'Over the last month', '3M': 'Over the last 3 months', '6M': 'Over the last 6 months', YTD: 'So far this year', '1Y': 'Over the last year', '3Y': 'Over the last 3 years', '5Y': 'Over the last 5 years' };
const PERIODS = [['1 month', { months: -1 }], ['3 months', { months: -3 }], ['1 year', { years: -1 }], ['5 years', { years: -5 }]];
const DEFAULT = [SPY, 'QQQ'];
// A symbol keeps its color for the whole visit, whatever is added or removed around it.
const slots = new Map();
let current = null;

function slotFor(sym, inUse) {
  if (slots.has(sym) && !inUse.some((s) => s !== sym && slots.get(s) === slots.get(sym))) return slots.get(sym);
  const taken = new Set(inUse.filter((s) => s !== sym).map((s) => slots.get(s)));
  let k = 1; while (taken.has(k) && k < MAX) k++;
  slots.set(sym, k); return k;
}
const label = (sym) => (sym === SPY ? 'the S&P 500' : sym);
const trendHtml = (t) => (t === 'up' ? '<span class="trend up"><span aria-hidden="true">▲</span> Uptrend</span>' : t === 'down' ? '<span class="trend down"><span aria-hidden="true">▼</span> Downtrend</span>' : t === 'mixed' ? '<span class="trend mixed"><span aria-hidden="true">•</span> Mixed</span>' : '<span class="muted">–</span>');

function startDateOf(range, asOf) {
  if (range === 'All') return '0000-01-01';
  if (range === 'YTD') return `${+asOf.slice(0, 4) - 1}-12-31`;
  return P.shiftDate(asOf, SHIFT[range]);
}

/** Everything the chart, the reading and the table show, for the current symbols and range. */
function compute(st) {
  const rows = st.syms.map((sym) => ({ sym, b: st.bars.get(sym) })).filter((x) => x.b && x.b.d.length > 1);
  if (!rows.length) return { rows: [] };
  const asOf = rows.reduce((a, x) => (x.b.d[x.b.d.length - 1] > a ? x.b.d[x.b.d.length - 1] : a), '');
  const want = startDateOf(st.range, asOf);
  let common = '', short = null;
  for (const x of rows) {
    const i = P.indexOnOrBefore(x.b.d, want);
    const d = x.b.d[Math.max(0, i)];
    if (i < 0 && st.range !== 'All' && (!short || d > short.d)) short = { sym: x.sym, d };
    if (d > common) common = d;
  }
  for (const x of rows) {
    const { d, c } = x.b, L = d.length - 1;
    const base = Math.max(0, P.indexOnOrBefore(d, common));
    x.base = base;
    x.points = P.normalizedSeries(c, base, L).map((v, k) => ({ date: d[base + k], value: v }));
    x.ret = P.pctChange(c[base], c[L]);
    const dd = P.maxDrawdown(c, base, L);
    x.dd = dd.pct; x.ddFrom = d[dd.peak]; x.ddTo = d[dd.trough];
    x.vol = P.annualVolatility(c, base, L);
    x.periods = PERIODS.map(([, sh]) => { const i = P.indexOnOrBefore(d, P.shiftDate(d[L], sh)); return i >= 0 ? P.pctChange(c[i], c[L]) : null; });
  }
  return { rows, asOf, common, short: short && short.d >= common ? short : null, clamped: st.range !== 'All' && common > want && !!short };
}

function reading(st, r) {
  const rows = r.rows.filter((x) => isNum(x.ret));
  if (!rows.length) return '';
  const years = Math.max(1, Math.round(P.yearsBetween(r.common, r.asOf)));
  const lead = r.clamped ? `Since ${fmtDate(r.common)}` : st.range === 'All' ? `Over the last ${years} year${years === 1 ? '' : 's'}` : WORDS[st.range];
  const verb = (v) => { const a = Math.abs(v).toFixed(Math.abs(v) < 10 ? 1 : 0); return Number(a) === 0 ? 'was flat' : `${v > 0 ? 'rose' : 'fell'} ${a}%`; };
  const others = rows.filter((x) => x.sym !== SPY);
  const spy = rows.find((x) => x.sym === SPY);
  if (rows.length === 1) return `${lead}, ${label(rows[0].sym)} ${verb(rows[0].ret)}; its worst drop on the way was ${fmtPct(rows[0].dd, 0)}.`;
  const subject = [...(others.length ? others : rows)].sort((a, b) => b.ret - a.ret)[0];
  const base = spy && spy !== subject ? spy : [...rows].filter((x) => x !== subject).sort((a, b) => a.ret - b.ret)[0];
  const ahead = subject.ret > base.ret;
  let tail;
  if (subject.dd < base.dd - 2) tail = `${ahead ? ', but' : ', and'} with deeper drops along the way (worst drop ${fmtPct(subject.dd, 0)} vs ${fmtPct(base.dd, 0)})`;
  else if (subject.dd > base.dd + 2) tail = `${ahead ? ', and' : ', but'} with shallower drops along the way (worst drop ${fmtPct(subject.dd, 0)} vs ${fmtPct(base.dd, 0)})`;
  else tail = `, with similar drops along the way (worst drop ${fmtPct(subject.dd, 0)} vs ${fmtPct(base.dd, 0)})`;
  const sameWay = subject.ret > 0 && base.ret > 0 || subject.ret < 0 && base.ret < 0;
  const versus = sameWay ? `vs ${Math.abs(base.ret).toFixed(Math.abs(base.ret) < 10 ? 1 : 0)}% for ${label(base.sym)}` : `while ${label(base.sym)} ${verb(base.ret)}`;
  return `${lead}, ${label(subject.sym)} ${verb(subject.ret)} ${versus}${tail}.`;
}

function draw(st) {
  const el = st.el, $ = (s) => el.querySelector(s);
  st.syms.forEach((s) => slotFor(s, st.syms));
  const r = st.result = compute(st);
  const failed = st.syms.filter((s) => st.bars.get(s) === null);

  $('#cmp-chips').innerHTML = st.syms.map((s) => `<li class="inv-chip" data-sym="${esc(s)}"><i class="inv-key" style="border-top-color:var(--inv-${slots.get(s)})"></i><a class="sym" href="${stockHref(s)}">${esc(s)}</a><button type="button" data-remove="${esc(s)}" aria-label="Remove ${esc(s)}">×</button></li>`).join('');
  const full = st.syms.length >= MAX, input = $('#cmp-add');
  input.disabled = full; input.placeholder = full ? `${MAX} symbols is the most` : 'Add a symbol or company';
  el.querySelectorAll('[data-range]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.range === st.range)));

  const notes = [];
  if (st.unknown.length) notes.push(`Not in Trend Radar's list: ${st.unknown.join(', ')}.`);
  if (failed.length) notes.push(`No price data could be loaded for ${failed.join(', ')}.`);
  if (r.clamped && r.short) notes.push(`${r.short.sym} only has prices from ${fmtDate(r.short.d)}, so every line starts there instead of the full ${st.range} range.`);
  $('#cmp-notes').innerHTML = notes.map((n) => `<p class="note small">${esc(n)}</p>`).join('');

  const out = $('#cmp-out');
  st.kill?.(); st.kill = null;
  if (!r.rows.length) {
    out.innerHTML = `<div class="card empty-state"><h2>Nothing to compare yet</h2><p>Add a stock or fund above. A good first pair: a stock you are curious about and SPY, the S&amp;P 500.</p></div>`;
    return;
  }
  const head = PERIODS.map(([l]) => `<th scope="col" class="r">${l}</th>`).join('');
  out.innerHTML = `
    <div class="card chart-card"><div class="card-head"><h2>Change since ${esc(fmtDate(r.common))}</h2><span class="muted small">every line starts at 0% <span aria-hidden="true">·</span> data to ${esc(fmtDate(r.asOf))}</span></div>
      <div id="cmp-chart"></div></div>
    <p class="reading" id="cmp-reading">${esc(reading(st, r))}</p>
    <div class="card flush"><div class="table-wrap"><table class="data-table inv-cmp-table" id="cmp-table">
      <thead><tr><th scope="col">Symbol</th><th scope="col" class="r">${term('return', 'Change')} <span class="muted">(${esc(st.range)})</span></th><th scope="col" class="r">Worst ${term('drawdown', 'drop')}</th><th scope="col" class="r">${term('volatility', 'Volatility')}</th>${head}<th scope="col">${term('trend', 'Trend')}</th><th scope="col" class="r">${term('momentum-score', 'Score')}</th></tr></thead>
      <tbody>${r.rows.map((x) => { const row = st.core.rowBySymbol.get(x.sym); const name = st.core.info.get(x.sym)?.name || ''; return `<tr data-sym="${esc(x.sym)}">
        <th scope="row"><i class="inv-key" style="border-top-color:var(--inv-${slots.get(x.sym)})"></i><a class="sym" href="${stockHref(x.sym)}">${esc(x.sym)}</a> <span class="muted small inv-cmp-name">${esc(name)}</span></th>
        <td class="r num" data-f="ret"><strong>${pctHtml(x.ret, 1)}</strong></td>
        <td class="r num" data-f="dd" title="${esc(fmtDate(x.ddFrom))} to ${esc(fmtDate(x.ddTo))}">${x.dd < 0 ? fmtPct(x.dd, 1) : 'none'}</td>
        <td class="r num" data-f="vol">${isNum(x.vol) ? `${x.vol.toFixed(0)}%` : '–'}</td>
        ${x.periods.map((v) => `<td class="r num">${pctHtml(v, 1)}</td>`).join('')}
        <td>${trendHtml(row?.trend)}</td>
        <td class="r num">${isNum(row?.score) ? `${row.score}<span class="muted">/100</span>` : '<span class="muted">–</span>'}</td></tr>`; }).join('')}</tbody></table></div></div>
    <ul class="plain small muted inv-foot">
      <li><strong>Change (${esc(st.range)})</strong>, <strong>worst drop</strong> and <strong>volatility</strong> cover the charted range. Worst drop is the largest fall from a high to a later low. Volatility is how much the price jumps around from day to day, scaled to a year: a higher number means a bumpier ride.</li>
      <li>The 1 month to 5 years columns always end on the latest day. Trend and score are today's values from the scanner (funds have no score).</li>
    </ul>`;
  if (el.isConnected) chart(st);
}

function chart(st) {
  st.kill?.(); st.kill = null;
  const box = st.el.querySelector('#cmp-chart'), r = st.result;
  if (!box || !r || !r.rows.length) return;
  const series = r.rows.map((x) => ({ name: x.sym === SPY ? 'SPY (S&P 500)' : x.sym, slot: slots.get(x.sym), points: x.points }));
  st.kill = lineChart(box, { series, kind: 'pct', height: window.matchMedia('(max-width: 700px)').matches ? 280 : 400, label: `Percent change of ${r.rows.map((x) => x.sym).join(', ')} since ${fmtDate(r.common)}` });
}

function writeUrl(st) {
  if (!st.el.isConnected) return;
  history.replaceState(null, '', `${location.pathname}${location.search}#/compare?s=${st.syms.map(encodeURIComponent).join(',')}&range=${st.range}`);
}

export async function render(el, { query, core, isCurrent }) {
  const bySym = new Map(core.universe.map((u) => [u.symbol.toUpperCase(), u.symbol]));
  const asked = (query.get('s') || '').split(',').map((s) => s.trim().toUpperCase()).filter(Boolean);
  const syms = [...new Set(asked.map((s) => bySym.get(s)).filter(Boolean))].slice(0, MAX);
  const qr = (query.get('range') || '').toUpperCase();
  const st = { el, core, isCurrent, bars: new Map(), syms: query.has('s') ? syms : DEFAULT.filter((s) => bySym.has(s)), unknown: asked.filter((s) => !bySym.has(s)),
    range: RANGES.find((x) => x.toUpperCase() === qr) || '1Y', kill: null, result: null };
  current = st;
  const load = async (sym) => { if (!st.bars.has(sym)) { try { const d = await loadStock(sym); st.bars.set(sym, { d: d.bars.d, c: d.bars.c }); } catch { st.bars.set(sym, null); } } };
  await Promise.all(st.syms.map(load));

  el.innerHTML = `
  <header class="page-head"><div>
    <h1>Compare</h1>
    <p class="muted">Put up to ${MAX} stocks or funds on one chart. Every line starts at 0%, so you compare how much each one grew, not its price. SPY (the ${term('sp-500', 'S&P 500')}) is the usual ${term('benchmark', 'yardstick')}.</p>
  </div></header>
  <section class="card" id="cmp-controls">
    <div class="inv-cmp-top">
      <ul class="inv-chips" id="cmp-chips" aria-label="Symbols on the chart"></ul>
      <div class="field"><label for="cmp-add" class="sr-only">Add a symbol to the chart</label>${pickerHtml('cmp-add', { placeholder: 'Add a symbol or company' })}</div>
    </div>
    <div class="seg" role="group" aria-label="Time range">${RANGES.map((x) => `<button type="button" data-range="${x}" aria-pressed="false">${x}</button>`).join('')}</div>
    <div id="cmp-notes"></div>
  </section>
  <section id="cmp-out" class="inv-stack" aria-live="polite"></section>
  <p class="muted small">Prices include reinvested ${term('dividend', 'dividends')}. The list holds today's S&amp;P 500 members, so long ranges flatter stocks a little: that is ${term('survivorship-bias', 'survivorship bias')}. A line that rose more in the past is not a promise for the future.</p>`;

  const refresh = () => { draw(st); writeUrl(st); };
  attachPicker(el.querySelector('#cmp-add'), core.universe, { keep: false, onPick: async (sym) => {
    if (st.syms.includes(sym) || st.syms.length >= MAX) return;
    st.syms.push(sym);
    await load(sym);
    if (isCurrent()) refresh();
  } });
  el.querySelector('#cmp-chips').addEventListener('click', (e) => {
    const b = e.target.closest('[data-remove]'); if (!b) return;
    st.syms = st.syms.filter((s) => s !== b.dataset.remove);
    refresh();
    el.querySelector('#cmp-add').focus();
  });
  el.querySelector('#cmp-controls .seg').addEventListener('click', (e) => { const b = e.target.closest('[data-range]'); if (b && b.dataset.range !== st.range) { st.range = b.dataset.range; refresh(); } });

  draw(st);
  return () => { st.kill?.(); if (current === st) current = null; };
}

export function mounted(page) { if (current && current.el === page) { chart(current); writeUrl(current); } }
