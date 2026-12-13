// My investments (#/portfolio): a practice portfolio ("paper trading") with an S&P 500 shadow for every position.
// Nothing here is real money. Positions live in this browser only (js/portfolio-store.js).
// #/portfolio?add=SYM prefills the add form.
import { esc, isNum, fmtPct, fmtPrice, fmtDate, pctHtml, dirClass, stockHref, approxMarketStatus, debounce } from '../util.js';
import { loadStock } from '../data.js';
import * as live from '../live.js';
import { term } from '../terms.js';
import * as P from '../perf.js';
import { loadPortfolio, savePortfolio, exportJson, importJson, newId } from '../portfolio-store.js';
import { SPY, fmtMoney, fmtShares, parseAmount, pickerHtml, attachPicker, lineChart, todayStr } from '../invest-ui.js';

const HORIZONS = [[5, '1 week'], [21, '1 month'], [63, '3 months'], [252, '1 year']];
const SRC_TEXT = { close: 'closing price', latest: 'latest closing price', live: 'live price' };
let current = null;

const spyPoint = (pt) => ({ px: pt.spyPx, anchor: pt.spyAnchor, anchorClose: pt.spyAnchorClose });

function gainHtml(gain, pct) {
  const c = dirClass(pct);
  const arrow = c === 'up' ? '▲' : c === 'down' ? '▼' : '•';
  return `<span class="chg ${c}"><span class="arr" aria-hidden="true">${arrow}</span>${fmtMoney(gain, { sign: true })} (${fmtPct(pct)})</span>`;
}

function vsLine(pct, spyPct, closed) {
  const a = Number(pct.toFixed(1)), b = Number(spyPct.toFixed(1)), diff = a - b;
  const verdict = Math.abs(diff) < 0.05 ? 'level with the S&amp;P 500'
    : `${closed ? 'you finished' : 'you’re'} <strong>${diff > 0 ? 'ahead' : 'behind'} by ${Math.abs(diff).toFixed(1)} ${term('percentage-point', 'points')}</strong>`;
  return `You: <b class="num">${fmtPct(a, 1)}</b> <span aria-hidden="true">·</span> ${term('sp-500', 'S&P 500')}: <b class="num">${fmtPct(b, 1)}</b> <span aria-hidden="true">·</span> ${verdict}`;
}

// ---------- data ----------
async function ensureData(st, symbols) {
  await Promise.all([...new Set([SPY, ...symbols])].filter((s) => !st.bars.has(s)).map(async (s) => {
    try { const d = await loadStock(s); st.bars.set(s, { d: d.bars.d, c: d.bars.c }); }
    catch (e) { if (s === SPY) throw e; st.bars.set(s, null); }
  }));
}

/**
 * Turn "symbol on this date" into a stored price point (see portfolio-store.js).
 * Buying uses the first trading day on or after the date, selling the last one on or before it.
 * A date after the newest data uses the newest close, or a live quote when a Finnhub key is saved.
 */
async function resolvePoint(st, symbol, date, { sale = false } = {}) {
  await ensureData(st, [symbol]);
  const s = st.bars.get(symbol), spy = st.bars.get(SPY);
  if (!s || !s.d.length) throw new Error(`There is no price data for ${symbol}.`);
  const L = s.d.length - 1, SL = spy.d.length - 1;
  if (date > s.d[L]) {
    const pt = { date, anchor: s.d[L], px: s.c[L], anchorClose: s.c[L], src: 'latest', spyPx: spy.c[SL], spyAnchor: spy.d[SL], spyAnchorClose: spy.c[SL] };
    if (live.hasKey()) {
      try {
        const q = await live.quotes([symbol, SPY]);
        const a = q.get(symbol), b = q.get(SPY);
        if (a && b && a.price > 0 && b.price > 0) { pt.px = a.price; pt.spyPx = b.price; pt.src = 'live'; }
      } catch { /* keep the latest close */ }
    }
    return pt;
  }
  if (date < s.d[0]) throw new Error(`Trend Radar's prices for ${symbol} start on ${fmtDate(s.d[0])}. Pick that day or a later one.`);
  const i = sale ? P.indexOnOrBefore(s.d, date) : P.indexOnOrAfter(s.d, date);
  const j = P.indexOnOrBefore(spy.d, s.d[i]);
  if (j < 0) throw new Error(`There is no S&P 500 price for ${fmtDate(s.d[i])} to compare with.`);
  return { date, anchor: s.d[i], px: s.c[i], anchorClose: s.c[i], src: 'close', spyPx: spy.c[j], spyAnchor: spy.d[j], spyAnchorClose: spy.c[j] };
}

