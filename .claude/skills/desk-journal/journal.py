#!/usr/bin/env python3
"""desk-journal: the trade journal and review loop for Monty's Wall Street.

Every planned, taken and skipped trade goes in one file, trader/journal/trades.json, with its plan,
the Time Machine's odds, the research and chart notes, the fills and the result in R. `resolve`
replays plans against the real 5-minute bars so skipped and untaken trades get an outcome too, and
`stats` / `review` turn it all into what is working: expectancy by setup, hour, ticker and tag, how
well the Time Machine's odds matched reality, and what breaking your own rules has cost.

Standard library only, Python 3.8+. Network is used only by `resolve` (Yahoo chart JSON), and
`--bars FILE` replaces it.
"""
import argparse
import datetime as dt
import json
import math
import os
import sys
import urllib.request

JOURNAL = "trader/journal/trades.json"
PLAN = "trader/plan.json"
TIMEMACHINE = "trader/timemachine.json"
BROKER_STATE = "trader/state/broker.json"
UA = "Mozilla/5.0 (compatible; monty-desk-journal/1.0)"
STATUSES = ("planned", "open", "closed", "skipped")
GROUPS = ("setup", "symbol", "hour", "weekday", "month", "tag", "mistake", "followed", "status")


class JournalError(Exception):
    pass


# ---------------------------------------------------------------- storage

def load(path):
    if not os.path.exists(path):
        return {"version": 1, "trades": [], "synced_fills": []}
    with open(path) as fh:
        doc = json.load(fh)
    doc.setdefault("trades", [])
    doc.setdefault("synced_fills", [])
    return doc


def save(path, doc):
    os.makedirs(os.path.dirname(path) or ".", exist_ok=True)
    tmp = path + ".tmp"
    with open(tmp, "w") as fh:
        json.dump(doc, fh, indent=1)
    os.replace(tmp, path)


def read_json(path):
    if not path or not os.path.exists(path):
        return None
    with open(path) as fh:
        return json.load(fh)


def find(doc, tid):
    for t in doc["trades"]:
        if t["id"] == tid:
            return t
    raise JournalError("no trade %r in the journal (see: journal.py list)" % tid)


