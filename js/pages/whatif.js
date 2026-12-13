// What if (#/whatif): "what if I had invested?" A one-time amount and/or a monthly amount into one symbol,
// always next to the same plan in the S&P 500 (SPY).
// URL: #/whatif?s=AAPL&start=5y|YYYY-MM-DD&end=YYYY-MM-DD&lump=1000&monthly=100 (all optional).
import { esc, isNum, fmtPct, fmtDate, debounce, stockHref } from '../util.js';
import { loadStock } from '../data.js';
import { term } from '../terms.js';
import * as P from '../perf.js';
import { SPY, fmtMoney, pickerHtml, attachPicker, lineChart } from '../invest-ui.js';

const PRESETS = [['1y', '1 year', 1], ['3y', '3 years', 3], ['5y', '5 years', 5], ['10y', '10 years', 10]];
let current = null;

const amountOr = (text, def) => { const t = String(text ?? '').trim(); if (t === '') return def; const v = Number(t.replace(/[$,\s]/g, '')); return Number.isFinite(v) && v >= 0 ? v : null; };

function compute(st) {
  const s = st.bars.get(st.sym), spy = st.bars.get(SPY);
  if (!s) return { error: `There is no price data for ${st.sym}.` };
  if (st.lump === null || st.monthly === null) return { error: 'Amounts must be numbers, for example 1000.' };
  if (st.lump + st.monthly <= 0) return { error: 'Enter a one-time amount, a monthly amount, or both.' };
  const first = s.d[0], last = s.d[s.d.length - 1];
  const notes = [];
  let start = st.start, end = st.end || last;
  if (start < first) { notes.push(`Trend Radar's prices for ${st.sym} start on ${fmtDate(first)}, so the plan starts there.`); start = first; }
  if (end > last) end = last;
  if (start >= end) return { error: 'The start date must be before the end date.' };
  const plan = P.simulatePlan({ dates: s.d, closes: s.c, start, end, lump: st.lump, monthly: st.monthly });
  if (!plan || plan.dates.length < 2) return { error: 'There are no trading days between these dates.' };
  const from = plan.dates[0], to = plan.dates[plan.dates.length - 1];
  const dd = P.maxDrawdown(s.c, plan.i0, plan.i1);
  const out = { plan, from, to, notes, growth: P.planGrowth(plan), dd: { pct: dd.pct, peak: s.d[dd.peak], trough: s.d[dd.trough] } };
  if (st.sym !== SPY) {
    const sp = P.simulatePlan({ dates: spy.d, closes: spy.c, start: from, end: to, lump: st.lump, monthly: st.monthly });
    if (sp) { const d2 = P.maxDrawdown(spy.c, sp.i0, sp.i1); out.spy = { plan: sp, growth: P.planGrowth(sp), dd: { pct: d2.pct, peak: spy.d[d2.peak], trough: spy.d[d2.trough] } }; }
  }
  return out;
}

function takeaway(st, r) {
  const { plan } = r, sym = esc(st.sym), who = st.sym === SPY ? 'the S&amp;P 500 (SPY)' : sym;
  const n = plan.contributions.length;
  let text;
  if (!st.monthly) text = `${fmtMoney(st.lump)} put into ${who} on ${fmtDate(r.from)} would have been worth <strong>${fmtMoney(plan.final)}</strong> on ${fmtDate(r.to)}`;
  else text = `${st.lump ? `${fmtMoney(st.lump)} at the start plus ` : ''}${fmtMoney(st.monthly)} a month into ${who} since ${fmtDate(r.from)} (${fmtMoney(plan.totalIn)} in ${n} payment${n === 1 ? '' : 's'}) would have been worth <strong>${fmtMoney(plan.final)}</strong> on ${fmtDate(r.to)}`;
  text += `: ${plan.gain >= 0 ? 'a gain' : 'a loss'} of ${fmtMoney(Math.abs(plan.gain))} (${fmtPct(plan.gainPct, 1)}).`;
  if (r.spy) {
    const diff = plan.final - r.spy.plan.final;
    text += Math.abs(diff) < 0.005 * plan.totalIn ? ` The same plan in the S&amp;P 500 ended about level: ${fmtMoney(r.spy.plan.final)}.`
      : ` The same plan in the S&amp;P 500: ${fmtMoney(r.spy.plan.final)}, so ${sym} came out <strong>${diff > 0 ? 'ahead' : 'behind'} by ${fmtMoney(Math.abs(diff))}</strong>`
        + (diff > 0 && r.dd.pct < r.spy.dd.pct - 5 ? `, but with a deeper worst drop on the way (${fmtPct(r.dd.pct, 0)} vs ${fmtPct(r.spy.dd.pct, 0)}).` : '.');
  }
  return text;
}

