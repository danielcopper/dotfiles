import { View, div, svg, image } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { spaces, agents, theme, run, window, keys, focused, terminals, machines, exec, hc, home, readTextFile, appHome, checking, notify, openOverlay, closeOverlay, props, settings, shared, setShared } from "herdr";

// ---- compare: the same in tab-bar/main.js, side-bar/main.js, status-bar/main.js, upstream-watch/main.js and pane-header/main.js ----
// herdr's file as it was when copied (its base) beside what was made from
// it: says when herdr's file is no longer that base; README, "herdr app",
// says how to port.

// Module code runs once per source version, shared by every copy.
const compared = new Set();

function compareAtStart(cx, what) {
  if (compared.has(what.base) || checking()) return;
  compared.add(what.base);
  cx.spawn(() => compareWithHerdr(what));
}

// FNV-1a: herdr's file has no version of its own, so its text stands for one.
function digest(text) {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193) >>> 0;
  return h.toString(16).padStart(8, "0");
}

// `shipped`: herdr's file, `base`: the base kept of it, both relative to
// appHome(); `name` calls herdr's file in the notices, `ours` what was made
// from it, `by` the mod in the log. Paths shown are relative to herdr's top
// folder (mods/, layouts/), a base inside `ours` to `ours`. `say` gets each
// notice with what it is about ("herdr" or "base") and that one's version.
// It returns whether both files were read.
async function compareWithHerdr({ by, name, shipped, base, ours, say = (notice) => notify(notice) }) {
  const top = `${shipped.split("/")[0]}/`;
  const shown = (path) => (path.startsWith(top) ? path.slice(top.length) : path);
  const read = async (path) => {
    try {
      return await readTextFile(`${appHome()}/${path}`);
    } catch (e) {
      console.warn(`${by}: cannot compare with herdr's ${name}: ${shown(path)}: ${e?.message ?? e}`);
      return undefined;
    }
  };
  const [now, kept] = await Promise.all([read(shipped), read(base)]);
  const where = `${top}${shown(shipped).split("/")[0]}`;
  const without = base.startsWith(`${ours}/`) ? base.slice(ours.length + 1) : shown(base);
  if (now === null) say({ title: `herdr has no ${name} at ${where} any more`, body: `Check the copy (${ours}): README, "herdr app".`, level: "warning" }, "herdr", "gone");
  if (kept === null) say({ title: `The copy of herdr's ${name} (${ours}) has lost its base`, body: `Without ${without} it cannot compare itself with herdr's ${name}: README, "herdr app".`, level: "warning" }, "base", "missing");
  if (typeof now === "string" && typeof kept === "string" && now !== kept) {
    say({ title: `herdr changed its ${name}`, body: `Port the change to the copy (${ours}): README, "herdr app".`, level: "warning" }, "herdr", digest(now));
  }
  return typeof now === "string" && typeof kept === "string";
}
// ---- end compare ----

// ---- usage: the same in side-bar/main.js and status-bar/main.js ----
// What a terminal's usage.* labels say: its provider, model, context,
// compactions, worktree and limits. README, "herdr app", holds the label
// contract.

const whole = (v) => (/^\d+$/.test(v ?? "") ? Number(v) : null);

export function readUsage(labels) {
  const at = (key) => labels?.[key] || null;
  const provider = at("usage.provider");
  if (!provider) return null;
  const percent = whole(at("usage.context.percent"));
  const limits = (at("usage.limits") ?? "").split(",").filter(Boolean).map((id) => {
    const of = (key) => at(`usage.limit.${id}.${key}`);
    return {
      id, name: of("name") ?? id, kind: of("kind") === "amount" ? "amount" : "percent", percent: whole(of("percent")), resetsAt: whole(of("resets_at")),
      window: whole(of("window")), scope: of("scope"), severity: of("severity"), amount: of("amount"),
    };
  });
  const compactions = whole(at("usage.compactions"));
  return {
    provider,
    model: at("usage.model"),
    context: percent === null ? null : { percent, tokens: whole(at("usage.context.tokens")), size: whole(at("usage.context.size")), guessed: at("usage.context.guessed") === "1" },
    compactions: compactions ? { count: compactions, trigger: at("usage.compaction.trigger"), pre: whole(at("usage.compaction.pre")), post: whole(at("usage.compaction.post")) } : null,
    worktree: at("usage.worktree"),
    at: whole(at("usage.at")) ?? 0,
    limits,
    limitsAt: whole(at("usage.limits.at")),
    extra: at("usage.extra"),
  };
}

export const usageLevel = (percent) => (percent >= 80 ? "blocked" : percent >= 50 ? "working" : "done");

export const tokenCount = (n) => (n >= 1e6 ? `${Math.round(n / 1e5) / 10}m` : `${Math.round(n / 1000)}k`);

export function usageByTerminal() {
  return new Map(terminals().filter((t) => t.program?.agent).map((t) => [t.address, readUsage(t.labels)]).filter(([, u]) => u));
}
// ---- end usage ----

// ---- read: the same in side-bar/main.js, status-bar/main.js and file-popup/main.js ----
// The folder may be a repo you do not trust: README, "herdr app", says what
// these rule out.
const READ = ["--no-optional-locks", "--no-lazy-fetch", "-c", "core.fsmonitor=false", "-c", "core.untrackedCache=false", "-c", "safe.bareRepository=explicit"];
// ---- end read ----

// ---- git: the same in status-bar/main.js and file-popup/main.js ----
const FILTERS = ["config", "--show-scope", "--includes", "--get-regexp", "^filter\\..*\\.(clean|smudge|process)$"];

const gitFailed = (name, r) => Object.assign(new Error(r.stderr.trim().split("\n")[0] || `git ${name} failed with ${r.code}`), { exit: r.code });

async function revParse(cwd, on, args, noGit, timeout) {
  // git's messages follow the locale; LC_ALL=C keeps "not a git repository" English.
  const r = await exec("env", ["LC_ALL=C", "git", ...READ, "rev-parse", ...args], timeout === undefined ? { cwd, on } : { cwd, on, timeout });
  if (r.code === 0) return r.stdout.trim();
  if (r.code === 128 && r.stderr.includes("not a git repository")) return null;
  // env's 127: no git on that machine.
  if (r.code === 127 && noGit !== undefined) return noGit;
  throw gitFailed("rev-parse", r);
}

async function repoFilter(cwd, on) {
  const r = await exec("git", [...READ, ...FILTERS], { cwd, on });
  if (r.code === 1) return null;
  if (r.code !== 0) return { why: "config", said: gitFailed("config", r).message };
  return r.stdout.split("\n").filter(Boolean).some((line) => !["system", "global"].includes(line.split("\t")[0])) ? { why: "filter" } : null;
}
// ---- end git ----

// ---- supply: status-bar/main.js alone ----
// claude-resume's label is not read: it is not tied to the Claude Code that runs.