function evalPos(st, p) {
  const s = st.bars.get(p.symbol), spy = st.bars.get(SPY);
  if (!s) return { p, missing: true };
  const buyPx = P.effectivePrice(p.buy, s.d, s.c), spyBuy = P.effectivePrice(spyPoint(p.buy), spy.d, spy.c);
  const shares = p.amount / buyPx, spyShares = p.amount / spyBuy;
  let endPx, spyEnd, endSrc;
  if (p.closed) {
    endPx = P.effectivePrice(p.closed, s.d, s.c); spyEnd = P.effectivePrice(spyPoint(p.closed), spy.d, spy.c); endSrc = p.closed.src;
  } else {
    const q = st.quotes.get(p.symbol), qs = st.quotes.get(SPY);
    if (q && qs) { endPx = q.price; spyEnd = qs.price; endSrc = 'live'; }
    else { endPx = s.c[s.c.length - 1]; spyEnd = spy.c[spy.c.length - 1]; endSrc = 'close'; }
  }
  const value = shares * endPx, spyValue = spyShares * spyEnd;
  return {
    p, s, buyPx, shares, spyShares, endPx, endSrc, value, spyValue,
    gain: value - p.amount, pct: (value / p.amount - 1) * 100, spyGain: spyValue - p.amount, spyPct: (spyValue / p.amount - 1) * 100,
    days: Math.max(0, P.daysBetween(p.buy.date, p.closed ? p.closed.date : st.today)),
  };
}

/** A position's value and its S&P 500 shadow on each day of `calendar` (null outside its life). */
function posSeries(st, ev, calendar) {
  const { p, s } = ev, spy = st.bars.get(SPY);
  const you = [], shadow = [];
  let ended = false;
  for (const d of calendar) {
    if (d < p.buy.anchor || ended) { you.push(null); shadow.push(null); continue; }
    if (p.closed && d >= p.closed.anchor && d > p.buy.anchor) { ended = true; you.push(ev.value); shadow.push(ev.spyValue); continue; }
    if (d <= p.buy.date) { you.push(p.amount); shadow.push(p.amount); continue; }
    const i = P.indexOnOrBefore(s.d, d), j = P.indexOnOrBefore(spy.d, d);
    you.push(i >= 0 ? ev.shares * s.c[i] : null); shadow.push(j >= 0 ? ev.spyShares * spy.c[j] : null);
  }
  return { you, shadow };
}

function calendarFrom(st, from, to = null) {
  const spy = st.bars.get(SPY);
  const a = Math.max(0, P.indexOnOrAfter(spy.d, from));
  const b = to ? P.indexOnOrBefore(spy.d, to) : spy.d.length - 1;
  return P.indexOnOrAfter(spy.d, from) < 0 ? [] : spy.d.slice(a, b + 1);
}

function stats(st, sym) {
  if (!st.stats.has(sym)) { const s = st.bars.get(sym); st.stats.set(sym, s ? HORIZONS.map(([h]) => P.holdingStats(s.c, h)) : null); }
  return st.stats.get(sym);
}

// ---------- pieces ----------
function nextBox(st, sym) {
  const mine = stats(st, sym), spy = stats(st, SPY), s = st.bars.get(sym);
  if (!mine || !mine.some(Boolean)) return `<div class="inv-next"><h4>What usually happens next</h4><p class="muted small">${esc(sym)} does not have enough price history yet to say.</p></div>`;
  const years = Math.max(1, Math.round(P.yearsBetween(s.d[0], s.d[s.d.length - 1])));
  const cells = (x) => (x ? `<td class="r num">${x.up.toFixed(0)}%</td><td class="r num">${fmtPct(x.median, 1)}</td><td class="r num">${fmtPct(x.p10, 1)}</td><td class="r num">${fmtPct(x.p90, 1)}</td>` : '<td class="r muted" colspan="4">not enough history</td>');
  const same = sym === SPY;
  const rows = HORIZONS.map(([, label], k) => `<tr class="first"><th scope="rowgroup" rowspan="${same ? 1 : 2}">${label}</th><th scope="row" class="who">${esc(sym)}</th>${cells(mine[k])}</tr>${same ? '' : `<tr><th scope="row" class="who muted">S&amp;P 500</th>${cells(spy[k])}</tr>`}`).join('');
  return `<div class="inv-next">
    <h4>What usually happens next</h4>
    <p class="muted small">Nobody knows what ${esc(sym)} will do. This is what it did after <em>every</em> past day in the last ${years} year${years === 1 ? '' : 's'}${same ? '' : ', next to the S&amp;P 500'}: the range of results for each holding time.</p>
    <div class="table-wrap"><table class="mini-table inv-next-table">
      <thead><tr><th scope="col">Held for</th><th scope="col"><span class="sr-only">Investment</span></th><th scope="col" class="r">Ended higher</th><th scope="col" class="r">${term('median', 'Typical')}</th><th scope="col" class="r">Bad case</th><th scope="col" class="r">Good case</th></tr></thead>
      <tbody>${rows}</tbody></table></div>
    <p class="muted small">Bad case: 1 time in 10 it ended lower than this. Good case: 1 time in 10 it ended higher. <strong>History, not a forecast</strong>: the next period can fall outside this range.</p>
  </div>`;
}

