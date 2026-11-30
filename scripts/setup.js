#!/usr/bin/env node
/**
 * npm run setup  — guided setup and health check for the whole desk.
 *
 * 1. checks Node, Python, TradingAgents (npm / PATH / WSL), TradingView's debug port, uv + Alpaca paper keys
 * 2. writes trader/config.json (your risk limits) if it does not exist yet, asking for each value
 * 3. prints what is ready and the exact next step for anything that is not
 *
 * Flags: --yes (accept defaults, no questions), --reconfigure (ask again even if trader/config.json exists)
 * Nothing here installs software or sends anything anywhere except a local check of TradingView's port.
 */
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createInterface } from 'node:readline/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { missing as alpacaMissing } from '../bridge/alpaca-paper.js';
import { resolveRunner, run } from '../bridge/tradingagents.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const CONFIG = join(ROOT, 'trader', 'config.json');
const EXAMPLE = join(ROOT, '.claude', 'skills', 'trader-budget', 'config.example.json');
const args = new Set(process.argv.slice(2));
const win = process.platform === 'win32';

const results = [];
const ok = (name, detail) => results.push({ s: '✔', name, detail });
const bad = (name, detail, fix) => results.push({ s: '✘', name, detail, fix });
const opt = (name, detail, fix) => results.push({ s: '–', name, detail, fix });

function version(cmd, argv = ['--version']) {
  const r = spawnSync(cmd, argv, { encoding: 'utf8', shell: false });
  return r.status === 0 ? `${r.stdout}${r.stderr}`.trim().split('\n')[0] : null;
}

// ---------------------------------------------------------------- checks

function checkNode() {
  const major = Number(process.versions.node.split('.')[0]);
  if (major >= 22) ok('Node.js', process.versions.node);
  else bad('Node.js', process.versions.node, 'Install Node.js 22 or newer from nodejs.org');
}

function checkPython() {
  const v = version('python3');
  if (v && /Python 3\.(\d+)/.test(v) && Number(v.match(/Python 3\.(\d+)/)[1]) >= 8) return ok('Python', `${v} (python3)`);
  const alt = version('python') || version('py', ['-3', '--version']);
  bad(
    'Python 3.8+ as `python3`',
    alt ? `found ${alt}, but the trader skills call \`python3\`` : 'not found',
    win
      ? 'Install Python 3.12 from the Microsoft Store (it provides `python3`), then reopen the terminal'
      : 'Install Python 3 (macOS: `brew install python`; Linux: your package manager)',
  );
}

async function checkTradingAgents() {
  const runner = resolveRunner();
  if (runner.kind === 'none') return bad('TradingAgents', runner.why, taFix());
  const v = await run(runner, null, ['--version']);
  if (v.code !== 0) return bad('TradingAgents', `${runner.describe}: ${(v.stderr || v.stdout).trim().split('\n')[0]}`, taFix());
  ok('TradingAgents', `${v.stdout.trim()} via ${runner.describe}`);
  results.push({
    s: '!',
    name: 'TradingAgents model',
    detail: 'not checked (a test question costs tokens)',
    fix: `Set one once: ${win ? 'in WSL, ' : ''}\`tradingagents key anthropic\` (or tauric / openai / openrouter); see README "Models"`,
  });
}

function taFix() {
  return win
    ? 'TradingAgents has no Windows build. In PowerShell (admin): `wsl --install`, reboot, open Ubuntu, then run: ' +
        '`curl -fsSL https://tauric.ai/tradingagents/install.sh | sh` and `~/.local/bin/tradingagents key anthropic`'
    : 'Run `npm install` again, or `curl -fsSL https://tauric.ai/tradingagents/install.sh | sh`';
}

async function checkTradingView() {
  try {
    const { health } = await import('tradingview-mcp/core');
    const h = await Promise.race([health.healthCheck(), new Promise((_, rej) => setTimeout(() => rej(new Error('timed out')), 8000))]);
    if (h?.success === false || h?.error) throw new Error(h.error || 'not connected');
    ok('TradingView Desktop', 'debug port 9222 connected');
  } catch (e) {
    bad('TradingView Desktop', `not reachable on port 9222 (${e.message.split('\n')[0]})`,
      'Open TradingView Desktop with `npx tv launch` (it restarts it with the debug port), then rerun setup');
  }
}

function checkAlpaca() {
  const gaps = alpacaMissing();
  if (!gaps.length) ok('Alpaca paper trading', 'keys + uvx found (paper forced)');
  else opt('Alpaca paper trading (optional)', `missing: ${gaps.map((g) => g.split(' ')[0]).join(', ')}`, 'See README "Paper trading"');
}

function checkSec(cfg) {
  const ua = process.env.SEC_USER_AGENT || cfg?.sec_user_agent;
  if (ua && !/you@example\.com/.test(ua)) ok('SEC contact (news filings, earnings analyst)', ua.replace(/\S+@\S+/, '<email>'));
  else opt('SEC contact (optional)', 'not set', 'Rerun `npm run setup -- --reconfigure` or set SEC_USER_AGENT="Your Name you@example.com"');
}

// ---------------------------------------------------------------- risk config

