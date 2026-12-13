// Smoke checks of the money pages: My investments (#/portfolio), What if (#/whatif), Compare (#/compare).
// Loaded by tests/smoke.mjs: export default (q, sample) => [page objects in the same format as PAGES there].
// Each check is a real function that runs inside the page; `H` (below) is pasted in front of it.

// Helpers available to every check (as `h`).
const H = () => {
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => [...r.querySelectorAll(s)];
  return {
    sleep, $, $$,
    // navigate inside the app and wait until the router is done
    go: async (hash) => { location.hash = hash; await sleep(80); for (let i = 0; i < 120 && window.__trReady !== true; i++) await sleep(50); await sleep(400); },
    set: (el, v, ev = 'input') => { el.value = v; el.dispatchEvent(new Event(ev, { bubbles: true })); },
    money: (t) => parseFloat(String(t).replace('−', '-').replace(/[^0-9.-]/g, '')),
    near: (a, b, tol = 0.011) => Math.abs(a - b) <= Math.max(tol, Math.abs(b) * 1e-6),
    bars: async (sym) => (await (await fetch(new URLSearchParams(location.search).get('data').replace(/\/?$/, '/') + 'stocks/' + sym + '.json')).json()).bars,
    stored: () => JSON.parse(localStorage.getItem('tr-portfolio') || 'null'),
  };
};
const page = (fn, ...args) => `(async () => { const h = (${H.toString()})(); return (await (${fn.toString()})(h, ...${JSON.stringify(args)})) || ''; })()`;