function inlineForm(st, ev) {
  const o = st.open, p = ev.p;
  if (!o || o.id !== p.id) return '';
  const msg = o.msg ? `<p class="form-msg bad" role="alert">${esc(o.msg)}</p>` : '';
  if (o.mode === 'sell') return `<form class="inv-inline" data-form="sell"><h4>Sell ${esc(p.symbol)} (practice)</h4>
    <div class="inv-form"><label class="field"><span>Sell date</span><input type="date" name="date" value="${st.today}" min="${p.buy.date}" max="${st.today}" required></label>
    <button type="submit" class="btn">Sell</button><button type="button" class="btn ghost" data-act="cancel">Cancel</button></div>
    <p class="muted small">Sells everything at that day's closing price. If the day is not in the data yet, the latest price is used.</p>${msg}</form>`;
  if (o.mode === 'edit') return `<form class="inv-inline" data-form="edit"><h4>Edit ${esc(p.symbol)}</h4>
    <div class="inv-form"><label class="field"><span>Practice dollars</span><input type="text" inputmode="decimal" name="amount" value="${esc(String(Number(p.amount.toFixed(2))))}" required></label>
    <label class="field"><span>Start date</span><input type="date" name="date" value="${p.buy.date}" max="${st.today}" required></label>
    <button type="submit" class="btn">Save</button><button type="button" class="btn ghost" data-act="cancel">Cancel</button></div>
    <p class="muted small">Changing the date changes the buy price to that day's close.</p>${msg}</form>`;
  if (o.mode === 'delete') return `<div class="inv-inline" role="group" aria-label="Confirm delete"><p><strong>Delete this ${esc(p.symbol)} position?</strong> It is removed from this browser and cannot be brought back (unless you exported a backup).</p>
    <div class="inv-form"><button type="button" class="btn danger ghost" data-act="delete-yes">Yes, delete</button><button type="button" class="btn ghost" data-act="cancel">Keep it</button></div></div>`;
  return '';
}

function boughtLine(ev) {
  const p = ev.p;
  const when = p.buy.anchor === p.buy.date || p.buy.src !== 'close' ? fmtDate(p.buy.date) : `${fmtDate(p.buy.anchor)} (first trading day after ${fmtDate(p.buy.date)})`;
  return `${fmtMoney(p.amount)} put in on ${esc(when)} at $${fmtPrice(ev.buyPx)} <span class="inv-src">${SRC_TEXT[p.buy.src]}</span> <span aria-hidden="true">·</span> ${fmtShares(ev.shares)} ${term('share', 'shares')}`;
}

function cardHtml(st, ev) {
  const p = ev.p, name = st.core.info.get(p.symbol)?.name || '';
  const closed = !!p.closed;
  const actions = closed
    ? '<button type="button" class="btn small ghost danger" data-act="delete">Delete</button>'
    : `<button type="button" class="btn small ghost" data-act="sell">Sell</button><button type="button" class="btn small ghost" data-act="edit">Edit</button><button type="button" class="btn small ghost danger" data-act="delete">Delete</button>`;
  if (ev.missing) return `<article class="card inv-pos" data-id="${p.id}" data-sym="${esc(p.symbol)}"><header class="inv-pos-head"><div><h3><span class="sym">${esc(p.symbol)}</span></h3>
    <p class="muted small">Trend Radar has no price data for ${esc(p.symbol)} right now (it may have left the S&amp;P 500 list), so this position cannot be valued. ${fmtMoney(p.amount)} put in on ${esc(fmtDate(p.buy.date))}.</p></div>
    <div class="inv-actions"><button type="button" class="btn small ghost danger" data-act="delete">Delete</button></div></header>${inlineForm(st, ev)}</article>`;
  const isSpy = p.symbol === SPY;
  const head = `<header class="inv-pos-head"><div><h3><a class="sym" href="${stockHref(p.symbol)}">${esc(p.symbol)}</a> <span class="inv-name">${esc(name)}</span></h3>
      <p class="muted small" data-f="bought">${boughtLine(ev)}</p></div><div class="inv-actions">${actions}</div></header>`;
  const vs = isSpy ? `<p class="inv-vs">This position <em>is</em> the ${term('sp-500', 'S&P 500')} (through the SPY ${term('index-fund', 'index fund')}), so there is nothing to compare it with.</p>`
    : `<p class="inv-vs" data-f="vs">${vsLine(ev.pct, ev.spyPct, closed)}</p>
       <p class="muted small" data-f="spy">The same ${fmtMoney(p.amount)} in the S&amp;P 500 over the same days: <b class="num">${fmtMoney(ev.spyValue)}</b> (${fmtMoney(ev.spyGain, { sign: true })}).</p>`;
  const held = `${ev.days} day${ev.days === 1 ? '' : 's'}`;
  if (closed) return `<article class="card inv-pos closed" data-id="${p.id}" data-sym="${esc(p.symbol)}">${head}
    <div class="inv-now"><span class="inv-val num" data-f="value">${fmtMoney(ev.value)}</span> <span data-f="gain">${gainHtml(ev.gain, ev.pct)}</span></div>
    <p class="muted small">Sold on ${esc(fmtDate(p.closed.date))} at $${fmtPrice(ev.endPx)} <span class="inv-src">${SRC_TEXT[p.closed.src]}</span> <span aria-hidden="true">·</span> held ${held}</p>
    ${vs}${inlineForm(st, ev)}</article>`;
  return `<article class="card inv-pos" data-id="${p.id}" data-sym="${esc(p.symbol)}">${head}
    <div class="inv-pos-body"><div class="inv-pos-main">
      <div class="inv-now"><span class="inv-val num" data-f="value">${fmtMoney(ev.value)}</span>${ev.endSrc === 'live' ? '<span class="live-tag">live</span>' : ''} <span data-f="gain">${gainHtml(ev.gain, ev.pct)}</span></div>
      <p class="muted small">Now $${fmtPrice(ev.endPx)} a share${ev.endSrc === 'live' ? ' (live)' : ` (close on ${esc(fmtDate(ev.s.d[ev.s.d.length - 1]))})`} <span aria-hidden="true">·</span> <span data-f="days">held ${held}</span></p>
      ${vs}
      <div class="inv-chart-slot" data-chart="${p.id}"></div>
      <p class="inv-links small"><a href="#/whatif?s=${encodeURIComponent(p.symbol)}">What if I had invested earlier?</a>${isSpy ? '' : ` <span aria-hidden="true">·</span> <a href="#/compare?s=${encodeURIComponent(p.symbol)},SPY">Compare with the S&amp;P 500</a>`}</p>
    </div>${nextBox(st, p.symbol)}</div>${inlineForm(st, ev)}</article>`;
}

