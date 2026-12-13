// Companion page: the daily "stocks to watch" briefing (data/companion.json, written by pipeline/companion.py).
// Rule-based, no AI. Everything shown here comes from the data file; this page only lays it out.
import { esc, fmtPrice, fmtPct, pctHtml, isNum, fmtDate, stockHref } from '../util.js';
import { loadCompanion, loadStock } from '../data.js';
import { sparkline } from '../charts.js';
import { signalMeta } from '../signals.js';
import { inWatchlist, toggleWatch, onStoreChange } from '../store.js';
import * as live from '../live.js';

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const SPARK_DAYS = 126; // about 6 months of trading days
const LEVEL_DOTS = { stronger: 3, some: 2, thin: 1 };
const HORIZON_LABEL = { 5: '1 week', 20: '1 month', 60: '3 months' };
const LEVEL_LABEL = { stronger: 'Stronger evidence', some: 'Some evidence', thin: 'Thin evidence' };

// "2026-12-11" -> "Fri, Dec 11, 2026"
function longDate(d) {
  if (!d || typeof d !== 'string' || d.length < 10) return fmtDate(d);
  const wd = new Date(Date.UTC(+d.slice(0, 4), +d.slice(5, 7) - 1, +d.slice(8, 10))).getUTCDay();
  return `${WEEKDAYS[wd]}, ${fmtDate(d)}`;
}

// "2026-12-15" -> "Tue, Dec 15"
const shortDay = (d) => longDate(d).replace(/, \d{4}$/, '');
const dayDiff = (a, b) => Math.round((Date.UTC(+b.slice(0, 4), +b.slice(5, 7) - 1, +b.slice(8, 10)) - Date.UTC(+a.slice(0, 4), +a.slice(5, 7) - 1, +a.slice(8, 10))) / 864e5);
const localToday = () => { const n = new Date(); return `${n.getFullYear()}-${String(n.getMonth() + 1).padStart(2, '0')}-${String(n.getDate()).padStart(2, '0')}`; };
const EARN_HOUR = { bmo: 'before the open', amc: 'after the close', dmh: 'during market hours' };
const EARN_SOON_DAYS = 7; // same limit as the pipeline's ranking penalty and risk bullet

// The next earnings report of a pick (data: picks[].earnings = {date, hour}, within 14 days of the briefing).
function earningsBadge(p, asOf) {
  const e = p.earnings;
  if (!e || typeof e.date !== 'string' || e.date.length < 10) return '';
  const hour = EARN_HOUR[e.hour] ? ` · ${EARN_HOUR[e.hour]}` : '';
  if (e.date < localToday()) { // the page is being read after the report date
    return `<span class="cmp-earn past" title="This report date has passed. The price may already have reacted to it: check the news.">Earnings were due ${esc(shortDay(e.date))}</span>`;
  }
  const soon = dayDiff(asOf, e.date) <= EARN_SOON_DAYS;
  const title = soon ? 'This company reports earnings within a week of this briefing. Stocks often move sharply on earnings, in either direction.'
    : 'The next earnings report of this company. Stocks often move sharply on earnings, in either direction.';
  return `<span class="cmp-earn ${soon ? 'soon' : ''}" title="${esc(title)}"><span aria-hidden="true">◷</span> Earnings ${esc(shortDay(e.date))}${esc(hour)}</span>`;
}

// Escape text and turn [[term-id|visible words]] into tappable glossary terms.
const TERM = /\[\[([a-z0-9-]+)\|([^\]|]+)\]\]/g;
export function rich(text) {
  const s = String(text ?? '');
  let out = '', last = 0;
  for (const m of s.matchAll(TERM)) {
    out += esc(s.slice(last, m.index)) + `<button type="button" class="term" data-term="${esc(m[1])}">${esc(m[2])}</button>`;
    last = m.index + m[0].length;
  }
  return out + esc(s.slice(last));
}

const list = (items, cls) => `<ul class="cmp-list ${cls}">${(items || []).map((t) => `<li>${rich(t)}</li>`).join('')}</ul>`;
const points = (v) => (isNum(v) ? `${v > 0 ? '+' : v < 0 ? '−' : ''}${Math.abs(v).toFixed(1).replace(/\.0$/, '')}` : '–');

