// Tests for the herdr side bar (mods/side-bar/); README, "herdr app", says
// what they cover and how to run them.
//
// The mod imports "gpui-kit", "gpui-base" and "herdr", which only herdr
// provides.

import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { registerHooks } from "node:module";
import { dirname, join, resolve } from "node:path";
import process from "node:process";
import { setImmediate } from "node:timers";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const appDir = resolve(here, "../../herdr-app/.config/herdr-app");
const modsDir = join(appDir, "mods");
const sideDir = join(modsDir, "side-bar");
const STUBBED = new Set(["gpui-kit", "gpui-base", "herdr"]);
const realHome = process.env.HOME;

// herdr 0.1.18's globals (engine/quickjs: mod.rs install_globals, standard/mod.rs install, sandbox.rs), without its throwing stubs.
const HERDR_GLOBALS = new Set([
  "AggregateError", "Array", "ArrayBuffer", "AsyncDisposableStack", "Atomics", "BigInt", "BigInt64Array", "BigUint64Array",
  "Boolean", "DOMException", "DataView", "Date", "DisposableStack", "Error", "EvalError", "FinalizationRegistry",
  "Float16Array", "Float32Array", "Float64Array", "Function", "Infinity", "Int16Array", "Int32Array", "Int8Array",
  "Iterator", "JSON", "Map", "Math", "NaN", "Number", "Object", "Promise", "Proxy", "RangeError", "ReferenceError",
  "Reflect", "RegExp", "Set", "SharedArrayBuffer", "String", "SuppressedError", "Symbol", "SyntaxError", "TypeError",
  "URIError", "Uint16Array", "Uint32Array", "Uint8Array", "Uint8ClampedArray", "WeakMap", "WeakRef", "WeakSet", "atob",
  "btoa", "decodeURI", "decodeURIComponent", "encodeURI", "encodeURIComponent", "escape", "globalThis", "isFinite",
  "isNaN", "parseFloat", "parseInt", "performance", "queueMicrotask", "undefined", "unescape",
  "Blob", "Buffer", "File", "URL", "URLSearchParams", "Crypto", "CryptoKey", "SubtleCrypto", "crypto",
  "console", "process", "fetch", "window", "localStorage", "sessionStorage",
]);
for (const name of Object.getOwnPropertyNames(globalThis)) if (!HERDR_GLOBALS.has(name)) delete globalThis[name];
const notGranted = (name) => () => { throw new TypeError(`process.${name}() is not granted`); };
globalThis.process = { run: notGranted("run"), nextTick: process.nextTick, exit: notGranted("exit"), platform: process.platform, arch: process.arch };
const memory = new Map();
Object.defineProperty(globalThis, "localStorage", {
  configurable: true,
  value: {
    getItem: (k) => memory.get(k) ?? null, setItem: (k, v) => memory.set(k, String(v)), removeItem: (k) => memory.delete(k),
    key: (i) => [...memory.keys()][i] ?? null, get length() {
      return memory.size;
    },
  },
});

registerHooks({
  resolve(specifier, context, next) {
    if (!STUBBED.has(specifier)) return next(specifier, context);
    const parent = context.parentURL ? readFileSync(fileURLToPath(context.parentURL), "utf8") : "";
    const clause = parent.match(new RegExp(`import\\s*\\{([^}]*)\\}\\s*from\\s*["']${specifier}["']`))?.[1] ?? "";
    const names = clause.split(",").map((n) => n.trim().split(/\s+as\s+/)[0]).filter(Boolean);
    return { url: `stub:${specifier}?${names.join(",")}`, shortCircuit: true };
  },
  load(url, context, next) {
    if (!url.startsWith("stub:")) return next(url, context);
    const [specifier, list] = url.slice(5).split("?");
    const source = [
      `const call = (name) => (...a) => {
        const h = globalThis.__sideHost?.[name];
        if (!h) throw new Error(\`${specifier} \${name} is not available under node\`);
        return h(...a);
      };`,
      ...list
        .split(",")
        .filter(Boolean)
        .map((n) =>
          n === "View"
            ? "export class View {}"
            : `export const ${n} = new Proxy(call("${n}"), { get: (t, p) => (typeof p === "string" ? call("${n}." + p) : t[p]) });`,
        ),
    ].join("\n");
    return { format: "module", source, shortCircuit: true };
  },
});

// mise run herdr-side-bar-test sets SIDE_BAR_TEST_PERMISSION; then node must
// run under its permission model, and this test fails rather than skips.
const underTask = Boolean(process.env.SIDE_BAR_TEST_PERMISSION);
test("under mise run herdr-side-bar-test reads stay in the repo and nothing is written", { skip: !underTask && !process.permission && "node runs without --permission" }, () => {
  assert.ok(process.permission, "SIDE_BAR_TEST_PERMISSION is set but node runs without --permission");
  assert.equal(process.permission.has("fs.read", join(realHome, ".bashrc")), false);
  assert.equal(process.permission.has("fs.read", join(realHome, ".config/herdr-app/shared.json")), false);
  assert.equal(process.permission.has("fs.write", realHome), false);
  assert.equal(process.permission.has("fs.write", modsDir), false);
  assert.equal(process.permission.has("fs.read", join(sideDir, "main.js")), true);
});

// `when` and `map` run their function at once, as herdr's do.
function element(kind) {
  const el = { kind, with: {}, calls: [], kids: [] };
  const proxy = new Proxy(el, {
    get(target, p) {
      if (p in target) return target[p];
      return (...args) => {
        if (p === "child") target.kids.push(args[0]);
        else if (p === "children") target.kids.push(...args[0]);
        else if (p === "when") return args[0] ? args[1](proxy) : proxy;
        else if (p === "map") return args[0](proxy);
        else {
          target.with[p] = args;
          target.calls.push([p, ...args]);
        }
        return proxy;
      };
    },
  });
  return proxy;
}

const COLORS = ["chrome", "border", "muted", "foreground", "hover", "selected", "raised", "dim", "input", "accent", "working", "blocked", "done", "idle", "unknown", "ansi1", "ansi2", "ansi3", "ansi4", "ansi5", "ansi6"];
const THEME = Object.fromEntries(COLORS.map((c) => [c, `#${c}`]));

const prog = (key, name, { agent = false, tint = true } = {}) => ({ key, name, icon: `icons/${key}.svg`, tint, agent, shell: key === "shell" });
const CLAUDE = prog("claude", "Claude Code", { agent: true, tint: false });
const SHELL = prog("shell", "bash");
const NVIM = prog("nvim", "Neovim");

