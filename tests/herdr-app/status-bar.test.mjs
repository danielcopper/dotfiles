// Tests for the herdr status bar (mods/status-bar/); README, "herdr app", says
// what they cover and how to run them.

import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import process from "node:process";
import { setImmediate } from "node:timers";
import { fileURLToPath, pathToFileURL } from "node:url";
import { element, installHerdr, lineDiff, markedCopy } from "./herdr-stub.mjs";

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

const limits = (five, seven, extra = {}) => ({
  "usage.limits": "five_hour,seven_day",
  "usage.limit.five_hour.name": "5h", "usage.limit.five_hour.kind": "percent", "usage.limit.five_hour.percent": String(five), "usage.limit.five_hour.resets_at": String(NOW + 2 * 3600 + 10 * 60),
  "usage.limit.seven_day.name": "7d", "usage.limit.seven_day.kind": "percent", "usage.limit.seven_day.percent": String(seven), "usage.limit.seven_day.resets_at": String(NOW + 3 * 86400 + 4 * 3600),
  ...extra,
});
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
      { address: "t1", program: CLAUDE, labels: usage("s1", "claude", NOW - 60, { "usage.model": "Opus 5.5", "usage.context.percent": "61", "usage.context.tokens": "122000", "usage.context.size": "200000", "usage.worktree": "feature/side-bar", ...limits(42, 68) }) },
      { address: "t2", program: CLAUDE, labels: usage("s1", "claude", NOW - 600, { "usage.context.percent": "23", ...limits(30, 60) }) },
      { address: "t3", program: SHELL, labels: { "herdr.space": "s1" } },
      { address: "vps/t4", program: prog("codex"), labels: usage("s2", "codex", NOW - 300, { "usage.limits": "five_hour", "usage.limit.five_hour.name": "5h", "usage.limit.five_hour.kind": "percent", "usage.limit.five_hour.percent": "12", "usage.limit.five_hour.resets_at": String(NOW + 4 * 3600 + 120) }) },
      { address: "vps/t5", program: prog("antigravity"), labels: usage("s2", "antigravity", NOW - 900, { "usage.limits": "day", "usage.limit.day.name": "day", "usage.limit.day.kind": "percent", "usage.limit.day.percent": "40", "usage.limit.day.resets_at": String(NOW + 6 * 3600 + 2400) }) },
    ],
  };
}

