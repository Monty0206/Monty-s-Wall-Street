"""Offline tests for .claude/skills/desk-journal/journal.py.  Run: python3 -m unittest discover -s tests"""
import contextlib
import datetime as dt
import io
import json
import os
import sys
import tempfile
import unittest

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, "..", ".claude", "skills", "desk-journal"))
import journal  # noqa: E402

FIXTURE = os.path.join(HERE, "fixtures", "TSLA-2026-10-19-5m.json")  # from day-trader-skill (MIT)


def chart(date, bars, gmtoffset=-14400):
    """Yahoo-shaped chart JSON from [(HH:MM, o, h, l, c)] on one date (local times)."""
    ts, q = [], {"open": [], "high": [], "low": [], "close": [], "volume": []}
    d = dt.date.fromisoformat(date)
    for t, o, h, l, c in bars:
        hh, mm = map(int, t.split(":"))
        local = dt.datetime(d.year, d.month, d.day, hh, mm, tzinfo=dt.timezone.utc)
        ts.append(int(local.timestamp()) - gmtoffset)
        for k, v in zip(("open", "high", "low", "close", "volume"), (o, h, l, c, 1000)):
            q[k].append(v)
    return {"chart": {"result": [{"meta": {"gmtoffset": gmtoffset}, "timestamp": ts, "indicators": {"quote": [q]}}]}}


def full_day(date, path):
    """5m bars 09:30-15:55; `path` maps HH:MM -> (h, l); others flat at 100."""
    bars = []
    m = 9 * 60 + 30
    while m < 16 * 60:
        t = "%02d:%02d" % divmod(m, 60)
        h, l = path.get(t, (100.2, 99.8))
        bars.append((t, 100, h, l, (h + l) / 2))
        m += 5
    return chart(date, bars)


