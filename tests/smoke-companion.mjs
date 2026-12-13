// Smoke checks of the Companion page (#/companion). Loaded by tests/smoke.mjs:
// export default (q, sample) => [page objects in the same format as PAGES there].
import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const TERM_IDS = ['golden-cross', 'death-cross', '52-week-high', '52-week-low', 'rsi', 'overbought', 'oversold', 'macd', 'volume', 'volume-surge',
  'moving-average', '50-day-average', '200-day-average', 'uptrend', 'downtrend', 'pullback', 'breakout', 'momentum', 'momentum-score', 'relative-strength',
  'win-rate', 'baseline', 'backtest', 'sector', 'breadth', 'support', 'resistance', 'volatility', 'stop-loss', 'risk-reward', 'diversification', 'earnings'];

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
        if ((p.risk === 'higher') !== !!c.querySelector('.warn-badge')) e.push(w + 'higher-risk badge wrong');
        // earnings: a badge with the date exactly when the pick has one; a report within 7 days is highlighted and listed as a risk
        const badge = c.querySelector('.cmp-earn');
        if (!!p.earnings !== !!badge) e.push(w + (p.earnings ? 'earnings badge missing' : 'earnings badge without data'));
        if (p.earnings && badge) { const d = new Date(p.earnings.date + 'T00:00:00Z');
          const day = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][d.getUTCMonth()] + ' ' + d.getUTCDate();
          if (!badge.textContent.includes(day)) e.push(w + 'earnings badge does not show ' + day + ': ' + badge.textContent);
          const days = Math.round((d - new Date(comp.as_of + 'T00:00:00Z')) / 864e5), past = badge.classList.contains('past');
          if (!past && (days <= 7) !== badge.classList.contains('soon')) e.push(w + 'earnings badge highlight wrong for a report in ' + days + ' days');
          if (!past && p.earnings.hour === 'amc' && !/after the close/.test(badge.textContent)) e.push(w + 'earnings badge does not say after the close');
          if (days <= 7 && !$$('.cmp-list.risks li', c).some((li) => /Reports earnings on/.test(li.textContent))) e.push(w + 'earnings risk bullet missing'); }
      });
      const note = document.getElementById('cmp-earn-note');
      if (comp.picks.length && !note) e.push('earnings note missing in the intro');
      if (note && comp.earnings_checked === false && !/not available/.test(note.textContent)) e.push('missing earnings data is not explained');
      if (!comp.earnings_checked && document.querySelector('.cmp-earn')) e.push('earnings badge shown without earnings data');
      // scoreboard: how recent briefings did
      const sc = document.getElementById('cmp-score');
      if (!sc || !/Scoreboard: how recent briefings did/.test(sc.querySelector('h2')?.textContent || '')) e.push('scoreboard section missing');
      else if (comp.recent) { const sb = comp.recent, num = (v) => (v > 0 ? '+' : v < 0 ? '−' : '') + Math.abs(v).toFixed(1) + '%';
        for (const n of ['5', '20']) { const sm = sb.summary[n], li = sc.querySelector('.cmp-score-sum li[data-span="' + n + '"]');
          if (n === '20' && sm.briefings <= sb.summary['5'].briefings) continue;
          if (!li) { e.push('scoreboard summary line ' + n + ' missing'); continue; }
          const t = li.textContent.replace(/\\s+/g, ' ');
          if (!t.includes('Last ' + sm.briefings + ' briefing')) e.push('scoreboard line ' + n + ': briefing count missing');
          if (sm.picks) { if (!t.includes(sm.up + ' of ' + sm.picks + ' picks are up')) e.push('scoreboard line ' + n + ': "' + sm.up + ' of ' + sm.picks + ' picks are up" missing: ' + t);
            if (!/vs S&P 500/.test(t) || !/average stock/.test(t)) e.push('scoreboard line ' + n + ' must compare with the S&P 500 and the average stock');
            for (const v of [sm.avg, sm.spy_avg, sm.base_avg]) if (Math.abs(v) >= 0.05 && !t.includes(num(v))) e.push('scoreboard line ' + n + ': ' + num(v) + ' not shown: ' + t);
            if (li.querySelectorAll('.chg .arr').length !== 3) e.push('scoreboard line ' + n + ': returns need a sign and an arrow'); } }
        const rows = $$('.cmp-brief', sc);
        if (rows.length !== sb.briefings.length) e.push('expected ' + sb.briefings.length + ' briefing rows, got ' + rows.length);
        if (rows.some((r) => r.open)) e.push('briefing rows must start collapsed');
        if (rows.some((r, i) => r.dataset.d !== sb.briefings[i].d)) e.push('briefing rows not newest first');
        const i = sb.briefings.findIndex((b) => b.picks.length > 1), b = sb.briefings[i];
        if (b && rows[i]) { const row = rows[i]; row.querySelector('summary').click();
          if (!row.open) e.push('a briefing row did not open on click');
          const trs = $$('tbody tr:not(.cmp-score-ref)', row);
          if (trs.length !== b.picks.length) e.push('opened briefing shows ' + trs.length + ' picks, expected ' + b.picks.length);
          trs.forEach((tr, k) => { const p = b.picks[k], chg = tr.querySelector('.chg');
            if (!tr.querySelector('a[href="#/stock/' + encodeURIComponent(p.symbol) + '"]')) e.push('scoreboard pick ' + p.symbol + ' has no stock link');
            const want = Math.abs(p.ret) < 0.05 ? 'flat' : p.ret > 0 ? 'up' : 'down';
            if (!chg || !chg.classList.contains(want)) e.push('scoreboard pick ' + p.symbol + ' not marked ' + want);
            else if (want !== 'flat' && chg.querySelector('.arr')?.textContent !== (want === 'up' ? '▲' : '▼')) e.push('scoreboard pick ' + p.symbol + ' has no ▲/▼');
            if (chg && !chg.textContent.includes(num(p.ret).replace(/^[+−]/, ''))) e.push('scoreboard pick ' + p.symbol + ' return wrong: ' + chg.textContent); });
          if ($$('tr.cmp-score-ref', row).length !== 2) e.push('opened briefing must compare with SPY and the average stock');
          row.querySelector('summary').click(); }
        const empty = sb.briefings.findIndex((x) => !x.picks.length);
        if (empty >= 0 && !/no picks/.test(rows[empty]?.querySelector('summary').textContent || '')) e.push('a briefing without picks must say so');
        if (!/mostly noise/.test(sc.textContent) || !/long track record below/.test(sc.textContent)) e.push('scoreboard needs the honest framing (noise; see the long track record)');
        if (!$$('.cmp-list.notes li', sc).some((li) => /earnings/i.test(li.textContent))) e.push('scoreboard must say that past briefings have no earnings data');
        if (sc.compareDocumentPosition(document.getElementById('cmp-track')) & Node.DOCUMENT_POSITION_PRECEDING) e.push('scoreboard must come before the long track record');
      } else if (!/not enough price history/.test(sc.textContent)) e.push('missing scoreboard is not explained');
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
      if (!/not enough price history/.test(document.getElementById('cmp-score')?.textContent || '')) e.push('missing scoreboard not explained');
      if (document.querySelector('.cmp-brief, .cmp-earn')) e.push('scoreboard rows or earnings badges shown for an empty briefing');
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
