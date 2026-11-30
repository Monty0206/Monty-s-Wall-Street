---
name: desk-trade
description: Plan one day trade end to end across the whole desk — trader-* skills for the setup, entry, exit, odds, sizing and risk; the TradingView chart for the symbol and to draw the plan; TradingAgents for a research check before money is at risk. Use when the user says "plan a trade", "trade the setup on my chart", "should I take this trade", or "run the day-trading pipeline".
argument-hint: "[TICKER]"
---

# desk-trade

One trade, every tool. Stop at any step that says no, and tell the user why.

## 1. Pick the symbol
- Ticker given → use it, and `chart_set_symbol` so the chart follows (TradingView may need an
  exchange prefix such as `NASDAQ:TSLA`).
- No ticker → `chart_get_state` and use the chart's symbol (drop the `EXCHANGE:` prefix for the trader tools).
- "Find me one" → `/trader-scanner` first, then pick from its watchlist.

## 2. Build the plan (trader skills, in order)
`/trader-news` → `/trader-entry` → `/trader-exit` (writes `trader/plan.json`) → `/trader-timemachine`.
If entry is not triggered or the time machine's odds are poor, say so and stop unless the user insists.

## 2b. Confluence
`chart_confluence` with the plan's `entry`, `stop` and `target` (reads the chart's daily, 60 and 5 minute bars and puts
the timeframe back). Grade D/F or `conflicted` → say so plainly and recommend passing unless the user has a reason.
Any `plan_check` flag (swing high before the target, stop inside the noise, R:R < 1) goes in the summary.

## 3. Research check (TradingAgents)
`chart_research` with skill `risk-assessment` (or `earnings-preview` if a report is due this week).
Put the plan in `question`: entry, stop, target, flat-by time. Report anything it finds that
breaks the setup (an event before the close, a gap risk, a broken trend).

## 3b. Journal it
`/desk-journal add` with TradingAgents' view as `--research`, the confluence score as `--confluence`
and a `capture_screenshot` path.
Log it whether or not the user takes it; `skip` with their reason if they pass.

## 4. Put it on the chart
From `trader/plan.json`: `draw_shape` horizontal lines at entry, stop and target (label them), and
`alert_create` at stop and target. Also `/trader-alerts add --from-plan` for the local alerts.

## 5. Size and gate
`/trader-budget` → `/trader-risk`. A BLOCK ends the trade.

## 6. Order — only if the user asks
`/trader-broker` and its rules unchanged: paper by default, the user's explicit yes per order, and
the Allow-once card. Never place, or suggest skipping, any of those gates.

When they enter or exit, `/desk-journal take` / `close` (or `sync` after `/trader-broker`). After the
close: `sync`, `resolve`, and ask them to `grade` the trade.

Before planning, glance at `/desk-journal stats --by setup` — if this setup has a clearly negative
expectancy over 10+ trades, say so up front.

Summarize: setup, plan (entry/stop/target/size/max loss), confluence grade, time-machine odds, research
flags, and the risk verdict. Not financial advice.