function resultHtml(st, r) {
  if (r.error) return `<div class="card"><p class="form-msg bad" role="alert" data-f="wi-error">${esc(r.error)}</p></div>`;
  const cols = [{ key: '', name: st.sym === SPY ? 'S&P 500 (SPY)' : st.sym, x: r }];
  if (r.spy) cols.push({ key: '-spy', name: 'S&P 500', x: r.spy });
  const gainCell = (x) => { const up = x.plan.gain >= 0; return `<span class="chg ${Math.abs(x.plan.gain) < 0.005 ? 'flat' : up ? 'up' : 'down'}"><span class="arr" aria-hidden="true">${up ? '▲' : '▼'}</span>${fmtMoney(x.plan.gain, { sign: true })} (${fmtPct(x.plan.gainPct, 1)})</span>`; };
  const rateCell = (x) => (x.growth && isNum(x.growth.pct) ? `${fmtPct(x.growth.pct, 1)} a year` : '<span class="muted">–</span>');
  const ddCell = (x) => (x.dd.pct < 0 ? `${fmtPct(x.dd.pct, 1)}<div class="muted small">${esc(fmtDate(x.dd.peak))} to ${esc(fmtDate(x.dd.trough))}</div>` : 'no drop');
  const row = (label, f, fn) => `<tr><th scope="row">${label}</th>${cols.map((c) => `<td class="r num" data-f="${f}${c.key}">${fn(c.x)}</td>`).join('')}</tr>`;
  const kind = r.growth?.kind;
  const short = r.growth && !isNum(r.growth.pct);
  const rateLabel = kind === 'irr' ? 'Yearly growth rate <span class="muted small">(money-weighted)</span>' : 'Yearly growth rate';
  return `<div class="card">
    <p class="reading" data-f="wi-takeaway">${takeaway(st, r)}</p>
    ${r.notes.map((n) => `<p class="note small">${esc(n)}</p>`).join('')}
    <div class="table-wrap"><table class="mini-table inv-result">
      <thead><tr><th scope="col"><span class="sr-only">Result</span></th>${cols.map((c) => `<th scope="col" class="r">${esc(c.name)}</th>`).join('')}</tr></thead>
      <tbody>
        ${row('Worth at the end', 'wi-final', (x) => `<strong>${fmtMoney(x.plan.final)}</strong>`)}
        ${row('Total put in', 'wi-in', (x) => fmtMoney(x.plan.totalIn))}
        ${row('Gain or loss', 'wi-gain', gainCell)}
        ${row(rateLabel, 'wi-rate', rateCell)}
        ${row(`Worst ${term('drawdown', 'drop')} along the way`, 'wi-dd', ddCell)}
      </tbody></table></div>
    <ul class="plain small muted inv-foot">
      ${short ? '<li>The period is shorter than a year, so no yearly rate is shown: stretching a few months to a full year exaggerates.</li>'
    : kind === 'irr' ? '<li>Yearly growth rate (money-weighted): the steady yearly interest rate that would turn these payments, each on its own date, into the end value. Money put in later had less time to grow, so this is not the same as the total gain divided by the years.</li>'
      : '<li>Yearly growth rate: the steady yearly rate that turns the amount put in into the end value (compound annual growth).</li>'}
      <li>Worst drop: the largest fall of the price from a high to a later low inside the period. ${st.monthly ? 'With monthly payments your dollar loss at that moment was softer, because part of the money was not in yet.' : 'This is how much of the value was gone at the worst moment.'}</li>
    </ul>
  </div>
  <div class="card chart-card"><h2>Value over time</h2><div id="wi-chart"></div>
    <p class="muted small chart-help">The dashed line is the money put in. Above it you are in profit, below it at a loss.</p></div>`;
}

