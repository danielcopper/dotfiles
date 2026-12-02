import { View, div, svg, image } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { spaces, agents, theme, run, window, keys, focused, terminals, exec, hc, home, readTextFile, appHome, checking, notify, openOverlay, props, settings } from "herdr";

// ---- compare: the same in tab-bar/main.js, side-bar/main.js and status-bar/main.js ----
// A copy of a herdr mod: herdr's file as it was (under upstream/) plus the
// copy's marked blocks and the lines its test lists. At start it says when
// herdr's file is no longer that base; README, "herdr app", says how to port.

// Module code runs once per source version, shared by every copy.
const compared = new Set();

// `shipped`: herdr's file, `copy`: the copy's base of it, both under mods/.
function compareWithHerdr(cx, shipped, copy) {
  if (compared.has(copy) || checking()) return;
  compared.add(copy);
  const mod = shipped.split("/")[0], folder = copy.split("/")[0], base = copy.slice(folder.length + 1);
  const read = async (path) => {
    try {
      return await readTextFile(`${appHome()}/mods/${path}`);
    } catch (e) {
      console.warn(`${folder}: cannot compare with herdr's ${mod} mod: ${path}: ${e?.message ?? e}`);
      return undefined;
    }
  };
  cx.spawn(async () => {
    const [now, kept] = await Promise.all([read(shipped), read(copy)]);
    if (now === null) notify({ title: `herdr has no ${mod} mod at mods/${mod} any more`, body: `Check the copy (mods/${folder}): README, "herdr app".`, level: "warning" });
    if (kept === null) notify({ title: `The copy of herdr's ${mod} mod (mods/${folder}) has lost its base`, body: `Without ${base} it cannot compare itself with herdr's ${mod} mod: README, "herdr app".`, level: "warning" });
    if (typeof now === "string" && typeof kept === "string" && now !== kept) {
      notify({ title: `herdr changed its ${mod} mod`, body: `Port the change to the copy (mods/${folder}): README, "herdr app".`, level: "warning" });
    }
  });
}
// ---- end compare ----

// ---- usage: the same in side-bar/main.js and status-bar/main.js ----
// What a terminal's usage.* labels say: its provider, model, context,
// compactions, worktree and limits. README, "herdr app", holds the label
// contract.

const whole = (v) => (/^\d+$/.test(v ?? "") ? Number(v) : null);