const SUPPLY_EVERY = 5000, RESTING_EVERY = 60000;
const REMOTE_EVERY = 10000, REMOTE_TIMEOUT = 10000;
const BACKOFF = [30, 60, 120, 300];
const LIMITS_EVERY = 180, LIMITS_LEAST = 60;
// readTextFile stops at 1 MiB, so a transcript's end is read with dd.
export const TAILS = [256 * 1024, 512 * 1024, 1024 * 1024, 2 * 1024 * 1024];
export const SESSION_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
export const COMPACTION = '"subtype":"compact_boundary"';
// The line `mise run worktree-new` ends with: `✓ worktree ready: <path>  (branch <branch>, base <base>)`.
export const READY = "✓ worktree ready: ";
// Line start and absolute path skip a grep hit or a Read quoting the echo; the bounds stop backtracking on crafted output.
const READY_LINE = /^✓ worktree ready: (\/[^\n]{0,1023}?) {2}\(branch ([^,()\n]{1,255}), base /gm;
export const TOKENS = ["input_tokens", "cache_creation_input_tokens", "cache_read_input_tokens"];
export const USAGE_ARGS = ["-p", "/usage", "--output-format", "stream-json", "--verbose", "--no-session-persistence", "--setting-sources", "user", "--strict-mcp-config", "--settings", '{"disableAllHooks":true}'];
export const USAGE_TIMEOUT = 60000;
const MILLION = 1000000, WINDOW = 200000;
const CONTEXT_KEYS = ["usage.model", "usage.context.percent", "usage.context.tokens", "usage.context.size", "usage.context.guessed", "usage.worktree", "usage.compactions", "usage.compaction.trigger", "usage.compaction.pre", "usage.compaction.post"];
const isLimitKey = (key) => ["usage.limits", "usage.limits.at", "usage.extra"].includes(key) || key.startsWith("usage.limit.");

const POLL_LINES = 6;
export const POLL = String.raw`command -v hc >/dev/null || { echo "hc: not found on PATH" >&2; exit 127; }
one() {
  { e=$({ o=$("$@"); c=$?; printf '%s %s\n' "$c" "$(printf '%s' "$o" | tr -d '\n')" >&3; } 2>&1 | sed -n 1p); } 3>&1
  printf '%s\n' "$e"
}
while [ "$#" -ge 4 ]; do
  one hc get "$1" --json
  if [ -n "$2" ]; then one cat -- "$HOME/.claude/sessions/$2.json"; else printf '\n\n'; fi
  z=; [ -z "$3" ] || z=$(stat -c '%s %i' -- "$3" 2>/dev/null)
  printf '%s\n' "$z"
  d=; [ -z "$4" ] || { [ -d "$4" ] && d=1 || d=0; }
  printf '%s\n' "$d"
  shift 4
done`;
// grep up to a byte, so a later read from that byte counts nothing twice.
export const PINNED_GREP = 'head -c "$1" -- "$2" | grep -F -- "$3"';

// A single Codex process can hold both the main rollout and those of its subagents.
export const CODEX_SESSION = String.raw`import datetime, json, os, re, signal, sys
from pathlib import Path

signal.alarm(8)
proc = Path("/proc")
max_line = 2 * 1024 * 1024
pid, previous, inode, offset = sys.argv[1:5]
title = sys.argv[5] if len(sys.argv) > 5 else ""
home = Path(os.environ.get("CODEX_HOME") or Path.home() / ".codex")
if not pid.isdecimal():
    sys.exit(1)
root = proc / pid
denied = False
children = set()
for task in (root / "task").glob("*/children"):
    try:
        children.update(task.read_text().split())
    except PermissionError:
        denied = True
    except (FileNotFoundError, ProcessLookupError):
        pass

def mapping(value):
    return value if isinstance(value, dict) else {}

def record(line):
    try:
        obj = json.loads(line)
        if isinstance(obj, dict) and isinstance(obj.get("payload"), dict):
            return obj["type"], obj["payload"], obj.get("timestamp")
    except (ValueError, KeyError, RecursionError):
        pass
    return None, {}, None

def main_rollout(path, session=None):
    with open(path, "rb") as f:
        kind, meta, _ = record(f.readline(max_line))
    if kind != "session_meta" or meta.get("parent_thread_id"):
        return False
    source = meta.get("source")
    if session is None:
        return source in ("cli", "vscode")
    user = source in ("cli", "vscode") or (source == "exec" and meta.get("thread_source") == "user")
    return user and session in (meta.get("id"), meta.get("session_id"))

def indexed():
    if not title:
        return set()
    names = {}
    try:
        with (home / "session_index.jsonl").open("rb") as index:
            for line in index:
                try:
                    row = mapping(json.loads(line))
                except (ValueError, RecursionError):
                    continue
                key, name = row.get("id"), row.get("thread_name")
                if isinstance(key, str) and isinstance(name, str):
                    names[key] = name
    except FileNotFoundError:
        return set()
    visible = re.sub(r"^[\u2800-\u28ff✓✗●◉✔✘]\s+", "", title)
    thread = visible.rsplit(" | ", 1)[0]
    return {key for key, name in names.items() if name and name in (visible, thread)}

def resumed():
    matches = indexed()
    if matches:
        if len(matches) == 1:
            yield from named(matches.pop())
        return

    if (root / "comm").read_text().strip() != "codex":
        return
    args = (root / "cmdline").read_bytes().split(b"\0", 3)
    if len(args) < 3 or args[1] != b"resume":
        return
    yield from named(os.fsdecode(args[2]))

def named(session):
    if not re.fullmatch(${JSON.stringify(SESSION_ID.source)}, session):
        return
    for path in (home / "sessions").glob(f"????/??/??/rollout-*-{session}.jsonl"):
        if main_rollout(path, session):
            yield str(path)

def rollouts():
    global denied
    for process in [root, *(proc / c for c in children if c.isdecimal())]:
        try:
            if (process / "comm").read_text().strip() != "codex":
                continue
            for fd in (process / "fd").iterdir():
                try:
                    path = os.readlink(fd)
                    if "/sessions/" not in path or not Path(path).match("rollout-*.jsonl"):
                        continue
                    if main_rollout(path):
                        yield path
                except PermissionError:
                    denied = True
                except (FileNotFoundError, ProcessLookupError):
                    continue
        except PermissionError:
            denied = True
        except (FileNotFoundError, ProcessLookupError):
            continue

ready = re.compile(${JSON.stringify(READY_LINE.source)}, re.M)
def worktrees(output):
    for item in output if isinstance(output, list) else [output]:
        text = item.get("text") if isinstance(item, dict) else item
        if not isinstance(text, str) or "worktree ready:" not in text:
            continue
        try:
            wrapper = json.loads(text)
            if isinstance(wrapper, dict):
                text = wrapper.get("output")
        except (ValueError, RecursionError):
            pass
        if isinstance(text, str):
            for path, branch in ready.findall(text):
                yield dict(path=path, branch=branch)

def scan(path):
    with open(path, "rb") as f:
        st = os.fstat(f.fileno())
        reset = path != previous or str(st.st_ino) != inode or not offset.isdecimal() or int(offset) > st.st_size
        at = 0 if reset else int(offset)
        f.seek(at)
        result = dict(file=path, inode=str(st.st_ino), reset=reset, compactions=0)
        while f.tell() < st.st_size:
            line = f.readline(max_line)
            if not line.endswith(b"\n"):
                while line and not line.endswith(b"\n"):
                    line = f.readline(max_line)
                if not line:
                    break
                at = f.tell()
                continue
            at = f.tell()
            if not any(k in line for k in (b'session_meta', b'turn_context', b'token_count', b'compacted', b'worktree ready:')):
                continue
            kind, p, stamp = record(line)
            if kind == "session_meta":
                result["cwd"] = p.get("cwd")
                result["branch"] = mapping(p.get("git")).get("branch")
            elif kind == "turn_context":
                for field in ("cwd", "model"):
                    if isinstance(p.get(field), str):
                        result[field] = p[field]
            elif kind == "compacted":
                result["compactions"] += 1
            elif kind == "response_item" and p.get("type") in ("function_call_output", "custom_tool_call_output"):
                for made in worktrees(p.get("output")):
                    result["made"] = made
            elif kind == "event_msg" and p.get("type") == "token_count":
                info = mapping(p.get("info"))
                tokens = mapping(info.get("last_token_usage")).get("total_tokens")
                size = info.get("model_context_window")
                if isinstance(tokens, int) and tokens >= 0 and isinstance(size, int) and size > 0:
                    result.update(tokens=tokens, size=size)
                limits = p.get("rate_limits")
                if isinstance(limits, dict) and limits.get("limit_id") in (None, "codex") and isinstance(stamp, str):
                    try:
                        when = datetime.datetime.fromisoformat(stamp.replace("Z", "+00:00"))
                        result.update(limits=limits, limitsAt=int(when.timestamp()))
                    except (ValueError, OverflowError):
                        pass
        return dict(result, at=at)

files = set(rollouts())
if not files:
    try:
        files = set(resumed())
    except PermissionError:
        denied = True
    except (FileNotFoundError, ProcessLookupError):
        pass
if not files and denied:
    sys.exit(77)
try:
    print(json.dumps(scan(files.pop()) if len(files) == 1 else {}))
except PermissionError:
    sys.exit(77)
except FileNotFoundError:
    print("{}")`;

export const CODEX_LIMITS = String.raw`import json, os, signal, subprocess, sys

def timeout(*_):
    raise TimeoutError()

def request(method, params, number=None):
    msg = dict(method=method, params=params)
    if number is not None:
        msg["id"] = number
    server.stdin.write(json.dumps(msg) + "\n")
    server.stdin.flush()
    if number is None:
        return
    for line in server.stdout:
        reply = json.loads(line)
        if reply.get("id") == number and "method" not in reply:
            return reply["result"]
    raise EOFError()

os.chdir(os.path.expanduser("~"))
signal.signal(signal.SIGALRM, timeout)
try:
    server = subprocess.Popen(["codex", "app-server", "--listen", "stdio://"], stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, text=True)
except FileNotFoundError:
    sys.exit(127)
except PermissionError:
    sys.exit(77)
try:
    signal.alarm(40)
    request("initialize", {"clientInfo": {"name": "herdr", "title": "herdr", "version": "1.0"}}, 1)
    request("initialized", {})
    if sys.argv[1:] == ["account/read"]:
        account = request("account/read", {"refreshToken": False}, 2)
        print(json.dumps({"email": (account.get("account") or {}).get("email")}))
    else:
        result = request("account/rateLimits/read", {}, 2)
        limits = (result.get("rateLimitsByLimitId") or {}).get("codex") or result.get("rateLimits")
        print(json.dumps({"rateLimits": limits}))
except TimeoutError:
    sys.exit(124)
except (EOFError, KeyError, ValueError, TypeError, AttributeError, OSError):
    sys.exit(70)
finally:
    signal.alarm(0)
    try:
        server.stdin.close()
        server.wait(timeout=2)
    except (BrokenPipeError, subprocess.TimeoutExpired):
        server.kill()
        server.wait()`;

function checkCodex(code) {
  if (code !== 0) throw new Error(({ 70: "RPC failed", 77: "permission denied", 124: "timed out", 127: "CLI not found" })[code] ?? `exit ${code}`);
}

export function codexLimits(snapshot) {
  if ((snapshot?.limitId ?? snapshot?.limit_id ?? "codex") !== "codex") return null;
  const limits = [];
  for (const [slot, id] of [["primary", "session"], ["secondary", "weekly_all"]]) {
    const item = snapshot?.[slot];
    const percent = item?.usedPercent ?? item?.used_percent;
    const minutes = item?.windowDurationMins ?? item?.window_minutes;
    const resets = item?.resetsAt ?? item?.resets_at;
    if (!Number.isFinite(percent) || percent < 0 || !Number.isSafeInteger(minutes) || minutes <= 0) continue;
    const name = minutes === 10080 ? "wk" : minutes % 60 === 0 ? `${minutes / 60}h` : `${minutes}m`;
    limits.push({ id, name, window: minutes * 60, percent: Math.round(percent), resetsAt: Number.isSafeInteger(resets) ? resets : null });
  }
  const credits = snapshot?.credits;
  const extra = credits?.unlimited ? "unlimited" : credits?.balance != null ? `${credits.balance} credits left` : null;
  return limits.length ? { limits, extra } : null;
}

async function readCodex(view, address, site, pid, title) {
  const known = view.codex.get(address);
  const r = await execAt(site, "python3", ["-Ic", CODEX_SESSION, String(pid), known?.file ?? "", String(known?.inode ?? ""), String(known?.at ?? ""), ...(title ? [title] : [])]);
  checkCodex(r.code);
  const delta = parsed(r.stdout);
  if (!delta) throw new Error(`rollout reader failed (exit ${r.code})`);
  if (!delta.file) {
    view.codex.delete(address);
    return null;
  }
  const prior = delta.reset ? null : known;
  const state = { ...prior, ...delta, compactions: (prior?.compactions ?? 0) + (delta.compactions ?? 0) };
  view.codex.set(address, state);
  return { ...state, compactions: state.compactions ? { count: state.compactions, pre: null, post: null } : null };
}

export const suppliedBy = (t) => Boolean(t.program?.agent) && ["claude", "codex"].includes(t.program.key);

export const machineOf = (address) => {
  const at = String(address).indexOf("/");
  return at < 0 ? null : String(address).slice(0, at);
};

const idOn = (address) => String(address).slice(String(address).indexOf("/") + 1);

const parsed = (text) => {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
};

const firstLine = (e) => String(e?.message ?? e).split("\n")[0];

function modelParts(id) {
  const bare = String(id ?? "").replace(/\[1m\]$/, "").replace(/-\d{8}$/, "");
  if (!bare.startsWith("claude-")) return null;
  const parts = bare.slice(7).split("-");
  const family = parts.find((p) => /^[a-z]+$/.test(p));
  const version = parts.filter((p) => /^\d+$/.test(p));
  return family ? { family, version } : null;
}

export function modelName(id) {
  const m = modelParts(id);
  return m ? [m.family[0].toUpperCase() + m.family.slice(1), m.version.join(".")].filter(Boolean).join(" ") : String(id ?? "");
}

// Claude Code's windows as model-config.md lists them. The transcript names
// no window: a context past 200k shows the window is the larger one.
export function contextWindow(id, noMillion, tokens = 0) {
  const m = modelParts(id);
  const known = Boolean(m) && ["fable", "opus", "sonnet", "haiku"].includes(m.family);
  const v = known ? Number(m.version[0] ?? 0) + Number(m.version[1] ?? 0) / 10 : 0;
  const million = /\[1m\]$/.test(String(id)) || (known && (m.family === "fable" || (m.family === "sonnet" && v >= 5) || (m.family === "haiku" && v >= 5.5) || (m.family === "opus" && v >= 4.7)));
  const size = million && !noMillion ? MILLION : WINDOW;
  if (size === WINDOW && tokens > WINDOW) return { size: MILLION, guessed: true };
  return { size, guessed: !known && !/\[1m\]$/.test(String(id)) };
}

export function lastRecords(text) {
  const lines = text.split("\n");
  let reply = null, place = null;
  for (let i = lines.length - 1; i >= 0 && !(reply && place); i--) {
    const r = lines[i] ? parsed(lines[i]) : null;
    if (!r || typeof r !== "object" || r.isSidechain) continue;
    if (!place && typeof r.cwd === "string") place = r;
    const m = r.message;
    if (!reply && r.type === "assistant" && !r.isApiErrorMessage && m?.usage && typeof m.model === "string" && m.model !== "<synthetic>") reply = r;
  }
  return { reply, place };
}

export const lastTurn = (text) => turnOf(lastRecords(text));

function turnOf({ reply, place }) {
  if (!reply) return null;
  const u = reply.message.usage;
  return {
    model: reply.message.model,
    tokens: TOKENS.reduce((sum, key) => sum + (Number.isFinite(u[key]) ? u[key] : 0), 0),
    cwd: place?.cwd ?? null,
    branch: typeof place?.gitBranch === "string" && place.gitBranch ? place.gitBranch : null,
  };
}

export function compactionsIn(text) {
  const found = text.split("\n").map(parsed).filter((r) => r?.type === "system" && r.subtype === "compact_boundary" && !r.isSidechain);
  if (!found.length) return null;
  const m = found.at(-1).compactMetadata ?? {};
  const n = (v) => (Number.isFinite(v) ? Math.round(v) : null);
  return { count: found.length, trigger: typeof m.trigger === "string" ? m.trigger : null, pre: n(m.preTokens), post: n(m.postTokens) };
}

export function toolOutputs(text) {
  const out = [];
  for (const r of text.split("\n").map(parsed)) {
    if (r?.type !== "user" || !Array.isArray(r.message?.content)) continue;
    for (const part of r.message.content) {
      if (part?.type !== "tool_result") continue;
      out.push(typeof part.content === "string" ? part.content : Array.isArray(part.content) ? part.content.map((c) => (typeof c?.text === "string" ? c.text : "")).join("\n") : "");
    }
  }
  return out;
}

export function readyIn(output) {
  let made = null;
  for (const m of output.matchAll(READY_LINE)) made = { path: m[1], branch: m[2] };
  return made;
}

export const madeWorktree = (text) => toolOutputs(text).map(readyIn).filter(Boolean).at(-1) ?? null;

// The lines grep -F would print.
const linesWith = (text, pattern) => text.split("\n").filter((l) => l.includes(pattern)).join("\n");

export function utf8Bytes(text) {
  let n = 0;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    const pair = c >= 0xd800 && c < 0xdc00 && i + 1 < text.length && text.charCodeAt(i + 1) >= 0xdc00 && text.charCodeAt(i + 1) < 0xe000;
    if (pair) i++;
    n += c < 0x80 ? 1 : c < 0x800 ? 2 : pair ? 4 : 3;
  }
  return n;
}

