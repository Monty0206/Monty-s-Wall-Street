/**
 * Multi-timeframe confluence for a long day trade: does the daily, the hourly and the 5-minute chart agree?
 * Pure functions over bars ({time, open, high, low, close, volume}, oldest first), so they run the same on
 * TradingView bars and on Yahoo bars, and test offline.
 */

export function ema(values, n) {
  if (values.length < n) return null;
  const k = 2 / (n + 1);
  let e = values.slice(0, n).reduce((a, b) => a + b, 0) / n;
  const out = new Array(n - 1).fill(null);
  out.push(e);
  for (let i = n; i < values.length; i++) {
    e = values[i] * k + e * (1 - k);
    out.push(e);
  }
  return out;
}

/** Wilder RSI; returns the last value or null. */
export function rsi(closes, n = 14) {
  if (closes.length <= n) return null;
  let gain = 0;
  let loss = 0;
  for (let i = 1; i <= n; i++) {
    const d = closes[i] - closes[i - 1];
    if (d > 0) gain += d;
    else loss -= d;
  }
  gain /= n;
  loss /= n;
  for (let i = n + 1; i < closes.length; i++) {
    const d = closes[i] - closes[i - 1];
    gain = (gain * (n - 1) + Math.max(d, 0)) / n;
    loss = (loss * (n - 1) + Math.max(-d, 0)) / n;
  }
  if (loss === 0) return 100;
  return 100 - 100 / (1 + gain / loss);
}

export function atr(bars, n = 14) {
  if (bars.length <= n) return null;
  const tr = [];
  for (let i = 1; i < bars.length; i++) {
    const { high, low } = bars[i];
    const pc = bars[i - 1].close;
    tr.push(Math.max(high - low, Math.abs(high - pc), Math.abs(low - pc)));
  }
  let a = tr.slice(0, n).reduce((x, y) => x + y, 0) / n;
  for (let i = n; i < tr.length; i++) a = (a * (n - 1) + tr[i]) / n;
  return a;
}

/** Bars since the last gap longer than `gapSec` (a new session for intraday bars). */
export function currentSession(bars, gapSec = 2 * 3600) {
  let start = 0;
  for (let i = 1; i < bars.length; i++) if (bars[i].time - bars[i - 1].time > gapSec) start = i;
  return bars.slice(start);
}

export function vwap(bars) {
  let pv = 0;
  let v = 0;
  for (const b of bars) {
    const vol = b.volume || 0;
    pv += ((b.high + b.low + b.close) / 3) * vol;
    v += vol;
  }
  return v > 0 ? pv / v : null;
}

/** Pivot highs/lows: a bar whose high (low) is the extreme of `k` bars either side. */
export function swings(bars, k = 3) {
  const highs = [];
  const lows = [];
  for (let i = k; i < bars.length - k; i++) {
    const win = bars.slice(i - k, i + k + 1);
    if (win.every((b) => b.high <= bars[i].high)) highs.push({ i, price: bars[i].high });
    if (win.every((b) => b.low >= bars[i].low)) lows.push({ i, price: bars[i].low });
  }
  return { highs, lows };
}

const round = (x, d = 2) => (x == null || !Number.isFinite(x) ? null : Math.round(x * 10 ** d) / 10 ** d);

/**
 * Score one timeframe for a long, -100..+100, with the reasons. `intraday` adds a VWAP check.
 * Each check votes +w (bullish), -w (bearish) or 0; the score is the weighted sum over the weights used.
 */
export function scoreTimeframe(bars, { intraday = false } = {}) {
  if (!bars || bars.length < 30) return { score: null, reasons: ['not enough bars'], checks: [] };
  const closes = bars.map((b) => b.close);
  const last = bars[bars.length - 1];
  const e20 = ema(closes, 20);
  const e50 = ema(closes, 50);
  const e200 = ema(closes, 200);
  const at = (arr, back = 0) => (arr ? arr[arr.length - 1 - back] : null);
  const checks = [];
  const vote = (name, w, v, why) => checks.push({ name, w, v, why });

  vote('price>ema20', 1, last.close > at(e20) ? 1 : -1, `close ${round(last.close)} vs EMA20 ${round(at(e20))}`);
  const slope = at(e20) - at(e20, 5);
  vote('ema20 rising', 1, slope > 0 ? 1 : -1, `EMA20 ${slope > 0 ? 'rising' : 'falling'} over 5 bars`);
  if (e50) {
    vote('ema20>ema50', 1.5, at(e20) > at(e50) ? 1 : -1, `EMA20 ${at(e20) > at(e50) ? 'above' : 'below'} EMA50 ${round(at(e50))}`);
  }
  if (e200) {
    vote('price>ema200', 1.5, last.close > at(e200) ? 1 : -1, `close ${last.close > at(e200) ? 'above' : 'below'} EMA200 ${round(at(e200))}`);
  }
  const r = rsi(closes);
  if (r != null) {
    // momentum without being stretched: 50-70 is the sweet spot for a long
    const v = r >= 50 && r <= 70 ? 1 : r > 75 ? -0.5 : r < 40 ? -1 : 0;
    vote('rsi', 1, v, `RSI ${round(r, 1)}${r > 75 ? ' (stretched)' : r < 40 ? ' (weak)' : ''}`);
  }
  const { highs, lows } = swings(bars.slice(-60));
  if (highs.length >= 2 && lows.length >= 2) {
    const hh = highs[highs.length - 1].price > highs[highs.length - 2].price;
    const hl = lows[lows.length - 1].price > lows[lows.length - 2].price;
    vote('structure', 1.5, hh && hl ? 1 : !hh && !hl ? -1 : 0,
      hh && hl ? 'higher highs and higher lows' : !hh && !hl ? 'lower highs and lower lows' : 'mixed swings');
  }
  const vols = bars.slice(-21, -1).map((b) => b.volume || 0);
  const avgVol = vols.reduce((a, b) => a + b, 0) / (vols.length || 1);
  if (avgVol > 0 && last.volume != null) {
    const rel = last.volume / avgVol;
    const up = last.close >= last.open;
    vote('volume', 0.5, rel > 1.2 ? (up ? 1 : -1) : 0, `last bar volume ${round(rel, 1)}x average on a ${up ? 'green' : 'red'} bar`);
  }
  let vw = null;
  if (intraday) {
    vw = vwap(currentSession(bars));
    if (vw != null) vote('vwap', 1.5, last.close > vw ? 1 : -1, `close ${last.close > vw ? 'above' : 'below'} session VWAP ${round(vw)}`);
  }
  const wsum = checks.reduce((a, c) => a + c.w, 0);
  const score = Math.round((100 * checks.reduce((a, c) => a + c.w * c.v, 0)) / wsum);
  return {
    score,
    bias: score >= 35 ? 'bullish' : score <= -35 ? 'bearish' : 'neutral',
    close: round(last.close),
    ema20: round(at(e20)),
    ema50: round(at(e50)),
    ema200: round(at(e200)),
    rsi: round(r, 1),
    atr: round(atr(bars)),
    vwap: round(vw),
    swing_high: round(highs.length ? highs[highs.length - 1].price : null),
    swing_low: round(lows.length ? lows[lows.length - 1].price : null),
    reasons: checks.map((c) => `${c.v > 0 ? '+' : c.v < 0 ? '-' : '·'} ${c.why}`),
    checks,
  };
}

