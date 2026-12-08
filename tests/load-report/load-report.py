#!/usr/bin/env python3
"""Measure for a while what loads this machine and name the biggest consumers.

Reads /proc only and prints three views of the same window:

- the system: how busy the CPUs were, how long some task had to wait for one
  (the kernel's pressure counter), and how many tasks were created;
- the processes by CPU time, with the kernel's share of it;
- the processes that started meanwhile, grouped under the process they
  descend from that was already running, with the CPU time they had used when
  last seen. A cheap command started a hundred times shows here by name.

A started process is found by polling. One that lives only a few milliseconds
can be missing from the third view, or be counted under its parent's name when
it was seen before its exec and not again; the system line still counts its
CPU time. What a process used after the poll that saw it last is missing too.
The poll costs CPU of its own, and the report lists this script like any other
process.

A name is the program's file name and, for an interpreter, the file name of
the script it runs, the module after python's -m, or the command a shell's -c
string starts with. Nothing else of a command line is printed, since arguments
can hold secrets: where an option whose value may follow as the next word
stands before the script, the name is the program's alone. A name in brackets
is the kernel's short name for the process: a kernel thread, or a process gone
before its command line could be read.

Usage: python3 -I load-report.py [seconds] [--top N]   (mise run load-report)
"""

import argparse
import math
import os
import re
import sys
import time
from collections import Counter
from dataclasses import dataclass, field
from pathlib import Path
from typing import NamedTuple

PROC = Path("/proc")
TICKS = os.sysconf("SC_CLK_TCK")
POLL_SECONDS = 0.01
SHELLS = {"sh", "bash", "dash", "zsh"}
SCRIPT_RUNNERS = {"node", "ruby", "perl"}
# Single-letter options that take no value.
SHELL_FLAGS = set("abefhiklmnprtuvxBCEHPT")
PYTHON_FLAGS = set("BEIOPSbdiqsuvx")
PLAIN_WORD = re.compile(r"[\w.+/-]+")
PLAIN_ASSIGNMENT = re.compile(r"\w+=[\w.+/:@,-]*")


class Stat(NamedTuple):
    comm: str
    parent: int
    utime: int
    stime: int


class Snapshot(NamedTuple):
    processes: dict
    counters: dict


@dataclass
class Started:
    parent: int
    comm: str
    argv: list = field(default_factory=list)
    cpu_seconds: float = 0.0


@dataclass
class Group:
    starts: int = 0
    cpu_seconds: float = 0.0
    names: Counter = field(default_factory=Counter)


def read(path):
    try:
        return path.read_text(errors="replace")
    except OSError:
        return None


def parse_stat(text):
    # comm may hold spaces and parentheses; only the fields after its last ")" have fixed places.
    end = text.rindex(")")
    rest = text[end + 2 :].split()
    return Stat(text[text.index("(") + 1 : end], int(rest[1]), int(rest[11]), int(rest[12]))


def cmdline(pid):
    try:
        raw = (PROC / str(pid) / "cmdline").read_bytes()
    except OSError:
        return []
    return [part.decode(errors="replace") for part in raw.split(b"\0") if part]


def file_name(word):
    return os.path.basename(word) if PLAIN_WORD.fullmatch(word) else ""


def command_of(string):
    for word in string.split():
        if not PLAIN_ASSIGNMENT.fullmatch(word):
            return file_name(word)
    return ""


def label(argv, comm):
    words = argv[0].split() if argv else []
    prog = os.path.basename(words[0]) if words else ""
    if not prog:
        return f"[{comm}]"
    if prog in SHELLS:
        flags = SHELL_FLAGS
    elif prog.startswith("python"):
        flags = PYTHON_FLAGS
    elif prog in SCRIPT_RUNNERS:
        flags = set()
    else:
        return prog
    shown, runs_a_string = prog, False
    args = iter(argv[1:])
    for arg in args:
        if arg.startswith("+"):
            break
        if not arg.startswith("-"):
            return f"{shown} {command_of(arg) if runs_a_string else file_name(arg)}".rstrip()
        if arg == "-m" and prog.startswith("python"):
            module = file_name(next(args, ""))
            return f"{prog} -m {module}" if module else prog
        letters = set(arg[1:])
        if arg.startswith("--"):
            if "=" not in arg:
                break
        elif prog in SHELLS and "c" in letters and letters - {"c"} <= flags:
            shown, runs_a_string = f"{prog} -c", True
        elif not letters or not letters <= flags:
            break
    return shown


def processes():
    table = {}
    for entry in os.listdir(PROC):
        if entry.isdigit():
            stat = read(PROC / entry / "stat")
            if stat:
                table[int(entry)] = parse_stat(stat)
    return table


def system():
    counters = {}
    for line in (read(PROC / "stat") or "").splitlines():
        name, *values = line.split()
        if name == "cpu":
            ticks = [int(value) for value in values[:8]]
            counters.update(user=ticks[0] + ticks[1], kernel=ticks[2] + ticks[5] + ticks[6], total=sum(ticks))
        elif name == "processes":
            counters["tasks"] = int(values[0])
    pressure = read(PROC / "pressure" / "cpu")
    if pressure:
        counters["waited_us"] = int(pressure.split("total=")[1].split()[0])
    return counters


