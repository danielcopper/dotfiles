import { View, div, svg, image } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { spaces, agents, theme, run, window, keys, focused, terminals, exec, readTextFile, appHome, checking, notify, openOverlay, props, settings } from "herdr";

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
// worktree and limits. README, "herdr app", holds the label contract.

const whole = (v) => (/^\d+$/.test(v ?? "") ? Number(v) : null);

export function readUsage(labels) {
  const at = (key) => labels?.[`usage.${key}`] || null;
  const context = (key) => whole(at(`context.${key}`));
  const provider = at("provider");
  if (!provider) return null;
  const percent = context("percent");
  const limits = (at("limits") ?? "").split(",").filter(Boolean).map((id) => {
    const of = (key) => at(`limit.${id}.${key}`);
    return { id, name: of("name") ?? id, kind: of("kind") === "amount" ? "amount" : "percent", percent: whole(of("percent")), resetsAt: whole(of("resets_at")), amount: of("amount") };
  });
  return {
    provider,
    model: at("model"),
    context: percent === null ? null : { percent, tokens: context("tokens"), size: context("size") },
    worktree: at("worktree"),
    at: whole(at("at")) ?? 0,
    limits,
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
    view.style = await readBarSettings();
    cx.notify();
  });
  cx.timer.every(GIT_EVERY, (cx) => tick(view, cx));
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
  const unknown = Object.keys(v).filter((k) => k !== "limits");
  if (unknown.length) return { problem: `unknown key ${unknown.map((k) => `"${k}"`).join(", ")}` };
  if (v.limits !== undefined && !STYLES.includes(v.limits)) return { problem: '"limits" is not "bars", "chips" or "text"' };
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
  if (!read.problem) return read.value.limits ?? STYLE;
  if (!barSaid) {
    barSaid = true;
    notify({ title: "Status bar: settings unusable", body: `${path}: ${read.problem}. Until it is fixed and the status bar starts again, the limits show as ${STYLE}.`, level: "error" });
  }
  return STYLE;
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

// Read as claude/.claude/statusline.sh reads it.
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
  if (g.branch && !g.upstream) bits.push(["↑- ↓-", t.dim]);
  else if (g.branch && (g.ahead || g.behind)) bits.push([`↑${g.ahead}`, g.ahead ? t.done : null], [`↓${g.behind}`, g.behind ? t.working : null]);
  if (g.unread) bits.push(["●?", t.dim, `counts not read: ${g.unread.why === "filter" ? "this repo's git config names a filter command" : "git's filter check failed"}`]);
  if (g.staged) bits.push([`●${g.staged}`, t.done]);
  if (g.modified) bits.push([`▲${g.modified}`, t.working]);
  if (g.untracked) bits.push([`?${g.untracked}`, t.dim]);
  if (!bits.length) return [];
  return [monoText(h_flex().id("git").gap(6).items_center())
    .children(bits.map(([text, color, tip]) => div().when(Boolean(tip), (el) => el.id("git-unread").tooltip(tip)).when(Boolean(color), (el) => el.text_color(color)).child(text)))];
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
