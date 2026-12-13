// Stock page: header, candlestick chart with indicators + signal markers, plain-English summary, signal stats, news.
import { esc, fmtPrice, fmtPct, pctHtml, isNum, fmtDate, fmtVol, dateToTs, easternNow, approxMarketStatus } from '../util.js';
import { loadStock } from '../data.js';
import { sma, rsi, macd, bollinger } from '../indicators.js';
import { SIGNALS, signalMeta, chipHtml, HORIZONS, stockVerdict } from '../signals.js';
import { trendBadge, newsHtml } from './overview.js';
import { inWatchlist, toggleWatch, onStoreChange } from '../store.js';
import * as live from '../live.js';
import { term } from '../terms.js';
import { getEarnings, nextOf, earningsBadgeHtml, isSoon, whenText, hourText, todayEt, NO_EARNINGS_HINT } from '../earnings.js';

const RANGES = [['3M', 63], ['6M', 126], ['1Y', 252], ['3Y', 756], ['5Y', 1260], ['All', 0]];
const MAJOR = ['golden_cross', 'death_cross', 'cross_above_200', 'cross_below_200'];
const cssVar = (n) => getComputedStyle(document.documentElement).getPropertyValue(n).trim();

function notFound(el, sym) {
  el.innerHTML = `<div class="card empty-state"><h1>No data for "${esc(sym)}"</h1><p>Trend Radar covers the current S&amp;P 500 companies and the main index and sector ETFs. Use the search box at the top to find a symbol.</p><p><a class="btn" href="#/scanner">Open the scanner</a></p></div>`;
}

function describe(sym, a, row) {
  const L = a.c.length - 1, c = a.c[L], s50 = a.sma50[L], s200 = a.sma200[L], r = a.rsi[L];
  const items = [];
  const add = (tone, html) => items.push(`<li class="${tone}"><span class="bullet" aria-hidden="true">${tone === 'pos' ? '▲' : tone === 'neg' ? '▼' : '•'}</span><span>${html}</span></li>`);
  const trend = isNum(s50) && isNum(s200) ? (c > s50 && s50 > s200 ? 'up' : c < s50 && s50 < s200 ? 'down' : 'mixed') : null;
  if (trend === 'up') add('pos', `<b>${term('uptrend', 'Uptrend')}.</b> The price ($${fmtPrice(c)}) is above its ${term('50-day-average', '50-day average')} ($${fmtPrice(s50)}), which is above its ${term('200-day-average', '200-day average')} ($${fmtPrice(s200)}). Both the short and the long term point up.`);
  else if (trend === 'down') add('neg', `<b>${term('downtrend', 'Downtrend')}.</b> The price ($${fmtPrice(c)}) is below its ${term('50-day-average', '50-day average')} ($${fmtPrice(s50)}), which is below its ${term('200-day-average', '200-day average')} ($${fmtPrice(s200)}). Both the short and the long term point down.`);
  else if (trend === 'mixed') {
    const longUp = c > s200;
    add('neu', `<b>${term('mixed-trend', 'Mixed trend')}.</b> The price ($${fmtPrice(c)}) is ${c > s50 ? 'above' : 'below'} its ${term('50-day-average', '50-day average')} ($${fmtPrice(s50)}) and ${longUp ? 'above' : 'below'} its ${term('200-day-average', '200-day average')} ($${fmtPrice(s200)}). ${longUp ? 'The long-term picture is still positive, but the short-term picture is not lined up with it.' : 'The long-term picture is negative; any recent strength has not yet repaired it.'}`);
  } else add('neu', '<b>Not enough history</b> to judge the long-term trend yet (needs 200 trading days).');
  if (isNum(s50)) {
    const d50 = (c / s50 - 1) * 100;
    if (d50 > 15) add('neu', `The price is ${d50.toFixed(0)}% above its 50-day average. That is stretched: after running this far ahead, prices often pause or dip back toward the average.`);
    else if (d50 < -15) add('neu', `The price is ${Math.abs(d50).toFixed(0)}% below its 50-day average: a steep, fast drop. Sharp drops can bounce, but they can also keep going.`);
    else if (isNum(s200)) add('neu', `Distance from its averages: ${fmtPct(d50, 1)} vs the 50-day and ${fmtPct((c / s200 - 1) * 100, 1)} vs the 200-day. Nothing extreme.`);
  }
  if (isNum(r)) {
    if (r >= 70) add('neu', `<b>${term('rsi', 'RSI')} is ${r.toFixed(0)} (${term('overbought')}).</b> The stock has risen quickly. In strong uptrends this is common, but the odds of a short pause are higher.`);
    else if (r <= 30) add('neu', `<b>${term('rsi', 'RSI')} is ${r.toFixed(0)} (${term('oversold')}).</b> The stock has fallen quickly. A bounce is possible, but in a downtrend oversold can stay oversold.`);
    else add('neu', `${term('rsi', 'RSI')} is ${r.toFixed(0)}: ${r >= 55 ? 'healthy momentum, not overheated' : r <= 45 ? 'soft momentum, not yet oversold' : 'neutral'}.`);
  }
  if (a.c.length > 252) {
    let hi = -Infinity; for (let i = L - 252; i < L; i++) hi = Math.max(hi, a.c[i]);
    const d = (c / hi - 1) * 100;
    if (d >= 0) add('pos', `It just closed at a <b>new ${term('52-week-high', '1-year high')}</b>. Strong stocks tend to stay strong, though chasing a spike is risky.`);
    else if (d > -5) add('pos', `It is only ${Math.abs(d).toFixed(1)}% below its ${term('52-week-high', '1-year high')}.`);
    else if (d < -30) add('neg', `It is ${Math.abs(d).toFixed(0)}% below its ${term('52-week-high', '1-year high')}: a deep decline.`);
    else add('neu', `It is ${Math.abs(d).toFixed(0)}% below its ${term('52-week-high', '1-year high')}.`);
  }
  if (row && isNum(row.score)) add(row.score >= 70 ? 'pos' : row.score <= 30 ? 'neg' : 'neu', `${term('momentum-score', 'Momentum score')} <b>${row.score}/100</b>: over the past 3–12 months it did better than about ${row.score}% of S&amp;P 500 stocks.`);
  if (row && isNum(row.rs3m) && sym !== 'SPY') add(row.rs3m > 1 ? 'pos' : row.rs3m < -1 ? 'neg' : 'neu', `Over the last 3 months it ${row.rs3m >= 0 ? 'beat' : 'lagged'} the S&amp;P 500 by ${Math.abs(row.rs3m).toFixed(1)} percentage points (${term('relative-strength')}).`);
  const recent = a.events.filter((e) => a.idx.has(e.d) && L - a.idx.get(e.d) <= 10).reverse();
  if (recent.length) add('neu', `${term('signal', 'Signals')} in the last two weeks: ${recent.slice(0, 6).map((e) => `${chipHtml(e.s, null, { link: false })} <span class="muted small">${esc(fmtDate(e.d))}</span>`).join(' ')}`);
  else add('neu', 'No signals fired in the last two weeks.');
  return `<ul class="says">${items.join('')}</ul><p class="muted small">This box describes the past and the present in plain words. It is not a forecast and not advice to buy or sell.</p>`;
}

