#!/usr/bin/env python3
"""Tests for load-report.py: its reading of /proc lines and command lines on
literal samples, its report from made-up counters, its argument checks, the
CPU time it reads for a child that burns it in a second thread, and one run
against the real /proc in which this test starts six shells, each with a
child, and looks for all twelve in the report. Nothing is written.

Usage: python3 -I load-report-test.py   (mise run load-report --test)
"""

import contextlib
import importlib.util
import io
import os
import subprocess
import sys
import unittest
from pathlib import Path

SCRIPT = Path(__file__).resolve().with_name("load-report.py")
sys.dont_write_bytecode = True
spec = importlib.util.spec_from_file_location("load_report", SCRIPT)
assert spec and spec.loader
load_report = importlib.util.module_from_spec(spec)
sys.modules[spec.name] = load_report
spec.loader.exec_module(load_report)
Snapshot, Started, Stat = load_report.Snapshot, load_report.Started, load_report.Stat

STAT_TAIL = "S 1 4242 4242 0 -1 4194304 100 0 0 0 7 3 0 0 20 0 1 0 100 0 0"


class ParseStat(unittest.TestCase):
    def test_reads_parent_and_cpu_ticks(self):
        self.assertEqual(load_report.parse_stat(f"4242 (bash) {STAT_TAIL}"), ("bash", 1, 7, 3))

    def test_name_with_spaces_and_parentheses(self):
        self.assertEqual(load_report.parse_stat(f"4242 (a) (b c) {STAT_TAIL}"), ("a) (b c", 1, 7, 3))


class Label(unittest.TestCase):
    CASES = [
        ([], "kworker/0:1", "[kworker/0:1]"),
        (["/usr/bin/git", "status", "--short"], "git", "git"),
        (["helper --type=renderer --secret=dummy"], "helper", "helper"),
        (["env", "-u", "DUMMYNAME", "make"], "env", "env"),
        (["bash"], "bash", "bash"),
        (["python3", "-I", "/home/someone/hooks/guard.py", "--flag"], "python3", "python3 guard.py"),
        (["python3", "-m", "pytest", "-q"], "python3", "python3 -m pytest"),
        (["python3", "-W", "ignore", "s.py"], "python3", "python3"),
        (["python3", "-c", "print('dummy')"], "python3", "python3"),
        (["/usr/bin/node", "/opt/app/helper.mjs", "--terminal", "t1"], "MainThread", "node helper.mjs"),
        (["node", "--max-old-space-size=4096", "/opt/app/server.js"], "node", "node server.js"),
        (["node", "-r", "/opt/preload.js", "app.js"], "node", "node"),
        (["node", "-e", "fetch('dummy')"], "node", "node"),
        (["perl", "-e", "print 'dummy'"], "perl", "perl"),
        (["/bin/sh", "-c", "curl -H 'Authorization: dummy' https://example.invalid"], "sh", "sh -c curl"),
        (["bash", "-lc", "/usr/local/bin/tool --password dummy"], "bash", "bash -c tool"),
        (["bash", "-c", "-l", "eval x"], "bash", "bash -c eval"),
        (["sh", "-c", "API_TOKEN=dummy ./deploy"], "sh", "sh -c deploy"),
        (["sh", "-c", "NOTE='two dummy words' ./deploy"], "sh", "sh -c"),
        (["bash", "-o", "pipefail", "-c", "tool --password dummy"], "bash", "bash"),
        (["bash", "-oc", "pipefail", "tool --password dummy"], "bash", "bash"),
        (["bash", "+o", "pipefail", "/opt/run.sh"], "bash", "bash"),
        (["bash", "--rcfile", "/home/someone/.dummyrc", "-i"], "bash", "bash"),
    ]

    def test_cases(self):
        for argv, comm, expected in self.CASES:
            with self.subTest(argv=argv):
                self.assertEqual(load_report.label(argv, comm), expected)


class Ancestor(unittest.TestCase):
    BEFORE = {10: Stat("shell", 1, 0, 0)}

    def test_walks_up_through_started_processes(self):
        started = {20: Started(10, "a"), 21: Started(20, "b"), 22: Started(21, "c")}
        self.assertEqual(load_report.ancestor(22, started, self.BEFORE), 10)

    def test_parent_never_seen(self):
        self.assertIsNone(load_report.ancestor(31, {31: Started(30, "orphan")}, self.BEFORE))