function evidenceHtml(ev) {
  const n = LEVEL_DOTS[ev?.level] || 0;
  const dots = [1, 2, 3].map((i) => `<i class="${i <= n ? 'on' : ''}"></i>`).join('');
  return `<span class="cmp-ev lvl-${esc(ev?.level || 'thin')}" title="Evidence level: how many of the companion's boxes this setup ticks. It is not a probability of profit."><span class="cmp-dots" aria-hidden="true">${dots}</span>${esc(ev?.label || '')}</span>`;
}

function starHtml(sym) {
  const on = inWatchlist(sym);
  return `<button type="button" class="star cmp-star ${on ? 'on' : ''}" data-star="${esc(sym)}" aria-pressed="${on}" aria-label="${on ? 'Remove' : 'Add'} ${esc(sym)} ${on ? 'from' : 'to'} your watchlist" title="${on ? 'In your watchlist' : 'Add to your watchlist'}">${on ? '★' : '☆'}</button>`;
}

function pickCard(p, i, row, asOf) {
  const sig = signalMeta(p.signal);
  const factors = p.evidence?.factors || [];
  return `<article class="card cmp-card" data-sym="${esc(p.symbol)}" aria-labelledby="cmp-h-${i}">
    <header class="cmp-head">
      <div class="cmp-id">
        <h2 id="cmp-h-${i}"><a class="cmp-sym" href="${stockHref(p.symbol)}">${esc(p.symbol)}</a> <span class="cmp-name">${esc(p.name)}</span></h2>
        <p class="muted small">${esc(p.sector)}</p>
      </div>
      <div class="cmp-quote">
        <div><span class="cmp-price num" data-f="price">${fmtPrice(p.close)}</span><span class="live-tag" data-f="live" hidden>live</span></div>
        <div class="small"><span data-f="chg">${pctHtml(row?.chg1d)}</span> <span class="muted" data-f="note">close ${esc(fmtDate(asOf).replace(/, \d{4}$/, ''))}</span></div>
      </div>
      ${starHtml(p.symbol)}
    </header>
    <div class="cmp-tags">
      <span class="cmp-tag">${esc(p.setup_label)}</span>
      ${evidenceHtml(p.evidence)}
      ${p.risk === 'higher' ? '<span class="warn-badge">Higher risk</span>' : ''}
      ${earningsBadge(p, asOf)}
    </div>
    <p class="cmp-headline">${rich(p.headline)}</p>
    <div class="cmp-spark" data-spark="${esc(p.symbol)}"><div class="cmp-spark-box"><div class="skeleton cmp-spark-sk"></div></div><span class="muted small" data-f="spark-note">Last 6 months</span></div>
    <div class="cmp-sections">
      <section><h3 class="h-sub">Why it's on the radar</h3>${list(p.why, 'why')}</section>
      <section><h3 class="h-sub">What to watch next</h3>${list(p.watch, 'watch')}</section>
      <section><h3 class="h-sub">What could go wrong</h3>${list(p.risks, 'risks')}</section>
    </div>
    <p class="cmp-track"><span class="cmp-track-label">Track record of this signal</span>${rich(p.track?.text)}</p>
    <details class="cmp-factors">
      <summary>How the evidence level was worked out (${points(p.evidence?.points).replace('+', '')} points)</summary>
      <table class="mini-table"><tbody>${factors.map((f) => `<tr><th scope="row">${esc(f.label)}</th><td class="r num ${f.points < 0 ? 'neg' : ''}">${points(f.points)}</td></tr>`).join('')}
        <tr class="total"><th scope="row">Total</th><td class="r num">${points(p.evidence?.points).replace('+', '')}</td></tr></tbody></table>
      <p class="muted small">More points means more boxes ticked, not a higher chance of profit. The scoring is explained under "How the companion picks" below.</p>
    </details>
    <footer class="cmp-actions">
      <a class="btn small" href="${stockHref(p.symbol)}">Open ${esc(p.symbol)} chart</a>
      <a class="btn ghost small" href="#/scanner?sig=${encodeURIComponent(p.signal)}">All stocks with ${esc(sig.phrase)}</a>
    </footer>
  </article>`;
}

const cell = (v, d = 2) => `<td class="r num">${isNum(v) ? pctHtml(v, d) : '<span class="muted">–</span>'}</td>`;
const share = (v, cls = '') => `<td class="r num ${cls}">${isNum(v) ? v.toFixed(0) + '%' : '<span class="muted">–</span>'}</td>`;

