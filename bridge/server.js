#!/usr/bin/env node
/**
 * Monty's Wall Street bridge — an MCP server that connects the two halves of the desk:
 *
 *   TradingView Desktop  --(tradingview-mcp core, CDP :9222)-->  chart snapshot
 *                                                                   |
 *                                                                   v
 *   TradingAgents CLI (`tradingagents -p`)  <--  question + live chart context
 *
 * Claude Code talks to TradingView directly through the `tradingview` MCP server (84 tools).
 * This server adds the pieces neither project has on its own: sending a question to the
 * TradingAgents research agents, and handing them what is on your chart right now.
 */
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';
import { getFrames } from './bars.js';
import { confluence } from './confluence.js';

const require = createRequire(import.meta.url);

// TradingAgents skills that make sense for one charted instrument.
const SKILLS = [
  'technical-analysis',
  'company-snapshot',
  'full-analysis',
  'risk-assessment',
  'scenario-analysis',
  'earnings-preview',
  'earnings-review',
  'relative-valuation',
  'dcf-valuation',
  'thesis-review',
];

function tradingAgentsBin() {
  const pkg = require.resolve('@tauric/tradingagents/package.json');
  return join(dirname(pkg), require(pkg).bin.tradingagents);
}

/** Run one headless TradingAgents question. Resolves with { code, stdout, stderr }. */
function runTradingAgents(question, { model, timeLimit, continueSession } = {}) {
  const args = [tradingAgentsBin(), '-p', question];
  if (model) args.push('--model', model);
  if (timeLimit) args.push('--limit', `question.time=${timeLimit}`);
  if (continueSession) args.push('--continue');
  return new Promise((resolve) => {
    const child = spawn(process.execPath, args, {
      env: { ...process.env, TRADINGAGENTS_NO_UPDATE_CHECK: '1' },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (d) => (stdout += d));
    child.stderr.on('data', (d) => (stderr += d));
    child.on('error', (e) => resolve({ code: 1, stdout, stderr: `${stderr}${e.message}` }));
    child.on('close', (code) => resolve({ code, stdout, stderr }));
  });
}

const EXIT = { 0: 'answered', 1: 'failed', 2: 'wrong usage or no model set', 3: 'stopped at a limit (answer may be partial)', 130: 'stopped' };

function toolResult({ code, stdout, stderr }) {
  const status = EXIT[code] ?? `exit ${code}`;
  const text = [stdout.trim() || '(no answer)', `\n---\nTradingAgents: ${status}`, stderr.trim() && `\n${stderr.trim()}`]
    .filter(Boolean)
    .join('');
  return { content: [{ type: 'text', text }], isError: code !== 0 && code !== 3 };
}

/** Lazily import tradingview-mcp's core so the server still starts when TradingView is closed. */
async function tv() {
  return import('tradingview-mcp/core');
}

async function settle(label, fn) {
  try {
    return [label, await fn()];
  } catch (e) {
    return [label, { error: e.message }];
  }
}

/** Everything useful about the active chart, gathered best-effort. */
async function chartSnapshot({ bars = 100 } = {}) {
  const { chart, data } = await tv();
  const state = await chart.getState(); // fails fast if TradingView is not reachable
  const parts = await Promise.all([
    settle('quote', () => data.getQuote()),
    settle('indicators', () => data.getStudyValues()),
    settle('price_summary', () => data.getOhlcv({ count: bars, summary: true })),
    settle('pine_levels', () => data.getPineLines({})),
    settle('pine_labels', () => data.getPineLabels({ max_labels: 30 })),
  ]);
  return { chart: state, ...Object.fromEntries(parts) };
}

/** "NASDAQ:AAPL" -> "AAPL"; futures/crypto symbols are passed through for the agents to interpret. */
function plainTicker(symbol = '') {
  return String(symbol).split(':').pop();
}

const server = new McpServer(
  { name: 'monty-bridge', version: '0.1.0' },
  {
    instructions: `Bridge between the live TradingView chart and the TradingAgents research agents.
- tradingagents_research: ask TradingAgents (equity, macro, quant, risk agents; cited sources) any finance question.
- chart_research: snapshot the active TradingView chart and have TradingAgents research it with a chosen skill.
- chart_confluence: score how well the daily, hourly and 5-minute charts agree for a long (0-100, graded A-F), and sanity-check a plan's entry/stop/target against them.
- desk_status: check TradingView's debug connection and the TradingAgents install/keys.
Research runs can take several minutes. TradingAgents researches; it never places trades.`,
  },
);

server.registerTool(
  'tradingagents_research',
  {
    description:
      'Ask the TradingAgents multi-agent research system a finance question (companies, valuation, macro, technicals, risk). Returns a cited answer. Can take minutes.',
    inputSchema: {
      question: z.string().min(1).describe('The research question, e.g. "Earnings preview for NVDA"'),
      model: z.string().optional().describe('provider/id override, e.g. anthropic/claude-sonnet-5-5'),
      time_limit: z.string().optional().describe('Cap the run, e.g. "10m"'),
      continue_session: z.boolean().optional().describe('Continue the latest TradingAgents session'),
    },
  },
  async ({ question, model, time_limit, continue_session }) =>
    toolResult(await runTradingAgents(question, { model, timeLimit: time_limit, continueSession: continue_session })),
);

server.registerTool(
  'chart_research',
  {
    description:
      'Read the active TradingView chart (symbol, timeframe, quote, indicator values, price summary, Pine levels/labels) and send it to TradingAgents for research with the chosen skill. Requires TradingView Desktop running with --remote-debugging-port=9222.',
    inputSchema: {
      skill: z.enum(SKILLS).default('technical-analysis').describe('TradingAgents skill to follow'),
      question: z.string().optional().describe('Extra focus, e.g. "Is the breakout above the 200 EMA likely to hold?"'),
      bars: z.number().int().min(10).max(500).optional().describe('Bars to summarize (default 100)'),
      model: z.string().optional(),
      time_limit: z.string().optional(),
    },
  },
  async ({ skill, question, bars, model, time_limit }) => {
    let snapshot;
    try {
      snapshot = await chartSnapshot({ bars });
    } catch (e) {
      return {
        content: [{ type: 'text', text: `Could not read TradingView: ${e.message}\nLaunch it with: npx tv launch (or --remote-debugging-port=9222).` }],
        isError: true,
      };
    }
    const symbol = snapshot.chart.symbol;
    const prompt = [
      `Use the ${skill} skill on ${plainTicker(symbol)} (TradingView symbol ${symbol}, timeframe ${snapshot.chart.resolution}).`,
      question && `Focus: ${question}`,
      'Below is a snapshot of my live TradingView chart. Treat it as context from my screen; verify prices with your own data tools and say where they disagree.',
      '```json',
      JSON.stringify(snapshot, null, 1),
      '```',
    ]
      .filter(Boolean)
      .join('\n');
    const result = toolResult(await runTradingAgents(prompt, { model, timeLimit: time_limit }));
    result.content.unshift({ type: 'text', text: `Chart: ${symbol} @ ${snapshot.chart.resolution} — skill: ${skill}\n` });
    return result;
  },
);

server.registerTool(
  'chart_confluence',
  {
    description:
      'Multi-timeframe confluence for a long: trend (EMA20/50/200), momentum (RSI), structure (swing highs/lows), volume and session VWAP on each timeframe, combined into a 0-100 score and A-F grade. With entry/stop/target it flags a swing high in the way, a stop inside the noise (under half an ATR) and reward:risk under 1. Reads the live TradingView chart (restoring its timeframe) or Yahoo for another symbol or when TradingView is closed.',
    inputSchema: {
      symbol: z.string().optional().describe('Defaults to the chart symbol; a different symbol is read from Yahoo'),
      timeframes: z.array(z.string()).optional().describe('Default ["D","60","5"], slowest first'),
      source: z.enum(['auto', 'tradingview', 'yahoo']).optional(),
      entry: z.number().optional(),
      stop: z.number().optional(),
      target: z.number().optional(),
    },
  },
  async ({ symbol, timeframes = ['D', '60', '5'], source = 'auto', entry, stop, target }) => {
    try {
      const got = await getFrames({ symbol, timeframes, source });
      const res = confluence(got.frames, { plan: entry != null ? { entry, stop, target } : undefined });
      return { content: [{ type: 'text', text: JSON.stringify({ symbol: got.symbol, source: got.source, ...res }, null, 1) }] };
    } catch (e) {
      return { content: [{ type: 'text', text: `Confluence failed: ${e.message}` }], isError: true };
    }
  },
);

server.registerTool(
  'desk_status',
  { description: 'Check the TradingView debug connection and the TradingAgents install and model keys.', inputSchema: {} },
  async () => {
    const tvHealth = await settle('tradingview', async () => (await tv()).health.healthCheck());
    const ver = await new Promise((resolve) => {
      const c = spawn(process.execPath, [tradingAgentsBin(), '--version'], { stdio: ['ignore', 'pipe', 'pipe'] });
      let out = '';
      c.stdout.on('data', (d) => (out += d));
      c.on('error', (e) => resolve(`error: ${e.message}`));
      c.on('close', () => resolve(out.trim()));
    });
    const keys = ['TAURIC_API_KEY', 'ANTHROPIC_API_KEY', 'OPENAI_API_KEY', 'GEMINI_API_KEY', 'OPENROUTER_API_KEY', 'TRADINGAGENTS_MODEL']
      .filter((k) => process.env[k])
      .join(', ');
    const status = {
      tradingview: tvHealth[1],
      tradingagents: { version: ver, env_keys_present: keys || 'none in env (may be stored via `tradingagents key` / ~/.tauric)' },
    };
    return { content: [{ type: 'text', text: JSON.stringify(status, null, 2) }] };
  },
);

await server.connect(new StdioServerTransport());