const STATUS_OK = "# branch.oid abc\n# branch.head main\n# branch.upstream origin/main\n# branch.ab +2 -0\n1 M. N... 100644 100644 100644 a b staged.txt\n1 .M N... 100644 100644 100644 a b one.txt\n1 MM N... 100644 100644 100644 a b both.txt\n? new1\n? new2\n";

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
    spaces: () => host.spaceList,
    agents: () => [],
    terminals: () => host.terminalList,
    focused: () => host.focusedValue,
    theme: () => THEME,
    run: (name, args) => host.runs.push([name, args]),
    keys: () => [{ section: "global", keys: "ctrl-shift-p", action: "app.palette" }],
    windowValue: { platform: "linux", visible: true },
    window: () => host.windowValue,
    exec: async (cmd, args, opts) => {
      host.execs.push([cmd, args, opts ?? null]);
      if (cmd === "claude") return host.auth;
      return host.git[(cmd === "env" ? args.slice(2) : args)[HARDENED.length]];
    },
    readTextFile: async (path, opts) => {
      host.reads.push([path, opts?.on ?? null]);
      const now = host.files[path];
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
      const drawn = view.render(cx);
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
const gitAsks = (host) => host.execs.filter(([cmd]) => cmd !== "claude").map(([cmd, args, opts]) => {
  const argv = cmd === "env" && args[0] === "LC_ALL=C" ? args.slice(1) : [cmd, ...args];
  assert.deepEqual(argv.slice(0, HARDENED.length + 1), ["git", ...HARDENED], "every git call: no fsmonitor, no untracked cache, no optional locks, no lazy fetch, no bare repo it was not pointed at");
  return ["git", argv.slice(HARDENED.length + 1), opts];
});
const FILTERS = ["config", "--show-scope", "--includes", "--get-regexp", "^filter\\..*\\.(clean|smudge|process)$"];

// ---- The copy of herdr's workspace-status mod ----

const BLOCKS = ["compare", "usage", "read", "git", "bar"];

// What the status bar changes in herdr's workspace-status mod besides its
// marked blocks: a port applies these to herdr's new main.js.
const STATUS_LINES = [
  ["-", "import { View, div, svg } from \"gpui-kit\";"],
  ["-", "import { h_flex } from \"gpui-base\";"],
  ["-", "import { spaces, agents, theme, run, window, keys } from \"herdr\";"],
  ["+", "import { View, div, svg, image } from \"gpui-kit\";"],
  ["+", "import { h_flex, v_flex } from \"gpui-base\";"],
  ["+", "import { spaces, agents, theme, run, window, keys, focused, terminals, exec, readTextFile, appHome, checking, notify, openOverlay, props, settings } from \"herdr\";"],
  ["+", "  init(_props, cx) {"],
  ["+", "    startBar(this, cx);"],
  ["+", "  }"],
  ["+", ""],
  ["-", "  render() {"],
  ["+", "  render(cx) {"],
  ["+", "    if (props()?.providers) return providersPopup(this, t);"],
  ["+", "    this.usageNow = usageByTerminal();"],
  ["+", "    const use = this.usageNow.get(focused()?.terminal) ?? null;"],
  ["+", "    seeGit(this, cx);"],
  ["+", "      .children(gitParts(this, t))"],
  ["+", "      .children(paneParts(t, use))"],
  ["+", "      .children(limitParts(this, t, use))"],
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

// ---- Git ----

test("UI: after herdr's branch the focused pane's git: ahead and behind, staged, modified and untracked, in the statusline's colours, asked in the pane's folder on its machine", async () => {
  const { host, render } = await statusBar();
  let bar = await render();
  bar = await render();
  const git = byId(bar, "git");
  assert.deepEqual(git.kids.map((k) => [texts(k)[0], k.with.text_color?.[0] ?? null]), [["↑2", "#done"], ["↓0", null], ["●2", "#done"], ["▲2", "#working"], ["?2", "#dim"]]);
  assert.deepEqual([git.with.text_size, git.with.font_family, git.with.gap], [[11], ["Mono"], [6]]);
  const at = bar.kids.indexOf(git);
  assert.ok(texts(bar.kids[at - 1]).includes("main") && texts(bar.kids[at + 1]).some((x) => x.includes("agent")), "between the branch and the agents");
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

test("UI: git's state comes first in the blocked colour, as the statusline names it; no upstream shows ↑- ↓-, a detached HEAD neither, nothing in a folder that is no repo", async () => {
  const cases = [
    [{ "/g/MERGE_HEAD": "abc\n" }, STATUS_OK, ["MERGING", "↑2", "↓0", "●2", "▲2", "?2"]],
    [{ "/g/rebase-merge/head-name": "refs/heads/x\n", "/g/rebase-merge/msgnum": "2\n", "/g/rebase-merge/end": "5\n" }, "# branch.head (detached)\n", ["REBASE 2/5"]],
    [{ "/g/rebase-apply/next": "1\n", "/g/rebase-apply/last": "3\n" }, "# branch.head (detached)\n", ["REBASE 1/3"]],
    [{ "/g/rebase-merge/head-name": "refs/heads/x\n" }, "# branch.head (detached)\n", ["REBASE"]],
    [{ "/g/CHERRY_PICK_HEAD": "x" }, "# branch.head main\n", ["CHERRY-PICK", "↑- ↓-"]],
    [{ "/g/REVERT_HEAD": "x" }, "# branch.head main\n# branch.upstream o/main\n# branch.ab +0 -0\n", ["REVERT"]],
    [{ "/g/BISECT_LOG": "x" }, "# branch.head main\n# branch.upstream o/main\n# branch.ab +0 -3\n", ["BISECT", "↑0", "↓3"]],
  ];
  for (const [files, status, want] of cases) {
    const host = fakeHost();
    Object.assign(host.files, files);
    Object.assign(host.git, { status: { code: 0, stdout: status, stderr: "" }, "rev-parse": { code: 0, stdout: "/g\n", stderr: "" } });
    const { render } = await statusBar({ host });
    await render();
    const git = byId(await render(), "git");
    assert.deepEqual(git.kids.map((k) => texts(k)[0]), want, JSON.stringify(files));
    assert.equal(git.kids[0].with.text_color[0], want[0].startsWith("↑") ? "#done" : "#blocked");
  }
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

test("UI: a repo whose own config names a filter command gets no git status, which would run it: no file counts, ●? in their place, and the git state and how far the branch is from its upstream, from symbolic-ref, for-each-ref and rev-list; the system's and the user's filters count as none, a filter check that fails as one", async () => {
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
    assert.deepEqual(await shown(filter(scope)), [["↑1", "↓2", "●?"], BRANCH_ONLY], scope);
  }
  assert.deepEqual(await shown({ code: 128, stdout: "", stderr: "fatal: bad config line 1" }), [["↑1", "↓2", "●?"], BRANCH_ONLY], "a filter check that fails");
  const trusted = { code: 0, stdout: "global\tfilter.lfs.clean git-lfs clean -- %f\nsystem\tfilter.lfs.process git-lfs filter-process\n", stderr: "" };
  assert.deepEqual(await shown(trusted), [["↑2", "↓0", "●2", "▲2", "?2"], ["config", "rev-parse", "status"]], "git-lfs in the user's config");
  const host = fakeHost();
  host.git.config = filter("local");
  await (await statusBar({ host })).render();
  assert.deepEqual(gitAsks(host).slice(2), [
    ["git", ["symbolic-ref", "-q", "HEAD"], { cwd: "/home/u/dotfiles", on: null }],
    ["git", ["for-each-ref", "--format=%(upstream)", "refs/heads/main"], { cwd: "/home/u/dotfiles", on: null }],
    ["git", ["rev-list", "--left-right", "--count", "HEAD...refs/remotes/origin/main"], { cwd: "/home/u/dotfiles", on: null }],
  ]);
  assert.deepEqual(await shown(filter("local"), { "for-each-ref": { code: 0, stdout: "\n", stderr: "" } }), [["↑- ↓-", "●?"], ["config", "rev-parse", "symbolic-ref", "for-each-ref"]], "no upstream");
  assert.deepEqual(await shown(filter("local"), { "rev-list": { code: 128, stdout: "", stderr: "fatal: bad revision" } }), [["●?"], BRANCH_ONLY], "an upstream that is gone");
  assert.deepEqual(await shown(filter("local"), { "symbolic-ref": { code: 1, stdout: "", stderr: "" } }), [["●?"], ["config", "rev-parse", "symbolic-ref"]], "a detached HEAD");
  for (const [name, more, files, want] of [
    ["merging", {}, { "/home/u/dotfiles/.git/MERGE_HEAD": "abc\n" }, ["MERGING", "↑1", "↓2", "●?"]],
    ["rebasing, detached", { "symbolic-ref": { code: 1, stdout: "", stderr: "" } }, { "/home/u/dotfiles/.git/rebase-merge/msgnum": "2\n", "/home/u/dotfiles/.git/rebase-merge/end": "5\n" }, ["REBASE 2/5", "●?"]],
  ]) {
    const host = fakeHost();
    Object.assign(host.git, { config: filter("local") }, more);
    Object.assign(host.files, files);
    const { render } = await statusBar({ host });
    await render();
    assert.deepEqual(byId(await render(), "git").kids.map((k) => texts(k)[0]), want, `${name}: the state still shows`);
  }
});

test("UI: ●? is dim, after the upstream, and its tooltip says why the counts were not read; a filter check that fails is said on the console once for that folder", async () => {
  for (const [config, tip, said] of [
    [{ code: 0, stdout: "local\tfilter.x.clean cat\n", stderr: "" }, "counts not read: this repo's git config names a filter command", []],
    [{ code: 128, stdout: "", stderr: "fatal: bad config line 1\nmore" }, "counts not read: git's filter check failed", ["status-bar: git in /home/u/dotfiles failed in its filter check: fatal: bad config line 1"]],
  ]) {
    const warned = await consoleWarnings(async () => {
      const host = fakeHost();
      host.git.config = config;
      const { cx, render } = await statusBar({ host });
      await render();
      const git = byId(await render(), "git");
      const mark = git.kids.at(-1);
      assert.deepEqual([texts(mark), idOf(mark), mark.with.text_color[0], mark.with.tooltip[0]], [["●?"], "git-unread", "#dim", tip]);
      assert.deepEqual(git.kids.slice(0, -1).map((k) => k.with.tooltip ?? null), [null, null], "no tooltip on the others");
      await withClock(NOW + 10, async () => {
        cx.timers.find((t) => t.ms === 10000).fn(cx);
        await settle();
      });
    });
    assert.deepEqual(warned, said);
  }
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

test("UI: where the focused pane's terminal has usage labels, after the agents: a divider, its provider's logo, the context as a chip in the limits' style, filled to its percent in the colour of its level, with the model · its window's size in it, and → its worktree beside it", async () => {
  const { host, render } = await statusBar();
  const bar = await render();
  const pane = byId(bar, "pane-usage");
  const at = bar.kids.indexOf(pane);
  assert.deepEqual([bar.kids[at - 1].with.w, bar.kids[at - 1].with.h, bar.kids[at - 1].with.bg], [[1], [14], ["#border"]], "a divider before it");
  assert.ok(texts(bar.kids[at - 2]).some((x) => x.includes("agent")), "after the agents");
  assert.deepEqual(pane.kids[0].with.path, ["icons/claude.svg"]);
  const context = (el) => {
    const box = byId(el, "context");
    const fill = box.kids.find((k) => k.with.opacity);
    const text = box.kids.at(-1);
    return [texts(box)[0], fill?.with.w[0] ?? null, fill?.with.bg[0] ?? null, fill?.with.opacity[0] ?? null, box.with.h[0], box.with.rounded[0], box.with.bg[0], text.with.text_size.at(-1), text.with.font_family[0]];
  };
  assert.deepEqual(context(pane), ["Opus 5.5 · 200k", "61%", "#working", 0.55, 16, 4, "#raised", 10.5, "Mono"]);
  assert.deepEqual(pane.kids.slice(1).map(idOf), ["context", null]);
  assert.deepEqual([texts(pane.kids[2]), pane.kids[2].with.text_color[0]], [["→ feature/side-bar"], "#dim"], "the worktree beside the chip");
  delete host.terminalList[0].labels["usage.context.tokens"];
  host.terminalList[0].labels["usage.context.size"] = "1000000";
  assert.deepEqual(context(await render()).slice(0, 2), ["Opus 5.5 · 1m", "61%"], "a 1m window, its tokens not known: the size all the same");
  host.focusedValue = { ...host.focusedValue, terminal: "t2" };
  assert.deepEqual(context(await render()).slice(0, 3), ["23%", "23%", "#done"], "no model, sizes or worktree: the percent in the chip; 23 % done");
  assert.equal(byId(await render(), "pane-usage").kids.length, 2, "no worktree");
  host.terminalList[1].labels = usage("s1", "claude", NOW - 600, { "usage.model": "Sonnet 5" });
  assert.deepEqual(context(await render()).slice(0, 3), ["Sonnet 5", null, null], "a model without a context: no fill");
  host.focusedValue = { ...host.focusedValue, terminal: "t3" };
  const shell = await render();
  assert.equal(byId(shell, "pane-usage"), null, "a shell: no usage part");
  assert.equal(all(shell, (e) => e.with.w?.[0] === 1 && e.with.h?.[0] === 14).length, 0, "and no divider");
});

// ---- Limits ----

const limitIds = (bar) => all(bar, (e) => idOf(e)?.startsWith("limit-")).map(idOf);
const chip = (bar, id) => {
  const el = byId(bar, id);
  const fill = el.kids.find((k) => k.with.opacity);
  return [texts(el)[0], fill?.with.w[0] ?? null, fill?.with.bg[0] ?? null, el.with.w[0], el.with.h[0]];
};

const limitsLogo = (bar) => byId(bar, "limits")?.kids[0].kids[0] ?? null;

test("UI: on the right the limits of the focused pane's provider after its logo, the context's, as chips by default: name · time to reset, filled to the percent in the colour of its level, from the newest terminal of that provider that has limits", async () => {
  const { render } = await statusBar();
  const bar = await render();
  assert.deepEqual(limitIds(bar), ["limit-five_hour", "limit-seven_day"]);
  assert.deepEqual(chip(bar, "limit-five_hour"), ["5h 42% · 2h 10m", "42%", "#done", 124, 16]);
  assert.deepEqual(chip(bar, "limit-seven_day"), ["7d 68% · 3d 4h", "68%", "#working", 124, 16]);
  const right = bar.kids.slice(bar.kids.findIndex((k) => typeof k !== "string" && k.calls.length === 1 && k.calls[0][0] === "flex_1"));
  assert.equal(idOf(right.at(-1)), "palette", "the hint stays last");
  const limits = right[1];
  assert.deepEqual([idOf(limits), limits.with.gap, limits.kids[0].with.gap], ["limits", [16], [6]], "16 px between the limits as between the bar's parts, 6 px after the logo as after the context's");
  assert.deepEqual([limits.kids[0].kids[1], ...limits.kids.slice(1)].map(idOf), ["limit-five_hour", "limit-seven_day"]);
  const context = byId(bar, "pane-usage").kids[0];
  assert.deepEqual([limitsLogo(bar).kind, limitsLogo(bar).with.path, limitsLogo(bar).with.size], [context.kind, ["icons/claude.svg"], context.with.size], "the logo the context has");
  const host = fakeHost();
  host.terminalList.push({ address: "t9", program: prog("pi"), labels: usage("s1", "openrouter", NOW - 5) });
  host.focusedValue = { ...host.focusedValue, terminal: "t9" };
  assert.equal(byId(await (await statusBar({ host })).render(), "limits"), null, "a provider without limits: no logo either");
});

test("UI: a chip holds its limit's name, percent and time to reset; a limit without a reset time, as the status line writes a window Claude Code left out, shows name and percent; one whose percent cannot be read, name and time; the widest Claude chip fits at the mono font's 0.6 em", async () => {
  const shown = async (labels) => {
    const host = fakeHost();
    Object.assign(host.terminalList[0].labels, labels);
    for (const key of Object.keys(labels)) if (labels[key] === undefined) delete host.terminalList[0].labels[key];
    return chip(await (await statusBar({ host })).render(), "limit-five_hour");
  };
  assert.deepEqual((await shown({}))[0], "5h 42% · 2h 10m");
  assert.deepEqual((await shown({ "usage.limit.five_hour.percent": "0", "usage.limit.five_hour.resets_at": undefined })).slice(0, 2), ["5h 0%", "0%"]);
  assert.deepEqual((await shown({ "usage.limit.five_hour.percent": "x" })).slice(0, 2), ["5h · 2h 10m", null]);
  const widest = await shown({ "usage.limit.five_hour.percent": "100", "usage.limit.five_hour.resets_at": String(NOW + 23 * 3600 + 59 * 60 + 30) });
  assert.equal(widest[0], "5h 100% · 23h 59m");
  const bar = await (await statusBar()).render();
  const text = byId(bar, "limit-five_hour").kids.at(-1);
  assert.equal(text.with.text_size.at(-1), 10.5);
  assert.ok(widest[0].length * 0.6 * 10.5 + 2 * 8 <= widest[3], `${widest[0]} in ${widest[3]} px`);
});

test("UI: the limits come from the newest of the provider's terminals, wherever it is in the list", async () => {
  const host = fakeHost();
  host.terminalList = [host.terminalList[1], host.terminalList[0], ...host.terminalList.slice(2)];
  const bar = await (await statusBar({ host })).render();
  assert.deepEqual([chip(bar, "limit-five_hour").slice(0, 2), chip(bar, "limit-seven_day").slice(0, 2)], [["5h 42% · 2h 10m", "42%"], ["7d 68% · 3d 4h", "68%"]]);
});

test("UI: a limit that is an amount shows the amount, no fill and no level: in a chip after its name, as text in the muted colour", async () => {
  for (const style of ["chips", "text"]) {
    const host = fakeHost();
    host.terminalList.push({ address: "t9", program: prog("pi"), labels: usage("s1", "openrouter", NOW - 5, { "usage.limits": "credits", "usage.limit.credits.name": "credits", "usage.limit.credits.kind": "amount", "usage.limit.credits.amount": "$4.20 left" }) });
    host.focusedValue = { ...host.focusedValue, terminal: "t9" };
    if (style === "text") host.files[SETTINGS] = '{ "limits": "text" }';
    const bar = await (await statusBar({ host })).render();
    assert.deepEqual(limitIds(bar), ["limit-credits"], style);
    assert.deepEqual(limitsLogo(bar).with.path, ["mods/workspace-chrome/square.svg"], "a provider without an icon: the square");
    const el = byId(bar, "limit-credits");
    if (style === "chips") assert.deepEqual(chip(bar, "limit-credits"), ["credits · $4.20 left", null, null, 124, 16]);
    else {
      assert.deepEqual(texts(el), ["credits", "$4.20 left"]);
      assert.equal(el.kids.find((k) => texts(k)[0] === "$4.20 left").with.text_color[0], "#muted");
    }
  }
});

test("UI: a limit whose reset time has passed shows as reset, empty; the time to reset counts down locally and the bar renders once a minute for it while seen", async () => {
  const host = fakeHost();
  host.terminalList[0].labels["usage.limit.five_hour.resets_at"] = String(NOW - 5);
  const { cx, render } = await statusBar({ host });
  const bar = await render();
  assert.deepEqual(chip(bar, "limit-five_hour").slice(0, 3), ["5h 0% · reset", "0%", "#done"]);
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

test("UI: \"limits\" in status-bar/settings.json draws them as bars (name, a 54 px bar, percent, time) or text (name, percent, time); a file it cannot use is said once a start and chips hold; it is never written", async () => {
  for (const [name, text, style, said] of [
    ["missing", undefined, "chips", null],
    ["bars", '{ "limits": "bars" }', "bars", null],
    ["text", '{ "limits": "text" }', "text", null],
    ["not JSON", "{ limits: 1 }", "chips", "not valid JSON"],
    ["no object", '["bars"]', "chips", "not a JSON object"],
    ["unknown key", '{ "limits": "bars", "size": 2 }', "chips", 'unknown key "size"'],
    ["unknown style", '{ "limits": "rings" }', "chips", '"limits" is not "bars", "chips" or "text"'],
    ["unreadable", new Error("read broke"), "chips", "cannot be read (read broke)"],
  ]) {
    const host = fakeHost();
    if (text !== undefined) host.files[SETTINGS] = text;
    const { render } = await statusBar({ host });
    const bar = await render();
    const five = byId(bar, "limit-five_hour");
    assert.deepEqual(limitsLogo(bar).with.path, ["icons/claude.svg"], `${name}: the logo before the limits`);
    if (style === "chips") assert.deepEqual(chip(bar, "limit-five_hour")[0], "5h 42% · 2h 10m", name);
    else {
      const track = five.kids.find((k) => typeof k !== "string" && k.with.w?.[0] === 54);
      assert.deepEqual(texts(five), ["5h", "42%", "2h 10m"], name);
      assert.equal(Boolean(track), style === "bars", `${name}: a bar only with bars`);
      if (track) assert.deepEqual([track.with.h[0], track.kids[0].with.w[0], track.kids[0].with.bg[0]], [5, "42%", "#done"]);
      assert.equal(five.kids.find((k) => texts(k)[0] === "42%").with.text_color[0], "#done");
    }
    const notes = host.notes.filter((n) => n.title === "Status bar: settings unusable");
    if (!said) assert.deepEqual(notes, [], name);
    else {
      assert.equal(notes.length, 1, name);
      assert.ok(notes[0].body.startsWith(`${SETTINGS}: ${said}`), notes[0].body);
      assert.ok(notes[0].body.endsWith("the limits show as chips."), notes[0].body);
    }
  }
  const { mod } = await statusBar({ host: Object.assign(fakeHost(), { files: { [SHIPPED]: UPSTREAM, [BASE]: UPSTREAM, [SETTINGS]: "[]" } }) });
  const second = Object.assign(fakeHost(), { files: { [SHIPPED]: UPSTREAM, [BASE]: UPSTREAM, [SETTINGS]: "[]" } });
  await statusBar({ host: second, mod });
  assert.equal(second.notes.length, 0, "once a start: not for a second copy");
});

test("UI: a shell or nvim focused keeps the provider shown last; with nothing shown yet, the provider whose usage labels came last", async () => {
  const { host, render } = await statusBar();
  host.focusedValue = { space: "s2", tab: "tab2", pane: "p4", terminal: "vps/t4", cwd: "/srv" };
  assert.deepEqual(limitIds(await render()), ["limit-five_hour"], "Codex focused: its one limit");
  assert.equal(chip(await render(), "limit-five_hour")[0], "5h 12% · 4h 2m");
  assert.deepEqual(limitsLogo(await render()).with.path, ["icons/codex.svg"], "Codex's logo");
  host.focusedValue = { space: "s1", tab: "tab1", pane: "p3", terminal: "t3", cwd: "/home/u" };
  assert.equal(chip(await render(), "limit-five_hour")[0], "5h 12% · 4h 2m", "a shell: still Codex");
  assert.deepEqual(limitsLogo(await render()).with.path, ["icons/codex.svg"], "and its logo");
  const fresh = fakeHost();
  fresh.focusedValue = { space: "s1", tab: "tab1", pane: "p3", terminal: "t3", cwd: "/home/u" };
  const first = await (await statusBar({ host: fresh })).render();
  assert.deepEqual(chip(first, "limit-five_hour").slice(0, 2), ["5h 42% · 2h 10m", "42%"], "the newest: Claude, from t1");
  const codexNewest = fakeHost();
  codexNewest.focusedValue = fresh.focusedValue;
  codexNewest.terminalList[3].labels["usage.at"] = String(NOW - 5);
  const codex = await (await statusBar({ host: codexNewest })).render();
  assert.deepEqual([limitIds(codex), chip(codex, "limit-five_hour").slice(0, 2)], [["limit-five_hour"], ["5h 12% · 4h 2m", "12%"]], "the newest: Codex");
});

// ---- Other providers ----

test("UI: +N after the limits counts the other providers with usage labels; it turns blocked when one of them is at 80 % or more; with no other none", async () => {
  const { host, render } = await statusBar();
  let more = byId(await render(), "providers-more");
  assert.deepEqual([texts(more), more.with.text_color[0], more.with.border_color[0]], [["+2"], "#muted", "#border"]);
  host.terminalList[4].labels["usage.limit.day.percent"] = "79";
  assert.equal(byId(await render(), "providers-more").with.text_color[0], "#muted", "79 %");
  host.terminalList[4].labels["usage.limit.day.percent"] = "80";
  more = byId(await render(), "providers-more");
  assert.deepEqual([more.with.text_color[0], more.with.border_color[0]], ["#blocked", "#blocked"], "80 %");
  host.terminalList[0].labels["usage.limit.five_hour.percent"] = "95";
  host.terminalList[4].labels["usage.limit.day.percent"] = "40";
  assert.equal(byId(await render(), "providers-more").with.text_color[0], "#muted", "the shown one's own 95 % does not count");
  host.terminalList = host.terminalList.slice(0, 3);
  assert.equal(byId(await render(), "providers-more"), null);
});

test("UI: a click on +N opens the status bar's popup, which lists every provider with usage labels, its logo, name, limits as the bar draws them and the account logged in, Claude's from claude auth status", async () => {
  const { host, render, mod } = await statusBar();
  clickOf(byId(await render(), "providers-more"))({}, fakeCx());
  const spec = host.overlays.at(-1);
  assert.deepEqual([spec.mod, spec.kind, spec.props], ["status-bar", "popup", { providers: true, style: "chips" }]);
  const popupHost = fakeHost();
  popupHost.propsValue = spec.props;
  const popup = await statusBar({ host: popupHost, mod });
  const list = await popup.render();
  assert.deepEqual(list.kids.map(idOf), ["provider-claude", "provider-codex", "provider-antigravity"]);
  const claude = byId(list, "provider-claude");
  assert.deepEqual(claude.kids[0].with.path, ["icons/claude.svg"]);
  assert.deepEqual([texts(claude.kids[1]), claude.kids[1].with.w], [["Claude"], [84]]);
  assert.deepEqual(all(claude, (e) => idOf(e)?.startsWith("limit-")).map((e) => texts(e)[0]), ["5h 42% · 2h 10m", "7d 68% · 3d 4h"]);
  assert.equal(texts(claude.kids.at(-1))[0], "someone@example.com");
  assert.deepEqual(texts(byId(list, "provider-antigravity")).slice(0, 2), ["Antigravity", "day 40% · 6h 40m"]);
  assert.deepEqual(popupHost.execs.map(([cmd, args]) => [cmd, ...args]), [["claude", "auth", "status"]], "asked when the popup opens, and no git");
  assert.equal(popupHost.notes.length, 0);
});

test("UI: the popup is as wide as its rows draw: padding, logo, name, the most limits a provider has, each with its gap, and room for the account; as high as its rows", async () => {
  const { host, render, mod } = await statusBar();
  clickOf(byId(await render(), "providers-more"))({}, fakeCx());
  const spec = host.overlays.at(-1);
  const popupHost = fakeHost();
  popupHost.propsValue = spec.props;
  const list = await (await statusBar({ host: popupHost, mod })).render();
  const row = byId(list, "provider-claude");
  const [logo, name] = row.kids;
  const chipW = byId(row, "limit-five_hour").with.w[0], gap = row.with.gap[0];
  assert.equal(spec.width, 2 * list.with.px[0] + logo.with.w[0] + gap + name.with.w[0] + gap + 2 * (chipW + gap) + 200);
  assert.equal(spec.height, 2 * list.with.py[0] + list.kids.length * row.with.h[0]);
});

test("UI: the account stays in the copy of the status bar that asked for it and reaches no shared value; a popup whose ask fails shows none, said on the console once while the mod's code is loaded", async () => {
  const warned = await consoleWarnings(async () => {
    const { host, mod } = await statusBar();
    const popup = async (auth) => {
      const popupHost = fakeHost();
      popupHost.auth = auth;
      popupHost.propsValue = { providers: true, style: "chips" };
      const list = await (await statusBar({ host: popupHost, mod })).render();
      assert.deepEqual(popupHost.sharedValues, {}, "the popup shares nothing");
      return [byId(list, "provider-claude").kids.at(-1)];
    };
    assert.deepEqual(host.sharedValues, {}, "the bar shares nothing");
    assert.equal(texts((await popup(host.auth))[0])[0], "someone@example.com");
    const failed = { code: 1, stdout: "", stderr: "claude: not logged in" };
    assert.equal(idOf((await popup(failed))[0]), "limit-seven_day", "a failed ask after one that worked: no account");
    assert.equal(idOf((await popup(failed))[0]), "limit-seven_day", "and again");
  });
  assert.deepEqual(warned, ["status-bar: claude auth status failed: exit 1: claude: not logged in"]);
});

test("UI: a popup draws without the account while claude auth status runs, and once with it when the answer comes", async () => {
  const { mod } = await statusBar();
  const popupHost = fakeHost();
  popupHost.propsValue = { providers: true, style: "chips" };
  let answer;
  popupHost.auth = new Promise((resolve) => (answer = resolve));
  const { cx, render } = await statusBar({ host: popupHost, mod });
  const before = cx.notified;
  assert.equal(idOf(byId(await render(), "provider-claude").kids.at(-1)), "limit-seven_day", "no account yet");
  answer({ code: 0, stdout: '{"loggedIn":true,"authMethod":"claude.ai","email":"someone@example.com"}', stderr: "" });
  await settle();
  assert.equal(cx.notified, before + 1);
  assert.equal(texts(byId(await render(), "provider-claude").kids.at(-1))[0], "someone@example.com");
});

test("UI: the account: claude auth status once when the popup opens, never from the bar, on a render or a timer; authMethod where the JSON names no account; nothing where it gives no JSON or exits without output; no credential file read", async () => {
  const { host, cx, render, mod } = await statusBar();
  await render();
  await withClock(NOW + 10, async () => {
    cx.timers.find((t) => t.ms === 10000).fn(cx);
    await settle();
  });
  await render();
  assert.equal(host.execs.filter(([cmd]) => cmd === "claude").length, 0, "the bar never asks");
  assert.deepEqual(host.reads.map(([path]) => path).filter((p) => !p.startsWith("/home/u/dotfiles/.git/")).sort(), [BASE, SHIPPED, SETTINGS].sort(), "the compare, its settings and git's state alone");
  const opened = await statusBar({ host: Object.assign(fakeHost(), { propsValue: { providers: true } }), mod });
  assert.equal(texts(byId(await opened.render(), "provider-claude").kids.at(-1))[0], "someone@example.com");
  await opened.render();
  assert.deepEqual([opened.host.execs.map(([cmd, args]) => [cmd, ...args]), opened.host.reads, opened.cx.timers], [[["claude", "auth", "status"]], [], []], "the popup: once, no file read, no timer");
  for (const [code, stdout, stderr, want, said] of [
    [1, '{"loggedIn":false,"authMethod":"none"}', "", "none", null],
    [0, '{"loggedIn":true,"authMethod":"api_key"}', "", "api_key", null],
    [1, "not json", "", null, "Unexpected token"],
    [127, "", "sh: claude: not found\nmore", null, "exit 127: sh: claude: not found"],
    [2, "", "", null, "exit 2"],
  ]) {
    const popupHost = fakeHost();
    popupHost.auth = { code, stdout, stderr };
    popupHost.propsValue = { providers: true, style: "text" };
    let last;
    const fresh = await barModule();
    const warned = await consoleWarnings(async () => {
      const popup = await statusBar({ host: popupHost, mod: fresh });
      last = byId(await popup.render(), "provider-claude").kids.at(-1);
    });
    if (said === null) assert.deepEqual(warned, [], stdout);
    else {
      assert.equal(warned.length, 1, `${stdout}: ${warned}`);
      assert.ok(said.startsWith("exit") ? warned[0] === `status-bar: claude auth status failed: ${said}` : warned[0].includes(said), warned[0]);
    }
    if (want === null) assert.equal(idOf(last), "limit-seven_day", `${code} ${stdout}: no account`);
    else assert.deepEqual(texts(last), [want], stdout);
  }
});

test("UI: the popup draws a provider without limits as such", async () => {
  const host = fakeHost();
  host.terminalList.push({ address: "t9", program: prog("pi"), labels: usage("s1", "openrouter", NOW - 5) });
  host.propsValue = { providers: true, style: "text" };
  const list = await (await statusBar({ host })).render();
  const row = byId(list, "provider-openrouter");
  assert.deepEqual(texts(row).slice(0, 2), ["OpenRouter", "no limits reported"]);
  assert.deepEqual(row.kids[0].with.path, ["mods/workspace-chrome/square.svg"]);
});

test("UI: usage labels count only while the terminal's program is an agent: a shell that a Claude or an OpenRouter agent left them in shows no usage, gives no limits, adds no +N and has no row in the popup", async () => {
  const host = fakeHost();
  host.terminalList.push(
    { address: "t6", program: SHELL, labels: usage("s1", "claude", NOW - 1, { "usage.context.percent": "99", ...limits(97, 98) }) },
    { address: "t7", program: SHELL, labels: usage("s1", "openrouter", NOW - 1, { "usage.limits": "credits", "usage.limit.credits.kind": "amount", "usage.limit.credits.amount": "$1 left" }) },
  );
  host.focusedValue = { ...host.focusedValue, terminal: "t6" };
  const { render, mod } = await statusBar({ host });
  const bar = await render();
  assert.equal(byId(bar, "pane-usage"), null, "no usage for the focused shell");
  assert.deepEqual(chip(bar, "limit-five_hour").slice(0, 2), ["5h 42% · 2h 10m", "42%"], "Claude's limits from t1, the newest agent");
  assert.deepEqual(texts(byId(bar, "providers-more")), ["+2"], "Codex and Antigravity, not OpenRouter");
  const popupHost = fakeHost();
  popupHost.terminalList = host.terminalList;
  popupHost.propsValue = { providers: true, style: "chips" };
  const list = await (await statusBar({ host: popupHost, mod })).render();
  assert.deepEqual(list.kids.map(idOf), ["provider-claude", "provider-codex", "provider-antigravity"]);
  assert.deepEqual(all(byId(list, "provider-claude"), (e) => idOf(e)?.startsWith("limit-")).map((e) => texts(e)[0]), ["5h 42% · 2h 10m", "7d 68% · 3d 4h"]);
});

test("the time to reset reads as the statusline's: days and hours from a day on, else hours and minutes", async () => {
  const { timeLeft } = await barModule();
  assert.deepEqual([timeLeft(59), timeLeft(3600 + 120), timeLeft(86399), timeLeft(86400), timeLeft(3 * 86400 + 4 * 3600 + 59)], ["0h 0m", "1h 2m", "23h 59m", "1d 0h", "3d 4h"]);
});