/** Timeframe length in seconds: "5" -> 300, "60" -> 3600, "D" -> 86400. */
export function tfSeconds(tf) {
  const m = /^(\d*)([SDWM]?)$/i.exec(String(tf).trim());
  if (!m) return Infinity;
  const n = Number(m[1] || 1);
  const unit = { '': 60, S: 1, D: 86400, W: 604800, M: 2592000 }[m[2].toUpperCase()];
  return n * unit;
}

/** Entries slowest first. Object key order cannot be trusted: JS puts "5" and "60" before "D". */
export function bySpeed(obj) {
  return Object.entries(obj).sort(([a], [b]) => tfSeconds(b) - tfSeconds(a));
}

/** Plan sanity against the charts: room to the target, stop beyond the noise, reward:risk. */
export function checkPlan(plan, frames) {
  if (!plan || plan.entry == null || plan.stop == null) return null;
  const { entry, stop } = plan;
  const risk = entry - stop;
  const flags = [];
  if (risk <= 0) return { flags: ['stop is not below the entry'], ok: false };
  if (plan.target != null) {
    const rr = (plan.target - entry) / risk;
    if (rr < 1) flags.push(`reward:risk ${round(rr)} is under 1`);
    for (const [tf, f] of bySpeed(frames)) {
      if (f?.swing_high != null && f.swing_high > entry && f.swing_high < plan.target) {
        flags.push(`${tf} swing high ${f.swing_high} sits between entry and target`);
      }
    }
  }
  const ordered = bySpeed(frames);
  const [fastTf, fast] = ordered.length ? ordered[ordered.length - 1] : [];
  if (fast?.atr != null && risk < 0.5 * fast.atr) {
    flags.push(`stop is ${round(risk)} away, under half the ${fastTf} ATR (${fast.atr}): likely noise`);
  }
  return { reward_risk: plan.target != null ? round((plan.target - entry) / risk) : null, flags, ok: flags.length === 0 };
}

export const DEFAULT_WEIGHTS = { D: 0.4, 60: 0.35, 5: 0.25 };

/**
 * framesBars: { D: bars, 60: bars, 5: bars } (any timeframe keys; those not daily/weekly count as intraday).
 * Returns per-timeframe scores, a 0-100 confluence score for a long, a grade and the agreement summary.
 */
export function confluence(framesBars, { weights = DEFAULT_WEIGHTS, plan } = {}) {
  const frames = {};
  for (const [tf, bars] of bySpeed(framesBars)) {
    frames[tf] = scoreTimeframe(bars, { intraday: tfSeconds(tf) < 86400 });
  }
  let wsum = 0;
  let acc = 0;
  for (const [tf, f] of Object.entries(frames)) {
    if (f.score == null) continue;
    const w = weights[tf] ?? 1 / Object.keys(frames).length;
    wsum += w;
    acc += w * f.score;
  }
  const raw = wsum ? acc / wsum : null; // -100..100
  const score = raw == null ? null : Math.round((raw + 100) / 2); // 0..100
  const biases = Object.values(frames).map((f) => f.bias).filter(Boolean);
  const aligned = biases.length > 0 && biases.every((b) => b === 'bullish');
  const conflicted = biases.includes('bullish') && biases.includes('bearish');
  const grade = score == null ? '?' : score >= 75 ? 'A' : score >= 62 ? 'B' : score >= 50 ? 'C' : score >= 38 ? 'D' : 'F';
  const planCheck = checkPlan(plan, frames);
  const summary =
    score == null
      ? 'not enough data'
      : `${grade} (${score}/100) for a long: ${bySpeed(frames)
          .map(([tf, f]) => `${tf} ${f.bias ?? 'n/a'}`)
          .join(', ')}${aligned ? ' — all timeframes agree' : conflicted ? ' — timeframes conflict' : ''}`;
  for (const f of Object.values(frames)) delete f.checks;
  return { score, grade, aligned, conflicted, summary, frames, plan_check: planCheck };
}