async function portfolio(h, sample, second) {
  const { $, $$, sleep } = h, e = [];
  const P = await import('./js/perf.js');
  localStorage.removeItem('tr-portfolio');
  await h.go('#/portfolio?fresh=1');
  if (!$('#pf-empty')) e.push('empty state missing with no positions');
  if (!/10,000/.test($('[data-f="budget"]')?.textContent || '')) e.push('default practice budget not shown');
  const a = await h.bars(sample), b = await h.bars(second), spy = await h.bars('SPY');
  const L = a.d.length - 1, i0 = L - 120, past = a.d[i0], today = $('#pf-date').max;
  const add = async (sym, amount, date, mode) => {
    if (mode) $('#pf-form [data-mode="' + mode + '"]').click();
    h.set($('#pf-sym'), sym.toLowerCase()); h.set($('#pf-sym'), sym.toLowerCase(), 'change');
    h.set($('#pf-amt'), amount); h.set($('#pf-date'), date, 'change');
    $('#pf-form').requestSubmit(); await sleep(700);
  };

  // 1. a position that started in the past: value, S&P comparison, chart, "what usually happens next"
  await add(sample, '2,000', past);
  let cards = $$('#pf-open .inv-pos');
  if (cards.length !== 1) return e.concat('adding a position did not create a card: ' + $('#pf-msg').textContent).join('; ');
  const want = 2000 * a.c[L] / a.c[i0], js = P.indexOnOrBefore(spy.d, past), wantSpy = 2000 * spy.c[spy.c.length - 1] / spy.c[js];
  let c = cards[0];
  if (!h.near(h.money($('[data-f="value"]', c).textContent), want)) e.push('value is ' + $('[data-f="value"]', c).textContent + ', expected ' + want.toFixed(2));
  if (!/[+−]|0\.00%/.test($('[data-f="gain"]', c).textContent)) e.push('gain has no sign');
  const vs = $('[data-f="vs"]', c)?.textContent || '';
  if (!/You: .*S&P 500: .*(ahead by|behind by|level with)/.test(vs)) e.push('S&P comparison line missing: ' + vs);
  if (!h.near(h.money($('[data-f="spy"] b', c).textContent), wantSpy)) e.push('S&P shadow value wrong: ' + $('[data-f="spy"]', c).textContent + ', expected ' + wantSpy.toFixed(2));
  if (!$('.inv-plot canvas', c)) e.push('position chart not drawn');
  if ($$('.inv-legend span', c).length !== 2) e.push('position chart legend should name 2 lines');
  if ($$('.inv-next-table tbody tr', c).length !== 8) e.push('"what usually happens next" should have 4 periods x 2 rows');
  if (!/not a forecast/.test($('.inv-next', c).textContent)) e.push('history-not-forecast note missing');
  if (!/held \d+ days/.test(c.textContent)) e.push('days held missing');
  if (!h.near(h.money($('[data-f="t-invested"]').textContent), 2000)) e.push('totals: invested wrong');
  if (!h.near(h.money($('[data-f="t-spy"]').textContent), wantSpy)) e.push('totals: S&P shadow wrong');
  if (!$('[data-chart="totals"] canvas')) e.push('totals chart not drawn');
  let st = h.stored();
  if (!st || st.v !== 1 || st.positions.length !== 1 || st.positions[0].buy.anchor !== past) e.push('position not stored with schema v1');

  // 2. a position that starts today, entered as shares: friendly "tracking started" state, latest close as buy price
  await add(second, '3', today, 'shares');
  cards = $$('#pf-open .inv-pos'); c = cards.find((x) => x.dataset.sym === second);
  const cost = 3 * b.c[b.c.length - 1];
  if (!c) return e.concat('second position missing').join('; ');
  if (!$('[data-f="started"]', c) || !/Tracking started/.test(c.textContent)) e.push('started-today state missing');
  if ($('.inv-plot', c)) e.push('started-today position must not draw an empty chart');
  if (!h.near(h.money($('[data-f="value"]', c).textContent), cost)) e.push('shares mode: value should equal 3 shares at the latest close');
  if (today > b.d[b.d.length - 1] && !/latest closing price/.test($('[data-f="bought"]', c).textContent)) e.push('buy price source not labelled');
  if (!/held 0 days/.test(c.textContent)) e.push('a position started today should be held 0 days');

  // 3. edit the amount
  $('[data-act="edit"]', c).click(); await sleep(100);
  c = $('#pf-open .inv-pos[data-sym="' + second + '"]');
  h.set($('[data-form="edit"] [name="amount"]', c), '500'); $('[data-form="edit"]', c).requestSubmit(); await sleep(500);
  if (!h.near(h.money($('[data-f="t-invested"]').textContent), 2500)) e.push('edit did not change the invested total: ' + $('[data-f="t-invested"]').textContent);

  // 4. sell the first position on a past date -> Closed, realized result vs S&P, practice cash
  c = $('#pf-open .inv-pos[data-sym="' + sample + '"]');
  $('[data-act="sell"]', c).click(); await sleep(100);
  c = $('#pf-open .inv-pos[data-sym="' + sample + '"]');
  const i1 = L - 20;
  h.set($('[data-form="sell"] [name="date"]', c), a.d[i1], 'change'); $('[data-form="sell"]', c).requestSubmit(); await sleep(600);
  const closed = $$('#pf-closed .inv-pos.closed');
  const realized = 2000 * (a.c[i1] / a.c[i0] - 1);
  if (closed.length !== 1 || $$('#pf-open .inv-pos').length !== 1) e.push('selling did not move the position to Closed');
  else {
    if (!/Sold on/.test(closed[0].textContent)) e.push('closed card has no sell line');
    if (!h.near(h.money($('[data-f="value"]', closed[0]).textContent), 2000 + realized)) e.push('realized value wrong: ' + $('[data-f="value"]', closed[0]).textContent + ', expected ' + (2000 + realized).toFixed(2));
    if (!/You: .*S&P 500: .*(ahead by|behind by|level with)/.test($('[data-f="vs"]', closed[0])?.textContent || '')) e.push('closed card has no S&P comparison');
  }
  if (!h.near(h.money($('[data-f="cash"]').textContent), Math.abs(10000 + realized - 500), 0.02)) e.push('practice cash wrong: ' + $('[data-f="budget"]').textContent);
  $('[data-act="delete"]', $('#pf-closed .inv-pos')).click(); await sleep(100);
  if (!/Delete this/.test($('#pf-closed .inv-inline')?.textContent || '')) e.push('delete does not ask first');
  $('#pf-closed [data-act="cancel"]').click(); await sleep(100);
  if ($$('#pf-closed .inv-pos').length !== 1) e.push('cancelled delete removed the position');

  // 5. budget
  $('[data-act="budget"]').click(); await sleep(100);
  h.set($('#pf-budget-input'), '20,000'); $('[data-form="budget"]').requestSubmit(); await sleep(300);
  if (!/20,000/.test($('[data-f="budget"]').textContent) || h.stored().budget !== 20000) e.push('budget change not applied');

  // 6. export gives JSON, import reads it back
  const realCreate = URL.createObjectURL, realClick = HTMLAnchorElement.prototype.click;
  let blob = null, name = '';
  URL.createObjectURL = (x) => { blob = x; return 'blob:test'; };
  HTMLAnchorElement.prototype.click = function () { name = this.download; };
  $('#pf-export').click();
  URL.createObjectURL = realCreate; HTMLAnchorElement.prototype.click = realClick;
  let text = '';
  if (!blob) e.push('export produced no file');
  else {
    text = await blob.text();
    let out = null; try { out = JSON.parse(text); } catch { e.push('export is not valid JSON'); }
    if (out && (out.v !== 1 || out.positions.length !== 2 || out.budget !== 20000 || !out.positions.some((p) => p.closed))) e.push('export content wrong');
    if (!/\.json$/.test(name)) e.push('export file name is not .json: ' + name);
  }
  if (text) {
    const dt = new DataTransfer(); dt.items.add(new File([text.replace('"budget": 20000', '"budget": 12345')], 'backup.json', { type: 'application/json' }));
    const input = $('#pf-import-file'); input.files = dt.files; input.dispatchEvent(new Event('change', { bubbles: true })); await sleep(300);
    if ($('#pf-import-confirm').hidden) e.push('import over existing positions must ask first');
    $('#pf-import-yes').click(); await sleep(600);
    if (h.stored().budget !== 12345 || h.stored().positions.length !== 2) e.push('import did not replace the portfolio');
    const bad = new DataTransfer(); bad.items.add(new File(['not json'], 'x.json'));
    input.files = bad.files; input.dispatchEvent(new Event('change', { bubbles: true })); await sleep(200);
    if (!/not valid JSON/.test($('#pf-backup-msg').textContent)) e.push('a broken backup file gives no message');
  }

  // 7. leave a full page for the screenshot: one more charted position, and a reload must restore everything
  await add('SPY', '1,000', a.d[Math.max(0, L - 400)], 'dollars');
  await h.go('#/portfolio?again=1');
  if ($$('#pf-open .inv-pos').length !== 2 || $$('#pf-closed .inv-pos').length !== 1) e.push('positions not restored after re-opening the page');
  if ($$('#pf-open .inv-plot canvas').length < 1 || !$('[data-chart="totals"] canvas')) e.push('charts missing after re-opening the page');
  if ($('#pf-open .inv-pos[data-sym="SPY"] [data-f="vs"]')) e.push('an SPY position must not be compared with itself');
  if (window.__trUnknownTerms.length) e.push('unknown glossary ids: ' + window.__trUnknownTerms.join(','));
  return e.join('; ');
}