function splitTable(caption, rows, first) {
  return `<div class="table-wrap"><table class="mini-table cmp-table"><caption>${esc(caption)}</caption>
    <thead><tr><th scope="col">${esc(first)}</th><th scope="col" class="r">Picks</th><th scope="col" class="r">Avg. pick</th><th scope="col" class="r">Avg. stock</th><th scope="col" class="r hide-xs">SPY</th><th scope="col" class="r hide-xs">Picks that rose</th></tr></thead>
    <tbody>${rows.map(([label, b]) => `<tr><th scope="row">${esc(label)}</th><td class="r num">${isNum(b?.n) ? b.n.toLocaleString('en-US') : '–'}</td>${cell(b?.avg)}${cell(b?.base_avg)}${cell(b?.spy_avg).replace('class="r num"', 'class="r num hide-xs"')}${share(b?.win, 'hide-xs')}</tr>`).join('')}</tbody></table></div>`;
}

// ----- scoreboard: the briefings of the last 20 trading days and what their picks did since (data: comp.recent) -----
const SPAN_LABEL = { 5: 'about a week', 20: 'about a month' };

function summaryLine(n, b) {
  const head = `<strong>Last ${esc(String(b.briefings))} briefing${b.briefings === 1 ? '' : 's'}</strong> <span class="muted">(${SPAN_LABEL[n] || `${n} trading days`})</span>: `;
  if (!b.picks) return `<li data-span="${esc(n)}">${head}no picks in these briefings, so there is nothing to score.</li>`;
  const flat = b.picks - b.up - b.down;
  return `<li data-span="${esc(n)}">${head}<b>${b.up} of ${b.picks}</b> picks are up${flat > 0 ? ` (${b.down} down, ${flat} unchanged)` : ''}; average ${pctHtml(b.avg, 1)} vs S&amp;P 500 ${pctHtml(b.spy_avg, 1)} and the average stock ${pctHtml(b.base_avg, 1)}.</li>`;
}

function briefingHtml(b, setups) {
  const n = (b.picks || []).length;
  const count = n ? `${n} pick${n === 1 ? '' : 's'}, ${b.up} up` : 'no picks';
  const body = n ? `<div class="table-wrap"><table class="mini-table cmp-score-table">
      <thead><tr><th scope="col">Stock</th><th scope="col" class="hide-xs">Setup</th><th scope="col" class="r">Close that day</th><th scope="col" class="r">Since then</th></tr></thead>
      <tbody>${b.picks.map((p) => `<tr><td><a class="sym" href="${stockHref(p.symbol)}">${esc(p.symbol)}</a></td><td class="hide-xs">${esc(setups[p.setup] || p.setup)}</td><td class="r num">${fmtPrice(p.close)}</td>${cell(p.ret, 1)}</tr>`).join('')}
      <tr class="cmp-score-ref first"><th scope="row">S&amp;P 500 (SPY)</th><td class="hide-xs">same days</td><td></td>${cell(b.spy, 1)}</tr>
      <tr class="cmp-score-ref"><th scope="row">Average stock</th><td class="hide-xs">same days</td><td></td>${cell(b.base, 1)}</tr></tbody></table></div>`
    : `<p class="muted small">No stock passed the quality bar on that day. Over the same days the S&amp;P 500 (SPY) moved ${pctHtml(b.spy, 1)}.</p>`;
  return `<details class="cmp-brief" data-d="${esc(b.d)}"><summary><span class="cmp-brief-date">${esc(shortDay(b.d))}</span><span class="cmp-brief-n muted">${esc(count)}</span><span class="cmp-brief-avg">${n ? `avg ${pctHtml(b.avg, 1)}` : ''}</span><span class="cmp-brief-spy muted">SPY ${pctHtml(b.spy, 1)}</span></summary>${body}</details>`;
}

function scoreHtml(comp) {
  const sb = comp.recent;
  if (!sb || !Array.isArray(sb.briefings) || !sb.briefings.length) {
    return '<p class="muted">There is not enough price history in this data build to score recent briefings.</p>';
  }
  const setups = Object.fromEntries((comp.rules?.setups || []).map((s) => [s.id, s.label]));
  const spans = Object.keys(sb.summary || {}).filter((n) => sb.summary[n] && (n === '5' || sb.summary[n].briefings > (sb.summary['5']?.briefings || 0)));
  return `
    <p class="muted small">Each pick is measured from the closing price on its briefing day to the latest close (${esc(fmtDate(comp.as_of))}). The newest briefings have had only a day or two to move.</p>
    <ul class="cmp-score-sum">${spans.map((n) => summaryLine(n, sb.summary[n])).join('')}</ul>
    <div class="callout cmp-score-note"><p><strong>Read this as a diary, not as proof.</strong> A few days or weeks are mostly noise: a good stretch does not show the rules work, and a bad one does not show they are broken. The long track record below, over hundreds of briefings, is the better guide.</p></div>
    <h3 class="h-sub">Briefing by briefing (tap a date to see its picks)</h3>
    <div class="cmp-briefs">${sb.briefings.map((b) => briefingHtml(b, setups)).join('')}</div>
    <details class="cmp-more"><summary>How the scoreboard is worked out</summary><ul class="cmp-list notes">${(sb.notes || []).map((t) => `<li>${rich(t)}</li>`).join('')}</ul></details>`;
}

