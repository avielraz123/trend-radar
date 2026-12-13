// Overview page: market status, indices, sectors, breadth, movers, watchlist, signals today, news.
import { esc, fmtPrice, fmtPct, pctHtml, isNum, fmtDate, approxMarketStatus, stockHref, timeAgo, safeUrl, clamp, dirClass } from '../util.js';
import { loadMarket } from '../data.js';
import { sparkline, meter, lineChart } from '../charts.js';
import { SIGNALS, signalMeta, chipHtml } from '../signals.js';
import { getWatchlist, onStoreChange } from '../store.js';
import * as live from '../live.js';
import { term } from '../terms.js';
import { getEarnings, nextOf, earningsBadgeHtml, whenText, hourText, isSoon, todayEt, NO_EARNINGS_HINT } from '../earnings.js';

const PERIODS = [['chg1d', '1D', 'today'], ['chg5d', '1W', 'over the past week'], ['chg1m', '1M', 'over the past month'], ['chg3m', '3M', 'over the past 3 months'], ['ytd', 'YTD', 'since the start of the year']];

function breadthReading(b) {
  const a200 = b.pct_above_200, a50 = b.pct_above_50;
  if (!isNum(a200) || !isNum(a50)) return 'Breadth data is not available.';
  let long;
  if (a200 >= 70) long = 'Most stocks are in long-term uptrends: the market is broadly healthy.';
  else if (a200 >= 55) long = 'More than half of stocks are in long-term uptrends: a reasonably healthy market.';
  else if (a200 >= 45) long = 'The market is split: about half of stocks are in uptrends and half are not.';
  else if (a200 >= 30) long = 'Most stocks are below their long-term average: the market is weak under the surface.';
  else long = 'Very few stocks are in uptrends: broad weakness. Historically, extremes like this happen near major lows, but they can last.';
  let short = '';
  if (a50 - a200 >= 12) short = ' Short-term strength is improving faster than the long-term picture.';
  else if (a200 - a50 >= 12) short = ' In the short term more stocks have been slipping lately.';
  return long + short;
}

function statusHtml(st, approx) {
  const names = { open: 'Market open', regular: 'Market open', pre: 'Pre-market', 'pre-market': 'Pre-market', post: 'After hours', 'post-market': 'After hours', closed: 'Market closed' };
  const open = st.isOpen;
  const label = names[st.session] || (open ? 'Market open' : 'Market closed');
  const note = approx ? `${esc(st.time)} · approximate (clock only, ignores holidays)` : (st.holiday ? `Holiday: ${esc(st.holiday)}` : 'from Finnhub');
  return `<span class="status-pill ${open ? 'open' : 'closed'}"><span class="dot" aria-hidden="true"></span>${label}</span><span class="muted small">${note}</span>`;
}

function indexCard(ix) {
  return `<a class="card index-card" href="${stockHref(ix.symbol)}" data-sym="${esc(ix.symbol)}">
    <div class="ic-top"><span class="ic-name">${esc(ix.name)}</span><span class="ic-sym">${esc(ix.symbol)}</span></div>
    <div class="ic-mid"><span class="ic-price num" data-f="price">${fmtPrice(ix.close)}</span><span data-f="chg">${pctHtml(ix.chg1d)}</span><span class="live-tag" data-f="live" hidden>live</span></div>
    ${sparkline(ix.spark, { w: 240, h: 44, label: `${ix.name}, last 60 trading days` })}
    <div class="ic-bot small muted"><span>1M ${fmtPct(ix.chg1m, 1)}</span><span>3M ${fmtPct(ix.chg3m, 1)}</span><span>YTD ${fmtPct(ix.ytd, 1)}</span></div>
  </a>`;
}

function sectorBars(sectors, key, liveMap) {
  const rows = sectors.map((s) => ({ ...s, v: key === 'chg1d' && liveMap?.get(s.etf) ? liveMap.get(s.etf).changePct : s[key] }))
    .sort((a, b) => (b.v ?? -1e9) - (a.v ?? -1e9));
  const max = Math.max(0.5, ...rows.map((r) => Math.abs(r.v || 0)));
  return rows.map((r) => {
    const w = isNum(r.v) ? clamp(Math.abs(r.v) / max * 50, 0.6, 50) : 0;
    const c = dirClass(r.v);
    const tip = `${r.sector} (${r.etf}): ${fmtPct(r.v)}. ${r.stocks ?? '–'} stocks, ${isNum(r.pct_above_50) ? r.pct_above_50.toFixed(0) + '% above their 50-day average' : ''}`;
    return `<a class="sector-row" href="#/scanner?sector=${encodeURIComponent(r.sector)}" title="${esc(tip)}">
      <span class="sr-name">${esc(r.sector)} <span class="muted">${esc(r.etf)}</span></span>
      <span class="sr-bar"><span class="sr-zero"></span><span class="sr-fill ${c}" style="${c === 'down' ? `right:50%` : `left:50%`};width:${w}%"></span></span>
      <span class="sr-val num">${pctHtml(r.v)}</span>
    </a>`;
  }).join('');
}