class Report(unittest.TestCase):
    def lines(self, top):
        second = load_report.TICKS
        start = Snapshot(
            {10: Stat("shell", 1, 100, 50), 11: Stat("busy", 1, 0, 0)},
            {"user": 1000, "kernel": 500, "total": 10000, "tasks": 5000, "waited_us": 0},
        )
        end = Snapshot(
            {10: Stat("shell", 1, 100, 50), 11: Stat("busy", 1, 3 * second, second), 12: Stat("fresh", 11, second, 0)},
            {"user": 1320, "kernel": 580, "total": 10800, "tasks": 5040, "waited_us": 500000},
        )
        started = {
            12: Started(11, "fresh", ["python3", "/x/fresh.py"], 0.2),
            20: Started(12, "kid", ["git", "status"], 0.1),
            31: Started(30, "orphan", [], 0.04),
        }
        return load_report.report(start, end, 2.0, started, top, name=lambda *about: about[1]).splitlines()

    def test_system_lines(self):
        lines = self.lines(10)
        self.assertIn("  CPUs busy 50 % (user 40 %, kernel 10 %)", lines)
        self.assertIn("  some task waited for a CPU 25 % of the time", lines)
        self.assertIn("  40 tasks created (20/s, threads included), 3 processes seen starting", lines)

    def test_processes_by_cpu_time(self):
        lines = self.lines(10)
        first = lines.index("Processes by CPU time, in % of one CPU") + 2
        self.assertEqual([line.split() for line in lines[first : first + 3]], [
            ["200.0", "150.0", "50.0", "11", "busy"],
            ["50.0", "50.0", "0.0", "12", "fresh"],
            [],
        ])

    def test_started_processes_under_their_ancestor(self):
        lines = self.lines(10)
        self.assertEqual(lines[-2:], [
            "       2     0.3  busy [11]: python3 fresh.py ×1, git ×1",
            "       1     0.0  (unknown): [orphan] ×1",
        ])

    def test_top_cuts_both_tables(self):
        lines = self.lines(1)
        self.assertEqual(sum("fresh" in line.split()[-1:] for line in lines), 0)
        self.assertEqual(sum("(unknown)" in line for line in lines), 0)
        self.assertTrue(lines[-1].endswith("busy [11]: python3 fresh.py ×1, git ×1"))


class CpuSeconds(unittest.TestCase):
    CHILD = (
        "import sys, threading, time\n"
        "def burn():\n"
        "    while time.process_time() < 0.3: pass\n"
        "worker = threading.Thread(target=burn); worker.start(); worker.join()\n"
        "print('burnt', flush=True); sys.stdin.read()\n"
    )

    def test_counts_every_thread_and_ends_with_the_process(self):
        child = subprocess.Popen(
            [sys.executable, "-I", "-c", self.CHILD], stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True
        )
        assert child.stdout
        self.assertEqual(child.stdout.readline(), "burnt\n")
        used = load_report.cpu_seconds(child.pid)
        child.communicate("")
        self.assertGreaterEqual(used, 0.25)
        self.assertIsNone(load_report.cpu_seconds(child.pid))


class Arguments(unittest.TestCase):
    def test_defaults(self):
        args = load_report.arguments([])
        self.assertEqual((args.seconds, args.top), (30, 10))

    def test_smallest_table_and_a_short_window(self):
        args = load_report.arguments(["0.5", "--top", "1"])
        self.assertEqual((args.seconds, args.top), (0.5, 1))

    def test_refuses_what_gives_no_window_or_no_rows(self):
        for argv in (["nan"], ["inf"], ["0"], ["--", "-5"], ["--top", "0"], ["--top=-3"]):
            with self.subTest(argv=argv), contextlib.redirect_stderr(io.StringIO()):
                with self.assertRaises(SystemExit) as stop:
                    load_report.arguments(argv)
                self.assertEqual(stop.exception.code, 2)


class RealRun(unittest.TestCase):
    def test_names_the_processes_this_test_starts(self):
        tool = subprocess.Popen(
            [sys.executable, "-I", str(SCRIPT), "3", "--top", "100000"],
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            text=True,
        )
        assert tool.stderr
        self.assertIn("measuring", tool.stderr.readline())
        for _ in range(6):
            subprocess.run(["sh", "-c", "sleep 0.15; true"], check=True)
        out, _ = tool.communicate(timeout=30)
        self.assertEqual(tool.returncode, 0)
        self.assertIn("CPUs busy", out)
        self.assertIn("Processes by CPU time", out)
        mine = [line for line in out.splitlines() if f"[{os.getpid()}]" in line]
        self.assertEqual(len(mine), 1, out)
        self.assertEqual(mine[0].split()[0], "12", mine[0])
        under, names = mine[0].split(": ", 1)
        self.assertTrue(under.endswith(f" load-report-test.py [{os.getpid()}]"), mine[0])
        self.assertEqual(set(names.split(", ")), {"sh -c sleep ×6", "sleep ×6"})
        self.assertFalse([line for line in out.splitlines() if "(unknown)" in line and "sleep" in line], out)


if __name__ == "__main__":
    unittest.main()