function trackHtml(comp) {
  const tr = comp.track_record;
  if (!tr) {
    return `<p class="muted">${esc(comp.track_record_note || 'No track record is available for this data build.')}</p>
      <p class="muted small">Without a track record there is no evidence at all that these picks do better than any other stock. Treat them with extra care.</p>`;
  }
  const setups = Object.fromEntries((comp.rules?.setups || []).map((s) => [s.id, s.label]));
  const hz = Object.keys(HORIZON_LABEL).filter((h) => tr.horizons?.[h]);
  const main = `<div class="table-wrap"><table class="mini-table cmp-table"><caption>What happened after a pick appeared in a briefing</caption>
    <thead><tr><th scope="col">Time after the briefing</th><th scope="col" class="r">Avg. pick</th><th scope="col" class="r" title="The average of all stocks in this app over the same days">Avg. stock</th><th scope="col" class="r">SPY</th><th scope="col" class="r hide-xs">Picks that rose</th><th scope="col" class="r hide-xs" title="Share of all stocks that rose over the same days">Stocks that rose</th><th scope="col" class="r" title="Share of replayed briefings in which the picks, on average, did better than the average stock">Briefings that beat the avg. stock</th></tr></thead>
    <tbody>${hz.map((h) => { const b = tr.horizons[h]; return `<tr><th scope="row">${HORIZON_LABEL[h]}</th>${cell(b.avg)}${cell(b.base_avg)}${cell(b.spy_avg)}${share(b.win, 'hide-xs')}${share(b.base_win, 'hide-xs')}${share(b.dates_beat_base)}</tr>`; }).join('')}</tbody></table></div>`;
  const recent = (tr.recent || []).length ? `<div class="table-wrap"><table class="mini-table cmp-table"><caption>The most recent replayed picks with a finished month</caption>
    <thead><tr><th scope="col">Briefing</th><th scope="col">Stock</th><th scope="col" class="hide-xs">Setup</th><th scope="col" class="r">1 month later</th><th scope="col" class="r">Avg. stock</th></tr></thead>
    <tbody>${tr.recent.map((r) => `<tr><td>${esc(fmtDate(r.d))}</td><td><a class="sym" href="${stockHref(r.symbol)}">${esc(r.symbol)}</a></td><td class="hide-xs">${esc(setups[r.setup] || r.setup)}</td>${cell(r.r20, 1)}${cell(r.base20, 1)}</tr>`).join('')}</tbody></table></div>` : '';
  return `
    <div class="verdict big v-${esc(tr.verdict?.kind || 'na')} cmp-verdict"><p>${rich(tr.verdict?.text)}</p></div>
    <p class="muted small">The same rules were replayed on ${esc(String(tr.dates))} past days, one every ${esc(String(tr.step_days))} trading days from ${esc(fmtDate(tr.from))} to ${esc(fmtDate(tr.to))}: ${isNum(tr.picks) ? tr.picks.toLocaleString('en-US') : '–'} picks, about ${esc(String(tr.avg_picks))} per briefing. Each past briefing used only the prices known on that day.</p>
    ${main}
    <details class="cmp-more"><summary>Break it down: by setup type, evidence level and year</summary>
      <p class="muted small">All numbers below are 1 month (20 trading days) after the briefing.</p>
      ${splitTable('By setup type', (comp.rules?.setups || []).map((s) => [s.label, tr.by_setup?.[s.id]]), 'Setup')}
      ${splitTable('By evidence level', Object.keys(tr.by_level || {}).map((k) => [LEVEL_LABEL[k] || k, tr.by_level[k]]), 'Evidence level')}
      ${splitTable('By year of the briefing', (tr.by_year || []).map((y) => [String(y.year), y]), 'Year')}
      ${recent}
    </details>
    <h3 class="h-sub">Read these numbers with care</h3>
    <ul class="cmp-list notes">${(tr.notes || []).map((n) => `<li>${rich(n)}</li>`).join('')}</ul>`;
}