// ---------- drawing ----------
function killCharts(st, group) { (st.charts[group] || []).forEach((f) => f()); st.charts[group] = []; }

function drawTotals(st) {
  const box = st.el.querySelector('#pf-totals');
  killCharts(st, 'totals');
  const all = st.pf.positions.map((p) => evalPos(st, p));
  const open = all.filter((e) => !e.p.closed && !e.missing), closed = all.filter((e) => e.p.closed && !e.missing);
  st.evals = all;
  const invested = open.reduce((a, e) => a + e.p.amount, 0), value = open.reduce((a, e) => a + e.value, 0), spyValue = open.reduce((a, e) => a + e.spyValue, 0);
  const realized = closed.reduce((a, e) => a + e.gain, 0);
  const cash = st.pf.budget + realized - invested;
  const isLive = open.some((e) => e.endSrc === 'live');
  const budgetHtml = st.open?.mode === 'budget'
    ? `<form class="inv-inline inv-budget" data-form="budget"><div class="inv-form"><label class="field"><span>Practice budget ($)</span><input type="text" inputmode="decimal" name="budget" id="pf-budget-input" value="${esc(String(st.pf.budget))}"></label>
        <button type="submit" class="btn">Save</button><button type="button" class="btn ghost" data-act="cancel">Cancel</button></div>${st.open.msg ? `<p class="form-msg bad" role="alert">${esc(st.open.msg)}</p>` : ''}</form>`
    : `<p class="inv-budget" data-f="budget">Practice budget: <b class="num">${fmtMoney(st.pf.budget)}</b> <span aria-hidden="true">·</span> ${cash >= 0 ? `practice cash left: <b class="num" data-f="cash">${fmtMoney(cash)}</b>` : `<span class="inv-over">over budget by <b class="num" data-f="cash">${fmtMoney(-cash)}</b></span>`}
        ${closed.length ? `<span class="muted">(includes ${fmtMoney(realized, { sign: true })} from sold positions)</span>` : ''} <button type="button" class="btn small ghost" data-act="budget">Change budget</button></p>`;
  if (!open.length) {
    box.innerHTML = `<div class="card">${budgetHtml}</div>`;
    return;
  }
  const pct = (value / invested - 1) * 100, spyPct = (spyValue / invested - 1) * 100;
  const onlySpy = open.every((e) => e.p.symbol === SPY);
  box.innerHTML = `<div class="card">
    <div class="card-head"><h2>All open positions${isLive ? '<span class="live-tag">live</span>' : ''}</h2><span class="muted small">${open.length} position${open.length === 1 ? '' : 's'} <span aria-hidden="true">·</span> ${isLive ? 'live prices' : `prices as of ${esc(fmtDate(st.core.meta.as_of))}`}</span></div>
    <div class="inv-tiles">
      <div class="tile"><div class="tile-label">Put in</div><div class="tile-val num" data-f="t-invested">${fmtMoney(invested)}</div></div>
      <div class="tile"><div class="tile-label">Worth now</div><div class="tile-val num" data-f="t-value">${fmtMoney(value)}</div></div>
      <div class="tile"><div class="tile-label">Gain or loss</div><div class="tile-val num chg ${dirClass(pct)}" data-f="t-gain">${fmtMoney(value - invested, { sign: true })}</div><div class="small num">${pctHtml(pct)}</div></div>
      <div class="tile"><div class="tile-label">Same money in the ${term('sp-500', 'S&P 500')}</div><div class="tile-val num" data-f="t-spy">${fmtMoney(spyValue)}</div><div class="small num">${gainHtml(spyValue - invested, spyPct)}</div></div>
    </div>
    ${onlySpy ? '' : `<p class="reading" data-f="t-vs">${vsLine(pct, spyPct, false)}</p>`}
    <div class="inv-chart-slot" data-chart="totals"></div>
    <p class="muted small">"Same money in the S&amp;P 500" puts each position's dollars into SPY on that position's own start day: a fair ${term('benchmark', 'benchmark')} for your choices.</p>
    ${budgetHtml}
  </div>`;
  if (st.el.isConnected) chartTotals(st);
}

