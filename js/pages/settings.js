// Settings: Finnhub key, notifications, theme, watchlist.
import { esc } from '../util.js';
import { getKey, setKey, getTheme, setTheme, getWatchlist, clearWatchlist, onStoreChange } from '../store.js';
import * as live from '../live.js';
import { notifyPanelHtml, wireNotifyPanel } from './alerts.js';
import { getRules } from '../alerts.js';

export async function render(el) {
  const key = getKey();
  el.innerHTML = `
  <div class="page-head"><div><h1>Settings</h1><p class="muted">Everything here is stored only in this browser on this device.</p></div></div>

  <section class="card" aria-labelledby="h-live">
    <h2 id="h-live">Live data (optional)</h2>
    <p>Trend Radar works fully without this, using prices from the end of the last trading day. With a free Finnhub key it also shows <b>live prices</b>, the real market open/closed status, <b>news</b>, earnings dates (when the daily data has none) and live checks of your price alerts.</p>
    <ol class="steps">
      <li>Go to <a href="https://finnhub.io/register" target="_blank" rel="noopener noreferrer">finnhub.io</a> and sign up (free, no credit card).</li>
      <li>After signing in, open the <a href="https://finnhub.io/dashboard" target="_blank" rel="noopener noreferrer">dashboard</a>.</li>
      <li>Copy the value shown under <b>API key</b>.</li>
      <li>Paste it below, press <b>Test</b>, then <b>Save</b>.</li>
    </ol>
    <form id="key-form" class="key-form" autocomplete="off">
      <label class="field grow"><span>Finnhub API key</span>
        <input type="password" id="key-input" value="${esc(key)}" placeholder="Paste your key here" spellcheck="false" autocomplete="off" autocapitalize="off"></label>
      <button type="button" class="btn ghost" id="key-show" aria-pressed="false">Show</button>
      <button type="button" class="btn ghost" id="key-test">Test</button>
      <button type="submit" class="btn">Save</button>
      <button type="button" class="btn ghost danger" id="key-remove" ${key ? '' : 'hidden'}>Remove key</button>
    </form>
    <p id="key-msg" class="form-msg" role="status" aria-live="polite"></p>
    <p class="muted small">🔒 The key stays in this browser only (localStorage). It is sent to finnhub.io when asking for live data and nowhere else. It is not part of the website's files and is never uploaded. On a shared computer, remove it when you are done.</p>
    <p class="muted small">Free-plan limits: 60 requests per minute and live trades for up to 50 symbols. Trend Radar stays below both. Live prices from the free plan can differ slightly from the official close.</p>
  </section>

  <section class="card" aria-labelledby="h-notif" id="notifications">
    <h2 id="h-notif">Notifications</h2>
    <p>You have <b>${getRules().length}</b> alert${getRules().length === 1 ? '' : 's'} set up. <a href="#/alerts">Manage alerts →</a></p>
    ${notifyPanelHtml()}
  </section>

  <section class="card" aria-labelledby="h-theme">
    <h2 id="h-theme">Appearance</h2>
    <div class="seg" role="group" aria-label="Theme">
      <button type="button" data-theme-btn="dark" aria-pressed="${getTheme() === 'dark'}">Dark</button>
      <button type="button" data-theme-btn="light" aria-pressed="${getTheme() === 'light'}">Light</button>
    </div>
  </section>

  <section class="card" aria-labelledby="h-wl">
    <h2 id="h-wl">Watchlist</h2>
    <p id="wl-info"></p>
    <button type="button" class="btn ghost danger" id="wl-clear">Clear watchlist</button>
    <p id="wl-msg" class="form-msg" role="status" aria-live="polite"></p>
  </section>

  <section class="card" aria-labelledby="h-about">
    <h2 id="h-about">About</h2>
    <p>Trend Radar is a personal, educational tool. It is <b>not financial advice</b>, and nothing here is a recommendation to buy or sell. Daily data: Yahoo Finance (end-of-day, adjusted for splits and dividends). Live data: Finnhub (optional).</p>
    <p class="muted small">Charts: <a href="https://www.tradingview.com/" target="_blank" rel="noopener">TradingView Lightweight Charts™</a>, Copyright © 2025 TradingView, Inc., used under the Apache License 2.0 (<a href="vendor/LICENSE">license</a>, <a href="vendor/NOTICE">notice</a>).</p>
  </section>`;

  const $ = (s) => el.querySelector(s);
  const msg = (text, cls = '') => { const m = $('#key-msg'); m.textContent = text; m.className = `form-msg ${cls}`; };
  const input = $('#key-input');

  $('#key-show').addEventListener('click', (e) => {
    const show = input.type === 'password';
    input.type = show ? 'text' : 'password';
    e.currentTarget.textContent = show ? 'Hide' : 'Show'; e.currentTarget.setAttribute('aria-pressed', String(show));
  });
  async function test() {
    const k = input.value.trim();
    if (!k) { msg('Paste a key first.', 'bad'); return false; }
    msg('Testing the key…');
    try { await live.testKey(k); msg('✓ The key works. Press Save to start using it.', 'good'); return true; }
    catch (e) { msg(`✗ ${e.message || 'The test failed.'}`, 'bad'); return false; }
  }
  $('#key-test').addEventListener('click', test);
  $('#key-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const k = input.value.trim();
    if (!k) { msg('Paste a key first, or use "Remove key".', 'bad'); return; }
    setKey(k); $('#key-remove').hidden = false;
    msg('✓ Saved in this browser. Live data will appear on the Overview and stock pages.', 'good');
  });
  $('#key-remove').addEventListener('click', () => { setKey(''); input.value = ''; $('#key-remove').hidden = true; msg('Key removed. The app is back to end-of-day data.'); });

  el.querySelectorAll('[data-theme-btn]').forEach((b) => b.addEventListener('click', () => {
    setTheme(b.dataset.themeBtn);
    el.querySelectorAll('[data-theme-btn]').forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
  }));

  const wlInfo = () => { const w = getWatchlist(); $('#wl-info').textContent = w.length ? `${w.length} symbol${w.length === 1 ? '' : 's'}: ${w.join(', ')}` : 'Your watchlist is empty.'; $('#wl-clear').disabled = !w.length; };
  wlInfo();
  let armed = false;
  $('#wl-clear').addEventListener('click', (e) => {
    if (!armed) { armed = true; e.currentTarget.textContent = 'Press again to confirm'; setTimeout(() => { armed = false; const b = $('#wl-clear'); if (b) b.textContent = 'Clear watchlist'; }, 4000); return; }
    armed = false; clearWatchlist(); e.currentTarget.textContent = 'Clear watchlist'; $('#wl-msg').textContent = 'Watchlist cleared.';
  });
  const offNotify = wireNotifyPanel(el);
  const offStore = onStoreChange((w) => { if (w === 'watchlist') wlInfo(); });
  return () => { offNotify(); offStore(); };
}
