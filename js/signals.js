// The 13 signals of the data contract, with plain-English explanations.
import { esc, isNum, fmtPct } from './util.js';

export const SIGNALS = [
  { id: 'golden_cross', dir: 'bullish', name: 'Golden cross', short: 'Golden cross', phrase: 'a golden cross', art: 'cross',
    what: 'The 50-day average price rises above the 200-day average price.',
    why: 'It means the last few months have been stronger than the last year, so a longer uptrend may be starting. It is slow: by the time it appears, a good part of the move has usually already happened.' },
  { id: 'death_cross', dir: 'bearish', name: 'Death cross', short: 'Death cross', phrase: 'a death cross', art: 'cross',
    what: 'The 50-day average price falls below the 200-day average price.',
    why: 'Recent months have been weaker than the last year, which can mark the start of a longer downtrend. The scary name is bigger than its track record: it often shows up late, near the end of a drop.' },
  { id: 'new_52w_high', dir: 'bullish', name: 'New 52-week high', short: '52w high', phrase: 'a new 52-week high', art: 'breakout',
    what: 'The stock closes above its highest close of the past year.',
    why: 'Everyone who bought in the past year is now in profit, so there are few "trapped" sellers above. Strong stocks tend to keep making new highs; this is the heart of momentum investing.' },
  { id: 'new_52w_low', dir: 'bearish', name: 'New 52-week low', short: '52w low', phrase: 'a new 52-week low', art: 'breakout',
    what: 'The stock closes below its lowest close of the past year.',
    why: 'Something is going wrong, or the market thinks so. Weak stocks often stay weak ("catching a falling knife"), although very sharp drops sometimes bounce.' },
  { id: 'rsi_oversold', dir: 'bullish', name: 'RSI oversold', short: 'Oversold', phrase: 'an oversold RSI reading', art: 'rsi',
    what: 'RSI (a 0–100 speedometer of recent price moves) drops below 30.',
    why: 'The stock has fallen fast and hard. Contrarian traders watch it as a possible bounce candidate, but in a real downtrend a stock can stay oversold for a long time.' },
  { id: 'rsi_overbought', dir: 'bearish', name: 'RSI overbought', short: 'Overbought', phrase: 'an overbought RSI reading', art: 'rsi',
    what: 'RSI (a 0–100 speedometer of recent price moves) rises above 70.',
    why: 'The stock has risen fast and may be "stretched", so some traders expect a pause. In strong uptrends, though, overbought readings are common and often not a reason to sell.' },
  { id: 'macd_bull_cross', dir: 'bullish', name: 'MACD bullish cross', short: 'MACD up', phrase: 'a bullish MACD cross', art: 'macd',
    what: 'The MACD line crosses above its signal line.',
    why: 'Short-term momentum has turned up compared with the recent past. It fires often, so on its own it is a weak, noisy hint.' },
  { id: 'macd_bear_cross', dir: 'bearish', name: 'MACD bearish cross', short: 'MACD down', phrase: 'a bearish MACD cross', art: 'macd',
    what: 'The MACD line crosses below its signal line.',
    why: 'Short-term momentum has turned down compared with the recent past. It fires often, so on its own it is a weak, noisy hint.' },
  { id: 'volume_surge_up', dir: 'bullish', name: 'Volume surge up', short: 'Vol surge ▲', phrase: 'a high-volume up day', art: 'volume',
    what: 'The stock rises 2% or more on at least twice its normal trading volume.',
    why: 'Big volume means big investors are involved, often after news such as earnings. Strong buying interest can carry on for days or weeks.' },
  { id: 'volume_surge_down', dir: 'bearish', name: 'Volume surge down', short: 'Vol surge ▼', phrase: 'a high-volume down day', art: 'volume',
    what: 'The stock falls 2% or more on at least twice its normal trading volume.',
    why: 'Heavy selling, often after bad news. It can mark the start of a slide, or a panic low that later recovers. Check the news before drawing conclusions.' },
  { id: 'cross_above_200', dir: 'bullish', name: 'Cross above 200-day average', short: 'Above 200d', phrase: 'a cross above the 200-day average', art: 'pricecross',
    what: 'The price closes above its 200-day average after being below it.',
    why: 'The 200-day average is the most-watched line between "long-term uptrend" and "long-term downtrend". Getting back above it is a first sign of recovery.' },
  { id: 'cross_below_200', dir: 'bearish', name: 'Cross below 200-day average', short: 'Below 200d', phrase: 'a cross below the 200-day average', art: 'pricecross',
    what: 'The price closes below its 200-day average after being above it.',
    why: 'The long-term trend may be breaking. Many investors treat it as a warning to be more careful with a stock.' },
  { id: 'pullback_bounce', dir: 'bullish', name: 'Pullback bounce', short: 'Pullback bounce', phrase: 'a pullback bounce', art: 'pullback',
    what: 'A stock in an uptrend dips below its 50-day average and then closes back above it.',
    why: 'Uptrends move in steps: up, rest, up. Buying after a dip ends lets you join a strong stock at a better price than chasing it at the top.' },
];

