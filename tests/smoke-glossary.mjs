// Glossary + tap-a-term checks, loaded by tests/smoke.mjs (same page-object format as its PAGES list).
// Run only these:  node tests/smoke.mjs --data=data/ --only=glossary
const sleep = `const sleep = (ms) => new Promise((r) => setTimeout(r, ms));`;

// Every [data-term] on the page must be a glossary id and must not sit inside another control.
const scanTerms = (min) => `(async () => { ${sleep} const e = [];
  const { TERMS } = await import('/js/glossary-data.js'); const ids = new Set(TERMS.map((t) => t.id));
  await sleep(150);
  const els = [...document.querySelectorAll('#app [data-term]')];
  const unknown = [...new Set(els.map((x) => x.dataset.term).filter((id) => !ids.has(id)))];
  if (unknown.length) e.push('unknown term ids on the page: ' + unknown.join(', '));
  if ((window.__trUnknownTerms || []).length) e.push('unknown term ids were removed from the page: ' + window.__trUnknownTerms.join(', '));
  const nested = els.filter((x) => x.parentElement.closest('a, button, select, option, label, summary'));
  if (nested.length) e.push('term nested inside a link/button/label: ' + [...new Set(nested.map((x) => x.dataset.term))].join(', '));
  const notBtn = els.filter((x) => x.tagName !== 'BUTTON' || x.type !== 'button');
  if (notBtn.length) e.push('term that is not a <button type=button>: ' + notBtn[0].dataset.term);
  if (els.length < ${min}) e.push('expected at least ${min} tappable terms, found ' + els.length);
  return e.join('; '); })()`;