async function portfolioAdd(h, sample) {
  const { $, $$, sleep } = h, e = [];
  localStorage.removeItem('tr-portfolio');
  await h.go('#/portfolio?add=' + sample.toLowerCase() + '&fresh=1');
  if ($('#pf-sym').value !== sample) e.push('?add= did not prefill the symbol: "' + $('#pf-sym').value + '"');
  if ($('#pf-amt').value !== '1,000') e.push('default amount should be 1,000');
  if ($('#pf-date').value !== $('#pf-date').max) e.push('default start date should be today');
  await sleep(300);
  if (!/price/.test($('#pf-preview').textContent)) e.push('no buy price preview for the prefilled symbol');
  $('#pf-form').requestSubmit(); await sleep(700);
  if ($$('#pf-open .inv-pos').length !== 1) return e.concat('prefilled form did not add: ' + $('#pf-msg').textContent).join('; ');
  // validation: no symbol
  $('#pf-form').requestSubmit(); await sleep(200);
  if (!/Choose a stock/.test($('#pf-msg').textContent)) e.push('missing symbol not reported');
  // delete for real
  $('#pf-open [data-act="delete"]').click(); await sleep(100);
  $('#pf-open [data-act="delete-yes"]').click(); await sleep(300);
  if ($$('.inv-pos').length || h.stored().positions.length || !$('#pf-empty')) e.push('delete did not remove the position');
  await h.go('#/portfolio?add=ZZZZ');
  if (!/not in Trend Radar/.test($('#pf-msg').textContent)) e.push('unknown ?add= symbol not reported');
  return e.join('; ');
}