def now_iso():
    return dt.datetime.now(dt.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


# ---------------------------------------------------------------- parsing helpers

def hhmm(value):
    """'10:15', '10:15 AM', '2:05 pm' -> '10:15' / '14:05'. None stays None."""
    if value is None or value == "":
        return None
    s = str(value).strip().upper().replace(".", "")
    ampm = None
    for tag in ("AM", "PM"):
        if s.endswith(tag):
            ampm, s = tag, s[: -len(tag)].strip()
    try:
        h, m = (int(x) for x in s.split(":")[:2])
    except ValueError:
        raise JournalError("not a time: %r (use HH:MM)" % value)
    if ampm == "PM" and h != 12:
        h += 12
    if ampm == "AM" and h == 12:
        h = 0
    if not (0 <= h < 24 and 0 <= m < 60):
        raise JournalError("not a time: %r" % value)
    return "%02d:%02d" % (h, m)


def minutes(t):
    h, m = t.split(":")
    return int(h) * 60 + int(m)


def r_multiple(trade, exit_price, entry_price=None):
    plan = trade["plan"]
    entry = plan["entry"] if entry_price is None else entry_price
    risk = plan["entry"] - plan["stop"]
    if risk <= 0:
        raise JournalError("%s: stop must be below entry" % trade["id"])
    return round((exit_price - entry) / risk, 3)


# ---------------------------------------------------------------- add / update

def new_id(doc, date, symbol):
    n = sum(1 for t in doc["trades"] if t["date"] == date and t["symbol"] == symbol) + 1
    return "%s-%s-%d" % (date, symbol, n)


def cmd_add(a, doc):
    plan_doc = None if a.manual else read_json(a.plan)
    if plan_doc:
        symbol = plan_doc["symbol"].upper()
        plan = {k: plan_doc.get(k) for k in ("entry", "stop", "target", "target_r", "risk_per_share",
                                               "reward_risk", "flat_by", "stop_label", "target_label")}
        plan["entry_time"] = hhmm(plan_doc.get("entry_time"))
        date = plan_doc.get("date") or dt.date.today().isoformat()
        setup = plan_doc.get("setup") or "plan"
        interval = plan_doc.get("interval") or "5m"
        source = a.plan
    else:
        if a.symbol is None or a.entry is None or a.stop is None or a.target is None:
            raise JournalError("no %s: pass --symbol --entry --stop --target (and --setup, --date)" % a.plan)
        symbol = a.symbol.upper()
        risk = a.entry - a.stop
        if risk <= 0:
            raise JournalError("stop must be below entry (long trades)")
        plan = {"entry": a.entry, "stop": a.stop, "target": a.target, "risk_per_share": round(risk, 4),
                "target_r": round((a.target - a.entry) / risk, 2), "flat_by": a.flat_by or "15:55",
                "entry_time": hhmm(a.entry_time)}
        date = a.date or dt.date.today().isoformat()
        setup = a.setup or "manual"
        interval = "5m"
        source = "manual"
    if a.setup:
        setup = a.setup
    plan["flat_by"] = hhmm(plan.get("flat_by") or "15:55")

    odds = None
    tm = read_json(a.timemachine)
    if tm and str(tm.get("data", {}).get("symbol", "")).upper().split(".")[0] == symbol:
        tp = tm.get("plan") or {}
        if tp.get("entry") in (None, plan["entry"]) and tp.get("stop") in (None, plan["stop"]):
            mc = tm.get("mc") or {}
            hist = tm.get("history") or {}
            odds = {"p_target": mc.get("p_target"), "p_stop": mc.get("p_stop"), "p_neither": mc.get("p_neither"),
                    "avg_R": mc.get("avg_R"), "verdict": tm.get("verdict"),
                    "history": {k: hist.get(k) for k in ("sessions", "triggered", "target", "stop", "close", "avg_R")
                                if k in hist} or None}

    trade = {
        "id": new_id(doc, date, symbol), "date": date, "symbol": symbol, "side": "buy", "setup": setup,
        "interval": interval, "plan": plan, "odds": odds, "status": "planned",
        "research": a.research, "confluence": a.confluence, "tags": sorted(set(a.tag or [])),
        "screenshot": a.screenshot, "notes": [a.note] if a.note else [], "source": source,
        "created_at": now_iso(),
    }
    doc["trades"].append(trade)
    return "added %s: %s %s entry %s stop %s target %s%s" % (
        trade["id"], symbol, setup, plan["entry"], plan["stop"], plan["target"],
        "  (odds: target first %.0f%%)" % (100 * odds["p_target"]) if odds and odds.get("p_target") is not None else "")


def cmd_take(a, doc):
    t = find(doc, a.id)
    if t["status"] not in ("planned", "skipped"):
        raise JournalError("%s is %s" % (t["id"], t["status"]))
    t["status"] = "open"
    t["fill"] = {"price": a.price, "qty": a.qty, "time": hhmm(a.time)}
    t.pop("skip_reason", None)
    return "%s open: %s @ %s" % (t["id"], a.qty, a.price)


def close_trade(t, price, time, reason):
    if t["status"] != "open":
        raise JournalError("%s is %s, not open (take it first)" % (t["id"], t["status"]))
    fill = t["fill"]
    r = r_multiple(t, price, fill["price"])
    pnl = round((price - fill["price"]) * (fill.get("qty") or 0), 2)
    if reason is None:
        if price >= t["plan"]["target"]:
            reason = "target"
        elif price <= t["plan"]["stop"]:
            reason = "stop"
        else:
            reason = "manual"
    t["status"] = "closed"
    t["exit"] = {"price": price, "time": hhmm(time), "reason": reason}
    t["result"] = {"r": r, "pnl": pnl, "outcome": reason}
    return r, pnl


def cmd_close(a, doc):
    t = find(doc, a.id)
    r, pnl = close_trade(t, a.price, a.time, a.reason)
    return "%s closed @ %s: %+.2fR, %+.2f" % (t["id"], a.price, r, pnl)


def cmd_skip(a, doc):
    t = find(doc, a.id)
    if t["status"] != "planned":
        raise JournalError("%s is %s; only a planned trade can be skipped" % (t["id"], t["status"]))
    t["status"] = "skipped"
    t["skip_reason"] = a.reason
    return "%s skipped: %s" % (t["id"], a.reason)


def cmd_grade(a, doc):
    t = find(doc, a.id)
    g = t.setdefault("grade", {})
    if a.followed is not None:
        g["followed_plan"] = a.followed == "yes"
    if a.mistake:
        g["mistakes"] = sorted(set(g.get("mistakes", []) + a.mistake))
    if a.score is not None:
        g["score"] = a.score
    if a.note:
        t.setdefault("notes", []).append(a.note)
    return "%s graded: %s" % (t["id"], json.dumps(g))


def cmd_note(a, doc):
    t = find(doc, a.id)
    if a.research:
        t["research"] = a.text
    else:
        t.setdefault("notes", []).append(a.text)
    if a.tag:
        t["tags"] = sorted(set(t.get("tags", []) + a.tag))
    return "noted on %s" % t["id"]


# ---------------------------------------------------------------- broker sync

def cmd_sync(a, doc):
    state = read_json(a.state)
    if not state:
        return "no %s yet: nothing to sync" % a.state
    seen = set(doc["synced_fills"])
    out = []
    for o in state.get("orders", []):
        if o.get("status") != "filled":
            continue
        key = "%s|%s|%s|%s|%s" % (o.get("at"), o.get("symbol"), o.get("side"), o.get("qty"), o.get("price"))
        if key in seen:
            continue
        sym, side, date = str(o.get("symbol", "")).upper(), str(o.get("side", "")).lower(), o.get("date")
        at = str(o.get("at") or "")
        time = at[11:16] if len(at) >= 16 else None
        qty, price = float(o.get("qty") or 0), float(o.get("price"))
        match = None
        if side == "buy":
            cands = [t for t in doc["trades"] if t["symbol"] == sym and t["date"] == date and t["status"] == "planned"]
            if cands:
                match = cands[-1]
                match["status"] = "open"
                match["fill"] = {"price": price, "qty": qty, "time": time}
                out.append("%s open from broker fill: %s @ %s" % (match["id"], qty, price))
        elif side == "sell":
            cands = [t for t in doc["trades"] if t["symbol"] == sym and t["date"] == date and t["status"] == "open"]
            if cands:
                match = cands[0]
                r, pnl = close_trade(match, price, time, None)
                out.append("%s closed from broker fill @ %s: %+.2fR" % (match["id"], price, r))
        if match is None:
            out.append("unmatched fill (left for later): %s %s %s @ %s on %s" % (side, qty, sym, price, date))
            continue
        doc["synced_fills"].append(key)
        seen.add(key)
    return "\n".join(out) or "no new fills"


# ---------------------------------------------------------------- resolve (replay a plan on real bars)

def fetch_bars(symbol, date):
    d = dt.date.fromisoformat(date)
    p1 = int(dt.datetime(d.year, d.month, d.day, tzinfo=dt.timezone.utc).timestamp())
    url = ("https://query2.finance.yahoo.com/v8/finance/chart/%s?period1=%d&period2=%d&interval=5m"
           "&includePrePost=false" % (symbol.replace(".", "-"), p1, p1 + 2 * 86400))
    req = urllib.request.Request(url, headers={"User-Agent": UA})
    with urllib.request.urlopen(req, timeout=20) as fh:
        return json.load(fh)


def session_bars(chart, date):
    """Yahoo chart JSON -> [(HH:MM local start, open, high, low, close)] for one date, regular hours."""
    res = (chart.get("chart") or {}).get("result") or []
    if not res:
        raise JournalError("no bars in the chart data")
    r = res[0]
    off = int((r.get("meta") or {}).get("gmtoffset") or 0)
    q = r["indicators"]["quote"][0]
    out = []
    for i, ts in enumerate(r.get("timestamp") or []):
        local = dt.datetime.fromtimestamp(ts + off, dt.timezone.utc)
        if local.date().isoformat() != date:
            continue
        o, h, l, c = q["open"][i], q["high"][i], q["low"][i], q["close"][i]
        if None in (o, h, l, c):
            continue
        t = local.strftime("%H:%M")
        if "09:30" <= t < "16:00":
            out.append((t, o, h, l, c))
    if not out:
        raise JournalError("no regular-session bars for %s" % date)
    return out


def replay(plan, bars, interval_min=5):
    """Walk the bars after the entry. A bar touching both stop and target counts as the stop
    (the conservative call). Returns {outcome, exit, r, time}."""
    entry, stop, target = plan["entry"], plan["stop"], plan["target"]
    start = minutes(plan["entry_time"]) if plan.get("entry_time") else None
    flat = minutes(plan.get("flat_by") or "15:55")
    risk = entry - stop
    last = None
    reached_flat = False
    for t, o, h, l, c in bars:
        m = minutes(t)
        if start is not None and m < start:
            continue
        if m >= flat:
            reached_flat = True
            break
        last = (t, c)
        if l <= stop:
            return {"outcome": "stop", "exit": stop, "r": round((stop - entry) / risk, 3), "time": t}
        if h >= target:
            return {"outcome": "target", "exit": target, "r": round((target - entry) / risk, 3), "time": t}
        if m + interval_min >= flat:
            reached_flat = True
            break
    if last is None:
        raise JournalError("no bars after the entry time")
    if not reached_flat:
        raise JournalError("the session's bars end at %s, before the flat-by time: still open, resolve after the close"
                           % last[0])
    return {"outcome": "flat", "exit": last[1], "r": round((last[1] - entry) / risk, 3), "time": last[0]}


def cmd_resolve(a, doc):
    targets = [find(doc, a.id)] if a.id else [t for t in doc["trades"] if a.all or "plan_outcome" not in t]
    out = []
    cache = {}
    for t in targets:
        try:
            if a.bars:
                chart = read_json(a.bars)
            else:
                key = (t["symbol"], t["date"])
                if key not in cache:
                    cache[key] = fetch_bars(*key)
                chart = cache[key]
            res = replay(t["plan"], session_bars(chart, t["date"]))
        except Exception as e:  # one bad day should not stop the rest
            out.append("%s: not resolved (%s)" % (t["id"], e))
            continue
        res["resolved_at"] = now_iso()
        t["plan_outcome"] = res
        out.append("%s: plan would have hit %s at %s (%+.2fR)" % (t["id"], res["outcome"], res["time"], res["r"]))
    return "\n".join(out) or "nothing to resolve"


# ---------------------------------------------------------------- stats

def outcome_r(t, hypothetical):
    if t["status"] == "closed":
        return t["result"]["r"]
    if hypothetical and t.get("plan_outcome"):
        return t["plan_outcome"]["r"]
    return None


def keys_for(t, by):
    if by == "setup":
        return [t.get("setup") or "?"]
    if by == "symbol":
        return [t["symbol"]]
    if by == "status":
        return [t["status"]]
    if by == "hour":
        tm = (t.get("fill") or {}).get("time") or t["plan"].get("entry_time")
        return ["%s:00" % tm[:2] if tm else "?"]
    if by == "weekday":
        return [dt.date.fromisoformat(t["date"]).strftime("%a")]
    if by == "month":
        return [t["date"][:7]]
    if by == "tag":
        return t.get("tags") or ["(none)"]
    if by == "mistake":
        return (t.get("grade") or {}).get("mistakes") or ["(none)"]
    if by == "followed":
        f = (t.get("grade") or {}).get("followed_plan")
        return ["followed" if f else "broke plan" if f is False else "ungraded"]
    raise JournalError("unknown group %r" % by)


def summarize(rs):
    n = len(rs)
    if not n:
        return {"n": 0}
    wins = [r for r in rs if r > 0]
    losses = [r for r in rs if r <= 0]
    gross_win, gross_loss = sum(wins), -sum(losses)
    eq = peak = dd = 0.0
    for r in rs:
        eq += r
        peak = max(peak, eq)
        dd = max(dd, peak - eq)
    mean = sum(rs) / n
    sd = math.sqrt(sum((r - mean) ** 2 for r in rs) / (n - 1)) if n > 1 else 0.0
    return {
        "n": n, "win_rate": round(len(wins) / n, 3), "expectancy_R": round(mean, 3),
        "total_R": round(sum(rs), 2), "avg_win_R": round(gross_win / len(wins), 2) if wins else 0.0,
        "avg_loss_R": round(-gross_loss / len(losses), 2) if losses else 0.0,
        "profit_factor": round(gross_win / gross_loss, 2) if gross_loss else None,
        "max_drawdown_R": round(dd, 2), "best_R": round(max(rs), 2), "worst_R": round(min(rs), 2),
        # t-stat of the mean: |t| >= 2 with n >= 10 is the first sign an edge or leak is real, not noise
        "t_stat": round(mean / (sd / math.sqrt(n)), 2) if n > 1 and sd > 0 else None,
    }


def calibration(trades):
    """Time Machine's P(target first) against what the plan actually did."""
    pairs = []
    for t in trades:
        p = (t.get("odds") or {}).get("p_target")
        po = t.get("plan_outcome")
        outcome = po["outcome"] if po else (t.get("result") or {}).get("outcome") if t["status"] == "closed" else None
        if p is None or outcome is None:
            continue
        pairs.append((float(p), 1.0 if outcome == "target" else 0.0))
    if not pairs:
        return None
    buckets = []
    for b in range(5):  # integer buckets: float edges like 0.4 + 0.2 would count 0.6 twice
        inb = [(p, y) for p, y in pairs if min(int(round(p * 100)) // 20, 4) == b]
        if inb:
            buckets.append({"predicted": "%d-%d%%" % (b * 20, b * 20 + 20), "n": len(inb),
                            "avg_predicted": round(sum(p for p, _ in inb) / len(inb), 3),
                            "actual": round(sum(y for _, y in inb) / len(inb), 3)})
    brier = sum((p - y) ** 2 for p, y in pairs) / len(pairs)
    return {"n": len(pairs), "avg_predicted": round(sum(p for p, _ in pairs) / len(pairs), 3),
            "actual_rate": round(sum(y for _, y in pairs) / len(pairs), 3), "brier": round(brier, 3),
            "buckets": buckets}


def select(doc, since=None, until=None):
    return [t for t in doc["trades"] if (not since or t["date"] >= since) and (not until or t["date"] <= until)]


def stats_doc(trades, by, hypothetical):
    taken = [t for t in trades if t["status"] == "closed"]
    doc = {
        "counts": {s: sum(1 for t in trades if t["status"] == s) for s in STATUSES},
        "taken": summarize([t["result"]["r"] for t in sorted(taken, key=lambda t: (t["date"], t["id"]))]),
        "pnl": round(sum(t["result"].get("pnl") or 0 for t in taken), 2),
    }
    skipped = [t for t in trades if t["status"] == "skipped" and t.get("plan_outcome")]
    if skipped:
        doc["skipped_hypothetical"] = summarize([t["plan_outcome"]["r"] for t in skipped])
    execd = [t for t in taken if t.get("plan_outcome")]
    if execd:
        diff = [t["result"]["r"] - t["plan_outcome"]["r"] for t in execd]
        doc["execution_vs_plan_R"] = {"n": len(diff), "avg": round(sum(diff) / len(diff), 3), "total": round(sum(diff), 2)}
    groups = {}
    for t in trades:
        r = outcome_r(t, hypothetical)
        if r is None:
            continue
        for k in keys_for(t, by):
            groups.setdefault(k, []).append(r)
    doc["by"] = by
    doc["groups"] = {k: summarize(v) for k, v in sorted(groups.items(), key=lambda kv: -sum(kv[1]))}
    doc["calibration"] = calibration(trades)
    return doc


def fmt_summary(s):
    if not s.get("n"):
        return "no trades"
    pf = s["profit_factor"]
    return ("n=%d  win %.0f%%  exp %+.2fR  total %+.1fR  PF %s  avgW %+.2fR  avgL %+.2fR  maxDD %.1fR%s"
            % (s["n"], 100 * s["win_rate"], s["expectancy_R"], s["total_R"], "inf" if pf is None else pf,
               s["avg_win_R"], s["avg_loss_R"], s["max_drawdown_R"],
               "  t=%.1f" % s["t_stat"] if s.get("t_stat") is not None else ""))


def cmd_stats(a, doc):
    trades = select(doc, a.since, a.until)
    st = stats_doc(trades, a.by, a.hypothetical)
    if a.json:
        return json.dumps(st, indent=1)
    lines = ["Trades: " + ", ".join("%s %d" % kv for kv in st["counts"].items()),
             "Taken:  " + fmt_summary(st["taken"]) + ("   P&L %+.2f" % st["pnl"] if st["taken"].get("n") else "")]
    if "skipped_hypothetical" in st:
        lines.append("Skipped (if taken): " + fmt_summary(st["skipped_hypothetical"]))
    if "execution_vs_plan_R" in st:
        e = st["execution_vs_plan_R"]
        lines.append("Execution vs plan: %+.2fR per trade (%+.1fR total over %d)" % (e["avg"], e["total"], e["n"]))
    lines.append("")
    lines.append("By %s%s:" % (a.by, " (incl. hypothetical)" if a.hypothetical else ""))
    for k, s in st["groups"].items():
        lines.append("  %-14s %s" % (k, fmt_summary(s)))
    c = st["calibration"]
    if c:
        lines.append("")
        lines.append("Time Machine calibration (n=%d): predicted target-first %.0f%%, actual %.0f%%, Brier %.3f"
                     % (c["n"], 100 * c["avg_predicted"], 100 * c["actual_rate"], c["brier"]))
        for b in c["buckets"]:
            lines.append("  predicted %-8s n=%-3d actual %.0f%%" % (b["predicted"], b["n"], 100 * b["actual"]))
    return "\n".join(lines)


# ---------------------------------------------------------------- review report

def edges(trades, hypothetical, min_n):
    found = []
    for by in ("setup", "hour", "symbol", "weekday", "tag", "mistake", "followed"):
        groups = {}
        for t in trades:
            r = outcome_r(t, hypothetical)
            if r is None:
                continue
            for k in keys_for(t, by):
                groups.setdefault(k, []).append(r)
        for k, rs in groups.items():
            if len(rs) < min_n or k in ("(none)", "?", "ungraded"):
                continue
            s = summarize(rs)
            found.append((by, k, s))
    found.sort(key=lambda x: -x[2]["expectancy_R"])
    return found


def cmd_review(a, doc):
    trades = select(doc, a.since, a.until)
    st = stats_doc(trades, "setup", True)
    span = "%s to %s" % (a.since or (min(t["date"] for t in trades) if trades else "-"),
                         a.until or (max(t["date"] for t in trades) if trades else "-"))
    L = ["# Desk review: %s" % span, ""]
    L.append("**Trades:** " + ", ".join("%s %d" % kv for kv in st["counts"].items()))
    L.append("")
    L.append("| | n | win % | expectancy | total R | profit factor | max DD |")
    L.append("|---|---|---|---|---|---|---|")

    def row(name, s):
        if s.get("n"):
            L.append("| %s | %d | %.0f%% | %+.2fR | %+.1fR | %s | %.1fR |" % (
                name, s["n"], 100 * s["win_rate"], s["expectancy_R"], s["total_R"],
                "∞" if s["profit_factor"] is None else s["profit_factor"], s["max_drawdown_R"]))
    row("Taken", st["taken"])
    if "skipped_hypothetical" in st:
        row("Skipped (if taken)", st["skipped_hypothetical"])
    L.append("")
    if st["taken"].get("n"):
        L.append("P&L on taken trades: **%+.2f**." % st["pnl"])
    if "execution_vs_plan_R" in st:
        e = st["execution_vs_plan_R"]
        L.append("Execution vs. the plan: **%+.2fR per trade** (%+.1fR total) — %s." % (
            e["avg"], e["total"], "you add value when you deviate" if e["avg"] > 0.05
            else "deviating from the plan is costing you" if e["avg"] < -0.05 else "you execute close to plan"))
    L.append("")

    min_n = a.min_n
    found = edges(trades, True, min_n)
    L.append("## Edges and leaks (groups with at least %d trades, taken + hypothetical)" % min_n)
    L.append("")
    if found:
        L.append("| group | value | n | win % | expectancy | t |")
        L.append("|---|---|---|---|---|---|")
        for by, k, s in found[:5] + ([x for x in found[-5:] if x not in found[:5]] if len(found) > 5 else []):
            L.append("| %s | %s | %d | %.0f%% | %+.2fR | %s |" % (
                by, k, s["n"], 100 * s["win_rate"], s["expectancy_R"], "-" if s["t_stat"] is None else s["t_stat"]))
        L.append("")
        L.append("|t| ≥ 2 with n ≥ 10 is the first hint a pattern is real rather than noise. Below that, keep logging.")
    else:
        L.append("Not enough trades per group yet. Keep logging — the patterns show from about %d per group." % min_n)
    L.append("")

    c = st["calibration"]
    L.append("## Is the Time Machine honest?")
    L.append("")
    if c:
        gap = c["actual_rate"] - c["avg_predicted"]
        L.append("Across %d plans it gave target-first **%.0f%%** on average; the target actually hit first **%.0f%%** "
                 "of the time (Brier %.3f; 0.25 is a coin flip). %s" % (
                     c["n"], 100 * c["avg_predicted"], 100 * c["actual_rate"], c["brier"],
                     "It has been **too optimistic** — discount its odds." if gap < -0.1 else
                     "It has been **too pessimistic** for your setups." if gap > 0.1 else "So far it is about right."))
        L.append("")
        L.append("| predicted | n | actual |")
        L.append("|---|---|---|")
        for b in c["buckets"]:
            L.append("| %s | %d | %.0f%% |" % (b["predicted"], b["n"], 100 * b["actual"]))
    else:
        L.append("No plans with both Time Machine odds and an outcome yet. Run `resolve` after the close.")
    L.append("")

    graded = [t for t in trades if t["status"] == "closed" and "followed_plan" in (t.get("grade") or {})]
    if graded:
        L.append("## Discipline")
        L.append("")
        for label, val in (("Followed the plan", True), ("Broke the plan", False)):
            rs = [t["result"]["r"] for t in graded if t["grade"]["followed_plan"] is val]
            if rs:
                s = summarize(rs)
                L.append("- %s: %d trades, %+.2fR each, %+.1fR total" % (label, s["n"], s["expectancy_R"], s["total_R"]))
        mist = {}
        for t in graded:
            for m in t["grade"].get("mistakes", []):
                mist.setdefault(m, []).append(t["result"]["r"])
        for m, rs in sorted(mist.items(), key=lambda kv: sum(kv[1])):
            L.append("- mistake `%s`: %d times, %+.1fR total" % (m, len(rs), sum(rs)))
        L.append("")

    recent = sorted(trades, key=lambda t: (t["date"], t["id"]))[-10:]
    if recent:
        L.append("## Latest trades")
        L.append("")
        L.append("| id | setup | status | R | plan would have | odds (target first) |")
        L.append("|---|---|---|---|---|---|")
        for t in reversed(recent):
            po = t.get("plan_outcome")
            p = (t.get("odds") or {}).get("p_target")
            L.append("| %s | %s | %s | %s | %s | %s |" % (
                t["id"], t.get("setup"), t["status"] + (" (%s)" % t["skip_reason"] if t.get("skip_reason") else ""),
                "%+.2f" % t["result"]["r"] if t.get("result") else "-",
                "%s %+.2fR" % (po["outcome"], po["r"]) if po else "-",
                "%.0f%%" % (100 * p) if p is not None else "-"))
        L.append("")
    L.append("_Research only. Past results, simulated or real, do not promise future ones._")
    text = "\n".join(L) + "\n"
    out = a.out or os.path.join(os.path.dirname(a.journal), "review-%s.md" % dt.date.today().isoformat())
    os.makedirs(os.path.dirname(out) or ".", exist_ok=True)
    with open(out, "w") as fh:
        fh.write(text)
    return text + "\n(saved to %s)" % out


def cmd_list(a, doc):
    rows = [t for t in select(doc, a.since, a.until) if not a.status or t["status"] == a.status]
    if a.json:
        return json.dumps(rows, indent=1)
    if not rows:
        return "journal is empty" if not doc["trades"] else "no trades match"
    out = []
    for t in rows:
        p = t["plan"]
        res = ("%+.2fR" % t["result"]["r"]) if t.get("result") else ""
        po = t.get("plan_outcome")
        out.append("%-20s %-8s %-7s E%-9s S%-9s T%-9s %-7s %s" % (
            t["id"], t.get("setup"), t["status"], p["entry"], p["stop"], p["target"], res,
            "plan→%s %+.2fR" % (po["outcome"], po["r"]) if po else ""))
    return "\n".join(out)


# ---------------------------------------------------------------- cli

def build_parser():
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("--journal", default=JOURNAL)
    sub = ap.add_subparsers(dest="cmd", required=True)

    p = sub.add_parser("add", help="log a planned trade (from trader/plan.json, or manual flags)")
    p.add_argument("--plan", default=PLAN)
    p.add_argument("--timemachine", default=TIMEMACHINE)
    p.add_argument("--manual", action="store_true", help="ignore trader/plan.json")
    p.add_argument("--symbol")
    p.add_argument("--entry", type=float)
    p.add_argument("--stop", type=float)
    p.add_argument("--target", type=float)
    p.add_argument("--entry-time")
    p.add_argument("--flat-by")
    p.add_argument("--date")
    p.add_argument("--setup")
    p.add_argument("--research", help="TradingAgents' one-paragraph view")
    p.add_argument("--confluence", type=float, help="chart confluence score")
    p.add_argument("--tag", action="append")
    p.add_argument("--screenshot", help="path from capture_screenshot")
    p.add_argument("--note")

    p = sub.add_parser("take", help="mark a planned trade as entered")
    p.add_argument("id")
    p.add_argument("--price", type=float, required=True)
    p.add_argument("--qty", type=float, required=True)
    p.add_argument("--time")

    p = sub.add_parser("close", help="record the exit")
    p.add_argument("id")
    p.add_argument("--price", type=float, required=True)
    p.add_argument("--time")
    p.add_argument("--reason", choices=("target", "stop", "flat", "manual"))

    p = sub.add_parser("skip", help="mark a planned trade as passed on")
    p.add_argument("id")
    p.add_argument("--reason", required=True)

    p = sub.add_parser("grade", help="did you follow the plan; what went wrong")
    p.add_argument("id")
    p.add_argument("--followed", choices=("yes", "no"))
    p.add_argument("--mistake", action="append", help="e.g. chased, early-exit, moved-stop, oversized, fomo")
    p.add_argument("--score", type=int, choices=range(1, 6), help="1-5 execution score")
    p.add_argument("--note")

    p = sub.add_parser("note", help="add a note, tags or the research view")
    p.add_argument("id")
    p.add_argument("text")
    p.add_argument("--research", action="store_true", help="store as the research view")
    p.add_argument("--tag", action="append")

    p = sub.add_parser("sync", help="pull fills from trader-broker's log")
    p.add_argument("--state", default=BROKER_STATE)

    p = sub.add_parser("resolve", help="replay plans on that day's real 5m bars")
    p.add_argument("id", nargs="?")
    p.add_argument("--all", action="store_true", help="re-resolve trades that already have an outcome")
    p.add_argument("--bars", help="Yahoo chart JSON file instead of the network")

    for name, h in (("stats", "numbers: expectancy, win rate, calibration"), ("review", "write the review report"),
                    ("list", "list trades")):
        p = sub.add_parser(name, help=h)
        p.add_argument("--since")
        p.add_argument("--until")
        if name == "stats":
            p.add_argument("--by", choices=GROUPS, default="setup")
            p.add_argument("--hypothetical", action="store_true", help="include skipped/untaken plans' replayed R")
            p.add_argument("--json", action="store_true")
        if name == "review":
            p.add_argument("--out")
            p.add_argument("--min-n", type=int, default=5)
        if name == "list":
            p.add_argument("--status", choices=STATUSES)
            p.add_argument("--json", action="store_true")
    return ap


READ_ONLY = {"stats", "review", "list"}


def main(argv=None):
    a = build_parser().parse_args(argv)
    try:
        doc = load(a.journal)
        msg = globals()["cmd_" + a.cmd](a, doc)
        if a.cmd not in READ_ONLY:
            save(a.journal, doc)
    except JournalError as e:
        print("error: %s" % e, file=sys.stderr)
        return 1
    print(msg)
    return 0


if __name__ == "__main__":
    sys.exit(main())
