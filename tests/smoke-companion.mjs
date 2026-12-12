// Smoke checks of the Companion page (#/companion). Loaded by tests/smoke.mjs:
// export default (q, sample) => [page objects in the same format as PAGES there].
import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const TERM_IDS = ['golden-cross', 'death-cross', '52-week-high', '52-week-low', 'rsi', 'overbought', 'oversold', 'macd', 'volume', 'volume-surge',
  'moving-average', '50-day-average', '200-day-average', 'uptrend', 'downtrend', 'pullback', 'breakout', 'momentum', 'momentum-score', 'relative-strength',
  'win-rate', 'baseline', 'backtest', 'sector', 'breadth', 'support', 'resistance', 'volatility', 'stop-loss', 'risk-reward', 'diversification'];

export default (q) => {
  const pages = [
    { name: 'companion', url: `${q}#/companion`, wait: 1500, check: `(async () => { const e = []; const $$ = (s, r = document) => [...r.querySelectorAll(s)];
      const comp = await (await fetch(new URLSearchParams(location.search).get('data').replace(/\\/?$/, '/') + 'companion.json')).json();
      const h1 = document.querySelector('.page h1')?.textContent || '';
      if (!/^Stocks to watch — (Mon|Tue|Wed|Thu|Fri|Sat|Sun), [A-Z][a-z]{2} \\d{1,2}, \\d{4}$/.test(h1)) e.push('bad briefing title: ' + h1);
      if ((document.querySelector('.cmp-lead')?.textContent || '').length < 60) e.push('intro paragraph missing');
      const cards = $$('.cmp-card');
      if (cards.length !== comp.picks.length) e.push('expected ' + comp.picks.length + ' pick cards, got ' + cards.length);
      if (cards.length > 8) e.push('more than 8 cards');
      if (!comp.picks.length && !document.getElementById('cmp-empty')) e.push('no picks but no empty state');
      cards.forEach((c, i) => { const p = comp.picks[i], w = 'card ' + p.symbol + ': ';
        if (c.dataset.sym !== p.symbol) e.push(w + 'wrong order');
        if (!c.querySelector('.cmp-id h2').textContent.includes(p.name)) e.push(w + 'name missing');
        if (!c.querySelector('.cmp-id p').textContent.includes(p.sector)) e.push(w + 'sector missing');
        if (c.querySelector('.cmp-tag')?.textContent !== p.setup_label) e.push(w + 'setup tag missing');
        if (!c.querySelector('.cmp-ev')?.textContent.includes(p.evidence.label)) e.push(w + 'evidence level missing');
        if (!c.querySelector('.cmp-headline')?.textContent.trim()) e.push(w + 'headline missing');
        for (const k of ['why', 'watch', 'risks']) if ($$('.cmp-list.' + k + ' li', c).length !== p[k].length) e.push(w + k + ' bullets missing');
        if (!$$('.cmp-list.risks li', c).length) e.push(w + 'no risk shown');
        if (!/1 month later|no finished history/.test(c.querySelector('.cmp-track')?.textContent || '')) e.push(w + 'track record line missing');
        if (!c.querySelector('a[href="#/stock/' + encodeURIComponent(p.symbol) + '"]')) e.push(w + 'stock link missing');
        if (!c.querySelector('a[href="#/scanner?sig=' + p.signal + '"]')) e.push(w + 'scanner link missing');
        if ($$('.cmp-factors tbody tr', c).length !== p.evidence.factors.length + 1) e.push(w + 'evidence breakdown incomplete');
        if (!/\\d/.test(c.querySelector('[data-f="price"]').textContent)) e.push(w + 'price missing');
        if ((p.risk === 'higher') !== !!c.querySelector('.warn-badge')) e.push(w + 'higher-risk badge wrong'); });
      const text = document.querySelector('.page').textContent;
      if (text.includes('[[') || text.includes(']]')) e.push('raw [[term]] markers left in the page');
      const terms = $$('.page [data-term]');
      if (comp.picks.length && !terms.length) e.push('no tappable terms');
      const allowed = ${JSON.stringify(TERM_IDS)};
      const bad = [...new Set(terms.map((b) => b.dataset.term).filter((t) => !allowed.includes(t)))];
      if (bad.length) e.push('term ids outside the agreed list: ' + bad.join(','));
      if (terms.some((b) => b.tagName !== 'BUTTON' || b.type !== 'button' || !b.classList.contains('term'))) e.push('terms must be <button type="button" class="term">');
      if (cards.length) {
        const first = cards[0], sym = first.dataset.sym, star = first.querySelector('[data-star]');
        const list = () => JSON.parse(localStorage.getItem('tr-watchlist') || '[]');
        const before = list().includes(sym);
        star.click(); if (list().includes(sym) === before) e.push('star did not toggle the watchlist');
        if (star.getAttribute('aria-pressed') !== String(!before)) e.push('star state not updated');
        star.click(); if (list().includes(sym) !== before) e.push('second star click did not undo');
        if (!first.querySelector('.cmp-spark svg.spark path')) e.push('sparkline of the first card not drawn');
        if (!/Last \\d+ months?:/.test(first.querySelector('[data-f="spark-note"]').textContent)) e.push('sparkline note missing');
        const last = cards[cards.length - 1]; last.scrollIntoView(); await new Promise((r) => setTimeout(r, 900));
        if (!last.querySelector('.cmp-spark svg.spark path')) e.push('sparkline of the last card not drawn after scrolling to it');
        window.scrollTo(0, 0);
      }
      const tr = document.getElementById('cmp-track');
      if (comp.track_record) {
        if (!tr.querySelector('.cmp-verdict')?.textContent.trim()) e.push('track record verdict missing');
        if ($$('table.cmp-table', tr)[0]?.querySelectorAll('tbody tr').length !== 3) e.push('track record needs 3 horizon rows');
        if (!/Avg\\. stock/.test(tr.textContent) || !/SPY/.test(tr.textContent)) e.push('track record must compare with the average stock and SPY');
        if ($$('.cmp-list.notes li', tr).length < 3) e.push('track record caveats missing');
        if (!/only the prices known on that day/.test(tr.textContent)) e.push('no-look-ahead statement missing');
      } else if (!/track record/i.test(tr.textContent)) e.push('missing track record is not explained');
      if ($$('#cmp-rules .cmp-setups .tile').length !== 4) e.push('"How the companion picks" must list 4 setups');
      if (!/not a recommendation/.test(document.getElementById('cmp-disclaimer')?.textContent || '')) e.push('disclaimer missing');
      if (!/guarantee/.test(document.getElementById('cmp-disclaimer')?.textContent || '')) e.push('disclaimer must say that past patterns guarantee nothing');
      if (document.querySelector('.site-nav a.active')?.dataset.route !== 'companion') e.push('nav link not marked active');
      if (!/Companion/.test(document.title)) e.push('page title: ' + document.title);
      return e.join('; '); })()` },
    // A saved but invalid Finnhub key: the briefing must stay fully usable (needs internet; anything but a crash passes).
    { name: 'companion-badkey', url: `${q}#/companion`, key: 'invalid-test-key', wait: 3500, shot: false, expect404: true, anyNetError: true,
      check: `(() => { const e = []; if (!document.querySelector('.cmp-lead')) e.push('briefing broke with a bad key');
        if (document.querySelector('.cmp-card') && !/\\d/.test(document.querySelector('.cmp-card [data-f="price"]').textContent)) e.push('price lost with a bad key');
        if (document.body.innerHTML.includes('invalid-test-key')) e.push('key leaked into the page');
        localStorage.removeItem('tr-finnhub-key'); return e.join('; '); })()` },
  ];
  // Empty briefing + no track record: a tiny extra data folder written by tests/make_fixtures.mjs.
  if (existsSync(join(here, 'fixtures', 'data-nopicks', 'companion.json'))) {
    pages.push({ name: 'companion-empty', url: `?data=${encodeURIComponent('tests/fixtures/data-nopicks/')}#/companion`, check: `(() => { const e = [];
      if (document.querySelectorAll('.cmp-card').length) e.push('cards shown for an empty briefing');
      if (!/Nothing to watch today/.test(document.getElementById('cmp-empty')?.textContent || '')) e.push('empty state missing');
      if (!/empty list is a normal result/.test(document.querySelector('.cmp-lead')?.textContent || '')) e.push('intro missing');
      if (!/not enough price history/.test(document.getElementById('cmp-track')?.textContent || '')) e.push('missing track record not explained');
      if (document.querySelectorAll('#cmp-rules .cmp-setups .tile').length !== 4) e.push('rules missing');
      if (!document.getElementById('cmp-disclaimer')) e.push('disclaimer missing');
      return e.join('; '); })()` });
  }
  // Real-key check (TR_FINNHUB_KEY in the environment, never in a file): live prices appear on the cards.
  const goodKey = process.env.TR_FINNHUB_KEY;
  if (goodKey && /^[A-Za-z0-9]+$/.test(goodKey)) {
    pages.push({ name: 'live-companion', url: `${q}#/companion`, key: goodKey, wait: 6000, check: `(() => { const e = [];
      const cards = document.querySelectorAll('.cmp-card');
      if (cards.length && !document.querySelector('.cmp-card .live-tag:not([hidden])')) e.push('no live price on any card');
      if (document.body.innerHTML.includes('${goodKey}')) e.push('key leaked into the page');
      localStorage.removeItem('tr-finnhub-key'); return e.join('; '); })()` });
  }
  return pages;
};
