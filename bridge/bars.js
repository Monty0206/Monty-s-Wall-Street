/**
 * Bars for the confluence scorer, from the live TradingView chart or from Yahoo's public chart API.
 */
const YAHOO = {
  // timeframe -> Yahoo range/interval with enough bars for an EMA200 where Yahoo allows it
  D: ['2y', '1d'],
  W: ['5y', '1wk'],
  60: ['6mo', '60m'],
  30: ['1mo', '30m'],
  15: ['1mo', '15m'],
  5: ['1mo', '5m'],
  1: ['7d', '1m'],
};

export function yahooSymbol(symbol) {
  // TradingView "NASDAQ:AAPL" / "BRK.B" -> Yahoo "AAPL" / "BRK-B"
  return String(symbol).split(':').pop().replace('.', '-').toUpperCase();
}

export function parseYahoo(json) {
  const r = json?.chart?.result?.[0];
  if (!r) throw new Error(json?.chart?.error?.description || 'no chart data');
  const q = r.indicators.quote[0];
  const bars = [];
  (r.timestamp || []).forEach((t, i) => {
    const b = { time: t, open: q.open[i], high: q.high[i], low: q.low[i], close: q.close[i], volume: q.volume[i] ?? 0 };
    if ([b.open, b.high, b.low, b.close].every((x) => x != null)) bars.push(b);
  });
  return bars;
}

export async function yahooBars(symbol, tf, fetchImpl = fetch) {
  const [range, interval] = YAHOO[tf] || YAHOO.D;
  const url = `https://query2.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(yahooSymbol(symbol))}?range=${range}&interval=${interval}&includePrePost=false`;
  const res = await fetchImpl(url, { headers: { 'User-Agent': 'Mozilla/5.0 (compatible; monty-desk/1.0)' } });
  if (!res.ok) throw new Error(`Yahoo ${res.status} for ${symbol} ${tf}`);
  return parseYahoo(await res.json());
}

/** Read each timeframe off the live chart, then put the chart back on the timeframe it was on. */
export async function tradingViewBars(timeframes, { count = 300, symbol } = {}) {
  const { chart, data } = await import('tradingview-mcp/core');
  const state = await chart.getState();
  if (symbol && yahooSymbol(symbol) !== yahooSymbol(state.symbol)) {
    // never change what the user is looking at: a different symbol is read from Yahoo instead
    return { symbol: state.symbol, frames: null };
  }
  const out = {};
  try {
    for (const tf of timeframes) {
      await chart.setTimeframe({ timeframe: tf });
      const r = await data.getOhlcv({ count });
      out[tf] = r.bars;
    }
  } finally {
    await chart.setTimeframe({ timeframe: state.resolution }).catch(() => {});
  }
  return { symbol: state.symbol, frames: out };
}

export async function getFrames({ symbol, timeframes, source = 'auto' }) {
  if (source !== 'yahoo') {
    try {
      const tv = await tradingViewBars(timeframes, { symbol });
      if (tv.frames) return { symbol: tv.symbol, source: 'tradingview', frames: tv.frames };
      if (source === 'tradingview') throw new Error(`chart shows ${tv.symbol}, not ${symbol}`);
    } catch (e) {
      if (source === 'tradingview') throw e;
      if (!symbol) throw new Error(`TradingView not reachable (${e.message}) and no symbol given for Yahoo`);
    }
  }
  const frames = {};
  for (const tf of timeframes) frames[tf] = await yahooBars(symbol, tf);
  return { symbol: yahooSymbol(symbol), source: 'yahoo', frames };
}