function moversTable(list, mode) {
  if (!list || !list.length) return '<p class="muted">No data.</p>';
  return `<table class="mini-table"><thead><tr><th scope="col">Symbol</th><th scope="col" class="hide-xs">Name</th><th scope="col" class="r">Price</th><th scope="col" class="r">1D</th><th scope="col" class="r" title="Today's volume compared with the 20-day average">${term('volume-ratio', 'Volume')}</th></tr></thead><tbody>${
    list.map((m) => `<tr><td><a class="sym" href="${stockHref(m.symbol)}">${esc(m.symbol)}</a></td><td class="hide-xs ellip">${esc(m.name)}</td><td class="r num">${fmtPrice(m.close)}</td><td class="r num">${pctHtml(m.chg1d)}</td><td class="r num ${mode === 'volume' ? 'strong' : ''}">${isNum(m.vol_ratio) ? m.vol_ratio.toFixed(1) + '×' : '–'}</td></tr>`).join('')
  }</tbody></table>`;
}

function watchlistHtml(core) {
  const w = getWatchlist();
  if (!w.length) return `<p class="muted">Your watchlist is empty. Open any stock and press the ☆ star to follow it here.</p>`;
  return `<div class="table-wrap"><table class="mini-table"><thead><tr><th scope="col">Symbol</th><th scope="col" class="hide-xs">Name</th><th scope="col" class="r">Price</th><th scope="col" class="r">1D</th><th scope="col" class="r hide-xs">1M</th><th scope="col">${term('trend', 'Trend')}</th><th scope="col" class="hide-xs">${term('signal', 'Signals')}</th></tr></thead><tbody>${
    w.map((sym) => {
      const r = core.rowBySymbol.get(sym);
      if (!r) return `<tr><td><span class="sym">${esc(sym)}</span></td><td colspan="6" class="muted">not in the current data</td></tr>`;
      return `<tr data-sym="${esc(sym)}"><td><a class="sym" href="${stockHref(sym)}">${esc(sym)}</a></td><td class="hide-xs ellip">${esc(r.name)}</td><td class="r num"><span data-f="price">${fmtPrice(r.close)}</span><span class="live-tag" data-f="live" hidden>live</span></td><td class="r num" data-f="chg">${pctHtml(r.chg1d)}</td><td class="r num hide-xs">${pctHtml(r.chg1m, 1)}</td><td>${trendBadge(r.trend)}</td><td class="hide-xs chips">${r.signals.slice(0, 3).map((s) => chipHtml(s.id, s.days_ago)).join('') || '<span class="muted">–</span>'}</td></tr>`;
    }).join('')
  }</tbody></table></div>`;
}

export function trendBadge(t) {
  const m = { up: ['▲', 'Uptrend', 'Price is above its 50-day average, which is above the 200-day average'], down: ['▼', 'Downtrend', 'Price is below its 50-day average, which is below the 200-day average'], mixed: ['◆', 'Mixed', 'No clear trend: the price and its averages are not lined up'] }[t];
  if (!m) return '<span class="muted">–</span>';
  return `<span class="trend ${t}" title="${m[2]}"><span aria-hidden="true">${m[0]}</span> ${m[1]}</span>`;
}

