// Tests for the herdr side bar (mods/side-bar/); README, "herdr app", says
// what they cover and how to run them.
//
// The mod imports "gpui-kit", "gpui-base" and "herdr", which only herdr
// provides.

import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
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
    files: {},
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

const BLOCKS = ["upstream", "tree"];

// What the side bar changes in herdr's spaces mod besides its marked blocks:
// a port applies these to herdr's new main.js.
const SIDE_LINES = [
  ["-", "// its first terminal is in now, only where unusual: branch, ahead/behind. Agent state lives in the agents list, not here. Click to"],
  ["+", "// its first terminal is in now, only where unusual: branch, ahead/behind. Under it its tabs and panes, the agents list at the bottom. Click to"],
  ["-", "import { View, div, svg } from \"gpui-kit\";"],
  ["+", "import { View, div, svg, image } from \"gpui-kit\";"],
  ["-", "import { spaces, machines, panes, run, openOverlay, exec, hc, theme, shared, setShared, watchFolder, window, layout } from \"herdr\";"],
  ["+", "import { spaces, machines, panes, run, openOverlay, exec, hc, theme, shared, setShared, watchFolder, window, layout, notify, readTextFile, appHome, checking, settings, home } from \"herdr\";"],
  ["+", "    compareWithHerdr(cx);"],
  ["+", "    startTree(this);"],
  ["-", "    const draw = (r) => (collapsed ? this.compact(r, t) : this.row(r, t));"],
  ["+", "    const draw = (r) => (collapsed ? this.compact(r, t) : withTabs(this, r, t, this.row(r, t)));"],
  ["-", "          .child(g ? this.gitTail(g, tree, w.name, t) : div().flex_1()),"],
  ["+", "          .child(g ? this.gitTail(g, tree, w.name, t) : div().flex_1())"],
  ["+", "          .children(spaceExtras(this, w, t)),"],
  ["+", "    this.panesNow = panes();"],
  ["-", "        .when(!collapsed, el => el.child(\"Spaces\"))"],
  ["+", "        .when(!collapsed, el => el.child(\"Spaces\").child(div().flex_1()).child(modeToggle(this, t)))"],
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
  Object.assign(host.files, files);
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
  assert.deepEqual(byId(bar, "pane-p1").kids.find((k) => k.kids?.[0]?.kind === "image").kids[0].with.path, ["icons/claude.svg"], "a picture icon as image()");
  clickOf(byId(render(), "space-mode"))({}, cx);
  assert.deepEqual(under(render(), "s1"), ["tab-t1", "pane-p1", "pane-p2", "tab-t2", "pane-p3"]);
  assert.deepEqual(under(render(), "s2"), ["tab-t3", "pane-p4", "pane-p5", "tab-t4", "pane-p6"]);
  assert.deepEqual(texts(byId(render(), "tab-t3")).slice(0, 1), ["nvim config"], "a named tab keeps its name");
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
  return [mine.render(), theirs.render()];
}

test("UI: in the narrow rail the spaces draw as herdr's spaces mod draws them", async () => {
  const [mine, theirs] = await bothDrawn({ id: "sidebar", size: { px: 44 } });
  assert.deepEqual(drawn(mine), drawn(theirs));
});

test("UI: wide, a space's row and the list draw as herdr's spaces mod draws them, but for the counts, badge, chevron, the tabs and panes, and the mode button", async () => {
  for (const detailed of [false, true]) {
    const [mine, theirs] = await bothDrawn(null, { detailed });
    assert.deepEqual(drawn(asHerdrs(mine)), drawn(theirs), detailed ? "detailed" : "compact");
    assert.notDeepEqual(drawn(mine), drawn(theirs));
  }
});