function drawChart(st) {
  st.kill?.(); st.kill = null;
  const box = st.el.querySelector('#wi-chart'), r = st.result;
  if (!box || !r || r.error || !st.el.isConnected) return;
  const pts = (plan, arr) => plan.dates.map((d, k) => ({ date: d, value: arr[k] }));
  const series = [{ name: st.sym === SPY ? 'S&P 500 (SPY)' : st.sym, slot: 1, points: pts(r.plan, r.plan.value) }];
  if (r.spy) series.push({ name: 'Same plan in the S&P 500', slot: 2, points: pts(r.spy.plan, r.spy.plan.value) });
  series.push({ name: 'Money put in', slot: 'muted', dashed: true, steps: true, points: pts(r.plan, r.plan.invested) });
  st.kill = lineChart(box, { series, height: window.matchMedia('(max-width: 700px)').matches ? 260 : 340, label: `Value of the plan in ${st.sym} over time, next to the money put in${r.spy ? ' and the same plan in the S&P 500' : ''}` });
}

function writeUrl(st) {
  const q = new URLSearchParams();
  q.set('s', st.sym);
  q.set('start', st.preset || st.start);
  if (st.end) q.set('end', st.end);
  q.set('lump', String(st.lump ?? 0));
  if (st.monthly) q.set('monthly', String(st.monthly));
  history.replaceState(null, '', `${location.pathname}${location.search}#/whatif?${q.toString().replace(/%2C/g, ',')}`);
}