function chartTotals(st) {
  killCharts(st, 'totals');
  const slot = st.el.querySelector('[data-chart="totals"]');
  const open = (st.evals || []).filter((e) => !e.p.closed && !e.missing);
  if (!slot || !open.length) return;
  const first = open.reduce((a, e) => (e.p.buy.anchor < a ? e.p.buy.anchor : a), open[0].p.buy.anchor);
  const cal = calendarFrom(st, first);
  const parts = open.map((e) => ({ e, ...posSeries(st, e, cal) }));
  const you = P.sumSeries(parts.map((x) => x.you), cal.length), shadow = P.sumSeries(parts.map((x) => x.shadow), cal.length);
  const put = P.sumSeries(parts.map((x) => x.you.map((v) => (isNum(v) ? x.e.p.amount : null))), cal.length);
  if (cal.length < 3) { slot.innerHTML = ''; return; }
  const pts = (arr) => cal.map((d, k) => ({ date: d, value: arr[k] }));
  const series = [{ name: 'Your positions', slot: 1, points: pts(you) }];
  if (!open.every((e) => e.p.symbol === SPY)) series.push({ name: 'Same money in the S&P 500', slot: 2, points: pts(shadow) });
  series.push({ name: 'Money put in', slot: 'muted', dashed: true, steps: true, points: pts(put) });
  st.charts.totals.push(lineChart(slot, { series, height: 240, label: 'Value of your open positions over time, next to the same money in the S&P 500' }));
}

function drawOpen(st) {
  const box = st.el.querySelector('#pf-open');
  killCharts(st, 'open');
  const evs = (st.evals || []).filter((e) => !e.p.closed);
  if (!st.pf.positions.length) {
    box.innerHTML = `<div class="card empty-state" id="pf-empty"><h2>No practice investments yet</h2><p>Pick a stock or fund above, choose an amount and a start date, and Trend Radar will track it for you next to the S&amp;P 500. A start date in the past shows right away how it would have gone.</p><p class="muted">Nothing here uses real money.</p></div>`;
    return;
  }
  box.innerHTML = evs.length ? `<h2 class="inv-h">Open positions</h2><div class="inv-list-cards">${evs.map((e) => cardHtml(st, e)).join('')}</div>` : '';
  if (st.el.isConnected) chartOpen(st);
}

function chartOpen(st) {
  killCharts(st, 'open');
  for (const ev of (st.evals || []).filter((e) => !e.p.closed && !e.missing)) {
    const slot = st.el.querySelector(`[data-chart="${ev.p.id}"]`);
    if (!slot) continue;
    const cal = calendarFrom(st, ev.p.buy.anchor);
    const { you, shadow } = posSeries(st, ev, cal);
    if (you.filter(isNum).length < 3) {
      slot.innerHTML = `<div class="inv-started" data-f="started"><span class="inv-started-dot" aria-hidden="true"></span><div><strong>Tracking started ${esc(fmtDate(ev.p.buy.date))}.</strong> Check back after the next trading days: a chart of your ${fmtMoney(ev.p.amount)} next to the S&amp;P 500 appears here once there are a few days of prices.</div></div>`;
      continue;
    }
    const pts = (arr) => cal.map((d, k) => ({ date: d, value: arr[k] }));
    const series = [{ name: ev.p.symbol, slot: 1, points: pts(you) }];
    if (ev.p.symbol !== SPY) series.push({ name: 'Same money in the S&P 500', slot: 2, points: pts(shadow) });
    st.charts.open.push(lineChart(slot, { series, height: 200, label: `Value of your ${ev.p.symbol} position since ${fmtDate(ev.p.buy.date)}, next to the same money in the S&P 500` }));
  }
}

function drawClosed(st) {
  const box = st.el.querySelector('#pf-closed');
  const evs = (st.evals || []).filter((e) => e.p.closed);
  if (!evs.length) { box.innerHTML = ''; return; }
  const ok = evs.filter((e) => !e.missing);
  const realized = ok.reduce((a, e) => a + e.gain, 0), put = ok.reduce((a, e) => a + e.p.amount, 0);
  box.innerHTML = `<h2 class="inv-h">Closed <span class="muted small">sold positions${ok.length ? `: ${fmtMoney(realized, { sign: true })} in total on ${fmtMoney(put)}` : ''}</span></h2>
    <div class="inv-list-cards closed">${evs.map((e) => cardHtml(st, e)).join('')}</div>`;
}

function drawAll(st) { drawTotals(st); drawOpen(st); drawClosed(st); }

