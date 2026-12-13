// Smoke test + screenshots, driven through the Chrome DevTools Protocol (no npm packages needed).
// Usage:  node tests/smoke.mjs [--data=tests/fixtures/data/] [--out=tests/screenshots] [--no-shots] [--only=scanner]
// It starts `python -m http.server` and headless Edge (or Chrome), loads every route at desktop and phone
// sizes, runs a few checks per page, collects console errors / exceptions / failed requests, and saves screenshots.
// Both processes it starts are stopped at the end.
import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync, existsSync, mkdtempSync, rmSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { tmpdir } from 'node:os';
import net from 'node:net';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const arg = (name, def) => { const a = process.argv.find((x) => x.startsWith(`--${name}=`)); return a ? a.slice(name.length + 3) : def; };
const dataPath = arg('data', 'tests/fixtures/data/');
const outDir = resolve(root, arg('out', 'tests/screenshots'));
const shots = !process.argv.includes('--no-shots');
const only = arg('only', '');
const sample = arg('symbol', 'AAPL');
const dotted = arg('dotted', 'BRK.B');

const BROWSERS = [process.env.BROWSER_BIN, 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', 'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Google/Chrome/Application/chrome.exe', '/usr/bin/google-chrome', '/usr/bin/chromium', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'].filter(Boolean);
const browser = BROWSERS.find((b) => existsSync(b));
if (!browser) { console.error('No Edge/Chrome found. Set BROWSER_BIN.'); process.exit(2); }

