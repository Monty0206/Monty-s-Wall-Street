/**
 * How to run the TradingAgents CLI on this machine.
 *
 * TradingAgents ships macOS and Linux builds only. On macOS/Linux it comes from the npm package (or a
 * `tradingagents` on PATH from Tauric's installer). On Windows it runs inside WSL: install it there with
 * `curl -fsSL https://tauric.ai/tradingagents/install.sh | sh` and the bridge calls it through wsl.exe.
 *
 * Override with TRADINGAGENTS_RUNNER = "npm" | "path" | "wsl".
 */
import { spawn, spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';

const require = createRequire(import.meta.url);

// In WSL the question goes in on stdin, so quotes, newlines and JSON survive the Windows -> Linux hop intact.
export const WSL_SCRIPT = 'q="$(cat)"; exec "$HOME/.local/bin/tradingagents" -p "$q" "$@"';

export function npmBin() {
  try {
    const pkg = require.resolve('@tauric/tradingagents/package.json');
    return join(dirname(pkg), require(pkg).bin.tradingagents);
  } catch {
    return null;
  }
}

function onPath(cmd) {
  const r = spawnSync(process.platform === 'win32' ? 'where' : 'which', [cmd], { stdio: 'ignore' });
  return r.status === 0;
}

/** -> { kind, describe, command(question|null, extraArgs) => {cmd, args, stdin} } or { kind: 'none', why } */
export function resolveRunner({ platform = process.platform, env = process.env, bin = npmBin(), hasOnPath = onPath } = {}) {
  const want = env.TRADINGAGENTS_RUNNER;
  if ((want === 'npm' || !want) && bin && platform !== 'win32') {
    return {
      kind: 'npm',
      describe: 'npm package @tauric/tradingagents',
      command: (q, extra) => ({ cmd: process.execPath, args: [bin, ...(q == null ? [] : ['-p', q]), ...extra], stdin: null }),
    };
  }
  if ((want === 'path' || !want) && platform !== 'win32' && hasOnPath('tradingagents')) {
    return {
      kind: 'path',
      describe: 'tradingagents on PATH',
      command: (q, extra) => ({ cmd: 'tradingagents', args: [...(q == null ? [] : ['-p', q]), ...extra], stdin: null }),
    };
  }
  if (want === 'wsl' || (!want && platform === 'win32')) {
    return {
      kind: 'wsl',
      describe: 'WSL (~/.local/bin/tradingagents)',
      command: (q, extra) =>
        q == null
          ? { cmd: 'wsl.exe', args: ['-e', 'sh', '-c', 'exec "$HOME/.local/bin/tradingagents" "$@"', 'tradingagents', ...extra], stdin: null }
          : { cmd: 'wsl.exe', args: ['-e', 'sh', '-c', WSL_SCRIPT, 'tradingagents', ...extra], stdin: q },
    };
  }
  return {
    kind: 'none',
    why:
      platform === 'win32'
        ? 'TradingAgents has no Windows build: install WSL, then inside it run the Tauric installer (see README).'
        : 'TradingAgents is not installed: run npm install, or the Tauric installer.',
  };
}

/** Run one call. Resolves { code, stdout, stderr }. */
export function run(runner, question, extra = [], env = process.env) {
  if (runner.kind === 'none') return Promise.resolve({ code: 1, stdout: '', stderr: runner.why });
  const { cmd, args, stdin } = runner.command(question, extra);
  return new Promise((resolve) => {
    const child = spawn(cmd, args, {
      env: { ...env, TRADINGAGENTS_NO_UPDATE_CHECK: '1' },
      stdio: [stdin == null ? 'ignore' : 'pipe', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (d) => (stdout += d));
    child.stderr.on('data', (d) => (stderr += d));
    child.on('error', (e) => resolve({ code: 1, stdout, stderr: `${stderr}${e.message}` }));
    child.on('close', (code) => resolve({ code, stdout, stderr }));
    if (stdin != null) child.stdin.end(stdin);
  });
}
