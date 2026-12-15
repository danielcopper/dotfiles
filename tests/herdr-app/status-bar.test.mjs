// Tests for the herdr status bar (mods/status-bar/); README, "herdr app", says
// what they cover and how to run them.

import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import process from "node:process";
import { setImmediate } from "node:timers";
import { fileURLToPath, pathToFileURL } from "node:url";
import { registerCodexTests } from "./codex-supplier.mjs";
import { element, installHerdr, lineDiff, markedCopy, sized } from "./herdr-stub.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const appDir = resolve(here, "../../herdr-app/.config/herdr-app");
const modsDir = join(appDir, "mods");
const barDir = join(modsDir, "status-bar");
const realHome = process.env.HOME;
installHerdr("__barHost");

// mise run herdr-status-bar-test sets STATUS_BAR_TEST_PERMISSION; then node
// must run under its permission model, and this test fails rather than skips.
const underTask = Boolean(process.env.STATUS_BAR_TEST_PERMISSION);
test("under mise run herdr-status-bar-test reads stay in the repo and nothing is written", { skip: !underTask && !process.permission && "node runs without --permission" }, () => {
  assert.ok(process.permission, "STATUS_BAR_TEST_PERMISSION is set but node runs without --permission");
  assert.equal(process.permission.has("fs.read", join(realHome, ".bashrc")), false);
  assert.equal(process.permission.has("fs.read", join(realHome, ".claude.json")), false);
  assert.equal(process.permission.has("fs.write", realHome), false);
  assert.equal(process.permission.has("fs.write", modsDir), false);
  assert.equal(process.permission.has("fs.read", join(barDir, "main.js")), true);
});

const COLORS = ["chrome", "border", "muted", "foreground", "hover", "raised", "dim", "popover", "working", "blocked", "done"];
const THEME = Object.fromEntries(COLORS.map((c) => [c, `#${c}`]));
const SHIPPED = "/fake-home/mods/workspace-status/main.js";
const BASE = "/fake-home/mods/status-bar/upstream/main.js";
const SETTINGS = "/fake-home/status-bar/settings.json";
const UPSTREAM = readFileSync(join(barDir, "upstream/main.js"), "utf8");
const NOW = 1800000000;

// Claude's limits as the supplier writes them from a /usage report: `raw`
// its limits, read at `at`, extra usage off.
const iso = (seconds) => new Date(seconds * 1000).toISOString();
function claudeLimits(raw, at) {
  const labels = supplier.limitLabels(supplier.limitsIn(JSON.stringify(usageReport(raw))), at);
  return Object.fromEntries(Object.entries(labels).filter(([, v]) => v !== ""));
}
// 5h at `five` % with 2h 10m to its reset, the week at `week` % with 3d 4h.
const limits = (five, week, at) => claudeLimits([
  { kind: "session", percent: five, resets_at: iso(NOW + 2 * 3600 + 10 * 60), severity: "normal" },
  { kind: "weekly_all", percent: week, resets_at: iso(NOW + 3 * 86400 + 4 * 3600), severity: "normal" },
], at);
const usage = (space, provider, at, extra = {}) => ({ "herdr.space": space, "usage.provider": provider, "usage.at": String(at), ...extra });
const prog = (key, agent = true) => ({ key, name: key, icon: `icons/${key}.svg`, tint: false, agent, shell: key === "shell" });
const CLAUDE = prog("claude"), SHELL = prog("shell", false);

// dotfiles (s1): a Claude at 61 % with a worktree (t1, focused), an older
// Claude whose limits are older (t2), a shell (t3); Codex (t4) and
// Antigravity (t5) in homelab (s2, on the machine vps).
function world() {
  return {
    spaces: [
      { id: "s1", name: "dotfiles", machine: null, branch: "main", active: true, tabs: [{ id: "tab1" }] },
      { id: "s2", name: "homelab", machine: "vps", branch: "main", active: false, tabs: [{ id: "tab2" }] },
    ],
    terminals: [
      { address: "t1", program: CLAUDE, labels: usage("s1", "claude", NOW - 60, { "usage.model": "Opus 5.5", "usage.context.percent": "61", "usage.context.tokens": "122000", "usage.context.size": "200000", "usage.worktree": "feature/side-bar", ...limits(42, 68, NOW - 60) }) },
      { address: "t2", program: CLAUDE, labels: usage("s1", "claude", NOW - 600, { "usage.context.percent": "23", ...limits(30, 60, NOW - 600) }) },
      { address: "t3", program: SHELL, labels: { "herdr.space": "s1" } },
      { address: "vps/t4", program: prog("codex"), labels: usage("s2", "codex", NOW - 300, { "usage.limits": "five_hour", "usage.limit.five_hour.name": "5h", "usage.limit.five_hour.kind": "percent", "usage.limit.five_hour.percent": "12", "usage.limit.five_hour.resets_at": String(NOW + 4 * 3600 + 120) }) },
      { address: "vps/t5", program: prog("antigravity"), labels: usage("s2", "antigravity", NOW - 900, { "usage.limits": "day", "usage.limit.day.name": "day", "usage.limit.day.kind": "percent", "usage.limit.day.percent": "40", "usage.limit.day.resets_at": String(NOW + 6 * 3600 + 2400) }) },
    ],
  };
}