const freePort = () => new Promise((res, rej) => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => res(p)); }); s.on('error', rej); });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const VIEWS = [{ name: 'desktop', width: 1440, height: 900, mobile: false }, { name: 'phone', width: 390, height: 844, mobile: true }];
const q = `?data=${encodeURIComponent(dataPath)}`;
const noOverflow = `(document.documentElement.scrollWidth > window.innerWidth + 1 ? 'page scrolls horizontally: ' + document.documentElement.scrollWidth + ' > ' + window.innerWidth : '')`;
const PAGES = [
  { name: 'overview', url: `${q}#/`, check: `(() => { const e = []; const n = (s) => document.querySelectorAll(s).length;
      if (n('.index-card') !== 4) e.push('expected 4 index cards, got ' + n('.index-card'));
      if (n('.sector-row') !== 11) e.push('expected 11 sector rows, got ' + n('.sector-row'));
      if (!document.querySelector('#breadth-chart svg path.line')) e.push('breadth chart missing');
      if (n('#movers tbody tr') < 1) e.push('movers empty'); if (n('.sig-row') !== 13) e.push('expected 13 signal rows');
      if (!/as of/.test(document.getElementById('foot-data').textContent)) e.push('footer as_of missing');
      return e.join('; '); })()` },
  { name: 'scanner', url: `${q}#/scanner`, check: `(() => { const e = []; const rows = document.querySelectorAll('#scan-table tbody tr').length;
      if (rows < 5) e.push('scanner has only ' + rows + ' rows');
      document.querySelector('[data-preset="strong"]').click();
      if (!/trend=up/.test(location.hash) || !/score=80-100/.test(location.hash)) e.push('preset did not update URL: ' + location.hash);
      const bad = [...document.querySelectorAll('#scan-table tbody tr')].filter((tr) => tr.children.length > 2 && !/Uptrend/.test(tr.textContent));
      if (bad.length) e.push('preset filter let non-uptrend rows through');
      document.getElementById('reset').click();
      if (location.hash !== '#/scanner') e.push('reset did not clear URL: ' + location.hash);
      document.querySelector('[data-sort="chg1d"]').click();
      const v = [...document.querySelectorAll('#scan-table tbody tr')].slice(0, 5).map((tr) => parseFloat(tr.children[4].textContent.replace('−', '-').replace(/[^0-9.+-]/g, '')));
      for (let i = 1; i < v.length; i++) if (v[i] > v[i - 1]) e.push('sort by 1D not descending: ' + v.join(','));
      document.getElementById('reset').click();
      return e.join('; '); })()` },
  { name: 'scanner-filtered', url: `${q}#/scanner?sig=macd_bull_cross,macd_bear_cross&etf=1&sort=rsi14&dir=asc`, check: `(() => { const e = [];
      if (document.querySelectorAll('[data-sig][aria-pressed="true"]').length !== 2) e.push('signal filters not restored from URL');
      if (!document.getElementById('f-etf').checked) e.push('etf flag not restored');
      const rows = [...document.querySelectorAll('#scan-table tbody tr')].filter((tr) => tr.children.length > 2);
      if (rows.some((tr) => !/MACD/.test(tr.lastElementChild.textContent))) e.push('rows without the filtered signal shown');
      return e.join('; '); })()` },
  { name: 'stock', url: `${q}#/stock/${sample}`, wait: 1500, check: `(() => { const e = []; const p = document.querySelector('.page');
      if (p.dataset.chartReady !== '1') e.push('chart not ready'); if (document.querySelectorAll('#chart canvas').length < 3) e.push('chart canvases missing');
      if (!document.querySelector('.says li')) e.push('summary box empty'); if (!document.querySelector('.sig-card')) e.push('no signal stat cards');
      if (!/random day/.test(document.querySelector('.sig-cards').textContent)) e.push('no verdict text');
      if (!document.getElementById('legend').textContent.trim()) e.push('legend empty');
      document.querySelector('[data-ov="bb"]').click(); document.querySelector('[data-range="3M"]').click();
      const sel = document.getElementById('marker-set'); sel.value = 'all'; sel.dispatchEvent(new Event('change'));
      document.getElementById('star').click(); if (!JSON.parse(localStorage.getItem('tr-watchlist') || '[]').includes('${sample}')) e.push('star did not add to watchlist');
      document.getElementById('star').click(); document.querySelector('[data-ov="bb"]').click(); document.querySelector('[data-range="1Y"]').click(); sel.value = 'major'; sel.dispatchEvent(new Event('change'));
      return e.join('; '); })()` },
  { name: 'stock-dotted', url: `${q}#/stock/${dotted}`, wait: 1200, shot: false, check: `(document.querySelector('.page').dataset.chartReady === '1' ? '' : 'chart not ready for dotted symbol')` },
  { name: 'stock-etf', url: `${q}#/stock/SPY`, wait: 1200, shot: false, check: `(document.querySelector('.page').dataset.chartReady === '1' ? '' : 'chart not ready for SPY')` },
  { name: 'stock-unknown', url: `${q}#/stock/ZZZZ`, shot: false, expect404: true, check: `(/No data for/.test(document.querySelector('#app').textContent) ? '' : 'unknown symbol did not show the not-found state')` },
  { name: 'signals', url: `${q}#/signals`, check: `(() => { const n = document.querySelectorAll('.signal-card').length; const e = []; if (n !== 13) e.push('expected 13 signal cards, got ' + n);
      if (document.querySelectorAll('.signal-card svg.illus').length !== 13) e.push('illustrations missing'); if (document.querySelectorAll('.verdict.big').length !== 13) e.push('verdicts missing'); return e.join('; '); })()` },
  { name: 'learn', url: `${q}#/learn`, check: `(document.querySelectorAll('.prose').length >= 12 ? '' : 'learn sections missing')` },
  { name: 'settings', url: `${q}#/settings`, check: `(document.getElementById('key-input') && document.querySelectorAll('[data-theme-btn]').length === 2 ? '' : 'settings controls missing')` },
  { name: 'missing-data', url: `?data=does-not-exist/#/`, shot: false, expect404: true, check: `(/isn't available yet/.test(document.querySelector('#app').textContent) ? '' : 'missing-data error state not shown')` },
  // A deliberately invalid Finnhub key: the app must stay usable and report the problem in the footer (needs internet; any outcome but a crash passes).
  { name: 'live-badkey', url: `${q}#/stock/${sample}`, key: 'invalid-test-key', wait: 4000, shot: false, expect404: true, anyNetError: true,
    check: `(() => { const e = []; const st = document.getElementById('foot-live').dataset.status; if (st === 'off') e.push('live status stayed off with a key saved');
      if (document.querySelector('.page').dataset.chartReady !== '1') e.push('chart broke with a bad key'); if (document.body.innerHTML.includes('invalid-test-key')) e.push('key leaked into the page');
      localStorage.removeItem('tr-finnhub-key'); return e.join('; '); })()` },
  { name: 'search', url: `${q}#/learn`, shot: false, check: `(async () => { const i = document.getElementById('search-input'); i.focus(); i.value = '${sample.slice(0, 3).toLowerCase()}'; i.dispatchEvent(new Event('input'));
      await new Promise((r) => setTimeout(r, 250)); const li = document.querySelectorAll('#search-list li[data-sym]'); if (!li.length) return 'autocomplete gave no results';
      i.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); await new Promise((r) => setTimeout(r, 100));
      return /#\\/stock\\//.test(location.hash) ? '' : 'Enter did not open a stock page: ' + location.hash; })()` },
];