async function whatif(h, sample) {
  const { $, $$, sleep } = h, e = [];
  const P = await import('./js/perf.js');
  const spy = await h.bars('SPY'), a = await h.bars(sample);
  if ($('#wi-sym').value !== 'SPY') e.push('default symbol should be SPY');
  if ($('[data-f="wi-final-spy"]')) e.push('SPY must not be compared with itself');
  if (!$('#wi-chart canvas')) e.push('chart not drawn');
  // lump sum, 1 year
  $('[data-preset="1y"]').click(); await sleep(300);
  let start = $('#wi-start').value, i0 = P.indexOnOrAfter(spy.d, start), L = spy.d.length - 1;
  let want = 1000 * spy.c[L] / spy.c[i0];
  if (!h.near(h.money($('[data-f="wi-final"]').textContent), want)) e.push('lump result ' + $('[data-f="wi-final"]').textContent + ', expected ' + want.toFixed(2));
  if (!h.near(h.money($('[data-f="wi-in"]').textContent), 1000)) e.push('total put in should be 1,000');
  if (!/a year/.test($('[data-f="wi-rate"]').textContent)) e.push('yearly growth rate missing for 1 year: ' + $('[data-f="wi-rate"]').textContent);
  if (!/%/.test($('[data-f="wi-dd"]').textContent) || !/ to /.test($('[data-f="wi-dd"]').textContent)) e.push('worst drop with dates missing');
  // other symbol + monthly amount
  h.set($('#wi-sym'), sample); h.set($('#wi-sym'), sample, 'change'); await sleep(500);
  h.set($('#wi-monthly'), '100'); await sleep(700);
  const plan = P.simulatePlan({ dates: a.d, closes: a.c, start, lump: 1000, monthly: 100 });
  const sp = P.simulatePlan({ dates: spy.d, closes: spy.c, start: plan.dates[0], lump: 1000, monthly: 100 });
  if (!h.near(h.money($('[data-f="wi-final"]').textContent), plan.final)) e.push('monthly plan result ' + $('[data-f="wi-final"]').textContent + ', expected ' + plan.final.toFixed(2));
  if (!h.near(h.money($('[data-f="wi-in"]').textContent), plan.totalIn) || plan.contributions.length < 12) e.push('monthly plan total put in wrong: ' + $('[data-f="wi-in"]').textContent);
  if (!h.near(h.money($('[data-f="wi-final-spy"]')?.textContent || ''), sp.final)) e.push('S&P 500 column wrong or missing');
  if (!/money-weighted/.test($('#wi-result').textContent)) e.push('monthly plan rate must be labelled money-weighted');
  if (($('[data-f="wi-takeaway"]').textContent || '').length < 60) e.push('takeaway missing');
  if ($$('#wi-chart .inv-legend span').length !== 3) e.push('chart should show plan, S&P plan and money put in');
  if (!new RegExp('s=' + sample.replace('.', '\\.')).test(location.hash) || !/monthly=100/.test(location.hash) || !/start=1y/.test(location.hash)) e.push('URL does not reflect the plan: ' + location.hash);
  // custom dates + validation
  h.set($('#wi-start'), spy.d[L - 30], 'change'); await sleep(300);
  if ($('[data-preset][aria-pressed="true"]')) e.push('custom date should unselect the presets');
  if (!/shorter than a year/.test($('#wi-result').textContent)) e.push('short period should not be annualized');
  h.set($('#wi-lump'), '0'); h.set($('#wi-monthly'), '0'); await sleep(500);
  if (!$('[data-f="wi-error"]')) e.push('zero amounts should give a message');
  h.set($('#wi-lump'), '1000'); h.set($('#wi-monthly'), '100'); await sleep(400);
  $('[data-preset="5y"]').click(); await sleep(400);
  if (!$('#wi-chart canvas')) e.push('chart missing at the end');
  if (window.__trUnknownTerms.length) e.push('unknown glossary ids: ' + window.__trUnknownTerms.join(','));
  return e.join('; ');
}

