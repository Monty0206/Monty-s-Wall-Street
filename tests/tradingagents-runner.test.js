import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { resolveRunner, run, WSL_SCRIPT } from '../bridge/tradingagents.js';

const no = () => false;
const yes = () => true;

test('macOS/Linux use the npm package first, then PATH', () => {
  assert.equal(resolveRunner({ platform: 'linux', env: {}, bin: '/x/bin.js', hasOnPath: no }).kind, 'npm');
  assert.equal(resolveRunner({ platform: 'darwin', env: {}, bin: null, hasOnPath: yes }).kind, 'path');
  const none = resolveRunner({ platform: 'linux', env: {}, bin: null, hasOnPath: no });
  assert.equal(none.kind, 'none');
  assert.match(none.why, /not installed/);
});

test('Windows goes through WSL and puts the question on stdin', () => {
  const r = resolveRunner({ platform: 'win32', env: {}, bin: '/x/bin.js', hasOnPath: yes });
  assert.equal(r.kind, 'wsl');
  const c = r.command('What is "AAPL" doing?\n{"a":1}', ['--limit', 'question.time=5m']);
  assert.equal(c.cmd, 'wsl.exe');
  assert.equal(c.stdin, 'What is "AAPL" doing?\n{"a":1}');
  assert.ok(!c.args.some((a) => a.includes('AAPL')), 'question never on the Windows command line');
  assert.deepEqual(c.args.slice(-2), ['--limit', 'question.time=5m']);
  assert.equal(r.command(null, ['--version']).stdin, null);
});

test('TRADINGAGENTS_RUNNER overrides', () => {
  assert.equal(resolveRunner({ platform: 'linux', env: { TRADINGAGENTS_RUNNER: 'wsl' }, bin: '/x', hasOnPath: yes }).kind, 'wsl');
  assert.equal(resolveRunner({ platform: 'linux', env: { TRADINGAGENTS_RUNNER: 'path' }, bin: '/x', hasOnPath: yes }).kind, 'path');
});

test('the WSL shell script delivers stdin as one -p argument, byte for byte', () => {
  // Simulate the Linux side: a fake ~/.local/bin/tradingagents that prints its argv as JSON.
  const home = mkdtempSync(join(tmpdir(), 'ta-'));
  mkdirSync(join(home, '.local', 'bin'), { recursive: true });
  const fake = join(home, '.local', 'bin', 'tradingagents');
  writeFileSync(fake, `#!/usr/bin/env node\nprocess.stdout.write(JSON.stringify(process.argv.slice(2)))\n`);
  chmodSync(fake, 0o755);
  const q = `Use the "risk-assessment" skill on TSLA.\n\`\`\`json\n{"price": 364.18, "note": "it's $5 & 'quoted'"}\n\`\`\``;
  const r = spawnSync('sh', ['-c', WSL_SCRIPT, 'tradingagents', '--limit', 'question.time=5m'], {
    input: q,
    env: { ...process.env, HOME: home },
  });
  assert.equal(r.status, 0, String(r.stderr));
  assert.deepEqual(JSON.parse(r.stdout), ['-p', q, '--limit', 'question.time=5m']);
});

test('run() reports a missing install instead of throwing', async () => {
  const res = await run({ kind: 'none', why: 'nope' }, 'q');
  assert.deepEqual(res, { code: 1, stdout: '', stderr: 'nope' });
});
