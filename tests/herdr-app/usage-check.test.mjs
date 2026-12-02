// Tests for usage-check.mjs, in a throwaway home with a stand-in claude.

import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";

const CHECK = join(dirname(fileURLToPath(import.meta.url)), "usage-check.mjs");
const SID = "0b5c3a52-1f2e-4d6a-9c1b-7e8f9a0b1c2d";
const SECRET = "words-of-the-session";

const reply = (usage = {}, more = {}) => {
  const u = { input_tokens: 1, cache_creation_input_tokens: 2, cache_read_input_tokens: 3, ...usage };
  return {
    type: "assistant", isSidechain: false, cwd: "/w/dotfiles", gitBranch: "main",
    message: { model: "claude-opus-5-5", content: SECRET, usage: Object.fromEntries(Object.entries(u).filter(([, v]) => v !== null)) }, ...more,
  };
};
const MADE = (content) => ({ type: "user", isSidechain: false, message: { role: "user", content: [{ type: "tool_result", tool_use_id: "toolu_1", content }] } });
const COMPACT = { type: "system", subtype: "compact_boundary", isSidechain: false, compactMetadata: { trigger: "auto", preTokens: 390000, postTokens: 18000 } };
const WEEKLY = [
  { kind: "weekly_all", percent: 31, resets_at: "2027-01-15T08:00:00.032307+00:00", severity: "normal" },
  { kind: "weekly_scoped", percent: 0, resets_at: "2027-01-15T08:00:00+00:00", severity: "normal", scope: { model: { display_name: "Fable" } } },
];
const report = (limits = WEEKLY, extra = { is_enabled: false, monthly_limit: null, used_credits: null, currency: null }) => ({ type: "assistant", usage_report: { rate_limits: { limits, extra_usage: extra } } });

