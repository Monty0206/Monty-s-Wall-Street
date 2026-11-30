import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { ALPACA_VERSION, missing, paperEnv, TOOLSETS } from '../bridge/alpaca-paper.js';

test('paper is forced even when the environment asks for live', () => {
  for (const v of [undefined, 'false', 'FALSE', '0', 'no', 'live']) {
    assert.equal(paperEnv({ ALPACA_PAPER_TRADE: v }).ALPACA_PAPER_TRADE, 'true');
  }
});

test('toolsets default to account, trading and stock data only', () => {
  assert.equal(paperEnv({}).ALPACA_TOOLSETS, TOOLSETS);
  assert.equal(paperEnv({ ALPACA_TOOLSETS: 'account' }).ALPACA_TOOLSETS, 'account');
});

test('missing keys and uvx are reported', () => {
  assert.equal(missing({}, false).length, 3);
  assert.deepEqual(missing({ ALPACA_API_KEY: 'k', ALPACA_SECRET_KEY: 's' }, true), []);
});

test('version is pinned', () => assert.match(ALPACA_VERSION, /^\d+\.\d+\.\d+$/));

test('order tools need approval and account-wide tools are denied', () => {
  const s = JSON.parse(readFileSync(new URL('../.claude/settings.json', import.meta.url)));
  const ask = new Set(s.permissions.ask);
  const deny = new Set(s.permissions.deny);
  for (const t of ['place_stock_order', 'cancel_order_by_id', 'replace_order_by_id', 'close_position']) {
    assert.ok(ask.has(`mcp__alpaca__${t}`), t);
  }
  for (const t of ['place_option_order', 'place_crypto_order', 'close_all_positions', 'cancel_all_orders']) {
    assert.ok(deny.has(`mcp__alpaca__${t}`), t);
  }
  assert.ok(!(s.permissions.allow || []).some((t) => t.startsWith('mcp__alpaca__place')), 'no order tool in allow');
});
