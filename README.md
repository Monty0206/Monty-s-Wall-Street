# Monty's Wall Street

A trading research desk for Claude Code that connects:

- **[TradingView MCP Bridge](https://github.com/tradesdontlie/tradingview-mcp)** — Claude reads and controls your
  TradingView Desktop chart (symbols, indicators, Pine Script, drawings, alerts, replay, screenshots).
- **[TradingAgents](https://github.com/TauricResearch/TradingAgents)** — Tauric Research's multi-agent finance
  researcher (equity, macro, quant and risk agents; every figure cited).
- **[The Day Trader skill](https://github.com/Jakeschincariol/day-trader-skill)** — 11 Claude skills: chart scanner,
  news, entry timer, exit planner, Time Machine (10,000 replays), budget, risk, broker tickets, alerts, earnings
  analyst, congressional-trade tracker. Installed in `.claude/skills/trader-*`.
- **`monty-bridge`** (this repo) — an MCP server that hands your live chart to TradingAgents and returns its research
  to Claude.

```
Claude Code ──► tradingview MCP ──CDP:9222──► TradingView Desktop
     │
     └────────► monty-bridge MCP ──► chart snapshot ──► tradingagents -p ──► cited research
```

## Setup (on your own computer)

Requires Node.js 22+, Python 3.8+ (for the trader skills), TradingView Desktop (paid plan for real-time data), and a model for TradingAgents.

```bash
git clone https://github.com/monty0206/monty-s-wall-street.git
cd monty-s-wall-street
npm install

# 1. Give TradingAgents a model (pick one)
npx tradingagents key tauric        # Tauric key: model + filings/news (https://tauric.ai/signup)
npx tradingagents key anthropic     # or openai | google | deepseek | openrouter
npx tradingagents login chatgpt     # or your ChatGPT plan

# 2. Launch TradingView with the debug port
npx tv launch                       # or: /path/to/TradingView --remote-debugging-port=9222

# 3. Check the wiring
npm run check

# 4. (optional) SEC tools in trader-news / trader-analyst want a contact string
export SEC_USER_AGENT="Your Name you@example.com"
```

Orders: `trader-broker` only builds tickets. To actually send (paper) orders, add Alpaca's MCP server yourself —
see `.claude/skills/trader-broker/SKILL.md`. Every order still needs your explicit yes plus Claude's Allow-once card.

Then open Claude Code in this folder. `.mcp.json` registers both servers (approve them on first launch).

## Use it

Ask Claude things like:

- "Run the desk analysis on my chart" (uses the `desk-analysis` skill)
- "Plan a trade on the setup on my chart" (`desk-trade`: trader skills + chart + TradingAgents)
- `/trader-scanner`, `/trader-timemachine`, `/trader-pelosi` … any trader skill on its own
- "What's on my chart right now?"
- "Have TradingAgents do a risk assessment of the symbol on my chart, then draw the key levels"
- "Ask TradingAgents for an earnings preview of NVDA"
- "Write a Pine Script RSI divergence indicator and compile it on my chart"

Both CLIs are available too: `npx tv <command>` and `npx tradingagents`.

| Bridge tool              | Does |
| ------------------------ | ---- |
| `desk_status`            | TradingView connection + TradingAgents version and keys |
| `tradingagents_research` | Any finance question to TradingAgents (`question`, `model`, `time_limit`, `continue_session`) |
| `chart_research`         | Snapshot of the active chart → TradingAgents with a skill (`technical-analysis`, `full-analysis`, `risk-assessment`, …) |

## Notes

- The trader skills are copied from day-trader-skill at commit `3d0f4ef` (MIT, `.claude/skills/LICENSE-day-trader-skill`);
  its tests and fixtures were left out.
- Versions are pinned: `@tauric/tradingagents@1.0.1` from npm; `tradingview-mcp` from GitHub at the commit in
  `package-lock.json`. `npm update tradingview-mcp` moves it to the latest commit.
- TradingView MCP uses undocumented TradingView internals and isn't affiliated with TradingView Inc.; updates to the
  desktop app can break it.
- Nothing places an order without your explicit approval; paper trading is the default. Not financial advice.