async function whatifParams(h, sample) {
  const { $ } = h, e = [];
  if ($('#wi-sym').value !== sample) e.push('?s= did not prefill: ' + $('#wi-sym').value);
  if ($('#wi-lump').value !== '500' || $('#wi-monthly').value !== '50') e.push('amounts not prefilled');
  if ($('[data-preset][aria-pressed="true"]')?.dataset.preset !== '3y') e.push('start preset not restored');
  const a = h.money($('[data-f="wi-in"]')?.textContent || ''), b = h.money($('[data-f="wi-in-spy"]')?.textContent || '');
  if (!(a > 500) || a !== b) e.push('plan and S&P plan should put in the same money: ' + a + ' / ' + b);
  if (!$('#wi-chart canvas')) e.push('chart not drawn');
  if (!$('#wi-add-link').href.includes('add=' + encodeURIComponent(sample))) e.push('link to My investments missing');
  return e.join('; ');
}

async function compare(h, sample, second) {
  const { $, $$, sleep } = h, e = [];
  const P = await import('./js/perf.js');
  const chips = () => $$('#cmp-chips .inv-chip').map((c) => c.dataset.sym).join(',');
  if (chips() !== [sample, second, 'SPY'].join(',')) e.push('chips do not match the URL: ' + chips());
  if ($$('#cmp-table tbody tr').length !== 3) e.push('table should have 3 rows');
  if (!$('#cmp-chart canvas') || $$('#cmp-chart .inv-legend span').length !== 3) e.push('chart with 3 lines not drawn');
  if ($('[data-range][aria-pressed="true"]')?.dataset.range !== '1Y') e.push('range not restored from the URL');
  if (($('#cmp-reading').textContent || '').length < 40) e.push('reading missing');
  const a = await h.bars(sample), L = a.d.length - 1;
  const check = (range, shift) => {
    const i = Math.max(0, P.indexOnOrBefore(a.d, P.shiftDate(a.d[L], shift))), want = (a.c[L] / a.c[i] - 1) * 100;
    const got = h.money($('#cmp-table tr[data-sym="' + sample + '"] [data-f="ret"]').textContent);
    if (Math.abs(got - want) > 0.06) e.push(range + ' change is ' + got + ', expected ' + want.toFixed(1));
  };
  check('1Y', { years: -1 });
  const color = () => $('#cmp-chips .inv-chip[data-sym="SPY"] .inv-key').style.borderTopColor;
  const before = color();
  $('[data-range="3M"]').click(); await sleep(400);
  if (!/range=3M/.test(location.hash) || $('[data-range][aria-pressed="true"]').dataset.range !== '3M') e.push('range change not applied: ' + location.hash);
  check('3M', { months: -3 });
  if (!/%/.test($('#cmp-table [data-f="vol"]').textContent) || !/%|none/.test($('#cmp-table [data-f="dd"]').textContent)) e.push('volatility / worst drop missing');
  if (!/Uptrend|Downtrend|Mixed/.test($('#cmp-table').textContent)) e.push('trend column empty');
  $('[data-remove="' + second + '"]').click(); await sleep(400);
  if (chips() !== sample + ',SPY' || $$('#cmp-table tbody tr').length !== 2) e.push('remove did not work: ' + chips());
  if (color() !== before) e.push('SPY changed color when another symbol was removed');
  if (!location.hash.includes('s=' + encodeURIComponent(sample) + ',SPY')) e.push('URL not updated after remove: ' + location.hash);
  const input = $('#cmp-add'); input.focus(); h.set(input, 'qqq'); await sleep(250);
  if (!$$('#cmp-add-list li[data-sym]').length) e.push('autocomplete gave no results');
  input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); await sleep(600);
  if (chips() !== sample + ',SPY,QQQ') e.push('autocomplete add did not work: ' + chips());
  for (const s of ['IWM', 'DIA']) { h.set(input, s); h.set(input, s, 'change'); await sleep(400); }
  if ($$('#cmp-chips .inv-chip').length !== 5 || !input.disabled) e.push('fifth symbol should fill the chart and disable adding');
  if (new Set($$('#cmp-chips .inv-key').map((k) => k.style.borderTopColor)).size !== 5) e.push('five symbols need five different colors');
  $('[data-range="1Y"]').click(); await sleep(400);
  if (window.__trUnknownTerms.length) e.push('unknown glossary ids: ' + window.__trUnknownTerms.join(','));
  return e.join('; ');
}

