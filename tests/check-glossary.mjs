// Static checks for the glossary data and for term ids used in page code. No browser needed.
// Usage: node tests/check-glossary.mjs
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const { TERMS, CATEGORIES } = await import(pathToFileURL(join(root, 'js', 'glossary-data.js')).href);

// Ids that other parts of the app rely on.
const REQUIRED = ['golden-cross', 'death-cross', '52-week-high', '52-week-low', 'rsi', 'overbought', 'oversold', 'macd', 'volume', 'volume-surge',
  'moving-average', '50-day-average', '200-day-average', 'uptrend', 'downtrend', 'pullback', 'breakout', 'momentum', 'momentum-score',
  'relative-strength', 'win-rate', 'baseline', 'backtest', 'sector', 'breadth', 'support', 'resistance', 'volatility', 'stop-loss',
  'risk-reward', 'diversification'];
const ROUTES = ['', 'scanner', 'stock', 'signals', 'companion', 'learn', 'glossary', 'settings'];

const errors = [];
const err = (m) => errors.push(m);
const ids = new Set();
const filled = (v) => typeof v === 'string' && v.trim().length > 0;

if (TERMS.length < 80) err(`only ${TERMS.length} terms (need at least 80)`);
for (const t of TERMS) {
  const at = `[${t.id}]`;
  if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(t.id || '')) err(`${at} id is not kebab-case`);
  if (ids.has(t.id)) err(`${at} duplicate id`);
  ids.add(t.id);
  for (const k of ['term', 'category', 'short', 'example']) if (!filled(t[k])) err(`${at} empty ${k}`);
  if (!CATEGORIES.includes(t.category)) err(`${at} unknown category "${t.category}"`);
  if (!Array.isArray(t.aliases) || t.aliases.some((a) => !filled(a))) err(`${at} aliases must be an array of non-empty strings`);
  if (!Array.isArray(t.long) || !t.long.length || t.long.some((p) => !filled(p))) err(`${at} long must be a non-empty array of paragraphs`);
  if (!Array.isArray(t.related) || !t.related.length) err(`${at} related is empty`);
  if (filled(t.short) && t.short.length > 240) err(`${at} short is ${t.short.length} chars (max 240 for the pop-up)`);
  if (/\[\[/.test(t.short || '') || /\[\[/.test(t.example || '')) err(`${at} short/example must be plain text (no [[links]])`);
  if (t.see !== undefined) {
    if (!/^#\//.test(t.see)) err(`${at} see must be an in-app link starting with #/`);
    else if (!ROUTES.includes(t.see.slice(2).split(/[/?]/)[0])) err(`${at} see points to an unknown route: ${t.see}`);
    if (!filled(t.seeLabel)) err(`${at} see without seeLabel`);
  }
}
for (const t of TERMS) {
  for (const r of t.related || []) {
    if (!ids.has(r)) err(`[${t.id}] related id does not exist: ${r}`);
    if (r === t.id) err(`[${t.id}] lists itself as related`);
  }
  if (new Set(t.related).size !== (t.related || []).length) err(`[${t.id}] duplicate related ids`);
  for (const p of t.long || []) for (const m of p.matchAll(/\[\[([^\]|]+)(?:\|[^\]]*)?\]\]/g)) {
    if (!ids.has(m[1])) err(`[${t.id}] long text links to an unknown id: ${m[1]}`);
    if (m[1] === t.id) err(`[${t.id}] long text links to itself`);
  }
  if (/\[\[|\]\]/.test((t.long || []).join(' ').replace(/\[\[[a-z0-9-]+(\|[^\]]*)?\]\]/g, ''))) err(`[${t.id}] malformed [[link]] in long text`);
}
for (const c of CATEGORIES) if (!TERMS.some((t) => t.category === c)) err(`category has no terms: ${c}`);
for (const r of REQUIRED) if (!ids.has(r)) err(`required id is missing: ${r}`);

// Every signal of js/signals.js must have a glossary entry that links to its card.
const sigSrc = readFileSync(join(root, 'js', 'signals.js'), 'utf8');
const signalIds = [...sigSrc.matchAll(/\{ id: '([a-z0-9_]+)', dir:/g)].map((m) => m[1]);
if (signalIds.length !== 13) err(`expected 13 signals in js/signals.js, found ${signalIds.length}`);
const termsSrc = readFileSync(join(root, 'js', 'terms.js'), 'utf8');
const mapBody = (/SIGNAL_TERMS = \{([\s\S]*?)\};/.exec(termsSrc) || [])[1] || '';
const sigMap = Object.fromEntries([...mapBody.matchAll(/([a-z0-9_]+): '([a-z0-9-]+)'/g)].map((m) => [m[1], m[2]]));
for (const s of signalIds) {
  const t = TERMS.find((x) => x.signal === s);
  if (!t) { err(`signal ${s} has no glossary entry (field signal)`); continue; }
  if (t.see !== `#/signals?sig=${s}`) err(`[${t.id}] see should be #/signals?sig=${s}`);
  if (sigMap[s] !== t.id) err(`SIGNAL_TERMS.${s} in js/terms.js is "${sigMap[s]}", expected "${t.id}"`);
}

// Term ids used in page code must exist.
const used = new Map(); // id -> files
const note = (id, f) => { if (!used.has(id)) used.set(id, new Set()); used.get(id).add(f); };
const files = [...readdirSync(join(root, 'js', 'pages')).filter((f) => f.endsWith('.js')).map((f) => join('js', 'pages', f)),
  ...readdirSync(join(root, 'js')).filter((f) => f.endsWith('.js') && f !== 'glossary-data.js' && f !== 'terms.js').map((f) => join('js', f))];
for (const f of files) {
  const src = readFileSync(join(root, f), 'utf8').split('\n').filter((l) => !/^\s*(\/\/|\*|\/\*)/.test(l)).join('\n'); // ignore comment lines
  for (const m of src.matchAll(/\bterm\(\s*'([a-z0-9-]+)'/g)) note(m[1], f);
  for (const m of src.matchAll(/data-term="([a-z0-9-]+)"/g)) note(m[1], f);
  for (const m of src.matchAll(/\[\[([a-z0-9-]+)[|\]]/g)) note(m[1], f);
  if (/autoTerms/.test(src)) for (const m of src.matchAll(/\['[^'\n]+',\s*'([a-z0-9-]+)'\]/g)) note(m[1], f);
}
for (const [id, fs] of used) if (!ids.has(id)) err(`unknown term id "${id}" used in ${[...fs].join(', ')}`);

if (errors.length) {
  console.error(`check-glossary: ${errors.length} problem(s)\n - ${errors.join('\n - ')}`);
  process.exit(1);
}
const byCat = CATEGORIES.map((c) => `${c}: ${TERMS.filter((t) => t.category === c).length}`).join(', ');
console.log(`check-glossary: OK. ${TERMS.length} terms (${byCat}). ${used.size} distinct term ids used in page code.`);