export const wholeLines = (text) => text.slice(0, text.lastIndexOf("\n") + 1);

export const KINDS = { session: ["5h", 5 * 3600], weekly_all: ["wk", 7 * 86400], weekly_scoped: ["wk", 7 * 86400] };

export function usageReport(stdout) {
  return stdout.split("\n").map(parsed).find((r) => r?.type === "assistant" && r.usage_report)?.usage_report ?? null;
}

export function limitOf(l) {
  if (!KINDS[l?.kind]) return null;
  const [name, window] = KINDS[l.kind];
  const model = l.scope?.model?.display_name;
  const scope = l.kind === "weekly_scoped" && typeof model === "string" && model ? model : null;
  if (l.kind === "weekly_scoped" && !scope) return null;
  const resets = Date.parse(l.resets_at ?? "");
  return {
    id: scope ? `weekly_${scope.toLowerCase().replace(/[^a-z0-9]+/g, "_")}` : l.kind,
    name: scope ? `${name} ${scope}` : name, window, scope,
    percent: Number.isFinite(l.percent) ? Math.round(l.percent) : null,
    resetsAt: Number.isFinite(resets) ? Math.floor(resets / 1000) : null,
    severity: typeof l.severity === "string" ? l.severity : null,
  };
}

export function extraOf(extra) {
  if (!extra) return null;
  if (!extra.is_enabled) return "off";
  return extra.monthly_limit != null ? `${extra.used_credits ?? 0} of ${extra.monthly_limit}${extra.currency ? ` ${extra.currency}` : ""}` : "on";
}

export function limitsIn(stdout) {
  const report = usageReport(stdout);
  const list = report?.rate_limits?.limits;
  if (!Array.isArray(list)) return null;
  const limits = list.map(limitOf).filter(Boolean);
  const order = (l) => (l.id === "session" ? 0 : l.id === "weekly_all" ? 1 : 2);
  limits.sort((a, b) => order(a) - order(b));
  return { limits, extra: extraOf(report.rate_limits.extra_usage) };
}

export function limitLabels(read, at) {
  const out = { "usage.limits": read.limits.map((l) => l.id).join(","), "usage.limits.at": String(at), "usage.extra": read.extra ?? "" };
  for (const l of read.limits) {
    const key = (k) => `usage.limit.${l.id}.${k}`;
    Object.assign(out, {
      [key("name")]: l.name, [key("kind")]: "percent", [key("percent")]: l.percent === null ? "" : String(l.percent),
      [key("resets_at")]: l.resetsAt === null ? "" : String(l.resetsAt), [key("window")]: String(l.window), [key("scope")]: l.scope ?? "", [key("severity")]: l.severity ?? "",
    });
  }
  return out;
}

function sessionLabels(s, provider) {
  const out = Object.fromEntries(CONTEXT_KEYS.map((k) => [k, ""]));
  out["usage.provider"] = provider;
  if (!s) return out;
  const c = s.compactions;
  return Object.assign(out, {
    "usage.model": provider === "claude" ? modelName(s.model) : s.model ?? "",
    ...(s.size && s.tokens != null ? {
      "usage.context.percent": String(Math.round((100 * s.tokens) / s.size)),
      "usage.context.tokens": String(s.tokens),
      "usage.context.size": String(s.size),
      "usage.context.guessed": s.guessed ? "1" : "",
    } : {}),
    "usage.worktree": s.worktree ?? "",
    ...(c ? { "usage.compactions": String(c.count), "usage.compaction.trigger": c.trigger ?? "", "usage.compaction.pre": c.pre === null ? "" : String(c.pre), "usage.compaction.post": c.post === null ? "" : String(c.post) } : {}),
  });
}

function startSupply(view, cx) {
  view.sessions = new Map();
  view.codex = new Map();
  view.pendingClaude = new Map();
  view.asked = new Map();
  view.pollingHere = false;
  view.noMillion = new Map();
  view.trees = new Map();
  view.supplySaid = new Set();
  view.homes = new Map();
  view.polls = new Map();
  cx.timer.every(SUPPLY_EVERY, (cx) => supply(view, cx));
}

function sayOnce(view, key, text) {
  if (view.supplySaid.has(key)) return;
  view.supplySaid.add(key);
  console.warn(`status-bar: ${text}`);
}

function supply(view, cx) {
  const supported = terminals().filter(suppliedBy);
  const here = new Set(supported.filter((t) => machineOf(t.address) === null).map((t) => t.address));
  for (const address of view.asked.keys()) if (!here.has(address)) view.asked.delete(address);
  for (const address of view.pendingClaude.keys()) if (!supported.some((t) => t.address === address && t.program.key === "claude")) view.pendingClaude.delete(address);
  for (const t of supported) {
    if (t.program.key === "claude" && t.labels?.["usage.provider"] !== "claude" && !view.pendingClaude.has(t.address)) view.pendingClaude.set(t.address, null);
  }
  const active = new Set(supported.filter((t) => t.program.key === "codex").map((t) => t.address));
  for (const address of view.codex.keys()) if (!active.has(address)) view.codex.delete(address);
  if (!window()?.visible) return;
  const ready = new Set(machines().filter((m) => m.name && m.layout === "ready").map((m) => m.name));
  const by = new Map();
  for (const t of supported) {
    const on = machineOf(t.address);
    if (on === null || ready.has(on)) by.set(on, [...(by.get(on) ?? []), t]);
  }
  for (const [on, list] of by) {
    if (on !== null) pollMachine(view, cx, on, list);
    else {
      pollHere(view, cx, list);
      askLimits(view, cx, null, list);
    }
  }
}

const due = (asked, t, now) => !asked || asked.provider !== t.program.key || asked.status !== (t.status ?? null) || t.status === "working" || now - asked.at >= RESTING_EVERY - SUPPLY_EVERY / 2;

function pollHere(view, cx, list) {
  if (view.pollingHere) return;
  const now = Date.now();
  const ask = list.filter((t) => due(view.asked.get(t.address), t, now));
  if (!ask.length) return;
  for (const t of ask) view.asked.set(t.address, { at: now, provider: t.program.key, status: t.status ?? null });
  view.pollingHere = true;
  cx.spawn(async () => {
    try {
      await pollSite(view, { on: null, home: null }, ask);
      view.supplySaid.delete("here");
    } catch (e) {
      sayOnce(view, "here", `cannot read ${ask.some((t) => t.program.key === "codex") ? "agent" : "Claude Code's"} sessions on this computer: ${firstLine(e)}`);
    } finally {
      view.pollingHere = false;
    }
  });
}

