// Glossary: searchable A–Z list of every term the app uses. Deep link: #/glossary/<id>. Search lives in the URL (?q=, ?cat=).
import { esc, debounce } from '../util.js';
import { loadGlossary, linkTerms } from '../terms.js';

const slug = (s) => s.toLowerCase().replace(/&/g, 'and').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
const sortKey = (t) => t.term.replace(/^[^a-z0-9]+/i, '');
const letterOf = (t) => { const c = sortKey(t)[0].toUpperCase(); return /[A-Z]/.test(c) ? c : '#'; };
const LETTERS = ['#', ...'ABCDEFGHIJKLMNOPQRSTUVWXYZ'];
const SIGNAL_CAT = 'Signals in this app';

let pendingTarget = null; // id to scroll to once the page is in the document (set by render, used by mounted)
let jump = null;

export async function render(el, { parts, query }) {
  const { TERMS, CATEGORIES, byId } = await loadGlossary();
  const terms = [...TERMS].sort((a, b) => sortKey(a).localeCompare(sortKey(b), 'en', { numeric: true, sensitivity: 'base' }));
  const catBySlug = new Map(CATEGORIES.map((c) => [slug(c), c]));
  const inCat = (t, c) => t.category === c || (c === SIGNAL_CAT && !!t.signal);
  const hay = new Map(terms.map((t) => [t.id, {
    term: t.term.toLowerCase(), aliases: t.aliases.map((a) => a.toLowerCase()),
    all: [t.term, t.id.replace(/-/g, ' '), ...t.aliases, t.short].join(' \n ').toLowerCase(),
  }]));

  const st = { q: (query.get('q') || '').slice(0, 80), cat: catBySlug.get(query.get('cat') || '') || '' };
  let target = parts[0] ? parts[0].toLowerCase() : '';
  let unknown = '';
  if (target && !byId.has(target)) { unknown = target; st.q = st.q || target.replace(/-/g, ' '); target = ''; }
  if (target) { st.q = ''; if (st.cat && !inCat(byId.get(target), st.cat)) st.cat = ''; }

  const entryHtml = (t) => `<article class="card gl-entry" id="term-${t.id}" data-id="${t.id}" tabindex="-1">
      <header class="gl-entry-head"><h3>${esc(t.term)}</h3><span class="gl-cat">${esc(t.category)}</span></header>
      ${t.aliases.length ? `<p class="gl-aliases muted small">Also: ${t.aliases.map(esc).join(' · ')}</p>` : ''}
      <p class="gl-short">${esc(t.short)}</p>
      ${t.long.map((p) => `<p>${linkTerms(p)}</p>`).join('')}
      <p class="gl-example"><b>Example.</b> ${esc(t.example)}</p>
      <footer class="gl-entry-foot">
        ${t.see ? `<a class="gl-see" href="${esc(t.see)}">${esc(t.seeLabel || 'See it in the app')} →</a>` : ''}
        <p class="gl-related small"><span class="muted">Related:</span> ${t.related.map((r) => `<a href="#/glossary/${r}" data-goto="${r}">${esc(byId.get(r)?.term || r)}</a>`).join('<span class="muted" aria-hidden="true"> · </span>')}</p>
      </footer>
    </article>`;
  const cache = new Map();
  const entry = (t) => { if (!cache.has(t.id)) cache.set(t.id, entryHtml(t)); return cache.get(t.id); };

  el.innerHTML = `
  <div class="page-head"><div><h1>Glossary</h1>
    <p class="muted">${terms.length} investing words in plain English. Anywhere in the app, a word with a dotted underline can be tapped for a short explanation; the full entry is here.</p></div></div>
  <section class="card gl-tools" aria-label="Find a term">
    <div class="gl-search">
      <label class="sr-only" for="gl-q">Search the glossary</label>
      <svg class="search-icon" viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><circle cx="11" cy="11" r="7" fill="none" stroke="currentColor" stroke-width="2"/><path d="M16.5 16.5 21 21" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>
      <input type="search" id="gl-q" placeholder="Search a word, e.g. golden cross, RSI, stop" autocomplete="off" spellcheck="false">
      <span id="gl-count" class="muted small" role="status" aria-live="polite"></span>
      <button type="button" class="btn small ghost" id="gl-reset" hidden>Show all</button>
    </div>
    <div class="gl-cats" role="group" aria-label="Category">
      <button type="button" class="gl-chip" data-cat="" aria-pressed="true">All</button>
      ${CATEGORIES.map((c) => `<button type="button" class="gl-chip" data-cat="${slug(c)}" aria-pressed="false">${esc(c)} <span class="gl-chip-n">${terms.filter((t) => inCat(t, c)).length}</span></button>`).join('')}
    </div>
    <nav class="gl-az" aria-label="Jump to a letter">${LETTERS.map((l) => `<button type="button" data-letter="${l}" aria-label="${l === '#' ? 'Terms starting with a number' : 'Letter ' + l}">${l === '#' ? '0–9' : l}</button>`).join('')}</nav>
  </section>
  <p class="card gl-note" id="gl-note" ${unknown ? '' : 'hidden'}>There is no glossary entry called “${esc(unknown)}”. Showing the closest matches instead.</p>
  <div class="gl-list" id="gl-list"></div>
  <div class="card empty-state" id="gl-empty" hidden><h2>No term matches</h2><p class="muted">Try a shorter word, or a different spelling.</p><p><button type="button" class="btn" data-clear>Show all terms</button></p></div>
  <p class="muted small">Educational explanations, not financial advice. <a href="#/learn">The Learn page</a> walks through the main ideas in order.</p>`;

  const $ = (s) => el.querySelector(s);
  const list = $('#gl-list'), input = $('#gl-q');
  input.value = st.q;

  function matches() {
    const words = st.q.trim().toLowerCase().split(/\s+/).filter(Boolean);
    const full = words.join(' ');
    let out = terms.filter((t) => !st.cat || inCat(t, st.cat));
    if (!words.length) return out;
    const score = (t) => {
      const h = hay.get(t.id);
      if (!words.every((w) => h.all.includes(w))) return -1;
      if (h.term === full || h.aliases.includes(full)) return 0;
      if (h.term.startsWith(full)) return 1;
      if (h.aliases.some((a) => a.startsWith(full)) || h.term.split(/[^a-z0-9%&]+/).some((w) => w.startsWith(full))) return 2;
      if (h.term.includes(full) || h.aliases.some((a) => a.includes(full))) return 3;
      return 4;
    };
    return out.map((t) => [score(t), t]).filter((x) => x[0] >= 0).sort((a, b) => a[0] - b[0]).map((x) => x[1]);
  }

  function writeUrl(id, push) {
    const p = new URLSearchParams();
    if (st.q.trim()) p.set('q', st.q.trim());
    if (st.cat) p.set('cat', slug(st.cat));
    const qs = p.toString();
    const hash = `#/glossary${id ? '/' + encodeURIComponent(id) : ''}${!id && qs ? '?' + qs : ''}`;
    if (location.hash === hash) return;
    history[push ? 'pushState' : 'replaceState'](null, '', `${location.pathname}${location.search}${hash}`);
  }

  function apply() {
    const shown = matches();
    const searching = !!st.q.trim();
    if (searching) list.innerHTML = shown.map(entry).join('');
    else {
      const groups = new Map();
      for (const t of shown) { const l = letterOf(t); if (!groups.has(l)) groups.set(l, []); groups.get(l).push(t); }
      list.innerHTML = [...groups].map(([l, ts]) => `<section class="gl-group" aria-labelledby="gl-letter-${l === '#' ? 'num' : l}">
        <h2 class="gl-letter" id="gl-letter-${l === '#' ? 'num' : l}" data-letter-head="${l}" tabindex="-1">${l === '#' ? '0–9' : l}</h2>${ts.map(entry).join('')}</section>`).join('');
    }
    const have = new Set(searching ? [] : shown.map(letterOf));
    el.querySelectorAll('[data-letter]').forEach((b) => { b.disabled = !have.has(b.dataset.letter); });
    el.querySelectorAll('[data-cat]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.cat === (st.cat ? slug(st.cat) : ''))));
    $('#gl-count').textContent = shown.length === terms.length ? `${terms.length} terms` : `${shown.length} of ${terms.length} terms`;
    $('#gl-reset').hidden = !(searching || st.cat);
    $('#gl-empty').hidden = shown.length > 0;
    list.hidden = shown.length === 0;
    return shown;
  }

  // Scroll so the element sits just under the sticky header (and the sticky tools bar on wide screens).
  function scrollToEl(node, smooth) {
    const header = document.querySelector('.site-header')?.getBoundingClientRect().bottom || 0;
    const tools = $('.gl-tools');
    const sticky = getComputedStyle(tools).position === 'sticky' ? tools.offsetHeight + 8 : 0;
    const y = node.getBoundingClientRect().top + window.scrollY - header - sticky - 12;
    // Glide for short hops only; a long animated scroll through a hundred entries is slow and disorienting.
    const near = Math.abs(y - window.scrollY) < window.innerHeight * 1.5;
    window.scrollTo({ top: Math.max(0, y), behavior: smooth && near ? 'smooth' : 'auto' });
  }

  function goTo(id, { push = true, smooth = true } = {}) {
    if (!byId.has(id)) return;
    if (!list.querySelector(`[data-id="${id}"]`)) { st.q = ''; input.value = ''; if (st.cat && !inCat(byId.get(id), st.cat)) st.cat = ''; apply(); }
    const node = list.querySelector(`[data-id="${id}"]`);
    if (!node) return;
    list.querySelectorAll('.is-target').forEach((n) => n.classList.remove('is-target'));
    node.classList.add('is-target');
    $('#gl-note').hidden = true;
    writeUrl(id, push);
    scrollToEl(node, smooth);
    node.focus({ preventScroll: true });
  }
  jump = (id) => goTo(id, { push: false, smooth: false });

  const onInput = debounce(() => { st.q = input.value; $('#gl-note').hidden = true; apply(); writeUrl('', false); }, 140);
  input.addEventListener('input', onInput);
  input.addEventListener('keydown', (e) => { if (e.key === 'Escape' && input.value) { e.preventDefault(); input.value = ''; onInput(); } });
  el.addEventListener('click', (e) => {
    const t = e.target;
    const cat = t.closest('[data-cat]');
    if (cat) { st.cat = catBySlug.get(cat.dataset.cat) || ''; apply(); writeUrl('', false); return; }
    if (t.closest('#gl-reset, [data-clear]')) { st.q = ''; st.cat = ''; input.value = ''; $('#gl-note').hidden = true; apply(); writeUrl('', false); input.focus(); return; }
    const letter = t.closest('[data-letter]');
    if (letter) { const h = list.querySelector(`[data-letter-head="${letter.dataset.letter}"]`); if (h) { scrollToEl(h, true); h.focus({ preventScroll: true }); } return; }
    const go = t.closest('[data-goto]');
    if (go && !e.ctrlKey && !e.metaKey && !e.shiftKey && e.button === 0) { e.preventDefault(); goTo(go.dataset.goto); }
  });

  apply();
  pendingTarget = target || null;
  if (!target) writeUrl('', false);
  return () => { jump = null; pendingTarget = null; };
}

// Runs after the page is in the document: scroll to the deep-linked term (after the router's own scroll-to-top).
export function mounted() {
  const id = pendingTarget; pendingTarget = null;
  if (!id || !jump) return;
  const j = jump;
  requestAnimationFrame(() => { if (jump === j) j(id); });
}