// Extra page checks owned by feature files: tests/smoke-<name>.mjs export default (q, sample) => [pages].
for (const f of ['companion', 'glossary', 'invest', 'alerts']) {
  const file = join(root, 'tests', `smoke-${f}.mjs`);
  if (existsSync(file)) PAGES.push(...(await import(new URL(`file:///${file.replace(/\\/g, '/')}`).href)).default(q, sample));
}

// Optional real-key checks: set TR_FINNHUB_KEY in the environment (never put the key in a file).
const goodKey = process.env.TR_FINNHUB_KEY;
if (goodKey && /^[A-Za-z0-9]+$/.test(goodKey)) {
  const noLeak = `(document.body.innerHTML.includes('${goodKey}') ? 'key leaked into the page' : '')`;
  PAGES.push(
    { name: 'live-overview', url: `${q}#/`, key: goodKey, wait: 6000, check: `(() => { const e = [];
        if (!document.querySelector('#news .news li')) e.push('market news not shown: ' + document.getElementById('news').textContent.trim().slice(0, 120));
        const st = document.getElementById('foot-live').dataset.status; if (st !== 'live' && st !== 'connecting') e.push('live status is ' + st);
        e.push(${noLeak}); localStorage.removeItem('tr-finnhub-key'); return e.filter(Boolean).join('; '); })()` },
    { name: 'live-stock', url: `${q}#/stock/${sample}`, key: goodKey, wait: 6000, check: `(() => { const e = [];
        if (!document.querySelector('#cnews .news li')) e.push('company news not shown: ' + document.getElementById('cnews').textContent.trim().slice(0, 120));
        if (document.querySelector('.page').dataset.chartReady !== '1') e.push('chart not ready');
        e.push(${noLeak}); localStorage.removeItem('tr-finnhub-key'); return e.filter(Boolean).join('; '); })()` },
  );
}