async function pollSite(view, site, list) {
  const given = list.map((t) => {
    if (t.program.key === "codex") return ["", "", view.codex.get(t.address)?.made?.path ?? ""];
    const k = view.sessions.get(t.address);
    return [k?.pid ?? "", k?.file ?? "", k?.read?.made?.path ?? ""];
  });
  const r = await execAt(site, "sh", ["-c", POLL, "sh", ...list.flatMap((t, i) => [idOn(t.address), String(given[i][0]), given[i][1], given[i][2]])]);
  const polled = polledFrom(r, list.length);
  for (const [i, t] of list.entries()) await supplyOne(view, t, { ...site, polled: { ...polled[i], dirPath: given[i][2] } });
}

async function supplyOne(view, { address, program }, site) {
  const provider = program.key;
  let s = null;
  try {
    s = await readSession(view, address, site, provider);
    view.supplySaid.delete(`read ${address}`);
  } catch (e) {
    if (e?.unreached) throw e;
    sayOnce(view, `read ${address}`, `cannot read ${provider === "codex" ? "Codex" : "Claude Code"}'s session in ${address}: ${firstLine(e)}`);
  }
  if (s === undefined) return;
  if (provider === "claude" && view.pendingClaude.has(address)) {
    const pending = view.pendingClaude.get(address);
    view.pendingClaude.delete(address);
    if (pending) await writeLabels(view, address, pending, provider);
  }
  let limits = newestLimits(address, provider);
  const fallback = provider === "codex" && codexLimits(s?.limits);
  if (fallback && s.limitsAt > (whole(limits["usage.limits.at"]) ?? 0)) limits = limitLabels(fallback, s.limitsAt);
  await writeLabels(view, address, { ...sessionLabels(s, provider), ...limits }, provider);
}

function pollMachine(view, cx, on, list) {
  if (!view.polls.has(on)) view.polls.set(on, { at: -Infinity, busy: false, failures: 0, until: 0 });
  const p = view.polls.get(on);
  const now = Date.now();
  if (p.busy || now < p.until || now - p.at < REMOTE_EVERY - SUPPLY_EVERY / 2) return;
  p.busy = true;
  p.at = now;
  cx.spawn(async () => {
    try {
      await pollSite(view, { on, home: await homeOn(view, on) }, list);
      p.failures = 0;
      p.until = 0;
      view.supplySaid.delete(`machine ${on}`);
      // Only after a poll that worked: a machine that cannot be reached is said once, by its poll.
      askLimits(view, cx, on, list);
    } catch (e) {
      p.until = Date.now() + BACKOFF[Math.min(p.failures, BACKOFF.length - 1)] * 1000;
      p.failures++;
      sayOnce(view, `machine ${on}`, `cannot read ${list.some((t) => t.program.key === "codex") ? "agent" : "Claude Code's"} sessions on ${on}: ${firstLine(e)}`);
    } finally {
      p.busy = false;
    }
  });
}

export function polledFrom(r, n) {
  if (r.code !== 0) throw new Error(`the poll exited with ${r.code}${r.stderr.trim() ? `: ${firstLine(r.stderr.trim())}` : ""}`);
  const lines = r.stdout.split("\n");
  if (lines.length !== POLL_LINES * n + 1 || lines[POLL_LINES * n] !== "") throw new Error(`the poll gave ${lines.length - 1} lines for ${n} terminals`);
  const ran = (out, stderr) => {
    const cut = out.indexOf(" ");
    return { code: Number(out.slice(0, cut)), stdout: out.slice(cut + 1), stderr };
  };
  return Array.from({ length: n }, (_, i) => {
    const [got, gotErr, session, sessionErr, stat, dir] = lines.slice(POLL_LINES * i, POLL_LINES * i + POLL_LINES);
    return { got: ran(got, gotErr), session: session === "" ? null : ran(session, sessionErr), stat: stat || null, dir: dir === "" ? null : dir === "1" };
  });
}

async function homeOn(view, on) {
  if (!view.homes.has(on)) {
    const r = await execOn(on, "printenv", ["HOME"]);
    const home = r.code === 0 ? r.stdout.trim() : "";
    if (!home.startsWith("/")) throw new Error(`printenv HOME gave no folder (exit ${r.code})`);
    view.homes.set(on, home);
  }
  return view.homes.get(on);
}

// exec rejects when the machine cannot be reached: that fails the machine's poll, not one session.
const unreached = (e) => Object.assign(new Error(firstLine(e)), { unreached: true });

async function execOn(on, command, args) {
  try {
    return await exec(command, args, { on, timeout: REMOTE_TIMEOUT });
  } catch (e) {
    throw unreached(e);
  }
}

const execAt = (site, command, args) => (site.on === null ? exec(command, args) : execOn(site.on, command, args));

const readableAt = async (site, path) => (site.on === null ? (await readTextFile(path)) !== null : (await execOn(site.on, "cat", ["--", path])).code === 0);

async function gitDirAt(site, cwd) {
  if (site.on === null) return revParse(cwd, null, ["--absolute-git-dir"], null);
  try {
    return await revParse(cwd, site.on, ["--absolute-git-dir"], null, REMOTE_TIMEOUT);
  } catch (e) {
    throw e.exit === undefined ? unreached(e) : e;
  }
}

const homeOf = (site) => (site.on === null ? home() : site.home);

function newestLimits(address, provider) {
  const all = terminals().filter((t) => suppliedBy(t) && t.program.key === provider && t.labels?.["usage.provider"] === provider && machineOf(t.address) === machineOf(address));
  const readAt = (t) => whole(t?.labels?.["usage.limits.at"]);
  const newest = all.reduce((a, t) => ((readAt(t) ?? -1) > (readAt(a) ?? -1) ? t : a), null);
  if (!newest || readAt(newest) === null) return {};
  return Object.fromEntries(Object.entries(newest.labels).filter(([k]) => isLimitKey(k)));
}

async function writeLabels(view, address, want, provider) {
  const terminal = terminals().find((t) => t.address === address);
  if (!terminal || terminal.program?.key !== provider) return;
  const have = terminal.labels ?? {};
  const switching = have["usage.provider"] !== provider;
  if (switching && !want["usage.provider"]) want = { ...sessionLabels(null, provider), ...want };
  const limits = switching || Object.keys(want).some(isLimitKey);
  const gone = limits ? Object.keys(have).filter((k) => isLimitKey(k) && !(k in want)) : [];
  const changes = [...Object.entries(want), ...gone.map((k) => [k, ""])].filter(([k, v]) => (have[k] ?? "") !== v).map(([k, v]) => `${k}=${v}`);
  if (!changes.length) return;
  let failed = null;
  try {
    const r = await hc(["label", address, ...changes, `usage.at=${Math.floor(Date.now() / 1000)}`]);
    if (r.code !== 0) failed = `failed with ${r.code}${r.stderr.trim() ? `: ${firstLine(r.stderr.trim())}` : ""}`;
  } catch (e) {
    failed = `failed: ${firstLine(e)}`;
  }
  if (failed) sayOnce(view, `label ${address}`, `hc label ${address} ${failed}`);
  else view.supplySaid.delete(`label ${address}`);
}

async function readSession(view, address, site, provider) {
  const polled = site.polled;
  const got = polled.got;
  const g = got.code === 0 ? parsed(got.stdout) : null;
  if (!g || typeof g !== "object") throw new Error(`hc get ${address} ${got.code === 0 ? "gave no JSON" : `failed with ${got.code}${got.stderr.trim() ? `: ${firstLine(got.stderr.trim())}` : ""}`}`);
  const fg = g.foreground;
  if (provider === "codex") {
    const pid = fg?.pid ?? g.pid;
    const title = g.title || terminals().find((t) => t.address === address)?.title;
    if (!Number.isInteger(pid) || pid <= 0) return null;
    const read = await readCodex(view, address, site, pid, title);
    return withWorktree(view, address, site, read, "Codex");
  }
  // On macOS the foreground's name is Claude's version; argv[0] is still "claude".
  if (!(fg?.name === "claude" || /(^|\/)claude$/.test(fg?.argv?.[0] ?? ""))) return undefined;
  if (!Number.isInteger(fg.pid)) throw new Error(`hc get ${address} names no pid for Claude Code`);
  const pid = fg.pid;
  const known = view.sessions.get(address);
  const same = known?.pid === pid;
  const session = same ? sessionIn(polled.session, pid) : await sessionOf(pid, site);
  const kept = same && polled.stat !== null && known.session === session.sessionId && known.cwd === session.cwd;
  const file = kept ? known.file : await transcriptOf(session, site);
  if (!file) return null;
  const stat = file === known?.file && polled.stat ? { code: 0, stdout: polled.stat } : await execAt(site, "stat", ["-c", "%s %i", "--", file]);
  if (stat.code !== 0) throw new Error(`stat failed with ${stat.code}`);
  const [size, inode] = stat.stdout.trim().split(" ").map(Number);
  const fresh = !known || known.file !== file || known.inode !== inode;
  const now = await followTranscript(view, site, pid, file, size, inode, fresh ? null : known);
  view.sessions.set(address, { ...now, pid, session: session.sessionId, cwd: session.cwd });
  return withWorktree(view, address, site, now.read, "Claude Code");
}

async function withWorktree(view, address, site, read, name) {
  if (!read) return null;
  let worktree = null;
  try {
    worktree = (await linkedWorktree(view, site, read.cwd)) ? read.branch : null;
    view.supplySaid.delete(`worktree ${address}`);
  } catch (e) {
    if (e?.unreached) throw e;
    sayOnce(view, `worktree ${address}`, `cannot tell whether ${name}'s session in ${address} works in a linked worktree: ${firstLine(e)}`);
  }
  const made = read.made;
  if (worktree === null && made && (await dirThere(site, made.path))) worktree = made.branch;
  return { ...read, worktree };
}

async function dirThere(site, path) {
  if (site.polled.dirPath === path && site.polled.dir !== null) return site.polled.dir;
  return (await execAt(site, "test", ["-d", path])).code === 0;
}

async function followTranscript(view, site, pid, file, size, inode, known) {
  if (known && size === known.size) return known;
  if (!known || size < known.at || size - known.at > TAILS.at(-1)) return { file, inode, size, ...(await tailOn(view, site, pid, file, size)) };
  const r = await execAt(site, "tail", ["-c", `+${known.at + 1}`, "--", file]);
  if (r.code !== 0) throw new Error(`tail failed with ${r.code}`);
  const lines = wholeLines(r.stdout);
  const at = known.at + utf8Bytes(lines);
  const found = lastRecords(lines);
  const marks = compactionsIn(linesWith(lines, COMPACTION));
  const state = {
    reply: found.reply ?? known.reply, place: found.place ?? known.place,
    compactions: marks ? { ...marks, count: marks.count + (known.compactions?.count ?? 0) } : known.compactions,
    made: madeWorktree(linesWith(lines, READY)) ?? known.made,
  };
  return { ...known, size, at, ...state, read: await summary(view, site, pid, state) };
}

