// Shared UI pieces of the money pages (My investments, What if, Compare):
// money formatting, the symbol picker (autocomplete over the universe) and a small line chart.
import { esc, isNum, fmtPct, fmtDate, dateToTs, tsToDate } from './util.js';
import { onStoreChange } from './store.js';

export const SPY = 'SPY';
export const SPY_NAME = 'S&P 500';

/** Today's calendar date on the user's device, "YYYY-MM-DD". */
export function todayStr(now = new Date()) {
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
}

/** "$1,234.56"; from $10,000 up without cents. With sign: "+$12.00" / "−$12.00" (real minus sign). */
export function fmtMoney(v, { sign = false } = {}) {
  if (!isNum(v)) return '–';
  const a = Math.abs(v), d = a >= 10000 ? 0 : 2;
  const s = a.toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d });
  const zero = Number(a.toFixed(d)) === 0;
  if (v < 0 && !zero) return `−$${s}`;
  return `${sign && !zero ? '+' : ''}$${s}`;
}

export function fmtShares(v) {
  if (!isNum(v)) return '–';
  return v.toLocaleString('en-US', { maximumFractionDigits: v >= 100 ? 1 : v >= 1 ? 3 : 4 });
}

/** Parse what a person types into a money / number box ("1,000", "$250.5"). null when it is not a positive number. */
export function parseAmount(text) {
  const v = Number(String(text ?? '').replace(/[$,\s]/g, ''));
  return Number.isFinite(v) && v > 0 ? v : null;
}

// ---------- symbol picker ----------

function findSymbols(universe, q, limit = 8) {
  q = q.trim().toLowerCase();
  if (!q) return [];
  const scored = [];
  for (const u of universe) {
    const s = u.symbol.toLowerCase(), n = (u.name || '').toLowerCase();
    let score = -1;
    if (s === q) score = 0; else if (s.startsWith(q)) score = 1; else if (n.startsWith(q)) score = 2;
    else if (n.split(/[\s(.,&-]+/).some((w) => w.startsWith(q))) score = 3; else if (s.includes(q)) score = 4; else if (n.includes(q)) score = 5;
    if (score >= 0) scored.push([score, u]);
  }
  scored.sort((a, b) => a[0] - b[0] || a[1].symbol.localeCompare(b[1].symbol));
  return scored.slice(0, limit).map((x) => x[1]);
}

/** HTML of a picker. Wire it with attachPicker() once it is in the page. */
export function pickerHtml(id, { value = '', placeholder = 'Symbol or company, e.g. AAPL' } = {}) {
  return `<div class="inv-picker"><input id="${id}" type="text" value="${esc(value)}" placeholder="${esc(placeholder)}" autocomplete="off" autocapitalize="characters" spellcheck="false"
    role="combobox" aria-expanded="false" aria-controls="${id}-list" aria-autocomplete="list"><ul id="${id}-list" class="search-list inv-list" role="listbox" hidden></ul></div>`;
}

/**
 * Autocomplete over the universe. onPick(symbol) runs when a symbol is chosen (click, Enter, or an exact symbol typed and left).
 * keep = true leaves the symbol in the box; false clears it (the "add another" case).
 */
export function attachPicker(input, universe, { onPick, keep = true } = {}) {
  const list = input.parentElement.querySelector('.inv-list'); // the page may not be in the document yet
  const bySym = new Map(universe.map((u) => [u.symbol.toUpperCase(), u.symbol]));
  let items = [], active = -1;
  let timer = 0;
  const close = () => { clearTimeout(timer); list.hidden = true; input.setAttribute('aria-expanded', 'false'); input.removeAttribute('aria-activedescendant'); active = -1; };
  const pick = (sym) => { close(); input.value = keep ? sym : ''; onPick?.(sym); };
  const mark = () => {
    [...list.children].forEach((li, i) => li.setAttribute('aria-selected', String(i === active)));
    if (active >= 0) { input.setAttribute('aria-activedescendant', `${input.id}-opt-${active}`); list.children[active]?.scrollIntoView({ block: 'nearest' }); }
  };
  const show = () => {
    if (!input.value.trim()) { close(); return; }
    items = findSymbols(universe, input.value); active = items.length ? 0 : -1;
    list.innerHTML = items.length
      ? items.map((u, i) => `<li role="option" id="${input.id}-opt-${i}" data-sym="${esc(u.symbol)}" aria-selected="${i === active}"><span class="sym">${esc(u.symbol)}</span><span class="nm">${esc(u.name)}</span><span class="tp">${u.type === 'etf' ? 'ETF' : esc(u.sector || '')}</span></li>`).join('')
      : '<li class="none" role="option" aria-disabled="true">No matching symbol in the S&amp;P 500 list</li>';
    list.hidden = false; input.setAttribute('aria-expanded', 'true');
    if (active >= 0) input.setAttribute('aria-activedescendant', `${input.id}-opt-0`);
  };
  input.addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(show, 80); });
  input.addEventListener('focus', () => { input.select(); });
  input.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); if (list.hidden) show(); else if (items.length) { active = (active + 1) % items.length; mark(); } }
    else if (e.key === 'ArrowUp' && items.length) { e.preventDefault(); active = (active - 1 + items.length) % items.length; mark(); }
    else if (e.key === 'Enter') {
      if (list.hidden && bySym.get(input.value.trim().toUpperCase()) === input.value) return; // already chosen: let the form submit
      const r = list.hidden ? findSymbols(universe, input.value) : items;
      const hit = r[Math.max(active, 0)];
      if (hit) { e.preventDefault(); pick(hit.symbol); }
    } else if (e.key === 'Escape' && !list.hidden) { e.stopPropagation(); close(); }
  });
  list.addEventListener('mousedown', (e) => { const li = e.target.closest('li[data-sym]'); if (li) { e.preventDefault(); pick(li.dataset.sym); } });
  input.addEventListener('change', () => { const s = bySym.get(input.value.trim().toUpperCase()); if (s) pick(s); });
  input.addEventListener('blur', () => setTimeout(close, 120));
  return { resolve: () => bySym.get(input.value.trim().toUpperCase()) || null };
}