export const SIGNAL_BY_ID = Object.fromEntries(SIGNALS.map((s) => [s.id, s]));

export function signalMeta(id) {
  return SIGNAL_BY_ID[id] || { id, dir: 'neutral', name: id, short: id, phrase: id, art: null, what: '', why: '' };
}

// Small colored chip: arrow + label (never color alone).
export function chipHtml(id, daysAgo, { link = true } = {}) {
  const m = signalMeta(id);
  const arrow = m.dir === 'bullish' ? '▲' : m.dir === 'bearish' ? '▼' : '•';
  const when = isNum(daysAgo) ? (daysAgo === 0 ? 'on the latest day' : `${daysAgo} trading day${daysAgo === 1 ? '' : 's'} ago`) : '';
  const tip = `${m.name} (${m.dir})${when ? ', fired ' + when : ''}`;
  const age = isNum(daysAgo) && daysAgo > 0 ? `<span class="chip-age">${daysAgo}d</span>` : '';
  const inner = `<span aria-hidden="true">${arrow}</span> ${esc(m.short.replace(/ [▲▼]$/, ''))}${age}`;
  return link
    ? `<a class="chip ${m.dir}" href="#/scanner?sig=${encodeURIComponent(id)}" title="${esc(tip)}">${inner}</a>`
    : `<span class="chip ${m.dir}" title="${esc(tip)}">${inner}</span>`;
}

export const HORIZONS = [
  { h: '5', label: '1 week', short: '1W' },
  { h: '20', label: '1 month', short: '1M' },
  { h: '60', label: '3 months', short: '3M' },
];

/**
 * Compare a signal's stats with the baseline at one horizon.
 * Returns { kind, text } where kind is 'edge' | 'none' | 'worse' | 'na'.
 * For bearish signals an "edge" means returns after the signal were WORSE than a random day
 * (the warning was useful).
 */
export function compareToBaseline(dir, st, base, { pooled = false } = {}) {
  if (!st || !base || !isNum(st.avg) || !isNum(base.avg) || !st.n) return { kind: 'na', dAvg: null, dWin: null };
  const dAvg = st.avg - base.avg;
  const dWin = isNum(st.win) && isNum(base.win) ? st.win - base.win : 0;
  const tAvg = pooled ? 0.25 : 0.5;   // minimum average-return gap that we call an edge (percentage points)
  const tWin = pooled ? 1.5 : 3;
  const sign = dir === 'bearish' ? -1 : 1;
  const a = dAvg * sign, w = dWin * sign;
  let kind = 'none';
  if (a >= tAvg && w >= 0 || (w >= tWin && a >= 0)) kind = (a >= tAvg * 3 && w >= tWin * 2) ? 'strong' : 'edge';
  else if (a <= -tAvg && w <= 0 || (w <= -tWin && a <= 0)) kind = 'worse';
  return { kind, dAvg, dWin };
}

const pp = (v) => `${Math.abs(v).toFixed(1)} percentage point${Math.abs(v).toFixed(1) === '1.0' ? '' : 's'}`;