const QUESTIONS = [
  ['budget', 'Account size for day trading, in $', 'num'],
  ['max_loss_per_trade_usd', 'Most you will lose on one trade, in $', 'num'],
  ['max_daily_loss_usd', 'Stop trading for the day after losing, in $', 'num'],
  ['max_trades_per_day', 'Max trades per day', 'int'],
  ['min_reward_risk', 'Minimum reward:risk (1.0 = target at least as far as the stop)', 'num'],
  ['no_entries_before', 'No entries before (ET, HH:MM)', 'time'],
  ['no_entries_after', 'No entries after (ET, HH:MM)', 'time'],
  ['flat_by', 'Be flat by (ET, HH:MM)', 'time'],
];

function parse(kind, s) {
  if (kind === 'num') return Number.isFinite(Number(s)) && Number(s) > 0 ? Number(s) : undefined;
  if (kind === 'int') return /^\d+$/.test(s) && Number(s) > 0 ? Number(s) : undefined;
  if (kind === 'time') return /^([01]\d|2[0-3]):[0-5]\d$/.test(s) ? s : undefined;
  return s;
}

export function sanity(cfg) {
  const warn = [];
  if (cfg.max_loss_per_trade_usd > 0.02 * cfg.budget) warn.push(`max loss per trade is over 2% of the account`);
  if (cfg.max_daily_loss_usd < cfg.max_loss_per_trade_usd) warn.push(`daily loss limit is below one trade's max loss`);
  if (cfg.no_entries_after > cfg.flat_by) warn.push('entries allowed after the flat-by time');
  if (cfg.paper !== true) warn.push('paper is not true');
  return warn;
}

async function configure(existing) {
  const base = existing || JSON.parse(readFileSync(EXAMPLE, 'utf8'));
  const cfg = { ...base, paper: true, broker: base.broker || 'alpaca' };
  if (args.has('--yes')) {
    if (/you@example\.com/.test(cfg.sec_user_agent || '')) delete cfg.sec_user_agent;
    return cfg;
  }
  const rl = createInterface({ input: process.stdin, terminal: process.stdin.isTTY });
  const lines = rl[Symbol.asyncIterator]();
  // works for typed and piped answers alike (rl.question drops lines that arrive before it is asked)
  const ask = async (q) => {
    process.stdout.write(q);
    const { value, done } = await lines.next();
    if (!process.stdin.isTTY) process.stdout.write(`${done ? '' : value}\n`);
    return done ? '' : value;
  };
  console.log('\nRisk limits (Enter keeps the value in brackets). trader-risk blocks any order outside them.\n');
  for (const [key, label, kind] of QUESTIONS) {
    for (;;) {
      const a = (await ask(`  ${label} [${cfg[key]}]: `)).trim();
      if (!a) break;
      const v = parse(kind, a);
      if (v !== undefined) {
        cfg[key] = v;
        break;
      }
      console.log('    not valid, try again');
    }
  }
  if (cfg.budget !== base.budget || cfg.max_order_usd == null) cfg.max_order_usd = Math.round(cfg.budget * 0.8); // the example's 80%
  cfg.max_order_usd = Math.min(cfg.max_order_usd, cfg.budget);
  const cur = /you@example\.com/.test(cfg.sec_user_agent || '') ? '' : cfg.sec_user_agent || '';
  console.log('\n  The SEC asks automated tools to identify themselves (used for 8-K filings and earnings data).');
  const ua = (await ask(`  Your name and email for SEC requests, or Enter to skip [${cur || 'skip'}]: `)).trim();
  if (ua) cfg.sec_user_agent = ua;
  else if (!cur) delete cfg.sec_user_agent;
  rl.close();
  return cfg;
}

// ---------------------------------------------------------------- main

async function main() {
  console.log("Monty's Wall Street — setup\n");
  let cfg = existsSync(CONFIG) ? JSON.parse(readFileSync(CONFIG, 'utf8')) : null;
  if (!cfg || args.has('--reconfigure')) {
    cfg = await configure(cfg);
    mkdirSync(dirname(CONFIG), { recursive: true });
    writeFileSync(CONFIG, `${JSON.stringify(cfg, null, 2)}\n`);
    console.log(`\nSaved ${CONFIG} (git-ignored; paper trading is on).`);
  }
  for (const w of sanity(cfg)) console.log(`  ! ${w}`);
  ok('Risk limits', `$${cfg.budget} account, $${cfg.max_loss_per_trade_usd}/trade, $${cfg.max_daily_loss_usd}/day, ${cfg.max_trades_per_day} trades/day`);

  checkNode();
  checkPython();
  await checkTradingAgents();
  await checkTradingView();
  checkAlpaca();
  checkSec(cfg);

  console.log('');
  for (const r of results) console.log(`${r.s} ${r.name}: ${r.detail}`);
  const todo = results.filter((r) => r.fix && r.s !== '✔');
  if (todo.length) {
    console.log('\nNext steps:');
    todo.forEach((r, i) => console.log(`  ${i + 1}. ${r.name}: ${r.fix}`));
  }
  const blocking = results.filter((r) => r.s === '✘');
  console.log(blocking.length ? `\n${blocking.length} item(s) to fix, then run \`npm run setup\` again.` : '\nReady. Open Claude Code in this folder and try: "morning brief" or "run the desk analysis on my chart".');
  process.exit(0);
}

if (import.meta.url === `file://${process.argv[1]}` || process.argv[1]?.endsWith('setup.js')) await main();