async function tailOn(view, site, pid, file, size) {
  let at = 0, records = null;
  for (const bytes of TAILS) {
    const start = Math.max(0, size - bytes);
    const r = await execAt(site, "dd", [`if=${file}`, "iflag=skip_bytes,count_bytes", `skip=${start}`, `count=${size - start}`, "bs=1M", "status=none"]);
    if (r.code !== 0) throw new Error(`dd failed with ${r.code}`);
    const lines = wholeLines(r.stdout);
    // Counted back from the end: a start inside a character decodes to other bytes.
    at = size - utf8Bytes(r.stdout.slice(lines.length));
    records = lastRecords(lines);
    if (records.reply || start === 0) break;
  }
  const pinned = (pattern) => execAt(site, "sh", ["-c", PINNED_GREP, "sh", String(at), file, pattern]);
  const marks = await pinned(COMPACTION);
  const ready = await pinned(READY);
  const state = { ...records, compactions: marks.code === 0 ? compactionsIn(marks.stdout) : null, made: ready.code === 0 ? madeWorktree(ready.stdout) : null };
  return { at, ...state, read: await summary(view, site, pid, state) };
}

async function summary(view, site, pid, state) {
  const turn = turnOf(state);
  if (!turn) return null;
  const key = JSON.stringify([site.on, pid]);
  if (!view.noMillion.has(key)) view.noMillion.set(key, (await execAt(site, "grep", ["-qzx", "CLAUDE_CODE_DISABLE_1M_CONTEXT=1", `/proc/${pid}/environ`])).code === 0);
  return { ...turn, ...contextWindow(turn.model, view.noMillion.get(key), turn.tokens), compactions: state.compactions, made: state.made };
}

async function sessionOf(pid, site) {
  const path = `${homeOf(site)}/.claude/sessions/${pid}.json`;
  return sessionIn(site.on === null ? { code: 0, stdout: await readTextFile(path), stderr: "" } : await execOn(site.on, "cat", ["--", path]), pid);
}

function sessionIn(read, pid) {
  if (read.code !== 0 || read.stdout === null) throw new Error(`no ~/.claude/sessions/${pid}.json${read.stderr.trim() ? `: ${firstLine(read.stderr.trim())}` : ""}`);
  const s = parsed(read.stdout);
  if (!SESSION_ID.test(s?.sessionId ?? "") || typeof s.cwd !== "string") throw new Error(`~/.claude/sessions/${pid}.json holds no session id and folder`);
  return s;
}

export const transcriptPath = (projects, session) => `${projects}/${session.cwd.replace(/[^A-Za-z0-9]/g, "-")}/${session.sessionId}.jsonl`;

export const transcriptSearch = (projects, session) => [projects, "-mindepth", "2", "-maxdepth", "2", "-type", "f", "-name", `${session.sessionId}.jsonl`];

export function transcriptFound(code, stdout, stderr) {
  if (code !== 0) throw new Error(`find failed with ${code}${stderr.trim() ? `: ${firstLine(stderr.trim())}` : ""}`);
  const found = stdout.split("\n").filter(Boolean);
  return found.length === 1 ? found[0] : null;
}

async function transcriptOf(session, site) {
  const projects = `${homeOf(site)}/.claude/projects`;
  const file = transcriptPath(projects, session);
  if ((await execAt(site, "test", ["-f", file])).code === 0) return file;
  const r = await execAt(site, "find", transcriptSearch(projects, session));
  return transcriptFound(r.code, r.stdout, r.stderr);
}

async function linkedWorktree(view, site, cwd) {
  if (!cwd) return false;
  const key = JSON.stringify([site.on, cwd]);
  if (!view.trees.has(key)) {
    const dir = await gitDirAt(site, cwd);
    view.trees.set(key, dir !== null && (await readableAt(site, `${dir}/commondir`)));
  }
  return view.trees.get(key);
}

// All copies of the bar share each machine's refresh interval.
const limitsStarted = new Map(), limitsTried = new Map();

function askLimits(view, cx, on, list) {
  for (const provider of new Set(list.map((t) => t.program.key))) askProvider(view, cx, on, provider);
}

function askProvider(view, cx, on, provider) {
  const id = JSON.stringify([on, provider]);
  const now = Date.now();
  const running = limitsStarted.get(id) ?? null;
  if ((running !== null && now - running < USAGE_TIMEOUT + 5000) || now - (limitsTried.get(id) ?? 0) < view.limitsEvery * 1000) return;
  const started = now;
  limitsStarted.set(id, now);
  limitsTried.set(id, now);
  const where = on === null ? "" : ` on ${on}`;
  cx.spawn(async () => {
    let read = null, failure = null;
    try {
      const options = on === null ? { cwd: home(), timeout: USAGE_TIMEOUT } : { on, timeout: USAGE_TIMEOUT };
      if (provider === "codex") {
        const r = await exec("python3", ["-Ic", CODEX_LIMITS], options);
        checkCodex(r.code);
        read = codexLimits(parsed(r.stdout)?.rateLimits);
        if (!read) throw new Error(`exit ${r.code}, no rate limits`);
      } else {
        const r = await exec("claude", USAGE_ARGS, options);
        read = limitsIn(r.stdout);
        if (!read) throw new Error(`exit ${r.code}${r.stderr.trim() ? `: ${r.stderr.trim()}` : ", no usage report"}`);
      }
    } catch (e) {
      failure = e;
    }
    if (limitsStarted.get(id) !== started) return;
    limitsStarted.set(id, null);
    const key = `limits ${id}`;
    if (!read) {
      sayOnce(view, key, `${provider === "codex" ? "codex app-server" : "claude -p /usage"}${where} failed: ${firstLine(failure)}`);
      return;
    }
    view.supplySaid.delete(key);
    const want = limitLabels(read, Math.floor(Date.now() / 1000));
    for (const t of terminals().filter((t) => suppliedBy(t) && t.program.key === provider && machineOf(t.address) === on)) {
      if (provider === "claude" && view.pendingClaude.has(t.address)) view.pendingClaude.set(t.address, want);
      else await writeLabels(view, t.address, want, provider);
    }
  });
}
// ---- end supply ----

// ---- bar: status-bar/main.js alone ----
// README, "herdr app", says what the bar adds to herdr's.

const BAR_SETTINGS = "status-bar/settings.json";
const GIT_EVERY = 10000;
const LOGO = 13;
const MINI = 36;
// GeistMono's glyphs are 0.6 em wide; 0.65 leaves room where the text falls back to the UI font.
const GLYPH = 0.65 * 11;
// The card's parts at a fixed height each, so the bar knows how high it is before it opens.
const CARD = { padX: 14, padY: 12, gap: 8, tabs: 22, head: 18, row: 16, note: 14, rule: 1, label: 78, kv: 110, bar: 150, percent: 34, reset: Math.ceil("6d 23h · Wed 23:59".length * GLYPH), above: 6 };
CARD.w = 2 * CARD.padX + CARD.label + CARD.bar + CARD.percent + CARD.reset + 3 * CARD.gap;
const CARD_KEY = "status-bar.card";
const CARD_OVER = "status-bar.card-over";
// The time to move the pointer from a zone to its card.
const CARD_GRACE = 300;
const PROVIDERS = { claude: "Claude", codex: "Codex", antigravity: "Antigravity", openrouter: "OpenRouter" };
const ICONS = new Set(["claude", "codex", "antigravity"]);
const providerName = (key) => PROVIDERS[key] ?? key;
const providerOrder = (a, b) => {
  const known = Object.keys(PROVIDERS);
  const at = (k) => (known.includes(k) ? known.indexOf(k) : known.length);
  return at(a) - at(b) || a.localeCompare(b);
};

function startBar(view, cx) {
  view.limitsEvery = LIMITS_EVERY;
  view.gitKey = null;
  view.gits = new Map();
  view.asking = new Set();
  view.gitSaid = new Set();
  view.provider = null;
  view.minute = Math.floor(Date.now() / 60000);
  view.accounts = {};
  if (checking()) return;
  if (props()?.card) {
    if (props().git) return;
    view.tab = props().provider ?? null;
    askAccounts(view, cx);
    cx.timer.every(30000, (cx) => {
      if (window()?.visible) cx.notify();
    });
    return;
  }
  // Overlay ids start again with each herdr-app run; shared values outlive it.
  setShared(CARD_KEY, null);
  setShared(CARD_OVER, null);
  compareAtStart(cx, { by: "status-bar", name: "workspace-status mod", shipped: "mods/workspace-status/main.js", base: "mods/status-bar/upstream/main.js", ours: "mods/status-bar" });
  cx.spawn(async (cx) => {
    view.limitsEvery = await readBarSettings();
    cx.notify();
  });
  cx.timer.every(GIT_EVERY, (cx) => tick(view, cx));
  startSupply(view, cx);
}

const accountSaid = new Set();

function askAccounts(view, cx) {
  const on = props().machine ?? null;
  const providers = providersNow(usageByTerminal(), on);
  if (providers.has("codex")) cx.spawn(async (cx) => {
    const key = JSON.stringify(["codex", on]);
    try {
      const r = await exec("python3", ["-Ic", CODEX_LIMITS, "account/read"], on === null ? { cwd: home(), timeout: USAGE_TIMEOUT } : { on, timeout: USAGE_TIMEOUT });
      checkCodex(r.code);
      const account = parsed(r.stdout);
      if (!account) throw new Error("invalid account reply");
      view.accounts = { ...view.accounts, codex: account.email };
      accountSaid.delete(key);
      cx.notify();
    } catch (e) {
      if (!accountSaid.has(key)) console.warn(`status-bar: codex account/read${on === null ? "" : ` on ${on}`} failed: ${firstLine(e)}`);
      accountSaid.add(key);
    }
  });
  if (!providers.has("claude")) return;
  cx.spawn(async (cx) => {
    let account = null;
    try {
      const r = await exec("claude", ["auth", "status"], on === null ? { cwd: home(), timeout: 10000 } : { on, timeout: 10000 });
      if (r.code !== 0 && !r.stdout.trim()) throw new Error(`exit ${r.code}${r.stderr.trim() ? `: ${r.stderr.trim()}` : ""}`);
      const status = JSON.parse(r.stdout);
      account = status?.email || status?.authMethod || null;
    } catch (e) {
      if (!accountSaid.has(on)) console.warn(`status-bar: claude auth status${on === null ? "" : ` on ${on}`} failed: ${firstLine(e)}`);
      accountSaid.add(on);
    }
    view.accounts = { ...view.accounts, claude: account };
    cx.notify();
  });
}

