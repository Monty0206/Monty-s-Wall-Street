import assert from 'node:assert/strict';
import { test } from 'node:test';
import { sanity } from '../scripts/setup.js';

const good = { budget: 5000, max_loss_per_trade_usd: 50, max_daily_loss_usd: 150, no_entries_after: '15:30', flat_by: '15:55', paper: true };

test('sane limits pass', () => assert.deepEqual(sanity(good), []));
test('risky limits are called out', () => {
  const w = sanity({ ...good, max_loss_per_trade_usd: 200, max_daily_loss_usd: 100, no_entries_after: '16:00', paper: false });
  assert.equal(w.length, 4);
});