def snapshot():
    return Snapshot(processes(), system())


def cpu_seconds(pid):
    stat = read(PROC / str(pid) / "stat")
    if not stat:
        return None
    ticks = parse_stat(stat)
    # schedstat is exact but counts the main thread only; stat counts every thread, in clock ticks.
    main_thread = read(PROC / str(pid) / "schedstat")
    return max((ticks.utime + ticks.stime) / TICKS, int(main_thread.split()[0]) / 1e9 if main_thread else 0)


def measure(seconds):
    start, begin = snapshot(), time.monotonic()
    print(f"load-report: measuring for {seconds:g} s ...", file=sys.stderr, flush=True)
    started, alive = {}, set()
    listed = {str(pid) for pid in start.processes}
    while time.monotonic() - begin < seconds:
        now_listed = set(os.listdir(PROC))
        for entry in now_listed - listed:
            stat = read(PROC / entry / "stat") if entry.isdigit() else None
            if stat:
                first = parse_stat(stat)
                started[int(entry)] = Started(first.parent, first.comm)
                alive.add(int(entry))
        listed = now_listed
        for pid in list(alive):
            used = cpu_seconds(pid)
            if used is None:
                alive.discard(pid)
                continue
            started[pid].cpu_seconds = used
            started[pid].argv = cmdline(pid) or started[pid].argv
        time.sleep(POLL_SECONDS)
    return start, snapshot(), time.monotonic() - begin, started


def ancestor(pid, started, before):
    seen = set()
    while pid in started and pid not in seen:
        seen.add(pid)
        pid = started[pid].parent
    return pid if pid in before else None


def name_from_proc(pid, comm):
    return label(cmdline(pid), comm)


def report(start, end, elapsed, started, top, name=name_from_proc):
    span = (end.counters["total"] - start.counters["total"]) or 1
    user = (end.counters["user"] - start.counters["user"]) * 100 / span
    kernel = (end.counters["kernel"] - start.counters["kernel"]) * 100 / span
    tasks = end.counters["tasks"] - start.counters["tasks"]
    lines = [
        f"load-report: {elapsed:.0f} s on {os.cpu_count()} CPUs",
        f"  CPUs busy {user + kernel:.0f} % (user {user:.0f} %, kernel {kernel:.0f} %)",
    ]
    if "waited_us" in start.counters and "waited_us" in end.counters:
        waited = (end.counters["waited_us"] - start.counters["waited_us"]) / (elapsed * 1e6)
        lines.append(f"  some task waited for a CPU {waited * 100:.0f} % of the time")
    lines.append(
        f"  {tasks} tasks created ({tasks / elapsed:.0f}/s, threads included), {len(started)} processes seen starting"
    )

    rows = []
    for pid, now in end.processes.items():
        then = start.processes.get(pid, Stat(now.comm, now.parent, 0, 0))
        used_user, used_kernel = max(now.utime - then.utime, 0), max(now.stime - then.stime, 0)
        if used_user + used_kernel:
            rows.append((used_user + used_kernel, used_user, used_kernel, pid, now.comm))
    one_cpu = 100 / TICKS / elapsed
    lines += ["", "Processes by CPU time, in % of one CPU", "   total    user  kernel      pid  name"]
    for total, used_user, used_kernel, pid, comm in sorted(rows, reverse=True)[:top]:
        lines.append(
            f"  {total * one_cpu:6.1f}  {used_user * one_cpu:6.1f}  {used_kernel * one_cpu:6.1f}  {pid:7d}"
            f"  {name(pid, comm)}"
        )

    groups = {}
    for pid, one in started.items():
        group = groups.setdefault(ancestor(pid, started, start.processes), Group())
        group.starts += 1
        group.cpu_seconds += one.cpu_seconds
        group.names[label(one.argv, one.comm)] += 1
    lines += ["", "Processes started, under the already running process they descend from", "  starts   CPU s  ancestor"]
    for pid, group in sorted(groups.items(), key=lambda item: -item[1].cpu_seconds)[:top]:
        under = "(unknown)" if pid is None else f"{name(pid, start.processes[pid].comm)} [{pid}]"
        most = ", ".join(f"{started_name} ×{times}" for started_name, times in group.names.most_common(3))
        lines.append(f"  {group.starts:6d}  {group.cpu_seconds:6.1f}  {under}: {most}")
    return "\n".join(lines)


def positive_seconds(text):
    seconds = float(text)
    if not math.isfinite(seconds) or seconds <= 0:
        raise argparse.ArgumentTypeError("the seconds to measure must be a positive number")
    return seconds


def row_count(text):
    count = int(text)
    if count < 1:
        raise argparse.ArgumentTypeError("--top must be at least 1")
    return count


def arguments(argv=None):
    parser = argparse.ArgumentParser(description="Measure what loads this machine and name the biggest consumers.")
    parser.add_argument("seconds", nargs="?", type=positive_seconds, default=30)
    parser.add_argument("--top", type=row_count, default=10, help="rows per table (default 10)")
    return parser.parse_args(argv)


def main():
    args = arguments()
    if not (PROC / "stat").is_file():
        sys.exit("load-report: no /proc/stat here; it runs on Linux only")
    print(report(*measure(args.seconds), args.top))


if __name__ == "__main__":
    main()