// ---------- add form ----------
function formHtml(st, prefill) {
  const spy = st.bars.get(SPY);
  return `<section class="card" id="pf-add">
    <h2>Add a practice investment</h2>
    <form id="pf-form" class="inv-form" novalidate>
      <div class="field grow"><label for="pf-sym" class="field-label">Stock or ${term('etf', 'ETF')}</label>${pickerHtml('pf-sym', { value: prefill || '' })}</div>
      <div class="field"><span class="field-label" id="pf-mode-label">Amount in</span><div class="seg" role="group" aria-labelledby="pf-mode-label"><button type="button" data-mode="dollars" aria-pressed="true">Dollars</button><button type="button" data-mode="shares" aria-pressed="false">Shares</button></div></div>
      <div class="field"><label for="pf-amt" class="field-label" id="pf-amt-label">Practice dollars</label><input id="pf-amt" type="text" inputmode="decimal" value="1,000" autocomplete="off"></div>
      <div class="field"><label for="pf-date" class="field-label">Start date</label><input id="pf-date" type="date" value="${st.today}" min="${spy.d[0]}" max="${st.today}"></div>
      <button type="submit" class="btn" id="pf-add-btn">Add</button>
    </form>
    <p id="pf-preview" class="muted small" aria-live="polite"></p>
    <p id="pf-msg" class="form-msg" role="status"></p>
  </section>`;
}

function setupForm(st) {
  const el = st.el, $ = (s) => el.querySelector(s);
  const sym = $('#pf-sym'), amt = $('#pf-amt'), date = $('#pf-date'), msg = $('#pf-msg'), preview = $('#pf-preview');
  let mode = 'dollars', token = 0;
  const picker = attachPicker(sym, st.core.universe, { onPick: () => update() });
  const say = (text, cls = '') => { msg.textContent = text; msg.className = `form-msg ${cls}`; };

  async function update() {
    const t = ++token, s = picker.resolve(), d = date.value, a = parseAmount(amt.value);
    if (!s || !P.isDate(d)) { preview.textContent = ''; return; }
    try {
      await ensureData(st, [s]);
      if (t !== token) return;
      const b = st.bars.get(s);
      if (!b) { preview.textContent = `There is no price data for ${s}.`; return; }
      const last = b.d[b.d.length - 1];
      let px, text;
      if (d > last) { px = b.c[b.c.length - 1]; text = `${fmtDate(d)} is after the newest data (${fmtDate(last)}), so the buy price will be ${live.hasKey() ? 'the live price (about' : 'the latest closing price,'} $${fmtPrice(px)}${live.hasKey() ? ')' : ''}.`; }
      else if (d < b.d[0]) { preview.textContent = `Prices for ${s} start on ${fmtDate(b.d[0])}.`; return; }
      else { const i = P.indexOnOrAfter(b.d, d); px = b.c[i]; text = `Buy price: $${fmtPrice(px)}, the closing price on ${fmtDate(b.d[i])}${b.d[i] !== d ? ' (the first trading day from your date)' : ''}.`; }
      if (a) text += mode === 'dollars' ? ` ${fmtMoney(a)} buys about ${fmtShares(a / px)} shares.` : ` ${fmtShares(a)} shares cost about ${fmtMoney(a * px)}.`;
      preview.textContent = text;
    } catch { preview.textContent = ''; }
  }

  el.querySelector('#pf-form .seg').addEventListener('click', (e) => {
    const b = e.target.closest('[data-mode]'); if (!b) return;
    mode = b.dataset.mode;
    el.querySelectorAll('#pf-form [data-mode]').forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
    $('#pf-amt-label').textContent = mode === 'dollars' ? 'Practice dollars' : 'Number of shares';
    amt.value = mode === 'dollars' ? '1,000' : '10';
    update();
  });
  amt.addEventListener('input', debounce(update, 150));
  date.addEventListener('change', update);
  if (sym.value) update();

  $('#pf-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const s = picker.resolve(), a = parseAmount(amt.value), d = date.value;
    if (!s) { say('Choose a stock or ETF from the list first.', 'bad'); sym.focus(); return; }
    if (!a) { say(mode === 'dollars' ? 'Enter how many practice dollars to put in, for example 1000.' : 'Enter how many shares, for example 10.', 'bad'); amt.focus(); return; }
    if (!P.isDate(d)) { say('Choose a start date.', 'bad'); date.focus(); return; }
    if (d > st.today) { say('The start date cannot be in the future.', 'bad'); date.focus(); return; }
    const btn = $('#pf-add-btn'); btn.disabled = true; say('');
    try {
      const buy = await resolvePoint(st, s, d);
      if (!st.isCurrent()) return;
      const amount = mode === 'dollars' ? a : a * buy.px;
      st.pf.positions.unshift({ id: newId(), symbol: s, amount, created: new Date().toISOString(), buy, closed: null });
      const saved = savePortfolio(st.pf);
      drawAll(st);
      say(`Added ${fmtMoney(amount)} of ${s} at $${fmtPrice(buy.px)} (${SRC_TEXT[buy.src]}).${saved ? '' : ' Your browser did not allow saving it, so it will be gone after a reload.'}`, saved ? 'good' : 'bad');
      sym.value = ''; preview.textContent = '';
      refreshLive(st);
    } catch (err) { say(err.message || 'Could not add this position.', 'bad'); }
    finally { btn.disabled = false; }
  });
}