function place(t) {
  const root = mkdtempSync(join(tmpdir(), "usage-check-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const home = join(root, "home"), bin = join(root, "bin"), project = join(home, ".claude", "projects", "-w-dotfiles");
  for (const dir of [join(home, ".claude", "sessions"), project, bin]) mkdirSync(dir, { recursive: true });
  const at = {
    root, home, bin, project,
    session: (data, pid = process.pid) => writeFileSync(join(home, ".claude", "sessions", `${pid}.json`), JSON.stringify(data)),
    transcript: (lines, folder = project) => {
      mkdirSync(folder, { recursive: true });
      writeFileSync(join(folder, `${SID}.jsonl`), lines.map((l) => (typeof l === "string" ? l : JSON.stringify(l))).join("\n") + "\n");
    },
    claude: (out, exit = 0) => {
      writeFileSync(join(root, "usage.jsonl"), out);
      writeFileSync(join(bin, "claude"), `#!/bin/sh\necho "$@" > '${root}/argv'\npwd > '${root}/cwd'\ncat '${root}/usage.jsonl'\nexit ${exit}\n`);
      chmodSync(join(bin, "claude"), 0o755);
    },
    run: (...more) => {
      const env = typeof more.at(-1) === "object" ? more.pop() : {};
      const r = spawnSync(process.execPath, [CHECK, "--home", home, ...more], { encoding: "utf8", env: { PATH: `${bin}:/usr/bin:/bin`, HOME: home, ...env } });
      assert.ok(!(r.stdout + r.stderr).includes(SECRET), "no transcript text");
      assert.ok(!(r.stdout + r.stderr).includes("/w/dotfiles"), "no folder");
      return { code: r.status, lines: r.stdout.split("\n").filter(Boolean), stderr: r.stderr };
    },
  };
  at.session({ pid: process.pid, sessionId: SID, cwd: "/w/dotfiles" });
  at.transcript([MADE("✓ worktree ready: /w/.worktrees/feat/x  (branch feat/x, base main)\n"), COMPACT, reply()]);
  at.claude(`${JSON.stringify({ type: "system" })}\n${JSON.stringify(report())}\n`);
  return at;
}

test("every field found passes, extra usage's amounts not seen while it is off; claude runs as the bar runs it, in the home folder", (t) => {
  const at = place(t);
  const { code, lines, stderr } = at.run();
  assert.equal(code, 0, `${lines.join("\n")}\n${stderr}`);
  assert.deepEqual(lines.filter((l) => !l.startsWith("pass  ")), ["not seen  /usage: extra_usage.monthly_limit", "not seen  /usage: extra_usage.used_credits", "not seen  /usage: extra_usage.currency"]);
  for (const name of ["reply: message.usage.cache_read_input_tokens", "reply: message.model is in the bar's window table", "compaction: the bar's grep finds every compact_boundary", "compaction: compactMetadata.postTokens", "/usage: weekly_scoped scope.model.display_name", "/usage: limits[].severity"]) {
    assert.ok(lines.includes(`pass  ${name}`), name);
  }
  assert.deepEqual(readFileSync(join(at.root, "argv"), "utf8").trim().split(" "), ["-p", "/usage", "--output-format", "stream-json", "--verbose", "--no-session-persistence", "--setting-sources", "user", "--strict-mcp-config", "--settings", '{"disableAllHooks":true}']);
  assert.equal(readFileSync(join(at.root, "cwd"), "utf8").trim(), at.home);
});

test("a field gone fails and names it; no compaction is not seen; --no-usage runs no claude", (t) => {
  const at = place(t);
  at.transcript([reply({ cache_read_input_tokens: null })]);
  const { code, lines } = at.run("--no-usage");
  assert.equal(code, 1);
  assert.ok(lines.includes("FAIL  reply: message.usage.cache_read_input_tokens"), lines.join("\n"));
  assert.ok(lines.includes("not seen  compaction: compactMetadata"));
  assert.ok(!lines.some((l) => l.includes("/usage")), "no claude run");
});

test("the reply the bar reads is the session's own: a sub-agent's newer one that lacks a field fails nothing", (t) => {
  const at = place(t);
  at.transcript([reply(), reply({ cache_read_input_tokens: null }, { isSidechain: true })]);
  const { code, lines } = at.run("--no-usage");
  assert.equal(code, 0, lines.join("\n"));
});

test("a model the bar's window table does not know fails", (t) => {
  const at = place(t);
  const mystery = reply();
  mystery.message.model = "claude-mystery-9";
  at.transcript([mystery]);
  assert.ok(at.run("--no-usage").lines.includes("FAIL  reply: message.model is in the bar's window table"));
});

test("a compaction the bar's grep would miss fails", (t) => {
  const at = place(t);
  at.transcript([JSON.stringify(COMPACT).replace('"subtype":"compact_boundary"', '"subtype": "compact_boundary"'), reply()]);
  const { code, lines } = at.run("--no-usage");
  assert.equal(code, 1);
  assert.ok(lines.includes("FAIL  compaction: the bar's grep finds every compact_boundary"), lines.join("\n"));
});

test("a new limit kind, a model's week without its name, no report fail; extra usage on is checked field by field", (t) => {
  const at = place(t);
  at.claude(JSON.stringify(report([{ kind: "monthly", percent: 1, resets_at: null, severity: "normal" }, { ...WEEKLY[1], scope: { model: {} } }])) + "\n");
  let lines = at.run().lines;
  assert.ok(lines.includes("FAIL  /usage: every limit's kind is one the bar knows"), lines.join("\n"));
  assert.ok(lines.includes("FAIL  /usage: weekly_scoped scope.model.display_name"));
  at.claude(JSON.stringify(report(WEEKLY, { is_enabled: true, monthly_limit: 50, used_credits: 4.2, currency: 7 })) + "\n");
  lines = at.run().lines;
  assert.deepEqual(lines.filter((l) => l.includes("extra_usage")), ["pass  /usage: extra_usage.is_enabled", "pass  /usage: extra_usage.monthly_limit", "pass  /usage: extra_usage.used_credits", "FAIL  /usage: extra_usage.currency"]);
  at.claude(JSON.stringify(report(WEEKLY, { is_enabled: true, currency: "USD" })) + "\n");
  lines = at.run().lines;
  assert.deepEqual(lines.filter((l) => l.includes("extra_usage")), ["pass  /usage: extra_usage.is_enabled", "FAIL  /usage: extra_usage.monthly_limit", "FAIL  /usage: extra_usage.used_credits", "pass  /usage: extra_usage.currency"], "fields gone");
  at.claude(JSON.stringify({ type: "assistant" }) + "\n");
  const none = at.run();
  assert.equal(none.code, 1);
  assert.ok(none.lines.includes("FAIL  /usage: usage_report.rate_limits.limits"));
});

test("a claude that fails without a report, cannot start or times out is one line saying which, the first with its exit code, and nothing else", (t) => {
  const at = place(t);
  at.claude("API Error: 529 overloaded\n", 3);
  let r = at.run();
  assert.equal(r.code, 1);
  assert.deepEqual(r.lines.filter((l) => l.includes("/usage")), ["FAIL  /usage: claude ran (exit 3)"]);
  unlinkSync(join(at.bin, "claude"));
  r = at.run();
  assert.deepEqual(r.lines.filter((l) => l.includes("/usage")), ["FAIL  /usage: claude ran (could not start)"]);
  writeFileSync(join(at.bin, "claude"), "#!/bin/sh\nexec sleep 5\n");
  chmodSync(join(at.bin, "claude"), 0o755);
  r = at.run("--timeout", "0.2");
  assert.deepEqual(r.lines.filter((l) => l.includes("/usage")), ["FAIL  /usage: claude ran (timed out)"]);
});

test("a session file without its folder fails it and the transcript, and nothing else", (t) => {
  const at = place(t);
  at.session({ pid: process.pid, sessionId: SID });
  const { code, lines, stderr } = at.run();
  assert.equal(code, 1);
  assert.deepEqual(lines.filter((l) => !l.startsWith("pass  ") && !l.startsWith("not seen  ")), ["FAIL  sessions/<pid>.json: cwd", "FAIL  transcript: under projects/"]);
  assert.equal(stderr, "");
});

test("the transcript is found by its session alone where it is not under the folder's name", (t) => {
  const at = place(t);
  unlinkSync(join(at.project, `${SID}.jsonl`));
  at.transcript([reply()], join(at.home, ".claude", "projects", "-w-cut"));
  const { code, lines } = at.run("--no-usage");
  assert.equal(code, 0, lines.join("\n"));
  assert.ok(lines.includes("pass  transcript: under projects/"));
});

test("a find that fails while it looks for a moved transcript fails the transcript, naming its exit code and first line", (t) => {
  const at = place(t);
  unlinkSync(join(at.project, `${SID}.jsonl`));
  at.transcript([reply()], join(at.home, ".claude", "projects", "-w-cut"));
  writeFileSync(join(at.bin, "find"), "#!/bin/sh\necho \"find: '-x': Permission denied\" >&2\necho more >&2\nexit 1\n");
  chmodSync(join(at.bin, "find"), 0o755);
  const { code, lines } = at.run("--no-usage");
  assert.equal(code, 1);
  assert.deepEqual(lines.filter((l) => !l.startsWith("pass  ") && !l.startsWith("not seen  ")), ["FAIL  transcript: under projects/ (find failed with 1: find: '-x': Permission denied)"]);
});

test("mise run worktree-new's last ready line in a tool result passes, a grep -n hit or a Read quoting it after it counts not, a last one the bar cannot read fails, none or a quoted one alone is not seen", (t) => {
  const at = place(t);
  const name = "worktree: the bar reads mise run worktree-new's last ready line in a tool result";
  const said = (...contents) => {
    at.transcript([...contents.map(MADE), reply()]);
    return at.run("--no-usage").lines.find((l) => l.endsWith(name));
  };
  const real = "✓ worktree ready: /w/.worktrees/feat/x  (branch feat/x, base main)\n";
  const grep = "mise/.config/mise/tasks/worktree-new:56:echo \"✓ worktree ready: $wt  (branch ${type}/${slug}, base ${base})\"\n";
  const read = "    56→echo \"✓ worktree ready: $wt  (branch ${type}/${slug}, base ${base})\"\n";
  assert.equal(said(real), `pass  ${name}`);
  assert.equal(said(`Preparing worktree (new branch 'feat/x')\n${real}`), `pass  ${name}`, "after other output lines");
  assert.equal(said(real, grep, read), `pass  ${name}`, "quoted after the real one");
  assert.equal(said("✓ worktree ready: /w/.worktrees/feat/x (branch feat/x)\n"), `FAIL  ${name}`);
  assert.equal(said(real, "✓ worktree ready: /w/.worktrees/feat/y (branch feat/y)\n"), `FAIL  ${name}`, "the last one changed");
  assert.equal(said("done\n"), `not seen  ${name}`);
  assert.equal(said(grep, read), `not seen  ${name}`, "quoted alone");
});

test("a find that cannot start while it looks for a moved transcript fails the transcript, saying so", (t) => {
  const at = place(t);
  unlinkSync(join(at.project, `${SID}.jsonl`));
  at.transcript([reply()], join(at.home, ".claude", "projects", "-w-cut"));
  writeFileSync(join(at.bin, "find"), "#!/bin/sh\nexit 0\n");
  chmodSync(join(at.bin, "find"), 0o644);
  const { code, lines } = at.run("--no-usage", { PATH: at.bin });
  assert.equal(code, 1);
  assert.deepEqual(lines.filter((l) => !l.startsWith("pass  ") && !l.startsWith("not seen  ")), ["FAIL  transcript: under projects/ (find could not start (EACCES))"]);
});

test("no live session: exit 2", (t) => {
  const at = place(t);
  unlinkSync(join(at.home, ".claude", "sessions", `${process.pid}.json`));
  at.session({ pid: 999999999, sessionId: SID, cwd: "/w/dotfiles" }, 999999999);
  assert.equal(at.run().code, 2);
});
