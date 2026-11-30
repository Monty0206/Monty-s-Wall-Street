---
name: desk-analysis
description: Full desk analysis of the symbol on the user's TradingView chart — combine live chart readings (tradingview MCP) with TradingAgents multi-agent research (monty-bridge MCP), then optionally mark the key levels on the chart. Use when the user asks to analyze their chart, a ticker on their chart, or wants "the full setup" run.
---

# Desk analysis

1. `desk_status` — confirm TradingView is connected. If not, stop and tell the user to run `npx tv launch`.
2. Read the chart: `chart_get_state`, `quote_get`, `data_get_study_values`, `data_get_ohlcv` (summary: true),
   plus `data_get_pine_lines` / `data_get_pine_labels` when custom indicators are on the chart.
3. `chart_research` with the skill that fits the ask (default `technical-analysis`; `full-analysis` for
   "everything", `risk-assessment` for "what could go wrong", `earnings-preview` before a report).
   Pass the user's specific question as `question`.
4. Write the result:
   - **Chart now** — price, timeframe, what the indicators say.
   - **Research view** — TradingAgents' conclusion, keeping its source numbers `[1]`.
   - **Where they agree / disagree** — chart readings vs. the agents' data.
   - **Levels to watch** — support, resistance, invalidation.
5. Offer to draw the levels (`draw_shape` horizontal_line) and set alerts (`alert_create`). Only do it on a yes.

Research only — no trades, not financial advice.