function rulesHtml(rules) {
  if (!rules) return '<p class="muted">The rules are not included in this data build.</p>';
  return `
    <p>The companion is a fixed set of rules, not an AI and not a forecast. Every trading day it scans all S&amp;P 500 stocks for four classic chart setups, scores each one, and shows only the best.</p>
    <h3 class="h-sub">1. It looks for four setups</h3>
    <div class="cmp-setups">${(rules.setups || []).map((s) => `<div class="tile"><p class="cmp-setup-name">${esc(s.label)}${s.risk === 'higher' ? ' <span class="warn-badge">Higher risk</span>' : ''}</p><p class="small">${rich(s.criteria)}</p></div>`).join('')}</div>
    <details class="cmp-more"><summary>2. It scores the evidence (the exact points)</summary><ul class="cmp-list">${(rules.ranking || []).map((t) => `<li>${rich(t)}</li>`).join('')}</ul></details>
    <details class="cmp-more" open><summary>3. It keeps the list short</summary><ul class="cmp-list">${(rules.limits || []).map((t) => `<li>${rich(t)}</li>`).join('')}</ul></details>`;
}

function unavailable(el, err) {
  el.innerHTML = `<div class="card empty-state" role="alert"><h1>The companion briefing isn't available</h1>
    <p>Trend Radar could not load <code>companion.json</code>${err?.reason ? ` (${esc(err.reason)})` : ''}.</p>
    <p class="muted">It is written by the daily data update. If the data was built with an older version, run the pipeline again and reload.</p>
    <p><a class="btn" href="#/">Go to the overview</a> <a class="btn ghost" href="#/scanner">Open the scanner</a></p></div>`;
}