let server, edge, profile, failures = 0;
async function main() {
  const port = await freePort(), dbg = await freePort();
  server = spawn('python', ['-m', 'http.server', String(port), '--bind', '127.0.0.1'], { cwd: root, stdio: 'ignore' });
  profile = mkdtempSync(join(tmpdir(), 'tr-smoke-'));
  edge = spawn(browser, ['--headless=new', `--remote-debugging-port=${dbg}`, `--user-data-dir=${profile}`, '--no-first-run', '--no-default-browser-check', '--disable-gpu', '--hide-scrollbars', 'about:blank'], { stdio: 'ignore' });
  let ver;
  for (let i = 0; i < 50 && !ver; i++) { await sleep(200); try { ver = await (await fetch(`http://127.0.0.1:${dbg}/json/version`)).json(); } catch { /* not up yet */ } }
  if (!ver) throw new Error('browser did not start');
  for (let i = 0; i < 25; i++) { try { if ((await fetch(`http://127.0.0.1:${port}/index.html`)).ok) break; } catch { /* wait */ } await sleep(200); }

  const ws = new WebSocket(ver.webSocketDebuggerUrl);
  await new Promise((r, j) => { ws.onopen = r; ws.onerror = () => j(new Error('cdp socket failed')); });
  let id = 0; const waiting = new Map(); let events = [];
  ws.onmessage = (m) => { const d = JSON.parse(m.data); if (d.id && waiting.has(d.id)) { const [res, rej] = waiting.get(d.id); waiting.delete(d.id); d.error ? rej(new Error(d.error.message)) : res(d.result); } else if (d.method) events.push(d); };
  const send = (method, params = {}, sessionId) => new Promise((res, rej) => { const i = ++id; waiting.set(i, [res, rej]); ws.send(JSON.stringify({ id: i, method, params, sessionId })); });
  const { targetId } = await send('Target.createTarget', { url: 'about:blank' });
  const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
  const S = (m, p) => send(m, p, sessionId);
  await S('Page.enable'); await S('Runtime.enable'); await S('Log.enable'); await S('Network.enable');
  const evalJs = async (expression) => { const r = await S('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true }); if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text); return r.result.value; };
  if (shots) mkdirSync(outDir, { recursive: true });
  const themes = process.argv.includes('--light') ? ['dark', 'light'] : ['dark'];

  for (const theme of themes) for (const view of VIEWS) {
    await S('Emulation.setDeviceMetricsOverride', { width: view.width, height: view.height, deviceScaleFactor: 1, mobile: view.mobile });
    for (const page of PAGES) {
      if (only && !page.name.includes(only)) continue;
      if (theme === 'light' && page.shot === false) continue;
      events = [];
      await S('Page.navigate', { url: 'about:blank' });
      await sleep(80);
      await S('Page.navigate', { url: `http://127.0.0.1:${port}/index.html${page.url}` });
      await sleep(150);
      await evalJs(`try { localStorage.setItem('tr-theme', '${theme}'); localStorage.removeItem('tr-finnhub-key'); } catch (e) {}`);
      if (page.key) await evalJs(`localStorage.setItem('tr-finnhub-key', '${page.key}')`);
      if (theme === 'light' || page.key) { await S('Page.reload'); await sleep(150); }
      let ready = false;
      for (let i = 0; i < 80 && !ready; i++) { await sleep(100); try { ready = await evalJs('window.__trReady === true'); } catch { /* navigating */ } }
      await sleep(page.wait || 500);
      const problems = [];
      if (!ready) problems.push('page never became ready');
      try { const r = await evalJs(page.check); if (r) problems.push(r); } catch (e) { problems.push('check threw: ' + e.message); }
      await sleep(250);
      try { const r = await evalJs(noOverflow); if (r) problems.push(r); } catch { /* ignore */ }
      try { const errs = await evalJs('JSON.stringify(window.__trErrors || [])'); for (const e of JSON.parse(errs)) problems.push('js error: ' + e); } catch { /* ignore */ }
      for (const ev of events) {
        if (ev.method === 'Runtime.exceptionThrown') problems.push('exception: ' + (ev.params.exceptionDetails.exception?.description || ev.params.exceptionDetails.text).split('\n')[0]);
        if (ev.method === 'Runtime.consoleAPICalled' && ev.params.type === 'error') problems.push('console.error: ' + ev.params.args.map((a) => a.value ?? a.description ?? '').join(' ').slice(0, 300));
        if (ev.method === 'Log.entryAdded' && ev.params.entry.level === 'error' && !(page.expect404 && /404/.test(ev.params.entry.text)) && !(page.anyNetError && ev.params.entry.source === 'network')) problems.push('log: ' + ev.params.entry.text + ' ' + (ev.params.entry.url || ''));
      }
      const label = `${theme === 'light' ? 'light-' : ''}${view.name}-${page.name}`;
      if (shots && page.shot !== false) {
        await evalJs('window.scrollTo(0, 0)');
        const m = await S('Page.getLayoutMetrics');
        const h = Math.min(Math.ceil(m.cssContentSize.height), 9000);
        const png = await S('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true, clip: { x: 0, y: 0, width: view.width, height: h, scale: 1 } });
        writeFileSync(join(outDir, `${label}.png`), Buffer.from(png.data, 'base64'));
        const top = await S('Page.captureScreenshot', { format: 'png', clip: { x: 0, y: 0, width: view.width, height: view.height, scale: 1 } });
        writeFileSync(join(outDir, `${label}-top.png`), Buffer.from(top.data, 'base64'));
      }
      const uniq = [...new Set(problems)];
      if (uniq.length) failures++;
      console.log(`${uniq.length ? 'FAIL' : 'ok  '} ${label}${uniq.length ? '\n     - ' + uniq.join('\n     - ') : ''}`);
    }
  }
  ws.close();
}

main().catch((e) => { console.error('smoke test crashed:', e); failures++; }).finally(async () => {
  try { edge?.kill(); } catch { /* ignore */ }
  try { server?.kill(); } catch { /* ignore */ }
  await sleep(500);
  try { if (profile) rmSync(profile, { recursive: true, force: true }); } catch { /* profile may still be locked; harmless */ }
  console.log(failures ? `\n${failures} page(s) with problems` : '\nAll pages passed');
  process.exit(failures ? 1 : 0);
});