/** Plain-English verdict for one stock + one signal (uses the 1-month horizon). */
export function stockVerdict(symbol, sig, stats, baseline) {
  const m = signalMeta(sig);
  const st = stats?.['20'], base = baseline?.['20'];
  if (!st || !st.n || !isNum(st.win) || !base) {
    const n5 = stats?.['5']?.n || 0;
    return { kind: 'na', text: `Not enough history yet to say what happened one month after ${m.phrase} on ${symbol}${n5 ? ` (${n5} recent case${n5 === 1 ? '' : 's'} still in progress)` : ''}.` };
  }
  const cmp = compareToBaseline(m.dir, st, base);
  const n = st.n;
  const cases = `${n} case${n === 1 ? '' : 's'}`;
  let tail;
  if (m.dir === 'bearish') {
    tail = cmp.kind === 'strong' ? 'a clear warning sign in the past'
      : cmp.kind === 'edge' ? 'a mild warning sign in the past'
      : cmp.kind === 'worse' ? 'the stock actually did better than usual afterwards, so as a warning it failed'
      : 'no real difference from a random day';
  } else {
    tail = cmp.kind === 'strong' ? 'a clear edge in the past'
      : cmp.kind === 'edge' ? 'a mild edge'
      : cmp.kind === 'worse' ? 'worse than buying on a random day'
      : 'no real edge';
  }
  let text = `Historically, after ${m.phrase} ${symbol} was higher 1 month later ${st.win.toFixed(0)}% of the time vs ${base.win.toFixed(0)}% on a random day (average move ${fmtPct(st.avg, 1)} vs ${fmtPct(base.avg, 1)}): ${tail}, based on ${cases}.`;
  if (n < 10) text += ' That is too few cases to trust.';
  return { kind: cmp.kind, text, n };
}

/** Honest verdict for pooled stats over all stocks (signal-check page). */
export function pooledVerdict(sig, stats, baseline) {
  const m = signalMeta(sig);
  const st = stats?.['20'], base = baseline?.['20'];
  if (!st || !st.n || !isNum(st.avg) || !base) return { kind: 'na', text: 'No completed cases in the data yet.' };
  const cmp = compareToBaseline(m.dir, st, base, { pooled: true });
  const d = cmp.dAvg;
  const dTxt = pp(d);
  let text;
  if (m.dir === 'bearish') {
    if (cmp.kind === 'edge' || cmp.kind === 'strong') text = `Useful warning: one month later stocks did ${dTxt} worse than on a random day.`;
    else if (cmp.kind === 'worse') text = `Failed as a warning: one month later stocks did ${dTxt} BETTER than on a random day. Selling on this signal would have hurt.`;
    else text = `No real edge: one month later returns were about the same as on a random day (${d >= 0 ? '+' : '−'}${Math.abs(d).toFixed(1)} pts).`;
  } else {
    if (cmp.kind === 'edge' || cmp.kind === 'strong') text = `Beat a random day by ${dTxt} over the next month.`;
    else if (cmp.kind === 'worse') text = `Did worse than a random day by ${dTxt} over the next month.`;
    else text = `No real edge: one month later returns were about the same as on a random day (${d >= 0 ? '+' : '−'}${Math.abs(d).toFixed(1)} pts).`;
  }
  return { kind: cmp.kind, text };
}

// ---------- mini illustrations (schematic, not real data) ----------
const W = 220, H = 96;
function path(pts) { return pts.map((p, i) => `${i ? 'L' : 'M'}${p[0]},${p[1]}`).join(' '); }
function flipY(pts) { return pts.map(([x, y]) => [x, H - y]); }