export async function render(el, { core, isCurrent }) {
  let comp;
  try { comp = await loadCompanion(); } catch (err) { unavailable(el, err); return undefined; }
  const picks = Array.isArray(comp.picks) ? comp.picks : [];
  const cleanups = [];
  el.classList.add('cmp');

  el.innerHTML = `
  <div class="page-head">
    <div>
      <p class="cmp-kicker">Companion · daily briefing</p>
      <h1>Stocks to watch — ${esc(longDate(comp.as_of))}</h1>
      <p class="muted">A short list of stocks whose charts did something worth a closer look, with the reasons, what to check next, and what could go wrong.</p>
    </div>
  </div>

  <section class="card cmp-intro" aria-label="Today in one paragraph">
    <p class="cmp-lead">${rich(comp.intro)}</p>
    <p class="muted small">These are ideas to research, not recommendations to buy. Tap any <span class="cmp-term-hint">underlined term</span> for a plain-English explanation.</p>
    ${picks.length ? `<p class="muted small" id="cmp-earn-note">${comp.earnings_checked
    ? 'Earnings dates: a card shows a badge when the company reports within 14 days. A report within 7 days also costs the setup points and is listed under "What could go wrong".'
    : 'Earnings dates were not available for this briefing, so no card warns about an upcoming earnings report. Check each company\'s next earnings date yourself before acting.'}</p>` : ''}
  </section>

  ${picks.length ? `<div class="cmp-picks" id="cmp-picks">${picks.map((p, i) => pickCard(p, i, core.rowBySymbol.get(p.symbol), comp.as_of)).join('')}</div>`
    : `<section class="card empty-state cmp-empty" id="cmp-empty"><h2>Nothing to watch today</h2>
        <p>No stock passed the companion's quality bar in the latest scan. That happens, and it is a useful answer: forcing a list on a day without good setups would only add noise.</p>
        <p class="muted">The next scan runs after the next US market close. Meanwhile you can browse every signal yourself.</p>
        <p><a class="btn" href="#/scanner">Open the scanner</a> <a class="btn ghost" href="#/signals">Do the signals work?</a></p></section>`}

  <section class="card" aria-labelledby="cmp-h-score" id="cmp-score">
    <div class="card-head"><h2 id="cmp-h-score">Scoreboard: how recent briefings did</h2><span class="muted small">Last 20 trading days, rebuilt by the same rules</span></div>
    ${scoreHtml(comp)}
  </section>

  <section class="card" aria-labelledby="cmp-h-track" id="cmp-track">
    <div class="card-head"><h2 id="cmp-h-track">How the companion's picks did in the past</h2><span class="muted small">An honest replay, not a promise</span></div>
    ${trackHtml(comp)}
  </section>

  <section class="card" aria-labelledby="cmp-h-rules" id="cmp-rules">
    <div class="card-head"><h2 id="cmp-h-rules">How the companion picks</h2><span class="muted small">Rules version ${esc(String(comp.rules_version ?? '–'))}</span></div>
    ${rulesHtml(comp.rules)}
  </section>

  <section class="card callout cmp-disclaimer" aria-labelledby="cmp-h-disc" id="cmp-disclaimer">
    <h2 id="cmp-h-disc">Please read this</h2>
    <p>Everything on this page is an idea to research, not a recommendation to buy or sell. The companion only reads price charts${comp.earnings_checked ? ' and the dates of upcoming earnings reports' : ''}. It knows nothing about how good a company's earnings are, its debt, its news, or your own situation.</p>
    <p>Past patterns do not guarantee anything. A setup that worked before can fail the next time, and the track record above shows how often that happens. Before putting money into any stock, read about the company, decide how much you can afford to lose, and spread your money over several holdings.</p>
  </section>`;

  // ----- watchlist stars -----
  const paintStars = () => el.querySelectorAll('[data-star]').forEach((b) => {
    const sym = b.dataset.star, on = inWatchlist(sym);
    b.classList.toggle('on', on); b.setAttribute('aria-pressed', String(on)); b.textContent = on ? '★' : '☆';
    b.title = on ? 'In your watchlist' : 'Add to your watchlist';
    b.setAttribute('aria-label', `${on ? 'Remove' : 'Add'} ${sym} ${on ? 'from' : 'to'} your watchlist`);
  });
  el.addEventListener('click', (e) => { const b = e.target.closest('[data-star]'); if (b) toggleWatch(b.dataset.star); });
  cleanups.push(onStoreChange((what) => { if (what === 'watchlist') paintStars(); }));

  // ----- sparklines: loaded lazily when a card comes near the screen -----
  async function drawSpark(box) {
    const sym = box.dataset.spark;
    const holder = box.querySelector('.cmp-spark-box'), note = box.querySelector('[data-f="spark-note"]');
    try {
      const data = await loadStock(sym);
      if (!isCurrent()) return;
      const closes = (data.bars?.c || []).slice(-SPARK_DAYS).filter(isNum);
      if (closes.length < 2) throw new Error('no bars');
      const chg = (closes[closes.length - 1] / closes[0] - 1) * 100;
      const months = Math.max(1, Math.round(closes.length / 21));
      holder.innerHTML = sparkline(closes, { w: 320, h: 56, label: `${sym} closing price over the last ${months} months: ${fmtPct(chg, 1)}` });
      note.innerHTML = `Last ${months === 6 ? '6 months' : `${months} month${months === 1 ? '' : 's'}`}: ${pctHtml(chg, 1)}`;
    } catch {
      if (!isCurrent()) return;
      holder.innerHTML = ''; note.textContent = 'Chart preview not available';
    }
  }
  const sparks = [...el.querySelectorAll('[data-spark]')];
  if ('IntersectionObserver' in window) {
    const io = new IntersectionObserver((entries) => {
      for (const en of entries) if (en.isIntersecting) { io.unobserve(en.target); drawSpark(en.target); }
    }, { rootMargin: '300px' });
    sparks.forEach((s) => io.observe(s));
    cleanups.push(() => io.disconnect());
  } else sparks.forEach(drawSpark);

  // ----- live prices (only with a saved Finnhub key; one batch of at most 8 quotes every 90 s) -----
  let pollTimer = null;
  async function refreshLive() {
    if (!live.hasKey() || !isCurrent() || document.hidden || !picks.length) return;
    const qs = await live.quotes(picks.map((p) => p.symbol));
    if (!isCurrent()) return;
    for (const p of picks) {
      const q = qs.get(p.symbol), card = el.querySelector(`.cmp-card[data-sym="${CSS.escape(p.symbol)}"]`);
      if (!q || !card || !isNum(q.price)) continue;
      card.querySelector('[data-f="price"]').textContent = fmtPrice(q.price);
      card.querySelector('[data-f="chg"]').innerHTML = pctHtml(q.changePct);
      card.querySelector('[data-f="note"]').textContent = 'today';
      card.querySelector('[data-f="live"]').hidden = false;
    }
  }
  if (live.hasKey() && picks.length) {
    refreshLive();
    pollTimer = setInterval(refreshLive, 90_000);
    cleanups.push(() => clearInterval(pollTimer));
  }
  return () => cleanups.forEach((f) => f());
}