class Desk(unittest.TestCase):
    def setUp(self):
        self.dir = tempfile.TemporaryDirectory()
        self.j = os.path.join(self.dir.name, "trades.json")

    def tearDown(self):
        self.dir.cleanup()

    def run_cli(self, *args):
        out = io.StringIO()
        with contextlib.redirect_stdout(out), contextlib.redirect_stderr(io.StringIO()):
            code = journal.main(["--journal", self.j] + list(args))
        return code, out.getvalue()

    def write(self, name, doc):
        p = os.path.join(self.dir.name, name)
        with open(p, "w") as fh:
            json.dump(doc, fh)
        return p

    def doc(self):
        return journal.load(self.j)

    def add(self, symbol="TEST", date="2026-11-02", entry=100.0, stop=99.0, target=102.0, t="10:00", **kw):
        args = ["add", "--manual", "--symbol", symbol, "--date", date, "--entry", str(entry), "--stop", str(stop),
                "--target", str(target), "--entry-time", t]
        for k, v in kw.items():
            args += ["--" + k.replace("_", "-"), str(v)]
        code, out = self.run_cli(*args)
        self.assertEqual(code, 0, out)
        return self.doc()["trades"][-1]["id"]

    # -------------------------------------------------- logging

    def test_add_from_plan_with_timemachine_odds(self):
        plan = self.write("plan.json", {"created_by": "trader-exit", "symbol": "TSLA", "date": "2026-10-19",
                                        "setup": "orb", "entry": 364.18, "stop": 358.32, "target": 370.04,
                                        "target_r": 1.0, "risk_per_share": 5.86, "flat_by": "15:55",
                                        "entry_time": "10:15 AM", "interval": "5m"})
        tm = self.write("tm.json", {"data": {"symbol": "TSLA"}, "plan": {"entry": 364.18, "stop": 358.32},
                                    "mc": {"p_target": 0.294, "p_stop": 0.255, "p_neither": 0.451, "avg_R": 0.02},
                                    "history": {"sessions": 59, "triggered": 33, "target": 13, "stop": 15, "close": 5},
                                    "verdict": "close to a coin flip"})
        code, out = self.run_cli("add", "--plan", plan, "--timemachine", tm, "--tag", "earnings-week")
        self.assertEqual(code, 0, out)
        t = self.doc()["trades"][0]
        self.assertEqual(t["id"], "2026-10-19-TSLA-1")
        self.assertEqual(t["plan"]["entry_time"], "10:15")
        self.assertEqual(t["odds"]["p_target"], 0.294)
        self.assertEqual(t["odds"]["history"]["triggered"], 33)
        self.assertEqual(t["tags"], ["earnings-week"])

    def test_odds_ignored_for_a_different_symbol(self):
        plan = self.write("plan.json", {"symbol": "AAPL", "entry": 10, "stop": 9, "target": 12, "date": "2026-11-02"})
        tm = self.write("tm.json", {"data": {"symbol": "TSLA"}, "mc": {"p_target": 0.5}})
        self.run_cli("add", "--plan", plan, "--timemachine", tm)
        self.assertIsNone(self.doc()["trades"][0]["odds"])

    def test_take_close_r_and_pnl(self):
        tid = self.add()
        self.run_cli("take", tid, "--price", "100.10", "--qty", "10", "--time", "10:05")
        code, out = self.run_cli("close", tid, "--price", "102", "--time", "11:00")
        t = self.doc()["trades"][0]
        self.assertEqual(t["status"], "closed")
        self.assertAlmostEqual(t["result"]["r"], 1.9)
        self.assertAlmostEqual(t["result"]["pnl"], 19.0)
        self.assertEqual(t["result"]["outcome"], "target")

    def test_cannot_close_unopened_or_skip_open(self):
        tid = self.add()
        self.assertEqual(self.run_cli("close", tid, "--price", "101")[0], 1)
        self.run_cli("take", tid, "--price", "100", "--qty", "1")
        self.assertEqual(self.run_cli("skip", tid, "--reason", "x")[0], 1)

    def test_bad_stop_rejected(self):
        code, _ = self.run_cli("add", "--manual", "--symbol", "X", "--entry", "10", "--stop", "11", "--target", "12")
        self.assertEqual(code, 1)

    def test_ids_increment_per_symbol_and_day(self):
        self.add()
        self.add()
        self.assertEqual([t["id"] for t in self.doc()["trades"]], ["2026-11-02-TEST-1", "2026-11-02-TEST-2"])

    # -------------------------------------------------- broker sync

    def test_sync_fills_once(self):
        tid = self.add(symbol="TSLA", date="2026-10-19", entry=364.18, stop=358.32, target=370.04, t="10:15")
        state = self.write("broker.json", {"orders": [
            {"at": "2026-10-19T10:16:00-04:00", "date": "2026-10-19", "status": "filled", "symbol": "TSLA",
             "side": "buy", "qty": "8", "price": 364.20},
            {"at": "2026-10-19T13:40:00-04:00", "date": "2026-10-19", "status": "filled", "symbol": "TSLA",
             "side": "sell", "qty": "8", "price": 370.04},
            {"at": "2026-10-19T10:00:00-04:00", "date": "2026-10-19", "status": "placed", "symbol": "TSLA",
             "side": "buy", "qty": "8", "price": 1}]})
        self.run_cli("sync", "--state", state)
        t = journal.load(self.j)["trades"][0]
        self.assertEqual(t["status"], "closed")
        self.assertEqual(t["fill"]["time"], "10:16")
        self.assertEqual(t["result"]["outcome"], "target")
        self.assertAlmostEqual(t["result"]["pnl"], 46.72)
        _, out = self.run_cli("sync", "--state", state)
        self.assertIn("no new fills", out)
        self.assertEqual(len(self.doc()["synced_fills"]), 2)

    # -------------------------------------------------- resolve

    def test_replay_target_stop_flat_and_same_bar(self):
        plan = {"entry": 100.0, "stop": 99.0, "target": 102.0, "entry_time": "10:00", "flat_by": "15:55"}
        bars = journal.session_bars(full_day("2026-11-02", {"09:45": (90, 90), "11:00": (102.5, 100)}), "2026-11-02")
        self.assertEqual(journal.replay(plan, bars), {"outcome": "target", "exit": 102.0, "r": 2.0, "time": "11:00"})
        bars = journal.session_bars(full_day("2026-11-02", {"10:30": (100.5, 98.9)}), "2026-11-02")
        self.assertEqual(journal.replay(plan, bars)["outcome"], "stop")
        bars = journal.session_bars(full_day("2026-11-02", {"10:30": (103, 98)}), "2026-11-02")
        self.assertEqual(journal.replay(plan, bars)["outcome"], "stop", "both in one bar counts as the stop")
        bars = journal.session_bars(full_day("2026-11-02", {}), "2026-11-02")
        r = journal.replay(plan, bars)
        self.assertEqual((r["outcome"], r["time"]), ("flat", "15:50"))
        self.assertAlmostEqual(r["r"], 0.0)

    def test_resolve_refuses_an_unfinished_session(self):
        tid = self.add(symbol="TSLA", date="2026-10-19", entry=364.18, stop=358.32, target=370.04, t="10:15")
        code, out = self.run_cli("resolve", tid, "--bars", FIXTURE)
        self.assertIn("still open", out)
        self.assertNotIn("plan_outcome", self.doc()["trades"][0])

    def test_resolve_from_file(self):
        tid = self.add()
        bars = self.write("bars.json", full_day("2026-11-02", {"12:00": (98.5, 98.5)}))
        self.run_cli("resolve", tid, "--bars", bars)
        self.assertEqual(self.doc()["trades"][0]["plan_outcome"]["outcome"], "stop")

    # -------------------------------------------------- stats and review

    def seed(self):
        """6 orb trades taken (4 x +2R, 2 x -1R), 2 vwap taken (-1R each), 1 skipped orb that hit target."""
        bars_t = self.write("t.json", full_day("2026-11-02", {"11:00": (102.5, 100)}))
        rs = [(2, "orb", 0.6), (2, "orb", 0.6), (-1, "orb", 0.3), (2, "orb", 0.6), (-1, "orb", 0.3),
              (2, "orb", 0.6), (-1, "vwap", 0.5), (-1, "vwap", 0.5)]
        for i, (r, setup, p) in enumerate(rs):
            tid = self.add(setup=setup)
            d = self.doc()
            d["trades"][-1]["odds"] = {"p_target": p}
            journal.save(self.j, d)
            self.run_cli("take", tid, "--price", "100", "--qty", "10", "--time", "10:0%d" % i)
            self.run_cli("close", tid, "--price", str(100 + r))
            self.run_cli("grade", tid, "--followed", "yes" if r > 0 else "no",
                         *(["--mistake", "chased"] if r < 0 else []))
        tid = self.add(setup="orb")
        self.run_cli("skip", tid, "--reason", "nervous")
        self.run_cli("resolve", tid, "--bars", bars_t)

    def test_stats(self):
        self.seed()
        code, out = self.run_cli("stats", "--json")
        st = json.loads(out)
        self.assertEqual(st["counts"], {"planned": 0, "open": 0, "closed": 8, "skipped": 1})
        self.assertEqual(st["taken"]["n"], 8)
        self.assertAlmostEqual(st["taken"]["expectancy_R"], 0.5)
        self.assertAlmostEqual(st["taken"]["profit_factor"], 2.0)
        self.assertAlmostEqual(st["taken"]["max_drawdown_R"], 2.0)
        self.assertAlmostEqual(st["groups"]["orb"]["expectancy_R"], 1.0)
        self.assertAlmostEqual(st["groups"]["vwap"]["expectancy_R"], -1.0)
        self.assertEqual(st["skipped_hypothetical"]["n"], 1)
        self.assertEqual(st["calibration"]["n"], 8)  # the skipped plan has no odds
        buckets = {b["predicted"]: b for b in st["calibration"]["buckets"]}
        self.assertEqual(sum(b["n"] for b in buckets.values()), 8, "each plan in exactly one bucket")
        self.assertEqual((buckets["60-80%"]["n"], buckets["60-80%"]["actual"]), (4, 1.0))
        self.assertEqual((buckets["20-40%"]["n"], buckets["20-40%"]["actual"]), (2, 0.0))
        _, out = self.run_cli("stats", "--json", "--hypothetical")
        self.assertEqual(json.loads(out)["groups"]["orb"]["n"], 7)
        code, out = self.run_cli("stats", "--by", "hour")
        self.assertEqual(code, 0)
        self.assertIn("10:00", out)

    def test_review_report(self):
        self.seed()
        out_path = os.path.join(self.dir.name, "review.md")
        code, out = self.run_cli("review", "--out", out_path, "--min-n", "2")
        self.assertEqual(code, 0, out)
        with open(out_path) as fh:
            text = fh.read()
        for must in ("# Desk review", "Skipped (if taken)", "Edges and leaks", "Is the Time Machine honest?",
                     "Followed the plan", "mistake `chased`", "2026-11-02-TEST-9"):
            self.assertIn(must, text)

    def test_empty_journal(self):
        self.assertIn("journal is empty", self.run_cli("list")[1])
        self.assertEqual(self.run_cli("stats")[0], 0)
        self.assertEqual(self.run_cli("review", "--out", os.path.join(self.dir.name, "r.md"))[0], 0)


if __name__ == "__main__":
    unittest.main()
