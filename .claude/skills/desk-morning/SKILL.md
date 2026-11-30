---
name: desk-morning
description: The pre-market game plan. Scans the market, ranks the setups by liquidity, your own journal's track record on each setup and multi-timeframe confluence, pulls news, Congress trades and a TradingAgents market brief, then loads the top names into a TradingView watchlist and a 4-pane layout with key levels drawn. Use when the user says "morning brief", "game plan", "what's on for today", "pre-market", "set up my day", or "/desk-morning" — typically 8:30-9:25 AM ET.
argument-hint: "[top N, default 8]"
---

# desk-morning

Run in order; keep going if one source fails and say which. Times are New York.

1. **Last session's homework.** If the journal has open or unresolved trades:
   `/desk-journal sync` then `resolve`. Note anything still open.
2. **Scan.** `/trader-scanner daily` → `trader/watchlist.json` (build the universe first if it is missing).
3. **Confluence on the leaders.** For the scanner's first ~20 hits by dollar volume:
   `npm run confluence -- SYMBOL --source yahoo --json` (or the `chart_confluence` tool with `source: "yahoo"`,
   which never touches the user's chart). Save `{"SYMBOL": score, ...}` to `trader/morning/confluence.json`.
4. **Rank.** `python3 ${CLAUDE_SKILL_DIR}/rank.py --confluence trader/morning/confluence.json --top N --write`
   → `trader/morning/<date>.json`. Your journal edge only counts once a setup has 5+ trades.
5. **News and filings.** `/trader-news` on the ranked names. Drop or flag anything with earnings today,
   a halt, an offering or a pending deal.
6. **Congress.** `/trader-pelosi` latest filings; mention any that touch the ranked names.
7. **Market context.** `tradingagents_research` with
   "Use the market-brief skill: what moved markets in the latest session and what is on today's calendar?"
   and `time_limit: "8m"`. Pull out the two or three things that matter for today.
8. **Load TradingView** (if `desk_status` shows it connected):
   - `watchlist_add_bulk` with the ranked symbols.
   - `pane_set_layout` `4`, then `pane_set_symbol` the top 4 (daily timeframe on pane 1 is fine).
   - On each, `draw_shape` horizontal lines at the prior day's high and low (`data_get_ohlcv` with `summary: true`
     on the daily) and label them "PDH"/"PDL".
9. **The brief.** Write `trader/morning/<date>.md` and show it:
   - **Market:** the TradingAgents brief in 3-4 lines, with its sources.
   - **Game plan table:** rank, symbol, setups, score, confluence grade, the one-line reason, news flag.
   - **What to watch:** for the top 3, the level that triggers an entry (opening-range high, 20-day high) and what
     would cancel it.
   - **Your edge:** from `/desk-journal stats --by setup`, the setups that have worked and those to avoid today.
   - **Rules for today:** daily loss limit and trades-per-day from `trader/config.json`.

Then stop. Entries come later with `/desk-trade` once the opening range forms (after 9:45).

Scheduling: on the user's computer, `/loop` or a desktop scheduled task can run "/desk-morning" on weekdays at 8:45
ET. It needs TradingView open for step 8. Research only; not financial advice.