// ---------- actions on positions ----------
function setupActions(st) {
  const el = st.el;
  const find = (node) => st.pf.positions.find((p) => p.id === node.closest('.inv-pos')?.dataset.id);
  const commit = () => { st.open = null; savePortfolio(st.pf); drawAll(st); };
  const fail = (m) => { st.open = { ...st.open, msg: m }; drawAll(st); };

  el.addEventListener('click', (e) => {
    const b = e.target.closest('[data-act]'); if (!b) return;
    const act = b.dataset.act, p = find(b);
    if (act === 'cancel') { st.open = null; drawAll(st); return; }
    if (act === 'budget') { st.open = { mode: 'budget' }; drawAll(st); el.querySelector('#pf-budget-input')?.focus(); return; }
    if (!p) return;
    if (act === 'sell' || act === 'edit' || act === 'delete') {
      st.open = { id: p.id, mode: act }; drawAll(st);
      el.querySelector(`.inv-pos[data-id="${p.id}"] .inv-inline :is(input, button)`)?.focus();
    } else if (act === 'delete-yes') { st.pf.positions = st.pf.positions.filter((x) => x !== p); commit(); }
  });

  el.addEventListener('submit', async (e) => {
    const form = e.target.closest('[data-form]'); if (!form) return;
    e.preventDefault();
    const kind = form.dataset.form, fd = new FormData(form);
    if (kind === 'budget') {
      const v = Number(String(fd.get('budget')).replace(/[$,\s]/g, ''));
      if (!Number.isFinite(v) || v < 0) return fail('Enter a budget in dollars, for example 10000.');
      st.pf.budget = v; return commit();
    }
    const p = find(form); if (!p) return;
    const d = String(fd.get('date') || '');
    if (!P.isDate(d)) return fail('Choose a date.');
    if (d > st.today) return fail('The date cannot be in the future.');
    try {
      if (kind === 'sell') {
        if (d < p.buy.date) return fail(`The sell date cannot be before the start date (${fmtDate(p.buy.date)}).`);
        const pt = await resolvePoint(st, p.symbol, d, { sale: true });
        if (pt.anchor < p.buy.anchor) { pt.anchor = p.buy.anchor; pt.px = p.buy.px; pt.anchorClose = p.buy.anchorClose; pt.spyPx = p.buy.spyPx; pt.spyAnchor = p.buy.spyAnchor; pt.spyAnchorClose = p.buy.spyAnchorClose; pt.src = p.buy.src; }
        p.closed = pt;
      } else if (kind === 'edit') {
        const a = parseAmount(fd.get('amount'));
        if (!a) return fail('Enter how many practice dollars, for example 1000.');
        if (d !== p.buy.date) p.buy = await resolvePoint(st, p.symbol, d);
        p.amount = a;
      }
      if (st.isCurrent()) commit();
    } catch (err) { fail(err.message || 'That did not work.'); }
  });
}

// ---------- backup ----------
function setupBackup(st) {
  const el = st.el, msg = el.querySelector('#pf-backup-msg'), file = el.querySelector('#pf-import-file'), confirmBox = el.querySelector('#pf-import-confirm');
  const say = (t, cls = '') => { msg.textContent = t; msg.className = `form-msg ${cls}`; };
  let pending = null;
  const apply = (pf, dropped) => {
    st.pf = pf; st.open = null; pending = null; confirmBox.hidden = true;
    const saved = savePortfolio(st.pf);
    ensureData(st, pf.positions.map((p) => p.symbol)).then(() => { if (st.isCurrent()) { drawAll(st); refreshLive(st); } });
    say(`Imported ${pf.positions.length} position${pf.positions.length === 1 ? '' : 's'}.${dropped ? ` ${dropped} entr${dropped === 1 ? 'y was' : 'ies were'} skipped because they were incomplete.` : ''}${saved ? '' : ' Your browser did not allow saving them.'}`, saved ? 'good' : 'bad');
  };
  el.querySelector('#pf-export').addEventListener('click', () => {
    const url = URL.createObjectURL(new Blob([exportJson(st.pf)], { type: 'application/json' }));
    const a = document.createElement('a'); a.href = url; a.download = `trend-radar-investments-${st.today}.json`;
    document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
    say(`Saved a backup file with ${st.pf.positions.length} position${st.pf.positions.length === 1 ? '' : 's'}.`, 'good');
  });
  el.querySelector('#pf-import').addEventListener('click', () => file.click());
  file.addEventListener('change', async () => {
    const f = file.files && file.files[0]; file.value = '';
    if (!f) return;
    try {
      if (f.size > 2_000_000) throw new Error('This file is too large to be a Trend Radar backup.');
      const { pf, dropped } = importJson(await f.text());
      if (!st.pf.positions.length) { apply(pf, dropped); return; }
      pending = { pf, dropped };
      confirmBox.querySelector('p').textContent = `Replace your ${st.pf.positions.length} current position${st.pf.positions.length === 1 ? '' : 's'} with the ${pf.positions.length} in this file? The current ones will be lost.`;
      confirmBox.hidden = false; say('');
      confirmBox.querySelector('#pf-import-yes').focus();
    } catch (err) { say(err.message || 'Could not read this file.', 'bad'); }
  });
  el.querySelector('#pf-import-yes').addEventListener('click', () => { if (pending) apply(pending.pf, pending.dropped); });
  el.querySelector('#pf-import-no').addEventListener('click', () => { pending = null; confirmBox.hidden = true; });
}