async function compareDefault(h) {
  const { $, $$, sleep } = h, e = [];
  if ($$('#cmp-chips .inv-chip').map((c) => c.dataset.sym).join(',') !== 'SPY,QQQ') e.push('default should be SPY + QQQ');
  if (!/s=SPY,QQQ&range=1Y/.test(location.hash)) e.push('URL does not show the default state: ' + location.hash);
  if (!$('#cmp-chart canvas')) e.push('chart not drawn');
  $('[data-remove="SPY"]').click(); $('[data-remove="QQQ"]').click(); await sleep(200);
  if (!/Nothing to compare/.test($('#cmp-out').textContent)) e.push('empty state missing');
  await h.go('#/compare?s=SPY,ZZZZ&range=all');
  if (!/ZZZZ/.test($('#cmp-notes').textContent) || $$('#cmp-chips .inv-chip').length !== 1) e.push('unknown symbol in the URL not handled');
  if ($('[data-range][aria-pressed="true"]')?.dataset.range !== 'All') e.push('range=all not accepted');
  return e.join('; ');
}

export default (q, sample) => {
  const second = sample === 'MSFT' ? 'KO' : 'MSFT';
  return [
    { name: 'invest-portfolio', url: `${q}#/portfolio`, wait: 600, check: page(portfolio, sample, second) },
    { name: 'invest-portfolio-add', url: `${q}#/portfolio`, shot: false, check: page(portfolioAdd, sample) },
    { name: 'invest-whatif', url: `${q}#/whatif`, wait: 600, check: page(whatif, sample) },
    { name: 'invest-whatif-params', url: `${q}#/whatif?s=${sample.toLowerCase()}&start=3y&lump=500&monthly=50`, wait: 600, shot: false, check: page(whatifParams, sample) },
    { name: 'invest-compare', url: `${q}#/compare?s=${sample},${second},SPY&range=1Y`, wait: 600, check: page(compare, sample, second) },
    { name: 'invest-compare-default', url: `${q}#/compare`, wait: 600, shot: false, check: page(compareDefault) },
  ];
};
