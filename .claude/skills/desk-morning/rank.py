#!/usr/bin/env python3
"""desk-morning rank: turn the scanner's watchlist into a ranked game plan.

Score (0-100) per hit, with the reasons shown:
  liquidity   up to 25  dollar volume rank within today's hits (the scanner sorts by it)
  setups      up to 15  more than one setup on the same name
  momentum    up to 10  RSI 50-70 (or < 30 for the oversold setups, which want it low)
  your edge   -20..+20  your journal's expectancy on this setup (needs 5+ trades; 0 until then)
  confluence  up to 30  chart_confluence / `npm run confluence` score for the name, if given

Standard library only. Reads trader/watchlist.json, trader/journal/trades.json and an optional
confluence file ({"TSLA": 78, ...} or {"TSLA": {"score": 78, ...}}).
"""
import argparse
import datetime as dt
import json
import os
import sys

OVERSOLD = {"oversold", "oversold_bounce"}


def read_json(path):
    if not path or not os.path.exists(path):
        return None
    with open(path) as fh:
        return json.load(fh)


def journal_edges(journal, min_n=5):
    """setup -> (n, expectancy R) over closed trades plus resolved untaken plans."""
    by = {}
    for t in (journal or {}).get("trades", []):
        r = t["result"]["r"] if t.get("status") == "closed" and t.get("result") else \
            t["plan_outcome"]["r"] if t.get("plan_outcome") else None
        if r is None:
            continue
        by.setdefault(t.get("setup") or "?", []).append(r)
    return {k: (len(v), sum(v) / len(v)) for k, v in by.items() if len(v) >= min_n}


def conf_score(conf, symbol):
    v = (conf or {}).get(symbol)
    if isinstance(v, dict):
        v = v.get("score")
    return v if isinstance(v, (int, float)) else None


def rank(hits, edges=None, conf=None):
    edges = edges or {}
    n = len(hits)
    out = []
    for i, h in enumerate(hits):
        reasons = []
        liq = 25.0 * (1 - i / n) if n > 1 else 25.0
        reasons.append("liquidity #%d of %d" % (i + 1, n))
        setups = h.get("setups") or []
        stp = min(15.0, 7.5 * (len(setups) - 1))
        if stp:
            reasons.append("%d setups: %s" % (len(setups), ", ".join(setups)))
        r = h.get("rsi")
        mom = 0.0
        if r is not None:
            if OVERSOLD & set(setups):
                mom = 10.0 if r < 30 else 0.0
            elif 50 <= r <= 70:
                mom = 10.0
            elif r > 75:
                mom = -5.0
            reasons.append("RSI %s" % r)
        edge = 0.0
        known = [(s, edges[s]) for s in setups if s in edges]
        if known:
            s, (cnt, exp) = max(known, key=lambda kv: kv[1][1])
            edge = max(-20.0, min(20.0, 20.0 * exp))
            reasons.append("your %s: %+.2fR over %d" % (s, exp, cnt))
        c = conf_score(conf, h["symbol"])
        cpts = 0.0
        if c is not None:
            cpts = 30.0 * c / 100.0
            reasons.append("confluence %d" % c)
        score = round(max(0.0, min(100.0, liq + stp + mom + edge + cpts)), 1)
        out.append({"symbol": h["symbol"], "score": score, "setups": setups, "price": h.get("price"),
                    "rsi": r, "confluence": c, "reasons": reasons})
    out.sort(key=lambda x: (-x["score"], x["symbol"]))
    return out


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("--watchlist", default="trader/watchlist.json")
    ap.add_argument("--journal", default="trader/journal/trades.json")
    ap.add_argument("--confluence", help="JSON of symbol -> confluence score")
    ap.add_argument("--top", type=int, default=10)
    ap.add_argument("--min-n", type=int, default=5, help="journal trades a setup needs before it counts")
    ap.add_argument("--write", nargs="?", const="", help="save to trader/morning/<date>.json (or a path)")
    ap.add_argument("--json", action="store_true")
    a = ap.parse_args(argv)

    wl = read_json(a.watchlist)
    if not wl or not wl.get("hits"):
        print("error: no hits in %s: run /trader-scanner daily first" % a.watchlist, file=sys.stderr)
        return 1
    ranked = rank(wl["hits"], journal_edges(read_json(a.journal), a.min_n), read_json(a.confluence))[: a.top]
    doc = {"as_of": wl.get("as_of"), "created": dt.datetime.now().isoformat(timespec="seconds"),
           "scanned": wl.get("scanned"), "hits": len(wl["hits"]), "ranked": ranked,
           "tradingview": ",".join(r["symbol"] for r in ranked)}
    if a.write is not None:
        path = a.write or os.path.join("trader", "morning", "%s.json" % dt.date.today().isoformat())
        os.makedirs(os.path.dirname(path) or ".", exist_ok=True)
        with open(path, "w") as fh:
            json.dump(doc, fh, indent=1)
    if a.json:
        print(json.dumps(doc, indent=1))
    else:
        print("Top %d of %d hits (as of %s)" % (len(ranked), len(wl["hits"]), wl.get("as_of")))
        for i, r in enumerate(ranked, 1):
            print("%2d. %-6s %5.1f  %s" % (i, r["symbol"], r["score"], "; ".join(r["reasons"])))
        print("\nTradingView: %s" % doc["tradingview"])
    return 0


if __name__ == "__main__":
    sys.exit(main())
