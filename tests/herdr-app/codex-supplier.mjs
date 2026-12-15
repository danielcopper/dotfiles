import process from "node:process";
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";

function probe(script, fixture) {
  const harness = `
import json, os, subprocess, sys, tempfile
from pathlib import Path
script = sys.stdin.read()
with tempfile.TemporaryDirectory() as tmp:
    root = Path(tmp)
    os.chdir(root)
    os.environ["HOME"] = tmp
    os.environ["PATH"] = tmp
    def run(*args):
        return subprocess.run([sys.executable, "-c", script, *map(str, args)], capture_output=True, text=True, timeout=6)
    def read(*args):
        result = run(*args)
        if result.returncode:
            raise RuntimeError(result.stderr)
        return json.loads(result.stdout)
`;
  return JSON.parse(execFileSync("python3", ["-I", "-c", harness + fixture], {
    input: script, encoding: "utf8", timeout: 15000, env: { PATH: process.env.PATH, HOME: "/nonexistent" },
  }));
}

export function registerCodexTests(supplier) {
  test("Codex reads only the terminal's main rollout and resumes at the last complete line", () => {
    const data = probe(supplier.CODEX_SESSION, String.raw`
    script = script.replace('Path("/proc")', 'Path("proc").resolve()')
    for pid in ("101", "102", "103"):
        base = root / "proc" / pid
        (base / "fd").mkdir(parents=True)
        (base / "comm").write_text("codex\n")
        task = base / "task" / pid
        task.mkdir(parents=True)
        (task / "children").write_text("102 " if pid == "101" else "")
    folder = root / ".codex/sessions/2026/01/01"
    folder.mkdir(parents=True)
    def record(kind, **fields):
        return json.dumps(dict(timestamp="2026-01-01T00:00:00Z", type=kind, payload=fields)) + "\n"
    def count(n):
        info = dict(last_token_usage=dict(input_tokens=n-20, output_tokens=20, total_tokens=n), model_context_window=200000)
        return record("event_msg", type="token_count", info=info, rate_limits=dict(limit_id="codex", primary=dict(used_percent=23, window_minutes=300, resets_at=1767243600)))
    def rollout(pid, fd, model, **extra):
        path = folder / ("rollout-2026-01-01T00-00-00-01234567-1234-1234-1234-%012d.jsonl" % fd)
        path.write_text(record("session_meta", id=str(fd), cwd=tmp, source="vscode", **extra)
                        + record("turn_context", model=model, cwd=tmp) + count(1234))
        (root / "proc" / pid / "fd" / str(fd)).symlink_to(path)
        return path
    rollout("103", 3, "other")
    rollout("102", 4, "subagent", parent_thread_id="5")
    main = rollout("102", 5, "main")
    line = count(2345)
    with main.open("a") as f:
        output = "✓ worktree ready: /tmp/linked  (branch feature/example, base main)\n"
        f.write(record("response_item", type="custom_tool_call_output", output=[dict(type="input_text", text=json.dumps(dict(output=output)))]))
        f.write(record("compacted"))
        f.write(line[:20])
    readable = script
    script = """
from pathlib import Path
entries = Path.iterdir
def accessible(self):
    if self.name == "fd" and self.parent.name == "101":
        raise PermissionError()
    return entries(self)
Path.iterdir = accessible
""" + script
    first = read(101, "", 0, 0)
    with main.open("a") as f:
        f.write(line[20:])
    second = read(101, first["file"], first["inode"], first["at"])
    other = rollout("102", 6, "ambiguous")
    ambiguous = read(101, "", 0, 0)
    other.unlink()
    original = script
    script = "from unittest.mock import patch\npatch('os.readlink', side_effect=PermissionError()).start()\n" + original
    denied = run(101, "", 0, 0).returncode
    script = readable
    main.unlink()
    gone = read(101, first["file"], first["inode"], second["at"])
    session = "01234567-1234-4234-8234-123456789abc"
    resumed = folder / ("rollout-2026-01-01T00-00-00-" + session + ".jsonl")
    resumed.write_text(record("session_meta", id=session, session_id=session, cwd=tmp, source="exec", thread_source="user")
                       + record("turn_context", model="resumed", cwd=tmp))
    cmdline = root / "proc/101/cmdline"
    cmdline.write_bytes(b"codex\0resume\0--last\0")
    unspecified = read(101, "", 0, 0)
    cmdline.write_bytes(b"codex\0resume\0" + session.encode() + b"\0")
    resume = read(101, "", 0, 0)
    index = root / ".codex/session_index.jsonl"
    index.write_text(json.dumps(dict(id=session, thread_name="Current")) + "\n")
    assert read(999, "", 0, 0, "⠏ Current | release | repo") == {}
    indexed = read(999, "", 0, 0, "⠏ Current | repo")
    assert indexed.get("model") == "resumed" and indexed["file"] == str(resumed)
    with index.open("a") as out:
        out.write(json.dumps(dict(id="11111111-1234-4234-8234-123456789abc", thread_name="Current")) + "\n")
    assert read(101, "", 0, 0, "⠏ Current | repo") == {}
    print(json.dumps([first, second, gone, ambiguous, denied, unspecified, resume]))
`);
    const [first, second, gone, ambiguous, denied, unspecified, resume] = data;
    assert.equal(first.model, "main");
    assert.equal(first.tokens, 1234);
    assert.deepEqual(first.made, { path: "/tmp/linked", branch: "feature/example" });
    assert.equal(first.compactions, 1);
    assert.equal(second.compactions, 0);
    assert.equal(first.size, 200000);
    assert.equal(first.limits.primary.used_percent, 23);
    assert.equal(first.limitsAt, 1767225600);
    assert.equal(second.tokens, 2345);
    assert.ok(second.at > first.at);
    assert.deepEqual(gone, {});
    assert.deepEqual(ambiguous, {});
    assert.equal(denied, 77);
    assert.deepEqual(unspecified, {});
    assert.equal(resume.model, "resumed");
  });

  test("Codex waits for the matching RPC reply and keeps account data out of limit results", () => {
    const result = probe(supplier.CODEX_LIMITS, String.raw`
    stub = root / "codex"
    stub.write_text("#!" + sys.executable + "\n" + """
import json, sys
assert sys.argv[1] == "app-server"
for line in sys.stdin:
    msg = json.loads(line)
    method = msg["method"]
    if method == "initialize":
        value = {"userAgent":"fixture"}
    elif method == "initialized":
        continue
    elif method == "account/rateLimits/read":
        value = {"accountId":"private","rateLimits":{"limitId":"codex","primary":{"usedPercent":31,"windowDurationMins":300,"resetsAt":1767243600}}}
    elif method == "account/read":
        assert msg["params"]["refreshToken"] is False
        value = {"account":{"email":"example@example.org","type":"chatgpt"}}
    else:
        raise ValueError(method)
    print(json.dumps({"method":"unrelated","params":{}}), flush=True)
    print(json.dumps({"id":99,"result":{}}), flush=True)
    print(json.dumps({"id":msg["id"],"result":value}), flush=True)
""")
    stub.chmod(0o700)
    limits = read()
    account = read("account/read")
    stub.write_text("#!/bin/sh\nexit 1\n")
    failed = run()
    stub.unlink()
    missing = run()
    print(json.dumps([limits, failed.returncode, account, missing.returncode]))
`);
    assert.equal(result[0].rateLimits.primary.usedPercent, 31);
    assert.ok(!JSON.stringify(result[0]).includes("private"));
    assert.equal(result[1], 70);
    assert.equal(result[3], 127);
    assert.deepEqual(result[2], { email: "example@example.org" });
  });
}