function statsSection(sym, data) {
  const stats = data.stats || {}, base = data.baseline || {};
  const ids = SIGNALS.map((s) => s.id).filter((id) => stats[id]);
  if (!ids.length) return '<p class="muted">No signal has fired on this symbol in the available history.</p>';
  const baseRow = HORIZONS.map(({ h, label }) => `<span>${label}: <b class="num">${fmtPct(base[h]?.avg, 1)}</b> average, higher <b class="num">${isNum(base[h]?.win) ? base[h].win.toFixed(0) + '%' : '–'}</b> of the time</span>`).join('');
  const cards = ids.map((id) => {
    const m = signalMeta(id), s = stats[id];
    const total = (data.events || []).filter((e) => e.s === id).length;
    const v = stockVerdict(sym, id, s, base);
    const n20 = s['20']?.n || 0;
    const few = n20 < 10;
    return `<article class="sig-card ${few ? 'few' : ''}">
      <header><span class="chip ${m.dir}"><span aria-hidden="true">${m.dir === 'bullish' ? '▲' : '▼'}</span> ${esc(m.name)}</span>
        <span class="muted small">${total} time${total === 1 ? '' : 's'} in the history</span>
        <button type="button" class="btn small ghost" data-show-sig="${id}">Show on chart</button></header>
      ${few ? `<p class="warn-badge">⚠ Only ${n20} completed case${n20 === 1 ? '' : 's'}: too few to trust</p>` : ''}
      <p class="verdict v-${v.kind}">${esc(v.text)}</p>
      <details class="stats-details" ${window.matchMedia('(max-width: 700px)').matches ? '' : 'open'}><summary>The numbers</summary><div class="table-wrap"><table class="mini-table stats"><thead><tr><th scope="col">Later</th><th scope="col" class="r">After signal: avg</th><th scope="col" class="r">was higher</th><th scope="col" class="r">Random day: avg</th><th scope="col" class="r">was higher</th><th scope="col" class="r" title="Average return minus the S&P 500's return over the same days">vs S&amp;P 500</th><th scope="col" class="r">Cases</th></tr></thead><tbody>${
        HORIZONS.map(({ h, label }) => { const x = s[h] || {}; const b = base[h] || {};
          return `<tr><th scope="row">${label}</th><td class="r num">${x.n ? pctHtml(x.avg, 1) : '–'}</td><td class="r num">${x.n && isNum(x.win) ? x.win.toFixed(0) + '%' : '–'}</td><td class="r num muted">${fmtPct(b.avg, 1)}</td><td class="r num muted">${isNum(b.win) ? b.win.toFixed(0) + '%' : '–'}</td><td class="r num">${x.n && isNum(x.xs) ? fmtPct(x.xs, 1) : '–'}</td><td class="r num">${x.n ?? 0}</td></tr>`; }).join('')
      }</tbody></table></div></details></article>`;
  }).join('');
  return `<p class="baseline-line"><b>${term('baseline', 'Baseline')}, buying ${esc(sym)} on any random day:</b> ${baseRow}</p><p class="muted small">A signal is only interesting if it clearly beats this baseline, and only if it happened often enough to mean something.</p><p class="muted small term-key"><span>In the tables:</span> ${term('horizon', 'Later')} ${term('average-return', 'avg')} ${term('win-rate', 'was higher')} ${term('excess-return', 'vs S&P 500')} ${term('sample-size', 'Cases')} ${term('edge')}</p><div class="sig-cards">${cards}</div>`;
}