export async function render(el, { query, core, isCurrent }) {
  const want = (query.get('s') || SPY).trim().toUpperCase();
  const st = { el, core, isCurrent, bars: new Map(), sym: core.universe.find((u) => u.symbol.toUpperCase() === want)?.symbol || SPY, kill: null, result: null, token: 0 };
  current = st;
  const load = async (sym) => { if (!st.bars.has(sym)) { try { const d = await loadStock(sym); st.bars.set(sym, { d: d.bars.d, c: d.bars.c }); } catch (e) { if (sym === SPY) throw e; st.bars.set(sym, null); } } };
  await Promise.all([load(SPY), load(st.sym)]);
  const spy = st.bars.get(SPY), asOf = spy.d[spy.d.length - 1];

  const qs = (query.get('start') || '5y').toLowerCase();
  st.preset = PRESETS.some((p) => p[0] === qs) ? qs : null;
  st.start = st.preset ? P.shiftDate(asOf, { years: -PRESETS.find((p) => p[0] === st.preset)[2] }) : (P.isDate(qs) ? qs : P.shiftDate(asOf, { years: -5 }));
  if (!st.preset && !P.isDate(qs)) st.preset = '5y';
  st.end = P.isDate(query.get('end') || '') && query.get('end') < asOf ? query.get('end') : '';
  st.lump = query.has('lump') ? (amountOr(query.get('lump'), 0) ?? 1000) : 1000;
  st.monthly = query.has('monthly') ? (amountOr(query.get('monthly'), 0) ?? 0) : 0;
  const notFound = query.get('s') && st.sym.toUpperCase() !== want;

  el.innerHTML = `
  <header class="page-head"><div>
    <h1>What if I had invested?</h1>
    <p class="muted">Pick a stock or fund, a start date and an amount, and see what it would be worth today, next to the same plan in the ${term('sp-500', 'S&P 500')}. You can also add money every month, which is called ${term('dollar-cost-averaging', 'dollar-cost averaging')}.</p>
  </div></header>
  <section class="card" id="wi-form-card">
    <form id="wi-form" class="inv-form wide" novalidate>
      <div class="field grow"><label for="wi-sym" class="field-label">Stock or ${term('etf', 'ETF')}</label>${pickerHtml('wi-sym', { value: st.sym })}</div>
      <div class="field"><span class="field-label" id="wi-start-label">Starting how long ago</span>
        <div class="seg" role="group" aria-labelledby="wi-start-label">${PRESETS.map(([k, l]) => `<button type="button" data-preset="${k}" aria-pressed="${st.preset === k}">${l}</button>`).join('')}</div></div>
      <div class="field"><label for="wi-start" class="field-label">Start date</label><input id="wi-start" type="date" value="${st.start}" max="${asOf}"></div>
      <div class="field"><label for="wi-end" class="field-label">Until</label><input id="wi-end" type="date" value="${st.end || asOf}" max="${asOf}"></div>
      <div class="field"><label for="wi-lump" class="field-label">One-time amount ($)</label><input id="wi-lump" type="text" inputmode="decimal" value="${esc(String(st.lump))}" autocomplete="off"></div>
      <div class="field"><label for="wi-monthly" class="field-label">Plus every month ($)</label><input id="wi-monthly" type="text" inputmode="decimal" value="${esc(String(st.monthly))}" autocomplete="off"></div>
    </form>
    <p class="muted small">Monthly money is invested on the start day and then on the first trading day of each month. Latest data: ${esc(fmtDate(asOf))}.</p>
    ${notFound ? `<p class="form-msg bad" role="status">"${esc(want)}" is not in Trend Radar's list, so this shows the S&amp;P 500 instead.</p>` : ''}
  </section>
  <section id="wi-result" class="inv-stack" aria-live="polite"></section>
  <section class="card note-card">
    <h2>Read this before trusting the number</h2>
    <ul class="plain small muted">
      <li><strong>Dividends are included.</strong> Prices are adjusted for ${term('dividend', 'dividends')} and ${term('stock-split', 'splits')}, as if every dividend had been reinvested. No fees or taxes are counted.</li>
      <li><strong>Hindsight flatters.</strong> The list holds <em>today's</em> S&amp;P 500 members: companies that did well enough to be in it. Stocks that collapsed and left the index are missing, which makes picking a past winner look easier than it was. This is called ${term('survivorship-bias', 'survivorship bias')}.</li>
      <li><strong>The past is not a forecast.</strong> A stock that multiplied over the last years can fall for the next ones. An ${term('index-fund', 'index fund')} like SPY spreads the risk over 500 companies: that is ${term('diversification')}.</li>
    </ul>
    <p class="small"><a id="wi-stock-link" href="${stockHref(st.sym)}">Open the ${esc(st.sym)} page</a> <span aria-hidden="true">·</span> <a id="wi-add-link" href="#/portfolio?add=${encodeURIComponent(st.sym)}">Track ${esc(st.sym)} from today in My investments</a></p>
  </section>`;

  const $ = (s) => el.querySelector(s);
  const startIn = $('#wi-start'), endIn = $('#wi-end'), lumpIn = $('#wi-lump'), monIn = $('#wi-monthly');

  async function update() {
    const t = ++st.token;
    await load(st.sym);
    if (t !== st.token || !isCurrent()) return;
    st.result = compute(st);
    $('#wi-result').innerHTML = resultHtml(st, st.result);
    $('#wi-stock-link').href = stockHref(st.sym); $('#wi-stock-link').textContent = `Open the ${st.sym} page`;
    $('#wi-add-link').href = `#/portfolio?add=${encodeURIComponent(st.sym)}`; $('#wi-add-link').textContent = `Track ${st.sym} from today in My investments`;
    drawChart(st);
    if (el.isConnected) writeUrl(st);
  }
  const markPreset = () => el.querySelectorAll('[data-preset]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.preset === st.preset)));

  attachPicker($('#wi-sym'), core.universe, { onPick: (sym) => { st.sym = sym; update(); } });
  $('#wi-form').addEventListener('submit', (e) => e.preventDefault());
  $('#wi-form .seg').addEventListener('click', (e) => {
    const b = e.target.closest('[data-preset]'); if (!b) return;
    st.preset = b.dataset.preset;
    st.start = P.shiftDate(asOf, { years: -PRESETS.find((p) => p[0] === st.preset)[2] });
    startIn.value = st.start; markPreset(); update();
  });
  startIn.addEventListener('change', () => { if (P.isDate(startIn.value)) { st.start = startIn.value; st.preset = null; markPreset(); update(); } });
  endIn.addEventListener('change', () => { if (P.isDate(endIn.value)) { st.end = endIn.value >= asOf ? '' : endIn.value; update(); } });
  const amounts = debounce(() => { st.lump = amountOr(lumpIn.value, 0); st.monthly = amountOr(monIn.value, 0); update(); }, 200);
  lumpIn.addEventListener('input', amounts); monIn.addEventListener('input', amounts);

  st.result = compute(st);
  $('#wi-result').innerHTML = resultHtml(st, st.result);
  return () => { st.kill?.(); if (current === st) current = null; };
}

export function mounted(page) { if (current && current.el === page) drawChart(current); }