// ---------- line chart (TradingView Lightweight Charts) ----------

const cssVar = (n) => getComputedStyle(document.documentElement).getPropertyValue(n).trim();
/** Series colors: slots 1-5 are the categorical palette (css/invest.css), 'muted' is the neutral reference line. */
const slotColor = (slot) => (slot === 'muted' ? cssVar('--line-muted') : cssVar(`--inv-${slot}`));

/**
 * Line chart with a legend, a crosshair and a tooltip that lists every series.
 * series: [{ name, slot: 1..5 | 'muted', points: [{ date, value }], dashed, steps }]
 * kind: 'money' ($ values) or 'pct' (percent change, with a zero line).
 * The box must be in the document. Returns a function that removes the chart.
 */
export function lineChart(box, { series, kind = 'money', height = 230, label = '' }) {
  const LC = window.LightweightCharts;
  box.classList.add('inv-chart');
  box.textContent = '';
  if (!LC) { box.innerHTML = '<p class="muted pad">The chart library could not be loaded.</p>'; return () => {}; }
  const fmt = kind === 'pct' ? (v) => fmtPct(v, Math.abs(v) >= 100 ? 0 : 1) : (v) => fmtMoney(v);
  const axisFmt = kind === 'pct' ? (v) => fmtPct(v, 0) : (v) => (Math.abs(v) >= 1000 ? `$${(v / 1000).toLocaleString('en-US', { maximumFractionDigits: Math.abs(v) >= 100000 ? 0 : 1 })}k` : `$${v.toFixed(0)}`);

  const legend = document.createElement('div'); legend.className = 'inv-legend';
  const plot = document.createElement('div'); plot.className = 'inv-plot'; plot.style.height = `${height}px`;
  plot.setAttribute('role', 'img'); plot.setAttribute('aria-label', label || series.map((s) => s.name).join(', '));
  const tip = document.createElement('div'); tip.className = 'chart-tip inv-tip'; tip.hidden = true;
  box.append(legend, plot, tip);
  const keys = [];
  for (const s of series) {
    const item = document.createElement('span'); const key = document.createElement('i'); key.className = `inv-key${s.dashed ? ' dashed' : ''}`;
    item.append(key, document.createTextNode(s.name)); legend.append(item); keys.push(key);
  }

  const opts = () => {
    const text = cssVar('--text-2'), grid = cssVar('--grid'), border = cssVar('--border-strong');
    return {
      layout: { background: { type: 'solid', color: 'transparent' }, textColor: text, fontFamily: getComputedStyle(document.body).fontFamily, fontSize: 11, attributionLogo: false },
      grid: { vertLines: { visible: false }, horzLines: { color: grid } },
      rightPriceScale: { borderVisible: false, scaleMargins: { top: 0.12, bottom: 0.1 } },
      timeScale: { borderColor: border, fixLeftEdge: true, fixRightEdge: true, rightOffset: 0 },
      crosshair: { mode: LC.CrosshairMode.Magnet, horzLine: { visible: false, labelVisible: false }, vertLine: { color: text, width: 1, style: LC.LineStyle.Solid, labelVisible: false } },
      handleScroll: false, handleScale: false,
      localization: { locale: 'en-US', priceFormatter: axisFmt },
    };
  };
  const chart = LC.createChart(plot, { autoSize: true, ...opts() });
  // Added back to front, so the first series (the subject) is drawn on top when lines coincide.
  const apis = new Array(series.length);
  [...series.keys()].reverse().forEach((idx) => {
    const s = series[idx];
    const api = chart.addSeries(LC.LineSeries, {
      color: slotColor(s.slot), lineWidth: 2, lineStyle: s.dashed ? LC.LineStyle.Dashed : LC.LineStyle.Solid,
      lineType: s.steps ? LC.LineType.WithSteps : LC.LineType.Simple,
      priceLineVisible: false, lastValueVisible: !s.dashed, crosshairMarkerRadius: 4,
      priceFormat: { type: 'custom', minMove: 0.01, formatter: axisFmt },
    });
    api.setData(s.points.filter((p) => isNum(p.value)).map((p) => ({ time: dateToTs(p.date), value: p.value })));
    apis[idx] = api;
  });
  if (kind === 'pct' && apis[0]) apis[0].createPriceLine({ price: 0, color: cssVar('--border-strong'), lineWidth: 1, lineStyle: LC.LineStyle.Solid, axisLabelVisible: false, title: '' });
  const paint = () => { series.forEach((s, i) => { const c = slotColor(s.slot); apis[i].applyOptions({ color: c }); keys[i].style.borderTopColor = c; }); };
  paint();
  chart.timeScale().fitContent();

  chart.subscribeCrosshairMove((param) => {
    if (!param || param.time === undefined || !param.point) { tip.hidden = true; return; }
    tip.textContent = '';
    const head = document.createElement('div'); head.className = 'tip-date'; head.textContent = fmtDate(tsToDate(param.time)); tip.append(head);
    series.forEach((s, i) => {
      const d = param.seriesData.get(apis[i]);
      if (!d || !isNum(d.value)) return;
      const row = document.createElement('div'); row.className = 'tip-row';
      const key = document.createElement('i'); key.className = `inv-key${s.dashed ? ' dashed' : ''}`; key.style.borderTopColor = slotColor(s.slot);
      const b = document.createElement('b'); b.textContent = fmt(d.value);
      row.append(key, document.createTextNode(s.name), b); tip.append(row);
    });
    tip.hidden = false;
    const w = tip.offsetWidth, bw = box.clientWidth, x = param.point.x;
    tip.style.left = `${Math.max(0, Math.min(bw - w, x + 14 + w > bw ? x - w - 14 : x + 14))}px`;
    tip.style.top = `${legend.offsetHeight + 6}px`;
  });
  const off = onStoreChange((w) => { if (w === 'theme') { chart.applyOptions(opts()); paint(); } });
  return () => { off(); try { chart.remove(); } catch { /* already gone */ } };
}