function signalsToday(core) {
  const today = new Map(), recent = new Map();
  for (const r of core.rows) {
    if (r.type !== 'stock') continue;
    for (const s of r.signals) {
      recent.set(s.id, (recent.get(s.id) || 0) + 1);
      if (s.days_ago === 0) today.set(s.id, (today.get(s.id) || 0) + 1);
    }
  }
  const item = (s) => {
    const t = today.get(s.id) || 0, w = recent.get(s.id) || 0;
    return `<a class="sig-row ${w ? '' : 'zero'}" href="#/scanner?sig=${s.id}" title="${esc(s.what)}">
      <span class="chip ${s.dir}"><span aria-hidden="true">${s.dir === 'bullish' ? '▲' : '▼'}</span> ${esc(s.short.replace(/ [▲▼]$/, ''))}</span>
      <span class="num"><b>${t}</b> today</span><span class="num muted">${w} this week</span></a>`;
  };
  const bull = SIGNALS.filter((s) => s.dir === 'bullish'), bear = SIGNALS.filter((s) => s.dir === 'bearish');
  const tb = bull.reduce((a, s) => a + (today.get(s.id) || 0), 0), td = bear.reduce((a, s) => a + (today.get(s.id) || 0), 0);
  return `<p class="muted small">On the latest ${term('trading-day', 'trading day')}: <b>${tb}</b> ${term('bullish')} and <b>${td}</b> ${term('bearish')} ${term('signal', 'signals')} fired across ${term('sp-500', 'S&P 500')} stocks. Click one to see which stocks.</p>
    <div class="sig-cols"><div><h3 class="h-sub"><span class="chg up">▲</span> Bullish</h3>${bull.map(item).join('')}</div><div><h3 class="h-sub"><span class="chg down">▼</span> Bearish</h3>${bear.map(item).join('')}</div></div>
    <p class="small"><a href="#/signals">Do these signals actually work? See the signal check →</a></p>`;
}

function newsHtml(items, max = 8) {
  const list = (items || []).filter((n) => n && n.headline && n.url).slice(0, max);
  if (!list.length) return '<p class="muted">No recent news.</p>';
  return `<ul class="news">${list.map((n) => `<li><a href="${esc(safeUrl(n.url))}" target="_blank" rel="noopener noreferrer">${esc(n.headline)}</a><span class="muted small">${esc(n.source || '')}${n.datetime ? ' · ' + timeAgo(n.datetime) : ''}</span></li>`).join('')}</ul>`;
}
export { newsHtml };

