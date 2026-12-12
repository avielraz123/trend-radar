// Tap-a-term pop-ups. Any element with [data-term="<glossary id>"] opens a short explanation.
// Convention: <button type="button" class="term" data-term="golden-cross">golden cross</button>
// Pages build these with term() / linkTerms() / autoTerms(). The glossary text itself (js/glossary-data.js)
// is loaded lazily, the first time a page renders a term or a term is tapped.
import { esc } from './util.js';

// Signal id (js/signals.js) -> glossary id.
export const SIGNAL_TERMS = {
  golden_cross: 'golden-cross', death_cross: 'death-cross', new_52w_high: '52-week-high', new_52w_low: '52-week-low',
  rsi_oversold: 'oversold', rsi_overbought: 'overbought', macd_bull_cross: 'macd-bullish-cross', macd_bear_cross: 'macd-bearish-cross',
  volume_surge_up: 'volume-surge-up', volume_surge_down: 'volume-surge-down', cross_above_200: 'cross-above-200',
  cross_below_200: 'cross-below-200', pullback_bounce: 'pullback-bounce',
};

let byId = null;      // Map id -> entry, once the data is loaded
let loading = null;
window.__trUnknownTerms = []; // ids used in a page that are not in the glossary (read by the smoke test)

/** Load the glossary data (once). Resolves to { TERMS, CATEGORIES, byId }. */
export function loadGlossary() {
  if (!loading) {
    loading = import('./glossary-data.js').then((m) => {
      byId = new Map(m.TERMS.map((t) => [t.id, t]));
      queueMicrotask(sweep);
      return { TERMS: m.TERMS, CATEGORIES: m.CATEGORIES, byId };
    });
    loading.catch(() => { loading = null; });
  }
  return loading;
}

// Unknown ids must read as plain text: replace their buttons with the bare words.
function unwrap(btn) {
  const id = btn.dataset.term;
  if (!window.__trUnknownTerms.includes(id)) window.__trUnknownTerms.push(id);
  btn.replaceWith(document.createTextNode(btn.textContent));
}
function sweep() {
  if (!byId) return;
  document.querySelectorAll('[data-term]').forEach((b) => { if (!byId.has(b.dataset.term)) unwrap(b); });
}

const words = (id) => String(id).replace(/-/g, ' ');

/** HTML for one tappable term. `label` is the visible text (defaults to the id with spaces: "golden cross"). */
export function term(id, label) {
  id = String(id ?? '');
  if (!byId) loadGlossary().catch(() => {});
  const text = label ?? words(id);
  if (byId && !byId.has(id)) return esc(text);
  return `<button type="button" class="term" data-term="${esc(id)}">${esc(text)}</button>`;
}

/** Escape `text` and turn [[id|visible words]] (or [[id]]) into term buttons. */
export function linkTerms(text) {
  let out = '', last = 0;
  const s = String(text ?? '');
  for (const m of s.matchAll(/\[\[([a-z0-9-]+)(?:\|([^\]]*))?\]\]/g)) {
    out += esc(s.slice(last, m.index)) + term(m[1], m[2] || undefined);
    last = m.index + m[0].length;
  }
  return out + esc(s.slice(last));
}

/**
 * Escape `text` and make the first occurrence of each phrase tappable.
 * pairs: [['50-day average', '50-day-average'], ...]. Longer phrases win over shorter ones that overlap.
 */
export function autoTerms(text, pairs) {
  const s = String(text ?? '');
  const low = s.toLowerCase();
  const hits = [];
  for (const [phrase, id] of [...(pairs || [])].sort((a, b) => b[0].length - a[0].length)) {
    if (hits.some((h) => h.id === id)) continue; // one button per term
    const p = phrase.toLowerCase();
    let i = -1;
    while ((i = low.indexOf(p, i + 1)) >= 0) {
      const end = i + p.length;
      const wordStart = i === 0 || !/[a-z0-9]/.test(low[i - 1]);
      const wordEnd = end >= low.length || !/[a-z0-9]/.test(low[end]);
      if (wordStart && wordEnd && !hits.some((h) => i < h.end && end > h.start)) { hits.push({ start: i, end, id }); break; }
    }
  }
  hits.sort((a, b) => a.start - b.start);
  let out = '', last = 0;
  for (const h of hits) { out += esc(s.slice(last, h.start)) + term(h.id, s.slice(h.start, h.end)); last = h.end; }
  return out + esc(s.slice(last));
}

// ---------- the pop-up ----------
let pop = null;       // the popover element (created once)
let trigger = null;   // element that opened it
let openToken = 0;

