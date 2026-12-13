// Smoke checks of the navigation (dropdown groups, phone menu, bell), alerts, earnings markers, saved scans and
// the stock page actions. Loaded by tests/smoke.mjs: export default (q, sample) => [page objects like PAGES there].
// Every check is a real function that runs inside the page (it is turned into text below); `H` holds shared helpers.
// Checks clean up the localStorage keys they touch, so they do not leak into other pages of the run.

const helpers = () => {
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => [...r.querySelectorAll(s)];
  const shown = (el) => !!el && el.getClientRects().length > 0 && getComputedStyle(el).visibility !== 'hidden';
  const phone = () => window.matchMedia('(max-width: 900px)').matches;
  // go to another route of the single-page app and wait until it has rendered
  const go = async (hash) => {
    if (location.hash === hash) return;
    location.hash = hash; await sleep(80);
    for (let i = 0; i < 100 && window.__trReady !== true; i++) await sleep(50);
    await sleep(200);
  };
  const mod = (name) => import(new URL(`js/${name}.js`, document.baseURI).href); // the same module instances the app uses
  const wipe = () => { for (const k of ['tr-alerts', 'tr-saved-scans', 'tr-watchlist']) localStorage.removeItem(k); };
  const badge = () => { const b = $('#bell-badge'); return b.hidden ? 0 : Number(b.textContent); };
  return { sleep, $, $$, shown, phone, go, mod, wipe, badge };
};
const run = (fn, ...args) => `(async () => { const H = (${helpers.toString()})(); try { return await (${fn.toString()})(H, ...${JSON.stringify(args)}); } catch (err) { return 'check crashed: ' + (err && err.stack || err); } })()`;