// homelab (shown, s1): tab t1 with Claude (focused, working) and a shell
// below it, tab t2 with nvim. dotfiles (s2): tab t3 "nvim config" with nvim
// and a shell, tab t4 with a Claude that needs you.
function world() {
  return {
    spaces: [
      { id: "s1", index: 1, name: "homelab", named: false, folder: "/home/u/homelab", machine: null, branch: "main", active: true, status: "working", tabs: [
        { id: "t1", index: 1, name: "1", named: false, active: true, status: "working", panes: 2 },
        { id: "t2", index: 2, name: "2", named: false, active: false, status: null, panes: 1 }] },
      { id: "s2", index: 2, name: "dotfiles", named: false, folder: "/home/u/dotfiles", machine: null, branch: "main", active: false, status: "blocked", tabs: [
        { id: "t3", index: 1, name: "nvim config", named: true, active: true, status: null, panes: 2 },
        { id: "t4", index: 2, name: "2", named: false, active: false, status: "blocked", panes: 1 }] },
    ],
    panes: [
      { pane: "p1", terminal: "a1", tab: "t1", title: "✳ Fix alert routing", name: null, cwd: "/home/u/homelab", status: "working", program: CLAUDE, focused: true },
      { pane: "p2", terminal: "a2", tab: "t1", title: "bash", name: null, cwd: "/home/u/homelab/ansible", status: null, program: SHELL, focused: false },
      { pane: "p3", terminal: "a3", tab: "t2", title: "nvim", name: null, cwd: "/home/u/homelab", status: null, program: NVIM, focused: false },
      { pane: "p4", terminal: "a4", tab: "t3", title: "nvim", name: null, cwd: "/home/u/dotfiles", status: null, program: NVIM, focused: false },
      { pane: "p5", terminal: "a5", tab: "t3", title: "bash", name: null, cwd: "/tmp", status: null, program: SHELL, focused: false },
      { pane: "p6", terminal: "a6", tab: "t4", title: "✋ Stow the keys", name: null, cwd: "/home/u/dotfiles/nvim", status: "blocked", program: CLAUDE, focused: false },
    ],
  };
}

const UPSTREAM = readFileSync(join(sideDir, "upstream/main.js"), "utf8");