// Limits are pooled per machine: tests of several providers side by side run them all here.
function oneMachine(host) {
  for (const t of host.terminalList) t.address = t.address.replace(/^vps\//, "");
  return host;
}

const STATUS_OK = "# branch.oid abc\n# branch.head main\n# branch.upstream origin/main\n# branch.ab +2 -0\n1 M. N... 100644 100644 100644 a b staged.txt\n1 .M N... 100644 100644 100644 a b one.txt\n1 MM N... 100644 100644 100644 a b both.txt\n? new1\n? new2\n";

// What `claude -p /usage --output-format stream-json --verbose` printed in
// a measured run, its text and ids left out: a weekly limit for all models
// and one for Fable, no 5-hour window, extra usage off.
const usageReport = (limits, extra = { is_enabled: false, monthly_limit: null, used_credits: null, utilization: null, currency: null }) => ({
  type: "assistant", message: { model: "<synthetic>", content: [{ type: "text", text: "…" }] }, usage_report: { session: { total_cost_usd: 0 }, rate_limits: { limits, extra_usage: extra } },
});
const WEEKLY = [
  { kind: "weekly_all", group: "weekly", percent: 31, resets_at: "2027-01-15T08:00:00.032307+00:00", scope: null, severity: "normal", is_active: true },
  { kind: "weekly_scoped", group: "weekly", percent: 0, resets_at: "2027-01-15T08:00:00+00:00", scope: { model: { display_name: "Fable" }, surface: null }, severity: "normal", is_active: false },
];
const USAGE_OUT = [{ type: "system", subtype: "init" }, usageReport(WEEKLY), { type: "result", subtype: "success", total_cost_usd: 0 }].map((r) => JSON.stringify(r)).join("\n") + "\n";

// The commands the supplier reads files with, over a machine's `disk`.
function onDisk(m, cmd, args) {
  const file = args.at(-1);
  const text = m.disk[file];
  const no = { code: 1, stdout: "", stderr: "" };
  if (cmd === "test") return text === undefined ? no : { code: 0, stdout: "", stderr: "" };
  if (cmd === "find") {
    if (m.findRun) return m.findRun;
    const found = Object.keys(m.disk).filter((f) => f.startsWith(`${args[0]}/`) && f.split("/").at(-1) === args.at(-1));
    return { code: 0, stdout: found.map((f) => `${f}\n`).join(""), stderr: "" };
  }
  if (cmd === "grep" && args[0] === "-qzx") return m.environ[file]?.includes(args[1]) ? { code: 0, stdout: "", stderr: "" } : no;
  throw new Error(`no stand-in for ${cmd}`);
}

const ok = (stdout) => ({ code: 0, stdout, stderr: "" });

// The commands run with `on`, over `host.remotes[on]`, and those run here,
// over the host's own (`hereOf`): its home, files (cat), disk (dd and the
// commands above), inodes, hc get answers, git and claude; POLL as its script
// prints. A machine that is `down` rejects, as exec does when it cannot
// reach one.
async function onMachine(m, cmd, args) {
  if (m.down) throw new Error(m.down);
  if (m.hold && cmd === "sh" && args[1] === supplier.POLL) await m.hold;
  const bytes = (file) => Buffer.from(m.disk[file] ?? "");
  const cat = (path) => (m.files[path] === undefined ? { code: 1, stdout: "", stderr: `cat: ${path}: No such file or directory\n` } : ok(m.files[path]));
  if (cmd === "printenv") return ok(`${m.home}\n`);
  if (cmd === "cat") return cat(args.at(-1));
  if (cmd === "sh" && args[1] === supplier.POLL) {
    const out = [];
    const ran = (r) => [`${r.code} ${r.stdout.replace(/\n/g, "")}`, r.stderr.split("\n")[0]];
    for (let i = 3; i + 4 <= args.length; i += 4) {
      const [id, pid, file, dir] = args.slice(i, i + 4);
      out.push(...ran(m.hcGot[id] ?? { code: 1, stdout: "", stderr: "no such terminal\n" }), ...(pid ? ran(cat(`${m.home}/.claude/sessions/${pid}.json`)) : ["", ""]), file && m.disk[file] !== undefined ? `${bytes(file).length} ${m.inodes[file] ?? 1}` : "", dir ? (m.disk[dir] === undefined ? "0" : "1") : "");
    }
    return ok(out.map((l) => `${l}\n`).join(""));
  }
  if (cmd === "dd") {
    const [file, , skip, count] = args.map((a) => a.slice(a.indexOf("=") + 1));
    return m.disk[file] === undefined ? { code: 1, stdout: "", stderr: "dd: failed to open" } : ok(bytes(file).subarray(Number(skip), Number(skip) + Number(count)).toString());
  }
  if (cmd === "sh" && args[1] === supplier.PINNED_GREP) {
    const [upTo, file, pattern] = args.slice(3);
    const lines = bytes(file).subarray(0, Number(upTo)).toString().split("\n").filter((l) => l.includes(pattern));
    return lines.length ? ok(lines.map((l) => `${l}\n`).join("")) : { code: 1, stdout: "", stderr: "" };
  }
  if (cmd === "tail" && args[1].startsWith("+")) return ok(bytes(args.at(-1)).subarray(Number(args[1].slice(1)) - 1).toString());
  if (cmd === "stat") return m.disk[args.at(-1)] === undefined ? { code: 1, stdout: "", stderr: "stat: cannot stat" } : ok(`${args[1].replace("%s", bytes(args.at(-1)).length).replace("%i", m.inodes[args.at(-1)] ?? 1)}\n`);
  if (cmd === "python3" && args[0] === "-Ic") {
    if (args[1] === supplier.CODEX_SESSION) return m.codex.sessions[args[2]];
    if (args[1] === supplier.CODEX_LIMITS) return args[2] === "account/read" ? m.codex?.account ?? ok('{"email":null}') : m.codex.limits;
  }
  if (cmd === "claude") return args[0] === "-p" ? m.usageRun : m.auth;
  if (cmd === "git" || cmd === "env") return m.git[(cmd === "env" ? args.slice(2) : args)[HARDENED.length]];
  return onDisk(m, cmd, args);
}

const hereOf = (host) => ({
  home: host.home(), files: host.files, disk: host.disk, inodes: host.inodes, environ: host.environ, findRun: host.findRun, hold: host.hold,
  hcGot: host.hcGot, git: host.git, usageRun: host.usageRun, auth: host.auth, codex: host.codex,
});

function fakeHost() {
  const w = world();
  const host = {
    spaceList: w.spaces,
    terminalList: w.terminals,
    focusedValue: { space: "s1", tab: "tab1", pane: "p1", terminal: "t1", cwd: "/home/u/dotfiles" },
    notes: [],
    runs: [],
    overlays: [],
    reads: [],
    execs: [],
    files: { [SHIPPED]: UPSTREAM, [BASE]: UPSTREAM },
    git: {
      config: { code: 1, stdout: "", stderr: "" },
      status: { code: 0, stdout: STATUS_OK, stderr: "" },
      "rev-parse": { code: 0, stdout: "/home/u/dotfiles/.git\n", stderr: "" },
      "symbolic-ref": { code: 0, stdout: "refs/heads/main\n", stderr: "" },
      "for-each-ref": { code: 0, stdout: "refs/remotes/origin/main\n", stderr: "" },
      "rev-list": { code: 0, stdout: "1\t2\n", stderr: "" },
    },
    auth: { code: 0, stdout: '{"loggedIn":true,"authMethod":"claude.ai","email":"someone@example.com"}', stderr: "" },
    usageRun: { code: 0, stdout: USAGE_OUT, stderr: "" },
    disk: {},
    inodes: {},
    environ: {},
    remotes: {},
    hcCalls: [],
    hcGot: {},
    hc: async (args) => {
      host.hcCalls.push(args);
      if (args[0] === "get") return host.hcGot[args[1]] ?? { code: 1, stdout: "", stderr: "no such terminal" };
      const t = host.terminalList.find((x) => x.address === args[1]);
      for (const kv of args.slice(2)) {
        const [k, ...v] = kv.split("=");
        if (v.join("=") === "") delete t.labels[k];
        else t.labels[k] = v.join("=");
      }
      return { code: 0, stdout: "", stderr: "" };
    },
    home: () => "/home/u",
    spaces: () => host.spaceList,
    agents: () => [],
    terminals: () => host.terminalList,
    machineList: [{ name: null, layout: "ready" }, { name: "vps", layout: "ready" }],
    machines: () => host.machineList,
    focused: () => host.focusedValue,
    theme: () => THEME,
    run: (name, args) => host.runs.push([name, args]),
    keys: () => [{ section: "global", keys: "ctrl-shift-p", action: "app.palette" }],
    windowValue: { platform: "linux", visible: true },
    window: () => host.windowValue,
    exec: async (cmd, args, opts) => {
      host.execs.push([cmd, args, opts ?? null]);
      if (host.remotes[opts?.on]) return onMachine(host.remotes[opts.on], cmd, args);
      return onMachine(hereOf(host), cmd, args);
    },
    readTextFile: async (path, opts) => {
      host.reads.push([path, opts?.on ?? null]);
      const m = host.remotes[opts?.on];
      if (m?.down) throw new Error(m.down);
      const now = (m ? m.files : host.files)[path];
      if (now instanceof Error) throw now;
      return now ?? null;
    },
    writeTextFile: async () => {
      throw new Error("the status bar writes no file");
    },
    appHome: () => "/fake-home",
    checking: () => false,
    notify: (n) => host.notes.push(n),
    openOverlay: (spec) => (host.overlays.push(spec), `overlay-${host.overlays.length}`),
    propsValue: {},
    props: () => host.propsValue,
    sharedValues: {},
    shared: (key) => host.sharedValues[key] ?? null,
    setShared: (key, value) => {
      host.sharedValues[key] = value;
      return null;
    },
    settingsValue: { font_family: "Mono" },
    settings: () => host.settingsValue,
    div: () => element("div"),
    h_flex: () => element("h_flex"),
    v_flex: () => element("v_flex"),
    svg: (path) => element("svg").path(path),
    image: (path) => element("image").path(path),
  };
  return host;
}

async function settle() {
  for (let i = 0; i < 30; i++) await new Promise((r) => setImmediate(r));
}

function fakeCx() {
  const cx = { notified: 0, timers: [] };
  return Object.assign(cx, {
    spawn: (fn) => Promise.resolve().then(() => fn(cx)),
    notify: () => {
      cx.notified++;
    },
    stop_propagation() {},
    timer: {
      every: (ms, fn) => (cx.timers.push({ ms, fn }), { cancel() {} }),
      after: (ms, fn) => (cx.timers.push({ ms, fn, once: true }), { cancel() {} }),
    },
  });
}

// What the status bar says on the console while `fn` runs.
async function consoleWarnings(fn) {
  const warned = [];
  const warn = console.warn;
  console.warn = (...args) => warned.push(args.join(" "));
  try {
    await fn();
  } finally {
    console.warn = warn;
  }
  return warned;
}

let imports = 0;
const barModule = async (file = join(barDir, "main.js")) => import(`${pathToFileURL(file).href}?start=${++imports}`);
const supplier = await barModule();
registerCodexTests(supplier);

async function withClock(seconds, fn) {
  const now = Date.now;
  Date.now = () => seconds * 1000;
  try {
    return await fn();
  } finally {
    Date.now = now;
  }
}

// A started status bar at NOW; `render` draws it and lets what it started settle.
async function statusBar({ host = fakeHost(), mod } = {}) {
  mod ??= await barModule();
  globalThis.__barHost = host;
  const view = new mod.default();
  const cx = fakeCx();
  await withClock(NOW, async () => {
    view.init({}, cx);
    await settle();
  });
  // A drawn element answers every property, then() too: it would pass for a promise.
  const render = async () => {
    const { out } = await withClock(NOW, async () => {
      const drawn = sized(view.render(cx));
      await settle();
      return { out: drawn };
    });
    out.then = undefined;
    return out;
  };
  return { host, view, cx, render, mod };
}

function chainTo(el, pick) {
  if (!el || typeof el === "string") return null;
  if (pick(el)) return [el];
  for (const kid of el.kids) {
    const below = chainTo(kid, pick);
    if (below) return [el, ...below];
  }
  return null;
}
const byId = (el, id) => chainTo(el, (e) => e.with.id?.[0] === id)?.at(-1) ?? null;
const idOf = (el) => (typeof el === "string" ? null : el.with.id?.[0] ?? null);
const texts = (el) => (typeof el === "string" ? [el] : el.kids.flatMap(texts));
const all = (el, pick) => (typeof el === "string" ? [] : [...(pick(el) ? [el] : []), ...el.kids.flatMap((k) => all(k, pick))]);
const clickOf = (el) => el.calls.find((c) => c[0] === "on_click")?.[1];
const drawn = (el) => (typeof el === "string" ? el : {
  kind: el.kind,
  calls: el.calls.map(([name, ...args]) => [name, ...args.map((a) => (typeof a === "function" ? "fn" : a))]),
  kids: el.kids.map(drawn),
});
// git as the status bar runs it, its hardening taken off and checked.
const HARDENED = ["--no-optional-locks", "--no-lazy-fetch", "-c", "core.fsmonitor=false", "-c", "core.untrackedCache=false", "-c", "safe.bareRepository=explicit"];
const gitAsks = (host) => host.execs.filter(([cmd]) => cmd === "git" || cmd === "env").map(([cmd, args, opts]) => {
  const argv = cmd === "env" && args[0] === "LC_ALL=C" ? args.slice(1) : [cmd, ...args];
  assert.deepEqual(argv.slice(0, HARDENED.length + 1), ["git", ...HARDENED], "every git call: no fsmonitor, no untracked cache, no optional locks, no lazy fetch, no bare repo it was not pointed at");
  return ["git", argv.slice(HARDENED.length + 1), opts];
});
const FILTERS = ["config", "--show-scope", "--includes", "--get-regexp", "^filter\\..*\\.(clean|smudge|process)$"];

// ---- The copy of herdr's workspace-status mod ----

const BLOCKS = ["compare", "usage", "read", "git", "supply", "bar"];

// What the status bar changes in herdr's workspace-status mod besides its
// marked blocks: a port applies these to herdr's new main.js.
const STATUS_LINES = [
  ["-", "import { View, div, svg } from \"gpui-kit\";"],
  ["-", "import { h_flex } from \"gpui-base\";"],
  ["-", "import { spaces, agents, theme, run, window, keys } from \"herdr\";"],
  ["+", "import { View, div, svg, image } from \"gpui-kit\";"],
  ["+", "import { h_flex, v_flex } from \"gpui-base\";"],
  ["+", "import { spaces, agents, theme, run, window, keys, focused, terminals, machines, exec, hc, home, readTextFile, appHome, checking, notify, openOverlay, closeOverlay, props, settings, shared, setShared } from \"herdr\";"],
  ["+", "  init(_props, cx) {"],
  ["+", "    startBar(this, cx);"],
  ["+", "  }"],
  ["+", ""],
  ["+", "  async close() {"],
  ["+", "    if (props()?.card) cardClosed();"],
  ["+", "  }"],
  ["+", ""],
  ["-", "  render() {"],
  ["+", "  render(cx) {"],
  ["+", "    if (props()?.card) return card(this, t);"],
  ["+", "    if (this.card && shared(CARD_KEY) === this.card.id) this.card = null;"],
  ["+", "    this.zones = new Set();"],
  ["+", "    this.usageNow = usageByTerminal();"],
  ["+", "    const use = this.usageNow.get(focused()?.terminal) ?? null;"],
  ["+", "    seeGit(this, cx);"],
  ["-", "    return h_flex().size_full().px(14).gap(16).items_center().bg(t.chrome).border_t(1).border_color(t.border).text_size(11.8).text_color(t.muted)"],
  ["+", "    const bar = h_flex().size_full().px(14).gap(16).items_center().bg(t.chrome).border_t(1).border_color(t.border).text_size(11.8).text_color(t.muted)"],
  ["-", "      .when(Boolean(space?.branch), el => el.child(label(\"branch\", space.branch)))"],
  ["+", "      .children(gitParts(this, t, space?.branch ? label(\"branch\", space.branch) : null, use))"],
  ["+", "      .children(paneParts(this, t, use))"],
  ["+", "      .children(limitParts(this, t, use))"],
  ["+", "    closeCardOfGoneZone(this);"],
  ["+", "    return bar;"],
];

test("the status bar is herdr's workspace-status mod as upstream/main.js holds it, with its lines and its marked blocks alone, and its mod.json names herdr's workspace-status mod and a version as what it is cloned from", () => {
  const copy = readFileSync(join(barDir, "main.js"), "utf8");
  const blocks = BLOCKS.map((name) => markedCopy(join(barDir, "main.js"), name));
  assert.ok(blocks.every(Boolean), BLOCKS.join(", "));
  const rest = blocks.reduce((text, block) => text.replace(`${block}// ---- end ${block.match(/^\/\/ ---- ([^:]+):/)[1]} ----\n\n`, ""), copy);
  assert.equal(rest.match(/^\/\/ ---- /gm), null, "no other marked block");
  assert.deepEqual(lineDiff(UPSTREAM.split("\n"), rest.split("\n")), STATUS_LINES);
  const { name, version } = JSON.parse(readFileSync(join(barDir, "mod.json"), "utf8")).cloned_from;
  assert.equal(name, "workspace-status");
  assert.ok(typeof version === "string" && version.trim() !== "", `a version: ${version}`);
});

test("the side bar and the status bar hold the same usage block", () => {
  const block = markedCopy(join(barDir, "main.js"), "usage");
  assert.ok(block?.includes("export function readUsage(labels) {"), "the status bar has the usage block");
  assert.equal(markedCopy(join(modsDir, "side-bar/main.js"), "usage"), block);
});

test("the side bar, the status bar and the file popup hold the same read block", () => {
  const block = markedCopy(join(barDir, "main.js"), "read");
  assert.ok(block?.includes(`const READ = ${JSON.stringify(HARDENED).replaceAll(",", ", ")};`), "the status bar's read block holds the overrides its git calls carry");
  for (const mod of ["side-bar", "file-popup"]) assert.equal(markedCopy(join(modsDir, `${mod}/main.js`), "read"), block, mod);
});

test("the status bar and the file popup hold the same git block", () => {
  const block = markedCopy(join(barDir, "main.js"), "git");
  assert.ok(block?.includes("async function repoFilter(cwd, on) {"), "the status bar has the git block");
  assert.equal(markedCopy(join(modsDir, "file-popup/main.js"), "git"), block);
});

test("the personal layout shows the status bar in the status block, in place of herdr's workspace-status", () => {
  const layout = JSON.parse(readFileSync(join(appDir, "layouts/personal.json"), "utf8"));
  const mods = [];
  const walk = (n) => {
    if (n.id === "status") assert.deepEqual([n.content, n.size], [{ mod: "status-bar" }, { px: 28 }]);
    if (n.content?.mod) mods.push(n.content.mod);
    (n.children ?? []).forEach(walk);
  };
  walk(layout);
  assert.ok(mods.includes("status-bar"));
  assert.ok(!mods.includes("workspace-status"));
});

const notices = (host) => host.notes.map((n) => [n.title, n.body, n.level]);
const SAID = {
  changed: ["herdr changed its workspace-status mod", 'Port the change to the copy (mods/status-bar): README, "herdr app".', "warning"],
  shipped: ["herdr has no workspace-status mod at mods/workspace-status any more", 'Check the copy (mods/status-bar): README, "herdr app".', "warning"],
  base: ["The copy of herdr's workspace-status mod (mods/status-bar) has lost its base", 'Without upstream/main.js it cannot compare itself with herdr\'s workspace-status mod: README, "herdr app".', "warning"],
};

test("UI: at start the status bar says when herdr's workspace-status mod is no longer its base or one of the two is missing, once a start, and nothing while it is", async () => {
  for (const [name, files, said] of [
    ["the same", { [SHIPPED]: UPSTREAM, [BASE]: UPSTREAM }, []],
    ["herdr's changed", { [SHIPPED]: `${UPSTREAM}// next\n`, [BASE]: UPSTREAM }, [SAID.changed]],
    ["herdr's missing", { [BASE]: UPSTREAM }, [SAID.shipped]],
    ["the base missing", { [SHIPPED]: UPSTREAM }, [SAID.base]],
  ]) {
    const host = fakeHost();
    host.files = files;
    const { mod } = await statusBar({ host });
    assert.deepEqual(notices(host), said, name);
    const again = fakeHost();
    again.files = files;
    await statusBar({ host: again, mod });
    assert.deepEqual(notices(again), [], `${name}: a second copy of the same start`);
  }
});

test("UI: under herdr-app check the status bar reads nothing, runs nothing and starts no timer", async () => {
  const host = fakeHost();
  host.checking = () => true;
  host.windowValue = null;
  const { cx, render } = await statusBar({ host });
  await render();
  assert.deepEqual([host.reads, host.execs, cx.timers, host.notes], [[], [], [], []]);
});

test("UI: with no usage labels and the focus on no terminal the status bar draws as herdr's workspace-status mod draws it", async () => {
  const host = fakeHost();
  host.terminalList = [];
  host.focusedValue = { space: "s1", tab: "tab1", pane: "m1", terminal: null, cwd: null };
  const mine = await (await statusBar({ host })).render();
  const herdrs = await barModule(join(barDir, "upstream/main.js"));
  globalThis.__barHost = fakeHost();
  const theirs = new herdrs.default().render();
  assert.deepEqual(drawn(mine), drawn(theirs));
  assert.deepEqual(gitAsks(host), [], "no git for a pane that is no terminal");
});

test("UI: the palette hint names the palette's key as herdr's workspace-status mod does, on Linux and on macOS, and says commands alone without one", async () => {
  const hint = async (platform, keys) => {
    const host = fakeHost();
    host.windowValue = { platform, visible: true };
    host.keys = () => keys;
    return texts(byId(await (await statusBar({ host })).render(), "palette"));
  };
  const palette = (keys) => [{ section: "global", keys, action: "app.palette" }];
  assert.deepEqual(await hint("linux", palette("ctrl-shift-p")), ["Ctrl ⇧ P  commands"]);
  assert.deepEqual(await hint("macos", palette("cmd-shift-p")), ["⇧⌘P  commands"]);
  assert.deepEqual(await hint("linux", palette("ctrl-k ctrl--")), ["Ctrl K, Ctrl -  commands"]);
  assert.deepEqual(await hint("linux", []), ["commands"]);
});

// ---- Git ----

test("UI: after herdr's branch the focused pane's git as one sign each: ± in working's colour for changed files, ↑ and ↓ with how many commits ahead and behind, no dot the agents' could be taken for; asked in the pane's folder on its machine", async () => {
  const { host, render } = await statusBar();
  let bar = await render();
  bar = await render();
  const git = byId(bar, "git");
  assert.deepEqual(git.kids.map((k) => [texts(k)[0], k.with.text_color?.[0] ?? null]), [["±", "#working"], ["↑2", "#done"]]);
  assert.deepEqual([git.with.text_size, git.with.font_family, git.with.gap, git.with.tooltip], [[11], ["Mono"], [6], undefined]);
  assert.ok(!texts(git).some((x) => x.includes("●")), "no dot");
  const zone = byId(bar, "git-zone");
  assert.deepEqual([texts(zone.kids[0]), zone.kids[1]], [["main", "→", "feature/side-bar"], git], "after herdr's branch and the worktree");
  assert.ok(texts(bar.kids[bar.kids.indexOf(zone) + 1]).some((x) => x.includes("agent")), "before the agents");
  assert.deepEqual(host.execs.filter(([cmd]) => cmd !== "claude").map(([cmd, args]) => [cmd, ...args]), [
    ["git", ...HARDENED, ...FILTERS],
    ["env", "LC_ALL=C", "git", ...HARDENED, "rev-parse", "--absolute-git-dir"],
    ["git", ...HARDENED, "status", "--porcelain=v2", "--branch", "--ignore-submodules=dirty"],
  ], "git with its config overrides, rev-parse in the C locale, nothing else is run");
  assert.deepEqual(gitAsks(host), [
    ["git", FILTERS, { cwd: "/home/u/dotfiles", on: null }],
    ["git", ["rev-parse", "--absolute-git-dir"], { cwd: "/home/u/dotfiles", on: null }],
    ["git", ["status", "--porcelain=v2", "--branch", "--ignore-submodules=dirty"], { cwd: "/home/u/dotfiles", on: null }],
  ]);
  host.focusedValue = { space: "s2", tab: "tab2", pane: "p4", terminal: "vps/t4", cwd: "/srv/homelab" };
  await render();
  assert.deepEqual(gitAsks(host).slice(3).map(([, args, opts]) => [args[0], opts]), [["config", { cwd: "/srv/homelab", on: "vps" }], ["rev-parse", { cwd: "/srv/homelab", on: "vps" }], ["status", { cwd: "/srv/homelab", on: "vps" }]]);
  assert.ok(host.reads.some(([path, on]) => path === "/home/u/dotfiles/.git/MERGE_HEAD" && on === null));
});

test("UI: git's state comes first in the blocked colour; no upstream and a detached HEAD have no sign; ± in working's colour for untracked files alone too; nothing in a folder that is no repo", async () => {
  const cases = [
    [{ "/g/MERGE_HEAD": "abc\n" }, STATUS_OK, ["MERGING", "±", "↑2"]],
    [{ "/g/rebase-merge/head-name": "refs/heads/x\n", "/g/rebase-merge/msgnum": "2\n", "/g/rebase-merge/end": "5\n" }, "# branch.head (detached)\n", ["REBASE 2/5"]],
    [{ "/g/rebase-apply/next": "1\n", "/g/rebase-apply/last": "3\n" }, "# branch.head (detached)\n", ["REBASE 1/3"]],
    [{ "/g/rebase-merge/head-name": "refs/heads/x\n" }, "# branch.head (detached)\n", ["REBASE"]],
    [{ "/g/CHERRY_PICK_HEAD": "x" }, "# branch.head main\n? new\n", ["CHERRY-PICK", "±"]],
    [{ "/g/REVERT_HEAD": "x" }, "# branch.head main\n# branch.upstream o/main\n# branch.ab +0 -0\n", ["REVERT"]],
    [{ "/g/BISECT_LOG": "x" }, "# branch.head main\n# branch.upstream o/main\n# branch.ab +0 -3\n", ["BISECT", "↓3"]],
  ];
  for (const [files, status, want] of cases) {
    const host = fakeHost();
    Object.assign(host.files, files);
    Object.assign(host.git, { status: { code: 0, stdout: status, stderr: "" }, "rev-parse": { code: 0, stdout: "/g\n", stderr: "" } });
    const { render } = await statusBar({ host });
    await render();
    const git = byId(await render(), "git");
    assert.deepEqual(git.kids.map((k) => texts(k)[0]), want, JSON.stringify(files));
    assert.equal(git.kids[0].with.text_color[0], "#blocked");
    const colour = { "±": "#working", "↑": "#done", "↓": "#working" };
    for (const k of git.kids.slice(1)) assert.equal(k.with.text_color[0], colour[texts(k)[0][0]], texts(k)[0]);
  }
  const host = fakeHost();
  host.git.status = { code: 0, stdout: "# branch.head main\n# branch.upstream o/main\n# branch.ab +0 -0\n? new\n", stderr: "" };
  const only = await statusBar({ host });
  await only.render();
  assert.deepEqual(byId(await only.render(), "git").kids.map((k) => [texts(k)[0], k.with.text_color[0]]), [["±", "#working"]], "untracked files alone");
  const clean = fakeHost();
  clean.git.status = { code: 0, stdout: "# branch.head main\n# branch.upstream o/main\n# branch.ab +0 -0\n", stderr: "" };
  const none = await statusBar({ host: clean });
  await none.render();
  assert.equal(byId(await none.render(), "git"), null, "clean and even: no git part");
  const warned = await consoleWarnings(async () => {
    const host = fakeHost();
    host.git.status = { code: 128, stdout: "", stderr: "fatal: not a git repository" };
    host.git["rev-parse"] = { code: 128, stdout: "", stderr: "fatal: not a git repository (or any of the parent directories): .git" };
    const { render } = await statusBar({ host });
    await render();
    assert.equal(byId(await render(), "git"), null);
  });
  assert.deepEqual(warned, [], "no repo is no failure");
});

test("UI: a rev-parse that refuses the folder, a config git cannot read among them, or a git status or symbolic-ref that fails in a repo shows no git part and is said on the console once for that folder; a failed for-each-ref or rev-list is said nowhere", async () => {
  const FILTER = { code: 0, stdout: "local\tfilter.x.clean cat\n", stderr: "" };
  for (const [name, more, files, said] of [
    ["status fails in a repo", { status: { code: 128, stdout: "", stderr: "fatal: index file corrupt\nmore" } }, {}, "fatal: index file corrupt"],
    ["status fails without a word", { status: { code: 2, stdout: "", stderr: "" } }, {}, "git status failed with 2"],
    ["rev-parse refuses the folder", { "rev-parse": { code: 128, stdout: "", stderr: "fatal: cannot use bare repository '/home/u/dotfiles/x'" } }, {}, "fatal: cannot use bare repository '/home/u/dotfiles/x'"],
    ["a git that knows no --no-lazy-fetch", { "rev-parse": { code: 129, stdout: "", stderr: "unknown option: --no-lazy-fetch" } }, {}, "unknown option: --no-lazy-fetch"],
    ["a config git cannot read, as real git fails on it", { config: { code: 128, stdout: "", stderr: "fatal: bad config line 6 in file .git/config" }, "rev-parse": { code: 128, stdout: "", stderr: "fatal: bad config line 6 in file .git/config" } }, {}, "fatal: bad config line 6 in file .git/config"],
    ["symbolic-ref fails while merging, filtered", { config: FILTER, "symbolic-ref": { code: 128, stdout: "", stderr: "fatal: ref HEAD is not a symbolic ref" } }, { "/home/u/dotfiles/.git/MERGE_HEAD": "abc\n" }, "fatal: ref HEAD is not a symbolic ref"],
  ]) {
    const warned = await consoleWarnings(async () => {
      const host = fakeHost();
      Object.assign(host.git, more);
      Object.assign(host.files, files);
      const { cx, render } = await statusBar({ host });
      await render();
      assert.equal(byId(await render(), "git"), null, name);
      await withClock(NOW + 10, async () => {
        cx.timers.find((t) => t.ms === 10000).fn(cx);
        await settle();
      });
    });
    assert.deepEqual(warned, [`status-bar: git in /home/u/dotfiles failed: ${said}`], name);
  }
  for (const failed of ["for-each-ref", "rev-list"]) {
    const warned = await consoleWarnings(async () => {
      const host = fakeHost();
      Object.assign(host.git, { config: FILTER, [failed]: { code: 128, stdout: "", stderr: "fatal: bad revision" } });
      const { render } = await statusBar({ host });
      await render();
      assert.notEqual(byId(await render(), "git"), null, failed);
    });
    assert.deepEqual(warned, [], failed);
  }
});

test("UI: a repo whose own config names a filter command gets no git status, which would run it: no file counts, ±? in their place, and the git state and how far the branch is from its upstream, from symbolic-ref, for-each-ref and rev-list; the system's and the user's filters count as none, a filter check that fails as one", async () => {
  const subs = (host) => gitAsks(host).map(([, args]) => args[0]);
  const shown = async (config, more = {}) => {
    const host = fakeHost();
    Object.assign(host.git, { config }, more);
    const { render } = await statusBar({ host });
    await render();
    const git = byId(await render(), "git");
    return [git && git.kids.map((k) => texts(k)[0]), subs(host)];
  };
  const filter = (scope) => ({ code: 0, stdout: `${scope}\tfilter.x.clean sh -c 'touch PWNED; cat'\n`, stderr: "" });
  const BRANCH_ONLY = ["config", "rev-parse", "symbolic-ref", "for-each-ref", "rev-list"];
  for (const scope of ["local", "worktree", "command"]) {
    assert.deepEqual(await shown(filter(scope)), [["±?", "↑1", "↓2"], BRANCH_ONLY], scope);
  }
  assert.deepEqual(await shown({ code: 128, stdout: "", stderr: "fatal: bad config line 1" }), [["±?", "↑1", "↓2"], BRANCH_ONLY], "a filter check that fails");
  const trusted = { code: 0, stdout: "global\tfilter.lfs.clean git-lfs clean -- %f\nsystem\tfilter.lfs.process git-lfs filter-process\n", stderr: "" };
  assert.deepEqual(await shown(trusted), [["±", "↑2"], ["config", "rev-parse", "status"]], "git-lfs in the user's config");
  const host = fakeHost();
  host.git.config = filter("local");
  await (await statusBar({ host })).render();
  assert.deepEqual(gitAsks(host).slice(2), [
    ["git", ["symbolic-ref", "-q", "HEAD"], { cwd: "/home/u/dotfiles", on: null }],
    ["git", ["for-each-ref", "--format=%(upstream)", "refs/heads/main"], { cwd: "/home/u/dotfiles", on: null }],
    ["git", ["rev-list", "--left-right", "--count", "HEAD...refs/remotes/origin/main"], { cwd: "/home/u/dotfiles", on: null }],
  ]);
  assert.deepEqual(await shown(filter("local"), { "for-each-ref": { code: 0, stdout: "\n", stderr: "" } }), [["±?"], ["config", "rev-parse", "symbolic-ref", "for-each-ref"]], "no upstream");
  assert.deepEqual(await shown(filter("local"), { "rev-list": { code: 128, stdout: "", stderr: "fatal: bad revision" } }), [["±?"], BRANCH_ONLY], "an upstream that is gone");
  assert.deepEqual(await shown(filter("local"), { "symbolic-ref": { code: 1, stdout: "", stderr: "" } }), [["±?"], ["config", "rev-parse", "symbolic-ref"]], "a detached HEAD");
  for (const [name, more, files, want] of [
    ["merging", {}, { "/home/u/dotfiles/.git/MERGE_HEAD": "abc\n" }, ["MERGING", "±?", "↑1", "↓2"]],
    ["rebasing, detached", { "symbolic-ref": { code: 1, stdout: "", stderr: "" } }, { "/home/u/dotfiles/.git/rebase-merge/msgnum": "2\n", "/home/u/dotfiles/.git/rebase-merge/end": "5\n" }, ["REBASE 2/5", "±?"]],
  ]) {
    const host = fakeHost();
    Object.assign(host.git, { config: filter("local") }, more);
    Object.assign(host.files, files);
    const { render } = await statusBar({ host });
    await render();
    assert.deepEqual(byId(await render(), "git").kids.map((k) => texts(k)[0]), want, `${name}: the state still shows`);
  }
});

test("UI: ±? is dim and comes after the state, and the git card says why the counts were not read; a filter check that fails is said on the console once for that folder", async () => {
  for (const [config, note, said] of [
    [{ code: 0, stdout: "local\tfilter.x.clean cat\n", stderr: "" }, "±?: its git config names a filter, which git status would run", []],
    [{ code: 128, stdout: "", stderr: "fatal: bad config line 1\nmore" }, "±?: git's check for a filter command failed", ["status-bar: git in /home/u/dotfiles failed in its filter check: fatal: bad config line 1"]],
  ]) {
    const warned = await consoleWarnings(async () => {
      const host = fakeHost();
      host.git.config = config;
      const { cx, render, mod } = await statusBar({ host });
      await render();
      const bar = await render();
      assert.deepEqual(byId(bar, "git").kids.map((k) => [texts(k)[0], k.with.text_color[0]]), [["±?", "#dim"], ["↑1", "#done"], ["↓2", "#working"]]);
      const card = await gitCardFrom(host, bar, mod);
      assert.deepEqual([texts(byId(card, "card-git-changes")), texts(byId(card, "card-git-changes-note"))], [["changes", "not read"], [note]]);
      await withClock(NOW + 10, async () => {
        cx.timers.find((t) => t.ms === 10000).fn(cx);
        await settle();
      });
    });
    assert.deepEqual(warned, said);
  }
});

// The git card the bar opens from its git zone, drawn.
async function gitCardFrom(host, bar, mod) {
  host.closeOverlay ??= () => null;
  hoverOver(byId(bar, "git-zone"), { x: 300, y: 700, width: 60, height: 20 });
  const spec = host.overlays.at(-1);
  const cardHost = fakeHost();
  cardHost.propsValue = { ...spec.props, overlay: "o1" };
  const card = await (await statusBar({ host: cardHost, mod })).render();
  globalThis.__barHost = host;
  return card;
}

test("UI: the pointer over the git part opens the git card above it, left-aligned, as high as its rows draw: the branch, the worktree of the focused pane's agent, then the upstream with commits ahead and behind and the file counts, each of these three with a line saying what it means; leaving closes it", async () => {
  const { host, render, mod } = await statusBar();
  host.closed = [];
  host.closeOverlay = (id) => (host.closed.push(id), null);
  await render();
  const bar = await render();
  const card = await gitCardFrom(host, bar, mod);
  const spec = host.overlays.at(-1);
  const drawnH = 2 * card.with.py[0] + card.kids.reduce((a, k) => a + k.with.h[0], 0) + (card.kids.length - 1) * card.with.gap[0];
  assert.deepEqual([spec.mod, spec.kind, spec.width, spec.at], ["status-bar", "window", card.with.w[0], { x: 300, y: 700 - (drawnH + 6) }]);
  assert.deepEqual(texts(byId(card, "card-head")), ["Git", "dotfiles"]);
  assert.deepEqual(card.kids.slice(1).map((k) => texts(k)), [
    ["branch", "main"],
    ["worktree", "feature/side-bar"], ["where this session's agents work"],
    ["upstream", "2 ahead, 0 behind"], ["↑ commits to push, ↓ commits to pull"],
    ["changes", "2 staged · 2 modified · 2 untracked"], ["±: something is staged, modified or untracked"],
  ]);
  leave(byId(bar, "git-zone"));
  assert.deepEqual(host.closed, ["overlay-1"]);
});

test("UI: the git card names a merge or rebase under way in blocked's colour, its other rows in the text colour, a detached HEAD, a branch without upstream, and the branch symbolic-ref names where the counts are not read; it runs and reads nothing itself", async () => {
  const shown = async (more, files = {}) => {
    const host = fakeHost();
    Object.assign(host.git, more);
    Object.assign(host.files, files);
    const { render, mod } = await statusBar({ host });
    await render();
    const card = await gitCardFrom(host, await render(), mod);
    return Object.fromEntries(card.kids.slice(1).map((k) => [idOf(k), [texts(k), k.kids[1]?.with?.text_color?.[0] ?? null]]));
  };
  const merging = await shown({}, { "/home/u/dotfiles/.git/MERGE_HEAD": "abc\n" });
  assert.deepEqual([merging["card-git-state"], merging["card-git-state-note"][0]], [[["in progress", "MERGING"], "#blocked"], ["a merge waits for its commit"]]);
  assert.deepEqual(["branch", "upstream", "changes"].map((id) => merging[`card-git-${id}`][1]), ["#foreground", "#foreground", "#foreground"], "the other rows' values in the text colour");
  const rebasing = await shown({}, { "/home/u/dotfiles/.git/rebase-merge/msgnum": "2\n", "/home/u/dotfiles/.git/rebase-merge/end": "5\n" });
  assert.deepEqual([rebasing["card-git-state"], rebasing["card-git-state-note"][0]], [[["in progress", "REBASE 2/5"], "#blocked"], ["a rebase is under way"]]);
  const detached = await shown({ status: { code: 0, stdout: "# branch.head (detached)\n? new\n", stderr: "" } });
  assert.deepEqual([detached["card-git-branch"][0], detached["card-git-branch-note"][0], detached["card-git-upstream"]], [["branch", "detached HEAD"], ["HEAD is on a commit, not a branch"], undefined]);
  const alone = await shown({ status: { code: 0, stdout: "# branch.head topic\n? new\n", stderr: "" } });
  assert.deepEqual([alone["card-git-branch"][0], alone["card-git-upstream"][0], alone["card-git-upstream-note"][0]], [["branch", "topic"], ["upstream", "none"], ["this branch tracks no remote branch"]]);
  const filtered = await shown({ config: { code: 0, stdout: "local\tfilter.x.clean cat\n", stderr: "" } });
  assert.deepEqual([filtered["card-git-branch"][0], filtered["card-git-upstream"][0]], [["branch", "main"], ["upstream", "1 ahead, 2 behind"]]);
  const host = fakeHost();
  host.propsValue = { card: true, git: { branch: true, head: "main", upstream: false, ahead: 0, behind: 0, staged: 1, modified: 0, untracked: 0, unread: null, state: null, folder: "x", on: null }, overlay: "o1" };
  const { cx, render } = await statusBar({ host });
  await render();
  assert.deepEqual([host.execs, host.reads, cx.timers], [[], [], []], "no git, no claude auth status, no file, no timer");
});

test("UI: git is asked again when the focus moves to another folder and every 10 s while the window is seen; not while it is not seen, nor on a render within the 10 s", async () => {
  const { host, cx, render } = await statusBar();
  await render();
  await render();
  const statusAsks = () => gitAsks(host).filter(([, args]) => args[0] === "status").length;
  assert.equal(statusAsks(), 1, "once for the focused folder");
  const timer = cx.timers.find((t) => t.ms === 10000);
  assert.ok(timer, "a 10 s timer");
  const fire = async () => {
    await withClock(NOW + 10, async () => {
      timer.fn(cx);
      await settle();
    });
  };
  await fire();
  assert.equal(statusAsks(), 2, "the timer while seen");
  host.windowValue = { platform: "linux", visible: false };
  await fire();
  host.focusedValue = { ...host.focusedValue, cwd: "/home/u/notes" };
  await render();
  assert.equal(statusAsks(), 2, "not seen: neither the timer nor a focus move asks");
  host.windowValue = { platform: "linux", visible: true };
  await render();
  assert.equal(statusAsks(), 3, "seen again: the place it has not asked about");
  assert.equal(gitAsks(host).at(-1)[2].cwd, "/home/u/notes");
});

test("UI: git that cannot be run drops the git part it showed, said on the console once for that folder", async () => {
  const warned = await consoleWarnings(async () => {
    const { host, cx, render } = await statusBar();
    await render();
    assert.notEqual(byId(await render(), "git"), null);
    const exec = host.exec;
    host.exec = async (cmd, args, opts) => (cmd === "git" || cmd === "env" ? Promise.reject(new Error("spawn git ENOENT")) : exec(cmd, args, opts));
    const timer = cx.timers.find((t) => t.ms === 10000);
    for (const at of [NOW + 10, NOW + 20]) {
      await withClock(at, async () => {
        timer.fn(cx);
        await settle();
      });
    }
    assert.equal(byId(await render(), "git"), null);
  });
  assert.deepEqual(warned, ["status-bar: git in /home/u/dotfiles failed: spawn git ENOENT"]);
});

test("UI: a render reads the terminals once for their usage labels", async () => {
  const { host, render } = await statusBar();
  const list = host.terminals;
  let asked = 0;
  host.terminals = () => (asked++, list());
  await render();
  assert.equal(asked, 1);
});

test("UI: a git answer that changes nothing renders nothing; one that changes what shows renders once", async () => {
  const { host, cx, render } = await statusBar();
  await render();
  const timer = cx.timers.find((t) => t.ms === 10000);
  const before = cx.notified;
  await withClock(NOW + 10, async () => {
    timer.fn(cx);
    await settle();
  });
  assert.equal(cx.notified, before, "the same answer");
  host.git.status = { code: 0, stdout: "# branch.head main\n# branch.upstream o/main\n# branch.ab +3 -0\n", stderr: "" };
  await withClock(NOW + 20, async () => {
    timer.fn(cx);
    await settle();
  });
  assert.equal(cx.notified, before + 1);
});

// ---- The focused pane's usage ----

// A part of the bar: its texts, and its 36 px bar's fill (width, colour) and pace tick (left).
const track = (el) => el.kids.find((k) => typeof k !== "string" && k.with.w?.[0] === 36 && k.with.h?.[0] === 5) ?? null;
// A pace tick: a box around a 1 px line; where the line is.
const tickOf = (bar) => bar?.kids.find((k) => k.kids.some((l) => typeof l !== "string" && l.with.bg?.[0] === "#foreground")) ?? null;
const tickAt = (tick) => tick.with.left[0] + tick.kids[0].with.ml[0];
const barOf = (el) => {
  const t = track(el);
  const fill = t?.kids.find((k) => k.with.bg !== undefined);
  const tick = tickOf(t);
  return [fill?.with.w[0] ?? null, fill?.with.bg[0] ?? null, tick ? tickAt(tick) : null];
};
const colourOf = (el, text) => el.kids.find((k) => typeof k !== "string" && texts(k)[0] === text)?.with.text_color[0] ?? null;

test("UI: the worktree of the focused pane's agent follows herdr's branch, a dim → and its branch, in the git zone; none for an agent without one or a shell; it is there where the focused folder is no repo too", async () => {
  const { host, render } = await statusBar();
  await render();
  const place = byId(await render(), "git-zone").kids[0];
  assert.deepEqual(place.kids.map((k) => [texts(k), k.with?.text_color?.[0] ?? null]), [[["main"], null], [["→"], "#dim"], [["feature/side-bar"], null]]);
  assert.equal(idOf(place.kids[2]), "worktree");
  for (const terminal of ["t2", "t3"]) {
    host.focusedValue = { ...host.focusedValue, terminal };
    await render();
    assert.deepEqual([byId(await render(), "worktree"), texts(byId(await render(), "git-zone").kids[0])], [null, ["main"]], terminal);
  }
  const bare = fakeHost();
  bare.git["rev-parse"] = { code: 128, stdout: "", stderr: "fatal: not a git repository" };
  const none = await statusBar({ host: bare });
  await none.render();
  const bar = await none.render();
  assert.deepEqual([byId(bar, "git-zone"), texts(bar.kids[1])], [null, ["main", "→", "feature/side-bar"]], "no git, no card: herdr's branch and the worktree");
});

test("UI: where the focused pane's terminal has usage labels, after the agents: a divider, its provider's logo, the model, the window's size, a 36 px bar filled to the context's percent in its level's colour, and the percent", async () => {
  const { host, render } = await statusBar();
  const bar = await render();
  const pane = byId(bar, "pane-usage");
  const at = bar.kids.indexOf(pane);
  assert.deepEqual([bar.kids[at - 1].with.w, bar.kids[at - 1].with.h, bar.kids[at - 1].with.bg], [[1], [14], ["#border"]], "a divider before it");
  assert.ok(texts(bar.kids[at - 2]).some((x) => x.includes("agent")), "after the agents");
  assert.deepEqual([pane.kids[0].with.path, pane.kids[0].with.size], [["icons/claude.svg"], [13]]);
  assert.deepEqual(texts(pane), ["Opus 5.5", "200k", "61%"], "no worktree: it is beside the branch");
  assert.deepEqual(barOf(pane), ["61%", "#working", null], "no pace tick on the context");
  assert.deepEqual([colourOf(pane, "Opus 5.5"), colourOf(pane, "200k"), colourOf(pane, "61%")], ["#foreground", "#dim", "#working"]);
  host.terminalList[0].labels["usage.context.size"] = "1000000";
  host.terminalList[0].labels["usage.context.guessed"] = "1";
  assert.deepEqual(texts(byId(await render(), "pane-usage")).slice(0, 2), ["Opus 5.5", "1m?"], "a guessed size is marked");
  host.focusedValue = { ...host.focusedValue, terminal: "t2" };
  const second = byId(await render(), "pane-usage");
  assert.deepEqual([texts(second), barOf(second).slice(0, 2)], [["23%"], ["23%", "#done"]], "no model, size or worktree: the bar and the percent");
  host.terminalList[1].labels = usage("s1", "claude", NOW - 600, { "usage.model": "Sonnet 5" });
  const third = byId(await render(), "pane-usage");
  assert.deepEqual([texts(third), track(third)], [["Sonnet 5"], null], "a model without a context: no bar");
  host.focusedValue = { ...host.focusedValue, terminal: "t3" };
  const shell = await render();
  assert.equal(byId(shell, "pane-usage"), null, "a shell: no usage part");
  assert.equal(all(shell, (e) => e.with.w?.[0] === 1 && e.with.h?.[0] === 14).length, 0, "and no divider");
});

// ---- Limits ----

const limitIds = (bar) => all(bar, (e) => idOf(e)?.startsWith("limit-")).map(idOf);
const limitOf = (bar, id) => [texts(byId(bar, id)), ...barOf(byId(bar, id))];
const limitsLogo = (bar) => byId(bar, "limits")?.kids[0] ?? null;

test("UI: on the right the focused pane's provider's logo, then each of its limits: name, a 36 px bar filled to the percent in its level's colour, the percent and the time to reset, from the newest terminal of that provider that has limits", async () => {
  const { render } = await statusBar();
  const bar = await render();
  assert.deepEqual(limitIds(bar), ["limit-session", "limit-weekly_all"]);
  assert.deepEqual(limitOf(bar, "limit-session"), [["5h", "42%", "2h 10m"], "42%", "#done", 20]);
  assert.deepEqual(limitOf(bar, "limit-weekly_all"), [["wk", "68%", "3d 4h"], "68%", "#working", 20]);
  const five = byId(bar, "limit-session");
  assert.deepEqual([five.with.gap, colourOf(five, "42%"), colourOf(five, "2h 10m")], [[6], "#done", "#dim"]);
  const right = bar.kids.slice(bar.kids.findIndex((k) => typeof k !== "string" && k.calls.length === 1 && k.calls[0][0] === "flex_1"));
  assert.equal(idOf(right.at(-1)), "palette", "the hint stays last");
  const limits = right[1];
  assert.deepEqual([idOf(limits), limits.with.gap, limits.kids.map(idOf)], ["limits", [12], [null, "limit-session", "limit-weekly_all"]], "12 px between the logo and the limits");
  const context = byId(bar, "pane-usage").kids[0];
  assert.deepEqual([limitsLogo(bar).kind, limitsLogo(bar).with.path, limitsLogo(bar).with.size], [context.kind, ["icons/claude.svg"], context.with.size], "the logo the context has");
  const host = fakeHost();
  host.terminalList.push({ address: "t9", program: prog("pi"), labels: usage("s1", "openrouter", NOW - 5) });
  host.focusedValue = { ...host.focusedValue, terminal: "t9" };
  assert.equal(byId(await (await statusBar({ host })).render(), "limits"), null, "a provider without limits: no logo either");
});

test("UI: a limit's bar has a pace tick where the share of its window gone by is, its tooltip saying so; a limit kept for one model shows in the bar not at all", async () => {
  const host = fakeHost();
  Object.assign(host.terminalList[0].labels, claudeLimits([
    { kind: "session", percent: 12, resets_at: iso(NOW + 3 * 3600 + 50 * 60) },
    { kind: "weekly_all", percent: 31, resets_at: iso(NOW + 4 * 86400 + 4 * 3600) },
    { kind: "weekly_scoped", percent: 0, scope: { model: { display_name: "Fable" } } },
  ], NOW - 60));
  const bar = await (await statusBar({ host })).render();
  assert.deepEqual(limitIds(bar), ["limit-session", "limit-weekly_all"]);
  assert.deepEqual(limitOf(bar, "limit-session"), [["5h", "12%", "3h 50m"], "12%", "#done", 8], "1h 10m of 5h: 23 % of 36 px");
  assert.deepEqual(limitOf(bar, "limit-weekly_all"), [["wk", "31%", "4d 4h"], "31%", "#done", 15], "2d 20h of 7d: 40.5 %");
  const tick = tickOf(track(byId(bar, "limit-session")));
  assert.deepEqual([tick.kids[0].with.w, tick.kids[0].with.h, tick.with.top, tick.kids[0].with.opacity, tick.with.w], [[1], [9], [-2], [0.75], [7]], "a 1 px line in a 7 px box");
  assert.deepEqual([idOf(tick), tick.with.tooltip], ["tick-session", ["23% of the 5h window has passed; a fill short of this tick is under pace"]]);
  assert.deepEqual(tickOf(track(byId(bar, "limit-weekly_all"))).with.tooltip, ["40% of the 7d window has passed; a fill short of this tick is under pace"]);
});

test("UI: a limit without a reset time shows name and percent; one whose percent cannot be read, name, an empty bar and time", async () => {
  const shown = async (labels) => {
    const host = fakeHost();
    Object.assign(host.terminalList[0].labels, labels);
    for (const key of Object.keys(labels)) if (labels[key] === undefined) delete host.terminalList[0].labels[key];
    return limitOf(await (await statusBar({ host })).render(), "limit-session");
  };
  assert.deepEqual(await shown({ "usage.limit.session.percent": "0", "usage.limit.session.resets_at": undefined }), [["5h", "0%"], "0%", "#done", null]);
  assert.deepEqual(await shown({ "usage.limit.session.percent": "x" }), [["5h", "2h 10m"], null, null, 20]);
});

test("UI: the limits come from the newest of the provider's terminals, wherever it is in the list; the newest read when a terminal says when", async () => {
  const host = fakeHost();
  host.terminalList = [host.terminalList[1], host.terminalList[0], ...host.terminalList.slice(2)];
  const bar = await (await statusBar({ host })).render();
  assert.deepEqual([limitOf(bar, "limit-session")[0], limitOf(bar, "limit-weekly_all")[0]], [["5h", "42%", "2h 10m"], ["wk", "68%", "3d 4h"]]);
  host.terminalList[0].labels["usage.limits.at"] = String(NOW - 30);
  host.terminalList[1].labels["usage.limits.at"] = String(NOW - 90);
  const read = await (await statusBar({ host })).render();
  assert.deepEqual(limitOf(read, "limit-session")[0], ["5h", "30%", "2h 10m"], "t2's limits are the newer read");
});

test("UI: a limit that is an amount shows its name and the amount in the muted colour, no bar", async () => {
  const host = fakeHost();
  host.terminalList.push({ address: "t9", program: prog("pi"), labels: usage("s1", "openrouter", NOW - 5, { "usage.limits": "credits", "usage.limit.credits.name": "credits", "usage.limit.credits.kind": "amount", "usage.limit.credits.amount": "$4.20 left" }) });
  host.focusedValue = { ...host.focusedValue, terminal: "t9" };
  const bar = await (await statusBar({ host })).render();
  assert.deepEqual(limitIds(bar), ["limit-credits"]);
  assert.deepEqual(limitsLogo(bar).with.path, ["mods/workspace-chrome/square.svg"], "a provider without an icon: the square");
  const el = byId(bar, "limit-credits");
  assert.deepEqual([texts(el), track(el), colourOf(el, "$4.20 left")], [["credits", "$4.20 left"], null, "#muted"]);
});

test("UI: a limit whose reset time has passed shows as reset, empty; the time to reset counts down locally and the bar renders once a minute for it while seen", async () => {
  const host = fakeHost();
  host.terminalList[0].labels["usage.limit.session.resets_at"] = String(NOW - 5);
  const { cx, render } = await statusBar({ host });
  const bar = await render();
  assert.deepEqual(limitOf(bar, "limit-session"), [["5h", "0%", "reset"], "0%", "#done", null]);
  const timer = cx.timers.find((t) => t.ms === 10000);
  const fire = async (at) => {
    const before = cx.notified;
    await withClock(at, async () => {
      timer.fn(cx);
      await settle();
    });
    return cx.notified - before;
  };
  assert.equal(await fire(NOW + 30), 0, "the same minute");
  assert.equal(await fire(NOW + 90), 1, "the next minute");
  host.windowValue = { platform: "linux", visible: false };
  assert.equal(await fire(NOW + 200), 0, "not seen");
});

test("UI: limits read longer ago than twice the time between two asks show their age after them, dim; fresher ones none", async () => {
  for (const [age, every, want] of [[300, undefined, null], [360, undefined, null], [361, undefined, "6 min ago"], [121, 60, "2 min ago"], [7300, undefined, "2 h ago"]]) {
    const host = fakeHost();
    host.terminalList[0].labels["usage.limits.at"] = String(NOW - age);
    host.terminalList[1].labels["usage.limits.at"] = String(NOW - 9000);
    if (every) host.files[SETTINGS] = JSON.stringify({ limits_every: every });
    const bar = await (await statusBar({ host })).render();
    const mark = byId(bar, "limits-age");
    assert.deepEqual(mark && [texts(mark)[0], mark.with.text_color[0], byId(bar, "limits").kids.at(-1) === mark], want && [want, "#dim", true], `${age} s`);
  }
});

test("UI: status-bar/settings.json knows limits_every alone; \"limits\", the drawing style it once had, is an unknown key, said once a start", async () => {
  for (const [name, text, said] of [
    ["missing", undefined, null],
    ["not JSON", "{ limits: 1 }", "not valid JSON"],
    ["no object", '["bars"]', "not a JSON object"],
    ["the old style", '{ "limits": "bars" }', 'unknown key "limits"'],
    ["unreadable", new Error("read broke"), "cannot be read (read broke)"],
  ]) {
    const host = fakeHost();
    if (text !== undefined) host.files[SETTINGS] = text;
    const { render } = await statusBar({ host });
    const bar = await render();
    assert.deepEqual(limitOf(bar, "limit-session")[0], ["5h", "42%", "2h 10m"], name);
    const notes = host.notes.filter((n) => n.title === "Status bar: settings unusable");
    if (!said) assert.deepEqual(notes, [], name);
    else {
      assert.equal(notes.length, 1, name);
      assert.ok(notes[0].body.startsWith(`${SETTINGS}: ${said}`), notes[0].body);
      assert.ok(notes[0].body.endsWith("Claude's limits are asked for every 180 s."), notes[0].body);
    }
  }
  const { mod } = await statusBar({ host: Object.assign(fakeHost(), { files: { [SHIPPED]: UPSTREAM, [BASE]: UPSTREAM, [SETTINGS]: "[]" } }) });
  const second = Object.assign(fakeHost(), { files: { [SHIPPED]: UPSTREAM, [BASE]: UPSTREAM, [SETTINGS]: "[]" } });
  await statusBar({ host: second, mod });
  assert.equal(second.notes.length, 0, "once a start: not for a second copy");
});

test("UI: a shell or nvim focused keeps the provider shown last where that machine has usage labels for it, else that machine's newest; with nothing shown yet, the provider whose usage labels came last", async () => {
  const { host, render } = await statusBar();
  host.focusedValue = { space: "s2", tab: "tab2", pane: "p4", terminal: "vps/t4", cwd: "/srv" };
  assert.deepEqual(limitIds(await render()), ["limit-five_hour"], "Codex focused: its one limit");
  assert.deepEqual(limitOf(await render(), "limit-five_hour")[0], ["5h", "12%", "4h 2m"]);
  assert.deepEqual(limitsLogo(await render()).with.path, ["icons/codex.svg"], "Codex's logo");
  host.focusedValue = { space: "s2", tab: "tab2", pane: "p6", terminal: "vps/t6", cwd: "/srv" };
  assert.deepEqual(limitOf(await render(), "limit-five_hour")[0], ["5h", "12%", "4h 2m"], "a shell: still Codex");
  assert.deepEqual(limitsLogo(await render()).with.path, ["icons/codex.svg"], "and its logo");
  host.focusedValue = { space: "s1", tab: "tab1", pane: "p3", terminal: "t3", cwd: "/home/u" };
  assert.deepEqual(limitOf(await render(), "limit-session")[0], ["5h", "42%", "2h 10m"], "a shell here, where Codex has no labels: this computer's newest, Claude");
  const fresh = oneMachine(fakeHost());
  fresh.focusedValue = { space: "s1", tab: "tab1", pane: "p3", terminal: "t3", cwd: "/home/u" };
  const first = await (await statusBar({ host: fresh })).render();
  assert.deepEqual(limitOf(first, "limit-session")[0], ["5h", "42%", "2h 10m"], "the newest: Claude, from t1");
  const codexNewest = oneMachine(fakeHost());
  codexNewest.focusedValue = fresh.focusedValue;
  codexNewest.terminalList[3].labels["usage.at"] = String(NOW - 5);
  const codex = await (await statusBar({ host: codexNewest })).render();
  assert.deepEqual([limitIds(codex), limitOf(codex, "limit-five_hour")[0]], [["limit-five_hour"], ["5h", "12%", "4h 2m"]], "the newest: Codex");
});

// ---- The card ----

const on = (el, name) => el.calls.find((c) => c[0] === name)?.[1];
const BOUNDS = { x: 900, y: 700, width: 220, height: 20 };
const hoverOver = (el, bounds = BOUNDS) => on(el, "on_mouse_move")({ position: { x: bounds.x + 4, y: bounds.y + 4 }, local_position: { x: 4, y: 4 }, bounds }, fakeCx());
// The pointer leaves a zone and the grace for reaching the card passes.
const leave = (el) => {
  const cx = fakeCx();
  on(el, "on_hover")(false, cx);
  for (const t of [...cx.timers]) t.fn(cx);
};
const hm = (seconds) => {
  const d = new Date(seconds * 1000);
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
};
const weekday = (seconds) => ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"][new Date(seconds * 1000).getDay()];

// t1's limits as the supplier writes them: 5h at 12 % 1h 10m into its
// window, the week at 31 % 2d 20h into it, Fable's week, extra usage off,
// read 150 s ago; and two compactions.
const FIVE_RESET = NOW + 3 * 3600 + 50 * 60, WEEK_RESET = NOW + 4 * 86400 + 4 * 3600;
function cardHost() {
  const host = oneMachine(fakeHost());
  host.closed = [];
  host.closeOverlay = (id) => (host.closed.push(id), null);
  for (const k of Object.keys(host.terminalList[0].labels)) if (k.startsWith("usage.limit")) delete host.terminalList[0].labels[k];
  Object.assign(host.terminalList[0].labels, claudeLimits([
    { kind: "session", percent: 12, resets_at: iso(FIVE_RESET), severity: "normal" },
    { kind: "weekly_all", percent: 31, resets_at: iso(WEEK_RESET), severity: "normal" },
    { kind: "weekly_scoped", percent: 0, resets_at: iso(WEEK_RESET), severity: "normal", scope: { model: { display_name: "Fable" } } },
  ], NOW - 150), {
    "usage.compactions": "2", "usage.compaction.trigger": "auto", "usage.compaction.pre": "390000", "usage.compaction.post": "18000",
  });
  delete host.terminalList[1].labels["usage.limits"];
  return host;
}
async function openedCard(props = { card: true, provider: "claude", overlay: "overlay-1" }, host = cardHost()) {
  host.propsValue = props;
  return statusBar({ host });
}

test("UI: the pointer over the limits opens the card above them, right-aligned, as a window that leaves the keyboard alone; over the context above it, left-aligned; leaving closes it", async () => {
  const cardH = await cardTreeHeight();
  const cardW = (await (await openedCard()).render()).with.w[0];
  const { host, render } = await statusBar({ host: cardHost() });
  const bar = await render();
  hoverOver(byId(bar, "limits"));
  hoverOver(byId(bar, "limits"));
  assert.equal(host.overlays.length, 1, "one card, however the pointer moves");
  const spec = host.overlays[0];
  assert.deepEqual([spec.mod, spec.kind, spec.props, spec.width, spec.height], ["status-bar", "window", { card: true, provider: "claude" }, cardW, undefined]);
  assert.deepEqual(spec.at, { x: 900 + 220 - cardW, y: 700 - (cardH + 6) });
  leave(byId(bar, "limits"));
  assert.deepEqual(host.closed, ["overlay-1"]);
  hoverOver(byId(bar, "pane-usage"), { x: 400, y: 700, width: 180, height: 20 });
  assert.deepEqual([host.overlays[1].at, host.overlays[1].props], [{ x: 400, y: 700 - (cardH + 6) }, { card: true, provider: "claude" }]);
  host.settingsValue = { font_family: "Mono", zoom: 1.5 };
  leave(byId(bar, "pane-usage"));
  hoverOver(byId(bar, "limits"));
  assert.deepEqual(host.overlays[2].at, { x: 900 + 220 - cardW * 1.5, y: 700 - (cardH + 6) * 1.5 }, "zoomed: the card's size in window pixels");
});

test("UI: a card's zone is as high as the bar: herdr's branch icon and name with the worktree and the git signs, the context from logo to percent, the limits from logo to the last time to reset; a clean repo's branch opens the git card too", async () => {
  const { host, render } = await statusBar({ host: cardHost() });
  await render();
  const bar = await render();
  const zone = byId(bar, "git-zone");
  assert.deepEqual([zone.kids.length, zone.kids[0].kids[0].kids[0].with.path, texts(zone.kids[0]), idOf(zone.kids[1])], [2, ["mods/workspace-chrome/branch.svg"], ["main", "→", "feature/side-bar"], "git"]);
  for (const id of ["git-zone", "pane-usage", "limits"]) assert.deepEqual(byId(bar, id).with.h_full, [], `${id}: the bar's height`);
  assert.deepEqual([texts(byId(bar, "pane-usage"))[0], texts(byId(bar, "pane-usage")).at(-1)], ["Opus 5.5", "61%"], "the context's zone: logo to percent");
  assert.deepEqual(byId(bar, "pane-usage").kids[0].with.path, ["icons/claude.svg"]);
  assert.deepEqual([byId(bar, "limits").kids[0].with.path, texts(byId(bar, "limits")).at(-1)], [["icons/claude.svg"], "4d 4h"], "the limits' zone: logo to the last time to reset");
  const clean = fakeHost();
  clean.git.status = { code: 0, stdout: "# branch.head main\n# branch.upstream o/main\n# branch.ab +0 -0\n", stderr: "" };
  const even = await statusBar({ host: clean });
  await even.render();
  const quiet = byId(await even.render(), "git-zone");
  assert.deepEqual([quiet.kids.length, texts(quiet)], [1, ["main", "→", "feature/side-bar"]], "no signs: herdr's branch and the worktree alone");
  hoverOver(quiet);
  assert.deepEqual(clean.overlays.map((o) => Object.keys(o.props.git ?? {}).length > 0), [true], "its git card");
});

test("UI: a repo with no branch from herdr, no worktree and no sign has no git zone", async () => {
  const host = fakeHost();
  host.spaceList[0].branch = null;
  host.focusedValue = { ...host.focusedValue, terminal: "t3" };
  host.git.status = { code: 0, stdout: "# branch.head main\n# branch.upstream o/main\n# branch.ab +0 -0\n", stderr: "" };
  const { render } = await statusBar({ host });
  await render();
  assert.equal(byId(await render(), "git-zone"), null);
});

test("UI: the card is as wide as a limit row draws: label, bar, percent and a reset column that holds the longest time to a week's reset with its weekday and clock time, in GeistMono's 0.6 em glyphs, with the gaps and padding", async () => {
  const card = await (await openedCard()).render();
  for (const id of ["session", "weekly_all", "weekly_fable"]) {
    const row = byId(card, `card-limit-${id}`);
    const widths = row.kids.map((k) => k.with.w[0]);
    assert.equal(2 * card.with.px[0] + widths.reduce((a, b) => a + b) + (widths.length - 1) * row.with.gap[0], card.with.w[0], id);
  }
  const reset = byId(card, "card-limit-weekly_all").kids.at(-1);
  assert.ok(reset.with.w[0] >= "6d 23h · Wed 23:59".length * 0.6 * 11, `${reset.with.w[0]} px`);
  assert.ok(reset.with.w[0] >= texts(reset)[0].length * 0.6 * 11);
});

// The card's height as its rows draw it, for t1 focused.
async function cardTreeHeight() {
  const card = await (await openedCard()).render();
  const kids = card.kids;
  return 2 * card.with.py[0] + kids.reduce((a, k) => a + k.with.h[0], 0) + (kids.length - 1) * card.with.gap[0];
}

test("UI: the card is as high as its rows draw: the bar opens it right above itself, also with no session in the focused pane and for a provider without limits", async () => {
  const mod = await barModule();
  for (const [name, change] of [
    ["claude with its session", () => {}],
    ["no session focused", (host) => (host.focusedValue = { ...host.focusedValue, terminal: "t3" })],
    ["a provider without limits", (host) => {
      host.terminalList.push({ address: "t9", program: prog("pi"), labels: usage("s1", "openrouter", NOW - 5) });
      host.focusedValue = { ...host.focusedValue, terminal: "t9" };
    }],
  ]) {
    const host = cardHost();
    change(host);
    const provider = name === "a provider without limits" ? "openrouter" : "claude";
    host.propsValue = { card: true, provider, overlay: "overlay-1" };
    const card = await (await statusBar({ host, mod })).render();
    const drawn = 2 * card.with.py[0] + card.kids.reduce((a, k) => a + k.with.h[0], 0) + (card.kids.length - 1) * card.with.gap[0];
    const bar = fakeHost();
    Object.assign(bar, { terminalList: host.terminalList, focusedValue: host.focusedValue });
    const drawnBar = await (await statusBar({ host: bar, mod })).render();
    hoverOver(byId(drawnBar, provider === "claude" ? "limits" : "pane-usage"));
    assert.deepEqual([bar.overlays.at(-1).props.provider, bar.overlays.at(-1).at.y], [provider, BOUNDS.y - (drawn + 6)], name);
  }
});

test("UI: a card stays open while the pointer is over its zone or over the card, and closes 300 ms after it left both; a click does nothing; another zone closes it and opens its own; the bar forgets a card closed elsewhere", async () => {
  const { host, render } = await statusBar({ host: cardHost() });
  let bar = await render();
  const limits = () => byId(bar, "limits");
  assert.equal(on(limits(), "on_click"), undefined, "no click");
  hoverOver(limits());
  const cx = fakeCx();
  on(limits(), "on_hover")(false, cx);
  assert.deepEqual([cx.timers.map((t) => [t.ms, Boolean(t.once)]), host.closed], [[[300, true]], []], "left: open until the grace has passed");
  const cardSide = Object.assign(cardHost(), { sharedValues: host.sharedValues });
  const popup = await openedCard({ card: true, provider: "claude", overlay: "overlay-1" }, cardSide);
  const card = await popup.render();
  // The card runs as a copy of the mod with props of its own; shared values are common to both.
  const overCard = (over) => {
    globalThis.__barHost = cardSide;
    on(card, "on_hover")(over, fakeCx());
    globalThis.__barHost = host;
  };
  overCard(true);
  cx.timers.shift().fn(cx);
  assert.deepEqual([host.closed, cx.timers.map((t) => t.ms)], [[], [300]], "over the card: kept, and looked at again");
  globalThis.__barHost = cardSide;
  on(byId(card, "card-tab-codex"), "on_click")({}, fakeCx());
  const changed = await popup.render();
  assert.deepEqual(byId(changed, "card-tab-codex").with.bg, ["#raised"]);
  overCard(false);
  assert.equal(host.sharedValues["status-bar.card-over"], null);
  globalThis.__barHost = cardSide;
  const move = on(changed, "on_window_mouse_move");
  move({ local_position: { x: 10, y: 10 }, bounds: { width: 300, height: 150 } });
  assert.equal(host.sharedValues["status-bar.card-over"], "overlay-1");
  move({ local_position: { x: 300, y: 10 }, bounds: { width: 300, height: 150 } });
  globalThis.__barHost = host;
  cx.timers.shift().fn(cx);
  assert.deepEqual([host.closed, cx.timers], [["overlay-1"], []], "left both: closed");
  hoverOver(limits());
  on(limits(), "on_hover")(false, cx);
  on(limits(), "on_hover")(true, cx);
  cx.timers.shift().fn(cx);
  assert.deepEqual(host.closed, ["overlay-1"], "back over the zone in time: kept");
  hoverOver(byId(bar, "pane-usage"));
  assert.deepEqual([host.closed, host.overlays.length, host.overlays[2].at.x], [["overlay-1", "overlay-2"], 3, BOUNDS.x], "another zone: its own card");
  host.sharedValues["status-bar.card"] = "overlay-3";
  bar = await render();
  hoverOver(limits());
  assert.deepEqual([host.closed.length, host.overlays.length], [2, 4], "closed by a layout switch: the pointer opens a new one");
});

test("UI: a card whose zone a render no longer draws closes with that render, once; a card whose zone is drawn stays", async () => {
  const { host, render } = await statusBar({ host: cardHost() });
  let bar = await render();
  hoverOver(byId(bar, "pane-usage"));
  bar = await render();
  assert.deepEqual(host.closed, [], "its zone drawn: kept");
  host.focusedValue = { ...host.focusedValue, terminal: "t3" };
  bar = await render();
  assert.deepEqual([byId(bar, "pane-usage"), host.closed], [null, ["overlay-1"]], "a shell focused: no context, no card");
  bar = await render();
  assert.deepEqual(host.closed, ["overlay-1"], "closed once");
  hoverOver(byId(bar, "limits"));
  bar = await render();
  assert.deepEqual([host.overlays.length, host.closed], [2, ["overlay-1"]], "the limits' card opens and stays");
});

test("UI: the bar starts without the card and the pointer mark shared values kept from herdr-app's last run, whose overlay ids come again; a card that closes clears its own pointer mark, not another's", async () => {
  const host = cardHost();
  host.closed = [];
  host.sharedValues = { "status-bar.card": "overlay-1", "status-bar.card-over": "overlay-1" };
  const { render } = await statusBar({ host });
  assert.deepEqual(host.sharedValues, { "status-bar.card": null, "status-bar.card-over": null });
  let bar = await render();
  hoverOver(byId(bar, "limits"));
  bar = await render();
  hoverOver(byId(bar, "limits"));
  assert.equal(host.overlays.length, 1, "the new overlay-1 is not taken for the old one");
  leave(byId(bar, "limits"));
  assert.deepEqual(host.closed, ["overlay-1"], "no old pointer mark keeps it open");
  for (const [over, left] of [["overlay-7", null], ["overlay-8", "overlay-8"]]) {
    const cardSide = Object.assign(cardHost(), { sharedValues: { "status-bar.card-over": over } });
    const { view } = await openedCard({ card: true, provider: "claude", overlay: "overlay-7" }, cardSide);
    await view.close();
    assert.deepEqual(cardSide.sharedValues, { "status-bar.card": "overlay-7", "status-bar.card-over": left }, over);
  }
});

test("UI: +N after the limits counts the other providers with usage labels on the machine whose limits the bar shows and opens the card on the first one's tab; it turns blocked, text and border, when one of them is at 80 % or more, not for the shown provider's own; with no other provider there is none", async () => {
  const { host, render } = await statusBar({ host: cardHost() });
  let more = byId(await render(), "providers-more");
  assert.deepEqual([texts(more), more.with.text_color[0], more.with.border_color[0]], [["+2"], "#muted", "#border"]);
  hoverOver(more);
  assert.deepEqual(host.overlays[0].props, { card: true, provider: "codex" });
  host.terminalList[4].labels["usage.limit.day.percent"] = "79";
  more = byId(await render(), "providers-more");
  assert.deepEqual([more.with.text_color[0], more.with.border_color[0]], ["#muted", "#border"], "79 %");
  host.terminalList[4].labels["usage.limit.day.percent"] = "80";
  more = byId(await render(), "providers-more");
  assert.deepEqual([more.with.text_color[0], more.with.border_color[0]], ["#blocked", "#blocked"], "80 %");
  host.terminalList[0].labels["usage.limit.session.percent"] = "95";
  host.terminalList[4].labels["usage.limit.day.percent"] = "40";
  assert.equal(byId(await render(), "providers-more").with.text_color[0], "#muted", "the shown provider's own 95 % does not count");
  host.terminalList = host.terminalList.slice(0, 3);
  assert.equal(byId(await render(), "providers-more"), null);
});

test("UI: the card: tabs for every provider with usage labels on its machine, each with its highest percent, the asked one open; under it the provider's logo, name, machine, account and the limits' age, no ×", async () => {
  const { host, render, cx } = await openedCard();
  const card = await render();
  assert.equal(idOf(card), "card");
  const tabs = byId(card, "card-tabs");
  assert.deepEqual(tabs.kids.map((k) => [idOf(k), texts(k)]), [["card-tab-claude", ["Claude", "31%"]], ["card-tab-codex", ["Codex", "12%"]], ["card-tab-antigravity", ["Antigravity", "40%"]]]);
  assert.deepEqual([tabs.kids[0].with.bg, tabs.kids[1].with.bg, tabs.kids[0].kids[0].kind, tabs.kids[0].kids[0].with.path], [["#raised"], undefined, "image", ["icons/claude.svg"]]);
  const head = byId(card, "card-head");
  assert.deepEqual([head.kids[0].with.path, texts(head)], [["icons/claude.svg"], ["Claude", "This computer · someone@example.com · 2 min ago"]]);
  assert.equal(byId(card, "card-close"), null);
  on(tabs.kids[1], "on_click")({}, cx);
  const codex = await render();
  assert.deepEqual([texts(byId(codex, "card-head")), byId(codex, "card-tab-codex").with.bg], [["Codex", "This computer"], ["#raised"]], "Codex's tab: its machine, no account, no age");
  assert.deepEqual(all(codex, (e) => idOf(e)?.startsWith("card-limit-")).map((e) => texts(e)), [["5h", "12%", `4h 2m · ${hm(NOW + 4 * 3600 + 120)}`]]);
  assert.equal(byId(codex, "card-pace-legend"), null, "no limit with a tick: no legend");
});

test("UI: the card's limits: name, a 150 px bar with its pace tick, percent and time to reset with the reset's clock time (its weekday from a day on); under 5h and the week how far into the window, against the pace, and the percent at reset at this pace; a dim line saying what the tick is; extra usage", async () => {
  const card = await (await openedCard()).render();
  const row = (id) => byId(card, `card-limit-${id}`);
  assert.deepEqual(texts(row("session")), ["5h", "12%", `3h 50m · ${hm(FIVE_RESET)}`]);
  assert.deepEqual(texts(row("weekly_all")), ["wk", "31%", `4d 4h · ${weekday(WEEK_RESET)} ${hm(WEEK_RESET)}`]);
  assert.deepEqual(texts(row("weekly_fable")), ["wk Fable", "0%", `4d 4h · ${weekday(WEEK_RESET)} ${hm(WEEK_RESET)}`]);
  const big = (el) => el.kids.find((k) => typeof k !== "string" && k.with.w?.[0] === 150);
  assert.deepEqual([tickAt(tickOf(big(row("session")))), tickAt(tickOf(big(row("weekly_all"))))], [35, 61], "23.3 % and 40.5 % of 150 px");
  assert.equal(tickOf(big(row("session"))).with.tooltip, undefined, "the card has its legend instead");
  assert.deepEqual(texts(byId(card, "card-pace-legend")), ["tick = how much of the window has passed; a bar left of it is under pace"]);
  const legendAt = card.kids.indexOf(byId(card, "card-pace-legend"));
  assert.deepEqual([idOf(card.kids[legendAt - 1]), idOf(card.kids[legendAt + 1])], ["card-limit-weekly_fable", "card-extra"], "after the limits, before extra usage");
  assert.deepEqual(texts(byId(card, "card-pace-session")), ["1h 10m of 5h · 11 under pace · 51% at reset"]);
  assert.deepEqual(texts(byId(card, "card-pace-weekly_all")), ["2d 20h of 7d · 9 under pace · 77% at reset"]);
  assert.equal(byId(card, "card-pace-weekly_fable"), null, "no pace line for a model's week");
  assert.deepEqual(texts(byId(card, "card-extra")), ["extra usage", "off"]);
  assert.equal(texts(card).some((x) => /\$|plan|Max|cost/i.test(x)), false, "no plan, no cost");
});

test("UI: a report without the 5-hour window shows none: no 5h in the bar, no tick for it, no row or pace line for it in the card", async () => {
  const host = cardHost();
  for (const k of Object.keys(host.terminalList[0].labels)) if (k.startsWith("usage.limit")) delete host.terminalList[0].labels[k];
  Object.assign(host.terminalList[0].labels, claudeLimits([
    { kind: "weekly_all", percent: 31, resets_at: iso(WEEK_RESET), severity: "normal" },
    { kind: "weekly_scoped", percent: 0, resets_at: iso(WEEK_RESET), severity: "normal", scope: { model: { display_name: "Fable" } } },
  ], NOW - 150));
  const bar = await (await statusBar({ host })).render();
  assert.deepEqual(limitIds(bar), ["limit-weekly_all"]);
  assert.equal(byId(bar, "tick-session"), null);
  assert.equal(texts(byId(bar, "limits")).includes("5h"), false);
  const card = await (await openedCard(undefined, host)).render();
  assert.deepEqual(all(card, (e) => idOf(e)?.startsWith("card-limit-")).map(idOf), ["card-limit-weekly_all", "card-limit-weekly_fable"]);
  assert.equal(byId(card, "card-pace-session"), null);
  assert.equal(texts(card).includes("5h"), false);
});

test("the pace line: on pace, over pace, and no percent at reset at the window's start", async () => {
  const { paceLine } = await barModule();
  const lim = (percent, left) => ({ kind: "percent", percent, window: 18000, resetsAt: NOW + left, scope: null });
  assert.equal(paceLine(lim(50, 9000), NOW), "2h 30m of 5h · on pace · 100% at reset");
  assert.equal(paceLine(lim(80, 9000), NOW), "2h 30m of 5h · 30 over pace · 160% at reset");
  assert.equal(paceLine(lim(0, 18000), NOW), "0h 0m of 5h · on pace");
  assert.equal(paceLine({ ...lim(5, 100), resetsAt: null }, NOW), null);
});

test("UI: the card's session part: the focused pane's model and window, context in its level's colour with tokens of the size, compactions with the last one's trigger and tokens, and not the worktree, which the git card names; none for a pane without usage", async () => {
  const { host, render } = await openedCard();
  const card = await render();
  assert.deepEqual(texts(byId(card, "card-session")), ["This session", "dotfiles"]);
  assert.deepEqual(["card-model", "card-context", "card-compacted"].map((id) => texts(byId(card, id))), [
    ["model", "Opus 5.5 · 200k window"], ["context", "61% · 122k of 200k"], ["compacted", "2× · last auto, 390k → 18k"],
  ]);
  assert.equal(byId(card, "card-worktree"), null);
  assert.equal(byId(card, "card-context").kids[1].with.text_color[0], "#working");
  host.focusedValue = { ...host.focusedValue, terminal: "t3" };
  const shell = await render();
  assert.deepEqual([byId(shell, "card-session"), shell.kids.some((k) => k.with.h?.[0] === 1)], [null, false], "a shell: no session part, no rule");
});

test("UI: the account: claude auth status once when the card opens, never from the bar, on a render or a timer; kept in the card alone and shared nowhere; authMethod where the JSON names no account; nothing where it gives no JSON or exits without output, said once while the mod's code is loaded; no credential file read", async () => {
  const { host, cx, render, mod } = await statusBar();
  await render();
  await withClock(NOW + 10, async () => {
    cx.timers.find((t) => t.ms === 10000).fn(cx);
    await settle();
  });
  await render();
  assert.equal(host.execs.filter(([cmd]) => cmd === "claude").length, 0, "the bar never asks");
  assert.deepEqual(host.sharedValues, { "status-bar.card": null, "status-bar.card-over": null }, "the bar shares no account, only its card's keys, cleared at its start");
  const opened = await statusBar({ host: Object.assign(fakeHost(), { propsValue: { card: true, provider: "claude", overlay: "o1" } }), mod });
  assert.equal(texts(byId(await opened.render(), "card-head"))[1], "This computer · someone@example.com · 1 min ago");
  await opened.render();
  assert.deepEqual([opened.host.execs, opened.host.reads, opened.host.sharedValues], [[["claude", ["auth", "status"], { cwd: "/home/u", timeout: 10000 }]], [], {}], "the card: once, in the home folder, no file read, nothing shared");
  await opened.view.close();
  assert.deepEqual(opened.host.sharedValues, { "status-bar.card": "o1" }, "its closing, not the account");
  for (const [code, stdout, stderr, want, said] of [
    [1, '{"loggedIn":false,"authMethod":"none"}', "", "none", null],
    [0, '{"loggedIn":true,"authMethod":"api_key"}', "", "api_key", null],
    [1, "not json", "", null, "Unexpected token"],
    [127, "", "sh: claude: not found\nmore", null, "exit 127: sh: claude: not found"],
    [2, "", "", null, "exit 2"],
  ]) {
    const cardHostNow = fakeHost();
    cardHostNow.auth = { code, stdout, stderr };
    cardHostNow.propsValue = { card: true, provider: "claude", overlay: "o1" };
    let head;
    const fresh = await barModule();
    const warned = await consoleWarnings(async () => {
      head = byId(await (await statusBar({ host: cardHostNow, mod: fresh })).render(), "card-head");
    });
    if (said === null) assert.deepEqual(warned, [], stdout);
    else {
      assert.equal(warned.length, 1, `${stdout}: ${warned}`);
      assert.ok(said.startsWith("exit") ? warned[0] === `status-bar: claude auth status failed: ${said}` : warned[0].includes(said), warned[0]);
    }
    assert.deepEqual(texts(head).slice(1), [want === null ? "This computer · 1 min ago" : `This computer · ${want} · 1 min ago`], `${code} ${stdout}`);
  }
});

test("UI: a card draws without the account while claude auth status runs, once with it when the answer comes, and again every 30 s while the window is seen for the age", async () => {
  const { mod } = await statusBar();
  const host = fakeHost();
  host.propsValue = { card: true, provider: "claude", overlay: "o1" };
  let answer;
  host.auth = new Promise((resolve) => (answer = resolve));
  const { cx, render } = await statusBar({ host, mod });
  const before = cx.notified;
  assert.deepEqual(texts(byId(await render(), "card-head")), ["Claude", "This computer · 1 min ago"], "no account yet");
  answer({ code: 0, stdout: '{"loggedIn":true,"authMethod":"claude.ai","email":"someone@example.com"}', stderr: "" });
  await settle();
  assert.equal(cx.notified, before + 1);
  assert.equal(texts(byId(await render(), "card-head"))[1], "This computer · someone@example.com · 1 min ago");
  const timer = cx.timers.find((t) => t.ms === 30000);
  timer.fn(cx);
  assert.equal(cx.notified, before + 2);
  host.windowValue = { platform: "linux", visible: false };
  timer.fn(cx);
  assert.equal(cx.notified, before + 2, "not seen");
  assert.deepEqual(cx.timers.map((t) => t.ms), [30000], "no git, no supply in a card");
});

test("UI: the card shows a provider without limits as such, without the square for a logo it has none of", async () => {
  const host = cardHost();
  host.terminalList.push({ address: "t9", program: prog("pi"), labels: usage("s1", "openrouter", NOW - 5) });
  const card = await (await openedCard({ card: true, provider: "openrouter", overlay: "o1" }, host)).render();
  assert.deepEqual(texts(byId(card, "card-no-limits")), ["no limits reported"]);
  assert.deepEqual([byId(card, "card-head").kids[0].with.path, texts(byId(card, "card-tab-openrouter"))], [["mods/workspace-chrome/square.svg"], ["OpenRouter"]]);
});

test("UI: usage labels count only while the terminal's program is an agent: a shell that a Claude or an OpenRouter agent left them in shows no usage, gives no limits, adds no +N and has no tab in the card", async () => {
  const host = oneMachine(fakeHost());
  host.terminalList.push(
    { address: "t6", program: SHELL, labels: usage("s1", "claude", NOW - 1, { "usage.context.percent": "99", ...limits(97, 98, NOW - 1) }) },
    { address: "t7", program: SHELL, labels: usage("s1", "openrouter", NOW - 1, { "usage.limits": "credits", "usage.limit.credits.kind": "amount", "usage.limit.credits.amount": "$1 left" }) },
  );
  host.focusedValue = { ...host.focusedValue, terminal: "t6" };
  const { render, mod } = await statusBar({ host });
  const bar = await render();
  assert.equal(byId(bar, "pane-usage"), null, "no usage for the focused shell");
  assert.deepEqual(limitOf(bar, "limit-session")[0], ["5h", "42%", "2h 10m"], "Claude's limits from t1, the newest agent");
  assert.deepEqual(texts(byId(bar, "providers-more")), ["+2"], "Codex and Antigravity, not OpenRouter");
  const cardHostNow = fakeHost();
  cardHostNow.terminalList = host.terminalList;
  cardHostNow.propsValue = { card: true, provider: "claude", overlay: "o1" };
  const card = await (await statusBar({ host: cardHostNow, mod })).render();
  assert.deepEqual(byId(card, "card-tabs").kids.map(idOf), ["card-tab-claude", "card-tab-codex", "card-tab-antigravity"]);
  assert.deepEqual(all(card, (e) => idOf(e)?.startsWith("card-limit-")).map((e) => texts(e)[1]), ["42%", "68%"]);
});

test("the age of the limits: just now under a minute, then minutes, hours, days", async () => {
  const { ago } = await barModule();
  assert.deepEqual([0, 59, 60, 3599, 3600, 86399, 86400, 2 * 86400 + 5].map(ago), ["just now", "just now", "1 min ago", "59 min ago", "1 h ago", "23 h ago", "1 d ago", "2 d ago"]);
});

test("the time to reset: days and hours from a day on, else hours and minutes", async () => {
  const { timeLeft } = await barModule();
  assert.deepEqual([timeLeft(59), timeLeft(3600 + 120), timeLeft(86399), timeLeft(86400), timeLeft(3 * 86400 + 4 * 3600 + 59)], ["0h 0m", "1h 2m", "23h 59m", "1d 0h", "3d 4h"]);
});

// ---- The supplier of Claude Code's usage labels ----

const SID = "0b5c3a52-1f2e-4d6a-9c1b-7e8f9a0b1c2d";
const SESSION_FILE = "/home/u/.claude/sessions/4242.json";
const TRANSCRIPT = `/home/u/.claude/projects/-home-u-dotfiles/${SID}.jsonl`;
const TREE_DIR = "/home/u/dotfiles/.git/worktrees/feat";
const line = (r) => JSON.stringify(r);
const reply = (id, model, [input, create, read], more = {}) => line({ type: "assistant", cwd: "/home/u/dotfiles/.worktrees/feat", gitBranch: "feat/x", isSidechain: false, message: { id, model, usage: { input_tokens: input, cache_creation_input_tokens: create, cache_read_input_tokens: read, output_tokens: 7 } }, ...more });
const compact = (trigger, pre, post) => line({ type: "system", subtype: "compact_boundary", isSidechain: false, compactMetadata: { trigger, preTokens: pre, ...(post === undefined ? {} : { postTokens: post }) } });
// Two compactions, a reply of Opus 5.5 at 489k, then what does not count: a
// sub-agent's reply, a synthetic one, an API error.
const TURNS = [
  compact("manual", 300000, 20000),
  compact("auto", 390000, 18000),
  line({ type: "user", cwd: "/home/u/dotfiles/.worktrees/feat", gitBranch: "feat/x", isSidechain: false, message: { role: "user", content: "secret words" } }),
  reply("m1", "claude-opus-5-5", [1000, 2000, 486000]),
  reply("m2", "claude-haiku-5-5", [5, 0, 0], { isSidechain: true }),
  reply("m3", "<synthetic>", [0, 0, 0]),
  reply("m4", "claude-opus-5-5", [1, 1, 1], { isApiErrorMessage: true }),
];
const transcript = (lines) => `${lines.join("\n")}\n`;

function supplyHost() {
  const host = fakeHost();
  host.machineList = [{ name: null, layout: "ready" }, { name: "vps", layout: "unavailable" }];
  host.terminalList = [
    { address: "t1", program: CLAUDE, status: "working", labels: { "herdr.space": "s1" } },
    { address: "t3", program: SHELL, labels: { "herdr.space": "s1" } },
    { address: "t6", program: prog("pi"), labels: { "herdr.space": "s1" } },
    { address: "vps/t8", program: CLAUDE, labels: { "herdr.space": "s2" } },
  ];
  host.hcGot.t1 = { code: 0, stdout: JSON.stringify({ address: "t1", pid: 100, foreground: { pid: 4242, name: "claude" } }), stderr: "" };
  host.files[SESSION_FILE] = JSON.stringify({ pid: 4242, sessionId: SID, cwd: "/home/u/dotfiles", startedAt: 1 });
  host.files[`${TREE_DIR}/commondir`] = "../..\n";
  host.git["rev-parse"] = { code: 0, stdout: `${TREE_DIR}\n`, stderr: "" };
  host.disk[TRANSCRIPT] = transcript(TURNS);
  return host;
}

const supplyTimer = (cx) => cx.timers.find((t) => t.ms === 5000);
const shown = ([cmd, args]) => (cmd !== "sh" ? [cmd, ...args] : args[1] === supplier.POLL ? ["POLL", ...args.slice(3)] : args[1] === supplier.PINNED_GREP ? ["grep up to", ...args.slice(3)] : [cmd, ...args]);
const herePolls = (host) => host.execs.filter(([cmd, args, o]) => cmd === "sh" && args[1] === supplier.POLL && !o?.on);
async function supplyTick(cx, at = NOW) {
  await withClock(at, async () => {
    supplyTimer(cx).fn(cx);
    await settle();
  });
}
const isLimitKey = (k) => k === "usage.limits" || k === "usage.limits.at" || k === "usage.extra" || k.startsWith("usage.limit.");
const usageOf = (host, address) => Object.fromEntries(Object.entries(host.terminalList.find((t) => t.address === address).labels).filter(([k]) => k.startsWith("usage.")));
const contextOf = (host, address) => Object.fromEntries(Object.entries(usageOf(host, address)).filter(([k]) => !isLimitKey(k)));
// The writes of a session's labels, not of the limits.
const labelCalls = (host) => host.hcCalls.filter((a) => a[0] === "label" && !a.slice(2, -1).some((kv) => isLimitKey(kv.split("=")[0])));
const SESSION_LABELS = {
  "usage.provider": "claude", "usage.model": "Opus 5.5", "usage.context.percent": "49", "usage.context.tokens": "489000", "usage.context.size": "1000000",
  "usage.worktree": "feat/x", "usage.compactions": "2", "usage.compaction.trigger": "auto", "usage.compaction.pre": "390000", "usage.compaction.post": "18000",
};

test("supplier: the model's name for people from its id, its context window as model-config.md lists it, 200k where Claude Code is told to keep to it, a guessed 200k for a model the table does not know, a guessed 1M for a context past 200k", async () => {
  const { modelName, contextWindow } = await barModule();
  assert.deepEqual(["claude-opus-5-5", "claude-sonnet-4-6[1m]", "claude-haiku-4-5-20251001", "claude-fable-1", "claude-3-5-sonnet-20241022", "gpt-5"].map(modelName), ["Opus 5.5", "Sonnet 4.6", "Haiku 4.5", "Fable 1", "Sonnet 3.5", "gpt-5"]);
  const size = (id, no = false) => Object.values(contextWindow(id, no));
  assert.deepEqual(size("claude-opus-5-5"), [1000000, false]);
  assert.deepEqual(size("claude-opus-4-7"), [1000000, false]);
  assert.deepEqual(size("claude-opus-4-6"), [200000, false], "Opus 4.6 without [1m]");
  assert.deepEqual(size("claude-opus-4-6[1m]"), [1000000, false]);
  assert.deepEqual(size("claude-sonnet-4-6"), [200000, false]);
  assert.deepEqual(size("claude-sonnet-5"), [1000000, false]);
  assert.deepEqual(size("claude-haiku-5-5"), [1000000, false]);
  assert.deepEqual(size("claude-haiku-4-5-20251001"), [200000, false]);
  assert.deepEqual(size("claude-fable-1"), [1000000, false]);
  assert.deepEqual(size("claude-opus-5-5", true), [200000, false], "CLAUDE_CODE_DISABLE_1M_CONTEXT=1");
  assert.deepEqual(size("claude-opus-4-6[1m]", true), [200000, false]);
  assert.deepEqual(size("my-gateway-model"), [200000, true]);
  assert.deepEqual(size("claude-mystery-9"), [200000, true]);
  const past = (id, tokens, no = false) => Object.values(contextWindow(id, no, tokens));
  assert.deepEqual(past("claude-opus-4-6", 200000), [200000, false]);
  assert.deepEqual(past("claude-opus-4-6", 200001), [1000000, true], "a 200k model past 200k: a guessed 1M");
  assert.deepEqual(past("claude-mystery-9", 300000), [1000000, true]);
  assert.deepEqual(past("claude-opus-5-5", 300000, true), [1000000, true]);
  assert.deepEqual(past("claude-opus-5-5", 300000), [1000000, false], "a 1M model stays sure");
});

test("supplier: a transcript's tail gives the newest main-chain reply's model and context (input, cache creation and cache read), skipping a sub-agent's, a synthetic one and an API error, the newest record's folder and branch; a line cut at the start does not parse and counts as none; the compactions of the session itself", async () => {
  const { lastTurn, compactionsIn } = await barModule();
  const want = { model: "claude-opus-5-5", tokens: 489000, cwd: "/home/u/dotfiles/.worktrees/feat", branch: "feat/x" };
  assert.deepEqual(lastTurn(transcript(TURNS)), want);
  assert.deepEqual(lastTurn(transcript([reply("m0", "claude-opus-5-5", [9, 9, 9]), ...TURNS.slice(3)]).slice(40)), want, "cut inside the first line");
  for (const at of [5, 40, 120, 200]) assert.equal(lastTurn(transcript([reply("m0", "claude-opus-5-5", [9, 9, 9])]).slice(at)), null, `only a line cut at ${at}`);
  assert.equal(lastTurn(transcript(TURNS.slice(4))), null, "nothing that counts");
  assert.deepEqual(lastTurn(transcript([...TURNS, line({ type: "user", cwd: "/home/u/other", gitBranch: "", isSidechain: false })])), { ...want, cwd: "/home/u/other", branch: null }, "the newest record's folder");
  assert.deepEqual(compactionsIn(transcript(TURNS)), { count: 2, trigger: "auto", pre: 390000, post: 18000 });
  assert.deepEqual(compactionsIn(transcript([compact("manual", 300000)])), { count: 1, trigger: "manual", pre: 300000, post: null }, "no post tokens");
  const sideways = line({ ...JSON.parse(compact("auto", 90000, 9000)), isSidechain: true });
  assert.deepEqual(compactionsIn(transcript([...TURNS, sideways])), { count: 2, trigger: "auto", pre: 390000, post: 18000 }, "a sub-agent's compaction does not count");
  assert.equal(compactionsIn(""), null);
});

test("supplier: /usage's report gives the limits: the 5-hour window as 5h where the report has one and none where it has not, the week as wk, a model's week as wk and its name, each with its percent, reset, window and severity; a model's week without its name and a kind it does not know left out; extra usage off or its amount of the limit", async () => {
  const { limitsIn } = await barModule();
  const week = { id: "weekly_all", name: "wk", window: 604800, scope: null, percent: 31, resetsAt: Math.floor(Date.parse(WEEKLY[0].resets_at) / 1000), severity: "normal" };
  const fable = { id: "weekly_fable", name: "wk Fable", window: 604800, scope: "Fable", percent: 0, resetsAt: Math.floor(Date.parse(WEEKLY[1].resets_at) / 1000), severity: "normal" };
  assert.deepEqual(limitsIn(USAGE_OUT), { limits: [week, fable], extra: "off" });
  const session = { kind: "session", group: "session", percent: 12.4, resets_at: "2027-01-15T11:50:00+00:00", scope: null, severity: "warning", is_active: true };
  const out = [usageReport([WEEKLY[1], session, WEEKLY[0]], { is_enabled: true, monthly_limit: 50, used_credits: 4.2, utilization: 8, currency: "USD" })].map(line).join("\n");
  assert.deepEqual(limitsIn(out), { limits: [{ id: "session", name: "5h", window: 18000, scope: null, percent: 12, resetsAt: NOW + 3 * 3600 + 50 * 60, severity: "warning" }, week, fable], extra: "4.2 of 50 USD" });
  const nameless = [{ ...WEEKLY[1], scope: null }, { ...WEEKLY[1], scope: { model: null } }, { ...WEEKLY[1], scope: { model: { display_name: 7 } } }, { ...WEEKLY[1], scope: { model: { display_name: "" } } }];
  assert.deepEqual(limitsIn(line(usageReport([WEEKLY[0], ...nameless]))).limits.map((l) => l.id), ["weekly_all"], "a model's week without the model's name is left out");
  assert.deepEqual(limitsIn(line(usageReport([{ ...WEEKLY[0], kind: "monthly" }, WEEKLY[0]]))).limits.map((l) => l.id), ["weekly_all"], "a kind the bar does not know is left out");
  assert.equal(limitsIn("not json\n"), null);
  assert.equal(limitsIn(line({ type: "result" })), null);
});

test("supplier: while the window is seen, a Claude terminal on this computer gets its session's labels from its transcript: model, context, window, compactions and the worktree's branch; what it reads at first: hc get in POLL, sessions/<pid>.json, the transcript's path (test), size and inode (stat), its end (dd), compactions and mise run worktree-new's ready line (grep up to the byte read), the process's environment for the 1M switch, git rev-parse and commondir for the worktree; nothing else", async () => {
  const host = supplyHost();
  const { cx } = await statusBar({ host });
  assert.ok(supplyTimer(cx), "a 5 s timer");
  const warned = await consoleWarnings(() => supplyTick(cx));
  assert.deepEqual(contextOf(host, "t1"), { ...SESSION_LABELS, "usage.at": String(NOW) });
  assert.deepEqual(host.hcCalls.filter((a) => a[0] === "get"), [], "hc get runs in POLL");
  assert.deepEqual(["t3", "t6", "vps/t8"].map((a) => usageOf(host, a)), [{}, {}, {}], "a shell, a Pi, a Claude on a machine not connected: nothing");
  assert.deepEqual(host.reads.map(([path]) => path).filter((p) => !p.startsWith("/fake-home/")), [SESSION_FILE, `${TREE_DIR}/commondir`], "no credential, no ~/.claude.json");
  const size = String(Buffer.byteLength(host.disk[TRANSCRIPT]));
  assert.deepEqual(host.execs.filter(([cmd]) => !["claude"].includes(cmd)).map(shown), [
    ["POLL", "t1", "", "", ""],
    ["test", "-f", TRANSCRIPT],
    ["stat", "-c", "%s %i", "--", TRANSCRIPT],
    ["dd", `if=${TRANSCRIPT}`, "iflag=skip_bytes,count_bytes", "skip=0", `count=${size}`, "bs=1M", "status=none"],
    ["grep up to", size, TRANSCRIPT, '"subtype":"compact_boundary"'],
    ["grep up to", size, TRANSCRIPT, "✓ worktree ready: "],
    ["grep", "-qzx", "CLAUDE_CODE_DISABLE_1M_CONTEXT=1", "/proc/4242/environ"],
    ["env", "LC_ALL=C", "git", ...HARDENED, "rev-parse", "--absolute-git-dir"],
  ]);
  assert.deepEqual(gitAsks(host), [["git", ["rev-parse", "--absolute-git-dir"], { cwd: "/home/u/dotfiles/.worktrees/feat", on: null }]]);
  assert.deepEqual(warned, [], "nothing said, no transcript text anywhere");
});

test("supplier: labels are written only when a value changed, with usage.at; an unchanged transcript is not read again", async () => {
  const host = supplyHost();
  const { cx } = await statusBar({ host });
  await supplyTick(cx);
  assert.equal(labelCalls(host).length, 1);
  const tails = () => host.execs.filter(([cmd]) => cmd === "tail" || cmd === "dd").length;
  await supplyTick(cx, NOW + 5);
  assert.deepEqual([labelCalls(host).length, tails()], [1, 1], "the same size: no tail, no write");
  host.disk[TRANSCRIPT] = transcript([...TURNS, reply("m5", "claude-opus-5-5", [1000, 3000, 596000])]);
  await supplyTick(cx, NOW + 10);
  assert.deepEqual(labelCalls(host).at(-1), ["label", "t1", "usage.context.percent=60", "usage.context.tokens=600000", `usage.at=${NOW + 10}`]);
  host.disk[TRANSCRIPT] += `${line({ type: "user", isSidechain: false, cwd: "/home/u/dotfiles/.worktrees/feat", gitBranch: "feat/x" })}\n`;
  await supplyTick(cx, NOW + 15);
  assert.equal(labelCalls(host).length, 2, "grown, but the same values");
});

test("supplier: a reply farther back than 256 KiB is looked for in an end twice as long, up to 2 MiB", async () => {
  const host = supplyHost();
  const long = line({ type: "user", isSidechain: false, cwd: "/home/u/dotfiles", message: { content: "x".repeat(400 * 1024) } });
  host.disk[TRANSCRIPT] = transcript([...TURNS, long]);
  const { cx } = await statusBar({ host });
  await supplyTick(cx);
  const ends = (h) => h.execs.filter(([cmd]) => cmd === "dd").map(([, args]) => args[3]);
  assert.deepEqual(ends(host), ["count=262144", `count=${Buffer.byteLength(host.disk[TRANSCRIPT])}`]);
  assert.equal(contextOf(host, "t1")["usage.context.percent"], "49");
  const far = supplyHost();
  far.disk[TRANSCRIPT] = transcript([...TURNS, line({ type: "user", isSidechain: false, message: { content: "x".repeat(2100 * 1024) } })]);
  const second = await statusBar({ host: far });
  await supplyTick(second.cx);
  assert.deepEqual(ends(far), ["count=262144", "count=524288", "count=1048576", "count=2097152"]);
  assert.deepEqual(contextOf(far, "t1"), { "usage.provider": "claude", "usage.at": String(NOW) }, "no reply within 2 MiB: the provider alone");
});

test("supplier: a transcript not under the folder's name is the one file of that session under projects/; a session with no transcript, two of them or no reply yet has the provider alone, and a stale context is cleared", async () => {
  const host = supplyHost();
  const moved = `/home/u/.claude/projects/-home-u-long-name-cut/${SID}.jsonl`;
  host.disk = { [moved]: host.disk[TRANSCRIPT] };
  const { cx } = await statusBar({ host });
  await supplyTick(cx);
  assert.deepEqual(contextOf(host, "t1"), { ...SESSION_LABELS, "usage.at": String(NOW) });
  assert.deepEqual(host.execs.find(([cmd]) => cmd === "find")[1], ["/home/u/.claude/projects", "-mindepth", "2", "-maxdepth", "2", "-type", "f", "-name", `${SID}.jsonl`]);
  host.disk = {};
  await supplyTick(cx, NOW + 5);
  assert.deepEqual(contextOf(host, "t1"), { "usage.provider": "claude", "usage.at": String(NOW + 5) });
  const twice = supplyHost();
  twice.disk = { [moved]: twice.disk[TRANSCRIPT], [`/home/u/.claude/projects/-home-u-other/${SID}.jsonl`]: twice.disk[TRANSCRIPT] };
  const second = await statusBar({ host: twice });
  await supplyTick(second.cx);
  assert.deepEqual(contextOf(twice, "t1"), { "usage.provider": "claude", "usage.at": String(NOW) }, "two files of that session: neither");
});

test("supplier: a find that fails while it looks for a moved transcript, though it printed one, gives the provider alone, said once on the console with its exit code and first line", async () => {
  const host = supplyHost();
  const moved = `/home/u/.claude/projects/-home-u-long-name-cut/${SID}.jsonl`;
  host.disk = { [moved]: host.disk[TRANSCRIPT] };
  host.findRun = { code: 1, stdout: `${moved}\n`, stderr: "find: '/home/u/.claude/projects/-x': Permission denied\nmore" };
  const { cx } = await statusBar({ host });
  const warned = await consoleWarnings(async () => {
    await supplyTick(cx);
    await supplyTick(cx, NOW + 5);
  });
  assert.deepEqual(warned, ["status-bar: cannot read Claude Code's session in t1: find failed with 1: find: '/home/u/.claude/projects/-x': Permission denied"]);
  assert.deepEqual(contextOf(host, "t1"), { "usage.provider": "claude", "usage.at": String(NOW) });
});

test("supplier: no worktree label outside a linked worktree; a Claude Code told to keep to 200k gets that window, unless its context is past it: then a guessed 1M", async () => {
  const host = supplyHost();
  delete host.files[`${TREE_DIR}/commondir`];
  host.environ["/proc/4242/environ"] = ["PATH=/bin", "CLAUDE_CODE_DISABLE_1M_CONTEXT=1"];
  host.disk[TRANSCRIPT] = transcript([...TURNS, reply("m5", "claude-opus-5-5", [1000, 2000, 147000])]);
  const { cx } = await statusBar({ host });
  await supplyTick(cx);
  const shown = () => ["usage.worktree", "usage.context.size", "usage.context.percent", "usage.context.guessed"].map((k) => contextOf(host, "t1")[k]);
  assert.deepEqual(shown(), [undefined, "200000", "75", undefined]);
  host.disk[TRANSCRIPT] += `${reply("m6", "claude-opus-5-5", [1000, 2000, 297000])}\n`;
  await supplyTick(cx, NOW + 5);
  assert.deepEqual(shown(), [undefined, "1000000", "30", "1"]);
});

// A Bash tool result of `mise run worktree-new` in the session's transcript.
const made = (path, branch, more = {}, content = `Preparing worktree (new branch '${branch}')\n✓ worktree ready: ${path}  (branch ${branch}, base main)\n`) =>
  line({ type: "user", cwd: "/home/u/dotfiles", gitBranch: "main", isSidechain: false, message: { role: "user", content: [{ type: "tool_result", tool_use_id: "toolu_1", content }] }, ...more });

test("supplier: outside a linked worktree the worktree is the one the session's tool results last said mise run worktree-new made, from main chain or sidechain, while its folder is there; a linked worktree of Claude's own last turn wins; the line quoted anywhere else counts not", async () => {
  const host = supplyHost();
  delete host.files[`${TREE_DIR}/commondir`];
  const one = "/home/u/dotfiles/.worktrees/fix/a", two = "/home/u/dotfiles/.worktrees/feature/b c";
  host.disk[TRANSCRIPT] = transcript([
    made(one, "fix/a"),
    made(two, "feature/b-c", { isSidechain: true }, [{ type: "text", text: `✓ worktree ready: ${two}  (branch feature/b-c, base main)` }]),
    ...TURNS,
    line({ type: "assistant", isSidechain: false, message: { model: "claude-opus-5-5", content: [{ type: "text", text: `✓ worktree ready: ${one}  (branch fix/a, base main)` }] } }),
    line({ type: "user", isSidechain: false, message: { role: "user", content: `✓ worktree ready: ${one}  (branch fix/a, base main)` } }),
  ]);
  host.disk[one] = "";
  host.disk[two] = "";
  const { cx } = await statusBar({ host });
  await supplyTick(cx);
  assert.equal(contextOf(host, "t1")["usage.worktree"], "feature/b-c", "the last one made, a sub-agent's too");
  assert.deepEqual(host.execs.filter(([cmd, args]) => cmd === "sh" && args.at(-1) === "✓ worktree ready: ").map(shown), [["grep up to", String(Buffer.byteLength(host.disk[TRANSCRIPT])), TRANSCRIPT, "✓ worktree ready: "]]);
  assert.deepEqual(host.execs.filter(([cmd]) => cmd === "test").map(([, args]) => args).at(-1), ["-d", two]);
  delete host.disk[two];
  await supplyTick(cx, NOW + 5);
  assert.equal(contextOf(host, "t1")["usage.worktree"], undefined, "its folder gone: none, not the one before");
  const inTree = supplyHost();
  inTree.disk = { ...host.disk, [two]: "" };
  const linked = await statusBar({ host: inTree });
  await supplyTick(linked.cx);
  assert.equal(contextOf(inTree, "t1")["usage.worktree"], "feat/x", "Claude's own turn in a linked worktree wins");
});

test("supplier: the ready line the bar looks for is the one mise run worktree-new prints", () => {
  const task = readFileSync(join(here, "../../mise/.config/mise/tasks/worktree-new"), "utf8");
  const echo = task.match(/^echo "(✓ worktree ready: .*)"$/m)?.[1];
  assert.ok(echo, "worktree-new echoes its ready line");
  const printed = echo.replace("$wt", "/r/.worktrees/feat/x y").replace("${type}/${slug}", "feat/x").replace("${base}", "main");
  assert.deepEqual(supplier.madeWorktree(made("/ignored", "ignored", {}, `${printed}\n`)), { path: "/r/.worktrees/feat/x y", branch: "feat/x" });
});

test("supplier: a ready line counts at a line's start with an absolute path: a grep -n hit or a Read quoting it after the real one, a relative one and one in an assistant's tool_result-shaped part leave the real one", () => {
  const real = made("/home/u/dotfiles/.worktrees/fix/a", "fix/a");
  const quoted = (q) => line({ type: "user", isSidechain: false, message: { role: "user", content: [{ type: "tool_result", tool_use_id: "toolu_2", content: `${q}\n` }] } });
  const echo = "echo \"✓ worktree ready: $wt  (branch ${type}/${slug}, base ${base})\"";
  const check = "  check \"ready line\" grep -qF \"✓ worktree ready: /home/u/q  (branch feat/q, base main)\"";
  for (const later of [
    quoted(`mise/.config/mise/tasks/worktree-new:56:${echo}`),
    quoted(`    56→${echo}`),
    quoted(`tests/bash/worktree-new.sh:153:${check}`),
    quoted(`   153→${check}`),
    quoted("✓ worktree ready: .worktrees/feat/q  (branch feat/q, base main)"),
    line({ type: "assistant", isSidechain: false, message: { content: [{ type: "tool_result", content: "✓ worktree ready: /home/u/q  (branch feat/q, base main)\n" }] } }),
  ]) {
    assert.deepEqual(supplier.madeWorktree(transcript([real, later])), { path: "/home/u/dotfiles/.worktrees/fix/a", branch: "fix/a" }, later);
  }
});

test("supplier: a ready line's path counts up to 1024 characters and its branch up to 255, one more and the line counts not", () => {
  const line = (path, branch) => `✓ worktree ready: ${path}  (branch ${branch}, base main)\n`;
  const path = (n) => `/${"p".repeat(n - 1)}`;
  assert.deepEqual(supplier.readyIn(line(path(1024), "b".repeat(255))), { path: path(1024), branch: "b".repeat(255) });
  assert.equal(supplier.readyIn(line(path(1025), "b")), null, "path one longer");
  assert.equal(supplier.readyIn(line("/w", "b".repeat(256))), null, "branch one longer");
});

test("supplier: 30,000 ready-line beginnings in a tool result are read in bounded time and give no worktree", () => {
  for (const unit of ["✓ worktree ready: /x ", "✓ worktree ready: /x  (branch "]) {
    const text = made("/ignored", "ignored", {}, unit.repeat(30000));
    const start = performance.now();
    assert.equal(supplier.madeWorktree(text), null, unit);
    const took = performance.now() - start;
    assert.ok(took < 150, `${unit}: ${took} ms`);
  }
});

test("supplier: nothing is read or written while the window is not seen, for a terminal whose foreground is no Claude session, or under herdr-app check", async () => {
  const host = supplyHost();
  const { cx } = await statusBar({ host });
  host.windowValue = { platform: "linux", visible: false };
  await supplyTick(cx);
  assert.deepEqual([host.hcCalls, host.execs], [[], []]);
  host.windowValue = { platform: "linux", visible: true };
  host.hcGot.t1 = { code: 0, stdout: JSON.stringify({ address: "t1", pid: 100, foreground: { pid: 100, name: "bash" } }), stderr: "" };
  await supplyTick(cx);
  assert.deepEqual([contextOf(host, "t1")["usage.provider"], host.reads.filter(([path]) => path.includes("/.claude/"))], [undefined, []], "no sessions/<pid>.json for bash, no provider");
});

test("supplier: the limits come from claude -p /usage, asked in the home folder with the user's settings alone, hooks and MCP servers off and no session kept, at the start and then every 180 s while a Claude terminal is there; every Claude terminal gets them, a new one from the newest", async () => {
  const host = supplyHost();
  const { cx } = await statusBar({ host });
  await supplyTick(cx);
  const runs = () => host.execs.filter(([cmd, args]) => cmd === "claude" && args[0] === "-p");
  assert.deepEqual(runs().map(([cmd, args, opts]) => [cmd, args, opts]), [["claude", ["-p", "/usage", "--output-format", "stream-json", "--verbose", "--no-session-persistence", "--setting-sources", "user", "--strict-mcp-config", "--settings", '{"disableAllHooks":true}'], { cwd: "/home/u", timeout: 60000 }]], "only the user's settings, no MCP server, in the home folder");
  const resets = String(Math.floor(Date.parse(WEEKLY[0].resets_at) / 1000));
  const LIMIT_LABELS = {
    "usage.limits": "weekly_all,weekly_fable", "usage.limits.at": String(NOW), "usage.extra": "off",
    "usage.limit.weekly_all.name": "wk", "usage.limit.weekly_all.kind": "percent", "usage.limit.weekly_all.percent": "31", "usage.limit.weekly_all.resets_at": resets, "usage.limit.weekly_all.window": "604800", "usage.limit.weekly_all.severity": "normal",
    "usage.limit.weekly_fable.name": "wk Fable", "usage.limit.weekly_fable.kind": "percent", "usage.limit.weekly_fable.percent": "0", "usage.limit.weekly_fable.resets_at": String(Math.floor(Date.parse(WEEKLY[1].resets_at) / 1000)), "usage.limit.weekly_fable.window": "604800", "usage.limit.weekly_fable.scope": "Fable", "usage.limit.weekly_fable.severity": "normal",
  };
  assert.deepEqual(usageOf(host, "t1"), { ...SESSION_LABELS, ...LIMIT_LABELS, "usage.at": String(NOW) });
  await supplyTick(cx, NOW + 179);
  assert.equal(runs().length, 1, "not within 180 s");
  host.terminalList.push({ address: "t9", program: CLAUDE, labels: { "herdr.space": "s1", "usage.limits": "five_hour", "usage.limit.five_hour.name": "5h" } });
  host.hcGot.t9 = host.hcGot.t1;
  await supplyTick(cx, NOW + 179);
  assert.deepEqual(usageOf(host, "t9"), { ...SESSION_LABELS, ...LIMIT_LABELS, "usage.at": String(NOW + 179) }, "a new Claude terminal: the newest limits, its old ones gone, before the next ask");
  host.usageRun = { code: 0, stdout: USAGE_OUT.replace('"percent":31', '"percent":40'), stderr: "" };
  await supplyTick(cx, NOW + 180);
  assert.equal(runs().length, 2);
  assert.deepEqual(["t1", "t9"].map((a) => usageOf(host, a)["usage.limit.weekly_all.percent"]), ["40", "40"]);
  host.terminalList = host.terminalList.filter((t) => t.address !== "t1" && t.address !== "t9");
  await supplyTick(cx, NOW + 1200);
  assert.equal(runs().length, 2, "no Claude terminal: no ask");
});

test("supplier: a report without the 5-hour window writes none and clears the one a terminal has from an earlier read; one that has it again writes it", async () => {
  const host = supplyHost();
  Object.assign(host.terminalList[0].labels, { "usage.provider": "claude", ...limits(42, 68, NOW - 600) });
  const { cx } = await statusBar({ host });
  await supplyTick(cx);
  const sessionKeys = () => Object.keys(usageOf(host, "t1")).filter((k) => k.startsWith("usage.limit.session."));
  assert.deepEqual([usageOf(host, "t1")["usage.limits"], sessionKeys()], ["weekly_all,weekly_fable", []]);
  host.usageRun = { code: 0, stdout: [usageReport([{ kind: "session", percent: 12, resets_at: iso(NOW + 3600), severity: "normal" }, ...WEEKLY])].map(line).join("\n"), stderr: "" };
  await supplyTick(cx, NOW + 180);
  assert.deepEqual([usageOf(host, "t1")["usage.limits"], usageOf(host, "t1")["usage.limit.session.percent"]], ["session,weekly_all,weekly_fable", "12"]);
});

test("supplier: a /usage run that fails after a newer one started is not said; a failure after that is", async () => {
  const host = supplyHost();
  host.files[SETTINGS] = '{ "limits_every": 60 }';
  let fail;
  host.usageRun = new Promise((_resolve, reject) => (fail = reject));
  const { cx } = await statusBar({ host });
  const warned = await consoleWarnings(async () => {
    await supplyTick(cx);
    host.usageRun = { code: 0, stdout: USAGE_OUT, stderr: "" };
    await supplyTick(cx, NOW + 65);
    fail(new Error("timed out after 60000 ms"));
    await settle();
    host.usageRun = { code: 1, stdout: "", stderr: "Not logged in" };
    await supplyTick(cx, NOW + 130);
  });
  assert.deepEqual(warned, ["status-bar: claude -p /usage failed: exit 1: Not logged in"]);
});

test("supplier: a failed /usage keeps the limits with the time they were read, said once on the console until one works again", async () => {
  const host = supplyHost();
  const { cx } = await statusBar({ host });
  await supplyTick(cx);
  host.usageRun = { code: 1, stdout: "", stderr: "API Error: 529 overloaded\nmore" };
  const warned = await consoleWarnings(async () => {
    await supplyTick(cx, NOW + 180);
    await supplyTick(cx, NOW + 360);
  });
  assert.deepEqual(warned, ["status-bar: claude -p /usage failed: exit 1: API Error: 529 overloaded"]);
  assert.deepEqual([usageOf(host, "t1")["usage.limits.at"], usageOf(host, "t1")["usage.limit.weekly_all.percent"]], [String(NOW), "31"]);
  host.usageRun = { code: 0, stdout: USAGE_OUT, stderr: "" };
  await supplyTick(cx, NOW + 540);
  host.usageRun = { code: 0, stdout: "{}\n", stderr: "" };
  assert.deepEqual(await consoleWarnings(() => supplyTick(cx, NOW + 720)), ["status-bar: claude -p /usage failed: exit 0, no usage report"], "said again after one that worked");
});

test("supplier: \"limits_every\" in status-bar/settings.json sets the seconds between two asks, 60 or more; another value is said once a start and 180 holds", async () => {
  for (const [text, every, said] of [['{ "limits_every": 60 }', 60, null], ['{ "limits_every": 59 }', 180, '"limits_every" is not a whole number of seconds, 60 or more'], ['{ "limits_every": "5m" }', 180, '"limits_every" is not a whole number of seconds, 60 or more']]) {
    const host = supplyHost();
    host.files[SETTINGS] = text;
    const { cx } = await statusBar({ host });
    await supplyTick(cx);
    await supplyTick(cx, NOW + every - 1);
    await supplyTick(cx, NOW + every);
    assert.equal(host.execs.filter(([cmd, args]) => cmd === "claude" && args[0] === "-p").length, 2, text);
    const notes = host.notes.filter((n) => n.title === "Status bar: settings unusable");
    assert.deepEqual(notes.map((n) => n.body.includes(said)), said ? [true] : [], text);
  }
});

test("supplier: a model the window table does not know gets a guessed window, marked, and the mark goes once a known model replies", async () => {
  const host = supplyHost();
  host.disk[TRANSCRIPT] = transcript([...TURNS, reply("m5", "claude-mystery-9", [1000, 2000, 97000])]);
  const { cx } = await statusBar({ host });
  await supplyTick(cx);
  const shown = () => ["usage.model", "usage.context.size", "usage.context.guessed"].map((k) => contextOf(host, "t1")[k]);
  assert.deepEqual(shown(), ["Mystery 9", "200000", "1"]);
  host.disk[TRANSCRIPT] += `${reply("m6", "claude-opus-5-5", [1000, 2000, 97000])}\n`;
  await supplyTick(cx, NOW + 5);
  assert.deepEqual(shown(), ["Opus 5.5", "1000000", undefined]);
});

test("supplier: the session is the one sessions/<pid>.json names for the Claude Code that runs, also where claude-resume's label for the terminal's shell names another", async () => {
  const NEW = "11111111-2222-3333-4444-555555555555";
  const host = supplyHost();
  host.hcGot.t1 = { code: 0, stdout: JSON.stringify({ address: "t1", pid: 100, foreground: { pid: 4242, name: "claude" }, labels: { "claude-resume": JSON.stringify({ session: SID, cwd: "/home/u/dotfiles", shell: 100, boot: "b1" }) } }), stderr: "" };
  host.files[SESSION_FILE] = JSON.stringify({ pid: 4242, sessionId: NEW, cwd: "/home/u/dotfiles" });
  host.disk[`/home/u/.claude/projects/-home-u-dotfiles/${NEW}.jsonl`] = transcript([reply("n1", "claude-opus-5-5", [1000, 2000, 297000])]);
  const { cx } = await statusBar({ host });
  await supplyTick(cx);
  assert.deepEqual([contextOf(host, "t1")["usage.context.percent"], host.reads.map(([path]) => path).filter((path) => path.includes("/.claude/"))], ["30", [SESSION_FILE]]);
});

test("supplier: a Claude terminal whose hc get fails, or whose session file is missing or holds no session id and folder, has the provider alone, said once on the console; a session id that is no id goes into no path", async () => {
  const noSession = "~/.claude/sessions/4242.json holds no session id and folder";
  for (const [name, change, said] of [
    ["hc get fails", (host) => (host.hcGot.t1 = { code: 1, stdout: "", stderr: "no such terminal" }), "hc get t1 failed with 1: no such terminal"],
    ["hc get gives no JSON", (host) => (host.hcGot.t1 = { code: 0, stdout: "nope", stderr: "" }), "hc get t1 gave no JSON"],
    ["no pid", (host) => (host.hcGot.t1 = { code: 0, stdout: JSON.stringify({ pid: 100, foreground: { name: "claude" } }), stderr: "" }), "hc get t1 names no pid for Claude Code"],
    ["no session file", (host) => delete host.files[SESSION_FILE], "no ~/.claude/sessions/4242.json"],
    ["a path for a session id", (host) => (host.files[SESSION_FILE] = JSON.stringify({ sessionId: "../../x", cwd: "/home/u/dotfiles" })), noSession],
    ["a pattern for a session id", (host) => (host.files[SESSION_FILE] = JSON.stringify({ sessionId: "*", cwd: "/home/u/dotfiles" })), noSession],
    ["no folder", (host) => (host.files[SESSION_FILE] = JSON.stringify({ sessionId: SID })), noSession],
    ["no JSON", (host) => (host.files[SESSION_FILE] = "{"), noSession],
  ]) {
    const host = supplyHost();
    change(host);
    const { cx } = await statusBar({ host });
    const warned = await consoleWarnings(async () => {
      await supplyTick(cx);
      await supplyTick(cx, NOW + 5);
    });
    assert.deepEqual(warned, [`status-bar: cannot read Claude Code's session in t1: ${said}`], name);
    assert.deepEqual(contextOf(host, "t1"), { "usage.provider": "claude", "usage.at": String(NOW) }, name);
    assert.deepEqual(host.execs.filter(([cmd]) => cmd !== "claude").map(shown), Array(2).fill(["POLL", "t1", "", "", ""]), `${name}: no path built, nothing run but POLL`);
  }
});

test("supplier: a read that fails after one that worked is said again", async () => {
  const host = supplyHost();
  const { cx } = await statusBar({ host });
  const kept = host.files[SESSION_FILE];
  const warned = await consoleWarnings(async () => {
    delete host.files[SESSION_FILE];
    await supplyTick(cx);
    host.files[SESSION_FILE] = kept;
    await supplyTick(cx, NOW + 5);
    assert.deepEqual(contextOf(host, "t1"), { ...SESSION_LABELS, "usage.at": String(NOW + 5) });
    delete host.files[SESSION_FILE];
    await supplyTick(cx, NOW + 10);
  });
  assert.deepEqual(warned, ["status-bar: cannot read Claude Code's session in t1: no ~/.claude/sessions/4242.json", "status-bar: cannot read Claude Code's session in t1: no ~/.claude/sessions/4242.json: cat: /home/u/.claude/sessions/4242.json: No such file or directory"]);
});

test("supplier: a git that cannot tell whether the session's folder is a linked worktree leaves the worktree out, said once on the console, and is asked again on the next tick, the transcript not read again; a definite answer is kept", async () => {
  const host = supplyHost();
  host.git["rev-parse"] = { code: 128, stdout: "", stderr: "fatal: detected dubious ownership in repository\nmore" };
  const { cx } = await statusBar({ host });
  const transcriptReads = () => host.execs.filter(([cmd, args]) => ["tail", "dd", "grep"].includes(cmd) || (cmd === "sh" && args[1] === supplier.PINNED_GREP)).length;
  const warned = await consoleWarnings(async () => {
    await supplyTick(cx);
    await supplyTick(cx, NOW + 5);
  });
  assert.deepEqual(warned, ["status-bar: cannot tell whether Claude Code's session in t1 works in a linked worktree: fatal: detected dubious ownership in repository"]);
  const { "usage.worktree": _tree, ...noTree } = SESSION_LABELS;
  assert.deepEqual(contextOf(host, "t1"), { ...noTree, "usage.at": String(NOW) });
  assert.deepEqual([gitAsks(host).length, transcriptReads()], [2, 4], "not kept: git asked again; the end, the two greps up to it and the environment's grep once");
  host.git["rev-parse"] = { code: 0, stdout: `${TREE_DIR}\n`, stderr: "" };
  await supplyTick(cx, NOW + 10);
  assert.deepEqual([contextOf(host, "t1")["usage.worktree"], transcriptReads()], ["feat/x", 4], "the answer comes without a read of the transcript");
  host.disk[TRANSCRIPT] += `${reply("m5", "claude-opus-5-5", [1000, 3000, 596000])}\n`;
  await supplyTick(cx, NOW + 15);
  assert.deepEqual([contextOf(host, "t1")["usage.worktree"], gitAsks(host).length], ["feat/x", 3], "a definite answer is kept");
  const unread = supplyHost();
  unread.files[`${TREE_DIR}/commondir`] = new Error("permission denied");
  const second = await statusBar({ host: unread });
  assert.deepEqual(await consoleWarnings(() => supplyTick(second.cx)), ["status-bar: cannot tell whether Claude Code's session in t1 works in a linked worktree: permission denied"]);
});

test("supplier: an hc label that fails is said once on the console with its terminal, is tried again on the next tick alone, and the limits still reach the next terminal", async () => {
  const host = supplyHost();
  host.terminalList.push({ address: "t9", program: CLAUDE, labels: { "herdr.space": "s1" } });
  host.hcGot.t9 = host.hcGot.t1;
  const hc = host.hc;
  host.hc = async (args) => (args[0] === "label" && args[1] === "t1" ? (host.hcCalls.push(args), { code: 1, stdout: "", stderr: "no such terminal\nmore" }) : hc(args));
  const { cx } = await statusBar({ host });
  const warned = await consoleWarnings(async () => {
    for (const at of [NOW, NOW + 5, NOW + 10]) await supplyTick(cx, at);
  });
  assert.deepEqual(warned, ["status-bar: hc label t1 failed with 1: no such terminal"]);
  assert.equal(host.hcCalls.filter((a) => a[0] === "label" && a[1] === "t1").length, 4, "the session's and the limits' at the first tick, the session's at each one after");
  assert.equal(usageOf(host, "t9")["usage.limits"], "weekly_all,weekly_fable");
});

test("supplier: an hc label that fails after one that worked is said again", async () => {
  const host = supplyHost();
  let failing = true;
  const hc = host.hc;
  host.hc = async (args) => (args[0] === "label" && failing ? (host.hcCalls.push(args), { code: 1, stdout: "", stderr: "no such terminal" }) : hc(args));
  const { cx } = await statusBar({ host });
  const warned = await consoleWarnings(async () => {
    await supplyTick(cx);
    failing = false;
    await supplyTick(cx, NOW + 5);
    assert.equal(contextOf(host, "t1")["usage.context.percent"], "49");
    failing = true;
    host.disk[TRANSCRIPT] += `${reply("m5", "claude-opus-5-5", [1000, 3000, 596000])}\n`;
    await supplyTick(cx, NOW + 10);
  });
  assert.deepEqual(warned, Array(2).fill("status-bar: hc label t1 failed with 1: no such terminal"));
});

test("supplier: an hc label that throws is said once on the console with its terminal and its message, and the limits still reach the next terminal", async () => {
  const host = supplyHost();
  host.terminalList.push({ address: "t9", program: CLAUDE, labels: { "herdr.space": "s1" } });
  host.hcGot.t9 = host.hcGot.t1;
  const hc = host.hc;
  host.hc = async (args) => (args[0] === "label" && args[1] === "t1" ? Promise.reject(new Error("socket gone\nmore")) : hc(args));
  const { cx } = await statusBar({ host });
  const warned = await consoleWarnings(async () => {
    await supplyTick(cx);
    await supplyTick(cx, NOW + 5);
  });
  assert.deepEqual(warned, ["status-bar: hc label t1 failed: socket gone"]);
  assert.equal(usageOf(host, "t9")["usage.limits"], "weekly_all,weekly_fable");
});

test("supplier: one /usage run at a time; one still out 5 s after its timeout counts as gone, the next ask starts another, and the late answer is dropped", async () => {
  const host = supplyHost();
  host.files[SETTINGS] = '{ "limits_every": 60 }';
  let answer;
  host.usageRun = new Promise((resolve) => (answer = resolve));
  const { cx } = await statusBar({ host });
  const runs = () => host.execs.filter(([cmd, args]) => cmd === "claude" && args[0] === "-p").length;
  await supplyTick(cx);
  await supplyTick(cx, NOW + 64);
  assert.equal(runs(), 1, "64 s: still out");
  host.usageRun = { code: 0, stdout: USAGE_OUT, stderr: "" };
  await supplyTick(cx, NOW + 65);
  assert.equal(runs(), 2, "65 s: gone");
  assert.equal(usageOf(host, "t1")["usage.limit.weekly_all.percent"], "31");
  answer({ code: 0, stdout: USAGE_OUT.replace('"percent":31', '"percent":99'), stderr: "" });
  await settle();
  assert.equal(usageOf(host, "t1")["usage.limit.weekly_all.percent"], "31", "the late answer is dropped");
});

test("supplier: on this computer one sh run of POLL a tick asks for every Claude terminal due, with no hc get, test or stat of its own once their transcripts are known; the labels as before", async () => {
  const host = supplyHost();
  const sid = "3c4d5e6f-7a8b-4c9d-8e0f-1a2b3c4d5e6f";
  const other = `/home/u/.claude/projects/-home-u-dotfiles/${sid}.jsonl`;
  host.terminalList.push({ address: "t9", program: CLAUDE, status: "working", labels: { "herdr.space": "s1" } });
  host.hcGot.t9 = ok(JSON.stringify({ address: "t9", pid: 101, foreground: { pid: 4343, name: "claude" } }));
  host.files["/home/u/.claude/sessions/4343.json"] = JSON.stringify({ pid: 4343, sessionId: sid, cwd: "/home/u/dotfiles" });
  host.disk[other] = transcript([reply("n1", "claude-opus-5-5", [1000, 2000, 97000])]);
  const { cx } = await statusBar({ host });
  await supplyTick(cx);
  assert.deepEqual(herePolls(host).map(shown), [["POLL", "t1", "", "", "", "t9", "", "", ""]]);
  const t9 = { "usage.provider": "claude", "usage.model": "Opus 5.5", "usage.context.percent": "10", "usage.context.tokens": "100000", "usage.context.size": "1000000", "usage.worktree": "feat/x", "usage.at": String(NOW) };
  assert.deepEqual([contextOf(host, "t1"), contextOf(host, "t9")], [{ ...SESSION_LABELS, "usage.at": String(NOW) }, t9]);
  const seen = host.execs.length, written = labelCalls(host).length;
  await supplyTick(cx, NOW + 5);
  assert.deepEqual(host.execs.slice(seen).map(shown), [["POLL", "t1", "4242", TRANSCRIPT, "", "t9", "4343", other, ""]], "one exec for both");
  assert.deepEqual([host.hcCalls.filter((a) => a[0] !== "label"), labelCalls(host).length], [[], written], "no hc get of its own; nothing changed, nothing written");
  assert.deepEqual([contextOf(host, "t1"), contextOf(host, "t9")], [{ ...SESSION_LABELS, "usage.at": String(NOW) }, t9]);
});

test("supplier: on this computer a transcript that grew is read from the byte after the last whole line read, with no grep over the whole file; compactions and a worktree made in the added lines count as before", async () => {
  const host = supplyHost();
  delete host.files[`${TREE_DIR}/commondir`];
  const { cx } = await statusBar({ host });
  await supplyTick(cx);
  const size = Buffer.byteLength(host.disk[TRANSCRIPT]);
  const seen = host.execs.length;
  const tree = "/home/u/dotfiles/.worktrees/fix/a";
  host.disk[tree] = "";
  host.disk[TRANSCRIPT] += `${compact("auto", 500000, 30000)}\n${made(tree, "fix/a")}\n${reply("m5", "claude-opus-5-5", [1000, 3000, 596000])}\n`;
  await supplyTick(cx, NOW + 5);
  assert.deepEqual(host.execs.slice(seen).map(shown), [["POLL", "t1", "4242", TRANSCRIPT, ""], ["tail", "-c", `+${size + 1}`, "--", TRANSCRIPT], ["test", "-d", tree]], "the added bytes alone");
  assert.deepEqual(host.execs.filter(([cmd, args]) => cmd === "grep" && args[0] !== "-qzx"), [], "no grep over the whole file");
  const of = (...keys) => keys.map((k) => contextOf(host, "t1")[k]);
  assert.deepEqual(of("usage.context.percent", "usage.compactions", "usage.compaction.pre", "usage.worktree"), ["60", "3", "500000", "fix/a"]);
});

test("supplier: on this computer a Claude terminal whose session does not work is asked again once 60 s have passed, less half a tick, a working one every tick, one whose status changed at the next tick; a tick with none due starts no poll", async () => {
  const host = supplyHost();
  host.terminalList[0].status = "idle";
  host.terminalList.push({ address: "t9", program: CLAUDE, status: "working", labels: { "herdr.space": "s1" } });
  host.hcGot.t9 = host.hcGot.t1;
  const { cx } = await statusBar({ host });
  const asked = async (at) => {
    const execs = host.execs.length, hcs = host.hcCalls.length;
    await supplyTick(cx, NOW + at);
    const polled = herePolls(host).filter((x) => host.execs.indexOf(x) >= execs).map(([, args]) => args.slice(3).filter((_, i) => i % 4 === 0));
    return polled.length ? polled : [host.execs.length - execs, host.hcCalls.length - hcs];
  };
  assert.deepEqual(await asked(0), [["t1", "t9"]], "never asked");
  assert.deepEqual(await asked(5), [["t9"]], "working");
  host.terminalList.at(-1).status = "idle";
  assert.deepEqual(await asked(10), [["t9"]], "its status changed");
  assert.deepEqual(await asked(15), [0, 0], "none due: no poll started");
  assert.deepEqual(await asked(57.4), [0, 0], "57.4 s after t1 was asked");
  assert.deepEqual(await asked(57.5), [["t1"]], "57.5 s after t1 was asked: a tick that comes early counts");
  assert.deepEqual(await asked(65), [0, 0]);
  assert.deepEqual(await asked(67.4), [0, 0], "57.4 s after t9 was asked");
  assert.deepEqual(await asked(67.5), [["t9"]], "57.5 s after t9 was asked");
  host.terminalList[0].status = "blocked";
  assert.deepEqual(await asked(70), [["t1"]], "its status changed");
});

test("supplier: a Claude in a terminal of this computer that quits and one started there later counts as never asked, also when no other Claude terminal is left meanwhile", async () => {
  const host = supplyHost();
  host.terminalList[0].status = "idle";
  const { cx } = await statusBar({ host });
  await supplyTick(cx);
  Object.assign(host.terminalList[0], { program: SHELL, status: null });
  await supplyTick(cx, NOW + 5);
  Object.assign(host.terminalList[0], { program: CLAUDE, status: "idle" });
  await supplyTick(cx, NOW + 10);
  assert.equal(herePolls(host).length, 2, "the new Claude asked at once");
});

test("supplier: one poll of this computer at a time: one still out holds the next back, and the next due tick after it polls again", async () => {
  const host = supplyHost();
  const { cx } = await statusBar({ host });
  await supplyTick(cx);
  let free;
  host.hold = new Promise((resolve) => (free = resolve));
  await supplyTick(cx, NOW + 5);
  await supplyTick(cx, NOW + 10);
  assert.equal(herePolls(host).length, 2, "the one at 5 s still out at 10 s");
  delete host.hold;
  free();
  await settle();
  await supplyTick(cx, NOW + 15);
  assert.equal(herePolls(host).length, 3);
});

test("supplier: on this computer a transcript another file replaced (another inode), longer than the one read, is read again from its end", async () => {
  const host = supplyHost();
  const { cx } = await statusBar({ host });
  await supplyTick(cx);
  host.disk[TRANSCRIPT] = transcript([...TURNS, reply("m5", "claude-opus-5-5", [1000, 3000, 596000]), reply("m6", "claude-opus-5-5", [1000, 3000, 696000])]);
  host.inodes[TRANSCRIPT] = 2;
  const seen = host.execs.length;
  await supplyTick(cx, NOW + 5);
  const n = String(Buffer.byteLength(host.disk[TRANSCRIPT]));
  assert.deepEqual(host.execs.slice(seen).map(shown), [
    ["POLL", "t1", "4242", TRANSCRIPT, ""],
    ["dd", `if=${TRANSCRIPT}`, "iflag=skip_bytes,count_bytes", "skip=0", `count=${n}`, "bs=1M", "status=none"],
    ["grep up to", n, TRANSCRIPT, '"subtype":"compact_boundary"'],
    ["grep up to", n, TRANSCRIPT, "✓ worktree ready: "],
  ]);
  assert.deepEqual(["usage.context.percent", "usage.compactions"].map((k) => contextOf(host, "t1")[k]), ["70", "2"]);
});

test("supplier: a poll of this computer that fails writes no label, the terminals keeping the last ones, is said once on the console and asked again at the next tick its terminal is due, with no back-off; a later good poll clears it", async () => {
  const failing = (host, answer) => {
    const exec = host.exec;
    host.failing = true;
    host.exec = async (cmd, args, opts) => (host.failing && cmd === "sh" && args[1] === supplier.POLL && !opts?.on ? (host.execs.push([cmd, args, opts ?? null]), answer()) : exec(cmd, args, opts));
  };
  const host = supplyHost();
  failing(host, () => ({ code: 127, stdout: "", stderr: "sh: 1: hc: not found\nmore" }));
  const { cx } = await statusBar({ host });
  const said = "status-bar: cannot read Claude Code's sessions on this computer: the poll exited with 127: sh: 1: hc: not found";
  const warned = await consoleWarnings(async () => {
    await supplyTick(cx);
    await supplyTick(cx, NOW + 5);
    assert.deepEqual([herePolls(host).length, labelCalls(host)], [2, []], "a working terminal: asked again at the next tick; nothing written");
    host.failing = false;
    await supplyTick(cx, NOW + 10);
    assert.deepEqual(contextOf(host, "t1"), { ...SESSION_LABELS, "usage.at": String(NOW + 10) });
    host.failing = true;
    await supplyTick(cx, NOW + 15);
    assert.deepEqual(contextOf(host, "t1"), { ...SESSION_LABELS, "usage.at": String(NOW + 10) }, "the labels the good poll wrote stay");
  });
  assert.deepEqual(warned, [said, said], "once, and again after a poll that worked");
  const idle = supplyHost();
  idle.terminalList[0].status = "idle";
  failing(idle, () => Promise.reject(new Error("spawn sh ENOENT\nmore")));
  const second = await statusBar({ host: idle });
  const polled = [];
  const warnedIdle = await consoleWarnings(async () => {
    for (const at of [0, 30, 60]) {
      await supplyTick(second.cx, NOW + at);
      polled.push(herePolls(idle).length);
    }
  });
  assert.deepEqual([polled, warnedIdle], [[1, 1, 2], ["status-bar: cannot read Claude Code's sessions on this computer: spawn sh ENOENT"]], "an idle terminal: again after 60 s");
});

// ---- Claude Code on another machine ----

const R_HOME = "/home/d";
const R_SID = "9a8b7c6d-1e2f-4a3b-8c9d-0e1f2a3b4c5d";
const R_SESSION = `${R_HOME}/.claude/sessions/777.json`;
const R_TRANSCRIPT = `${R_HOME}/.claude/projects/-home-d-dotfiles/${R_SID}.jsonl`;
const R_TREE = `${R_HOME}/dotfiles/.git/worktrees/feat`;

function remoteHost() {
  const host = supplyHost();
  host.machineList = [...host.machineList, { name: "minisforum", layout: "ready" }];
  host.terminalList.push({ address: "minisforum/t9", program: CLAUDE, labels: { "herdr.space": "s3" } });
  host.remotes.minisforum = {
    home: R_HOME,
    hcGot: { t9: ok(JSON.stringify({ address: "t9", pid: 700, foreground: { pid: 777, name: "claude" } })) },
    files: { [R_SESSION]: JSON.stringify({ pid: 777, sessionId: R_SID, cwd: `${R_HOME}/dotfiles` }), [`${R_TREE}/commondir`]: "../..\n" },
    disk: { [R_TRANSCRIPT]: transcript(TURNS).replaceAll("/home/u/", `${R_HOME}/`) },
    inodes: {},
    environ: {},
    git: { ...host.git, "rev-parse": ok(`${R_TREE}\n`) },
    usageRun: ok(USAGE_OUT.replace('"percent":31', '"percent":77')),
    auth: ok('{"loggedIn":true,"authMethod":"claude.ai","email":"other@example.com"}'),
  };
  return host;
}

const there = (host, on = "minisforum") => host.execs.filter(([, , o]) => o?.on === on);
const polls = (host) => there(host).filter(([cmd, args]) => cmd === "sh" && args[1] === supplier.POLL);
const usageRuns = (host) => host.execs.filter(([cmd, args]) => cmd === "claude" && args[0] === "-p");

const codexReport = (percent) => ok(JSON.stringify({
  rateLimits: {
    primary: { usedPercent: percent, windowDurationMins: 300, resetsAt: NOW + 7200 },
    secondary: { usedPercent: 15, windowDurationMins: 10080, resetsAt: NOW + 345600 },
  },
}));
const codexRollout = (pid, fields = {}) => ok(JSON.stringify({
  file: `/sessions/rollout-${pid}.jsonl`, inode: String(pid), at: 8192, reset: true,
  cwd: "/w", branch: "feat/codex", model: "gpt-5.3-codex", tokens: 25000, size: 100000, compactions: 1,
  ...fields,
}));
function addCodex(host, id, pid, on = null) {
  const machine = on ? host.remotes[on] : host;
  machine.codex ??= { sessions: {}, limits: codexReport(29) };
  machine.codex.sessions[pid] = codexRollout(pid);
  machine.hcGot[id] = ok(JSON.stringify({ address: id, foreground: { pid, name: "codex" } }));
  host.terminalList.push({ address: on ? `${on}/${id}` : id, program: prog("codex"), status: "working", labels: { "herdr.space": on ? "s3" : "s1" } });
  return machine.codex;
}
const codexRuns = (host, script) => host.execs.filter(([cmd, args]) => cmd === "python3" && args[1] === script);
const codexOnly = () => {
  const host = supplyHost();
  host.terminalList = [];
  addCodex(host, "t1", 111);
  return host;
};

test("supplier: Codex shares limits per machine, keeps each pane's context and switches the bar with focus, independently of Claude", async () => {
  const host = remoteHost();
  addCodex(host, "t4", 111);
  addCodex(host, "t5", 222).sessions[222] = codexRollout(222, { tokens: 56000 });
  const remote = addCodex(host, "t4", 111, "minisforum");
  remote.limits = codexReport(67);
  remote.sessions[111] = codexRollout(111, { tokens: 38000 });
  const { cx, render } = await statusBar({ host });
  host.windowValue.visible = false;
  await supplyTick(cx, NOW - 5);
  assert.deepEqual(host.execs, []);
  host.windowValue.visible = true;
  assert.deepEqual(await consoleWarnings(() => supplyTick(cx)), []);
  assert.deepEqual(contextOf(host, "t4"), {
    "usage.provider": "codex", "usage.model": "gpt-5.3-codex", "usage.at": String(NOW),
    "usage.context.tokens": "25000", "usage.context.size": "100000", "usage.context.percent": "25",
    "usage.worktree": "feat/codex", "usage.compactions": "1",
  });
  const addresses = ["t4", "t5", "minisforum/t4"];
  const values = (key) => addresses.map((a) => usageOf(host, a)[key]);
  assert.deepEqual(values("usage.context.percent"), ["25", "56", "38"]);
  assert.deepEqual(values("usage.limit.session.percent"), ["29", "29", "67"]);
  assert.deepEqual(["t1", "minisforum/t9"].map((a) => usageOf(host, a)["usage.limit.weekly_all.percent"]), ["31", "77"]);
  const asked = () => codexRuns(host, supplier.CODEX_LIMITS).map(([, , opts]) => opts?.on ?? null);
  assert.deepEqual(asked(), [null, "minisforum"]);
  assert.deepEqual(limitsLogo(await render()).with.path, ["icons/claude.svg"]);
  host.focusedValue.terminal = "t4";
  const bar = await render();
  assert.deepEqual(limitsLogo(bar).with.path, ["icons/codex.svg"]);
  assert.deepEqual([limitsLogo(bar).kind, byId(bar, "pane-usage").kids[0].kind], ["image", "image"]);
  assert.deepEqual(texts(byId(bar, "pane-usage")), ["gpt-5.3-codex", "100k", "25%"]);
  assert.deepEqual(texts(byId(bar, "worktree")), ["feat/codex"]);
  assert.deepEqual(limitIds(bar), ["limit-session", "limit-weekly_all"]);
  assert.deepEqual(limitOf(bar, "limit-session")[0].slice(0, 2), ["5h", "29%"]);
  assert.deepEqual(limitOf(bar, "limit-weekly_all")[0].slice(0, 2), ["wk", "15%"]);
  assert.ok(tickOf(track(byId(bar, "limit-weekly_all"))));
  await supplyTick(cx, NOW + 5);
  assert.equal(codexRuns(host, supplier.CODEX_SESSION).length, 5, "two working panes here and no second remote read yet");
  await supplyTick(cx, NOW + 170);
  assert.deepEqual(asked(), [null, "minisforum"]);
  await supplyTick(cx, NOW + 180);
  assert.deepEqual(asked(), [null, "minisforum", null, "minisforum"]);
});

test("supplier: Codex without a foreground record uses the live terminal title", async () => {
  const host = codexOnly();
  host.hcGot.t1 = ok(JSON.stringify({ pid: 321, title: "⠏ Current | repo" }));
  host.codex.sessions[321] = codexRollout(321);
  const { cx } = await statusBar({ host });
  await supplyTick(cx);
  assert.equal(codexRuns(host, supplier.CODEX_SESSION)[0][1].at(-1), "⠏ Current | repo");
  assert.equal(contextOf(host, "t1")["usage.context.percent"], "25");
});

test("supplier: Codex resumes at the last complete line, drops stale context on rotation and keeps account limits before the next rollout", async () => {
  const host = codexOnly();
  const { cx } = await statusBar({ host });
  await supplyTick(cx);
  assert.deepEqual(usageRuns(host), []);
  host.codex.sessions[111] = ok(JSON.stringify({ file: "/sessions/rollout-111.jsonl", inode: "111", at: 9000, reset: false, tokens: 35000 }));
  await supplyTick(cx, NOW + 5);
  assert.deepEqual(codexRuns(host, supplier.CODEX_SESSION).map(([, args]) => args[2]), ["111", "111"]);
  assert.deepEqual(codexRuns(host, supplier.CODEX_SESSION).at(-1)[1].slice(2), ["111", "/sessions/rollout-111.jsonl", "111", "8192"]);
  assert.equal(contextOf(host, "t1")["usage.context.percent"], "35");
  host.codex.sessions[111] = ok(JSON.stringify({ file: "/sessions/next.jsonl", inode: "112", at: 20, reset: true }));
  await supplyTick(cx, NOW + 10);
  assert.deepEqual(contextOf(host, "t1"), { "usage.provider": "codex", "usage.at": String(NOW + 10) });
  host.codex.sessions[111] = ok("{}");
  await supplyTick(cx, NOW + 15);
  assert.equal(usageOf(host, "t1")["usage.limit.session.percent"], "29");
});

test("supplier: a failed Codex account read falls back to dated rollout limits, then an older rollout cannot replace a successful refresh", async () => {
  const host = codexOnly();
  host.codex.limits = { code: 1, stdout: "", stderr: "offline" };
  host.codex.sessions[111] = codexRollout(111, {
    limitsAt: NOW - 500,
    limits: { primary: { used_percent: 36.2, window_minutes: 300, resets_at: NOW + 900 }, secondary: null },
  });
  const { cx } = await statusBar({ host });
  assert.equal((await consoleWarnings(() => supplyTick(cx))).length, 1);
  const labels = () => usageOf(host, "t1");
  assert.deepEqual([labels()["usage.limits.at"], labels()["usage.limit.session.percent"], labels()["usage.limit.session.window"], labels()["usage.limit.session.resets_at"]],
    [String(NOW - 500), "36", "18000", String(NOW + 900)]);
  host.codex.limits = codexReport(48);
  await supplyTick(cx, NOW + 180);
  await supplyTick(cx, NOW + 185);
  assert.deepEqual([labels()["usage.limits.at"], labels()["usage.limit.session.percent"]], [String(NOW + 180), "48"]);
  host.codex.limits = ok("{}");
  assert.equal((await consoleWarnings(() => supplyTick(cx, NOW + 360))).length, 1);
  assert.deepEqual([labels()["usage.limits.at"], labels()["usage.limit.session.percent"]], [String(NOW + 180), "48"]);
});

test("supplier: a newer Codex rollout replaces both windows, removing labels for an absent week", async () => {
  const host = codexOnly();
  const { cx } = await statusBar({ host });
  await supplyTick(cx);
  assert.equal(usageOf(host, "t1")["usage.limit.weekly_all.percent"], "15");
  host.codex.sessions[111] = codexRollout(111, {
    limitsAt: NOW + 4,
    limits: { limit_id: "codex", primary: { used_percent: 31, window_minutes: 300, resets_at: NOW + 900 }, secondary: null },
  });
  await supplyTick(cx, NOW + 5);
  const labels = usageOf(host, "t1");
  assert.deepEqual([labels["usage.limits"], labels["usage.limit.session.percent"]], ["session", "31"]);
  assert.deepEqual(Object.keys(labels).filter((key) => key.startsWith("usage.limit.weekly_all.")), []);
});

test("supplier: a failed Codex rollout read clears old session data and warns once without disclosing output", async () => {
  const host = codexOnly();
  const { cx } = await statusBar({ host });
  await supplyTick(cx);
  host.codex.sessions[111] = { code: 1, stderr: "private diagnostic", stdout: "private content" };
  const warnings = await consoleWarnings(async () => {
    await supplyTick(cx, NOW + 5);
    await supplyTick(cx, NOW + 10);
  });
  assert.equal(warnings.length, 1);
  assert.match(warnings[0], /Codex.*t1/);
  assert.doesNotMatch(warnings[0], /private/);
  assert.deepEqual(contextOf(host, "t1"), { "usage.provider": "codex", "usage.at": String(NOW + 5) });
  assert.equal(usageOf(host, "t1")["usage.limit.session.percent"], "29");
});

test("supplier: delayed Claude limits wait until the foreground is Claude", async () => {
  const host = supplyHost();
  let finish;
  host.usageRun = new Promise((resolve) => (finish = resolve));
  host.hcGot.t1 = ok(JSON.stringify({ foreground: { pid: 100, name: "bash" } }));
  const { cx } = await statusBar({ host });
  await supplyTick(cx);
  await withClock(NOW + 1, async () => {
    finish(ok(USAGE_OUT));
    await settle();
  });
  assert.deepEqual(usageOf(host, "t1"), {});
  host.hcGot.t1 = supplyHost().hcGot.t1;
  await supplyTick(cx, NOW + 5);
  assert.equal(usageOf(host, "t1")["usage.provider"], "claude");
  assert.equal(usageOf(host, "t1")["usage.limit.weekly_all.percent"], "31");
});

test("supplier: Codex limits arriving before the first session read cannot follow a terminal to Claude", async () => {
  const host = codexOnly();
  let finish;
  host.codex.sessions[111] = new Promise((resolve) => (finish = resolve));
  const { cx } = await statusBar({ host });
  await supplyTick(cx);
  assert.equal(usageOf(host, "t1")["usage.limit.session.percent"], "29");
  assert.equal(usageOf(host, "t1")["usage.provider"], "codex");
  host.terminalList[0].program = CLAUDE;
  host.hcGot.t1 = supplyHost().hcGot.t1;
  host.usageRun = { code: 1, stdout: "", stderr: "offline" };
  finish(codexRollout(111));
  await settle();
  await consoleWarnings(() => supplyTick(cx, NOW + 5));
  assert.deepEqual(contextOf(host, "t1"), { ...SESSION_LABELS, "usage.at": String(NOW + 5) });
  assert.equal(usageOf(host, "t1")["usage.limits"], undefined);
});

test("supplier: a new provider clears untagged limits and ignores untagged snapshots from its neighbours", async () => {
  const host = codexOnly();
  addCodex(host, "t2", 222);
  Object.assign(host.terminalList[1].labels, limits(77, 88, NOW - 5));
  host.codex.limits = { code: 1, stdout: "", stderr: "offline" };
  const { cx } = await statusBar({ host });
  await consoleWarnings(() => supplyTick(cx));
  for (const id of ["t1", "t2"]) assert.deepEqual(Object.keys(usageOf(host, id)).filter(isLimitKey), []);
});

test("supplier: Codex failures report the cause without command output", async () => {
  for (const [code, reason] of [[124, "timed out"], [127, "CLI not found"], [70, "RPC failed"]]) {
    const host = codexOnly();
    host.codex.limits = { code, stdout: "private", stderr: "private" };
    const { cx } = await statusBar({ host });
    assert.deepEqual(await consoleWarnings(() => supplyTick(cx)), [`status-bar: codex app-server failed: ${reason}`]);
  }
  const host = fakeHost();
  host.remotes.vps = { codex: { account: { code: 70, stdout: "private", stderr: "private" } } };
  const warnings = await consoleWarnings(() => openedCard({ card: true, machine: "vps", provider: "codex" }, host));
  assert.deepEqual(warnings, ["status-bar: codex account/read on vps failed: RPC failed"]);
});

test("supplier: a reused Codex terminal gets no late account result when its foreground agent has become Claude", async () => {
  const host = codexOnly();
  let answer;
  host.codex.limits = new Promise((resolve) => (answer = resolve));
  const { cx } = await statusBar({ host });
  await supplyTick(cx);
  assert.equal(usageOf(host, "t1")["usage.provider"], "codex");
  host.terminalList[0].program = CLAUDE;
  host.hcGot.t1 = supplyHost().hcGot.t1;
  await supplyTick(cx, NOW + 5);
  await withClock(NOW + 6, async () => {
    answer(codexReport(92));
    await settle();
  });
  assert.deepEqual(contextOf(host, "t1"), { ...SESSION_LABELS, "usage.at": String(NOW + 5) });
  assert.equal(usageOf(host, "t1")["usage.limit.weekly_all.percent"], "31");
  assert.equal(usageOf(host, "t1")["usage.limit.session.percent"], undefined);
});

test("UI: the Codex card asks its own machine for the account just once and never shares the email", async () => {
  const host = fakeHost();
  host.remotes.vps = { auth: host.auth, codex: { account: ok('{"email":"codex@example.com"}') } };
  const { render } = await openedCard({ card: true, machine: "vps", provider: "codex" }, host);
  assert.deepEqual(texts(byId(await render(), "card-head")), ["Codex", "vps · codex@example.com"]);
  await render();
  assert.deepEqual(codexRuns(host, supplier.CODEX_LIMITS).map(([, args, opts]) => [args.slice(2), opts.on]), [[["account/read"], "vps"]]);
  assert.deepEqual([host.sharedValues, host.hcCalls, host.reads], [{}, [], []]);
});

test("supplier: a Claude terminal on a connected machine gets its session's labels from that machine, written with hc label <machine>/<terminal>: its home from printenv HOME there, every read there with a 10 s timeout, the transcript's end with dd and its compactions and ready line with grep up to the byte read; hc get, the session file and the transcript's size come in one run of POLL there every 10 s", async () => {
  const host = remoteHost();
  const { cx } = await statusBar({ host });
  await supplyTick(cx);
  assert.deepEqual(contextOf(host, "minisforum/t9"), { ...SESSION_LABELS, "usage.at": String(NOW) });
  assert.deepEqual(contextOf(host, "t1"), { ...SESSION_LABELS, "usage.at": String(NOW) }, "this computer's as before");
  const size = String(Buffer.byteLength(host.remotes.minisforum.disk[R_TRANSCRIPT]));
  assert.deepEqual(there(host).filter(([cmd]) => cmd !== "claude").map(shown), [
    ["printenv", "HOME"],
    ["POLL", "t9", "", "", ""],
    ["cat", "--", R_SESSION],
    ["test", "-f", R_TRANSCRIPT],
    ["stat", "-c", "%s %i", "--", R_TRANSCRIPT],
    ["dd", `if=${R_TRANSCRIPT}`, "iflag=skip_bytes,count_bytes", "skip=0", `count=${size}`, "bs=1M", "status=none"],
    ["grep up to", size, R_TRANSCRIPT, '"subtype":"compact_boundary"'],
    ["grep up to", size, R_TRANSCRIPT, "✓ worktree ready: "],
    ["grep", "-qzx", "CLAUDE_CODE_DISABLE_1M_CONTEXT=1", "/proc/777/environ"],
    ["env", "LC_ALL=C", "git", ...HARDENED, "rev-parse", "--absolute-git-dir"],
    ["cat", "--", `${R_TREE}/commondir`],
  ]);
  assert.ok(there(host).filter(([cmd]) => cmd !== "claude").every(([, , o]) => o.timeout === 10000), "a 10 s timeout");
  assert.deepEqual(host.reads.filter(([, on]) => on), [], "no readTextFile there, which has no timeout");
  assert.ok(!JSON.stringify(there(host)).includes("/home/u"), "no path from this computer's home");
  assert.deepEqual(host.hcCalls.filter((a) => a[0] === "get"), [], "hc get runs in POLL, here and there");
  assert.deepEqual(labelCalls(host).map((a) => a[1]).sort(), ["minisforum/t9", "t1"]);
  const asked = there(host).length, written = labelCalls(host).length;
  await supplyTick(cx, NOW + 5);
  assert.equal(there(host).length, asked, "5 s: nothing there");
  await supplyTick(cx, NOW + 10);
  assert.deepEqual(there(host).slice(asked).filter(([cmd]) => cmd !== "claude").map(shown), [["POLL", "t9", "777", R_TRANSCRIPT, ""]], "10 s: POLL alone for a transcript of the same size");
  assert.equal(labelCalls(host).length, written);
  host.windowValue = { platform: "linux", visible: false };
  await supplyTick(cx, NOW + 20);
  assert.equal(polls(host).length, 2, "nothing while the window is not seen");
});

test("supplier: on another machine a transcript that grew is read from the byte after the last whole line read, UTF-8 counted, its compactions added; a line not yet whole is read again; one that shrank, was replaced (another inode) or grew by more than 2 MiB is read again from its end", async () => {
  const host = remoteHost();
  const m = host.remotes.minisforum;
  const { cx } = await statusBar({ host });
  await supplyTick(cx);
  const reads = () => there(host).filter(([cmd, args]) => ["tail", "dd"].includes(cmd) || (cmd === "sh" && args[1] === supplier.PINNED_GREP)).map(shown);
  const of = (...keys) => keys.map((k) => contextOf(host, "minisforum/t9")[k]);
  let size = Buffer.byteLength(m.disk[R_TRANSCRIPT]);
  let seen = reads().length;
  m.disk[R_TRANSCRIPT] += `${compact("auto", 500000, 30000)}\n${reply("m5", "claude-opus-5-5", [1000, 3000, 596000], { note: "grün ✓ 😀" })}\n`;
  await supplyTick(cx, NOW + 10);
  assert.deepEqual(reads().slice(seen), [["tail", "-c", `+${size + 1}`, "--", R_TRANSCRIPT]], "the added bytes alone");
  assert.deepEqual(of("usage.context.percent", "usage.compactions", "usage.compaction.pre"), ["60", "3", "500000"]);
  size = Buffer.byteLength(m.disk[R_TRANSCRIPT]);
  const next = reply("m6", "claude-opus-5-5", [1000, 3000, 696000]);
  m.disk[R_TRANSCRIPT] += next.slice(0, 40);
  seen = reads().length;
  await supplyTick(cx, NOW + 20);
  m.disk[R_TRANSCRIPT] += `${next.slice(40)}\n`;
  await supplyTick(cx, NOW + 30);
  assert.deepEqual(reads().slice(seen), Array(2).fill(["tail", "-c", `+${size + 1}`, "--", R_TRANSCRIPT]), "the line not yet whole read again, from its start");
  assert.deepEqual(of("usage.context.percent", "usage.compactions"), ["70", "3"]);
  const again = (text) => {
    const n = String(Buffer.byteLength(text));
    return [["dd", `if=${R_TRANSCRIPT}`, "iflag=skip_bytes,count_bytes", "skip=0", `count=${n}`, "bs=1M", "status=none"], ["grep up to", n, R_TRANSCRIPT, '"subtype":"compact_boundary"'], ["grep up to", n, R_TRANSCRIPT, "✓ worktree ready: "]];
  };
  m.disk[R_TRANSCRIPT] = transcript([reply("n1", "claude-opus-5-5", [1000, 2000, 97000])]);
  seen = reads().length;
  await supplyTick(cx, NOW + 40);
  assert.deepEqual([reads().slice(seen), ...of("usage.context.percent", "usage.compactions")], [again(m.disk[R_TRANSCRIPT]), "10", undefined], "shrank: read from its end, the compactions gone");
  m.disk[R_TRANSCRIPT] = transcript([compact("manual", 100000, 9000), reply("n2", "claude-opus-5-5", [1000, 2000, 197000])]);
  m.inodes[R_TRANSCRIPT] = 2;
  seen = reads().length;
  await supplyTick(cx, NOW + 50);
  assert.deepEqual([reads().slice(seen), ...of("usage.context.percent", "usage.compactions")], [again(m.disk[R_TRANSCRIPT]), "20", "1"], "replaced: read from its end");
  const long = line({ type: "user", isSidechain: false, message: { content: "x".repeat(2100 * 1024) } });
  m.disk[R_TRANSCRIPT] += `${long}\n${reply("n3", "claude-opus-5-5", [1000, 2000, 297000])}\n`;
  size = Buffer.byteLength(m.disk[R_TRANSCRIPT]);
  seen = reads().length;
  await supplyTick(cx, NOW + 60);
  assert.deepEqual(reads().slice(seen).map((r) => r.slice(0, 5)), [["dd", `if=${R_TRANSCRIPT}`, "iflag=skip_bytes,count_bytes", `skip=${size - 262144}`, "count=262144"], ["grep up to", String(size), R_TRANSCRIPT, '"subtype":"compact_boundary"'], ["grep up to", String(size), R_TRANSCRIPT, "✓ worktree ready: "]], "grown by more than 2 MiB: its last 256 KiB");
  assert.deepEqual(of("usage.context.percent", "usage.compactions"), ["30", "1"]);
});

test("supplier: on another machine the worktree the session made is looked for there with test -d once, then in POLL; one it made later with test -d again, not by the answer POLL gave for the one before", async () => {
  const host = remoteHost();
  const m = host.remotes.minisforum;
  const made1 = `${R_HOME}/dotfiles/.worktrees/fix/a`;
  delete m.files[`${R_TREE}/commondir`];
  m.disk[R_TRANSCRIPT] = transcript([made(made1, "fix/a"), ...TURNS]).replaceAll("/home/u/", `${R_HOME}/`);
  m.disk[made1] = "";
  const { cx } = await statusBar({ host });
  await supplyTick(cx);
  const tests = () => there(host).filter(([cmd, args]) => cmd === "test" && args[0] === "-d").map(([, args]) => args);
  assert.deepEqual([contextOf(host, "minisforum/t9")["usage.worktree"], tests()], ["fix/a", [["-d", made1]]]);
  await supplyTick(cx, NOW + 10);
  assert.deepEqual([polls(host).at(-1)[1].slice(3), tests().length, contextOf(host, "minisforum/t9")["usage.worktree"]], [["t9", "777", R_TRANSCRIPT, made1], 1, "fix/a"]);
  delete m.disk[made1];
  await supplyTick(cx, NOW + 20);
  assert.deepEqual([tests().length, contextOf(host, "minisforum/t9")["usage.worktree"]], [1, undefined], "its folder gone, said by POLL");
  m.disk[made1] = "";
  await supplyTick(cx, NOW + 30);
  assert.equal(contextOf(host, "minisforum/t9")["usage.worktree"], "fix/a");
  const made2 = `${R_HOME}/dotfiles/.worktrees/fix/b`;
  m.disk[R_TRANSCRIPT] += `${made(made2, "fix/b")}\n`;
  await supplyTick(cx, NOW + 40);
  assert.deepEqual([polls(host).at(-1)[1].at(-1), tests().at(-1), contextOf(host, "minisforum/t9")["usage.worktree"]], [made1, ["-d", made2], undefined], "fix/b's folder is not there, though fix/a's is");
});

test("supplier: each machine's limits come from claude -p /usage run there after a poll there that worked, at most one at a time on each machine, and go to that machine's Claude terminals alone; a new one there gets that machine's newest; one that fails there is said once with the machine", async () => {
  const host = remoteHost();
  host.files[SETTINGS] = '{ "limits_every": 60 }';
  const m = host.remotes.minisforum;
  const { cx } = await statusBar({ host });
  await supplyTick(cx);
  assert.deepEqual(usageRuns(host).map(([, , o]) => o), [{ cwd: "/home/u", timeout: 60000 }, { on: "minisforum", timeout: 60000 }], "minisforum's in its home");
  assert.ok(there(host).findIndex(([cmd]) => cmd === "claude") > there(host).findIndex(([, args]) => args[1] === supplier.POLL), "after its poll");
  assert.deepEqual(["t1", "minisforum/t9"].map((a) => usageOf(host, a)["usage.limit.weekly_all.percent"]), ["31", "77"]);
  assert.deepEqual(host.hcCalls.filter((a) => a[0] === "label" && a.some((kv) => kv.startsWith("usage.limits="))).map((a) => a[1]), ["t1", "minisforum/t9"], "each machine's to its own");
  host.terminalList.push({ address: "minisforum/t10", program: CLAUDE, labels: { "herdr.space": "s3" } });
  m.hcGot.t10 = m.hcGot.t9;
  await supplyTick(cx, NOW + 15);
  assert.equal(usageOf(host, "minisforum/t10")["usage.limit.weekly_all.percent"], "77", "minisforum's newest, not this computer's");
  let answer;
  m.usageRun = new Promise((resolve) => (answer = resolve));
  await supplyTick(cx, NOW + 65);
  await supplyTick(cx, NOW + 125);
  assert.deepEqual([usageRuns(host).filter(([, , o]) => !o.on).length, usageRuns(host).filter(([, , o]) => o.on).length], [3, 2], "minisforum's still out holds back no other machine's");
  answer(ok(USAGE_OUT.replace('"percent":31', '"percent":77')));
  await settle();
  m.usageRun = Promise.reject(new Error("spawn claude ENOENT\nmore"));
  m.usageRun.catch(() => {});
  const warned = await consoleWarnings(async () => {
    await supplyTick(cx, NOW + 190);
    await supplyTick(cx, NOW + 250);
  });
  assert.deepEqual(warned, ["status-bar: claude -p /usage on minisforum failed: spawn claude ENOENT"]);
  assert.equal(usageOf(host, "minisforum/t9")["usage.limit.weekly_all.percent"], "77", "kept");
});

test("supplier: a machine not connected is not asked and keeps its labels; one that cannot be reached keeps them too, is said once on the console and polled again after 30 s, then 60 s, with no /usage meanwhile; said again when it fails after a poll that worked, and polled again after 30 s once more", async () => {
  const host = remoteHost();
  const m = host.remotes.minisforum;
  const kept = { "herdr.space": "s3", "usage.provider": "claude", "usage.context.percent": "40", ...limits(5, 6, NOW - 600) };
  host.terminalList.at(-1).labels = { ...kept };
  host.machineList = host.machineList.map((x) => (x.name === "minisforum" ? { ...x, layout: "unavailable" } : x));
  const { cx } = await statusBar({ host });
  await supplyTick(cx);
  assert.deepEqual([there(host), host.reads.filter(([, on]) => on)], [[], []], "not connected: nothing asked there");
  host.machineList = host.machineList.map((x) => (x.name === "minisforum" ? { ...x, layout: "ready" } : x));
  m.down = "minisforum: timed out after 10000 ms\nmore";
  const asks = () => there(host).filter(([cmd]) => cmd === "printenv").length;
  const warned = await consoleWarnings(async () => {
    for (const [at, want] of [[5, 1], [15, 1], [30, 1], [35, 2], [90, 2], [95, 3]]) {
      await supplyTick(cx, NOW + at);
      assert.equal(asks(), want, `${at} s`);
    }
  });
  assert.deepEqual(warned, ["status-bar: cannot read Claude Code's sessions on minisforum: minisforum: timed out after 10000 ms"]);
  assert.deepEqual([host.terminalList.at(-1).labels, usageRuns(host).filter(([, , o]) => o.on)], [kept, []], "its labels kept, no /usage there");
  delete m.down;
  await supplyTick(cx, NOW + 215);
  assert.deepEqual([contextOf(host, "minisforum/t9")["usage.context.percent"], usageRuns(host).filter(([, , o]) => o.on).length], ["49", 1], "back, and its limits asked");
  m.down = "gone";
  assert.deepEqual(await consoleWarnings(() => supplyTick(cx, NOW + 225)), ["status-bar: cannot read Claude Code's sessions on minisforum: gone"]);
  const tried = polls(host).length;
  await supplyTick(cx, NOW + 250);
  assert.equal(polls(host).length, tried, "25 s after");
  await supplyTick(cx, NOW + 255);
  assert.equal(polls(host).length, tried + 1, "30 s after: the poll that worked started the steps again");
});

test("supplier: a POLL that fails or prints other than six lines a terminal fails the machine's poll, said once with its exit code and first line", async () => {
  assert.throws(() => supplier.polledFrom({ code: 2, stdout: "", stderr: "sh: 1: hc: not found\nmore" }, 1), { message: "the poll exited with 2: sh: 1: hc: not found" });
  assert.throws(() => supplier.polledFrom({ code: 0, stdout: "0 {}\n\n\n\n\n", stderr: "" }, 1), { message: "the poll gave 5 lines for 1 terminals" });
  assert.throws(() => supplier.polledFrom({ code: 0, stdout: "0 {}\n\n\n\n\n\nx", stderr: "" }, 1), { message: "the poll gave 6 lines for 1 terminals" });
  assert.throws(() => supplier.polledFrom({ code: 0, stdout: "0 {}\n\n\n\n\n\n\n", stderr: "" }, 1), { message: "the poll gave 7 lines for 1 terminals" });
  const host = remoteHost();
  const exec = host.exec;
  host.exec = async (cmd, args, opts) => (cmd === "sh" && args[1] === supplier.POLL && opts?.on ? (host.execs.push([cmd, args, opts]), { code: 127, stdout: "", stderr: "sh: 2: hc: not found\nmore" }) : exec(cmd, args, opts));
  const { cx } = await statusBar({ host });
  const warned = await consoleWarnings(() => supplyTick(cx));
  assert.deepEqual(warned, ["status-bar: cannot read Claude Code's sessions on minisforum: the poll exited with 127: sh: 2: hc: not found"]);
  assert.deepEqual(usageOf(host, "minisforum/t9"), {});
});

test("supplier: one poll at a time on each machine: one still out holds the next back, this computer's terminals not", async () => {
  const host = remoteHost();
  const m = host.remotes.minisforum;
  const { cx } = await statusBar({ host });
  await supplyTick(cx);
  let free;
  m.hold = new Promise((resolve) => (free = resolve));
  await supplyTick(cx, NOW + 10);
  await supplyTick(cx, NOW + 20);
  assert.equal(polls(host).length, 2);
  assert.equal(herePolls(host).length, 3, "t1 asked on each tick");
  delete m.hold;
  free();
  await settle();
  await supplyTick(cx, NOW + 30);
  assert.equal(polls(host).length, 3);
});

test("supplier: on another machine lines added without a reply keep the reply read before, with its context and compactions", async () => {
  const host = remoteHost();
  const m = host.remotes.minisforum;
  const { cx } = await statusBar({ host });
  await supplyTick(cx);
  m.disk[R_TRANSCRIPT] += `${line({ type: "user", isSidechain: false, message: { role: "user", content: "more" } })}\n`;
  await supplyTick(cx, NOW + 10);
  assert.ok(there(host).some(([cmd]) => cmd === "tail"), "the added line read");
  assert.deepEqual(contextOf(host, "minisforum/t9"), { ...SESSION_LABELS, "usage.at": String(NOW) });
});

test("supplier: on another machine a new session in the terminal is read from its own transcript: one the same Claude Code names in its session file, and one of a new process", async () => {
  const host = remoteHost();
  const m = host.remotes.minisforum;
  const { cx } = await statusBar({ host });
  await supplyTick(cx);
  const sid2 = "1a2b3c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d", sid3 = "2b3c4d5e-6f7a-4b8c-9d0e-1f2a3b4c5d6e";
  const at = (sid) => `${R_HOME}/.claude/projects/-home-d-dotfiles/${sid}.jsonl`;
  m.files[R_SESSION] = JSON.stringify({ pid: 777, sessionId: sid2, cwd: `${R_HOME}/dotfiles` });
  m.disk[at(sid2)] = transcript([reply("s2", "claude-opus-5-5", [1000, 2000, 97000])]);
  await supplyTick(cx, NOW + 10);
  assert.deepEqual([contextOf(host, "minisforum/t9")["usage.context.percent"], polls(host).at(-1)[1].slice(3)], ["10", ["t9", "777", R_TRANSCRIPT, ""]], "the same pid, another session");
  m.hcGot.t9 = ok(JSON.stringify({ address: "t9", pid: 700, foreground: { pid: 778, name: "claude" } }));
  m.files[`${R_HOME}/.claude/sessions/778.json`] = JSON.stringify({ pid: 778, sessionId: sid3, cwd: `${R_HOME}/dotfiles` });
  m.disk[at(sid3)] = transcript([reply("s3", "claude-opus-5-5", [1000, 2000, 197000])]);
  await supplyTick(cx, NOW + 20);
  assert.deepEqual([contextOf(host, "minisforum/t9")["usage.context.percent"], there(host).filter(([cmd, args]) => cmd === "cat" && args[1].includes("/sessions/")).at(-1)[1]], ["20", ["--", `${R_HOME}/.claude/sessions/778.json`]], "a new pid");
});

test("supplier: a read on another machine that rejects after its POLL worked fails the machine's poll, said once for the machine and none for the terminal, with no /usage there; a git there that answers with an error is the terminal's", async () => {
  for (const [name, rejects] of [
    ["the session file", (cmd, args) => cmd === "cat" && args[1] === R_SESSION],
    ["the transcript", (cmd) => cmd === "dd"],
    ["git", (cmd) => cmd === "env"],
    ["commondir", (cmd, args) => cmd === "cat" && args[1].endsWith("/commondir")],
  ]) {
    const host = remoteHost();
    const exec = host.exec;
    host.exec = async (cmd, args, opts) => (opts?.on === "minisforum" && rejects(cmd, args) ? (host.execs.push([cmd, args, opts]), Promise.reject(new Error("minisforum: connection lost\nmore"))) : exec(cmd, args, opts));
    const { cx } = await statusBar({ host });
    const warned = await consoleWarnings(() => supplyTick(cx));
    assert.deepEqual(warned, ["status-bar: cannot read Claude Code's sessions on minisforum: minisforum: connection lost"], name);
    assert.deepEqual([usageRuns(host).filter(([, , o]) => o.on), polls(host).length], [[], 1], name);
    await supplyTick(cx, NOW + 25);
    assert.equal(polls(host).length, 1, `${name}: the machine waits 30 s`);
  }
  const host = remoteHost();
  host.remotes.minisforum.git["rev-parse"] = { code: 128, stdout: "", stderr: "fatal: detected dubious ownership in repository\n" };
  const { cx } = await statusBar({ host });
  const warned = await consoleWarnings(() => supplyTick(cx));
  assert.deepEqual(warned, ["status-bar: cannot tell whether Claude Code's session in minisforum/t9 works in a linked worktree: fatal: detected dubious ownership in repository"]);
  assert.equal(usageRuns(host).filter(([, , o]) => o.on).length, 1, "the poll worked");
});

test("supplier: what the bar keeps of a process or a folder is kept for its machine: the 1M switch of the same pid and the linked worktree of the same folder here and there, and a failed /usage here and there is said for each", async () => {
  const host = remoteHost();
  const m = host.remotes.minisforum;
  const small = transcript([reply("m1", "claude-opus-5-5", [1000, 2000, 97000])]);
  host.disk[TRANSCRIPT] = small;
  m.hcGot.t9 = ok(JSON.stringify({ address: "t9", pid: 700, foreground: { pid: 4242, name: "claude" } }));
  m.home = "/home/u";
  m.files[SESSION_FILE] = JSON.stringify({ pid: 4242, sessionId: SID, cwd: "/home/u/dotfiles" });
  m.disk = { [TRANSCRIPT]: small };
  m.environ = { "/proc/4242/environ": ["CLAUDE_CODE_DISABLE_1M_CONTEXT=1"] };
  m.git = { ...m.git, "rev-parse": { code: 128, stdout: "", stderr: "fatal: not a git repository\n" } };
  host.usageRun = { code: 1, stdout: "", stderr: "here\n" };
  m.usageRun = { code: 1, stdout: "", stderr: "there\n" };
  const { cx } = await statusBar({ host });
  const warned = await consoleWarnings(() => supplyTick(cx));
  assert.deepEqual(["t1", "minisforum/t9"].map((a) => [contextOf(host, a)["usage.context.size"], contextOf(host, a)["usage.worktree"]]), [["1000000", "feat/x"], ["200000", undefined]]);
  assert.deepEqual(warned.filter((w) => w.includes("/usage")), ["status-bar: claude -p /usage failed: exit 1: here", "status-bar: claude -p /usage on minisforum failed: exit 1: there"]);
});

test("supplier: on another machine a transcript not under the folder's name is looked for with find there", async () => {
  const host = remoteHost();
  const m = host.remotes.minisforum;
  const moved = `${R_HOME}/.claude/projects/-elsewhere/${R_SID}.jsonl`;
  m.disk = { [moved]: m.disk[R_TRANSCRIPT] };
  const { cx } = await statusBar({ host });
  await supplyTick(cx);
  assert.deepEqual(there(host).filter(([cmd]) => cmd === "find").map(([, args]) => args[0]), [`${R_HOME}/.claude/projects`]);
  assert.deepEqual(contextOf(host, "minisforum/t9"), { ...SESSION_LABELS, "usage.at": String(NOW) });
});

test("supplier: on another machine a transcript read from its end at a byte inside a character goes on after its last whole line", async () => {
  const host = remoteHost();
  const m = host.remotes.minisforum;
  const filler = (pad) => line({ type: "user", isSidechain: false, message: { role: "user", content: `${"ü".repeat(200 * 1024)}${"a".repeat(pad)}` } });
  const of = (pad) => `${filler(pad)}\n${reply("m1", "claude-opus-5-5", [1000, 2000, 97000])}\n`;
  const inside = (text) => (Buffer.from(text)[Buffer.byteLength(text) - 262144] & 0xc0) === 0x80;
  m.disk[R_TRANSCRIPT] = inside(of(0)) ? of(0) : of(1);
  assert.ok(inside(m.disk[R_TRANSCRIPT]), "the tail starts inside ü");
  const { cx } = await statusBar({ host });
  await supplyTick(cx);
  assert.equal(contextOf(host, "minisforum/t9")["usage.context.percent"], "10");
  const size = Buffer.byteLength(m.disk[R_TRANSCRIPT]);
  m.disk[R_TRANSCRIPT] += `${reply("m2", "claude-opus-5-5", [1000, 2000, 197000])}\n`;
  await supplyTick(cx, NOW + 10);
  assert.deepEqual(there(host).filter(([cmd]) => cmd === "tail").map(([, args]) => args[1]), [`+${size + 1}`]);
  assert.equal(contextOf(host, "minisforum/t9")["usage.context.percent"], "20");
});

test("supplier: POLL, run by sh and, where there is one, dash, prints six lines a terminal: hc get's exit code and its JSON on one line, then the first line it wrote to stderr, the same two for the session file of the pid asked, the transcript's size and inode, whether the folder is there; empty where there is nothing to read; without hc it exits with 127", () => {
  const stubs = String.raw`hc() { case "$2" in t9) echo "a warning" >&2; echo "and more" >&2; printf '{"address":"t9",\n "foreground":{"pid":777}}\n' ;; *) echo "no such terminal" >&2; return 3 ;; esac; }
cat() { if [ "$2" = "$HOME/.claude/sessions/777.json" ]; then printf '{\n  "sessionId": "x",\n  "cwd": "/w"\n}\n'; else echo "cat: $2: Permission denied" >&2; return 1; fi; }
stat() { if [ "$4" = /t/x.jsonl ]; then echo "1234 56"; else return 1; fi; }
eval "$POLL"`;
  const shells = ["sh", "dash"].filter((shell) => {
    try {
      return execFileSync(shell, ["-c", "echo ok"], { encoding: "utf8" }) === "ok\n";
    } catch {
      return false;
    }
  });
  assert.ok(shells.includes("sh"), "sh runs");
  for (const shell of shells) {
    const out = execFileSync(shell, ["-c", stubs, "sh", "t9", "777", "/t/x.jsonl", "/", "t5", "", "", "/no/such/folder", "t9", "778", "/t/y.jsonl", ""], { env: { PATH: process.env.PATH, HOME: R_HOME, POLL: supplier.POLL }, encoding: "utf8" });
    const t9 = { code: 0, stdout: '{"address":"t9", "foreground":{"pid":777}}', stderr: "a warning" };
    assert.deepEqual(supplier.polledFrom({ code: 0, stdout: out, stderr: "" }, 3), [
      { got: t9, session: { code: 0, stdout: '{  "sessionId": "x",  "cwd": "/w"}', stderr: "" }, stat: "1234 56", dir: true },
      { got: { code: 3, stdout: "", stderr: "no such terminal" }, session: null, stat: null, dir: false },
      { got: t9, session: { code: 1, stdout: "", stderr: `cat: ${R_HOME}/.claude/sessions/778.json: Permission denied` }, stat: null, dir: null },
    ], shell);
    const path = execFileSync("sh", ["-c", `command -v ${shell}`], { encoding: "utf8" }).trim();
    assert.throws(() => execFileSync(path, ["-c", supplier.POLL, "sh", "t9", "", "", ""], { env: { PATH: "/nowhere" }, stdio: "pipe" }), (e) => e.status === 127 && e.stderr.toString() === "hc: not found on PATH\n", shell);
  }
});

test("supplier: a read ends at its last line break, counted in UTF-8 bytes", () => {
  assert.deepEqual(["", "a", "\u007F", "\u0080", "ä", "\u07FF", "\u0800", "€", "😀", "a\uD800b"].map(supplier.utf8Bytes), [0, 1, 1, 2, 2, 2, 3, 3, 4, 5]);
  assert.equal(supplier.wholeLines('{"a":"grün"}\n{"b":'), '{"a":"grün"}\n');
  assert.equal(supplier.wholeLines("no end yet"), "");
});

test("UI: the limits, +N and the card are the focused terminal's machine's, else the focused space's: the card's head names that machine, This computer here, and its account, asked there", async () => {
  const host = fakeHost();
  host.spaceList.push({ id: "s3", name: "romm", machine: "minisforum", branch: "main", active: false, tabs: [{ id: "tab3" }] });
  host.terminalList.push({ address: "minisforum/t9", program: CLAUDE, labels: usage("s3", "claude", NOW - 30, { "usage.context.percent": "12", ...limits(7, 9, NOW - 30) }) });
  const { render } = await statusBar({ host });
  const fiveH = (bar) => limitOf(bar, "limit-session")[0].slice(0, 2);
  assert.deepEqual(fiveH(await render()), ["5h", "42%"], "t1 here: this computer's");
  host.focusedValue = { space: "s3", tab: "tab3", pane: "p9", terminal: "minisforum/t9", cwd: "/home/d" };
  let bar = await render();
  assert.deepEqual([fiveH(bar), byId(bar, "providers-more")], [["5h", "7%"], null], "minisforum/t9: minisforum's, no other provider there");
  hoverOver(byId(bar, "limits"));
  assert.deepEqual(host.overlays.at(-1).props, { card: true, provider: "claude", machine: "minisforum" });
  host.focusedValue = { space: "s3", tab: "tab3", pane: null, terminal: null, cwd: null };
  assert.deepEqual(fiveH(await render()), ["5h", "7%"], "no terminal focused: the space's machine");
  host.focusedValue = { space: "s1", tab: "tab1", pane: null, terminal: null, cwd: null };
  bar = await render();
  assert.deepEqual([fiveH(bar), byId(bar, "providers-more")], [["5h", "42%"], null], "this computer's space: its Claude alone");
  host.focusedValue = { space: "s2", tab: "tab2", pane: null, terminal: null, cwd: null };
  bar = await render();
  assert.deepEqual([limitIds(bar), texts(byId(bar, "providers-more"))], [["limit-five_hour"], ["+1"]], "vps's space: its newest provider, Codex, and Antigravity beside it");
  const cardAt = fakeHost();
  cardAt.terminalList = host.terminalList;
  cardAt.remotes.minisforum = { files: {}, disk: {}, inodes: {}, auth: ok('{"loggedIn":true,"email":"other@example.com"}') };
  cardAt.propsValue = { card: true, provider: "claude", machine: "minisforum", overlay: "o1" };
  const card = await (await statusBar({ host: cardAt })).render();
  assert.deepEqual(texts(byId(card, "card-head")), ["Claude", "minisforum · other@example.com · just now"]);
  assert.deepEqual([byId(card, "card-tabs").kids.map(idOf), texts(byId(card, "card-limit-session"))[1]], [["card-tab-claude"], "7%"]);
  assert.deepEqual(cardAt.execs, [["claude", ["auth", "status"], { on: "minisforum", timeout: 10000 }]]);
  const down = fakeHost();
  down.remotes.minisforum = { down: "minisforum: not connected\nmore", files: {} };
  down.terminalList = cardAt.terminalList;
  down.propsValue = cardAt.propsValue;
  assert.deepEqual(await consoleWarnings(async () => (await statusBar({ host: down })).render()), ["status-bar: claude auth status on minisforum failed: minisforum: not connected"]);
});
