// Whether Claude Code still writes what the herdr status bar reads for its usage labels; README, "herdr app".
// Usage: node tests/herdr-app/usage-check.mjs [--home DIR] [--no-usage] [--timeout SECONDS]

import { spawnSync } from "node:child_process";
import { closeSync, existsSync, openSync, readFileSync, readSync, readdirSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import process from "node:process";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { stubModules } from "./herdr-stub.mjs";

stubModules("__usageCheck");
const here = dirname(fileURLToPath(import.meta.url));
const bar = await import(pathToFileURL(resolve(here, "../../herdr-app/.config/herdr-app/mods/status-bar/main.js")).href);

const parsed = (text) => {
  try {
    const r = JSON.parse(text);
    return r && typeof r === "object" ? r : null;
  } catch {
    return null;
  }
};

const alive = (pid) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return e.code === "EPERM";
  }
};

function liveSession(home) {
  const dir = join(home, ".claude", "sessions");
  if (!existsSync(dir)) return null;
  let newest = null;
  for (const name of readdirSync(dir)) {
    const pid = Number(name.replace(/\.json$/, ""));
    if (!name.endsWith(".json") || !Number.isInteger(pid) || pid <= 0 || !alive(pid)) continue;
    const at = statSync(join(dir, name)).mtimeMs;
    const data = parsed(readFileSync(join(dir, name), "utf8"));
    if (data && (!newest || at > newest.at)) newest = { at, data };
  }
  return newest?.data ?? null;
}

function transcriptOf(home, session) {
  const projects = join(home, ".claude", "projects");
  const named = bar.transcriptPath(projects, session);
  if (existsSync(named)) return named;
  const r = spawnSync("find", bar.transcriptSearch(projects, session), { encoding: "utf8" });
  if (r.error) throw new Error(`find could not start (${r.error.code})`);
  return bar.transcriptFound(r.status, r.stdout, r.stderr);
}

function tail(path, bytes) {
  const size = statSync(path).size;
  const n = Math.min(bytes, size);
  const buf = Buffer.alloc(n);
  const fd = openSync(path, "r");
  try {
    readSync(fd, buf, 0, n, size - n);
  } finally {
    closeSync(fd);
  }
  return buf.toString("utf8");
}

function checkTranscript(path, say) {
  const size = statSync(path).size;
  let text = "";
  for (const bytes of bar.TAILS) {
    text = tail(path, bytes);
    if (bar.lastTurn(text) || size <= bytes) break;
  }
  const { reply, place } = bar.lastRecords(text);
  say("transcript: a reply of the session itself", reply !== null);
  if (reply) {
    const m = reply.message;
    say("reply: isSidechain", typeof reply.isSidechain === "boolean");
    say("reply: message.model", m.model.startsWith("claude-"));
    say("reply: message.model is in the bar's window table", !bar.contextWindow(m.model, false).guessed);
    for (const key of bar.TOKENS) say(`reply: message.usage.${key}`, Number.isFinite(m.usage[key]));
  }
  say("record: cwd", typeof place?.cwd === "string");
  say("record: gitBranch", typeof place?.gitBranch === "string");
  const lines = readFileSync(path, "utf8").split("\n");
  const ready = bar.toolOutputs(lines.filter((l) => l.includes(bar.READY)).join("\n")).flatMap((out) => out.split("\n")).filter((l) => l.startsWith(bar.READY));
  say("worktree: the bar reads mise run worktree-new's last ready line in a tool result", ready.length ? bar.readyIn(ready.at(-1)) !== null : null);
  const marks = lines.filter((l) => parsed(l)?.type === "system" && parsed(l).subtype === "compact_boundary");
  if (!marks.length) {
    say("compaction: compactMetadata", null);
    return;
  }
  say("compaction: the bar's grep finds every compact_boundary", marks.every((l) => l.includes(bar.COMPACTION)));
  const c = bar.compactionsIn(lines.filter((l) => l.includes(bar.COMPACTION)).join("\n"));
  say("compaction: compactMetadata.trigger", c && c.trigger !== null);
  say("compaction: compactMetadata.preTokens", c && c.pre !== null);
  say("compaction: compactMetadata.postTokens", c && c.post !== null);
}

function checkUsage(home, timeout, say) {
  const r = spawnSync("claude", bar.USAGE_ARGS, { cwd: home, encoding: "utf8", timeout, stdio: ["ignore", "pipe", "pipe"], maxBuffer: 8 * 1024 * 1024 });
  if (r.error) {
    say(`/usage: claude ran (${r.error.code === "ETIMEDOUT" ? "timed out" : "could not start"})`, false);
    return;
  }
  const report = bar.usageReport(r.stdout);
  if (!report && r.status !== 0) {
    say(`/usage: claude ran (${r.status === null ? r.signal : `exit ${r.status}`})`, false);
    return;
  }
  say("/usage: usage_report.rate_limits.limits", bar.limitsIn(r.stdout) !== null);
  const raw = report?.rate_limits?.limits;
  if (!Array.isArray(raw)) return;
  const kept = raw.map(bar.limitOf);
  say("/usage: every limit's kind is one the bar knows", raw.every((l) => Object.hasOwn(bar.KINDS, l?.kind)));
  say("/usage: limits[].percent", kept.every((l) => !l || l.percent !== null));
  say("/usage: limits[].resets_at", raw.every((l, i) => !kept[i] || l.resets_at == null || kept[i].resetsAt !== null));
  say("/usage: limits[].severity", kept.every((l) => !l || l.severity !== null));
  const scoped = raw.filter((l) => l?.kind === "weekly_scoped");
  say("/usage: weekly_scoped scope.model.display_name", scoped.length ? scoped.every((l) => bar.limitOf(l) !== null) : null);
  const extra = report.rate_limits.extra_usage;
  say("/usage: extra_usage.is_enabled", typeof extra?.is_enabled === "boolean");
  const on = extra?.is_enabled === true;
  const field = (key, ok) => say(`/usage: extra_usage.${key}`, on ? extra[key] === null || ok(extra[key]) : null);
  field("monthly_limit", Number.isFinite);
  field("used_credits", Number.isFinite);
  field("currency", (v) => typeof v === "string");
}

function main() {
  const { values } = parseArgs({ options: { home: { type: "string" }, "no-usage": { type: "boolean" }, timeout: { type: "string" } } });
  const home = values.home ?? homedir();
  const timeout = values.timeout ? Number(values.timeout) * 1000 : bar.USAGE_TIMEOUT;
  const failed = [];
  const say = (name, ok) => {
    console.log(`${ok === null ? "not seen" : ok ? "pass" : "FAIL"}  ${name}`);
    if (ok === false) failed.push(name);
  };
  const session = liveSession(home);
  if (!session) {
    console.error("no live Claude Code session under ~/.claude/sessions");
    return 2;
  }
  say("sessions/<pid>.json: sessionId", bar.SESSION_ID.test(session.sessionId ?? ""));
  say("sessions/<pid>.json: cwd", typeof session.cwd === "string");
  let path = null, why = "";
  try {
    if (!failed.length) path = transcriptOf(home, session);
  } catch (e) {
    why = ` (${e.message})`;
  }
  say(`transcript: under projects/${why}`, path !== null);
  if (path) checkTranscript(path, say);
  if (!values["no-usage"]) checkUsage(home, timeout, say);
  return failed.length ? 1 : 0;
}

process.exitCode = main();