function recentEvents(data) {
  const ev = (data.events || []).slice(-12).reverse();
  if (!ev.length) return '';
  const r = (v) => (isNum(v) ? pctHtml(v, 1) : '<span class="muted" title="Not enough time has passed yet">…</span>');
  return `<h3 class="h-sub">Latest signal events</h3><div class="table-wrap"><table class="mini-table"><thead><tr><th scope="col">Date</th><th scope="col">Signal</th><th scope="col" class="r">Price</th><th scope="col" class="r">1 week later</th><th scope="col" class="r">1 month later</th><th scope="col" class="r">3 months later</th></tr></thead><tbody>${
    ev.map((e) => `<tr><td class="num">${esc(fmtDate(e.d))}</td><td>${chipHtml(e.s, null, { link: false })}</td><td class="r num">${fmtPrice(e.p)}</td><td class="r num">${r(e.r5)}</td><td class="r num">${r(e.r20)}</td><td class="r num">${r(e.r60)}</td></tr>`).join('')
  }</tbody></table></div>`;
}

let pending = null; // set by render(), consumed by mounted()

export async function render(el, { core, parts, isCurrent }) {
  const sym = (parts[0] || '').toUpperCase();
  pending = null;
  const info = core.info.get(sym);
  let data;
  try { data = await loadStock(sym); } catch { notFound(el, sym || '?'); return; }
  const bars = data.bars || {};
  const n = bars.d?.length || 0;
  if (!n) { notFound(el, sym); return; }
  const row = core.rowBySymbol.get(sym) || null;
  const c = bars.c;
  const a = { c, sma20: sma(c, 20), sma50: sma(c, 50), sma200: sma(c, 200), rsi: rsi(c, 14), macd: macd(c), bb: bollinger(c, 20, 2),
    events: data.events || [], idx: new Map(bars.d.map((d, i) => [d, i])) };
  const L = n - 1;
  const name = data.name || info?.name || sym;
  const isEtf = (data.type || info?.type) === 'etf';
  const chg1d = row?.chg1d ?? (L > 0 ? (c[L] / c[L - 1] - 1) * 100 : null);
  const trend = row?.trend || (isNum(a.sma200[L]) ? (c[L] > a.sma50[L] && a.sma50[L] > a.sma200[L] ? 'up' : c[L] < a.sma50[L] && a.sma50[L] < a.sma200[L] ? 'down' : 'mixed') : null);
  const watched = inWatchlist(sym);
  const evCount = {}; for (const e of a.events) evCount[e.s] = (evCount[e.s] || 0) + 1;
  const defaultRange = n > 252 ? '1Y' : 'All';
  const symQ = encodeURIComponent(sym);

  el.innerHTML = `
  <nav class="crumbs small" aria-label="Breadcrumb"><a href="#/scanner">Scanner</a> <span aria-hidden="true">›</span> ${esc(sym)}</nav>
  <header class="stock-head">
    <div class="sh-title">
      <h1><span class="sh-sym">${esc(sym)}</span> <span class="sh-name">${esc(name)}</span></h1>
      <p class="muted">${isEtf ? `${term('etf', 'ETF')} (a fund that holds many stocks)` : esc([data.sector || info?.sector, data.industry || info?.industry].filter(Boolean).join(' · '))} <span id="earn-slot"></span></p>
    </div>
    <div class="sh-actions" role="group" aria-label="Actions for ${esc(sym)}">
      <button type="button" class="btn star-btn ${watched ? 'on' : ''}" id="star" aria-pressed="${watched}"><span aria-hidden="true">${watched ? '★' : '☆'}</span> <span id="star-text">${watched ? 'In watchlist' : 'Add to watchlist'}</span></button>
      <a class="btn ghost" id="act-alert" href="#/alerts?add=${symQ}">Set alert</a>
      <a class="btn ghost" id="act-portfolio" href="#/portfolio?add=${symQ}">Add to My investments</a>
      <a class="btn ghost" id="act-compare" href="#/compare?s=${symQ},${sym === 'SPY' ? 'QQQ' : 'SPY'}">Compare</a>
      <a class="btn ghost" id="act-whatif" href="#/whatif?s=${symQ}">What if I'd invested</a>
    </div>
    <div class="sh-price">
      <span class="price num" id="px">${fmtPrice(c[L])}</span>
      <span id="px-chg" class="big-chg">${pctHtml(chg1d)}</span>
      <span class="live-tag" id="px-live" hidden>live</span>
      <span class="muted small" id="px-note">Close on ${esc(fmtDate(bars.d[L]))}</span>
    </div>
    <dl class="sh-stats">
      ${[['1 week', row?.chg5d], ['1 month', row?.chg1m], ['3 months', row?.chg3m], ['1 year', row?.chg1y], [term('ytd', 'This year'), row?.ytd]].map(([l, v]) => `<div><dt>${l}</dt><dd class="num">${pctHtml(v, 1)}</dd></div>`).join('')}
      <div><dt>${term('trend', 'Trend')}</dt><dd>${trendBadge(trend)}</dd></div>
      <div title="Momentum score 0–100: how this stock's 3-, 6- and 12-month performance ranks among S&P 500 stocks"><dt>${term('momentum-score', 'Score')}</dt><dd class="num">${isNum(row?.score) ? `${row.score}<span class="muted">/100</span>` : '<span class="muted">–</span>'}</dd></div>
      <div title="RSI(14): below 30 oversold, above 70 overbought"><dt>${term('rsi', 'RSI')}</dt><dd class="num">${isNum(a.rsi[L]) ? a.rsi[L].toFixed(0) : '–'}</dd></div>
    </dl>
  </header>

  <section class="card chart-card" aria-label="Price chart">
    <div class="chart-tools">
      <div class="seg" role="group" aria-label="Time range">${RANGES.map(([l]) => `<button type="button" data-range="${l}" aria-pressed="${l === defaultRange}">${l}</button>`).join('')}</div>
      <div class="toggles" role="group" aria-label="Chart overlays">
        <label class="tog"><input type="checkbox" data-ov="sma20"><i class="key k-sma20"></i>20-day avg</label>
        <label class="tog"><input type="checkbox" data-ov="sma50" checked><i class="key k-sma50"></i>50-day avg</label>
        <label class="tog"><input type="checkbox" data-ov="sma200" checked><i class="key k-sma200"></i>200-day avg</label>
        <label class="tog"><input type="checkbox" data-ov="bb"><i class="key k-bb"></i>Bollinger bands</label>
      </div>
      <label class="field inline"><span>Signal arrows</span>
        <select id="marker-set"><option value="major">Major trend signals</option><option value="all">All signals</option><option value="none">None</option>
          <optgroup label="One signal">${SIGNALS.filter((s) => evCount[s.id]).map((s) => `<option value="${s.id}">${esc(s.name)} (${evCount[s.id]})</option>`).join('')}</optgroup></select></label>
    </div>
    <div class="chart-wrap">
      <div class="chart-legend" id="legend" aria-hidden="true"></div>
      <div class="pane-label" id="lbl-rsi">RSI (14) <span class="muted">· above 70 overbought, below 30 oversold</span></div><div class="pane-label" id="lbl-macd">MACD (12, 26, 9) <span class="muted">· <i class="key k-sma50"></i>MACD <i class="key k-sma20"></i>signal</span></div>
      <div id="chart" class="chart" role="img" aria-label="Candlestick price chart of ${esc(sym)} with volume, moving averages, RSI and MACD. The same information is summarised in the text sections below."></div>
      <div class="chart-tip" id="ev-tip" hidden></div>
    </div>
    <p class="muted small chart-help">${term('candlestick', 'Candles')}: <span class="chg up">▲ teal = closed higher</span>, <span class="chg down">▼ red = closed lower</span> than the day opened. Bars at the bottom of the price pane show trading ${term('volume')}. Arrows mark signals: ▲ below a candle is ${term('bullish')}, ▼ above is ${term('bearish')}. Hover or tap an arrow to see what happened next. Drag to move, scroll to zoom. The coloured lines are ${term('moving-average', 'moving averages')} (and ${term('bollinger-bands', 'Bollinger bands')} if switched on); the two panes under the price show ${term('rsi', 'RSI')} and ${term('macd', 'MACD')}.</p>
  </section>

  <div class="grid cols-2 uneven">
    <section class="card" aria-labelledby="h-says"><h2 id="h-says">What the chart says now</h2>${describe(sym, a, row)}<p class="muted small" id="earn-hint" hidden></p></section>
    <section class="card" aria-labelledby="h-cnews"><div class="card-head"><h2 id="h-cnews">News, last 7 days</h2><span class="muted small" id="cnews-src"></span></div>
      <div id="cnews">${live.hasKey() ? '<div class="skeleton sk-line"></div><div class="skeleton sk-line"></div><div class="skeleton sk-line"></div>' : `<p class="muted">Add a free Finnhub key in <a href="#/settings">Settings</a> to see a live price and recent news for ${esc(sym)}.</p><p class="muted small">Tip: before acting on any signal, check whether news (earnings, a forecast, a lawsuit) explains the move.</p>`}</div></section>
  </div>

  <section class="card" aria-labelledby="h-stats">
    <h2 id="h-stats">Signals on this stock: did they work before?</h2>
    <p class="muted">For every signal that has fired on ${esc(sym)}, this compares what happened afterwards with simply buying on a random day (a ${term('backtest')}). History starts ${esc(fmtDate(bars.d[0]))}.</p>
    ${statsSection(sym, data)}
    ${recentEvents(data)}
  </section>`;

  pending = { el, sym, data, a, bars, row, defaultRange, isCurrent, cleanups: [] };
  const p = pending;
  el.querySelector('#star').addEventListener('click', () => toggleWatch(sym));
  p.cleanups.push(onStoreChange((w) => {
    if (w !== 'watchlist') return;
    const on = inWatchlist(sym), b = el.querySelector('#star');
    b.classList.toggle('on', on); b.setAttribute('aria-pressed', String(on));
    b.firstElementChild.textContent = on ? '★' : '☆'; el.querySelector('#star-text').textContent = on ? 'In watchlist' : 'Add to watchlist';
  }));
  // Earnings: a badge in the header and, when the report is close, a sentence in the summary box. Filled in when the
  // calendar arrives (it never blocks the page). Funds do not report earnings.
  if (!isEtf) getEarnings().then((earn) => {
    if (!isCurrent()) return;
    if (!earn.source) { const h = el.querySelector('#earn-hint'); h.innerHTML = NO_EARNINGS_HINT; h.hidden = false; return; }
    const today = todayEt(), it = nextOf(earn, sym, today);
    el.querySelector('#earn-slot').innerHTML = earningsBadgeHtml(it, today);
    if (it && isSoon(it, today)) {
      const hour = hourText(it, true);
      el.querySelector('.says')?.insertAdjacentHTML('afterbegin', `<li class="neu earn-says"><span class="bullet" aria-hidden="true">!</span><span><b>${term('earnings', 'Earnings')} ${esc(whenText(it, today))}</b> (${esc(fmtDate(it.date))}${hour ? `, ${esc(hour)}` : ''}). Big moves in either direction are common around earnings, and they can override everything the chart says. Signals that fire just before a report are less reliable.</span></li>`);
    }
  });
  return () => p.cleanups.forEach((f) => { try { f(); } catch (e) { console.error(e); } });
}