export default (q, sample) => [
  { name: 'glossary', url: `${q}#/glossary`, check: `(async () => { ${sleep} const e = [];
      const n = document.querySelectorAll('.gl-entry').length; if (n < 80) e.push('expected at least 80 glossary entries, got ' + n);
      const { TERMS, CATEGORIES } = await import('/js/glossary-data.js');
      if (n !== TERMS.length) e.push('rendered ' + n + ' entries but the data has ' + TERMS.length);
      if (document.querySelectorAll('.gl-cats [data-cat]').length !== CATEGORIES.length + 1) e.push('category chips missing');
      if (document.querySelectorAll('.gl-az [data-letter]').length !== 27) e.push('A–Z bar missing');
      if (!document.querySelector('.gl-az [data-letter="G"]') || document.querySelector('.gl-az [data-letter="G"]').disabled) e.push('letter G should be enabled');
      for (const id of ['golden-cross', 'death-cross', 'rsi', 'macd', 'baseline', 'stop-loss']) if (!document.getElementById('term-' + id)) e.push('entry missing: ' + id);
      const g = document.getElementById('term-golden-cross');
      if (g && (!g.querySelector('.gl-short') || !g.querySelector('.gl-example') || !g.querySelector('.gl-related a') || !g.querySelector('.gl-see'))) e.push('golden-cross entry is incomplete');
      if (g && !/#\\/signals\\?sig=golden_cross$/.test(g.querySelector('.gl-see').getAttribute('href'))) e.push('golden-cross does not link to its signal card');
      const names = [...document.querySelectorAll('.gl-entry h3')].map((h) => h.textContent);
      if (names.indexOf('Backtest') > names.indexOf('Golden cross')) e.push('entries are not in A–Z order');
      // category filter
      document.querySelector('.gl-cats [data-cat="volume"]').click();
      const v = document.querySelectorAll('.gl-entry').length; if (!(v > 0 && v < n)) e.push('category filter did not narrow the list: ' + v);
      if (!/cat=volume/.test(location.hash)) e.push('category not in URL: ' + location.hash);
      document.querySelector('.gl-cats [data-cat=""]').click();
      if (document.querySelectorAll('.gl-entry').length !== n || location.hash !== '#/glossary') e.push('"All" did not restore the list: ' + location.hash);
      // related link jumps inside the page
      document.querySelector('#term-golden-cross .gl-related a[data-goto="death-cross"]').click();
      for (let k = 0; k < 25; k++) { await sleep(100); const y = document.getElementById('term-death-cross').getBoundingClientRect().top; if (y >= 0 && y < innerHeight - 40) break; }
      if (location.hash !== '#/glossary/death-cross') e.push('related link did not update the URL: ' + location.hash);
      const d = document.getElementById('term-death-cross'); const r = d.getBoundingClientRect();
      if (!d.classList.contains('is-target')) e.push('related link did not highlight its entry');
      if (r.top < 0 || r.top > innerHeight - 40) e.push('related link did not scroll to its entry (top ' + Math.round(r.top) + ')');
      history.replaceState(null, '', location.pathname + location.search + '#/glossary'); d.classList.remove('is-target'); window.scrollTo(0, 0);
      return e.join('; '); })()` },
  { name: 'glossary-search', url: `${q}#/glossary`, check: `(async () => { ${sleep} const e = [];
      const all = document.querySelectorAll('.gl-entry').length; const i = document.getElementById('gl-q');
      const type = async (v) => { i.focus(); i.value = v; i.dispatchEvent(new Event('input', { bubbles: true })); await sleep(400); };
      await type('rsi'); let n = document.querySelectorAll('.gl-entry').length;
      if (!(n > 0 && n < all)) e.push('search "rsi" did not narrow the list: ' + n + ' of ' + all);
      if (document.querySelector('.gl-entry')?.dataset.id !== 'rsi') e.push('best match for "rsi" is ' + document.querySelector('.gl-entry')?.dataset.id);
      if (!/^#\\/glossary\\?q=rsi$/.test(location.hash)) e.push('search not reflected in URL: ' + location.hash);
      if (!/of/.test(document.getElementById('gl-count').textContent)) e.push('count not updated: ' + document.getElementById('gl-count').textContent);
      await type('DCA'); if (document.querySelector('.gl-entry')?.dataset.id !== 'dollar-cost-averaging') e.push('alias search "DCA" failed');
      await type('twice normal volume'); if (!document.getElementById('term-volume-surge')) e.push('search in the short text failed');
      await type('zzzqqq'); if (document.getElementById('gl-empty').hidden || document.querySelectorAll('.gl-entry').length) e.push('empty state not shown');
      document.querySelector('#gl-empty [data-clear]').click(); await sleep(100);
      if (document.querySelectorAll('.gl-entry').length !== all || location.hash !== '#/glossary' || i.value) e.push('clearing the search did not restore everything: ' + location.hash);
      await type('golden cross');
      return e.join('; '); })()` },
  { name: 'glossary-query-url', url: `${q}#/glossary?q=moving%20average&cat=trend-and-moving-averages`, shot: false, check: `(() => { const e = [];
      if (document.getElementById('gl-q').value !== 'moving average') e.push('search box not restored from URL');
      if (document.querySelector('.gl-cats [aria-pressed="true"]')?.dataset.cat !== 'trend-and-moving-averages') e.push('category not restored from URL');
      if (document.querySelector('.gl-entry')?.dataset.id !== 'moving-average') e.push('first result is ' + document.querySelector('.gl-entry')?.dataset.id);
      return e.join('; '); })()` },
  { name: 'glossary-deeplink', url: `${q}#/glossary/golden-cross`, wait: 900, check: `(async () => { ${sleep} const e = [];
      const t = document.querySelector('.gl-entry.is-target');
      if (!t || t.dataset.id !== 'golden-cross') return 'deep link did not highlight golden-cross';
      const r = t.getBoundingClientRect(); if (r.top < 0 || r.top > innerHeight - 40) e.push('deep-linked entry is not in view (top ' + Math.round(r.top) + ')');
      const hb = document.querySelector('.site-header').getBoundingClientRect().bottom; if (r.top < hb) e.push('deep-linked entry is hidden under the header');
      if (document.querySelectorAll('.gl-entry').length < 80) e.push('deep link should still show the whole list');
      if (location.hash !== '#/glossary/golden-cross') e.push('deep link URL changed: ' + location.hash);
      return e.join('; '); })()` },
  { name: 'glossary-deeplink-unknown', url: `${q}#/glossary/not-a-term`, shot: false, check: `(() => document.getElementById('gl-note').hidden ? 'unknown deep link shows no note' : '')()` },
  { name: 'glossary-popover-stock', url: `${q}#/stock/${sample}`, wait: 1500, check: `(async () => { ${sleep} const e = [];
      const vis = () => { const p = document.getElementById('term-pop'); return !!p && !p.hidden; };
      const until = async (f) => { for (let k = 0; k < 40 && !f(); k++) await sleep(50); return f(); };
      const a = document.querySelector('.sh-stats [data-term="momentum-score"]'); if (!a) return 'no momentum-score term in the stock header';
      a.click(); if (!await until(vis)) return 'clicking a term did not open the pop-up';
      const p = document.getElementById('term-pop');
      if (p.querySelector('#term-pop-title').textContent !== 'Momentum score') e.push('pop-up title is ' + p.querySelector('#term-pop-title').textContent);
      if (p.querySelector('#term-pop-text').textContent.trim().length < 30) e.push('pop-up has no explanation text');
      if (!/#\\/glossary\\/momentum-score$/.test(p.querySelector('#term-pop-more').getAttribute('href'))) e.push('Read more link is wrong');
      if (p.getAttribute('role') !== 'dialog' || !p.querySelector('.term-pop-close')) e.push('pop-up is missing its role or close button');
      if (!p.contains(document.activeElement)) e.push('focus did not move into the pop-up');
      if (a.getAttribute('aria-expanded') !== 'true') e.push('trigger has no aria-expanded');
      const inView = () => { const r = p.getBoundingClientRect(); return r.left >= 0 && r.right <= document.documentElement.clientWidth + 0.5 && r.top >= 0 && r.bottom <= innerHeight + 0.5 ? '' : 'pop-up is outside the viewport: ' + [r.left, r.top, r.right, r.bottom].map(Math.round).join(','); };
      if (inView()) e.push(inView());
      const tr = a.getBoundingClientRect(), pr = p.getBoundingClientRect();
      if (Math.min(Math.abs(pr.top - tr.bottom), Math.abs(tr.top - pr.bottom)) > 24) e.push('pop-up is not next to the word');
      document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      if (vis()) e.push('Escape did not close the pop-up');
      if (document.activeElement !== a) e.push('focus did not return to the word after Escape');
      if (a.hasAttribute('aria-expanded')) e.push('aria-expanded not cleared');
      // a second term replaces the first; outside click closes; the close button closes
      a.click(); await until(vis);
      const b = document.querySelector('.sh-stats [data-term="rsi"]'); b.click(); await sleep(150);
      if (document.querySelectorAll('.term-pop').length !== 1 || p.querySelector('#term-pop-title').textContent.indexOf('RSI') !== 0) e.push('second term did not replace the first pop-up');
      document.querySelector('h1').click(); if (vis()) e.push('outside click did not close the pop-up');
      b.click(); await until(vis); p.querySelector('.term-pop-close').click(); if (vis()) e.push('close button did not close the pop-up');
      b.click(); await until(vis); b.click(); await sleep(100); if (vis()) e.push('clicking the same word again did not close the pop-up');
      // a term near the bottom of the page and one at the right edge stay inside the viewport
      const last = [...document.querySelectorAll('#app [data-term]')].pop(); last.scrollIntoView({ block: 'end' }); await sleep(100);
      last.click(); await until(vis); if (inView()) e.push('bottom term: ' + inView());
      document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      // pop-ups close when the route changes
      window.scrollTo(0, 0); a.click(); await until(vis); const back = location.hash;
      location.hash = '#/learn'; await sleep(300); if (vis()) e.push('pop-up stayed open after a route change');
      location.hash = back; for (let k = 0; k < 60 && !(window.__trReady && document.querySelector('.page')?.dataset.chartReady === '1'); k++) await sleep(100);
      // leave one open for the screenshot
      const again = document.querySelector('.sh-stats [data-term="momentum-score"]'); if (again) { again.click(); await until(vis); }
      return e.join('; '); })()` },
  { name: 'glossary-readmore', url: `${q}#/learn`, shot: false, check: `(async () => { ${sleep}
      const a = document.querySelector('#app [data-term="golden-cross"]'); if (!a) return 'no golden-cross term on the Learn page';
      a.click(); for (let k = 0; k < 40 && !(document.getElementById('term-pop') && !document.getElementById('term-pop').hidden); k++) await sleep(50);
      const more = document.getElementById('term-pop-more'); if (!more) return 'pop-up did not open on Learn';
      more.click(); for (let k = 0; k < 60 && !document.querySelector('.gl-entry.is-target'); k++) await sleep(100);
      const t = document.querySelector('.gl-entry.is-target');
      if (!t || t.dataset.id !== 'golden-cross') return 'Read more did not open the golden-cross entry: ' + location.hash;
      return document.getElementById('term-pop').hidden ? '' : 'pop-up stayed open after Read more'; })()` },
  { name: 'glossary-links', url: `${q}#/signals?sig=death_cross`, wait: 900, shot: false, check: `(async () => { ${sleep} const e = [];
      const c = document.getElementById('sig-death_cross'); const r = c.getBoundingClientRect();
      if (r.top < 0 || r.top > innerHeight - 40) e.push('#/signals?sig= did not scroll to the card (top ' + Math.round(r.top) + ')');
      location.hash = '#/learn?topic=rsi'; for (let k = 0; k < 60 && !document.getElementById('learn-rsi'); k++) await sleep(100); await sleep(500);
      const s = document.getElementById('learn-rsi'); const q = s ? s.getBoundingClientRect() : null;
      if (!q || q.top < 0 || q.top > innerHeight - 40) e.push('#/learn?topic= did not scroll to the section');
      return e.join('; '); })()` },
  { name: 'glossary-terms-overview', url: `${q}#/`, shot: false, check: scanTerms(8) },
  { name: 'glossary-terms-scanner', url: `${q}#/scanner`, shot: false, check: scanTerms(5) },
  { name: 'glossary-terms-stock', url: `${q}#/stock/${sample}`, wait: 1200, shot: false, check: scanTerms(12) },
  { name: 'glossary-terms-signals', url: `${q}#/signals`, shot: false, check: scanTerms(20) },
  { name: 'glossary-terms-learn', url: `${q}#/learn`, shot: false, check: scanTerms(25) },
  { name: 'glossary-terms-companion', url: `${q}#/companion`, shot: false, check: scanTerms(0) },
  { name: 'glossary-terms-glossary', url: `${q}#/glossary`, shot: false, check: scanTerms(50) },
];