export function illustration(id) {
  const m = signalMeta(id);
  const bear = m.dir === 'bearish';
  const f = (pts) => (bear ? flipY(pts) : pts);
  const mark = (x, y) => {
    const [[mx, my]] = f([[x, y]]);
    return `<circle cx="${mx}" cy="${my}" r="9" class="il-ring"/><circle cx="${mx}" cy="${my}" r="3.5" class="il-dot ${m.dir}"/>`;
  };
  const label = (x, y, t, cls = '') => `<text x="${x}" y="${y}" class="il-text ${cls}">${esc(t)}</text>`;
  let body = '';
  switch (m.art) {
    case 'cross': {
      const slow = [[8, 52], [60, 50], [110, 47], [160, 43], [212, 38]];
      const fast = [[8, 74], [50, 70], [90, 58], [120, 46], [160, 30], [212, 16]];
      body = `<path d="${path(f(slow))}" class="il-line s200"/><path d="${path(f(fast))}" class="il-line s50"/>${mark(120, 46)}`
        + label(8, bear ? 14 : 90, '50-day', 's50t') + label(150, bear ? 34 : 62, '200-day', 's200t');
      break;
    }
    case 'breakout': {
      const price = [[8, 70], [30, 52], [52, 60], [76, 38], [100, 55], [124, 44], [146, 50], [168, 36], [186, 24], [212, 12]];
      const lvl = f([[8, 34], [212, 34]]);
      body = `<path d="${path(lvl)}" class="il-level"/><path d="${path(f(price))}" class="il-line price"/>${mark(171, 34)}`
        + label(8, bear ? 78 : 27, bear ? '1-year low' : '1-year high');
      break;
    }
    case 'rsi': {
      const osc = [[8, 40], [36, 48], [62, 38], [90, 56], [116, 66], [140, 80], [158, 86], [176, 76], [194, 62], [212, 52]];
      const lvl = f([[8, 72], [212, 72]]);
      body = `<path d="${path(lvl)}" class="il-level"/><path d="${path(f(osc))}" class="il-line price"/>${mark(128, 72)}`
        + label(8, bear ? 19 : 86, bear ? '70 (overbought)' : '30 (oversold)');
      break;
    }
    case 'macd': {
      const sigl = [[8, 40], [50, 52], [90, 60], [130, 58], [170, 48], [212, 36]];
      const line = [[8, 30], [40, 56], [80, 74], [112, 66], [132, 57], [170, 34], [212, 14]];
      body = `<path d="${path(f(sigl))}" class="il-line s200"/><path d="${path(f(line))}" class="il-line s50"/>${mark(132, 57)}`
        + label(8, bear ? 90 : 14, 'MACD', 's50t') + label(150, bear ? 30 : 70, 'signal line', 's200t');
      break;
    }
    case 'volume': {
      const bars = [18, 22, 16, 20, 24, 18, 21, 17, 58, 30];
      const price = bear
        ? [[8, 14], [50, 18], [100, 15], [150, 19], [176, 20], [190, 42], [212, 44]]
        : [[8, 44], [50, 40], [100, 43], [150, 39], [176, 38], [190, 16], [212, 14]];
      body = bars.map((b, i) => `<rect x="${12 + i * 20}" y="${H - 4 - b * 0.75}" width="12" height="${b * 0.75}" rx="2" class="il-bar ${i === 8 ? m.dir : ''}"/>`).join('')
        + `<path d="${path(price)}" class="il-line price"/>` + label(96, 66, '2× normal volume');
      break;
    }
    case 'pricecross': {
      const avg = [[8, 46], [110, 46], [212, 42]];
      const price = [[8, 72], [34, 62], [58, 70], [84, 56], [108, 60], [130, 47], [152, 34], [176, 38], [212, 18]];
      body = `<path d="${path(f(avg))}" class="il-line s200"/><path d="${path(f(price))}" class="il-line price"/>${mark(131, 46)}`
        + label(8, bear ? 68 : 36, '200-day average', 's200t');
      break;
    }
    case 'pullback': {
      const avg = [[8, 80], [70, 66], [130, 52], [212, 34]];
      const price = [[8, 72], [40, 50], [72, 36], [100, 44], [124, 60], [140, 58], [152, 46], [180, 28], [212, 12]];
      body = `<path d="${path(avg)}" class="il-line s50"/><path d="${path(price)}" class="il-line price"/>${mark(150, 48)}`
        + label(8, 94, '50-day average', 's50t') + label(96, 78, 'dip, then back above');
      break;
    }
    default: return '';
  }
  return `<svg class="illus" viewBox="0 0 ${W} ${H}" role="img" aria-label="Schematic drawing of ${esc(m.name)}">${body}</svg>`;
}
