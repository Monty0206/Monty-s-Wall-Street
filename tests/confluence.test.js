// node --test tests/   (offline)
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { parseYahoo, yahooSymbol } from '../bridge/bars.js';
import { atr, bySpeed, checkPlan, confluence, currentSession, ema, rsi, scoreTimeframe, swings, tfSeconds, vwap } from '../bridge/confluence.js';

/** n bars trending by `drift` per bar with a wave so swings form; `step` seconds apart. */
function series(n, { start = 100, drift = 0.3, wave = 2, step = 86400, vol = 1000, gapEvery } = {}) {
  const bars = [];
  let t = 1_700_000_000;
  for (let i = 0; i < n; i++) {
    const mid = start + drift * i + wave * Math.sin(i / 3);
    const open = mid - drift / 2;
    const close = mid + drift / 2;
    bars.push({ time: t, open, high: Math.max(open, close) + 0.5, low: Math.min(open, close) - 0.5, close, volume: vol });
    t += gapEvery && i % gapEvery === gapEvery - 1 ? 17.5 * 3600 : step;
  }
  return bars;
}

test('ema / rsi / atr basics', () => {
  assert.equal(ema([1, 2, 3], 5), null);
  const e = ema([1, 2, 3, 4, 5, 6], 3);
  assert.equal(e[2], 2);
  assert.ok(Math.abs(e[5] - 5) < 1e-9);
  assert.equal(rsi(Array.from({ length: 30 }, (_, i) => i)), 100);
  const down = rsi(Array.from({ length: 30 }, (_, i) => 30 - i));
  assert.ok(down < 1);
  assert.ok(Math.abs(atr(series(40, { drift: 0, wave: 0 })) - 1) < 1e-9);
});

test('vwap and session split on overnight gaps', () => {
  const bars = series(30, { step: 300, gapEvery: 10 });
  assert.equal(currentSession(bars).length, 10);
  assert.equal(vwap([{ high: 11, low: 9, close: 10, volume: 1 }, { high: 21, low: 19, close: 20, volume: 3 }]), 17.5);
  assert.equal(vwap([{ high: 1, low: 1, close: 1, volume: 0 }]), null);
});

test('swings find pivots', () => {
  const { highs, lows } = swings(series(60, { drift: 0, wave: 3 }));
  assert.ok(highs.length >= 2 && lows.length >= 2);
});

test('uptrend on every timeframe grades high and aligned', () => {
  const r = confluence({ D: series(260), 60: series(200, { step: 3600, gapEvery: 7 }), 5: series(150, { step: 300, gapEvery: 78 }) });
  assert.ok(r.score >= 75, `score ${r.score}`);
  assert.equal(r.grade, 'A');
  assert.equal(r.aligned, true);
  assert.equal(r.frames.D.bias, 'bullish');
  assert.ok(r.frames.D.ema200 != null);
  assert.ok(r.frames['5'].vwap != null, 'intraday frame gets VWAP');
  assert.equal(r.frames.D.vwap, null, 'daily frame does not');
});

test('downtrend grades low; mixed timeframes conflict', () => {
  const dn = { drift: -0.3, start: 200 };
  const r = confluence({ D: series(260, dn), 60: series(200, { ...dn, step: 3600 }), 5: series(150, { ...dn, step: 300 }) });
  assert.ok(r.score <= 25, `score ${r.score}`);
  assert.equal(r.grade, 'F');
  const mixed = confluence({ D: series(260), 5: series(150, { ...dn, step: 300 }) });
  assert.equal(mixed.conflicted, true);
  assert.match(mixed.summary, /conflict/);
});

test('timeframes are ordered by length, not by JS key order', () => {
  assert.deepEqual(bySpeed({ 5: 1, D: 2, 60: 3, W: 4 }).map(([k]) => k), ['W', 'D', '60', '5']);
  assert.equal(tfSeconds('1D'), 86400);
  assert.equal(tfSeconds('15'), 900);
  const r = confluence({ 5: series(150, { step: 300 }), D: series(260) });
  assert.match(r.summary, /D \w+, 5 \w+/);
});

test('too few bars is reported, not scored', () => {
  const f = scoreTimeframe(series(10));
  assert.equal(f.score, null);
  const r = confluence({ D: series(10) });
  assert.equal(r.score, null);
  assert.equal(r.grade, '?');
});

test('plan check flags', () => {
  const frames = { D: { swing_high: 105 }, 5: { atr: 2 } };
  const c = checkPlan({ entry: 100, stop: 99.5, target: 100.4 }, frames);
  assert.equal(c.ok, false);
  assert.ok(c.flags.some((f) => /reward:risk/.test(f)));
  assert.ok(c.flags.some((f) => /half the 5 ATR/.test(f)));
  const c2 = checkPlan({ entry: 100, stop: 98, target: 110 }, frames);
  assert.ok(c2.flags.some((f) => /D swing high 105/.test(f)));
  assert.equal(checkPlan({ entry: 100, stop: 101 }, frames).ok, false);
  assert.deepEqual(checkPlan({ entry: 100, stop: 97, target: 104 }, frames), { reward_risk: 1.33, flags: [], ok: true });
});

test('yahoo parsing on real TSLA bars', () => {
  const json = JSON.parse(readFileSync(new URL('./fixtures/TSLA-2026-10-19-5m.json', import.meta.url)));
  const bars = parseYahoo(json);
  assert.ok(bars.length > 5);
  assert.ok(bars.every((b) => b.high >= b.low && b.time > 0));
  assert.equal(yahooSymbol('NASDAQ:aapl'), 'AAPL');
  assert.equal(yahooSymbol('NYSE:BRK.B'), 'BRK-B');
  assert.throws(() => parseYahoo({ chart: { result: [], error: { description: 'No data' } } }), /No data/);
});
