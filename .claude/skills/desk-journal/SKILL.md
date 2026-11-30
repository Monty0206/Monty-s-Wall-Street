---
name: desk-journal
description: Trade journal and review loop. Logs every planned, taken and skipped trade (plan, Time Machine odds, TradingAgents view, chart screenshot, fills, R), replays plans on the real bars so skipped trades get an outcome, and reviews what is working — expectancy by setup, hour, ticker, tag and mistake, how honest the Time Machine's odds have been, and what breaking the plan costs. Use when the user says "log this trade", "journal", "I took it", "I'm out", "I passed", "how am I doing", "review my trades", "what's working", "end of day", "weekly review", or after /desk-trade, /trader-exit or /trader-broker.
argument-hint: "[add|take|close|skip|grade|sync|resolve|stats|review]"
---

# desk-journal

`${CLAUDE_SKILL_DIR}/journal.py` keeps `trader/journal/trades.json` (git-ignored). Standard-library Python 3.8+.

```bash
J="python3 ${CLAUDE_SKILL_DIR}/journal.py"
$J add --research "TradingAgents: ..." --confluence 72 --screenshot PATH --tag earnings-week   # from trader/plan.json + timemachine.json
$J add --manual --symbol TSLA --entry 364.18 --stop 358.32 --target 370.04 --entry-time 10:15 --setup orb
$J take ID --price 364.20 --qty 8 --time 10:16
$J close ID --price 370.04 --time 13:40            # outcome inferred; or --reason stop|target|flat|manual
$J skip ID --reason "news risk"
$J grade ID --followed no --mistake chased --score 2 --note "entered 2 bars late"
$J sync                                            # fills from trader-broker's log -> take/close
$J resolve                                         # replay unresolved plans on that day's 5m bars (after the close)
$J stats --by setup|symbol|hour|weekday|month|tag|mistake|followed [--hypothetical] [--since 2026-11-01]
$J review --since 2026-11-01                       # markdown report -> trader/journal/review-<date>.md
$J list --status open
```

## When to do what

- **Plan made** (after `/trader-exit` + `/trader-timemachine`, or step 3 of `/desk-trade`): `add`, with
  TradingAgents' conclusion in one or two sentences as `--research`, and the `capture_screenshot` path.
  Every plan gets logged, even ones the user will not take — skipped plans are half the lesson.
- **User enters / exits**: `take` / `close`, or `sync` if they went through `/trader-broker`.
- **User passes**: `skip` with their reason, in their words.
- **After the close**: `sync`, then `resolve`, then ask the user to `grade` each closed trade
  (followed the plan? which mistake?). Keep mistake tags short and reused: `chased`, `early-exit`,
  `moved-stop`, `oversized`, `revenge`, `fomo`, `late-entry`.
- **Weekly or on request**: `review`. Lead with the two or three findings that matter, not the tables:
  a setup or hour with clearly negative expectancy, the cost of a recurring mistake, whether the
  Time Machine has been over- or under-confident, whether skipping has been costing money.

## Reading it honestly

- Small samples lie. A group needs ~10+ trades and |t| ≥ 2 before calling it an edge or a leak; say so.
- `resolve` counts a bar that touches both stop and target as the stop, and enters at the plan's price:
  hypothetical results are a best case for fills.
- Use the findings to adjust the trader config (blocked hours, setups, min reward:risk) only with the
  user's agreement. Research and record-keeping only; not financial advice.