// ---------- navigation ----------
async function navCheck(H) {
  const { $, $$, shown, sleep, go } = H; const e = [];
  const tools = $('#nav-tools-btn'), learn = $('#nav-learn-btn'), toolsMenu = $('#nav-tools'), learnMenu = $('#nav-learn');
  const routes = $$('.site-nav a[data-route]').map((a) => a.dataset.route);
  for (const r of ['', 'scanner', 'companion', 'portfolio', 'whatif', 'compare', 'signals', 'learn', 'glossary', 'alerts', 'settings']) if (!routes.includes(r)) e.push(`nav has no link for route "${r}"`);
  if ($('#bell')?.getAttribute('href') !== '#/alerts' || !shown($('#bell'))) e.push('bell button missing or not linking to #/alerts');
  if ($('.site-nav a.active')?.dataset.route !== 'signals' || $('.site-nav a.active').getAttribute('aria-current') !== 'page') e.push('Signal check link not marked as the current page');

  if (!H.phone()) {
    if (!tools.classList.contains('active') || learn.classList.contains('active')) e.push('Tools group not marked active on a child route');
    if (shown(toolsMenu) || tools.getAttribute('aria-expanded') !== 'false') e.push('Tools menu open before any click');
    if (shown($('.site-nav .nav-alerts'))) e.push('text Alerts link should be hidden on desktop (the bell replaces it)');
    tools.click();
    if (!shown(toolsMenu) || tools.getAttribute('aria-expanded') !== 'true') e.push('click did not open the Tools menu');
    if ($$('a', toolsMenu).filter(shown).length !== 3) e.push('Tools menu should show 3 links');
    learn.click();
    if (shown(toolsMenu) || !shown(learnMenu)) e.push('opening Learn did not close Tools');
    learn.focus();
    learn.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    if (shown(learnMenu) || learn.getAttribute('aria-expanded') !== 'false') e.push('Escape did not close the Learn menu');
    if (document.activeElement !== learn) e.push('Escape did not return focus to the Learn button');
    tools.focus();
    tools.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
    if (!shown(toolsMenu) || document.activeElement !== $$('a', toolsMenu)[0]) e.push('ArrowDown did not open Tools and focus its first link');
    document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
    if (document.activeElement !== $$('a', toolsMenu)[1]) e.push('ArrowDown did not move to the second link');
    $('#app').click();
    if (shown(toolsMenu)) e.push('a click outside did not close the Tools menu');
    learn.click();
    $('a[data-route="glossary"]', learnMenu).click();
    await sleep(80); for (let i = 0; i < 100 && window.__trReady !== true; i++) await sleep(50);
    if (!/^#\/glossary/.test(location.hash)) e.push('Glossary link did not navigate: ' + location.hash);
    if (shown(learnMenu)) e.push('menu stayed open after choosing a link');
    if (!learn.classList.contains('active') || tools.classList.contains('active')) e.push('Learn group not active on the glossary route');
    await go('#/alerts');
    if (!$('#bell').classList.contains('active') || $('#bell').getAttribute('aria-current') !== 'page') e.push('bell not marked active on the alerts page');
    await go('#/signals');
    tools.click(); // left open for the screenshot
  } else {
    const toggle = $('#nav-toggle'), nav = $('#site-nav');
    if (shown(nav)) e.push('phone menu visible before it was opened');
    if (!shown(toggle)) e.push('menu button not visible on a phone');
    toggle.click();
    if (!shown(nav) || toggle.getAttribute('aria-expanded') !== 'true') e.push('menu button did not open the menu');
    const hiddenLinks = $$('.site-nav a[data-route]').filter((a) => !shown(a)).map((a) => a.textContent.trim());
    if (hiddenLinks.length) e.push('links not visible in the phone menu: ' + hiddenLinks.join(', '));
    if ($$('.nav-group-title').filter(shown).length !== 2) e.push('group headings (Tools, Learn) not shown in the phone menu');
    if ($$('.nav-group-btn').some(shown)) e.push('dropdown buttons should not show in the phone menu');
    if (!$('#nav-tools-title').classList.contains('active')) e.push('Tools heading not marked active');
    $('.site-nav a[data-route="glossary"]').click();
    await sleep(80); for (let i = 0; i < 100 && window.__trReady !== true; i++) await sleep(50);
    if (!/^#\/glossary/.test(location.hash)) e.push('phone menu link did not navigate');
    if (shown(nav)) e.push('phone menu stayed open after choosing a link');
    await go('#/signals');
    toggle.click(); // left open for the screenshot
  }
  return e.join('; ');
}

// ---------- alerts page: create / pause / edit / delete, toast + badge, notifications ----------
async function alertsPageCheck(H, sample) {
  const { $, $$, shown, sleep } = H; const e = [];
  const alerts = await H.mod('alerts');
  const submit = async () => { $('#al-form').requestSubmit(); await sleep(350); };
  if ($('#al-sym').value !== sample) e.push('?add= did not prefill the symbol: ' + $('#al-sym').value);
  if (!/only work while Trend Radar is open/.test($('.al-limits').textContent)) e.push('the "only while the site is open" explanation is missing');
  if (alerts.getRules().length) e.push('rules left over from an earlier check');

  // an invalid draft is refused with a message
  $('#al-type').value = 'price_above'; $('#al-type').dispatchEvent(new Event('change', { bubbles: true }));
  $('#al-value').value = ''; await submit();
  if (alerts.getRules().length || !$('#al-msg').classList.contains('bad')) e.push('an alert without a price was accepted');

  // price above a level far below the close: it must trigger on the end-of-day data right away
  $('#al-value').value = '0.01'; await submit();
  if (alerts.getRules().length !== 1) e.push('rule not created');
  if ($$('#al-rules .al-rule').length !== 1) e.push('rule not listed');
  if (!/already true/.test($('#al-msg').textContent)) e.push('no "already true" message: ' + $('#al-msg').textContent);
  const toast = $('.toasts .toast');
  if (!toast || !toast.textContent.includes(sample)) e.push('no toast for the triggered alert');
  if (H.badge() !== 1) e.push('bell badge should show 1, shows ' + H.badge());
  if (!/1 new/.test($('#bell').getAttribute('aria-label'))) e.push('bell label does not announce the new alert');
  if (!shown($('#al-away')) || $$('#al-away .al-hist-item').length !== 1) e.push('triggered alert not listed at the top');
  if (alerts.getHistory()[0]?.source !== 'eod' || !/closed at/.test(alerts.getHistory()[0].text)) e.push('history entry wrong: ' + JSON.stringify(alerts.getHistory()[0]));
  // evaluating again must not trigger the same rule twice on the same day
  const again = await alerts.evaluateEod();
  if (again.length || alerts.getHistory().length !== 1) e.push('rule triggered twice for the same day');

  // pause / resume
  const btn = (act) => $(`#al-rules [data-act="${act}"]`);
  btn('pause').click(); await sleep(50);
  if (!alerts.getRules()[0].paused || !/Paused/.test($('#al-rules').textContent) || btn('pause').textContent !== 'Resume') e.push('pause did not work');
  btn('pause').click(); await sleep(150);
  if (alerts.getRules()[0].paused || !/Active/.test($('#al-rules').textContent)) e.push('resume did not work');

  // edit: becomes "price below 0.01", which is not true, so nothing new triggers
  btn('edit').click(); await sleep(50);
  if ($('#al-submit').textContent !== 'Save changes' || $('#al-value').value !== '0.01' || $('#al-sym').value !== sample) e.push('edit did not load the rule into the form');
  $('#al-type').value = 'price_below'; $('#al-type').dispatchEvent(new Event('change', { bubbles: true })); await submit();
  if (alerts.getRules().length !== 1 || alerts.getRules()[0].type !== 'price_below') e.push('edit did not save');
  if (alerts.getHistory().length !== 1) e.push('a price-below rule that is not true triggered');
  if ($('#al-submit').textContent !== 'Add alert') e.push('form did not leave edit mode');

  // a second rule for the watchlist; price types must be unavailable for it
  $('input[name="al-scope"][value="watchlist"]').click(); await sleep(30);
  if (shown($('#al-sym-field')) || !$('#al-type option[value="price_above"]').disabled) e.push('watchlist scope did not hide the symbol / disable price types');
  $('#al-type').value = 'signal_bullish'; $('#al-type').dispatchEvent(new Event('change', { bubbles: true })); await submit();
  if (alerts.getRules().length !== 2 || alerts.getRules()[1].target !== alerts.WATCHLIST) e.push('watchlist rule not created');
  for (const t of alerts.RULE_TYPES) { const r = alerts.validateRule({ type: t.id, target: sample, value: 5, signal: 'golden_cross' }); if (r.error) e.push(`rule type ${t.id} rejected: ${r.error}`); }
  if (!alerts.validateRule({ type: 'price_above', target: 'NOPE!', value: 5 }, new Map([[sample, {}]])).error) e.push('unknown symbol accepted');

  // delete needs two presses
  btn('delete').click(); await sleep(30);
  if (alerts.getRules().length !== 2) e.push('delete did not ask for confirmation');
  btn('delete').click(); await sleep(80);
  if (alerts.getRules().length !== 1 || $$('#al-rules .al-rule').length !== 1) e.push('delete did not remove the rule');

  // notifications: whatever this browser allows, the buttons must not break anything
  const panel = $('[data-notify-panel]'), status = () => $('[data-notify-status]').textContent;
  if (!/Browser notifications: (on|off|blocked|not available)/.test(status())) e.push('notification status missing: ' + status());
  const toggle = $('[data-notify-toggle]');
  if (shown(toggle)) { toggle.click(); await sleep(400); }
  $('[data-notify-test]').click(); await sleep(100);
  if (!$$('.toasts .toast').some((t) => /Test alert/.test(t.textContent))) e.push('test button showed no in-app message');
  if (!$('[data-notify-msg]').textContent.trim()) e.push('test button gave no feedback');
  // denied
  const real = Object.getOwnPropertyDescriptor(window, 'Notification');
  try {
    Object.defineProperty(window, 'Notification', { configurable: true, writable: true, value: { permission: 'denied', requestPermission: () => Promise.resolve('denied') } });
    alerts.setNotifyEnabled(true); await sleep(30);
    if (panel.dataset.state !== 'denied' || !/blocked/.test(status()) || shown(toggle)) e.push('denied permission not explained: ' + status());
    if (alerts.notifyEnabled()) e.push('notifications count as enabled although the permission is denied');
    if (alerts.sendTest() !== false) e.push('a notification was "sent" without permission');
    // unsupported
    Object.defineProperty(window, 'Notification', { configurable: true, writable: true, value: undefined });
    alerts.setNotifyEnabled(false); await sleep(30);
    if (panel.dataset.state !== 'unsupported' || !/not available/.test(status())) e.push('unsupported browser not explained: ' + status());
    if ((await alerts.requestNotifyPermission()) !== 'unsupported') e.push('requestNotifyPermission should report unsupported');
    $('[data-notify-test]').click();
  } finally { if (real) Object.defineProperty(window, 'Notification', real); alerts.setNotifyEnabled(false); }
  $$('.toasts .toast-close').slice(1).forEach((b) => b.click());
  H.wipe(); // the page keeps showing what was built; storage is clean for the next check
  return e.join('; ');
}

// ---------- "while you were away": rules that existed before new data arrived ----------
async function awayCheck(H, sample) {
  const { $, $$, shown, sleep, go } = H; const e = [];
  H.wipe();
  const alerts = await H.mod('alerts');
  const core = await (await H.mod('data')).loadCore();
  const bull = core.rows.find((r) => r.type === 'stock' && r.symbol !== sample && r.signals.some((s) => s.days_ago > 0 && /^(golden_cross|new_52w_high|macd_bull_cross|pullback_bounce|cross_above_200|rsi_oversold|volume_surge_up)$/.test(s.id)));
  const rule = (id, type, target, extra = {}) => ({ id, type, target, paused: false, created: 1, seenAsOf: '2020-01-02', fired: {}, on: {}, ...extra });
  const rules = [rule('t-price', 'price_above', sample, { value: 0.01 }), rule('t-paused', 'price_above', sample, { value: 0.02, paused: true }), rule('t-move', 'day_move', sample, { value: 99.5 })];
  if (bull) { localStorage.setItem('tr-watchlist', JSON.stringify([bull.symbol])); rules.push(rule('t-bull', 'signal_bullish', '*watchlist')); }
  localStorage.setItem('tr-alerts', JSON.stringify({ v: 1, rules, history: [], notify: false }));
  $$('.toasts .toast').forEach((t) => t.remove());
  const found = await alerts.evaluateEod(core, { away: true }); // what the app does on every load
  const want = 1 + (bull ? bull.signals.filter((s) => /^(golden_cross|new_52w_high|macd_bull_cross|pullback_bounce|cross_above_200|rsi_oversold|volume_surge_up)$/.test(s.id)).length : 0);
  if (found.length !== want) e.push(`expected ${want} triggers, got ${found.length}: ${found.map((f) => f.text).join(' | ')}`);
  if (found.some((f) => f.ruleId === 't-paused')) e.push('a paused rule triggered');
  if (found.some((f) => f.ruleId === 't-move')) e.push('a ±99.5% day-move rule triggered');
  if (H.badge() !== want) e.push(`bell badge should show ${want}, shows ${H.badge()}`);
  const toast = $('.toasts .toast');
  if (!toast) e.push('no toast after the load-time check');
  else if (want > 1 && !/While you were away/.test(toast.textContent)) e.push('toast does not say "While you were away": ' + toast.textContent.trim().slice(0, 120));
  if ((await alerts.evaluateEod(core, { away: true })).length) e.push('second evaluation triggered again');
  await go('#/alerts');
  if (!shown($('#al-away')) || !/While you were away/.test($('#h-away')?.textContent || '')) e.push('"While you were away" list missing on the alerts page');
  if ($$('#al-away .al-hist-item').length !== want) e.push('away list has ' + $$('#al-away .al-hist-item').length + ' items, expected ' + want);
  if (H.badge() !== 0) e.push('badge not cleared by opening the alerts page');
  if ($$('#al-rules .al-rule').length !== rules.length || $$('#al-rules .al-rule.paused').length !== 1) e.push('rules list wrong');
  // live prices: a tick through the level triggers once; wobbling around it the same day does not trigger again
  const close = core.rowBySymbol.get(sample).close;
  localStorage.setItem('tr-alerts', JSON.stringify({ v: 1, rules: [rule('t-live', 'price_above', sample, { value: close * 1.5 }), rule('t-livemove', 'day_move', sample, { value: 30 })], history: [], notify: false }));
  if ((await alerts.evaluateEod(core)).length) e.push('a price level 50% above the close triggered on the daily data');
  alerts.onLivePrice(sample, close * 1.2, close);
  if (alerts.getHistory().length) e.push('live price below the level (and a +20% move under a 30% limit) triggered');
  alerts.onLivePrice(sample, close * 1.6);
  let hist = alerts.getHistory();
  if (hist.length !== 2 || hist.some((h) => h.source !== 'live') || !hist.some((h) => /is trading at/.test(h.text)) || !hist.some((h) => /today/.test(h.text))) e.push('live price through the level should trigger the price and the day-move rule: ' + JSON.stringify(hist.map((h) => h.text)));
  alerts.onLivePrice(sample, close * 1.4); alerts.onLivePrice(sample, close * 1.7);
  if (alerts.getHistory().length !== 2) e.push('live rules triggered twice on the same day');
  if ((await alerts.evaluateEod(core)).length) e.push('daily check re-triggered after the live trigger');
  await sleep(50);
  H.wipe();
  return e.join('; ');
}

// ---------- saved scans ----------
async function savedScanCheck(H) {
  const { $, $$, shown, sleep, go } = H; const e = [];
  H.wipe();
  await go('#/'); await go('#/scanner?trend=up');
  const rows = () => $$('#scan-table tbody tr').filter((tr) => tr.children.length > 2);
  const n = rows().length;
  if (!$('#saved-none')) e.push('saved scans not empty at the start');
  $('#save-open').click();
  if (!shown($('#save-form')) || !/Uptrend/.test($('#save-name').value)) e.push('save form did not open with a suggested name: ' + $('#save-name').value);
  $('#save-name').value = 'Smoke <scan>'; $('#save-form').requestSubmit(); await sleep(60);
  let saved = JSON.parse(localStorage.getItem('tr-saved-scans') || '{}').scans || [];
  if (saved.length !== 1 || saved[0].qs !== 'trend=up' || saved[0].seen.length !== n) e.push('scan not stored correctly: ' + JSON.stringify(saved).slice(0, 200));
  if (shown($('#save-form'))) e.push('save form stayed open');
  // "reload": leave the page and come back; the scan must be listed from storage
  await go('#/'); await go('#/scanner');
  let b = $('[data-saved]');
  if (!b || !b.textContent.includes('Smoke <scan>')) e.push('saved scan not listed after coming back');
  else {
    if (b.querySelector('.new-count')) e.push('"new" count shown although nothing changed');
    if (b.getAttribute('aria-pressed') !== 'false') e.push('saved scan marked active on the unfiltered scanner');
    b.click(); await sleep(60);
    if (!/trend=up/.test(location.hash) || rows().length !== n) e.push('opening the saved scan did not apply its filters');
    if (!/Nothing new/.test($('#scan-new').textContent)) e.push('no "nothing new" note');
    if ($('[data-saved]').getAttribute('aria-pressed') !== 'true') e.push('open saved scan not marked active');
  }
  // delete (two presses), then save again
  $('[data-del-saved]').click(); await sleep(30);
  if (!$('[data-saved]')) e.push('delete did not ask for confirmation');
  $('[data-del-saved]').click(); await sleep(60);
  if ($('[data-saved]') || (JSON.parse(localStorage.getItem('tr-saved-scans')).scans || []).length) e.push('saved scan not deleted');
  $('#save-open').click(); $('#save-name').value = 'Uptrends'; $('#save-form').requestSubmit(); await sleep(60);
  // pretend two of today's matches were not there last time
  if (n >= 2) {
    const st = JSON.parse(localStorage.getItem('tr-saved-scans'));
    const dropped = st.scans[0].seen.splice(0, 2);
    localStorage.setItem('tr-saved-scans', JSON.stringify(st));
    await go('#/'); await go('#/scanner');
    b = $('[data-saved]');
    if (!/2 new/.test(b?.querySelector('.new-count')?.textContent || '')) e.push('saved scan button does not say "2 new": ' + b?.textContent);
    b.click(); await sleep(60);
    const fresh = $$('#scan-table tbody tr.is-new');
    if (fresh.length !== 2 || !dropped.every((s) => fresh.some((tr) => tr.querySelector('.sym').textContent === s))) e.push('new stocks not highlighted');
    if (!/2 new/.test($('#scan-new').textContent) || !dropped.every((s) => $('#scan-new').textContent.includes(s))) e.push('note does not name the new stocks');
    if (JSON.parse(localStorage.getItem('tr-saved-scans')).scans[0].seen.length !== n) e.push('opening did not store the current matches');
    if ($('[data-saved] .new-count')) e.push('"new" count still on the button after opening');
  }
  H.wipe();
  return e.join('; ');
}

// ---------- stock page: action links + earnings badge / hint ----------
async function stockCheck(H, sample) {
  const { $, shown, sleep } = H; const e = [];
  const want = { 'act-alert': `#/alerts?add=${sample}`, 'act-portfolio': `#/portfolio?add=${sample}`, 'act-compare': `#/compare?s=${sample},SPY`, 'act-whatif': `#/whatif?s=${sample}` };
  for (const [id, href] of Object.entries(want)) { const a = $('#' + id); if (!a || a.getAttribute('href') !== href || !shown(a)) e.push(`${id}: expected ${href}, got ${a && a.getAttribute('href')}`); }
  if (!shown($('#star')) || $('#star').closest('.sh-actions') !== $('#act-alert').closest('.sh-actions')) e.push('actions are not next to the watchlist star');
  const earn = await H.mod('earnings');
  const cal = await earn.getEarnings(); await sleep(100);
  if (!['data', 'live', null].includes(cal.source) || !(cal.bySymbol instanceof Map) || !Array.isArray(cal.items)) e.push('getEarnings() has the wrong shape');
  const today = earn.todayEt(), it = await earn.nextEarnings(sample);
  if (!cal.source) {
    if (!shown($('#earn-hint')) || !/need a Finnhub key/.test($('#earn-hint').textContent)) e.push('no quiet earnings hint without a calendar');
    if ($('.earn-badge')) e.push('earnings badge shown without a calendar');
    if (it !== null) e.push('nextEarnings should be null without a calendar');
  } else {
    if (shown($('#earn-hint'))) e.push('earnings hint shown although a calendar exists');
    const html = earn.earningsBadgeHtml(it, today);
    if (!!html !== !!$('#earn-slot .earn-badge')) e.push('stock header badge does not match the calendar: ' + JSON.stringify(it));
    if (html && !/^Earnings (today|tomorrow|in \d+ days)/.test($('#earn-slot .earn-badge').textContent.trim())) e.push('badge text: ' + $('#earn-slot .earn-badge').textContent);
    if (earn.isSoon(it, today) !== !!$('.says .earn-says')) e.push('"earnings soon" sentence does not match the calendar');
  }
  // the helpers themselves
  const mk = (d) => ({ symbol: 'X', date: d, hour: 'amc' });
  if (earn.earningsBadgeHtml(mk('2026-03-13'), '2026-03-10').replace(/<[^>]+>/g, '') !== 'Earnings in 3 days · after close') e.push('earningsBadgeHtml text wrong: ' + earn.earningsBadgeHtml(mk('2026-03-13'), '2026-03-10').replace(/<[^>]+>/g, ''));
  if (earn.earningsBadgeHtml(mk('2026-03-25'), '2026-03-10') !== '' || earn.earningsBadgeHtml(mk('2026-03-09'), '2026-03-10') !== '' || earn.earningsBadgeHtml(null, '2026-03-10') !== '') e.push('badge should be empty outside 0-14 days');
  if (!earn.isSoon(mk('2026-03-10'), '2026-03-10') || !earn.isSoon(mk('2026-03-16'), '2026-03-10') || earn.isSoon(mk('2026-03-17'), '2026-03-10') || earn.isSoon(mk('2026-03-09'), '2026-03-10') || !earn.isSoon(mk('2026-03-17'), '2026-03-10', 14)) e.push('isSoon boundaries wrong');
  return e.join('; ');
}

// ---------- overview watchlist + scanner filter: earnings markers, or the quiet hint ----------
async function earningsListsCheck(H, sample) {
  const { $, $$, shown, sleep, go } = H; const e = [];
  H.wipe();
  const earn = await H.mod('earnings'), store = await H.mod('store');
  const cal = await earn.getEarnings(), today = earn.todayEt();
  const core = await (await H.mod('data')).loadCore();
  const soon = cal.items.filter((it) => earn.isSoon(it, today) && core.rowBySymbol.has(it.symbol)).map((it) => it.symbol);
  if (shown($('#wl-earnings'))) e.push('upcoming-earnings box shown for an empty watchlist');
  for (const s of [...new Set([sample, ...soon.slice(0, 2)])]) store.toggleWatch(s);
  await sleep(250);
  const box = $('#wl-earnings');
  if (!shown(box) || !/Upcoming earnings for your watchlist/i.test(box.textContent)) e.push('"Upcoming earnings for your watchlist" missing');
  if (!cal.source) { if (!/need a Finnhub key/.test(box.textContent)) e.push('overview: no quiet hint without a calendar'); }
  else if (soon.length) {
    if (!$$('.earn-list li', box).some((li) => li.textContent.includes(soon[0]))) e.push('upcoming list does not name ' + soon[0]);
    if (!$(`#watchlist tr[data-sym="${soon[0]}"] .earn-badge`)) e.push('watchlist row has no earnings marker for ' + soon[0]);
  }
  const overviewOk = e.length === 0;
  // scanner
  await go('#/scanner?earn=1'); await sleep(150);
  const rows = $$('#scan-table tbody tr').filter((tr) => tr.children.length > 2);
  if (!cal.source) {
    if (!$('#f-earn').disabled || !shown($('#earn-hint')) || !/need a Finnhub key/.test($('#earn-hint').textContent)) e.push('scanner: earnings filter should be disabled with a quiet hint');
    if (rows.length) e.push('scanner: earnings filter matched rows without a calendar');
  } else {
    if ($('#f-earn').disabled || !$('#f-earn').checked) e.push('scanner: earnings filter not restored from the URL');
    if (rows.length !== new Set(soon.filter((s) => core.rowBySymbol.get(s).type === 'stock')).size) e.push(`scanner: earnings filter shows ${rows.length} rows, calendar has ${soon.length} soon`);
    if (rows.some((tr) => !tr.querySelector('th .earn-badge.soon'))) e.push('scanner: a filtered row has no earnings marker');
    $('#f-earn').click(); await sleep(60);
    if (/earn=1/.test(location.hash)) e.push('scanner: unticking the earnings filter did not update the URL');
    if (soon.length && !$$('#scan-table tbody th .earn-badge').length) e.push('scanner: no earnings markers in the unfiltered table');
    $('#f-earn').click(); await sleep(60);
  }
  if (overviewOk) { await go('#/'); await sleep(250); } // the screenshot shows the overview with the watchlist
  H.wipe();
  return e.join('; ');
}

// ---------- settings: notifications section ----------
async function settingsCheck(H) {
  const { $, $$, shown, sleep } = H; const e = [];
  const sec = $('#notifications');
  if (!sec || !/Notifications/.test(sec.querySelector('h2').textContent)) return 'settings has no Notifications section';
  if (!/Browser notifications: (on|off|blocked|not available)/.test($('[data-notify-status]', sec).textContent)) e.push('permission status missing');
  if (!$('a[href="#/alerts"]', sec)) e.push('no link to the alerts page');
  const toggle = $('[data-notify-toggle]', sec);
  if (shown(toggle)) { toggle.click(); await sleep(400); }
  $('[data-notify-test]', sec).click(); await sleep(100);
  if (!$$('.toasts .toast').some((t) => /Test alert/.test(t.textContent))) e.push('test button showed no in-app message');
  if (!$('[data-notify-msg]', sec).textContent.trim()) e.push('no feedback after the test');
  H.wipe();
  return e.join('; ');
}

// ---------- optional, with a real key in env TR_FINNHUB_KEY: the calendar built from Finnhub (one request) ----------
async function liveEarningsCheck(H, sample, key) {
  const { $, sleep } = H; const e = [];
  const earn = await H.mod('earnings');
  let cal = await earn.getEarnings();
  for (let i = 0; i < 40 && !cal.source; i++) { await sleep(250); cal = await earn.getEarnings(); }
  if (!cal.source) e.push('no earnings calendar even with a key');
  else {
    if (!cal.items.length) e.push('calendar is empty');
    if (cal.items.some((it) => !/^\d{4}-\d{2}-\d{2}$/.test(it.date) || !['bmo', 'amc', 'dmh', ''].includes(it.hour))) e.push('calendar items have the wrong shape');
    const cache = JSON.parse(localStorage.getItem('tr-earnings-cache') || 'null');
    if (cal.source === 'live' && !(cache && cache.live && cache.live.items.length === cal.items.length)) e.push('live calendar not cached in tr-earnings-cache');
    if (JSON.stringify(cache || '').includes(key)) e.push('key leaked into the earnings cache');
    await H.go('#/scanner'); await sleep(400);
    if ($('#f-earn').disabled) e.push('scanner earnings filter disabled although a calendar exists');
  }
  if (document.body.innerHTML.includes(key)) e.push('key leaked into the page');
  localStorage.removeItem('tr-finnhub-key'); localStorage.removeItem('tr-earnings-cache');
  return e.join('; ');
}

export default (q, sample) => [
  { name: 'nav-menus', url: `${q}#/signals`, check: run(navCheck) },
  { name: 'alerts-page', url: `${q}#/alerts?add=${sample}`, wait: 700, check: run(alertsPageCheck, sample) },
  { name: 'alerts-away', url: `${q}#/`, wait: 700, check: run(awayCheck, sample) },
  { name: 'alerts-saved-scan', url: `${q}#/scanner`, check: run(savedScanCheck) },
  { name: 'alerts-stock-actions', url: `${q}#/stock/${sample}`, wait: 1500, check: run(stockCheck, sample) },
  { name: 'alerts-earnings-lists', url: `${q}#/`, wait: 700, check: run(earningsListsCheck, sample) },
  { name: 'alerts-settings', url: `${q}#/settings`, check: run(settingsCheck) },
  // never put the key in a file: it comes from the environment of one command
  ...(/^[A-Za-z0-9]+$/.test(process.env.TR_FINNHUB_KEY || '') ? [{ name: 'alerts-live-earnings', url: `${q}#/stock/${sample}`, key: process.env.TR_FINNHUB_KEY, wait: 4000,
    check: run(liveEarningsCheck, sample, process.env.TR_FINNHUB_KEY) }] : []),
];