// ---------- live ----------
async function refreshLive(st) {
  if (!live.hasKey() || st.dead) return;
  const syms = [...new Set(st.pf.positions.filter((p) => !p.closed && st.bars.get(p.symbol)).map((p) => p.symbol))];
  if (!syms.length) return;
  let q;
  try { q = await live.quotes([...syms, SPY]); } catch { return; }
  if (st.dead || !st.isCurrent()) return;
  st.quotes = new Map([...q].filter(([, v]) => v && isNum(v.price) && v.price > 0));
  if (!st.open) drawAll(st); // an open inline form is not disturbed
}

export async function render(el, { query, core, isCurrent }) {
  const st = { el, core, isCurrent, pf: loadPortfolio(), bars: new Map(), quotes: new Map(), stats: new Map(), open: null, charts: { totals: [], open: [] }, evals: [], today: todayStr(), dead: false };
  current = st;
  await ensureData(st, st.pf.positions.map((p) => p.symbol));
  const want = (query.get('add') || '').trim().toUpperCase();
  const prefill = core.universe.find((u) => u.symbol.toUpperCase() === want)?.symbol || '';

  el.innerHTML = `
  <header class="page-head"><div>
    <h1>My investments</h1>
    <p class="muted">A practice ${term('portfolio', 'portfolio')}, also called ${term('paper-trading', 'paper trading')}: pretend to invest, then watch what happens over time, always next to the ${term('sp-500', 'S&P 500')}. No real money is involved.</p>
  </div></header>
  <section id="pf-totals"></section>
  ${formHtml(st, prefill)}
  <section id="pf-open"></section>
  <section id="pf-closed"></section>
  <section class="card" id="pf-backup">
    <h2>Backup</h2>
    <p class="muted">Your practice positions are saved <strong>only in this browser on this device</strong>. They are not in an account, so another phone or computer will not show them, and clearing the browser's data removes them. Export a backup file to keep them or to move them.</p>
    <div class="inv-form"><button type="button" class="btn ghost" id="pf-export">Export backup file</button><button type="button" class="btn ghost" id="pf-import">Import backup file</button>
      <input type="file" id="pf-import-file" accept="application/json,.json" hidden aria-label="Backup file to import"></div>
    <div class="inv-inline" id="pf-import-confirm" hidden><p></p><div class="inv-form"><button type="button" class="btn" id="pf-import-yes">Replace</button><button type="button" class="btn ghost" id="pf-import-no">Cancel</button></div></div>
    <p id="pf-backup-msg" class="form-msg" role="status"></p>
  </section>
  <section class="card note-card">
    <h2>How the numbers are worked out</h2>
    <ul class="plain small muted">
      <li>The buy price is the closing price of the start day (the next trading day if the market was closed). A start date after the newest data uses the latest closing price, or the live price when a Finnhub key is saved in <a href="#/settings">Settings</a>.</li>
      <li>Prices are adjusted for ${term('stock-split', 'splits')} and ${term('dividend', 'dividends')}: results include dividends as if they were reinvested, and old prices look lower than what was quoted back then.</li>
      <li>No fees, taxes or ${term('spread', 'spreads')} are counted, and fractional shares are allowed. Real investing costs a little more.</li>
      <li>Putting most of your money into one stock is riskier than it looks on a good day: see ${term('diversification')}.</li>
      <li><strong>Educational tool, not financial advice.</strong> Past results do not tell you what happens next.</li>
    </ul>
  </section>`;

  drawAll(st);
  setupForm(st);
  setupActions(st);
  setupBackup(st);
  if (prefill) el.querySelector('#pf-msg').textContent = `Ready to add ${prefill}: choose an amount and a start date, then press Add.`;
  else if (want) { const m = el.querySelector('#pf-msg'); m.textContent = `"${want}" is not in Trend Radar's list (S&P 500 stocks and the main ETFs).`; m.className = 'form-msg bad'; }

  refreshLive(st);
  const timer = setInterval(() => { if (approxMarketStatus().isOpen && !document.hidden) refreshLive(st); }, 60_000);
  return () => { st.dead = true; clearInterval(timer); killCharts(st, 'totals'); killCharts(st, 'open'); if (current === st) current = null; };
}

// Charts need the page to be in the document (they size themselves to their box).
export function mounted(page) {
  if (!current || current.el !== page) return;
  chartTotals(current); chartOpen(current);
}
