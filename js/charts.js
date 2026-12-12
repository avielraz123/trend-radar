// Small hand-written SVG charts (sparklines, breadth history, meters).
import { esc, isNum, fmtDate, clamp } from './util.js';

/** Sparkline SVG string. Colored by direction (first -> last), with an end dot. */
export function sparkline(values, { w = 120, h = 36, label = '' } = {}) {
  const v = (values || []).filter(isNum);
  if (v.length < 2) return '';
  const min = Math.min(...v), max = Math.max(...v), span = max - min || 1;
  const px = (i) => 2 + (i / (v.length - 1)) * (w - 6);
  const py = (x) => 3 + (1 - (x - min) / span) * (h - 6);
  const d = v.map((x, i) => `${i ? 'L' : 'M'}${px(i).toFixed(1)},${py(x).toFixed(1)}`).join('');
  const dir = v[v.length - 1] >= v[0] ? 'up' : 'down';
  return `<svg class="spark ${dir}" viewBox="0 0 ${w} ${h}" preserveAspectRatio="none" role="img" aria-label="${esc(label)}">
    <path d="${d}" fill="none" vector-effect="non-scaling-stroke"/><circle cx="${px(v.length - 1).toFixed(1)}" cy="${py(v[v.length - 1]).toFixed(1)}" r="2.2"/></svg>`;
}

/** A 0-100 meter bar with a midpoint tick. */
export function meter(value, label) {
  const v = isNum(value) ? clamp(value, 0, 100) : 0;
  return `<div class="meter" role="img" aria-label="${esc(label)}: ${isNum(value) ? value.toFixed(0) + '%' : 'no data'}"><div class="meter-fill" style="width:${v}%"></div><div class="meter-mid"></div></div>`;
}

/**
 * Interactive line chart (0-100 % scale) with crosshair + tooltip.
 * series: [{ name, values, cls }]. Re-renders on container resize. Returns a cleanup function.
 */