export async function render(el, { core, isCurrent }) {
  const market = await loadMarket();
  const cleanups = [];
  const b = market.breadth || {};
  const adv = b.advancers || 0, dec = b.decliners || 0, unch = b.unchanged || 0, tot = Math.max(1, adv + dec + unch);
  let period = 'chg1d';
  let moverTab = 'gainers';
  let liveSectors = null;

  el.innerHTML = `
  <div class="page-head">
    <div><h1>Market overview</h1><p class="muted">${term('end-of-day', 'End-of-day')} picture as of ${esc(fmtDate(market.as_of))}. Start here to see whether the market as a whole is healthy.</p></div>
    <div class="market-status" id="mkt-status">${statusHtml(approxMarketStatus(), true)}</div>
  </div>

  <p class="muted small term-key"><span>On the cards below:</span> ${term('index')} ${term('etf', 'ETF')} ${term('period-returns', '1M · 3M')} ${term('ytd', 'YTD')}</p>
  <section aria-label="Major indices" class="grid cols-4" id="indices">${(market.indices || []).map(indexCard).join('')}</section>

  <div class="grid cols-2">
    <section class="card" aria-labelledby="h-sectors">
      <div class="card-head"><h2 id="h-sectors">${term('sector', 'Sector')} performance</h2>
        <div class="seg" role="group" aria-label="Period">${PERIODS.map(([k, l]) => `<button type="button" data-period="${k}" aria-pressed="${k === period}">${l}</button>`).join('')}</div></div>
      <p class="muted small" id="sector-note"></p>
      <div class="sector-bars" id="sector-bars"></div>
      <p class="muted small">Each bar is a sector fund (${term('etf', 'ETF')}). Money tends to ${term('sector-rotation', 'rotate between sectors')}; leaders often keep leading for a while. Click a sector to list its stocks.</p>
    </section>

    <section class="card" aria-labelledby="h-breadth">
      <div class="card-head"><h2 id="h-breadth">${term('breadth', 'Market breadth')}</h2><span class="muted small">How many stocks take part in the trend</span></div>
      <p class="reading">${esc(breadthReading(b))}</p>
      <div class="grid cols-2 tight">
        <div class="tile"><div class="tile-label">Above ${term('50-day-average', '50-day average')}</div><div class="tile-val">${isNum(b.pct_above_50) ? b.pct_above_50.toFixed(0) + '%' : '–'}</div>${meter(b.pct_above_50, 'Stocks above their 50-day average')}<div class="muted small">short-term health</div></div>
        <div class="tile"><div class="tile-label">Above ${term('200-day-average', '200-day average')}</div><div class="tile-val">${isNum(b.pct_above_200) ? b.pct_above_200.toFixed(0) + '%' : '–'}</div>${meter(b.pct_above_200, 'Stocks above their 200-day average')}<div class="muted small">long-term health</div></div>
      </div>
      <div class="legend"><span><i class="key s-a"></i>% above 50-day</span><span><i class="key s-b"></i>% above 200-day</span></div>
      <div id="breadth-chart"></div>
      <div class="adv-dec">
        <div class="ad-labels"><span class="chg up">▲ ${adv} rose</span><span class="muted">${unch} flat</span><span class="chg down">${dec} fell ▼</span></div>
        <div class="ad-bar" role="img" aria-label="${adv} stocks rose, ${dec} fell, ${unch} unchanged today"><span class="up" style="width:${adv / tot * 100}%"></span><span class="flat" style="width:${unch / tot * 100}%"></span><span class="down" style="width:${dec / tot * 100}%"></span></div>
        <div class="ad-labels small"><span><b>${b.new_highs ?? '–'}</b> at a new ${term('52-week-high', '1-year high')}</span><span><b>${b.new_lows ?? '–'}</b> at a new ${term('52-week-low', '1-year low')}</span></div>
      </div>
    </section>
  </div>

  <div class="grid cols-2">
    <section class="card" aria-labelledby="h-movers">
      <div class="card-head"><h2 id="h-movers">Top movers</h2>
        <div class="seg" role="group" aria-label="Mover list">${[['gainers', '▲ Gainers'], ['losers', '▼ Losers'], ['volume', 'Unusual volume']].map(([k, l]) => `<button type="button" data-mover="${k}" aria-pressed="${k === moverTab}">${l}</button>`).join('')}</div></div>
      <div class="table-wrap" id="movers"></div>
      <p class="muted small">Big one-day moves are usually news-driven (${term('earnings')}, forecasts). A big move alone is not a trend.</p>
    </section>
    <section class="card" aria-labelledby="h-sigs">
      <div class="card-head"><h2 id="h-sigs">Signals fired</h2><a class="small" href="#/scanner">Open scanner →</a></div>
      ${signalsToday(core)}
    </section>
  </div>

  <section class="card" aria-labelledby="h-watch">
    <div class="card-head"><h2 id="h-watch">Your ${term('watchlist')}</h2><span class="muted small">Saved in this browser</span></div>
    <div id="watchlist">${watchlistHtml(core)}</div>
    <div id="wl-earnings" class="upcoming-earn" hidden></div>
  </section>

  <section class="card" aria-labelledby="h-news" id="news-card">
    <div class="card-head"><h2 id="h-news">Market news</h2><span class="muted small" id="news-src"></span></div>
    <div id="news">${live.hasKey() ? '<div class="skeleton sk-line"></div><div class="skeleton sk-line"></div><div class="skeleton sk-line"></div>' : '<p class="muted">Add a free Finnhub key in <a href="#/settings">Settings</a> to see live prices and market news here. Everything else works without it.</p>'}</div>
  </section>`;

  const $ = (s) => el.querySelector(s);
  const drawSectors = () => {
    $('#sector-bars').innerHTML = sectorBars(market.sectors || [], period, liveSectors);
    const p = PERIODS.find((x) => x[0] === period);
    const vals = (market.sectors || []).map((s) => s[period]).filter(isNum);
    const upN = vals.filter((v) => v > 0).length;
    $('#sector-note').textContent = `${upN} of ${vals.length} sectors are up ${p[2]}.${period === 'chg1d' && liveSectors ? ' Showing live prices.' : ''}`;
  };
  const drawMovers = () => { $('#movers').innerHTML = moversTable(market.movers?.[moverTab], moverTab); };
  drawSectors(); drawMovers();

  el.addEventListener('click', (e) => {
    const pb = e.target.closest('[data-period]');
    if (pb) { period = pb.dataset.period; el.querySelectorAll('[data-period]').forEach((x) => x.setAttribute('aria-pressed', String(x === pb))); drawSectors(); return; }
    const mb = e.target.closest('[data-mover]');
    if (mb) { moverTab = mb.dataset.mover; el.querySelectorAll('[data-mover]').forEach((x) => x.setAttribute('aria-pressed', String(x === mb))); drawMovers(); }
  });

  const h = b.history;
  if (h && h.d && h.d.length > 1) {
    cleanups.push(lineChart($('#breadth-chart'), { dates: h.d, series: [
      { name: '% above 50-day average', short: '50d', values: h.pct_above_50, cls: 's-a' },
      { name: '% above 200-day average', short: '200d', values: h.pct_above_200, cls: 's-b' }] }));
  }

  // ----- live layer -----
  const applyQuote = (root, q) => {
    if (!root || !q) return;
    root.querySelector('[data-f="price"]').textContent = fmtPrice(q.price);
    root.querySelector('[data-f="chg"]').innerHTML = pctHtml(q.changePct);
    const tag = root.querySelector('[data-f="live"]'); if (tag) tag.hidden = false;
  };
  let pollTimer = null;
  async function refreshLive() {
    if (!live.hasKey() || !isCurrent() || document.hidden) return;
    try {
      const st = await live.marketStatus();
      if (!isCurrent()) return;
      $('#mkt-status').innerHTML = statusHtml(st, false);
    } catch { /* keep the approximate status */ }
    const idx = (market.indices || []).map((i) => i.symbol);
    const sec = (market.sectors || []).map((s) => s.etf);
    const wl = getWatchlist().filter((s) => core.rowBySymbol.has(s)).slice(0, 20);
    const qs = await live.quotes([...new Set([...idx, ...sec, ...wl])]);
    if (!isCurrent()) return;
    for (const s of idx) applyQuote(el.querySelector(`.index-card[data-sym="${CSS.escape(s)}"]`), qs.get(s));
    for (const s of wl) applyQuote(el.querySelector(`#watchlist tr[data-sym="${CSS.escape(s)}"]`), qs.get(s));
    if (sec.some((s) => qs.get(s))) { liveSectors = qs; if (period === 'chg1d') drawSectors(); }
  }
  if (live.hasKey()) {
    refreshLive();
    pollTimer = setInterval(refreshLive, 90_000);
    live.marketNews().then((items) => { if (isCurrent()) { $('#news').innerHTML = newsHtml(items, 8); $('#news-src').textContent = 'via Finnhub'; } })
      .catch((e) => { if (isCurrent()) $('#news').innerHTML = `<p class="muted">News could not be loaded. ${esc(e.message || '')}</p>`; });
  } else {
    pollTimer = setInterval(() => { if (isCurrent()) $('#mkt-status').innerHTML = statusHtml(approxMarketStatus(), true); }, 60_000);
  }
  cleanups.push(() => clearInterval(pollTimer));
  // ----- earnings for the watchlist: a small marker in each row + a list of upcoming reports -----
  async function paintEarnings() {
    const box = $('#wl-earnings');
    const wl = getWatchlist().filter((s) => core.rowBySymbol.get(s)?.type === 'stock');
    if (!wl.length) { box.hidden = true; return; }
    const earn = await getEarnings();
    if (!isCurrent()) return;
    box.hidden = false;
    const head = `<h3 class="h-sub">Upcoming ${term('earnings')} for your watchlist</h3>`;
    if (!earn.source) { box.innerHTML = `${head}<p class="muted small">${NO_EARNINGS_HINT}</p>`; return; }
    const today = todayEt();
    const next = wl.map((s) => nextOf(earn, s, today)).filter(Boolean).sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.symbol.localeCompare(b.symbol)));
    for (const it of next) {
      const cell = el.querySelector(`#watchlist tr[data-sym="${CSS.escape(it.symbol)}"] td`);
      if (cell && !cell.querySelector('.earn-badge')) cell.insertAdjacentHTML('beforeend', earningsBadgeHtml(it, today, { short: true }));
    }
    box.innerHTML = head + (next.length
      ? `<ul class="earn-list">${next.slice(0, 10).map((it) => { const hour = hourText(it); return `<li><a class="sym" href="${stockHref(it.symbol)}">${esc(it.symbol)}</a>&nbsp;<span class="earn-badge${isSoon(it, today) ? ' soon' : ''}">${esc(fmtDate(it.date).replace(/, \d{4}$/, ''))} · ${esc(whenText(it, today))}${hour ? ` · ${esc(hour)}` : ''}</span></li>`; }).join('')}</ul>
         <p class="muted small">Prices often jump or drop sharply right after a report, whatever the chart looked like before. <a href="#/alerts">Set an alert</a> to be reminded.</p>`
      : '<p class="muted small">None of your watchlist stocks has a report scheduled in the next few weeks.</p>');
  }
  paintEarnings();
  cleanups.push(onStoreChange((w) => { if (w === 'watchlist') { $('#watchlist').innerHTML = watchlistHtml(core); paintEarnings(); } }));
  return () => cleanups.forEach((f) => f());
}