export function parseBarSettings(text) {
  if (text === null) return { value: {}, problem: null };
  let v;
  try {
    v = JSON.parse(text);
  } catch (e) {
    return { problem: `not valid JSON (${firstLine(e)})` };
  }
  if (!v || typeof v !== "object" || Array.isArray(v)) return { problem: "not a JSON object" };
  const unknown = Object.keys(v).filter((k) => k !== "limits_every");
  if (unknown.length) return { problem: `unknown key ${unknown.map((k) => `"${k}"`).join(", ")}` };
  if (v.limits_every !== undefined && !(Number.isInteger(v.limits_every) && v.limits_every >= LIMITS_LEAST)) return { problem: `"limits_every" is not a whole number of seconds, ${LIMITS_LEAST} or more` };
  return { value: v, problem: null };
}

let barSaid = false;

async function readBarSettings() {
  const path = `${appHome()}/${BAR_SETTINGS}`;
  let read;
  try {
    read = parseBarSettings(await readTextFile(path));
  } catch (e) {
    read = { problem: `cannot be read (${firstLine(e)})` };
  }
  if (!read.problem) return read.value.limits_every ?? LIMITS_EVERY;
  if (!barSaid) {
    barSaid = true;
    notify({ title: "Status bar: settings unusable", body: `${path}: ${read.problem}. Until it is fixed and the status bar starts again, Claude's limits are asked for every ${LIMITS_EVERY} s.`, level: "error" });
  }
  return LIMITS_EVERY;
}

// Mod timers keep running while the window is not seen; then they ask nothing.
function tick(view, cx) {
  if (!window()?.visible) return;
  lookAtGit(view, cx, view.gitKey);
  const minute = Math.floor(Date.now() / 60000);
  if (minute === view.minute) return;
  view.minute = minute;
  if (view.limitsShown) cx.notify();
}

function focusedPlace() {
  const f = focused();
  if (!f?.terminal || !f.cwd) return null;
  return JSON.stringify([spaces().find((s) => s.id === f.space)?.machine ?? null, f.cwd]);
}

function seeGit(view, cx) {
  const key = focusedPlace();
  const moved = key !== view.gitKey;
  view.gitKey = key;
  if (!key || !window()?.visible) return;
  const known = view.gits.get(key);
  if (moved || !known || Date.now() - known.at >= GIT_EVERY) lookAtGit(view, cx, key);
}

function lookAtGit(view, cx, key) {
  if (!key || view.asking.has(key)) return;
  view.asking.add(key);
  cx.spawn(async (cx) => {
    const [on, cwd] = JSON.parse(key);
    const was = view.gits.get(key);
    let info = null, problem = null;
    try {
      info = await readGit(on, cwd);
      if (info?.unread?.why === "config") problem = `failed in its filter check: ${info.unread.said}`;
    } catch (e) {
      problem = `failed: ${firstLine(e)}`;
    }
    if (problem && !view.gitSaid.has(key)) console.warn(`status-bar: git in ${cwd}${on ? ` on ${on}` : ""} ${problem}`);
    if (problem) view.gitSaid.add(key);
    view.asking.delete(key);
    view.gits.set(key, { at: Date.now(), info });
    if (key === view.gitKey && JSON.stringify(info) !== JSON.stringify(was?.info ?? null)) cx.notify();
  });
}

const git = (args, opts) => exec("git", [...READ, ...args], opts);

const noChanges = () => ({ branch: true, head: null, upstream: false, ahead: 0, behind: 0, staged: 0, modified: 0, untracked: 0, unread: null, state: null });

async function readStatus(on, cwd) {
  const status = await git(["status", "--porcelain=v2", "--branch", "--ignore-submodules=dirty"], { cwd, on });
  if (status.code !== 0) throw gitFailed("status", status);
  const g = noChanges();
  for (const line of status.stdout.split("\n")) {
    const f = line.split(" ");
    if (line.startsWith("# branch.head ")) [g.branch, g.head] = f[2] === "(detached)" ? [false, null] : [true, f[2]];
    else if (line.startsWith("# branch.upstream ")) g.upstream = true;
    else if (line.startsWith("# branch.ab ")) [g.ahead, g.behind] = [Math.abs(Number(f[2])), Math.abs(Number(f[3]))];
    else if (/^[12u] /.test(line)) {
      if (f[1][0] !== ".") g.staged++;
      if (f[1][1] !== ".") g.modified++;
    } else if (line.startsWith("? ")) g.untracked++;
  }
  return g;
}

