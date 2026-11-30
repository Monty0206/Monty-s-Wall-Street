# Monty's Wall Street — Claude instructions

This repo wires two tools into Claude Code:

| MCP server     | From                                                                 | Does |
| -------------- | -------------------------------------------------------------------- | ---- |
| `tradingview`  | [tradesdontlie/tradingview-mcp](https://github.com/tradesdontlie/tradingview-mcp) (npm dep) | 84 tools to read and control the local TradingView Desktop chart over CDP (port 9222) |
| `monty-bridge` | `bridge/server.js` (this repo)                                       | Sends questions — and the live chart — to [TradingAgents](https://github.com/TauricResearch/TradingAgents)' research agents; multi-timeframe confluence |
| `alpaca`       | `bridge/alpaca-paper.js` → alpaca-mcp-server 2.4.0                   | Alpaca **paper** account only (forced). Until the user sets ALPACA_API_KEY/SECRET and has uvx, it exposes only `alpaca_setup_help` |

Plus 11 day-trading skills from [Jakeschincariol/day-trader-skill](https://github.com/Jakeschincariol/day-trader-skill)
in `.claude/skills/trader-*` (MIT, standard-library Python 3.8+, free public data). They share state in `trader/`
(git-ignored): scanner → news → entry → exit → timemachine → budget → risk → broker, with alerts, analyst and pelosi on the side.
The SEC tools need `sec_user_agent` in `trader/config.json` or `SEC_USER_AGENT` — ask the user; never invent one.

Bridge tools:
- `desk_status` — run first if anything looks off: TradingView connection + TradingAgents version/keys.
- `tradingagents_research` — any finance question; returns a cited answer. Slow (minutes); pass `time_limit` when speed matters.
- `chart_research` — snapshots the active chart and has TradingAgents research it with a skill (`technical-analysis` default).
- `chart_confluence` — daily/60/5 trend, momentum, structure, volume and VWAP → 0-100 score, A-F grade; with
  entry/stop/target it flags obstacles. Uses the live chart (restoring its timeframe) or Yahoo for any other symbol;
  it never changes the chart's symbol. Shell: `npm run confluence -- TSLA`.

Skills: `desk-morning` (pre-market scan → ranked, journal-weighted game plan loaded into TradingView),
`desk-analysis` (chart + research view), `desk-trade` (one trade through every tool) and
`desk-journal` (log every planned/taken/skipped trade; `resolve` replays plans on real bars; `review` finds
edges, leaks, Time Machine calibration and the cost of mistakes). Log every plan, taken or not.

Workflow: read/drive the chart with `tradingview` tools, hand deeper research to the bridge, then draw
TradingAgents' key levels back onto the chart with `draw_shape` if the user wants.

Rules:
- Only `trader-broker` can lead to an order, and only through its three gates (risk PASS, the user's
  explicit yes for that order, the Allow-once card). Alpaca order tools are `ask` and account-wide ones
  (close_all_positions, cancel_all_orders, options, crypto) are `deny` in `.claude/settings.json`: never move
  them to `allow`, never edit the wrapper to allow live trading.
- TradingView and TradingAgents never place real trades. Never describe output as financial advice.
- If TradingView is unreachable, suggest `npx tv launch`; if TradingAgents says no model is set, point to `npx tradingagents key …`
  (on Windows TradingAgents lives in WSL: `~/.local/bin/tradingagents key …` inside Ubuntu).
- For anything not set up, have the user run `npm run setup` (risk limits in `trader/config.json` + a check of every part).
  Never ask for API keys in chat; they go in `tradingagents key` prompts or environment variables.

TradingView tool decision tree (from upstream):
@node_modules/tradingview-mcp/CLAUDE.md