export function lineChart(el, { dates, series, yMin = 0, yMax = 100, height = 190, unit = '%', refLine = 50 }) {
  const n = dates.length;
  let width = 0;
  const M = { l: 34, r: 78, t: 10, b: 22 };
  const tip = document.createElement('div');
  tip.className = 'chart-tip'; tip.hidden = true;
  const svgWrap = document.createElement('div');
  el.classList.add('linechart');
  el.replaceChildren(svgWrap, tip);

  const px = (i) => M.l + (n > 1 ? i / (n - 1) : 0) * (width - M.l - M.r);
  const py = (v) => M.t + (1 - (v - yMin) / (yMax - yMin)) * (height - M.t - M.b);

  function draw() {
    width = Math.max(260, el.clientWidth);
    const ticks = [0, 25, 50, 75, 100].filter((t) => t >= yMin && t <= yMax);
    let s = `<svg viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" role="img" aria-label="${esc(series.map((x) => x.name).join(' and '))} over the last year">`;
    for (const t of ticks) s += `<line class="grid${t === refLine ? ' ref' : ''}" x1="${M.l}" x2="${width - M.r}" y1="${py(t)}" y2="${py(t)}"/><text class="axis" x="${M.l - 6}" y="${py(t) + 4}" text-anchor="end">${t}${unit}</text>`;
    // x labels: first of ~5 evenly spaced dates
    const steps = Math.min(width < 460 ? 3 : 5, n);
    for (let k = 0; k < steps; k++) {
      const i = Math.round(k * (n - 1) / Math.max(1, steps - 1));
      const anchor = k === 0 ? 'start' : k === steps - 1 ? 'end' : 'middle';
      s += `<text class="axis" x="${px(i)}" y="${height - 5}" text-anchor="${anchor}">${esc(fmtDate(dates[i]).replace(/, (\d{4})$/, k === 0 || k === steps - 1 ? ", $1" : ''))}</text>`;
    }
    // end labels, nudged apart if they collide
    const ends = series.map((se) => { let i = n - 1; while (i >= 0 && !isNum(se.values[i])) i--; return { se, i, y: i >= 0 ? py(se.values[i]) : null }; }).filter((e) => e.y !== null);
    ends.sort((a, b) => a.y - b.y);
    for (let k = 1; k < ends.length; k++) if (ends[k].y - ends[k - 1].y < 14) ends[k].y = ends[k - 1].y + 14;
    for (const se of series) {
      let d = '', pen = false;
      se.values.forEach((v, i) => { if (!isNum(v)) { pen = false; return; } d += `${pen ? 'L' : 'M'}${px(i).toFixed(1)},${py(v).toFixed(1)}`; pen = true; });
      s += `<path class="line ${se.cls}" d="${d}"/>`;
    }
    for (const e of ends) s += `<circle class="enddot ${e.se.cls}" cx="${px(e.i)}" cy="${py(e.se.values[e.i])}" r="3"/><text class="endlabel" x="${width - M.r + 8}" y="${e.y + 4}">${esc(e.se.short || e.se.name)} ${e.se.values[e.i].toFixed(0)}${unit}</text>`;
    s += `<line class="cross" x1="0" x2="0" y1="${M.t}" y2="${height - M.b}" visibility="hidden"/>`;
    s += series.map((se) => `<circle class="hoverdot ${se.cls}" r="4" visibility="hidden"/>`).join('');
    s += `<rect class="hit" x="${M.l}" y="0" width="${Math.max(0, width - M.l - M.r)}" height="${height}" fill="transparent" tabindex="0" aria-label="Chart: use left and right arrow keys to read values"/></svg>`;
    svgWrap.innerHTML = s;
    const svg = svgWrap.firstElementChild;
    const cross = svg.querySelector('.cross'); const dots = [...svg.querySelectorAll('.hoverdot')]; const hit = svg.querySelector('.hit');
    let cur = n - 1;
    const showAt = (i) => {
      cur = clamp(i, 0, n - 1);
      const x = px(cur);
      cross.setAttribute('x1', x); cross.setAttribute('x2', x); cross.setAttribute('visibility', 'visible');
      series.forEach((se, k) => { const v = se.values[cur]; if (isNum(v)) { dots[k].setAttribute('cx', x); dots[k].setAttribute('cy', py(v)); dots[k].setAttribute('visibility', 'visible'); } else dots[k].setAttribute('visibility', 'hidden'); });
      tip.innerHTML = `<div class="tip-date">${esc(fmtDate(dates[cur]))}</div>` + series.map((se) => `<div class="tip-row"><span class="key ${se.cls}"></span>${esc(se.name)}<b>${isNum(se.values[cur]) ? se.values[cur].toFixed(1) + unit : '–'}</b></div>`).join('');
      tip.hidden = false;
      const tw = tip.offsetWidth; const left = x + 12 + tw > width ? x - 12 - tw : x + 12;
      tip.style.left = `${Math.max(0, left)}px`; tip.style.top = `${M.t}px`;
    };
    const hide = () => { cross.setAttribute('visibility', 'hidden'); dots.forEach((d) => d.setAttribute('visibility', 'hidden')); tip.hidden = true; };
    hit.addEventListener('pointermove', (ev) => { const r = svg.getBoundingClientRect(); const f = (ev.clientX - r.left - M.l) / Math.max(1, width - M.l - M.r); showAt(Math.round(f * (n - 1))); });
    hit.addEventListener('pointerleave', hide);
    hit.addEventListener('blur', hide);
    hit.addEventListener('focus', () => showAt(cur));
    hit.addEventListener('keydown', (ev) => { if (ev.key === 'ArrowLeft') { ev.preventDefault(); showAt(cur - (ev.shiftKey ? 10 : 1)); } else if (ev.key === 'ArrowRight') { ev.preventDefault(); showAt(cur + (ev.shiftKey ? 10 : 1)); } });
  }
  draw();
  let raf = 0;
  const ro = new ResizeObserver(() => { cancelAnimationFrame(raf); raf = requestAnimationFrame(() => { if (Math.abs(el.clientWidth - width) > 2) draw(); }); });
  ro.observe(el);
  return () => { ro.disconnect(); cancelAnimationFrame(raf); };
}
