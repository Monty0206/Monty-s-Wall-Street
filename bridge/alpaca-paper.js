#!/usr/bin/env node
/**
 * Starts Alpaca's official MCP server (alpaca-mcp-server, pinned) on the PAPER account only.
 *
 * - ALPACA_PAPER_TRADE is forced to "true" whatever the environment says: in alpaca-mcp-server 2.4.0 that
 *   variable alone picks https://paper-api.alpaca.markets over the live API. This wrapper cannot trade live.
 * - Keys come from ALPACA_API_KEY / ALPACA_SECRET_KEY in your environment (paper keys), never from files here.
 * - Until keys and `uvx` are present it runs a one-tool MCP server that says what is missing, so Claude Code
 *   shows a working server with instructions instead of a failed one.
 * - Order tools are "ask" (Allow once every time) and account-wide tools are denied in .claude/settings.json.
 */
import { spawn, spawnSync } from 'node:child_process';

export const ALPACA_VERSION = '2.4.0';
export const TOOLSETS = 'account,trading,stock-data';

export function missing(env = process.env, hasUvx = uvxAvailable()) {
  const out = [];
  if (!env.ALPACA_API_KEY) out.push('ALPACA_API_KEY (your Alpaca PAPER key id)');
  if (!env.ALPACA_SECRET_KEY) out.push('ALPACA_SECRET_KEY (your Alpaca PAPER secret)');
  if (!hasUvx) out.push('uvx (install uv: https://docs.astral.sh/uv/)');
  return out;
}

export function paperEnv(env = process.env) {
  return {
    ...env,
    ALPACA_PAPER_TRADE: 'true',
    ALPACA_TOOLSETS: env.ALPACA_TOOLSETS || TOOLSETS,
  };
}

function uvxAvailable() {
  const r = spawnSync(process.platform === 'win32' ? 'where' : 'which', ['uvx'], { stdio: 'ignore' });
  return r.status === 0;
}

async function setupServer(gaps) {
  const { McpServer } = await import('@modelcontextprotocol/sdk/server/mcp.js');
  const { StdioServerTransport } = await import('@modelcontextprotocol/sdk/server/stdio.js');
  const server = new McpServer({ name: 'alpaca', version: `paper-setup` });
  server.registerTool(
    'alpaca_setup_help',
    { description: 'Alpaca paper trading is not set up yet: says what is missing and how to add it.', inputSchema: {} },
    async () => ({
      content: [
        {
          type: 'text',
          text: [
            'Alpaca paper trading is not connected. Missing:',
            ...gaps.map((g) => `  - ${g}`),
            '',
            'Setup (on your computer):',
            '  1. Make a free Alpaca account and create PAPER trading API keys (dashboard > Paper > API keys).',
            '  2. Put them in your shell profile, not in this repo and never in chat:',
            '       export ALPACA_API_KEY=...   export ALPACA_SECRET_KEY=...',
            '  3. Install uv (provides uvx): https://docs.astral.sh/uv/',
            '  4. Restart Claude Code in this folder. This server then runs alpaca-mcp-server on the paper account.',
            'Every order still needs your explicit yes and the Allow-once prompt (see /trader-broker).',
          ].join('\n'),
        },
      ],
    }),
  );
  await server.connect(new StdioServerTransport());
}

async function main() {
  const gaps = missing();
  if (gaps.length) return setupServer(gaps);
  const child = spawn('uvx', [`alpaca-mcp-server==${ALPACA_VERSION}`], { stdio: 'inherit', env: paperEnv() });
  for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => child.kill(sig));
  child.on('exit', (code) => process.exit(code ?? 0));
}

if (import.meta.url === `file://${process.argv[1]}`) await main();
