// Alerts page: create / pause / edit / delete rules, see what triggered, switch browser notifications on.
// The engine (storage, evaluation, toasts) is js/alerts.js.
import { esc, fmtPrice, pctHtml, stockHref } from '../util.js';
import { SIGNALS } from '../signals.js';
import { getWatchlist, onStoreChange } from '../store.js';
import { term } from '../terms.js';
import * as alerts from '../alerts.js';
import * as live from '../live.js';

const fmtWhen = (t) => { try { return new Date(t).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }); } catch { return ''; } };

// ---------- notifications panel (also used by Settings) ----------
export function notifyPanelHtml() {
  return `<div class="notify-panel" data-notify-panel>
    <p class="notify-status" data-notify-status></p>
    <p class="al-btn-row"><button type="button" class="btn" data-notify-toggle></button> <button type="button" class="btn ghost" data-notify-test>Send a test alert</button></p>
    <p class="form-msg" role="status" aria-live="polite" data-notify-msg></p>
    <p class="muted small">Notifications come from this page itself, so they only arrive while Trend Radar is open in a browser tab (the tab can be in the background). Nothing is sent to a server, and there are no e-mails or phone push messages.</p>
  </div>`;
}

export function wireNotifyPanel(root) {
  const box = root.querySelector('[data-notify-panel]');
  if (!box) return () => {};
  const status = box.querySelector('[data-notify-status]'), btn = box.querySelector('[data-notify-toggle]'), msg = box.querySelector('[data-notify-msg]');
  const say = (text, cls = '') => { msg.textContent = text; msg.className = `form-msg ${cls}`; };
  const paint = () => {
    const p = alerts.notifyPermission(), on = alerts.notifyEnabled();
    box.dataset.state = on ? 'on' : p;
    btn.hidden = p === 'unsupported' || p === 'denied';
    btn.textContent = on ? 'Turn off browser notifications' : 'Turn on browser notifications';
    btn.classList.toggle('ghost', on);
    btn.setAttribute('aria-pressed', String(on));
    status.innerHTML = p === 'unsupported' ? '<b>Browser notifications: not available.</b> This browser does not support them. Alerts inside Trend Radar (the bell and the pop-up message) still work.'
      : p === 'denied' ? '<b>Browser notifications: blocked.</b> Your browser is set to block notifications from this site. To allow them, open the site settings next to the address bar (the padlock or tune icon), set Notifications to Allow, and reload. Alerts inside Trend Radar still work.'
      : on ? '<b>Browser notifications: on.</b> When an alert triggers, your browser also shows a notification, even if you are looking at another tab or app.'
      : '<b>Browser notifications: off.</b> Alerts show up inside Trend Radar only (the bell and a pop-up message). Turn notifications on to also be told while you are in another tab.';
  };
  btn.addEventListener('click', async () => {
    if (alerts.notifyEnabled()) { alerts.setNotifyEnabled(false); say('Browser notifications are off.'); paint(); return; }
    say('');
    const p = await alerts.requestNotifyPermission(); // asks the browser; only ever called from this click
    paint();
    if (p === 'granted') say('✓ Notifications are on. Press "Send a test alert" to see one.', 'good');
    else if (p === 'denied') say('The browser did not allow notifications. Alerts inside Trend Radar still work.', 'bad');
    else if (p === 'unsupported') say('This browser does not support notifications.', 'bad');
    else say('No choice was made, so notifications stay off.');
  });
  box.querySelector('[data-notify-test]').addEventListener('click', () => {
    const sent = alerts.sendTest();
    say(sent ? 'Test sent: an in-app message and a browser notification.' : 'Test sent inside Trend Radar. Browser notifications are not on, so none was shown.');
  });
  paint();
  return onStoreChange((w) => { if (w === 'alerts') paint(); });
}

// ---------- page ----------
function histItem(h, isNew) {
  return `<li class="al-hist-item${isNew ? ' new' : ''}">
    <span class="al-hist-when muted small">${esc(fmtWhen(h.t))} · ${h.source === 'live' ? 'live price' : 'daily data'}${isNew ? ' <span class="al-new">new</span>' : ''}</span>
    <span class="al-hist-text">${esc(h.text)}</span>
    ${h.symbol ? `<a class="small" href="${stockHref(h.symbol)}">Open ${esc(h.symbol)} →</a>` : ''}</li>`;
}