function fakeHost() {
  const w = world();
  const host = {
    runs: [],
    notes: [],
    spaceList: w.spaces,
    paneList: w.panes,
    spaces: () => host.spaceList,
    panes: () => host.paneList,
    machines: () => [],
    agents: () => [],
    terminals: () => [],
    focused: () => null,
    orders: [],
    setAgentOrder: (list) => (host.orders.push(list), null),
    // herdr's spaces mod as the side bar's base holds it: no notice at start.
    files: { "/fake-home/mods/spaces/main.js": UPSTREAM, "/fake-home/mods/side-bar/upstream/main.js": UPSTREAM },
    reads: [],
    readTextFile: async (path) => {
      host.reads.push(path);
      const now = host.files[path];
      if (now instanceof Error) throw now;
      return now ?? null;
    },
    exec: async () => ({ code: 1, stdout: "", stderr: "not a git repository" }),
    hc: async () => ({ code: 1, stdout: "", stderr: "" }),
    watchFolder: () => Object.assign(new Promise(() => {}), { cancel() {} }),
    appHome: () => "/fake-home",
    home: () => "/home/u",
    checking: () => false,
    notify: (n) => host.notes.push(n),
    run: (name, args) => host.runs.push([name, args]),
    tree: null,
    layout: () => host.tree,
    window: () => ({ active: false, platform: "linux" }),
    sharedValues: {},
    shared: (key) => host.sharedValues[key] ?? null,
    setShared: (key, value) => {
      host.sharedValues[key] = value;
    },
    propsValue: {},
    props: () => host.propsValue,
    overlays: [],
    openOverlay: (spec) => (host.overlays.push(spec), `overlay-${host.overlays.length}`),
    closed: [],
    closeOverlay: (id) => host.closed.push(id),
    commands: [],
    nextCommand: () => new Promise((r) => host.commands.push(r)),
    settingsValue: {},
    settings: () => host.settingsValue,
    theme: () => THEME,
    "ScrollHandle.new": () => ({ scroll_to_item() {} }),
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
  const cx = { stopped: 0, notified: 0, timers: [] };
  return Object.assign(cx, {
    spawn: (fn) => Promise.resolve().then(() => fn(cx)),
    notify: () => {
      cx.notified++;
    },
    stop_propagation: () => {
      cx.stopped++;
    },
    timer: {
      every: (ms, fn) => (cx.timers.push({ ms, fn }), { cancel() {} }),
      after: (ms, fn) => (cx.timers.push({ ms, fn, once: true }), { cancel() {} }),
    },
  });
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
const handlerOf = (el, kind, button = "left") => el.calls.find((c) => c[0] === kind && c[1] === button)?.[2];
const clickOf = (el) => el.calls.find((c) => c[0] === "on_click")?.[1];
// Every string in an element, depth first.
const texts = (el) => (typeof el === "string" ? [el] : el.kids.flatMap(texts));
const all = (el, pick) => (typeof el === "string" ? [] : [...(pick(el) ? [el] : []), ...el.kids.flatMap((k) => all(k, pick))]);

// What a status cell draws: the spinner, the red !, the done dot, the idle ring or nothing.
function markOf(el) {
  if (all(el, (e) => e.with.path?.[0] === "mods/workspace-chrome/spinner.svg" && e.with.spin).length) return "working";
  if (texts(el).includes("!")) return "blocked";
  if (all(el, (e) => e.with.bg?.[0] === "#done").length) return "done";
  if (all(el, (e) => e.with.border_color?.[0] === "#idle").length) return "idle";
  return "none";
}

// The side bar's module, fresh as at the next start: herdr runs module code
// once per source version, shared by every copy.
let imports = 0;
const sideModule = async (file = join(sideDir, "main.js")) => (await import(`${pathToFileURL(file).href}?start=${++imports}`)).default;

async function sideBar({ Side, host = fakeHost(), keep = false } = {}) {
  Side ??= await sideModule();
  if (!keep) memory.clear();
  globalThis.__sideHost = host;
  const view = new Side();
  const cx = fakeCx();
  view.init({}, cx);
  await settle();
  return { host, view, cx, render: () => view.render(cx) };
}

// ---- The copy of herdr's spaces mod ----

const sideBase = join(sideDir, "upstream/main.js");
const SHIPPED = "/fake-home/mods/spaces/main.js";
const BASE = "/fake-home/mods/side-bar/upstream/main.js";

const markedCopy = (file, block) => {
  const src = readFileSync(file, "utf8");
  const at = src.indexOf(`// ---- ${block}:`);
  return at < 0 ? null : src.slice(at, src.indexOf(`// ---- end ${block} ----`, at));
};

// The lines of `a` and `b` that differ, in order, as ["-", line of a] and
// ["+", line of b], from their longest common run of lines.
function lineDiff(a, b) {
  const common = Array.from({ length: a.length + 1 }, () => new Array(b.length + 1).fill(0));
  for (let i = a.length - 1; i >= 0; i--) {
    for (let j = b.length - 1; j >= 0; j--) common[i][j] = a[i] === b[j] ? common[i + 1][j + 1] + 1 : Math.max(common[i + 1][j], common[i][j + 1]);
  }
  const out = [];
  let i = 0, j = 0;
  while (i < a.length || j < b.length) {
    if (i < a.length && j < b.length && a[i] === b[j]) i++, j++;
    else if (i < a.length && (j === b.length || common[i + 1][j] >= common[i][j + 1])) out.push(["-", a[i++]]);
    else out.push(["+", b[j++]]);
  }
  return out;
}

const BLOCKS = ["upstream", "tree", "agents", "figures"];

// What the side bar changes in herdr's spaces mod besides its marked blocks:
// a port applies these to herdr's new main.js.
const SIDE_LINES = [
  ["-", "// its first terminal is in now, only where unusual: branch, ahead/behind. Agent state lives in the agents list, not here. Click to"],
  ["+", "// its first terminal is in now, only where unusual: branch, ahead/behind. Under it its tabs and panes, the agents list at the bottom. Click to"],
  ["-", "import { View, div, svg } from \"gpui-kit\";"],
  ["+", "import { View, div, svg, image } from \"gpui-kit\";"],
  ["-", "import { spaces, machines, panes, run, openOverlay, exec, hc, theme, shared, setShared, watchFolder, window, layout } from \"herdr\";"],
  ["+", "import { spaces, machines, panes, run, openOverlay, exec, hc, theme, shared, setShared, watchFolder, window, layout, notify, readTextFile, appHome, checking, settings, home, agents, terminals, focused, setAgentOrder, closeOverlay, props, nextCommand } from \"herdr\";"],
  ["+", "    if (props()?.sortMenu) return;"],
  ["+", "    compareWithHerdr(cx);"],
  ["+", "    startTree(this);"],
  ["+", "    startAgents(this, cx);"],
  ["+", "    startFigures(this, cx);"],
  ["-", "    const draw = (r) => (collapsed ? this.compact(r, t) : this.row(r, t));"],
  ["+", "    const draw = (r) => (collapsed ? this.compact(r, t) : withTabs(this, r, t, this.row(r, t)));"],
  ["-", "          .child(g ? this.gitTail(g, tree, w.name, t) : div().flex_1()),"],
  ["+", "          .child(g ? this.gitTail(g, tree, w.name, t) : div().flex_1())"],
  ["+", "          .children(spaceExtras(this, w, t)),"],
  ["+", "    if (props()?.sortMenu) return sortMenu(t);"],
  ["+", "    this.panesNow = panes();"],
  ["-", "        .when(!collapsed, el => el.child(\"Spaces\"))"],
  ["+", "        .when(!collapsed, el => el.child(\"Spaces\").child(div().flex_1()).child(modeToggle(this, t)))"],
  ["-", "        .children(list));"],
  ["+", "        .children(list))"],
  ["+", "      .child(agentsSection(this, t, collapsed));"],
];

test("the side bar is herdr's spaces mod as upstream/main.js holds it, with its lines and its marked blocks alone, and its mod.json names herdr's spaces mod and a version as what it is cloned from", () => {
  const copy = readFileSync(join(sideDir, "main.js"), "utf8");
  const blocks = BLOCKS.map((name) => markedCopy(join(sideDir, "main.js"), name));
  assert.ok(blocks.every(Boolean), BLOCKS.join(", "));
  const rest = blocks.reduce((text, block) => text.replace(`${block}// ---- end ${block.match(/^\/\/ ---- ([^:]+):/)[1]} ----\n\n`, ""), copy);
  assert.equal(rest.match(/^\/\/ ---- /gm), null, "no other marked block");
  assert.deepEqual(lineDiff(readFileSync(sideBase, "utf8").split("\n"), rest.split("\n")), SIDE_LINES);
  const { name, version } = JSON.parse(readFileSync(join(sideDir, "mod.json"), "utf8")).cloned_from;
  assert.equal(name, "spaces");
  assert.ok(typeof version === "string" && version.trim() !== "", `a version: ${version}`);
});

const UPSTREAM_NOTICE = ["herdr changed its spaces mod", 'Port the change to the copy (mods/side-bar): README, "herdr app".', "warning"];
const SHIPPED_MISSING = ["herdr has no spaces mod at mods/spaces any more", 'Check the copy (mods/side-bar): README, "herdr app".', "warning"];
const BASE_MISSING = ["The copy of herdr's spaces mod (mods/side-bar) has lost its base", 'Without upstream/main.js it cannot compare itself with herdr\'s spaces mod: README, "herdr app".', "warning"];
const notices = (host) => host.notes.map((n) => [n.title, n.body, n.level]);

async function warnLines(fn) {
  const lines = [];
  const warn = console.warn;
  console.warn = (...args) => lines.push(args.join(" "));
  try {
    await fn();
  } finally {
    console.warn = warn;
  }
  return lines;
}

function baseHost(files) {
  const host = fakeHost();
  host.files = { ...files };
  return host;
}

test("UI: at start the side bar says when herdr's spaces mod is no longer its base, once a start, and nothing while it is", async () => {
  const base = readFileSync(sideBase, "utf8");
  const same = baseHost({ [SHIPPED]: base, [BASE]: base });
  await sideBar({ host: same });
  assert.deepEqual(notices(same), [], "herdr's is the base");
  const Side = await sideModule();
  const changed = baseHost({ [SHIPPED]: `${base}// herdr's next version\n`, [BASE]: base });
  await sideBar({ Side, host: changed });
  assert.deepEqual(notices(changed), [UPSTREAM_NOTICE], "herdr's changed");
  await sideBar({ Side, host: changed });
  assert.deepEqual(notices(changed), [UPSTREAM_NOTICE], "a second copy of the same start");
  const next = baseHost(changed.files);
  await sideBar({ host: next });
  assert.deepEqual(notices(next), [UPSTREAM_NOTICE], "the next start");
});

test("UI: at start the side bar says when herdr's spaces mod or its own base is missing, and a read it cannot make only in herdr's log", async () => {
  const base = readFileSync(sideBase, "utf8");
  for (const [name, files, said] of [
    ["herdr's missing", { [BASE]: base }, [SHIPPED_MISSING]],
    ["the base missing", { [SHIPPED]: base }, [BASE_MISSING]],
    ["both missing", {}, [SHIPPED_MISSING, BASE_MISSING]],
  ]) {
    const host = baseHost(files);
    const lines = await warnLines(() => sideBar({ host }));
    assert.deepEqual([lines, notices(host)], [[], said], name);
  }
  const host = baseHost({ [BASE]: base, [SHIPPED]: new Error("read broke") });
  const lines = await warnLines(() => sideBar({ host }));
  assert.deepEqual([lines, notices(host)], [["side-bar: cannot compare with herdr's spaces mod: spaces/main.js: read broke"], []]);
});

test("UI: under herdr-app check the side bar compares nothing and reads nothing", async () => {
  const host = fakeHost();
  host.checking = () => true;
  const lines = await warnLines(() => sideBar({ host }));
  assert.deepEqual([host.reads, lines, host.notes], [[], [], []]);
});

// ---- The tree: spaces, tabs and panes ----

// The rows under a space, by id; null while it is folded.
const under = (bar, space) => {
  const box = byId(bar, `space-tree-${space}`);
  return box ? box.kids.slice(1).map(idOf) : null;
};
const extras = (bar, space) => {
  const row = byId(bar, `space-${space}`);
  return row.kids[0].kids;
};

test("UI: a space's row counts its tabs and panes, after its name, with a tooltip that says so", async () => {
  const { render } = await sideBar();
  const counts = byId(render(), "counts-s2");
  assert.deepEqual(texts(counts), ["2", "3"]);
  assert.deepEqual(all(counts, (e) => e.kind === "svg").map((e) => e.with.path[0]), ["mods/workspace-chrome/layers.svg", "mods/workspace-chrome/terminal.svg"]);
  assert.deepEqual(counts.with.tooltip, ["2 tabs, 3 panes"]);
  const { host, render: one } = await sideBar();
  host.spaceList = [{ ...host.spaceList[0], tabs: [{ ...host.spaceList[0].tabs[1] }] }];
  assert.deepEqual(byId(one(), "counts-s1").with.tooltip, ["1 tab, 1 pane"]);
});

test("UI: by default (compact) only the shown space is unfolded; a space's chevron folds and unfolds it, kept for the next start, and its press selects no space", async () => {
  const { render, cx } = await sideBar();
  assert.deepEqual([under(render(), "s1") !== null, under(render(), "s2")], [true, null]);
  const chevron = byId(render(), "fold-s2");
  const down = handlerOf(chevron, "on_mouse_down");
  const press = fakeCx();
  down({}, press);
  assert.equal(press.stopped, 1, "the press stops at the chevron: no drag, no select");
  clickOf(chevron)({}, cx);
  assert.notEqual(under(render(), "s2"), null, "unfolded");
  clickOf(byId(render(), "fold-s1"))({}, cx);
  assert.equal(under(render(), "s1"), null, "the shown space folded");
  const next = await sideBar({ keep: true });
  assert.deepEqual([under(next.render(), "s1"), under(next.render(), "s2") !== null], [null, true], "the next start");
  assert.deepEqual(next.host.runs, []);
});

test("UI: the mode button unfolds every space (detailed) and back, kept for the next start; switching it drops the chevrons' choices", async () => {
  const { render, cx } = await sideBar();
  clickOf(byId(render(), "fold-s1"))({}, cx);
  assert.equal(under(render(), "s1"), null);
  clickOf(byId(render(), "space-mode"))({}, cx);
  assert.deepEqual([under(render(), "s1") !== null, under(render(), "s2") !== null], [true, true], "detailed");
  assert.equal(byId(render(), "space-mode").with.bg?.[0], "#selected");
  const next = await sideBar({ keep: true });
  assert.deepEqual([under(next.render(), "s1") !== null, under(next.render(), "s2") !== null], [true, true], "detailed at the next start");
  clickOf(byId(next.render(), "space-mode"))({}, next.cx);
  assert.deepEqual([under(next.render(), "s1") !== null, under(next.render(), "s2")], [true, null], "compact again, the shown space unfolded");
});

test("UI: compact, a tab with one pane is one row, its icon and title; a tab with more is a row with its pane count and its panes beneath on tree lines; detailed, every tab is so", async () => {
  const { render, cx } = await sideBar();
  assert.deepEqual(under(render(), "s1"), ["tab-t1", "pane-p1", "pane-p2", "pane-p3"]);
  const bar = render();
  assert.deepEqual(texts(byId(bar, "tab-t1")).slice(0, 2), ["Fix alert routing", "2"]);
  assert.deepEqual(texts(byId(bar, "pane-p3")).slice(0, 1), ["Neovim"], "an unnamed tab's number gives way to its program");
  assert.equal(all(byId(bar, "pane-p3"), (e) => e.with.border_l).length, 0, "no tree line for a tab's only pane");
  const lines = (id) => all(byId(bar, id), (e) => e.with.border_l).map((e) => Boolean(e.with.border_b));
  assert.deepEqual([lines("pane-p1"), lines("pane-p2")], [[true], [true]]);
  assert.deepEqual([byId(bar, "pane-p1").with.pl[0], byId(bar, "pane-p3").with.pl[0]], [39, 35]);
  assert.deepEqual(byId(bar, "pane-p3").kids[0].kids[0].with.path, ["icons/nvim.svg"]);
  clickOf(byId(render(), "space-mode"))({}, cx);
  assert.deepEqual(under(render(), "s1"), ["tab-t1", "pane-p1", "pane-p2", "tab-t2", "pane-p3"]);
  assert.deepEqual(under(render(), "s2"), ["tab-t3", "pane-p4", "pane-p5", "tab-t4", "pane-p6"]);
  assert.deepEqual(texts(byId(render(), "tab-t3")).slice(0, 1), ["nvim config"], "a named tab keeps its name");
  assert.deepEqual(byId(render(), "pane-p6").kids.find((k) => k.kids?.[0]?.kind === "image").kids[0].with.path, ["icons/claude.svg"], "a picture icon as image()");
});

test("UI: a click on a pane row focuses that pane, on a tab row shows its space and tab", async () => {
  const { render, host, cx } = await sideBar();
  clickOf(byId(render(), "pane-p3"))({}, cx);
  clickOf(byId(render(), "tab-t1"))({}, cx);
  assert.deepEqual(host.runs, [["pane.focus", { pane: "p3" }], ["space.select", { id: "s1" }], ["tab.select", { id: "t1" }]]);
});

test("UI: a pane row names its folder only where it differs from the space's, below it relative, under home with ~", async () => {
  const { render, cx } = await sideBar();
  clickOf(byId(render(), "space-mode"))({}, cx);
  const bar = render();
  const folder = (id) => texts(byId(bar, id))[1] ?? null;
  assert.deepEqual(["p1", "p2", "p3", "p4", "p5", "p6"].map((p) => folder(`pane-${p}`)), [null, "ansible", null, null, "/tmp", "nvim"]);
  const { host, render: again } = await sideBar();
  host.paneList[1].cwd = "/home/u/elsewhere";
  assert.equal(texts(byId(again(), "pane-p2"))[1], "~/elsewhere");
});

test("UI: the focused pane's row is marked raised, the others are not", async () => {
  const { render } = await sideBar();
  const bar = render();
  assert.deepEqual(["pane-p1", "pane-p2", "pane-p3"].map((id) => byId(bar, id).with.bg?.[0] ?? null), ["#raised", null, null]);
});

test("UI: a space's badge is its most urgent agent; folded, a spinner while an agent in it works, the red ! instead once one needs you", async () => {
  const { host, render, cx } = await sideBar();
  const badgeOf = (space) => markOf(extras(render(), space)[4]);
  assert.deepEqual([badgeOf("s1"), badgeOf("s2")], ["working", "blocked"]);
  clickOf(byId(render(), "fold-s1"))({}, cx);
  assert.equal(badgeOf("s1"), "working", "folded, working");
  host.spaceList[0].status = "done";
  assert.equal(badgeOf("s1"), "working", "folded: working beats done");
  host.paneList[0].status = "idle";
  assert.equal(badgeOf("s1"), "done", "folded, none working");
  host.paneList[1].status = "blocked";
  host.spaceList[0].status = "blocked";
  host.paneList[0].status = "working";
  assert.equal(badgeOf("s1"), "blocked", "folded: blocked beats working");
  clickOf(byId(render(), "fold-s1"))({}, cx);
  host.spaceList[0].status = "done";
  assert.equal(badgeOf("s1"), "done", "unfolded: the most urgent, done over working");
  host.spaceList[0].status = null;
  host.paneList.forEach((p) => (p.status = null));
  assert.equal(badgeOf("s1"), "none");
});

const drawn = (el) => (typeof el === "string" ? el : {
  kind: el.kind,
  calls: el.calls.map(([name, ...args]) => [name, ...args.map((a) => (typeof a === "function" ? "fn" : a?.scroll_to_item ? "scroll" : a))]),
  kids: el.kids.map(drawn),
});

// The spaces part as herdr's spaces mod would draw it: without a space's
// counts, badge and chevron, its tabs and panes, and the mode button.
function asHerdrs(el) {
  if (typeof el === "string") return el;
  const id = idOf(el);
  if (id?.startsWith("space-tree-")) return asHerdrs(el.kids[0]);
  const kids = el.kids.filter((k) => {
    const kid = idOf(k);
    return !(kid?.startsWith("counts-") || kid?.startsWith("fold-") || kid === "space-mode" || (typeof k !== "string" && k.kind === "h_flex" && k.with.w?.[0] === 14) || (typeof k !== "string" && k.kind === "div" && k.calls.length === 1 && k.calls[0][0] === "flex_1" && el.kids.some((x) => idOf(x) === "space-mode")));
  });
  return { ...el, kids: kids.map(asHerdrs) };
}

async function bothDrawn(tree, { detailed = false } = {}) {
  const herdrs = await sideModule(sideBase);
  const mine = await sideBar();
  mine.host.tree = tree;
  if (detailed) clickOf(byId(mine.render(), "space-mode"))({}, mine.cx);
  const theirs = await sideBar({ Side: herdrs });
  theirs.host.tree = tree;
  const drawnMine = mine.render();
  assert.equal(idOf(drawnMine.kids.at(-1).kids[0]), "agents-head", "the agents section last");
  return [{ ...drawnMine, kids: drawnMine.kids.slice(0, -1) }, theirs.render()];
}

test("UI: in the narrow rail the spaces draw as herdr's spaces mod draws them, the agents section below", async () => {
  const [mine, theirs] = await bothDrawn({ id: "sidebar", size: { px: 44 } });
  assert.deepEqual(drawn(mine), drawn(theirs));
});

test("UI: wide, a space's row and the list draw as herdr's spaces mod draws them, but for the counts, badge, chevron, the tabs and panes, the mode button and the agents section below", async () => {
  for (const detailed of [false, true]) {
    const [mine, theirs] = await bothDrawn(null, { detailed });
    assert.deepEqual(drawn(asHerdrs(mine)), drawn(theirs), detailed ? "detailed" : "compact");
    assert.notDeepEqual(drawn(mine), drawn(theirs));
  }
});

// ---- The agents section ----

const agent = (address, pane, space, tab, status, extra = {}) => ({
  address, pane, space, space_name: space === "s1" ? "homelab" : "dotfiles", tab, tab_index: 1, tab_name: "1",
  status, app: "claude", program: CLAUDE, title: "Claude Code", pane_name: null, seq: 1, pinned: false, focused: false, ...extra,
});

// Working in homelab, needing you and done in dotfiles.
function agentsHost() {
  const host = fakeHost();
  host.agentList = [
    agent("a1", "p1", "s1", "t1", "working", { focused: true }),
    agent("a6", "p6", "s2", "t4", "blocked"),
    agent("a7", "p7", "s2", "t3", "done"),
  ];
  host.agents = () => host.agentList;
  return host;
}

const section = (bar) => bar.kids.at(-1);
const countOf = (bar, status) => {
  const el = byId(bar, `agents-${status}`);
  return el && [texts(el).at(-1), el.with.text_color[0], markOf(el)];
};

test("UI: the agents are one header at the bottom, folded at first: Agents and how many need you, are done and work, each with its mark, dim at zero", async () => {
  const { render } = await sideBar({ host: agentsHost() });
  const bar = render();
  assert.equal(idOf(section(bar).kids[0]), "agents-head");
  assert.ok(texts(section(bar).kids[0]).includes("Agents"));
  assert.equal(byId(bar, "ag-list"), null, "folded: no list");
  assert.deepEqual(["blocked", "done", "working"].map((s) => countOf(bar, s)), [["1", "#blocked", "blocked"], ["1", "#done", "done"], ["1", "#working", "working"]]);
  const { host, render: none } = await sideBar({ host: agentsHost() });
  host.agentList = [host.agentList[0]];
  const quiet = none();
  assert.deepEqual(countOf(quiet, "blocked").slice(0, 2), ["0", "#dim"]);
  assert.deepEqual(countOf(quiet, "done").slice(0, 2), ["0", "#dim"]);
  assert.deepEqual(byId(quiet, "agents-done").kids[0].with.bg, ["#dim"]);
  assert.equal(markOf(byId(quiet, "agents-blocked")), "blocked", "the ! stays, dim");
  assert.deepEqual(byId(quiet, "agents-blocked").kids[0].with.text_color, ["#dim"]);
  host.agentList = [];
  assert.equal(all(byId(none(), "agents-working"), (e) => e.with.spin).length, 0, "no agent works: the spinner stands still");
});

test("UI: the header counts what the list shows: a parent takes its sub-agent's urgency, a nested kept sub-agent counts once, under its parent", async () => {
  const host = agentsHost();
  host.agentList = [agent("a1", "p1", "s1", "t1", "working"), agent("k1", "p2", "s1", "t1", "blocked")];
  host.terminals = () => [{ address: "a1", state: "live" }, { address: "k1", parent: "a1", state: "live", status: "blocked" }];
  const { render, cx } = await sideBar({ host });
  assert.deepEqual(["blocked", "done", "working"].map((s) => countOf(render(), s)[0]), ["1", "0", "0"]);
  clickOf(byId(render(), "agents-head"))({}, cx);
  const bar = render();
  assert.deepEqual(byId(bar, "ag-list").kids.map(idOf), ["sec-4", "ag-a1", "sub-k1"]);
});

test("UI: a click on the header unfolds the list, bounded in height with its own scroll, and folds it again; kept for the next start, and the list never unfolds by itself", async () => {
  const { host, render, cx } = await sideBar({ host: agentsHost() });
  host.agentList.push(agent("a8", "p8", "s1", "t2", "blocked"));
  assert.equal(byId(render(), "ag-list"), null, "a new agent that needs you leaves it folded");
  clickOf(byId(render(), "agents-head"))({}, cx);
  const list = byId(render(), "ag-list");
  assert.deepEqual([list.with.max_h, Boolean(list.with.overflow_y_scrollbar), list.with.flex_none], [[240], true, []]);
  assert.deepEqual(list.kids.map(idOf), ["sec-4", "ag-a6", "ag-a8", "sec-3", "ag-a7", "sec-2", "ag-a1"]);
  assert.equal(byId(render(), "agents-blocked"), null, "unfolded: no counts in the header");
  const next = await sideBar({ host: agentsHost(), keep: true });
  assert.notEqual(byId(next.render(), "ag-list"), null, "unfolded at the next start");
  clickOf(byId(next.render(), "agents-head"))({}, next.cx);
  const again = await sideBar({ host: agentsHost(), keep: true });
  assert.equal(byId(again.render(), "ag-list"), null, "folded at the start after");
});

test("UI: every render publishes the list's order with setAgentOrder, folded too: most urgent first, pinned ones before", async () => {
  const { host, render, cx } = await sideBar({ host: agentsHost() });
  render();
  assert.deepEqual(host.orders.at(-1), ["a6", "a7", "a1"]);
  host.agentList[0].pinned = true;
  render();
  assert.deepEqual(host.orders.at(-1), ["a1", "a6", "a7"]);
  clickOf(byId(render(), "agents-head"))({}, cx);
  render();
  assert.deepEqual(host.orders.at(-1), ["a1", "a6", "a7"], "unfolded the same");
});

async function command(host, name) {
  assert.ok(host.commands.length > 0, "the side bar waits for a command");
  host.commands.shift()(name);
  await settle();
}

test("UI: jump to the oldest waiting agent gives the keyboard to the agent that has needed you longest; with none waiting it says so", async () => {
  const now = Date.now;
  try {
    let clock = 1000;
    Date.now = () => clock;
    const { host, render } = await sideBar({ host: agentsHost() });
    render();
    clock = 5000;
    host.agentList[2].status = "blocked";
    render();
    await command(host, "jump_oldest_waiting");
    assert.deepEqual(host.runs.at(-1), ["pane.focus", { pane: "p6" }], "a6 waits since 1000, a7 since 5000");
    clock = 9000;
    host.agentList[1].status = "working";
    render();
    clock = 9500;
    host.agentList[1].status = "blocked";
    await command(host, "jump_oldest_waiting");
    assert.deepEqual(host.runs.at(-1), ["pane.focus", { pane: "p7" }], "a6 waits again, since 9500");
    host.agentList.forEach((a) => (a.status = "idle"));
    const runs = host.runs.length;
    await command(host, "jump_oldest_waiting");
    assert.equal(host.runs.length, runs);
    assert.deepEqual(notices(host), [["No agent is waiting for you", undefined, "info"]]);
    host.agentList[1].status = "blocked";
    await command(host, "something_else");
    assert.deepEqual([host.runs.length, host.notes.length], [runs, 1], "another command does nothing");
  } finally {
    Date.now = now;
  }
});

test("the jump is in the palette and on ctrl-shift-a, as the side bar's own command", () => {
  const mod = JSON.parse(readFileSync(join(sideDir, "mod.json"), "utf8"));
  assert.deepEqual(mod.palette, [{ title: "Jump to the oldest waiting agent", command: "side-bar.jump_oldest_waiting", words: "agents blocked needs you waiting" }]);
  const keys = JSON.parse(readFileSync(join(appDir, "keys.json"), "utf8"));
  assert.equal(keys.global["ctrl-shift-a"], "side-bar.jump_oldest_waiting");
  const taken = Object.entries(keys).flatMap(([section, b]) => Object.keys(b).filter((k) => k === "ctrl-shift-a").map(() => section));
  assert.deepEqual(taken, ["global"]);
});

test("UI: the sort button opens the side bar's own sort menu, a copy that starts nothing and draws the two sorts", async () => {
  const { host, render, cx } = await sideBar({ host: agentsHost() });
  clickOf(byId(render(), "agents-head"))({}, cx);
  const click = fakeCx();
  clickOf(byId(render(), "ag-sort"))({}, click);
  assert.equal(click.stopped, 1, "the header does not fold");
  assert.deepEqual(host.overlays, [{ mod: "side-bar", kind: "popup", width: 200, height: 140, props: { sortMenu: true } }]);
  const menuHost = agentsHost();
  menuHost.propsValue = { sortMenu: true, overlay: "o1" };
  const menu = await sideBar({ host: menuHost });
  assert.deepEqual([menu.cx.timers, menuHost.commands, menuHost.reads], [[], [], []]);
  const drawnMenu = menu.render();
  clickOf(byId(drawnMenu, "sort-grouped"))({}, menu.cx);
  assert.deepEqual([menuHost.sharedValues["agents.sort"], menuHost.closed], ["grouped", ["o1"]]);
});

test("UI: in the narrow rail the agents fold to one cell with their most urgent mark and » widens the sidebar", async () => {
  const { host, render, cx } = await sideBar({ host: agentsHost() });
  host.tree = { id: "sidebar", size: { px: 44 } };
  assert.equal(markOf(byId(render(), "agents-head")), "blocked");
  clickOf(byId(render(), "agents-head"))({}, cx);
  assert.deepEqual(byId(render(), "ag-list").kids.map(idOf), ["ag-a6", "ag-a7", "ag-a1"]);
  clickOf(byId(render(), "collapse"))({}, cx);
  assert.deepEqual(host.runs.at(-1), ["layout.resize", { id: "sidebar", px: 268 }]);
});

test("the personal layout shows the side bar in the sidebar between workspace-chrome's blocks, in place of herdr's spaces and agents", () => {
  const layout = JSON.parse(readFileSync(join(appDir, "layouts/personal.json"), "utf8"));
  const sidebar = layout.children.find((c) => c.id === "sidebar");
  assert.deepEqual(sidebar.children.map((c) => c.content), [{ mod: "workspace-chrome" }, { mod: "side-bar" }, { mod: "workspace-chrome", props: { footer: true } }]);
  assert.deepEqual(sidebar.children[1].size, { weight: 1 });
  const mods = [];
  const walk = (n) => {
    if (n.content?.mod) mods.push(n.content.mod);
    (n.children ?? []).forEach(walk);
  };
  walk(layout);
  assert.deepEqual(mods.filter((m) => m === "spaces" || m === "agents"), []);
});

// ---- The figures of working agents ----

const FIGURE_SETTINGS = "/fake-home/side-bar/settings.json";
const AGENT_KEYS = { claude: 6, codex: 5, pi: 4, opencode: 6 };
const programOf = (key) => ({ ...prog(key, key, { agent: true }), tint: false });

// What a logo cell shows: a GIF's path, "loop:<properties>", "frames" or "icon:<path>".
function logoOf(row) {
  const cell = row.kids.find((k) => typeof k !== "string" && (k.with.w?.[0] === 22 || k.with.mr?.[0] === 8));
  const gif = all(cell, (e) => e.kind === "image" && e.with.path[0].startsWith("mods/side-bar/figures/"))[0];
  if (gif) return gif.with.path[0];
  if (all(cell, (e) => e.with.frames).length) return "frames";
  const loops = all(cell, (e) => e.calls.some((c) => c[0] === "loop")).flatMap((e) => e.calls.filter((c) => c[0] === "loop").map((c) => c[1]));
  if (loops.length) return `loop:${[...new Set(loops)].join(",")}`;
  return `icon:${all(cell, (e) => e.kind === "svg" || e.kind === "image")[0]?.with.path[0]}`;
}

async function withRandom(value, fn) {
  const random = Math.random;
  Math.random = typeof value === "function" ? value : () => value;
  try {
    return await fn();
  } finally {
    Math.random = random;
  }
}

test("UI: a working agent's row shows a figure in place of its logo, in the tree and in the agents list; a waiting, done or idle agent and any other program show their logo", async () => {
  const host = agentsHost();
  const { render, cx } = await sideBar({ host });
  clickOf(byId(render(), "agents-head"))({}, cx);
  const bar = render();
  assert.match(logoOf(byId(bar, "pane-p1")), /^(mods\/side-bar\/figures\/c-|loop:|frames)/, "Claude Code working in the tree");
  assert.match(logoOf(byId(bar, "ag-a1")), /^(mods\/side-bar\/figures\/c-|loop:|frames)/, "and in the agents list");
  assert.equal(logoOf(byId(bar, "ag-a1")), logoOf(byId(bar, "pane-p1")), "the same figure in both");
  assert.equal(logoOf(byId(bar, "ag-a6")), "icon:icons/claude.svg", "blocked");
  assert.equal(logoOf(byId(bar, "ag-a7")), "icon:icons/claude.svg", "done");
  for (const status of ["idle", "done", "blocked", null]) {
    host.paneList[0].status = status;
    assert.equal(logoOf(byId(render(), "pane-p1")), "icon:icons/claude.svg", String(status));
  }
  host.paneList[0].status = "working";
  host.paneList[0].program = prog("gemini", "Gemini", { agent: true, tint: false });
  assert.equal(logoOf(byId(render(), "pane-p1")), "icon:icons/gemini.svg", "an agent without figures");
  host.paneList[1] = { ...host.paneList[1], status: "working", program: NVIM };
  assert.equal(logoOf(byId(render(), "pane-p2")), "icon:icons/nvim.svg", "no agent");
});

test("UI: the figures: 21 across Claude Code, Codex, Pi and OpenCode, as GIFs that are in the mod's figures folder (one a theme where it needs one, picked by the theme's darkness), loop() or frames()", async () => {
  const files = new Set(readdirSync(join(sideDir, "figures")));
  const seen = new Set(), looks = new Set();
  for (const [key, n] of Object.entries(AGENT_KEYS)) {
    for (let i = 0; i < n; i++) {
      for (const dark of [true, false]) {
        const host = fakeHost();
        host.settingsValue = { dark };
        host.paneList[0].program = programOf(key);
        // In an object: a drawn element answers every property, then() too.
        const { row } = await withRandom((i + 0.5) / n, async () => ({ row: byId((await sideBar({ host })).render(), "pane-p1") }));
        const shown = logoOf(row);
        if (dark) looks.add(`${key}:${JSON.stringify(drawn(row))}`);
        seen.add(`${key}:${i}:${shown.replace(/-(dark|light)\.gif$/, ".gif")}`);
        if (shown.endsWith(".gif")) {
          assert.ok(files.has(shown.split("/").at(-1)), `${shown} is in figures/`);
          if (/-(dark|light)\.gif$/.test(shown)) assert.ok(shown.endsWith(dark ? "-dark.gif" : "-light.gif"), shown);
        }
      }
    }
  }
  const kinds = [...seen].map((s) => s.split(":").slice(2).join(":").replace(/^mods\/side-bar\/figures\/.*\.gif$/, "gif"));
  assert.equal(looks.size, 21, "21 figures, each drawn differently");
  assert.equal(seen.size, 21, [...seen].join("\n"));
  assert.deepEqual([kinds.filter((k) => k === "gif").length, kinds.filter((k) => k === "frames").length, kinds.filter((k) => k.startsWith("loop:")).length], [14, 1, 6]);
  assert.ok([...seen].some((x) => x.startsWith("opencode:") && x.endsWith(":loop:width,height,opacity")), "the O pulses: it grows, shrinks and fades");
  const used = new Set([...seen].map((s) => s.split("/").at(-1)));
  for (const f of files) if (f.endsWith(".gif")) assert.ok(used.has(f.replace(/-(dark|light)\.gif$/, ".gif")), `${f} is drawn`);
});

test("UI: Clawd's eyes in the look-around figure take the row's ground, raised on the focused pane's row", async () => {
  const host = fakeHost();
  const eyes = async (focused) => {
    host.paneList[0].focused = focused;
    const row = byId((await sideBar({ host })).render(), "pane-p1");
    return all(row, (e) => e.kind === "div" && e.with.bg && e.with.h?.[0] === 2 && e.with.w?.[0] === 2 && e.with.top?.[0] === 6).map((e) => e.with.bg[0]);
  };
  await withRandom(1.5 / 6, async () => {
    assert.deepEqual(await eyes(true), ["#raised", "#raised"]);
    assert.deepEqual(await eyes(false), ["#chrome", "#chrome"]);
  });
});

test("UI: an agent that starts working draws its figure at random; while it works the figures change every interval (20 s at first), never the same twice in a row; working again later draws anew", async () => {
  const now = Date.now;
  try {
    let clock = 100000;
    Date.now = () => clock;
    const { host, render, cx } = await withRandom(0, () => sideBar());
    const shown = () => logoOf(byId(render(), "pane-p1"));
    const first = await withRandom(0.99, shown);
    assert.equal(first, "mods/side-bar/figures/c-waddle.gif", "the last of Claude Code's six");
    const timer = cx.timers.find((t) => t.ms === 20000);
    assert.ok(timer, `a 20 s timer: ${cx.timers.map((t) => t.ms)}`);
    const tick = (at) => {
      clock = at;
      const tickCx = fakeCx();
      timer.fn(tickCx);
      return tickCx.notified;
    };
    assert.equal(await withRandom(0, () => tick(100000 + 9999)), 0, "under half an interval: no change, no render");
    assert.equal(shown(), first);
    const seen = [first];
    for (let i = 1; i <= 8; i++) {
      assert.equal(await withRandom(0.99, () => tick(100000 + 20000 * i)), 1, "one render a change");
      seen.push(shown());
    }
    seen.forEach((id, i) => i && assert.notEqual(id, seen[i - 1], `tick ${i}`));
    clock = 300000;
    host.paneList[0].status = "idle";
    render();
    host.paneList[0].status = "working";
    assert.equal(await withRandom(0, shown), "mods/side-bar/figures/c-hop-light.gif", "working again: a new draw, the first of the six here");
    assert.equal(await withRandom(0, () => tick(300000 + 9999)), 0, "the new draw's interval starts anew");
  } finally {
    Date.now = now;
  }
});

test("UI: the interval comes from side-bar/settings.json, hand-edited; without it 20 s; a file it cannot use is said once and 20 s hold; under herdr-app check it reads nothing and starts no timer", async () => {
  // Beside herdr's spaces mod's 250 ms and 15 s and its agents mod's 30 s.
  const timers = (cx) => cx.timers.map((t) => t.ms).filter((ms) => ![250, 15000, 30000].includes(ms));
  for (const [name, text, ms, said] of [
    ["missing", undefined, 20000, null],
    ["hand-edited", '{ "rotation": 45 }\n', 45000, null],
    ["empty object", "{}", 20000, null],
    ["not JSON", "{ rotation: 45 }", 20000, "not valid JSON"],
    ["no object", "[45]", 20000, "not a JSON object"],
    ["unknown key", '{ "rotation": 45, "speed": 2 }', 20000, 'unknown key "speed"'],
    ["no number", '{ "rotation": "45" }', 20000, '"rotation" is not a number of seconds, 1 or more'],
    ["under a second", '{ "rotation": 0.5 }', 20000, '"rotation" is not a number of seconds, 1 or more'],
    ["unreadable", new Error("read broke"), 20000, "cannot be read (read broke)"],
  ]) {
    const host = fakeHost();
    if (text !== undefined) host.files[FIGURE_SETTINGS] = text;
    const { cx } = await sideBar({ host });
    assert.deepEqual(timers(cx), [ms], name);
    const notes = host.notes.filter((n) => n.title === "Side bar: settings unusable");
    if (!said) assert.deepEqual(notes, [], name);
    else {
      assert.equal(notes.length, 1, name);
      assert.ok(notes[0].body.startsWith(`${FIGURE_SETTINGS}: ${said}`), `${name}: ${notes[0].body}`);
      assert.ok(notes[0].body.endsWith("the figures change every 20 s."), notes[0].body);
      assert.equal(notes[0].level, "error");
    }
    assert.deepEqual(host.writes ?? [], [], `${name}: never written`);
  }
  const host = fakeHost();
  host.checking = () => true;
  const { cx } = await sideBar({ host });
  assert.deepEqual([timers(cx), host.reads], [[], []]);
});
