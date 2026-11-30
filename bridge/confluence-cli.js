#!/usr/bin/env node
// npm run confluence -- TSLA [--entry 364.18 --stop 358.32 --target 370.04] [--tf D,60,5] [--source yahoo]
import { parseArgs } from 'node:util';
import { getFrames } from './bars.js';
import { confluence } from './confluence.js';

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    entry: { type: 'string' }, stop: { type: 'string' }, target: { type: 'string' },
    tf: { type: 'string', default: 'D,60,5' }, source: { type: 'string', default: 'auto' }, json: { type: 'boolean' },
  },
});
const num = (x) => (x == null ? undefined : Number(x));
try {
  const got = await getFrames({ symbol: positionals[0], timeframes: values.tf.split(','), source: values.source });
  const plan = values.entry ? { entry: num(values.entry), stop: num(values.stop), target: num(values.target) } : undefined;
  const r = confluence(got.frames, { plan });
  if (values.json) {
    console.log(JSON.stringify({ symbol: got.symbol, source: got.source, ...r }, null, 1));
  } else {
    console.log(`${got.symbol} (${got.source}): ${r.summary}`);
    for (const [tf, f] of Object.entries(r.frames)) {
      console.log(`\n${tf}: ${f.score ?? 'n/a'} ${f.bias ?? ''}`);
      for (const why of f.reasons) console.log(`  ${why}`);
    }
    if (r.plan_check) console.log(`\nplan: R:R ${r.plan_check.reward_risk ?? '-'}; ${r.plan_check.ok ? 'no flags' : r.plan_check.flags.join('; ')}`);
  }
  process.exit(0);
} catch (e) {
  console.error(`error: ${e.message}`);
  process.exit(1);
}
