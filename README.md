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

Everything runs locally: Claude Code, TradingView Desktop and the tools. Allow 20–30 minutes the first time.

### What you need

| | Windows | macOS / Linux |
| --- | --- | --- |
| [Claude Code](https://code.claude.com) | native (needs [Git for Windows](https://git-scm.com)) | native |
| [Node.js 22+](https://nodejs.org) | ✔ | ✔ |
| Python 3.8+ as `python3` | Microsoft Store "Python 3.12" | `brew install python` / package manager |
| TradingView Desktop (paid plan for real-time data) | ✔ | ✔ |
| TradingAgents | **inside WSL** (no Windows build exists) | installed by `npm install` |
| A model for TradingAgents | one API key (see [Models](#models)) | same |

### 1. Get the code

```bash
git clone https://github.com/monty0206/monty-s-wall-street.git
cd monty-s-wall-street
npm install
```

### 2. TradingAgents (Windows only: install it in WSL)

TradingAgents ships macOS and Linux builds only, so on Windows it runs in WSL and the bridge calls it there
automatically. In PowerShell **as administrator**:

```powershell
wsl --install          # then reboot and open "Ubuntu" from the Start menu once to create your Linux user
```

Inside Ubuntu:

```bash
curl -fsSL https://tauric.ai/tradingagents/install.sh | sh     # Tauric's official installer, checks SHA256SUMS
~/.local/bin/tradingagents --version
```

macOS/Linux: nothing to do — `npm install` already put it in `node_modules`.

### 3. Give TradingAgents a model

One-time, stored by TradingAgents in `~/.tauric/tradingagents/` (inside WSL on Windows). Pick one — see [Models](#models):

```bash
npx tradingagents key anthropic        # macOS/Linux
~/.local/bin/tradingagents key anthropic   # Windows: inside Ubuntu
```

The key is typed hidden. Never paste keys into Claude Code or a chat.

### 4. Your risk limits and a full check

```bash
npm run setup
```

It asks for your account size, max loss per trade, daily loss limit, trades per day, entry window and flat-by time,
and (optionally) a name and email the SEC asks automated tools to send. They go in `trader/config.json` (git-ignored),
with paper trading on. Every order is checked against them by `/trader-risk`. Then it checks each part and tells you
exactly what is left. Run it again any time; `npm run setup -- --reconfigure` changes the limits.

### 5. TradingView with the debug port

```bash
npx tv launch
```

It restarts TradingView Desktop with `--remote-debugging-port=9222` (local only) so Claude can read the chart. Do
this each time you start TradingView for a trading session, then `npm run setup` should show everything ✔ except
the optional items.

### 6. Open Claude Code in this folder

```bash
claude
```

Approve the project's MCP servers when asked (`tradingview`, `monty-bridge`, `alpaca`). Try: **"morning brief"** or
**"run the desk analysis on my chart"**.

### Models

TradingAgents needs one model provider. Claude Code itself uses your normal Claude login; this is only for the
research agents.

| Choice | Command | Notes |
| --- | --- | --- |
| **Anthropic** (recommended) | `tradingagents key anthropic` | Same provider as Claude Code; key from console.anthropic.com; pay per use |
| Tauric | `tradingagents key tauric` | Model **plus** SEC filings, statements and news data — the richest research |
| OpenAI / Google / DeepSeek | `tradingagents key openai` (or `google`, `deepseek`) | Pay per use |
| OpenRouter | `tradingagents key openrouter` | Many models on one key, including some free ones (rate-limited) |
| ChatGPT plan | `tradingagents login chatgpt` | Uses your existing subscription |

Without a Tauric key, prices come from Yahoo and the rest of the data tools are limited; with one, answers cite
filings and news. Avoid unofficial "free Claude" resellers: they see every question, can swap the model, and their
installers run unseen scripts. Never point Claude Code itself at one.

### Paper trading (optional)

1. Create **paper** API keys at alpaca.markets.
2. Make them environment variables on your computer (not in this repo, never in chat):
   - Windows: `setx ALPACA_API_KEY "..."` and `setx ALPACA_SECRET_KEY "..."`, then open a new terminal
   - macOS/Linux: `export ALPACA_API_KEY=... ALPACA_SECRET_KEY=...` in your shell profile
3. Install [uv](https://docs.astral.sh/uv/) (for `uvx`).
4. Restart Claude Code here. The `alpaca` server runs alpaca-mcp-server 2.4.0 with `ALPACA_PAPER_TRADE` forced on.

`.claude/settings.json` makes placing, changing, cancelling or closing an order ask every time, and blocks
close-all, cancel-all, options, crypto and account-config changes. Live trading is not wired up.

### Troubleshooting

| Symptom | Fix |
| --- | --- |
| `TradingView Desktop: not reachable` | `npx tv launch` (it works around the Microsoft Store version's restrictions); if it still won't connect, install the standalone version from tradingview.com/desktop |
| `TradingAgents: not available` on Windows | WSL not installed, or the installer was not run inside Ubuntu (step 2) |
| TradingAgents answers "No model is set" | Step 3 — on Windows the key must be set **inside WSL** |
| `python3` not found (Windows) | Install Python from the Microsoft Store and reopen the terminal |
| An MCP server shows as failed in Claude Code | `npm run check` prints which one and why |
| Confluence or scanner can't fetch data | They use Yahoo's public endpoints; check your connection / firewall |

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

Both CLIs are available too: `npx tv <command>` and `npx tradingagents` (on Windows, `tradingagents` inside WSL).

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
- Versions are pinned: `@tauric/tradingagents@1.0.1` from npm (an optional dependency, skipped on Windows); `tradingview-mcp` from GitHub at the commit in
  `package-lock.json`. `npm update tradingview-mcp` moves it to the latest commit.
- TradingView MCP uses undocumented TradingView internals and isn't affiliated with TradingView Inc.; updates to the
  desktop app can break it.
- Nothing places an order without your explicit approval; paper trading is the default. Not financial advice.
