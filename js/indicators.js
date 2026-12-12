// Technical indicators, same definitions as docs/data-format.md.
// All functions take an array of numbers and return an array of the same length
// with `null` where the value cannot be computed yet.

export function sma(values, n) {
  const out = new Array(values.length).fill(null);
  let sum = 0;
  for (let i = 0; i < values.length; i++) {
    sum += values[i];
    if (i >= n) sum -= values[i - n];
    if (i >= n - 1) out[i] = sum / n;
  }
  return out;
}

// Exponential moving average, "adjust=False" style: seeded with the first value.
export function ema(values, n) {
  const out = new Array(values.length).fill(null);
  if (!values.length) return out;
  const a = 2 / (n + 1);
  let prev = values[0];
  out[0] = prev;
  for (let i = 1; i < values.length; i++) {
    prev = a * values[i] + (1 - a) * prev;
    out[i] = prev;
  }
  return out;
}

// Wilder's RSI (smoothing alpha = 1/n).
export function rsi(values, n = 14) {
  const out = new Array(values.length).fill(null);
  if (values.length < 2) return out;
  const a = 1 / n;
  let avgGain = 0, avgLoss = 0;
  for (let i = 1; i < values.length; i++) {
    const d = values[i] - values[i - 1];
    const gain = d > 0 ? d : 0;
    const loss = d < 0 ? -d : 0;
    if (i === 1) { avgGain = gain; avgLoss = loss; }
    else {
      avgGain = a * gain + (1 - a) * avgGain;
      avgLoss = a * loss + (1 - a) * avgLoss;
    }
    if (i >= n) {
      out[i] = avgLoss === 0 ? (avgGain === 0 ? 50 : 100) : 100 - 100 / (1 + avgGain / avgLoss);
    }
  }
  return out;
}

// MACD = EMA12 - EMA26, signal = EMA9 of MACD, hist = MACD - signal.
export function macd(values, fast = 12, slow = 26, sig = 9) {
  const ef = ema(values, fast), es = ema(values, slow);
  const line = values.map((_, i) => ef[i] - es[i]);
  const signal = ema(line, sig);
  const hist = line.map((v, i) => v - signal[i]);
  // The first `slow` values are dominated by the seed; hide them.
  for (let i = 0; i < Math.min(slow - 1, values.length); i++) { line[i] = null; signal[i] = null; hist[i] = null; }
  return { line, signal, hist };
}

// Bollinger bands: SMA(n) +/- k population standard deviations.
export function bollinger(values, n = 20, k = 2) {
  const mid = sma(values, n);
  const upper = new Array(values.length).fill(null);
  const lower = new Array(values.length).fill(null);
  for (let i = n - 1; i < values.length; i++) {
    let s = 0;
    for (let j = i - n + 1; j <= i; j++) s += (values[j] - mid[i]) ** 2;
    const sd = Math.sqrt(s / n);
    upper[i] = mid[i] + k * sd;
    lower[i] = mid[i] - k * sd;
  }
  return { mid, upper, lower };
}

// Highest / lowest close of the previous n days (excluding today).
export function rollingExtremes(values, n = 252) {
  const hi = new Array(values.length).fill(null);
  const lo = new Array(values.length).fill(null);
  for (let i = n; i < values.length; i++) {
    let h = -Infinity, l = Infinity;
    for (let j = i - n; j < i; j++) { if (values[j] > h) h = values[j]; if (values[j] < l) l = values[j]; }
    hi[i] = h; lo[i] = l;
  }
  return { hi, lo };
}