function build() {
  pop = document.createElement('div');
  pop.className = 'term-pop';
  pop.id = 'term-pop';
  pop.setAttribute('role', 'dialog');
  pop.setAttribute('aria-labelledby', 'term-pop-title');
  pop.setAttribute('aria-describedby', 'term-pop-text');
  pop.tabIndex = -1;
  pop.hidden = true;
  pop.innerHTML = `<div class="term-pop-head"><strong id="term-pop-title"></strong><button type="button" class="term-pop-close" aria-label="Close explanation">×</button></div>
    <p class="term-pop-cat" id="term-pop-cat"></p><p id="term-pop-text"></p>
    <p class="term-pop-more"><a id="term-pop-more" href="#/glossary">Read more in the glossary →</a></p>`;
  document.body.appendChild(pop);
  pop.querySelector('.term-pop-close').addEventListener('click', () => closeTerm(true));
  pop.querySelector('#term-pop-more').addEventListener('click', () => closeTerm(false));
  // Tabbing out of the pop-up closes it.
  pop.addEventListener('focusout', (e) => { if (!pop.hidden && e.relatedTarget && !pop.contains(e.relatedTarget) && e.relatedTarget !== trigger) closeTerm(false); });
}

function place() {
  if (!pop || pop.hidden || !trigger) return;
  if (!trigger.isConnected) { closeTerm(false); return; }
  const vw = document.documentElement.clientWidth, vh = window.innerHeight, m = 8;
  pop.style.maxWidth = `${Math.max(180, vw - 2 * m)}px`;
  pop.style.left = '0px'; pop.style.top = '0px';
  const r = trigger.getBoundingClientRect();
  const w = pop.offsetWidth, h = pop.offsetHeight;
  let left = r.left + r.width / 2 - w / 2;
  left = Math.max(m, Math.min(left, vw - w - m));
  const below = r.bottom + 8, above = r.top - 8 - h;
  const header = document.querySelector('.site-header')?.getBoundingClientRect().bottom || 0;
  // Prefer below the word; go above when there is no room below but there is above.
  const top = below + h <= vh - m || above < header + m ? below : above;
  pop.dataset.side = top === below ? 'below' : 'above';
  pop.style.left = `${Math.round(left + window.scrollX)}px`;
  pop.style.top = `${Math.round(top + window.scrollY)}px`;
  pop.style.setProperty('--arrow-x', `${Math.round(Math.max(14, Math.min(w - 14, r.left + r.width / 2 - left)))}px`);
}

/** Close the pop-up. With refocus = true the keyboard focus goes back to the word that opened it. */
export function closeTerm(refocus = false) {
  openToken++;
  if (!pop || pop.hidden) { trigger = null; return; }
  const t = trigger, hadFocus = pop.contains(document.activeElement);
  pop.hidden = true;
  trigger = null;
  if (t) { t.removeAttribute('aria-expanded'); t.classList.remove('is-open'); }
  if (t && t.isConnected && (refocus || hadFocus)) t.focus({ preventScroll: true });
}

async function openTerm(el) {
  const id = el.dataset.term;
  if (trigger === el) { closeTerm(true); return; }
  closeTerm(false);
  const token = ++openToken;
  let data;
  try { data = await loadGlossary(); } catch { return; }
  if (token !== openToken || !el.isConnected) return;
  const t = data.byId.get(id);
  if (!t) { unwrap(el); return; }
  if (!pop) build();
  trigger = el;
  pop.querySelector('#term-pop-title').textContent = t.term;
  pop.querySelector('#term-pop-cat').textContent = t.category;
  pop.querySelector('#term-pop-text').textContent = t.short;
  pop.querySelector('#term-pop-more').href = `#/glossary/${encodeURIComponent(t.id)}`;
  el.setAttribute('aria-expanded', 'true');
  el.classList.add('is-open');
  pop.hidden = false;
  place();
  pop.focus({ preventScroll: true });
  // If the pop-up ended up partly off screen (very small screens), bring it into view.
  const pr = pop.getBoundingClientRect();
  if (pr.bottom > window.innerHeight || pr.top < 0) pop.scrollIntoView({ block: 'nearest' });
}

document.addEventListener('click', (e) => {
  const target = e.target instanceof Element ? e.target : null;
  const el = target?.closest('[data-term]');
  if (el) { e.preventDefault(); openTerm(el); return; }
  if (pop && !pop.hidden && !pop.contains(target)) closeTerm(false);
});
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && pop && !pop.hidden) { e.stopPropagation(); closeTerm(true); }
}, true);
window.addEventListener('hashchange', () => closeTerm(false));
window.addEventListener('resize', place);