export function mounted(page) {
  const p = pending; pending = null;
  if (!p || p.el !== page) return;
  const { el, sym, a, bars, isCurrent, cleanups } = p;
  const LC = window.LightweightCharts;
  const box = el.querySelector('#chart');
  if (!LC) { box.innerHTML = '<p class="muted pad">The chart library could not be loaded.</p>'; return; }
  const n = bars.d.length, L = n - 1;
  const ts = bars.d.map(dateToTs);
  const tIndex = new Map(ts.map((t, i) => [t, i]));
  const colors = () => ({ up: cssVar('--up'), down: cssVar('--down'), text: cssVar('--text-2'), grid: cssVar('--grid'), border: cssVar('--border-strong'),
    sma20: cssVar('--line-a'), sma50: cssVar('--line-b'), sma200: cssVar('--line-c'), bb: cssVar('--line-muted'), volUp: cssVar('--vol-up'), volDown: cssVar('--vol-down') });
  let col = colors();
  const phone = window.matchMedia('(max-width: 700px)').matches;
  box.style.height = `${phone ? 470 : 620}px`;

  const chartOpts = () => ({
    layout: { background: { type: 'solid', color: 'transparent' }, textColor: col.text, fontFamily: getComputedStyle(document.body).fontFamily, fontSize: 11, panes: { separatorColor: col.border, enableResize: false }, attributionLogo: true },
    grid: { vertLines: { color: col.grid }, horzLines: { color: col.grid } },
    rightPriceScale: { borderColor: col.border }, timeScale: { borderColor: col.border, rightOffset: 4, minBarSpacing: 0.4 },
    crosshair: { mode: LC.CrosshairMode.Normal },
    localization: { locale: 'en-US' },
  });
  const chart = LC.createChart(box, { autoSize: true, ...chartOpts() });
  cleanups.push(() => chart.remove());

  const line = (color, pane = 0, w = 2, extra = {}) => chart.addSeries(LC.LineSeries, { color, lineWidth: w, priceLineVisible: false, lastValueVisible: false, crosshairMarkerVisible: false, ...extra }, pane);
  const pts = (arr) => { const out = []; for (let i = 0; i < n; i++) if (isNum(arr[i])) out.push({ time: ts[i], value: arr[i] }); return out; };

  const vol = chart.addSeries(LC.HistogramSeries, { priceFormat: { type: 'volume' }, priceScaleId: 'vol', lastValueVisible: false, priceLineVisible: false }, 0);
  vol.priceScale().applyOptions({ scaleMargins: { top: 0.84, bottom: 0 } });
  const volData = () => ts.map((t, i) => ({ time: t, value: bars.v[i], color: bars.c[i] >= bars.o[i] ? col.volUp : col.volDown }));
  vol.setData(volData());
  const bbU = line(col.bb, 0, 1), bbL = line(col.bb, 0, 1);
  const s20 = line(col.sma20), s50 = line(col.sma50), s200 = line(col.sma200);
  s20.setData(pts(a.sma20)); s50.setData(pts(a.sma50)); s200.setData(pts(a.sma200)); bbU.setData(pts(a.bb.upper)); bbL.setData(pts(a.bb.lower));
  const candle = chart.addSeries(LC.CandlestickSeries, { upColor: col.up, downColor: col.down, wickUpColor: col.up, wickDownColor: col.down, borderVisible: false }, 0);
  candle.setData(ts.map((t, i) => ({ time: t, open: bars.o[i], high: bars.h[i], low: bars.l[i], close: bars.c[i] })));
  candle.priceScale().applyOptions({ scaleMargins: { top: 0.1, bottom: 0.2 } });

  const fixed = { autoscaleInfoProvider: () => ({ priceRange: { minValue: 0, maxValue: 100 } }) };
  const rsiS = line(col.sma50, 1, 2, { ...fixed, lastValueVisible: true, priceFormat: { type: 'price', precision: 0, minMove: 1 } });
  rsiS.setData(pts(a.rsi));
  const pl = (price) => rsiS.createPriceLine({ price, color: col.text, lineWidth: 1, lineStyle: LC.LineStyle.Dotted, axisLabelVisible: true, title: '' });
  pl(70); pl(30);
  const macdH = chart.addSeries(LC.HistogramSeries, { priceLineVisible: false, lastValueVisible: false }, 2);
  const histData = () => { const out = []; for (let i = 0; i < n; i++) if (isNum(a.macd.hist[i])) out.push({ time: ts[i], value: a.macd.hist[i], color: a.macd.hist[i] >= 0 ? col.volUp : col.volDown }); return out; };
  macdH.setData(histData());
  const macdL = line(col.sma50, 2), macdS = line(col.sma20, 2);
  macdL.setData(pts(a.macd.line)); macdS.setData(pts(a.macd.signal));
  const MAIN_STRETCH = phone ? 3 : 4;
  const layoutPanes = () => {
    const panes = chart.panes();
    if (panes.length >= 3) { panes[0].setStretchFactor(MAIN_STRETCH); panes[1].setStretchFactor(1); panes[2].setStretchFactor(1); }
    const total = box.clientHeight - 28; // minus the time axis
    const unit = total / (MAIN_STRETCH + 2);
    el.querySelector('#lbl-rsi').style.top = `${Math.max(0, unit * MAIN_STRETCH + 4)}px`;
    el.querySelector('#lbl-macd').style.top = `${Math.max(0, unit * (MAIN_STRETCH + 1) + 4)}px`;
  };
  layoutPanes();

  // overlays
  const ov = { sma20: [s20], sma50: [s50], sma200: [s200], bb: [bbU, bbL] };
  const syncOv = () => el.querySelectorAll('[data-ov]').forEach((cb) => ov[cb.dataset.ov].forEach((s) => s.applyOptions({ visible: cb.checked })));
  syncOv();
  el.querySelector('.toggles').addEventListener('change', syncOv);

  // ranges
  const setRange = (label) => {
    const count = RANGES.find((r) => r[0] === label)?.[1] ?? 0;
    el.querySelectorAll('[data-range]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.range === label)));
    if (!count || count >= n) chart.timeScale().fitContent();
    else chart.timeScale().setVisibleLogicalRange({ from: n - count - 0.5, to: n + 3 });
  };
  el.querySelector('.chart-tools .seg').addEventListener('click', (e) => { const b = e.target.closest('[data-range]'); if (b) setRange(b.dataset.range); });
  setRange(p.defaultRange);

  // markers
  const markerApi = LC.createSeriesMarkers(candle, []);
  let shown = new Map(); // ts -> [events]
  const setMarkers = (mode) => {
    const want = mode === 'none' ? [] : mode === 'all' ? null : mode === 'major' ? MAJOR : [mode];
    const evs = a.events.filter((e) => (!want || want.includes(e.s)) && a.idx.has(e.d));
    shown = new Map();
    for (const e of evs) { const t = dateToTs(e.d); if (!shown.has(t)) shown.set(t, []); shown.get(t).push(e); }
    const markers = [];
    for (const [t, list] of [...shown].sort((x, y) => x[0] - y[0])) {
      for (const dir of ['bullish', 'bearish']) {
        if (!list.some((e) => signalMeta(e.s).dir === dir)) continue;
        markers.push(dir === 'bullish' ? { time: t, position: 'belowBar', shape: 'arrowUp', color: col.up, size: 1.2 } : { time: t, position: 'aboveBar', shape: 'arrowDown', color: col.down, size: 1.2 });
      }
    }
    markerApi.setMarkers(markers);
  };
  const markerSel = el.querySelector('#marker-set');
  markerSel.addEventListener('change', () => setMarkers(markerSel.value));
  setMarkers('major');
  el.addEventListener('click', (e) => {
    const b = e.target.closest('[data-show-sig]'); if (!b) return;
    markerSel.value = b.dataset.showSig; setMarkers(markerSel.value); setRange('All');
    el.querySelector('.chart-card').scrollIntoView({ behavior: 'smooth', block: 'start' });
  });

  // legend + event tooltip
  const legend = el.querySelector('#legend'), tip = el.querySelector('#ev-tip');
  let liveBar = null;
  const drawLegend = (i) => {
    const isLive = liveBar && i === 'live';
    if (i === 'live' && !liveBar) i = L;
    const o = isLive ? liveBar.open : bars.o[i], h = isLive ? liveBar.high : bars.h[i], l = isLive ? liveBar.low : bars.l[i], cl = isLive ? liveBar.close : bars.c[i];
    const prev = isLive ? (liveBar.isNew ? bars.c[L] : bars.c[L - 1]) : bars.c[i - 1];
    const ii = isLive ? L : i;
    const on = (k) => el.querySelector(`[data-ov="${k}"]`).checked;
    legend.innerHTML = `<span class="lg-date">${isLive ? 'Live (provisional)' : esc(fmtDate(bars.d[i]))}</span><span>O <b>${fmtPrice(o)}</b></span><span>H <b>${fmtPrice(h)}</b></span><span>L <b>${fmtPrice(l)}</b></span><span>C <b>${fmtPrice(cl)}</b></span>${isNum(prev) ? pctHtml((cl / prev - 1) * 100) : ''}${isLive ? '' : `<span>Vol <b>${fmtVol(bars.v[i])}</b></span>`}`
      + (on('sma20') && isNum(a.sma20[ii]) ? `<span><i class="key k-sma20"></i>20d ${fmtPrice(a.sma20[ii])}</span>` : '')
      + (on('sma50') && isNum(a.sma50[ii]) ? `<span><i class="key k-sma50"></i>50d ${fmtPrice(a.sma50[ii])}</span>` : '')
      + (on('sma200') && isNum(a.sma200[ii]) ? `<span><i class="key k-sma200"></i>200d ${fmtPrice(a.sma200[ii])}</span>` : '');
  };
  drawLegend(L);
  el.querySelector('.toggles').addEventListener('change', () => drawLegend(liveBar ? 'live' : L));
  const after = (v) => (isNum(v) ? fmtPct(v, 1) : 'not yet known');
  chart.subscribeCrosshairMove((param) => {
    const i = param && param.time !== undefined ? tIndex.get(param.time) : undefined;
    if (i === undefined) { drawLegend(liveBar ? 'live' : L); tip.hidden = true; return; }
    drawLegend(liveBar && !liveBar.isNew && i === L ? 'live' : i);
    const evs = shown.get(param.time);
    if (!evs || !param.point) { tip.hidden = true; return; }
    tip.innerHTML = `<div class="tip-date">${esc(fmtDate(bars.d[i]))}</div>` + evs.map((e) => {
      const m = signalMeta(e.s);
      return `<div class="tip-ev"><span class="chip ${m.dir}"><span aria-hidden="true">${m.dir === 'bullish' ? '▲' : '▼'}</span> ${esc(m.name)}</span><div class="tip-row">at $${fmtPrice(e.p)}. What happened next:</div><div class="tip-row">1 week <b>${after(e.r5)}</b> · 1 month <b>${after(e.r20)}</b> · 3 months <b>${after(e.r60)}</b></div></div>`;
    }).join('');
    tip.hidden = false;
    const w = tip.offsetWidth, bw = box.clientWidth;
    tip.style.left = `${Math.max(4, Math.min(bw - w - 4, param.point.x + 14 + w > bw ? param.point.x - w - 14 : param.point.x + 14))}px`;
    tip.style.top = '34px';
  });

  // theme changes
  cleanups.push(onStoreChange((w) => {
    if (w !== 'theme') return;
    col = colors(); chart.applyOptions(chartOpts());
    candle.applyOptions({ upColor: col.up, downColor: col.down, wickUpColor: col.up, wickDownColor: col.down });
    s20.applyOptions({ color: col.sma20 }); s50.applyOptions({ color: col.sma50 }); s200.applyOptions({ color: col.sma200 }); bbU.applyOptions({ color: col.bb }); bbL.applyOptions({ color: col.bb });
    rsiS.applyOptions({ color: col.sma50 }); macdL.applyOptions({ color: col.sma50 }); macdS.applyOptions({ color: col.sma20 });
    vol.setData(volData()); macdH.setData(histData()); setMarkers(markerSel.value);
  }));
  let lastH = 0; const ro = new ResizeObserver(() => { if (box.clientHeight !== lastH) { lastH = box.clientHeight; layoutPanes(); } }); ro.observe(box); cleanups.push(() => ro.disconnect());

  // Test hook: lets the smoke test confirm the chart was really built.
  el.dataset.chartReady = '1';

  // ----- live layer -----
  if (!live.hasKey()) return;
  const lastDate = bars.d[L];
  let prevClose = null;
  const etDate = (unixSec) => easternNow(new Date(unixSec * 1000)).date;
  const paintLive = () => {
    if (!liveBar || !isCurrent()) return;
    candle.update({ time: liveBar.time, open: liveBar.open, high: liveBar.high, low: liveBar.low, close: liveBar.close });
    const ref = isNum(prevClose) ? prevClose : (liveBar.isNew ? bars.c[L] : bars.c[L - 1]);
    el.querySelector('#px').textContent = fmtPrice(liveBar.close);
    el.querySelector('#px-chg').innerHTML = pctHtml((liveBar.close / ref - 1) * 100);
    el.querySelector('#px-live').hidden = false;
    el.querySelector('#px-note').textContent = `Live price${approxMarketStatus().isOpen ? '' : ' (last trade; the market looks closed)'}. The last candle is provisional until the daily update.`;
    drawLegend('live');
  };
  const startBar = (date, o, h, l, cl) => {
    if (date < lastDate) return false;
    const isNew = date > lastDate;
    liveBar = { time: isNew ? dateToTs(date) : ts[L], isNew, open: o, high: h, low: l, close: cl };
    return true;
  };
  live.quote(sym).then((q) => {
    if (!q || !isCurrent()) return;
    prevClose = isNum(q.prevClose) && q.prevClose > 0 ? q.prevClose : null;
    const d = q.t ? etDate(q.t) : null;
    if (d && !liveBar && startBar(d, q.open || q.price, Math.max(q.high || q.price, q.price), Math.min(q.low || q.price, q.price), q.price)) paintLive();
  }).catch(() => {});
  cleanups.push(live.subscribe(sym, (t) => {
    const d = etDate(Math.floor(t.t / 1000));
    if (!liveBar || dateToTs(d) > liveBar.time) { if (!startBar(d, t.price, t.price, t.price, t.price)) return; }
    else { liveBar.close = t.price; liveBar.high = Math.max(liveBar.high, t.price); liveBar.low = Math.min(liveBar.low, t.price); }
    paintLive();
  }));
  live.companyNews(sym, 7).then((items) => {
    if (!isCurrent()) return;
    items.sort((x, y) => (y.datetime || 0) - (x.datetime || 0));
    el.querySelector('#cnews').innerHTML = newsHtml(items, 7); el.querySelector('#cnews-src').textContent = 'via Finnhub';
  }).catch((e) => { if (isCurrent()) el.querySelector('#cnews').innerHTML = `<p class="muted">News could not be loaded. ${esc(e.message || '')}</p>`; });
}