export function readUsage(labels) {
  const at = (key) => labels?.[`usage.${key}`] || null;
  const context = (key) => whole(at(`context.${key}`));
  const provider = at("provider");
  if (!provider) return null;
  const percent = context("percent");
  const limits = (at("limits") ?? "").split(",").filter(Boolean).map((id) => {
    const of = (key) => at(`limit.${id}.${key}`);
    return {
      id, name: of("name") ?? id, kind: of("kind") === "amount" ? "amount" : "percent", percent: whole(of("percent")), resetsAt: whole(of("resets_at")),
      window: whole(of("window")), scope: of("scope"), severity: of("severity"), amount: of("amount"),
    };
  });
  const compactions = whole(at("compactions"));
  return {
    provider,
    model: at("model"),
    context: percent === null ? null : { percent, tokens: context("tokens"), size: context("size"), guessed: at("context.guessed") === "1" },
    compactions: compactions ? { count: compactions, trigger: at("compaction.trigger"), pre: whole(at("compaction.pre")), post: whole(at("compaction.post")) } : null,
    worktree: at("worktree"),
    at: whole(at("at")) ?? 0,
    limits,
    limitsAt: whole(at("limits.at")),
    extra: at("extra"),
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

const gitFailed = (name, r) => new Error(r.stderr.trim().split("\n")[0] || `git ${name} failed with ${r.code}`);

async function revParse(cwd, on, args, noGit) {
  // git's messages follow the locale; LC_ALL=C keeps "not a git repository" English.
  const r = await exec("env", ["LC_ALL=C", "git", ...READ, "rev-parse", ...args], { cwd, on });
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
// The bar writes the usage labels of Claude Code's terminals on this
// computer; README, "herdr app", says what it reads for them.

const SUPPLY_EVERY = 5000;
const LIMITS_EVERY = 180, LIMITS_LEAST = 60;
// readTextFile stops at 1 MiB; tail reads the end of a longer transcript.
const TAILS = [256 * 1024, 512 * 1024, 1024 * 1024, 2 * 1024 * 1024];
const SESSION_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const MILLION = 1000000, WINDOW = 200000;
const CONTEXT_KEYS = ["model", "context.percent", "context.tokens", "context.size", "context.guessed", "worktree", "compactions", "compaction.trigger", "compaction.pre", "compaction.post"];
const isLimitKey = (key) => key === "usage.limits" || key === "usage.limits.at" || key === "usage.extra" || key.startsWith("usage.limit.");

export const suppliedBy = (t) => Boolean(t.program?.agent) && t.program.key === "claude" && !String(t.address).includes("/");

const parsed = (text) => {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
};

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

// Claude Code's windows as model-config.md lists them.
export function contextWindow(id, noMillion) {
  const m = modelParts(id);
  const known = Boolean(m) && ["fable", "opus", "sonnet", "haiku"].includes(m.family);
  const v = known ? Number(m.version[0] ?? 0) + Number(m.version[1] ?? 0) / 10 : 0;
  const million = /\[1m\]$/.test(String(id)) || (known && (m.family === "fable" || (m.family === "sonnet" && v >= 5) || (m.family === "haiku" && v >= 5.5) || (m.family === "opus" && v >= 4.7)));
  return { size: million && !noMillion ? MILLION : WINDOW, guessed: !known && !/\[1m\]$/.test(String(id)) };
}

// The newest main-chain reply's model and context, and the newest record's
// folder and branch; `cut`: the text starts inside a line.
export function lastTurn(text, cut) {
  const lines = text.split("\n");
  if (cut) lines.shift();
  let turn = null, place = null;
  for (let i = lines.length - 1; i >= 0 && !(turn && place); i--) {
    const r = lines[i] ? parsed(lines[i]) : null;
    if (!r || typeof r !== "object" || r.isSidechain) continue;
    if (!place && typeof r.cwd === "string") place = { cwd: r.cwd, branch: typeof r.gitBranch === "string" && r.gitBranch ? r.gitBranch : null };
    const m = r.message;
    if (turn || r.type !== "assistant" || r.isApiErrorMessage || !m?.usage || typeof m.model !== "string" || m.model === "<synthetic>") continue;
    const n = (key) => (Number.isFinite(m.usage[key]) ? m.usage[key] : 0);
    turn = { model: m.model, tokens: n("input_tokens") + n("cache_creation_input_tokens") + n("cache_read_input_tokens") };
  }
  return turn && { ...turn, cwd: place?.cwd ?? null, branch: place?.branch ?? null };
}

export function compactionsIn(text) {
  const found = text.split("\n").map(parsed).filter((r) => r?.type === "system" && r.subtype === "compact_boundary" && !r.isSidechain);
  if (!found.length) return null;
  const m = found.at(-1).compactMetadata ?? {};
  const n = (v) => (Number.isFinite(v) ? Math.round(v) : null);
  return { count: found.length, trigger: typeof m.trigger === "string" ? m.trigger : null, pre: n(m.preTokens), post: n(m.postTokens) };
}

const KINDS = { session: ["5h", 5 * 3600], weekly_all: ["wk", 7 * 86400], weekly_scoped: ["wk", 7 * 86400] };

// `claude -p /usage`'s usage_report; a 5-hour window it leaves out shows as 0 %.
export function limitsIn(stdout) {
  const report = stdout.split("\n").map(parsed).find((r) => r?.type === "assistant" && r.usage_report)?.usage_report;
  const list = report?.rate_limits?.limits;
  if (!Array.isArray(list)) return null;
  const limits = [];
  for (const l of list) {
    if (!KINDS[l?.kind]) continue;
    const [name, window] = KINDS[l.kind];
    const scope = l.kind === "weekly_scoped" ? l.scope?.model?.display_name ?? null : null;
    if (l.kind === "weekly_scoped" && !scope) continue;
    const resets = Date.parse(l.resets_at ?? "");
    limits.push({
      id: scope ? `weekly_${scope.toLowerCase().replace(/[^a-z0-9]+/g, "_")}` : l.kind,
      name: scope ? `${name} ${scope}` : name, window, scope,
      percent: Number.isFinite(l.percent) ? Math.round(l.percent) : null,
      resetsAt: Number.isFinite(resets) ? Math.floor(resets / 1000) : null,
      severity: typeof l.severity === "string" ? l.severity : null,
    });
  }
  if (!limits.some((l) => l.id === "session")) limits.unshift({ id: "session", name: "5h", window: 5 * 3600, scope: null, percent: 0, resetsAt: null, severity: null });
  const order = (l) => (l.id === "session" ? 0 : l.id === "weekly_all" ? 1 : 2);
  limits.sort((a, b) => order(a) - order(b));
  const extra = report.rate_limits.extra_usage;
  const amount = extra?.monthly_limit != null ? `${extra.used_credits ?? 0} of ${extra.monthly_limit}${extra.currency ? ` ${extra.currency}` : ""}` : "on";
  return { limits, extra: extra ? (extra.is_enabled ? amount : "off") : null };
}

function limitLabels(read, at) {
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

function sessionLabels(s) {
  const out = Object.fromEntries(CONTEXT_KEYS.map((k) => [`usage.${k}`, ""]));
  out["usage.provider"] = "claude";
  if (!s) return out;
  const c = s.compactions;
  return Object.assign(out, {
    "usage.model": modelName(s.model),
    "usage.context.percent": String(Math.round((100 * s.tokens) / s.size)),
    "usage.context.tokens": String(s.tokens),
    "usage.context.size": String(s.size),
    "usage.context.guessed": s.guessed ? "1" : "",
    "usage.worktree": s.worktree ?? "",
    ...(c ? { "usage.compactions": String(c.count), "usage.compaction.trigger": c.trigger ?? "", "usage.compaction.pre": c.pre === null ? "" : String(c.pre), "usage.compaction.post": c.post === null ? "" : String(c.post) } : {}),
  });
}

function startSupply(view, cx) {
  view.reading = new Set();
  view.sessions = new Map();
  view.noMillion = new Map();
  view.trees = new Map();
  view.supplySaid = new Set();
  cx.timer.every(SUPPLY_EVERY, (cx) => supply(view, cx));
}

function sayOnce(view, key, text) {
  if (view.supplySaid.has(key)) return;
  view.supplySaid.add(key);
  console.warn(`status-bar: ${text}`);
}

function supply(view, cx) {
  if (!window()?.visible) return;
  const mine = terminals().filter(suppliedBy);
  for (const t of mine) {
    if (view.reading.has(t.address)) continue;
    view.reading.add(t.address);
    cx.spawn(async () => {
      try {
        const s = await readSession(view, t.address);
        if (s !== undefined) await writeLabels(t.address, { ...sessionLabels(s), ...newestLimits(t.address) });
      } catch (e) {
        sayOnce(view, `read ${t.address}`, `cannot read Claude Code's session in ${t.address}: ${String(e?.message ?? e).split("\n")[0]}`);
      } finally {
        view.reading.delete(t.address);
      }
    });
  }
  if (mine.length) askLimits(view, cx);
}

// The limits of the Claude terminal that has the newest, for one that has older ones or none.
function newestLimits(address) {
  const all = terminals().filter(suppliedBy);
  const newest = all.reduce((a, t) => ((whole(t.labels?.["usage.limits.at"]) ?? -1) > (whole(a?.labels?.["usage.limits.at"]) ?? -1) ? t : a), null);
  const own = all.find((t) => t.address === address);
  if (!newest || newest === own || whole(newest.labels?.["usage.limits.at"]) === null) return {};
  return Object.fromEntries(Object.entries(newest.labels).filter(([k]) => isLimitKey(k)));
}

async function writeLabels(address, want) {
  const have = terminals().find((t) => t.address === address)?.labels ?? {};
  const limits = Object.keys(want).some(isLimitKey);
  const gone = limits ? Object.keys(have).filter((k) => isLimitKey(k) && !(k in want)) : [];
  const changes = [...Object.entries(want), ...gone.map((k) => [k, ""])].filter(([k, v]) => (have[k] ?? "") !== v).map(([k, v]) => `${k}=${v}`);
  if (!changes.length) return;
  const r = await hc(["label", address, ...changes, `usage.at=${Math.floor(Date.now() / 1000)}`]);
  if (r.code !== 0) throw new Error(`hc label failed with ${r.code}: ${r.stderr.trim().split("\n")[0]}`);
}

// undefined: not a Claude session this can read; null: one without a reply yet.
async function readSession(view, address) {
  const got = await hc(["get", address, "--json"]);
  const fg = got.code === 0 ? parsed(got.stdout)?.foreground : null;
  // On macOS the foreground's name is Claude's version; argv[0] is still "claude".
  if (!(fg?.name === "claude" || /(^|\/)claude$/.test(fg?.argv?.[0] ?? "")) || !Number.isInteger(fg.pid)) return undefined;
  const pid = fg.pid;
  const session = parsed(await readTextFile(`${home()}/.claude/sessions/${pid}.json`));
  if (!SESSION_ID.test(session?.sessionId ?? "") || typeof session.cwd !== "string") return undefined;
  const file = await transcriptOf(view, session);
  if (!file) return null;
  const stat = await exec("stat", ["-c", "%s", "--", file]);
  if (stat.code !== 0) throw new Error(`stat failed with ${stat.code}`);
  const size = Number(stat.stdout.trim());
  const known = view.sessions.get(address);
  if (known && known.file === file && known.size === size) return known.read;
  let turn = null;
  for (const bytes of TAILS) {
    const r = await exec("tail", ["-c", String(bytes), "--", file]);
    if (r.code !== 0) throw new Error(`tail failed with ${r.code}`);
    turn = lastTurn(r.stdout, size > bytes);
    if (turn || size <= bytes) break;
  }
  let read = null;
  if (turn) {
    const marks = await exec("grep", ["-F", "--", '"subtype":"compact_boundary"', file]);
    if (!view.noMillion.has(pid)) view.noMillion.set(pid, (await exec("grep", ["-qzx", "CLAUDE_CODE_DISABLE_1M_CONTEXT=1", `/proc/${pid}/environ`])).code === 0);
    read = { ...turn, ...contextWindow(turn.model, view.noMillion.get(pid)), compactions: marks.code === 0 ? compactionsIn(marks.stdout) : null, worktree: (await linkedWorktree(view, turn.cwd)) ? turn.branch : null };
  }
  view.sessions.set(address, { file, size, read });
  return read;
}

async function transcriptOf(view, session) {
  const projects = `${home()}/.claude/projects`;
  const file = `${projects}/${session.cwd.replace(/[^A-Za-z0-9]/g, "-")}/${session.sessionId}.jsonl`;
  if ((await exec("test", ["-f", file])).code === 0) return file;
  const r = await exec("find", [projects, "-mindepth", "2", "-maxdepth", "2", "-type", "f", "-name", `${session.sessionId}.jsonl`]);
  const found = r.code === 0 ? r.stdout.split("\n").filter(Boolean) : [];
  return found.length === 1 ? found[0] : null;
}

async function linkedWorktree(view, cwd) {
  if (!cwd) return false;
  if (!view.trees.has(cwd)) {
    let linked = false;
    try {
      const dir = await revParse(cwd, null, ["--absolute-git-dir"], null);
      linked = dir !== null && (await readTextFile(`${dir}/commondir`).catch(() => null)) !== null;
    } catch {
      linked = false;
    }
    view.trees.set(cwd, linked);
  }
  return view.trees.get(cwd);
}

// One run of `claude -p /usage` at a time for every copy of the bar.
let limitsRunning = false, limitsTried = 0;

function askLimits(view, cx) {
  const now = Date.now();
  if (limitsRunning || now - limitsTried < view.limitsEvery * 1000) return;
  limitsRunning = true;
  limitsTried = now;
  cx.spawn(async () => {
    try {
      const r = await exec("claude", ["-p", "/usage", "--output-format", "stream-json", "--verbose", "--no-session-persistence", "--settings", '{"disableAllHooks":true}'], { timeout: 60000 });
      const read = limitsIn(r.stdout);
      if (!read) throw new Error(`exit ${r.code}${r.stderr.trim() ? `: ${r.stderr.trim()}` : ", no usage report"}`);
      view.supplySaid.delete("limits");
      const want = limitLabels(read, Math.floor(Date.now() / 1000));
      for (const t of terminals().filter(suppliedBy)) await writeLabels(t.address, want);
    } catch (e) {
      sayOnce(view, "limits", `claude -p /usage failed: ${String(e?.message ?? e).split("\n")[0]}`);
    } finally {
      limitsRunning = false;
    }
  });
}
// ---- end supply ----

// ---- bar: status-bar/main.js alone ----
// README, "herdr app", says what the bar adds to herdr's.

const BAR_SETTINGS = "status-bar/settings.json";
export const STYLES = ["bars", "chips", "text"];
const STYLE = "chips";
const GIT_EVERY = 10000;
// Fits "5h 100% · 23h 59m": 17 cells of a 0.6 em mono font at 10.5 px, and 8 px each side.
const CHIP_W = 124;
const LOGO = 13;
// `account`: the room the account gets.
const POPUP = { padX: 12, padY: 8, row: 28, gap: 8, icon: 16, name: 84, account: 200 };
const PROVIDERS = { claude: "Claude", codex: "Codex", antigravity: "Antigravity", openrouter: "OpenRouter" };
const ICONS = new Set(["claude", "codex", "antigravity"]);
const providerName = (key) => PROVIDERS[key] ?? key;
const providerOrder = (a, b) => {
  const known = Object.keys(PROVIDERS);
  const at = (k) => (known.includes(k) ? known.indexOf(k) : known.length);
  return at(a) - at(b) || a.localeCompare(b);
};

function startBar(view, cx) {
  view.style = STYLE;
  view.limitsEvery = LIMITS_EVERY;
  view.gitKey = null;
  view.gits = new Map();
  view.asking = new Set();
  view.gitSaid = new Set();
  view.provider = null;
  view.minute = Math.floor(Date.now() / 60000);
  view.accounts = {};
  if (checking()) return;
  if (props()?.providers) {
    askAccounts(view, cx);
    return;
  }
  compareWithHerdr(cx, "workspace-status/main.js", "status-bar/upstream/main.js");
  cx.spawn(async (cx) => {
    ({ style: view.style, limitsEvery: view.limitsEvery } = await readBarSettings());
    cx.notify();
  });
  cx.timer.every(GIT_EVERY, (cx) => tick(view, cx));
  startSupply(view, cx);
}

let accountSaid = false;

// Claude Code's documented `claude auth status` JSON; never its credential files.
function askAccounts(view, cx) {
  cx.spawn(async (cx) => {
    let account = null;
    try {
      const r = await exec("claude", ["auth", "status"], { timeout: 10000 });
      if (r.code !== 0 && !r.stdout.trim()) throw new Error(`exit ${r.code}${r.stderr.trim() ? `: ${r.stderr.trim()}` : ""}`);
      const status = JSON.parse(r.stdout);
      account = status?.email || status?.authMethod || null;
    } catch (e) {
      if (!accountSaid) console.warn(`status-bar: claude auth status failed: ${String(e?.message ?? e).split("\n")[0]}`);
      accountSaid = true;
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
    return { problem: `not valid JSON (${String(e?.message ?? e).split("\n")[0]})` };
  }
  if (!v || typeof v !== "object" || Array.isArray(v)) return { problem: "not a JSON object" };
  const unknown = Object.keys(v).filter((k) => k !== "limits" && k !== "limits_every");
  if (unknown.length) return { problem: `unknown key ${unknown.map((k) => `"${k}"`).join(", ")}` };
  if (v.limits !== undefined && !STYLES.includes(v.limits)) return { problem: '"limits" is not "bars", "chips" or "text"' };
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
    read = { problem: `cannot be read (${String(e?.message ?? e).split("\n")[0]})` };
  }
  if (!read.problem) return { style: read.value.limits ?? STYLE, limitsEvery: read.value.limits_every ?? LIMITS_EVERY };
  if (!barSaid) {
    barSaid = true;
    notify({ title: "Status bar: settings unusable", body: `${path}: ${read.problem}. Until it is fixed and the status bar starts again, the limits show as ${STYLE} and are asked for every ${LIMITS_EVERY} s.`, level: "error" });
  }
  return { style: STYLE, limitsEvery: LIMITS_EVERY };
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
      problem = `failed: ${String(e?.message ?? e).split("\n")[0]}`;
    }
    if (problem && !view.gitSaid.has(key)) console.warn(`status-bar: git in ${cwd}${on ? ` on ${on}` : ""} ${problem}`);
    if (problem) view.gitSaid.add(key);
    view.asking.delete(key);
    view.gits.set(key, { at: Date.now(), info });
    if (key === view.gitKey && JSON.stringify(info) !== JSON.stringify(was?.info ?? null)) cx.notify();
  });
}

const git = (args, opts) => exec("git", [...READ, ...args], opts);

const noChanges = () => ({ branch: true, upstream: false, ahead: 0, behind: 0, staged: 0, modified: 0, untracked: 0, unread: null, state: null });

async function readStatus(on, cwd) {
  const status = await git(["status", "--porcelain=v2", "--branch", "--ignore-submodules=dirty"], { cwd, on });
  if (status.code !== 0) throw gitFailed("status", status);
  const g = noChanges();
  for (const line of status.stdout.split("\n")) {
    const f = line.split(" ");
    if (line.startsWith("# branch.head ")) g.branch = f[2] !== "(detached)";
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
  const g = { ...noChanges(), branch: head.code === 0 };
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

function gitParts(view, t) {
  const g = view.gits.get(view.gitKey)?.info;
  if (!g) return [];
  const bits = [];
  if (g.state) bits.push([g.state, t.blocked]);
  if (g.ahead) bits.push(["↑", t.done]);
  if (g.behind) bits.push(["↓", t.working]);
  if (g.unread) bits.push(["●?", t.dim, `counts not read: ${g.unread.why === "filter" ? "this repo's git config names a filter command" : "git's filter check failed"}`]);
  else if (g.staged || g.modified || g.untracked) bits.push(["●", g.staged || g.modified ? t.working : t.dim]);
  if (!bits.length) return [];
  const counts = [
    g.unread ? null : `${g.staged} staged, ${g.modified} modified, ${g.untracked} untracked`,
    !g.branch ? null : g.upstream ? `${g.ahead} ahead, ${g.behind} behind` : "no upstream",
  ].filter(Boolean).join(" · ");
  return [monoText(h_flex().id("git").gap(6).items_center()).when(Boolean(counts), (el) => el.tooltip(counts))
    .children(bits.map(([text, color, tip]) => div().when(Boolean(tip), (el) => el.id("git-unread").tooltip(tip)).text_color(color).child(text)))];
}

function providerGlyph(t, key, size) {
  return ICONS.has(key) ? svg(`icons/${key}.svg`).size(size).flex_none() : svg("mods/workspace-chrome/square.svg").size(size).flex_none().text_color(t.dim);
}

// As wide as its text, unlike a limit's chip: model names differ in length.
function contextChip(t, ctx, text) {
  return div().id("context").relative().flex_none().h(16).rounded(4).bg(t.raised).overflow_hidden()
    .when(Boolean(ctx), (el) => el.child(div().absolute().left(0).top(0).h(16).w(`${Math.min(100, ctx.percent)}%`).bg(t[usageLevel(ctx.percent)]).opacity(0.55)))
    .child(monoText(h_flex().h(16).px(8).items_center()).text_size(10.5).font_medium().text_color(t.foreground).child(text));
}

function paneParts(t, use) {
  if (!use) return [];
  const ctx = use.context;
  const size = ctx && ctx.size !== null ? tokenCount(ctx.size) : null;
  const text = [use.model, size].filter(Boolean).join(" · ") || (ctx ? `${ctx.percent}%` : "");
  return [
    div().w(1).h(14).flex_none().bg(t.border),
    h_flex().id("pane-usage").gap(6).items_center()
      .child(providerGlyph(t, use.provider, LOGO))
      .when(Boolean(text), (el) => el.child(contextChip(t, ctx, text)))
      .when(Boolean(use.worktree), (el) => el.child(monoText(div().text_color(t.dim)).child(`→ ${use.worktree}`))),
  ];
}

// Limits are the account's: any of the provider's terminals may say them.
function providersNow(usage) {
  const by = new Map();
  for (const use of usage.values()) {
    const p = by.get(use.provider) ?? { key: use.provider, at: -1, limits: [] };
    if (use.at > p.at) p.at = use.at;
    if (use.limits.length && (p.limitsAt === undefined || use.at > p.limitsAt)) {
      p.limits = use.limits;
      p.limitsAt = use.at;
    }
    by.set(use.provider, p);
  }
  return by;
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

function limitView(t, style, raw, now) {
  const lim = limitNow(raw, now);
  const value = lim.kind === "amount" ? lim.amount : lim.percent === null ? null : `${lim.percent}%`;
  const color = lim.percent === null ? t.muted : t[usageLevel(lim.percent)];
  const fill = (h) => div().absolute().left(0).top(0).h(h).w(`${Math.min(100, lim.percent)}%`).bg(color);
  const id = `limit-${lim.id}`;
  if (style === "chips") {
    return div().id(id).relative().flex_none().w(CHIP_W).h(16).rounded(4).bg(t.raised).overflow_hidden()
      .when(lim.percent !== null, (el) => el.child(fill(16).opacity(0.55)))
      .child(monoText(h_flex().absolute().left(0).top(0).w(CHIP_W).h(16).justify_center().items_center()).text_size(10.5).font_medium().text_color(t.foreground)
        .child((lim.kind === "amount" ? [lim.name, lim.amount] : [value === null ? lim.name : `${lim.name} ${value}`, lim.left]).filter(Boolean).join(" · ")));
  }
  return h_flex().id(id).flex_none().gap(6).items_center()
    .child(lim.name)
    .when(style === "bars" && lim.percent !== null, (el) => el.child(div().relative().flex_none().w(54).h(5).rounded(3).bg(t.raised).overflow_hidden().child(fill(5))))
    .when(Boolean(value), (el) => el.child(monoText(div().text_color(color)).child(value)))
    .when(Boolean(lim.left), (el) => el.child(div().text_color(t.dim).child(lim.left)));
}

// A limit's width in the popup with the gap after it; bars and text as their
// longest name and time need.
const LIMIT_W = { chips: CHIP_W + POPUP.gap, bars: 190, text: 120 };

function limitParts(view, t, use) {
  const providers = providersNow(view.usageNow);
  if (use) view.provider = use.provider;
  if (!providers.has(view.provider)) view.provider = [...providers.values()].reduce((a, p) => (!a || p.at > a.at ? p : a), null)?.key ?? null;
  const shown = providers.get(view.provider);
  const now = Math.floor(Date.now() / 1000);
  view.limitsShown = Boolean(shown?.limits.length);
  const others = [...providers.values()].filter((p) => p.key !== view.provider);
  const heat = others.some((p) => hot(p, now));
  const rows = providers.size, most = Math.max(0, ...[...providers.values()].map((p) => p.limits.length));
  const limits = (shown?.limits ?? []).map((lim) => limitView(t, view.style, lim, now));
  return [
    ...(limits.length ? [h_flex().id("limits").flex_none().gap(16).items_center()
      .child(h_flex().gap(6).items_center().child(providerGlyph(t, view.provider, LOGO)).child(limits[0]))
      .children(limits.slice(1))] : []),
    ...(others.length ? [monoText(div().id("providers-more").flex_none().h(16).px(6).rounded(4).bg(t.raised).border(1)
      .border_color(heat ? t.blocked : t.border).text_color(heat ? t.blocked : t.muted).flex().items_center())
      .tooltip("Every provider's limits")
      .on_click(() => openOverlay({
        mod: "status-bar", kind: "popup", props: { providers: true, style: view.style },
        width: 2 * POPUP.padX + POPUP.icon + POPUP.gap + POPUP.name + POPUP.gap + most * LIMIT_W[view.style] + POPUP.account,
        height: 2 * POPUP.padY + rows * POPUP.row,
      }))
      .child(`+${others.length}`)] : []),
  ];
}

function providersPopup(view, t) {
  const now = Math.floor(Date.now() / 1000);
  const style = STYLES.includes(props()?.style) ? props().style : STYLE;
  const list = [...providersNow(usageByTerminal()).values()].sort((a, b) => providerOrder(a.key, b.key));
  return v_flex().px(POPUP.padX).py(POPUP.padY).bg(t.popover).text_size(11.8).text_color(t.muted)
    .children(list.map((p) => h_flex().id(`provider-${p.key}`).h(POPUP.row).gap(POPUP.gap).items_center()
      .child(ICONS.has(p.key) ? image(`icons/${p.key}.svg`).w(POPUP.icon).h(POPUP.icon).flex_none() : providerGlyph(t, p.key, POPUP.icon))
      .child(div().w(POPUP.name).flex_none().truncate().text_color(t.foreground).child(providerName(p.key)))
      .when(p.limits.length === 0, (el) => el.child(div().text_color(t.dim).child("no limits reported")))
      .children(p.limits.map((lim) => limitView(t, style, lim, now)))
      .when(Boolean(view.accounts[p.key]), (el) => el.child(div().min_w(0).truncate().text_color(t.dim).child(view.accounts[p.key])))));
}
// ---- end bar ----

export default class WorkspaceStatus extends View {
  init(_props, cx) {
    startBar(this, cx);
  }

  // The palette key as actually bound, not a hardcoded one; without a
  // binding the hint stays useful ("commands") instead of lying.
  hint(t) {
    const mac = window()?.platform === "macos";
    const mod = { cmd: mac ? "⌘" : "Ctrl+", ctrl: mac ? "⌃" : "Ctrl+", shift: mac ? "⇧" : "Shift+", alt: mac ? "⌥" : "Alt+", option: mac ? "⌥" : "Alt+" };
    const b = keys().find((k) => k.section === "global" && k.action === "app.palette");
    const parts = b && b.keys.endsWith("--") ? [...b.keys.slice(0, -2).split("-"), "-"] : b?.keys.split("-");
    const key = parts && parts.map((p) => mod[p.toLowerCase()] ?? p.toUpperCase()).join("");
    return key ? `${key}  commands` : "commands";
  }

  render(cx) {
    const t = theme();
    if (props()?.providers) return providersPopup(this, t);
    this.usageNow = usageByTerminal();
    const use = this.usageNow.get(focused()?.terminal) ?? null;
    seeGit(this, cx);
    const space = spaces().find(s => s.active);
    const list = agents();
    const needs = list.filter(a => a.status === "blocked").length;
    const label = (icon, text) => h_flex().gap(6).items_center().child(svg(`mods/workspace-chrome/${icon}.svg`).size(13)).child(text);
    return h_flex().size_full().px(14).gap(16).items_center().bg(t.chrome).border_t(1).border_color(t.border).text_size(11.8).text_color(t.muted)
      .child(label(space?.machine ? "server" : "monitor", space?.machine ?? "This computer"))
      .when(Boolean(space?.branch), el => el.child(label("branch", space.branch)))
      .children(gitParts(this, t))
      .child(h_flex().gap(6).items_center().child(div().size(6).rounded(3).bg(t.dim)).child(`${list.length} ${list.length === 1 ? "agent" : "agents"}`)
        .when(needs > 0, el => el.child(div().text_color(t.blocked).child(`· ${needs} ${needs === 1 ? "needs" : "need"} you`))))
      .children(paneParts(t, use))
      .child(div().flex_1())
      .children(limitParts(this, t, use))
      .child(div().id("palette").text_color(t.dim).on_click(() => run("app.palette")).child(this.hint(t)));
  }
}