export async function render(el, { core, query }) {
  const cleanups = [];
  const addSym = (query.get('add') || '').trim().toUpperCase();
  const prefill = addSym && core.info.has(addSym) ? addSym : '';
  const newIds = new Set(alerts.getHistory().filter((h) => !h.seen).map((h) => h.id));
  let editing = null;
  const opt = (dir) => SIGNALS.filter((s) => s.dir === dir).map((s) => `<option value="${s.id}">${esc(s.name)}</option>`).join('');

  el.innerHTML = `
  <div class="page-head"><div><h1>Alerts</h1><p class="muted">Tell Trend Radar what to look out for: a price level, a big daily move, a ${term('signal')}, or an upcoming ${term('earnings', 'earnings report')}. When it happens you get a message here.</p></div></div>

  <section class="card callout al-limits" aria-label="How alerts work">
    <p><b>Good to know: alerts only work while Trend Radar is open in a browser tab.</b> There is no server watching for you, so nothing is sent by e-mail or to your phone while the site is closed.</p>
    <p class="muted small">Each time you open the site it checks your alerts against the newest ${term('end-of-day', 'end-of-day data')} and shows what triggered while you were away. <span id="al-live-note"></span></p>
  </section>

  <section class="card al-away" id="al-away" aria-labelledby="h-away" hidden></section>

  <div class="grid cols-2 al-grid">
    <section class="card" aria-labelledby="h-new">
      <h2 id="h-new">New alert</h2>
      <form id="al-form" class="al-form" novalidate autocomplete="off">
        <fieldset class="field al-scope"><legend>Watch</legend>
          <label class="al-radio"><input type="radio" name="al-scope" value="one" checked> <span>One stock</span></label>
          <label class="al-radio"><input type="radio" name="al-scope" value="watchlist"> <span>Every stock in my watchlist <span class="muted" id="al-wl-count"></span></span></label>
        </fieldset>
        <label class="field" id="al-sym-field"><span>Symbol</span>
          <input type="text" id="al-sym" list="al-syms" placeholder="For example AAPL" spellcheck="false" autocapitalize="characters" maxlength="8" value="${esc(prefill)}"></label>
        <datalist id="al-syms">${core.universe.map((u) => `<option value="${esc(u.symbol)}">${esc(u.name || '')}</option>`).join('')}</datalist>
        <label class="field"><span>Alert me when</span>
          <select id="al-type">${alerts.RULE_TYPES.map((t) => `<option value="${t.id}">${esc(t.label)}</option>`).join('')}</select></label>
        <label class="field" id="al-value-field"><span id="al-value-label">Price in $</span>
          <input type="number" id="al-value" inputmode="decimal" step="any" min="0"></label>
        <label class="field" id="al-signal-field" hidden><span>Signal</span>
          <select id="al-signal"><optgroup label="Bullish">${opt('bullish')}</optgroup><optgroup label="Bearish">${opt('bearish')}</optgroup></select></label>
        <div class="al-actions"><button type="submit" class="btn" id="al-submit">Add alert</button> <button type="button" class="btn ghost" id="al-cancel" hidden>Cancel</button></div>
      </form>
      <p class="muted small" id="al-hint"></p>
      <p id="al-msg" class="form-msg" role="status" aria-live="polite"></p>
    </section>

    <section class="card" aria-labelledby="h-rules">
      <div class="card-head"><h2 id="h-rules">Your alerts</h2><span class="muted small" id="al-rule-count"></span></div>
      <div id="al-rules"></div>
    </section>
  </div>

  <section class="card" aria-labelledby="h-hist">
    <div class="card-head"><h2 id="h-hist">What triggered</h2><button type="button" class="btn small ghost" id="al-clear" hidden>Clear history</button></div>
    <div id="al-hist"></div>
  </section>

  <section class="card" aria-labelledby="h-notify">
    <h2 id="h-notify">Browser notifications (optional)</h2>
    ${notifyPanelHtml()}
  </section>`;

  const $ = (s) => el.querySelector(s);
  const msg = (text, cls = '') => { const m = $('#al-msg'); m.textContent = text; m.className = `form-msg ${cls}`; };
  const scope = () => el.querySelector('input[name="al-scope"]:checked').value;
  const typeDef = () => alerts.RULE_TYPES.find((t) => t.id === $('#al-type').value);

  function syncForm() {
    const t = typeDef(), wl = scope() === 'watchlist';
    $('#al-sym-field').hidden = wl;
    $('#al-value-field').hidden = !t.needs || t.needs === 'signal';
    $('#al-signal-field').hidden = t.needs !== 'signal';
    $('#al-value-label').textContent = t.needs === 'price' ? 'Price in $' : t.needs === 'pct' ? 'Move in % (up or down)' : 'Days ahead';
    $('#al-value').placeholder = t.needs === 'price' ? 'e.g. 250' : t.needs === 'pct' ? 'e.g. 5' : 'e.g. 7';
    // A price level only makes sense for one stock.
    [...$('#al-type').options].forEach((o) => { o.disabled = wl && (o.value === 'price_above' || o.value === 'price_below'); });
    if (wl && typeDef().needs === 'price') { $('#al-type').value = 'day_move'; syncForm(); return; }
    const n = getWatchlist().length;
    $('#al-wl-count').textContent = `(${n} now)`;
    const sym = $('#al-sym').value.trim().toUpperCase(), row = core.rowBySymbol.get(sym);
    const parts = [];
    if (wl) parts.push(n ? `Covers the ${n} stock${n === 1 ? '' : 's'} in your watchlist, and any you add later.` : 'Your watchlist is empty right now. The alert starts working as soon as you star a stock.');
    else if (row) parts.push(`${esc(sym)} (${esc(row.name)}) last closed at <b class="num">$${fmtPrice(row.close)}</b>, ${pctHtml(row.chg1d)} on the day.`);
    parts.push(t.live ? (live.hasKey() ? 'Checked against each daily close, and against live prices while the market is open.' : 'Checked against each daily close. With a free Finnhub key in <a href="#/settings">Settings</a> it is also checked against live prices while the market is open.')
      : t.id === 'earnings' ? 'Checked each time you open Trend Radar. You are told once per report.' : `Checked when new end-of-day data arrives (once per trading day).`);
    $('#al-hint').innerHTML = parts.join(' ');
  }

  function resetForm() {
    editing = null;
    $('#al-submit').textContent = 'Add alert'; $('#al-cancel').hidden = true; $('#h-new').textContent = 'New alert';
    $('#al-value').value = '';
    syncForm();
  }

  function drawRules() {
    const rules = alerts.getRules(), hist = alerts.getHistory();
    $('#al-rule-count').textContent = rules.length ? `${rules.filter((r) => !r.paused).length} active${rules.some((r) => r.paused) ? `, ${rules.filter((r) => r.paused).length} paused` : ''}` : '';
    if (!rules.length) { $('#al-rules').innerHTML = `<p class="muted">You have no alerts yet. Create one with the form${window.matchMedia('(max-width: 1080px)').matches ? ' above' : ' on the left'}, or press "Set alert" on any stock page.</p>`; return; }
    $('#al-rules').innerHTML = `<ul class="al-rules">${rules.map((r) => {
      const last = hist.find((h) => h.ruleId === r.id);
      const how = alerts.isLiveType(r.type) ? (live.hasKey() ? 'daily close + live prices' : 'daily close') : r.type === 'earnings' ? 'earnings calendar' : 'daily data';
      return `<li class="al-rule${r.paused ? ' paused' : ''}${editing === r.id ? ' editing' : ''}" data-rule="${esc(r.id)}">
        <div class="al-rule-main"><span class="al-rule-text">${esc(alerts.describeRule(r))}</span>
          <span class="muted small"><span class="al-state ${r.paused ? 'off' : 'on'}">${r.paused ? 'Paused' : 'Active'}</span> · checks ${how} · ${last ? `last triggered ${esc(fmtWhen(last.t))}` : 'not triggered yet'}</span></div>
        <div class="al-rule-btns">
          <button type="button" class="btn small ghost" data-act="pause" aria-pressed="${r.paused}">${r.paused ? 'Resume' : 'Pause'}</button>
          <button type="button" class="btn small ghost" data-act="edit">Edit</button>
          <button type="button" class="btn small ghost danger" data-act="delete">Delete</button></div></li>`;
    }).join('')}</ul>`;
  }

  function drawHistory() {
    const hist = alerts.getHistory();
    hist.forEach((h) => { if (!h.seen) newIds.add(h.id); });
    const fresh = hist.filter((h) => newIds.has(h.id)), old = hist.filter((h) => !newIds.has(h.id));
    const away = $('#al-away');
    away.hidden = !fresh.length;
    if (fresh.length) {
      const wasAway = fresh.some((h) => h.away);
      away.innerHTML = `<div class="card-head"><h2 id="h-away">${wasAway ? 'While you were away' : 'New alerts'}</h2><span class="muted small">${fresh.length} new</span></div>
        <ul class="al-hist">${fresh.map((h) => histItem(h, true)).join('')}</ul>`;
    }
    $('#al-clear').hidden = !hist.length;
    $('#al-hist').innerHTML = old.length ? `<ul class="al-hist">${old.slice(0, 40).map((h) => histItem(h, false)).join('')}</ul>${old.length > 40 ? `<p class="muted small">Showing the latest 40 of ${old.length}.</p>` : ''}`
      : `<p class="muted">${fresh.length ? 'Nothing older than the new alerts above.' : 'Nothing has triggered yet. When an alert fires it is listed here, newest first.'}</p>`;
  }

  function drawLiveNote() {
    const st = alerts.liveState();
    $('#al-live-note').innerHTML = !st.hasKey ? 'Price alerts are checked against each daily close; add a free Finnhub key in <a href="#/settings">Settings</a> to also have them checked against live prices while the market is open.'
      : st.symbols.length ? `While the US market is open, price and day-move alerts are also checked against live prices (up to ${st.max} symbols).${st.marketOpen ? '' : ' The market is closed right now.'}`
        : 'With your Finnhub key, price and day-move alerts are also checked against live prices while the US market is open.';
  }

  const drawAll = () => { drawRules(); drawHistory(); drawLiveNote(); };

  // ----- events -----
  $('#al-form').addEventListener('change', syncForm);
  $('#al-sym').addEventListener('input', syncForm);
  $('#al-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const draft = { type: $('#al-type').value, target: scope() === 'watchlist' ? alerts.WATCHLIST : $('#al-sym').value, value: $('#al-value').value, signal: $('#al-signal').value };
    const wasEditing = editing;
    const res = wasEditing ? alerts.updateRule(wasEditing, draft, core.info) : alerts.addRule(draft, core.info);
    if (res.error) { msg(res.error, 'bad'); return; }
    resetForm();
    const fired = await alerts.evaluateEod(core); // tells the user at once if it is already true on the latest data
    const mine = fired.filter((f) => f.ruleId === res.rule.id).length;
    msg(`✓ ${wasEditing ? 'Alert updated' : 'Alert added'}: ${alerts.describeRule(res.rule)}.${mine ? ' It is already true on the latest data, so it triggered right away.' : ''}`, 'good');
  });
  $('#al-cancel').addEventListener('click', () => { resetForm(); msg(''); drawRules(); });

  let armed = null;
  $('#al-rules').addEventListener('click', (e) => {
    const b = e.target.closest('[data-act]'); if (!b) return;
    const id = b.closest('[data-rule]').dataset.rule;
    const rule = alerts.getRules().find((r) => r.id === id); if (!rule) return;
    if (b.dataset.act === 'pause') {
      alerts.setPaused(id, !rule.paused);
      msg(rule.paused ? 'Alert resumed.' : 'Alert paused. It will not trigger until you resume it.');
      if (rule.paused) alerts.evaluateEod(core);
    } else if (b.dataset.act === 'edit') {
      editing = id;
      el.querySelector(`input[name="al-scope"][value="${rule.target === alerts.WATCHLIST ? 'watchlist' : 'one'}"]`).checked = true;
      if (rule.target !== alerts.WATCHLIST) $('#al-sym').value = rule.target;
      $('#al-type').value = rule.type; $('#al-value').value = rule.value ?? ''; if (rule.signal) $('#al-signal').value = rule.signal;
      $('#al-submit').textContent = 'Save changes'; $('#al-cancel').hidden = false; $('#h-new').textContent = 'Edit alert';
      syncForm(); drawRules(); msg('');
      $('#al-form').scrollIntoView({ block: 'center', behavior: 'smooth' }); $('#al-type').focus({ preventScroll: true });
    } else if (b.dataset.act === 'delete') {
      if (armed !== id) { armed = id; b.textContent = 'Press again to delete'; setTimeout(() => { if (armed === id) { armed = null; if (b.isConnected) b.textContent = 'Delete'; } }, 4000); return; }
      armed = null;
      if (editing === id) resetForm();
      alerts.deleteRule(id); msg('Alert deleted.');
    }
  });
  $('#al-clear').addEventListener('click', () => { newIds.clear(); alerts.clearHistory(); });

  cleanups.push(wireNotifyPanel(el));
  cleanups.push(onStoreChange((w) => { if (w === 'alerts' || w === 'watchlist' || w === 'key') { drawAll(); if (w !== 'alerts') syncForm(); } }));
  // Leaving the page counts as having seen everything listed on it.
  cleanups.push(() => alerts.markAllSeen());

  syncForm(); drawAll();
  if (prefill) msg(`Setting an alert for ${prefill}: choose what to watch for, then press "Add alert".`);
  else if (addSym) msg(`"${addSym}" is not in Trend Radar's list, so no symbol was filled in.`, 'bad');
  alerts.markAllSeen(); // the bell badge clears; the new ones stay highlighted on this page
  return () => cleanups.forEach((f) => { try { f(); } catch (e) { console.error(e); } });
}
