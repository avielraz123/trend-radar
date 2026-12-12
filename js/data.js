// Loads the JSON files described in docs/data-format.md. Read-only.
const params = new URLSearchParams(location.search);
let base = params.get('data') || 'data/';
if (!base.endsWith('/')) base += '/';
export const DATA_BASE = base;

const cache = new Map();
let version = '';

async function fetchJson(file, { bust = true } = {}) {
  const url = DATA_BASE + file + (bust && version ? `?v=${encodeURIComponent(version)}` : '');
  let res;
  try { res = await fetch(url, bust ? {} : { cache: 'no-store' }); }
  catch (e) { throw new DataError(file, 'network'); }
  if (!res.ok) throw new DataError(file, res.status === 404 ? 'missing' : `http ${res.status}`);
  try { return await res.json(); } catch { throw new DataError(file, 'invalid'); }
}

export class DataError extends Error {
  constructor(file, reason) { super(`Could not load ${file} (${reason})`); this.file = file; this.reason = reason; }
}

function load(file, opts) {
  if (!cache.has(file)) {
    const p = fetchJson(file, opts).catch((e) => { cache.delete(file); throw e; });
    cache.set(file, p);
  }
  return cache.get(file);
}

export async function loadMeta() {
  const meta = await load('meta.json', { bust: false });
  version = meta.generated_at || meta.as_of || '';
  return meta;
}

/** Core data needed on every page: meta, universe, snapshot (+ lookup maps). */
let corePromise = null;
export function loadCore() {
  if (!corePromise) {
    corePromise = (async () => {
      const meta = await loadMeta();
      const [universe, snapshot] = await Promise.all([load('universe.json'), load('snapshot.json')]);
      const info = new Map(universe.map((u) => [u.symbol, u]));
      const rows = (snapshot.rows || []).map((r) => {
        const u = info.get(r.symbol) || {};
        return { ...r, signals: r.signals || [], name: u.name || r.symbol, type: u.type || 'stock', sector: u.sector || null, industry: u.industry || null };
      });
      const rowBySymbol = new Map(rows.map((r) => [r.symbol, r]));
      return { meta, universe, info, snapshot, rows, rowBySymbol };
    })().catch((e) => { corePromise = null; throw e; });
  }
  return corePromise;
}

export const loadMarket = () => load('market.json');
export const loadSignalStats = () => load('signal-stats.json');
export const loadStock = (symbol) => load(`stocks/${symbol}.json`);
export const loadCompanion = () => load('companion.json');
