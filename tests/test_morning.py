"""Offline tests for .claude/skills/desk-morning/rank.py."""
import contextlib
import io
import json
import os
import sys
import tempfile
import unittest

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, "..", ".claude", "skills", "desk-morning"))
import rank  # noqa: E402

HITS = [
    {"symbol": "AAA", "setups": ["breakout_20d"], "price": 10, "rsi": 62},
    {"symbol": "BBB", "setups": ["bull_flag", "reclaim_ma20"], "price": 20, "rsi": 55},
    {"symbol": "CCC", "setups": ["oversold"], "price": 30, "rsi": 25},
    {"symbol": "DDD", "setups": ["breakout_20d"], "price": 40, "rsi": 80},
]


def trades(setup, rs):
    return [{"setup": setup, "status": "closed", "result": {"r": r}} for r in rs]


class Rank(unittest.TestCase):
    def test_journal_edges_need_min_trades(self):
        j = {"trades": trades("bull_flag", [2, 2, -1, 2, -1]) + trades("breakout_20d", [1, 1])
             + [{"setup": "bull_flag", "status": "skipped", "plan_outcome": {"r": -1}}]}
        e = rank.journal_edges(j, 5)
        self.assertEqual(set(e), {"bull_flag"})
        self.assertEqual(e["bull_flag"][0], 6)
        self.assertAlmostEqual(e["bull_flag"][1], 0.5)

    def test_scores_and_reasons(self):
        out = {r["symbol"]: r for r in rank.rank(HITS)}
        self.assertGreater(out["BBB"]["score"], out["DDD"]["score"])
        self.assertTrue(any("2 setups" in x for x in out["BBB"]["reasons"]))
        self.assertEqual(out["CCC"]["score"], round(25 * (1 - 2 / 4) + 10, 1), "oversold wants RSI < 30")
        self.assertLess(out["DDD"]["score"], 25 * (1 - 3 / 4) + 0.01, "stretched RSI costs points")

    def test_edge_and_confluence_move_the_ranking(self):
        base = [r["symbol"] for r in rank.rank(HITS)]
        self.assertEqual(base[0], "BBB")
        edges = {"breakout_20d": (12, 1.0), "bull_flag": (10, -1.0)}
        conf = {"AAA": {"score": 90}, "BBB": 20}
        ranked = rank.rank(HITS, edges, conf)
        self.assertEqual(ranked[0]["symbol"], "AAA")
        aaa = ranked[0]
        self.assertEqual(aaa["confluence"], 90)
        self.assertTrue(any("your breakout_20d: +1.00R over 12" in x for x in aaa["reasons"]))
        self.assertTrue(all(0 <= r["score"] <= 100 for r in ranked))

    def test_cli_writes_plan(self):
        with tempfile.TemporaryDirectory() as d:
            wl = os.path.join(d, "wl.json")
            with open(wl, "w") as fh:
                json.dump({"as_of": "2026-11-30", "scanned": 5900, "hits": HITS}, fh)
            out_path = os.path.join(d, "m.json")
            buf = io.StringIO()
            with contextlib.redirect_stdout(buf):
                code = rank.main(["--watchlist", wl, "--journal", os.path.join(d, "none.json"), "--top", "3",
                                  "--write", out_path])
            self.assertEqual(code, 0)
            with open(out_path) as fh:
                doc = json.load(fh)
            self.assertEqual(len(doc["ranked"]), 3)
            self.assertEqual(doc["tradingview"].count(","), 2)
            self.assertIn("TradingView:", buf.getvalue())
            with contextlib.redirect_stderr(io.StringIO()):
                self.assertEqual(rank.main(["--watchlist", os.path.join(d, "missing.json")]), 1)


if __name__ == "__main__":
    unittest.main()
