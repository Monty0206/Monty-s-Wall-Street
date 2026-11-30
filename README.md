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
  to Claude, and scores multi-timeframe confluence.
- **Alpaca paper trading** (optional) — Alpaca's official MCP server, locked to the paper account, every order behind
  your yes and an Allow-once prompt.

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

### Paper trading (optional)

1. Create **paper** API keys at alpaca.markets.
2. In your shell profile (not this repo): `export ALPACA_API_KEY=... ALPACA_SECRET_KEY=...`
3. Install [uv](https://docs.astral.sh/uv/) (for `uvx`).
4. Restart Claude Code here. The `alpaca` server runs alpaca-mcp-server 2.4.0 with `ALPACA_PAPER_TRADE` forced on.

`.claude/settings.json` makes placing, changing, cancelling or closing an order ask every time, and blocks
close-all, cancel-all, options, crypto and account-config changes. Live trading is not wired up.

Then open Claude Code in this folder. `.mcp.json` registers both servers (approve them on first launch).

## Use it

Ask Claude things like:

- "Morning brief" (`desk-morning`: scan, rank by your own edge and confluence, news, Congress trades, market brief,
  then the top names loaded into TradingView)
- "How's the confluence on NVDA?" (`chart_confluence`, or `npm run confluence -- NVDA`)
- "Run the desk analysis on my chart" (uses the `desk-analysis` skill)
- "Plan a trade on the setup on my chart" (`desk-trade`: trader skills + chart + TradingAgents)
- "Log that trade" / "I'm out at 370" / "Review my week" (`desk-journal`)
- `/trader-scanner`, `/trader-timemachine`, `/trader-pelosi` … any trader skill on its own
- "What's on my chart right now?"
- "Have TradingAgents do a risk assessment of the symbol on my chart, then draw the key levels"
- "Ask TradingAgents for an earnings preview of NVDA"
- "Write a Pine Script RSI divergence indicator and compile it on my chart"

Both CLIs are available too: `npx tv <command>` and `npx tradingagents`.

| Bridge tool              | Does |
| ------------------------ | ---- |
| `chart_confluence`       | Daily/60/5-minute agreement for a long: 0-100 score, A-F grade, plan obstacles |
| `desk_status`            | TradingView connection + TradingAgents version and keys |
| `tradingagents_research` | Any finance question to TradingAgents (`question`, `model`, `time_limit`, `continue_session`) |
| `chart_research`         | Snapshot of the active chart → TradingAgents with a skill (`technical-analysis`, `full-analysis`, `risk-assessment`, …) |

## The review loop

`desk-journal` records every plan — taken, skipped or never triggered — with its Time Machine odds,
TradingAgents' view and the chart. After the close it replays each plan on that day's real 5-minute bars,
so even trades you passed on get a result. `review` then answers:

- Which setups, hours, tickers and tags have positive expectancy, and which are leaking (with a t-stat so a
  lucky streak isn't mistaken for an edge)
- Whether the Time Machine's odds have matched reality (calibration by bucket, Brier score)
- What breaking your plan costs, per mistake tag, and whether skipping trades has helped or hurt
- How your execution compares to the plan, in R per trade

Data stays local in `trader/journal/` (git-ignored). `npm test` runs the repo's offline tests (Python and Node).

## Notes

- The trader skills are copied from day-trader-skill at commit `3d0f4ef` (MIT, `.claude/skills/LICENSE-day-trader-skill`);
  its tests and fixtures were left out.
- Versions are pinned: `@tauric/tradingagents@1.0.1` from npm; `tradingview-mcp` from GitHub at the commit in
  `package-lock.json`. `npm update tradingview-mcp` moves it to the latest commit.
- TradingView MCP uses undocumented TradingView internals and isn't affiliated with TradingView Inc.; updates to the
  desktop app can break it.
- Nothing places an order without your explicit approval; paper trading is the default. Not financial advice.