// The branch and how far it is from its upstream, without a look at the files.
async function readBranch(on, cwd) {
  const head = await git(["symbolic-ref", "-q", "HEAD"], { cwd, on });
  if (head.code !== 0 && head.code !== 1) throw gitFailed("symbolic-ref", head);
  const g = { ...noChanges(), branch: head.code === 0, head: head.code === 0 ? head.stdout.trim().replace(/^refs\/heads\//, "") : null };
  if (!g.branch) return g;
  const ref = await git(["for-each-ref", "--format=%(upstream)", head.stdout.trim()], { cwd, on });
  const upstream = ref.code === 0 ? ref.stdout.trim() : "";
  if (!upstream) return g;
  g.upstream = true;
  const ab = await git(["rev-list", "--left-right", "--count", `HEAD...${upstream}`], { cwd, on });
  if (ab.code === 0) [g.ahead, g.behind] = ab.stdout.trim().split(/\s+/).map(Number);
  return g;
}

async function readGit(on, cwd) {
  const [kept, dir] = await Promise.all([repoFilter(cwd, on), revParse(cwd, on, ["--absolute-git-dir"])]);
  if (dir === null) return null;
  const g = await (kept ? readBranch : readStatus)(on, cwd);
  g.unread = kept;
  g.state = await gitState(dir, on);
  return g;
}

async function gitState(dir, on) {
  const names = ["MERGE_HEAD", "rebase-merge/head-name", "rebase-merge/msgnum", "rebase-merge/end", "rebase-apply/next", "rebase-apply/last", "CHERRY_PICK_HEAD", "REVERT_HEAD", "BISECT_LOG"];
  const read = await Promise.all(names.map((name) => readTextFile(`${dir}/${name}`, { on }).catch(() => null)));
  const [merge, headName, msgnum, end, next, last, pick, revert, bisect] = read.map((text) => (text === null ? null : text.trim()));
  if (merge !== null) return "MERGING";
  if (msgnum !== null && end !== null) return `REBASE ${msgnum}/${end}`;
  if (next !== null && last !== null) return `REBASE ${next}/${last}`;
  if (headName !== null || next !== null) return "REBASE";
  if (pick !== null) return "CHERRY-PICK";
  if (revert !== null) return "REVERT";
  if (bisect !== null) return "BISECT";
  return null;
}

const monoText = (el) => {
  const mono = settings()?.font_family;
  return el.text_size(11).when(typeof mono === "string", (e) => e.font_family(mono));
};

function gitParts(view, t, branch, use) {
  const worktree = use?.worktree ?? null;
  const place = worktree ? [h_flex().gap(6).items_center().when(Boolean(branch), (el) => el.child(branch)).child(div().text_color(t.dim).child("→")).child(div().id("worktree").child(worktree))] : branch ? [branch] : [];
  const g = view.gits.get(view.gitKey)?.info;
  if (!g) return place;
  const bits = [];
  if (g.state) bits.push([g.state, t.blocked]);
  if (g.unread) bits.push(["±?", t.dim]);
  else if (g.staged || g.modified || g.untracked) bits.push(["±", t.working]);
  if (g.ahead) bits.push([`↑${g.ahead}`, t.done]);
  if (g.behind) bits.push([`↓${g.behind}`, t.working]);
  if (!place.length && !bits.length) return [];
  const [on, cwd] = JSON.parse(view.gitKey);
  const snapshot = { ...g, folder: cwd.split("/").filter(Boolean).at(-1) ?? cwd, on, worktree };
  return [cardZone(view, "git-zone", h_flex().h_full().gap(16).items_center(), () => ({ props: { card: true, git: snapshot }, width: CARD.w, height: gitCardHeight(snapshot) }), "left")
    .children(place)
    .when(bits.length > 0, (el) => el.child(monoText(h_flex().id("git").gap(6).items_center()).children(bits.map(([text, color]) => div().text_color(color).child(text)))))];
}

function providerGlyph(t, key, size) {
  if (key === "codex") return fullColorIcon(key, size);
  return ICONS.has(key) ? svg(`icons/${key}.svg`).size(size).flex_none() : svg("mods/workspace-chrome/square.svg").size(size).flex_none().text_color(t.dim);
}

// The pace tick is 1 px; the box around it gives the pointer room to find its tooltip.
const TICK_BOX = 7;

function miniBar(t, percent, pace, w = MINI, tip = null) {
  const x = pace === null ? 0 : Math.min(w - 1, Math.round((pace * w) / 100));
  const half = (TICK_BOX - 1) / 2;
  return div().relative().flex_none().w(w).h(5).rounded(3).bg(t.raised)
    .when(percent !== null, (el) => el.child(div().absolute().left(0).top(0).h(5).w(`${Math.min(100, percent)}%`).rounded(3).bg(t[usageLevel(percent)])))
    .when(pace !== null, (el) => el.child(div().absolute().top(-2).h(9).w(TICK_BOX).left(x - half)
      .when(Boolean(tip), (box) => box.id(tip?.id).tooltip(tip?.text))
      .child(div().ml(half).w(1).h(9).bg(t.foreground).opacity(0.75))));
}

const spanOf = (lim) => (lim.window % 86400 === 0 ? `${lim.window / 86400}d` : `${Math.round(lim.window / 3600)}h`);

const sizeText = (ctx) => (ctx?.size == null ? null : `${tokenCount(ctx.size)}${ctx.guessed ? "?" : ""}`);

function paneParts(view, t, use) {
  if (!use) return [];
  const ctx = use.context;
  return [
    div().w(1).h(14).flex_none().bg(t.border),
    cardZone(view, "pane-usage", h_flex().h_full().gap(6).items_center(), usageCard(view, use.provider, shownMachine()), "left")
      .child(providerGlyph(t, use.provider, LOGO))
      .when(Boolean(use.model), (el) => el.child(div().text_color(t.foreground).child(use.model)))
      .when(Boolean(sizeText(ctx)), (el) => el.child(monoText(div().text_color(t.dim)).child(sizeText(ctx))))
      .when(Boolean(ctx), (el) => el.child(miniBar(t, ctx.percent, null)).child(monoText(div().text_color(t[usageLevel(ctx.percent)])).child(`${ctx.percent}%`))),
  ];
}

// Limits are the account's, and each machine has its own: any of the
// provider's terminals on that machine may say them.
function providersNow(usage, machine) {
  const by = new Map();
  for (const [address, use] of usage) {
    if (machineOf(address) !== machine) continue;
    const p = by.get(use.provider) ?? { key: use.provider, at: -1, limits: [] };
    if (use.at > p.at) p.at = use.at;
    if (use.limits.length && (p.limitsFrom === undefined || (use.limitsAt ?? use.at) > p.limitsFrom)) {
      p.limits = use.limits;
      p.limitsFrom = use.limitsAt ?? use.at;
      p.limitsAt = use.limitsAt;
      p.extra = use.extra;
    }
    by.set(use.provider, p);
  }
  return by;
}

export function ago(seconds) {
  if (seconds < 60) return "just now";
  if (seconds < 3600) return `${Math.floor(seconds / 60)} min ago`;
  if (seconds < 86400) return `${Math.floor(seconds / 3600)} h ago`;
  return `${Math.floor(seconds / 86400)} d ago`;
}

export function timeLeft(seconds) {
  if (seconds >= 86400) return `${Math.floor(seconds / 86400)}d ${Math.floor((seconds % 86400) / 3600)}h`;
  return `${Math.floor(seconds / 3600)}h ${Math.floor((seconds % 3600) / 60)}m`;
}

function limitNow(lim, now) {
  const passed = lim.resetsAt !== null && lim.resetsAt <= now;
  const percent = passed ? 0 : lim.percent;
  return { ...lim, percent, left: lim.resetsAt === null ? null : passed ? "reset" : timeLeft(lim.resetsAt - now) };
}

const hot = (p, now) => p.limits.some((lim) => (limitNow(lim, now).percent ?? 0) >= 80);

function paceOf(lim, now) {
  if (!lim.window || lim.resetsAt === null || lim.resetsAt <= now) return null;
  return Math.max(0, Math.min(100, (100 * (lim.window - (lim.resetsAt - now))) / lim.window));
}

function limitView(t, raw, now) {
  const lim = limitNow(raw, now);
  const id = `limit-${lim.id}`;
  if (lim.kind === "amount") {
    return h_flex().id(id).flex_none().gap(6).items_center().child(lim.name)
      .when(Boolean(lim.amount), (el) => el.child(monoText(div().text_color(t.muted)).child(lim.amount)));
  }
  const pace = paceOf(lim, now);
  return h_flex().id(id).flex_none().gap(6).items_center()
    .child(lim.name)
    .child(miniBar(t, lim.percent, pace, MINI, pace === null ? null : { id: `tick-${lim.id}`, text: `${Math.round(pace)}% of the ${spanOf(lim)} window has passed; a fill short of this tick is under pace` }))
    .when(lim.percent !== null, (el) => el.child(monoText(div().text_color(t[usageLevel(lim.percent)])).child(`${lim.percent}%`)))
    .when(Boolean(lim.left), (el) => el.child(monoText(div().text_color(t.dim)).child(lim.left)));
}

function shownMachine() {
  const f = focused();
  return f?.terminal ? machineOf(f.terminal) : spaces().find((s) => s.id === f?.space)?.machine ?? null;
}

function limitParts(view, t, use) {
  const machine = shownMachine();
  const providers = providersNow(view.usageNow, machine);
  if (use) view.provider = use.provider;
  if (!providers.has(view.provider)) view.provider = [...providers.values()].reduce((a, p) => (!a || p.at > a.at ? p : a), null)?.key ?? null;
  const shown = providers.get(view.provider);
  const now = Math.floor(Date.now() / 1000);
  view.limitsShown = Boolean(shown?.limits.length);
  const others = [...providers.values()].filter((p) => p.key !== view.provider);
  const heat = others.some((p) => hot(p, now));
  const limits = (shown?.limits ?? []).filter((lim) => !lim.scope).map((lim) => limitView(t, lim, now));
  const stale = shown?.limitsAt != null && now - shown.limitsAt > 2 * view.limitsEvery;
  return [
    ...(limits.length ? [cardZone(view, "limits", h_flex().flex_none().h_full().gap(12).items_center(), usageCard(view, view.provider, machine), "right")
      .child(providerGlyph(t, view.provider, LOGO))
      .children(limits)
      .when(stale, (el) => el.child(monoText(div().id("limits-age").text_color(t.dim)).tooltip("When the limits were read last").child(ago(now - shown.limitsAt))))] : []),
    ...(others.length ? [cardZone(view, "providers-more", monoText(div().flex_none().h(16).px(6).rounded(4).bg(t.raised).border(1)
      .border_color(heat ? t.blocked : t.border).text_color(heat ? t.blocked : t.muted).flex().items_center()), usageCard(view, others.sort((a, b) => providerOrder(a.key, b.key))[0].key, machine), "right")
      .child(`+${others.length}`)] : []),
  ];
}

// A card is a window, not a popup: it leaves the keyboard where it is.
function cardZone(view, zone, el, spec, side) {
  view.zones.add(zone);
  return el.id(zone)
    .on_mouse_move((e) => {
      view.overZone = zone;
      view.cardAt = { bounds: e.bounds, side };
      if (view.card && view.card.zone !== zone) closeCard(view);
      if (!view.card) openCard(view, spec, zone);
    })
    .on_hover((on, cx) => {
      if (on) view.overZone = zone;
      else if (view.overZone === zone) {
        view.overZone = null;
        closeLater(view, cx);
      }
    });
}

// The card says through CARD_OVER whether the pointer is over it.
function closeLater(view, cx) {
  if (view.closing) return;
  view.closing = true;
  cx.timer.after(CARD_GRACE, (cx) => {
    view.closing = false;
    if (!view.card || view.overZone === view.card.zone) return;
    if (shared(CARD_OVER) === view.card.id) closeLater(view, cx);
    else closeCard(view);
  });
}

const usageCard = (view, provider, machine) => () => ({
  props: { card: true, provider, ...(machine === null ? {} : { machine }) }, width: CARD.w,
  height: cardHeight(providersNow(view.usageNow ?? usageByTerminal(), machine).get(provider), view.usageNow?.get(focused()?.terminal) ?? null),
});

function openCard(view, spec, zone) {
  const zoom = Number(settings()?.zoom) || 1;
  const b = view.cardAt?.bounds;
  const { props: shown, width, height } = spec();
  const at = b ? { x: Math.max(0, view.cardAt.side === "right" ? b.x + b.width - width * zoom : b.x), y: Math.max(0, b.y - (height + CARD.above) * zoom) } : "pointer";
  view.card = { id: openOverlay({ mod: "status-bar", kind: "window", props: shown, width, at }), zone };
}

function closeCard(view) {
  closeOverlay(view.card.id);
  view.card = null;
}

function cardClosed() {
  setShared(CARD_KEY, props().overlay);
  if (shared(CARD_OVER) === props().overlay) setShared(CARD_OVER, null);
}

// A zone no longer drawn reports no hover end.
function closeCardOfGoneZone(view) {
  if (view.card && !view.zones.has(view.card.zone)) closeCard(view);
}

const PACE_LEGEND = "tick = how much of the window has passed; a bar left of it is under pace";
const hasPace = (lim) => lim.kind === "percent" && !lim.scope && Boolean(lim.window);

const stackHeight = (parts) => 2 * CARD.padY + parts.reduce((a, b) => a + b, 0) + (parts.length - 1) * CARD.gap;

export function cardHeight(p, use) {
  const limits = p?.limits ?? [];
  const parts = [CARD.tabs, CARD.head, ...(limits.length ? limits.flatMap((lim) => [CARD.row, ...(hasPace(lim) ? [CARD.note] : [])]) : [CARD.row]), ...(limits.some(hasPace) ? [CARD.note] : []), ...(p?.extra ? [CARD.row] : [])];
  if (use) parts.push(CARD.rule, CARD.head, ...sessionRows(use).map(() => CARD.row));
  return stackHeight(parts);
}

const clock = (seconds, now) => {
  const d = new Date(seconds * 1000);
  const hm = `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
  return seconds - now < 86400 ? hm : `${["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"][d.getDay()]} ${hm}`;
};

export function paceLine(lim, now) {
  const pace = paceOf(lim, now);
  if (pace === null || lim.percent === null) return null;
  const gone = lim.window - (lim.resetsAt - now);
  const off = Math.round(lim.percent - pace);
  const span = spanOf(lim);
  const at = pace > 0 ? ` · ${Math.round((lim.percent * 100) / pace)}% at reset` : "";
  return `${timeLeft(gone)} of ${span} · ${off === 0 ? "on pace" : `${Math.abs(off)} ${off < 0 ? "under" : "over"} pace`}${at}`;
}

function sessionRows(use) {
  const ctx = use.context, size = sizeText(ctx), c = use.compactions;
  return [
    use.model || size ? ["model", [use.model, size && `${size} window`].filter(Boolean).join(" · ")] : null,
    ctx ? ["context", `${ctx.percent}%${ctx.tokens !== null && ctx.size !== null ? ` · ${tokenCount(ctx.tokens)} of ${tokenCount(ctx.size)}` : ""}`, usageLevel(ctx.percent)] : null,
    c ? ["compacted", `${c.count}×${c.trigger ? ` · last ${c.trigger}${c.pre !== null ? `, ${tokenCount(c.pre)} → ${c.post !== null ? tokenCount(c.post) : "?"}` : ""}` : ""}`] : null,
  ].filter(Boolean);
}

const fullColorIcon = (key, size) => image(`icons/${key}.svg`).w(size).h(size).flex_none();
const logo = (t, key, size) => (ICONS.has(key) ? fullColorIcon(key, size) : providerGlyph(t, key, size));
const cardFrame = (t) => v_flex().id("card").w(CARD.w).px(CARD.padX).py(CARD.padY).gap(CARD.gap).bg(t.popover).text_size(11.8).text_color(t.muted)
  .on_hover((on) => cardPointer(on))
  .on_window_mouse_move(({ local_position: p, bounds: b }) => {
    cardPointer(p.x >= 0 && p.y >= 0 && p.x < b.width && p.y < b.height);
  });

function cardPointer(inside) {
  const id = props().overlay;
  const over = shared(CARD_OVER);
  if (inside && over !== id) setShared(CARD_OVER, id);
  if (!inside && over === id) setShared(CARD_OVER, null);
}
const cardHead = (t, id, icon, title, meta) => h_flex().id(id).h(CARD.head).gap(8).items_center()
  .child(icon)
  .child(div().text_size(12.5).font_semibold().text_color(t.foreground).child(title))
  .child(div().flex_1().min_w(0).truncate().text_right().text_color(t.dim).when(Boolean(meta), (el) => el.child(meta)));
const noteLine = (t, id, text) => div().id(id).h(CARD.note).truncate().text_size(11).text_color(t.dim).child(text);
const headline = (p, now) => Math.max(...p.limits.map((lim) => limitNow(lim, now).percent ?? 0));
const kv = (t, id, label, value, color) => h_flex().id(id).h(CARD.row).items_center()
  .child(div().w(CARD.kv).flex_none().text_color(t.dim).child(label))
  .child(div().min_w(0).truncate().text_color(color ?? t.foreground).child(value));

function cardLimit(t, raw, now) {
  const lim = limitNow(raw, now);
  const row = h_flex().id(`card-limit-${lim.id}`).h(CARD.row).gap(CARD.gap).items_center().child(div().w(CARD.label).flex_none().truncate().child(lim.name));
  if (lim.kind === "amount") return [row.child(monoText(div().text_color(t.muted)).child(lim.amount ?? ""))];
  const reset = lim.resetsAt === null ? "" : lim.left === "reset" ? "reset" : `${lim.left} · ${clock(lim.resetsAt, now)}`;
  const note = hasPace(lim) ? paceLine(lim, now) : null;
  return [
    row.child(miniBar(t, lim.percent, paceOf(lim, now), CARD.bar))
      .child(monoText(div().w(CARD.percent).flex_none().text_right().text_color(lim.percent === null ? t.muted : t[usageLevel(lim.percent)])).child(lim.percent === null ? "" : `${lim.percent}%`))
      .child(monoText(div().w(CARD.reset).flex_none().text_right().text_color(t.dim)).child(reset)),
    ...(hasPace(lim) ? [noteLine(t, `card-pace-${lim.id}`, note ?? "").pl(CARD.label + CARD.gap)] : []),
  ];
}

function card(view, t) {
  if (props().git) return gitCard(t, props().git);
  const now = Math.floor(Date.now() / 1000);
  const usage = usageByTerminal();
  const machine = props().machine ?? null;
  const providers = providersNow(usage, machine);
  const list = [...providers.values()].sort((a, b) => providerOrder(a.key, b.key));
  const p = providers.get(view.tab) ?? list[0] ?? null;
  const use = usage.get(focused()?.terminal) ?? null;
  const space = spaces().find((s) => s.id === focused()?.space);
  const meta = p && [machine ?? "This computer", view.accounts[p.key], p.limitsAt != null ? ago(now - p.limitsAt) : null].filter(Boolean).join(" · ");
  return cardFrame(t)
    .child(h_flex().id("card-tabs").h(CARD.tabs).gap(4).items_center()
      .children(list.map((q) => h_flex().id(`card-tab-${q.key}`).h(CARD.tabs).px(8).gap(6).rounded(5).items_center()
        .when(q === p, (el) => el.bg(t.raised).text_color(t.foreground))
        .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
        .on_click((_e, cx) => {
          view.tab = q.key;
          cx.notify();
        })
        .child(logo(t, q.key, LOGO)).child(providerName(q.key))
        .when(q.limits.length > 0, (el) => el.child(monoText(div().text_color(t[usageLevel(headline(q, now))])).child(`${headline(q, now)}%`))))))
    .when(Boolean(p), (el) => el
      .child(cardHead(t, "card-head", logo(t, p.key, 16), providerName(p.key), meta))
      .children(p.limits.flatMap((lim) => cardLimit(t, lim, now)))
      .when(p.limits.length === 0, (el) => el.child(div().id("card-no-limits").h(CARD.row).text_color(t.dim).child("no limits reported")))
      .when(p.limits.some(hasPace), (el) => el.child(noteLine(t, "card-pace-legend", PACE_LEGEND)))
      .when(Boolean(p.extra), (el) => el.child(kv(t, "card-extra", "extra usage", p.extra))))
    .when(Boolean(use), (el) => el
      .child(div().h(CARD.rule).bg(t.border))
      .child(cardHead(t, "card-session", logo(t, use.provider, 16), "This session", space?.name))
      .children(sessionRows(use).map(([label, value, level]) => kv(t, `card-${label}`, label, value, level && t[level]))));
}
const STATE_NOTES = { MERGING: "a merge waits for its commit", REBASE: "a rebase is under way", "CHERRY-PICK": "a cherry-pick is under way", REVERT: "a revert is under way", BISECT: "a bisect is under way" };

export function gitRows(g) {
  return [
    { id: "branch", label: "branch", value: g.branch ? g.head : "detached HEAD", note: g.branch ? null : "HEAD is on a commit, not a branch" },
    g.worktree ? { id: "worktree", label: "worktree", value: g.worktree, note: "where this session's agents work" } : null,
    g.state ? { id: "state", label: "in progress", value: g.state, level: "blocked", note: STATE_NOTES[g.state.split(" ")[0]] } : null,
    g.branch ? { id: "upstream", label: "upstream", value: g.upstream ? `${g.ahead} ahead, ${g.behind} behind` : "none", note: g.upstream ? "↑ commits to push, ↓ commits to pull" : "this branch tracks no remote branch" } : null,
    g.unread
      ? { id: "changes", label: "changes", value: "not read", note: g.unread.why === "filter" ? "±?: its git config names a filter, which git status would run" : "±?: git's check for a filter command failed" }
      : { id: "changes", label: "changes", value: `${g.staged} staged · ${g.modified} modified · ${g.untracked} untracked`, note: "±: something is staged, modified or untracked" },
  ].filter(Boolean);
}

export function gitCardHeight(g) {
  return stackHeight([CARD.head, ...gitRows(g).flatMap((row) => (row.note ? [CARD.row, CARD.note] : [CARD.row]))]);
}

function gitCard(t, g) {
  return cardFrame(t)
    .child(cardHead(t, "card-head", svg("mods/workspace-chrome/branch.svg").size(16).flex_none(), "Git", [g.folder, g.on].filter(Boolean).join(" on ")))
    .children(gitRows(g).flatMap((row) => [
      kv(t, `card-git-${row.id}`, row.label, row.value, row.level && t[row.level]),
      ...(row.note ? [noteLine(t, `card-git-${row.id}-note`, row.note)] : []),
    ]));
}
// ---- end bar ----

function formatShortcut(keys, mac) {
  const labels = mac
    ? { control: "⌃", alt: "⌥", shift: "⇧", platform: "⌘", function: "Fn" }
    : { control: "Ctrl", alt: "Alt", shift: "⇧", platform: "Super", function: "Fn" };
  const modifier = new Map([
    ["ctrl", "control"], ["alt", "alt"], ["shift", "shift"], ["fn", "function"],
    ["cmd", "platform"], ["super", "platform"], ["win", "platform"],
    ["secondary", mac ? "platform" : "control"],
  ]);
  const keyLabels = new Map([...Object.entries(labels), ["escape", "Esc"], ["pageup", "Page Up"], ["pagedown", "Page Down"]]);
  const lowerAscii = text => text.replace(/[A-Z]/g, letter => letter.toLowerCase());

  return (keys ?? "").split(/\p{White_Space}+/u).filter(Boolean).map(stroke => {
    const parts = stroke.split("-");
    const held = new Set();
    let key;
    for (let i = 0; i < parts.length; i++) {
      const part = parts[i];
      const lower = lowerAscii(part);
      const mod = modifier.get(lower);
      if (mod) {
        held.add(mod);
      } else if (i === parts.length - 1) {
        if (/^[A-Z]$/.test(part)) held.add("shift");
        key = lower;
      } else if (parts[i + 1] === "" && stroke.endsWith("-")) {
        key = "-";
        break;
      } else if (parts[i + 1].length > 1 && parts[i + 1].startsWith(">")) {
        key = part;
        i++;
      } else {
        return stroke;
      }
    }
    // A modifier-only stroke presses the first held key in GPUI's priority order.
    if (key === undefined) {
      key = ["shift", "control", "alt", "platform", "function"].find(mod => held.has(mod));
      if (key === undefined) return stroke;
      held.delete(key);
    }
    const first = [...key][0] ?? "";
    const label = keyLabels.get(key) ?? first.toUpperCase() + key.slice(first.length);
    return [...Object.keys(labels).filter(mod => held.has(mod)).map(mod => labels[mod]), label].join(mac ? "" : " ");
  }).join(", ");
}

export default class WorkspaceStatus extends View {
  init(_props, cx) {
    startBar(this, cx);
  }

  async close() {
    if (props()?.card) cardClosed();
  }

  // The palette key as actually bound, not a hardcoded one; without a
  // binding the hint stays useful ("commands") instead of lying.
  hint(t) {
    const b = keys().find((k) => k.section === "global" && k.action === "app.palette");
    const key = formatShortcut(b?.keys, window()?.platform === "macos");
    return key ? `${key}  commands` : "commands";
  }

  render(cx) {
    const t = theme();
    if (props()?.card) return card(this, t);
    if (this.card && shared(CARD_KEY) === this.card.id) this.card = null;
    this.zones = new Set();
    this.usageNow = usageByTerminal();
    const use = this.usageNow.get(focused()?.terminal) ?? null;
    seeGit(this, cx);
    const space = spaces().find(s => s.active);
    const list = agents();
    const needs = list.filter(a => a.status === "blocked").length;
    const label = (icon, text) => h_flex().gap(6).items_center().child(svg(`mods/workspace-chrome/${icon}.svg`).size(13)).child(text);
    const bar = h_flex().size_full().px(14).gap(16).items_center().bg(t.chrome).border_t(1).border_color(t.border).text_size(11.8).text_color(t.muted)
      .child(label(space?.machine ? "server" : "monitor", space?.machine ?? "This computer"))
      .children(gitParts(this, t, space?.branch ? label("branch", space.branch) : null, use))
      .child(h_flex().gap(6).items_center().child(div().size(6).rounded(3).bg(t.dim)).child(`${list.length} ${list.length === 1 ? "agent" : "agents"}`)
        .when(needs > 0, el => el.child(div().text_color(t.blocked).child(`· ${needs} ${needs === 1 ? "needs" : "need"} you`))))
      .children(paneParts(this, t, use))
      .child(div().flex_1())
      .children(limitParts(this, t, use))
      .child(div().id("palette").text_color(t.dim).on_click(() => run("app.palette")).child(this.hint(t)));
    closeCardOfGoneZone(this);
    return bar;
  }
}
