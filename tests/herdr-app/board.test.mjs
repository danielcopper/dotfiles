// Tests for the mods here that work with the board: the board button
// (mods/board-button/), the tab bar (mods/board-tabs/), their place in
// layouts/personal.json, and the copies of the board layer's blocks that the
// leader, the button, focus-history and the tab bar each carry (README,
// "herdr app"). The board itself, the lasso mod, lives in its own repo,
// herdr-lasso; where a checkout of it can be read (HERDR_LASSO_DIR, by
// default ~/Repos/herdr-lasso), its layer block's code is compared too. Run
// with `mise run herdr-board-test`, or from the repo root with `node --test
// tests/herdr-app/board.test.mjs`.
//
// The mods import "gpui-kit", "gpui-base" and "herdr", which only herdr
// provides. A resolve/load hook hands node a stand-in for each that exports
// every name the importing mod asks for: View as an empty class, everything
// else as a function (with `.new` and any other member) that calls the fake
// host a test puts in globalThis.__boardHost, and throws when there is none.

import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { registerHooks } from "node:module";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import process from "node:process";
import { setImmediate } from "node:timers";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const modsDir = resolve(here, "../../herdr-app/.config/herdr-app/mods");
const buttonDir = join(modsDir, "board-button");
const tabsDir = join(modsDir, "board-tabs");
const lassoDir = resolve(process.env.HERDR_LASSO_DIR || join(homedir(), "Repos/herdr-lasso"));
const lassoLayer = join(lassoDir, "src/ui/layer.js");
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
        const h = globalThis.__boardHost?.[name];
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

// mise run herdr-board-test sets BOARD_TEST_PERMISSION; then node must run
// under its permission model, and this test fails rather than skips.
const underTask = Boolean(process.env.BOARD_TEST_PERMISSION);
test("under mise run herdr-board-test reads stay in the repo and nothing is written", { skip: !underTask && !process.permission && "node runs without --permission" }, () => {
  assert.ok(process.permission, "BOARD_TEST_PERMISSION is set but node runs without --permission");
  assert.equal(process.permission.has("fs.read", join(realHome, ".bashrc")), false);
  assert.equal(process.permission.has("fs.write", realHome), false);
  assert.equal(process.permission.has("fs.write", modsDir), false);
  assert.equal(process.permission.has("fs.read", join(buttonDir, "main.js")), true);
});

// An element that records its builder calls (`calls`, and the last
// arguments of each in `with`) and its children (`kids`); `when` and `map`
// run their function as herdr's do. The methods named in `lacks` it does
// not have.
function element(kind, lacks = []) {
  const el = { kind, with: {}, calls: [], kids: [] };
  const proxy = new Proxy(el, {
    get(target, p) {
      if (p in target) return target[p];
      if (lacks.includes(p)) return undefined;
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

// The fake herdr. spaces() is spaceList, layout() is `tree` (none by
// default), focused() is `focus`, and shared() reads `sharedValues`; a test
// may change each. readTextFile reads `files` (a text, null for none, or the
// Error reading it throws).
function fakeHost() {
  const host = {
    runs: [],
    notes: [],
    focus: { space: "s1", tab: "t1", pane: "p1", terminal: "t1" },
    focused: () => host.focus,
    spaceList: [{ id: "s1", name: "x", active: true, tabs: [{ id: "t1", name: "Board", active: true }] }],
    spaces: () => host.spaceList,
    files: {},
    readTextFile: async (path) => {
      const now = host.files[path];
      if (now instanceof Error) throw now;
      return now ?? null;
    },
    appHome: () => "/fake-home",
    checking: () => false,
    notify: (n) => host.notes.push(n),
    run: (name, args) => host.runs.push([name, args]),
    panes: () => [{ pane: "p1", mod: "lasso", tab: "t1" }],
    tree: null,
    layout: () => host.tree,
    sharedValues: {},
    shared: (key) => host.sharedValues[key] ?? null,
    settings: () => ({}),
    theme: () => ({}),
    "ScrollHandle.new": () => ({ scroll_to_item() {} }),
    div: () => element("div"),
    h_flex: () => element("h_flex"),
    v_flex: () => element("v_flex"),
    svg: (path) => element("svg").path(path),
  };
  return host;
}

async function settle() {
  for (let i = 0; i < 30; i++) await new Promise((r) => setImmediate(r));
}

// A fake cx: what init and a handler get.
function fakeCx() {
  const cx = { stopped: 0 };
  return Object.assign(cx, {
    spawn: (fn) => Promise.resolve().then(() => fn(cx)),
    notify: () => {},
    stop_propagation: () => {
      cx.stopped++;
    },
  });
}

// The elements from `el` down to the first element `pick` takes, or null.
function chainTo(el, pick) {
  if (!el || typeof el === "string") return null;
  if (pick(el)) return [el];
  for (const kid of el.kids) {
    const below = chainTo(kid, pick);
    if (below) return [el, ...below];
  }
  return null;
}
// The element with the id `id` under `el`, or null.
const byId = (el, id) => chainTo(el, (e) => e.with.id?.[0] === id)?.at(-1) ?? null;

// ---- The board layer (layouts/personal.json) ----

const findById = (node, id) => (node?.id === id ? node : (node?.children ?? []).map((c) => findById(c, id)).find(Boolean) ?? null);
const personalLayout = () => JSON.parse(readFileSync(resolve(modsDir, "../layouts/personal.json"), "utf8"));
// The personal layout as layout() gives it, its board layer showing
// `active` ("main": the tab's content, "board": the board).
const layerLayout = (active) => {
  const tree = personalLayout();
  findById(tree, "work-stack").active = active;
  return tree;
};
const SHOW_BOARD = [["layout.select", { stack: "work-stack", child: "board" }], ["lasso.focus", undefined]];
// The tab's content again, the keyboard back to the focused pane (the fake
// host's p1).
const SHOW_TAB = [["layout.select", { stack: "work-stack", child: "main" }], ["pane.focus", { pane: "p1" }]];

// ---- The copies of the board layer's blocks ----

// The text between a file's markers for `block` ("layer", "board").
const markedCopy = (file, block) => {
  const src = readFileSync(file, "utf8");
  const at = src.indexOf(`// ---- ${block}:`);
  return at < 0 ? null : src.slice(at, src.indexOf(`// ---- end ${block} ----`, at));
};
// A block's code: its lines without the comment lines, which each copy
// words for its own repo.
const codeOf = (block) => block?.split("\n").filter((line) => !line.trimStart().startsWith("//")).join("\n") ?? null;

test("the leader and the board button hold the same board layer block, focus-history and the tab bar its layer shape, the leader and the button the same toggle, the leader and focus-history the same place", () => {
  const history = join(modsDir, "focus-history/main.js");
  const tabs = join(tabsDir, "main.js");
  const files = [join(buttonDir, "main.js"), join(modsDir, "leader/main.js")];
  const layer = markedCopy(files[0], "layer");
  assert.ok(layer?.includes("function boardLayer(root) {") && layer.includes("function leaveLayer(options) {"), "the button has the layer block");
  for (const file of files.slice(1)) assert.equal(markedCopy(file, "layer"), layer, file);
  const shape = markedCopy(files[0], "layer shape");
  assert.ok(shape?.includes("function boardLayer(root) {") && !shape.includes("function showTab("), "the button's layer block has the layer shape");
  for (const file of [...files.slice(1), history, tabs]) assert.equal(markedCopy(file, "layer shape"), shape, file);
  assert.equal(markedCopy(history, "layer"), null, "focus-history has the layer shape alone");
  assert.equal(markedCopy(tabs, "layer"), null, "the tab bar has the layer shape alone");
  const toggle = markedCopy(files[0], "board");
  assert.ok(toggle?.includes("function toggleBoard() {") && toggle.includes("function openBoard() {"), "the button has the board block");
  assert.equal(markedCopy(files[1], "board"), toggle, "the leader's");
  const place = markedCopy(files[1], "place");
  assert.ok(place?.includes("function place(layer) {"), "the leader has the place block");
  assert.equal(markedCopy(history, "place"), place, "focus-history's");
});

const lassoReadable = (!process.permission || process.permission.has("fs.read", lassoLayer)) && existsSync(lassoLayer);
const lassoSkip = !lassoReadable && `no readable herdr-lasso checkout at ${lassoDir}`;
test("herdr-lasso's src/ui/layer.js holds the code of the board button's layer block and its layer shape", { skip: lassoSkip }, () => {
  const button = join(buttonDir, "main.js");
  for (const block of ["layer", "layer shape"]) {
    const code = codeOf(markedCopy(button, block));
    assert.ok(code?.includes("function boardLayer(root) {"), `the button's ${block} block`);
    assert.equal(codeOf(markedCopy(lassoLayer, block)), code, block);
  }
});

// ---- The board button (mods/board-button/) ----

const THEME = {
  chrome: "#chrome", border: "#border", muted: "#muted", foreground: "#fg", hover: "#hover", selected: "#selected",
  accent: "#accent", accent_foreground: "#onaccent",
};

// A board button on a fake host whose layout() is `tree()`; render() draws
// it as herdr does after a change, and press(button) presses it.
async function boardButton({ tree = () => null } = {}) {
  const { default: BoardButton } = await import(pathToFileURL(join(buttonDir, "main.js")).href);
  const host = fakeHost();
  host.layout = () => tree();
  host.theme = () => THEME;
  globalThis.__boardHost = host;
  const view = new BoardButton();
  const cx = fakeCx();
  view.init({}, cx);
  const render = () => view.render(cx);
  const press = (button = "left") => {
    const handler = byId(render(), "board-open").calls.find((c) => c[0] === "on_mouse_down" && c[1] === button)?.[2];
    assert.ok(handler, `a handler for a ${button} press`);
    handler({ button }, fakeCx());
  };
  return { host, view, cx, render, press };
}

test("UI: in a layout without a board layer a press on the board button shows the board's tab wherever it is, else opens one named Board", async () => {
  const { host, press } = await boardButton();
  host.panes = () => [];
  press();
  assert.deepEqual(host.runs.splice(0), [["tab.new", { name: "Board", mod: "lasso" }]]);
  host.panes = () => [{ pane: "p1", mod: "lasso", tab: "t1" }];
  press();
  assert.deepEqual(host.runs.splice(0), [["pane.focus", { pane: "p1" }]]);
  host.panes = () => [{ pane: "p2", tab: "t1", zoomed: true }, { pane: "p1", mod: "lasso", tab: "t1" }];
  press();
  assert.deepEqual(host.runs.splice(0), [["pane.zoom", { pane: "p2" }], ["pane.focus", { pane: "p1" }]]);
});

test("UI: the personal layout without a board layer says so on a press of the board button and opens no Board tab", async () => {
  const { host, press } = await boardButton();
  host.sharedValues.layout = "personal";
  host.panes = () => [];
  press();
  assert.deepEqual(host.runs, []);
  assert.deepEqual(host.notes.map((n) => [n.title, n.body, n.level]), [
    ["The personal layout has no board layer", "layouts/personal.json needs a stack with the shown tab and a board block whose props say layer", "error"],
  ]);
});

test("UI: a press of any mouse button on the board button shows the layer's board and gives it the keyboard, the next the tab's content with the keyboard back", async () => {
  let active = "main";
  const { host, press } = await boardButton({ tree: () => layerLayout(active) });
  for (const button of ["left", "right", "middle"]) {
    active = "main";
    press(button);
    assert.deepEqual(host.runs.splice(0), SHOW_BOARD, `${button}: no Board tab`);
    active = "board";
    press(button);
    assert.deepEqual(host.runs.splice(0), SHOW_TAB, button);
  }
  host.focus = { space: "s1", tab: "t1", pane: null, terminal: "t7" };
  press();
  assert.deepEqual(host.runs.splice(0), [SHOW_TAB[0], ["pane.focus", { terminal: "t7" }]], "a focused terminal outside a pane");
  host.focus = null;
  press();
  assert.deepEqual(host.runs.splice(0), [SHOW_TAB[0]], "without a focus, only the layer");
});

test("UI: the board layer is found by its shape: a stack with a board block whose props say layer and one of the shown tab, whatever their ids", async () => {
  let active = "b";
  const renamed = () => {
    const tree = layerLayout("main");
    const stack = findById(tree, "work-stack");
    stack.id = "s";
    stack.children[0].id = "t";
    stack.children[1].id = "b";
    stack.active = active;
    stack.children.reverse();
    return tree;
  };
  const { host, press } = await boardButton({ tree: renamed });
  press();
  assert.deepEqual(host.runs.splice(0), [["layout.select", { stack: "s", child: "t" }], ["pane.focus", { pane: "p1" }]]);
  active = "t";
  press();
  assert.deepEqual(host.runs.splice(0), [["layout.select", { stack: "s", child: "b" }], ["lasso.focus", undefined]]);
  for (const broken of [
    (stack) => (stack.children[0].content = { mod: "files", props: { layer: true } }),
    (stack) => (stack.children[0].content = { mod: "lasso" }),
    (stack) => (stack.children[0].content = { mod: "lasso", props: { layer: "yes" } }),
    (stack) => (stack.children[1].content = { mod: "pane" }),
    (stack) => (stack.type = "row"),
  ]) {
    const { host: other, press: pressOther } = await boardButton({ tree: () => {
      const tree = renamed();
      broken(findById(tree, "s"));
      return tree;
    } });
    other.panes = () => [];
    pressOther();
    assert.deepEqual(other.runs, [["tab.new", { name: "Board", mod: "lasso" }]], `no layer: ${broken}`);
  }
});

test("UI: a failed switch of the board layer says which stack and child; a failed hand-over of the keyboard says so apart", async () => {
  let active = "main";
  let failing = "layout.select";
  const { host, press } = await boardButton({ tree: () => layerLayout(active) });
  const run = host.run;
  host.run = (name, args) => {
    if (name === failing) throw new Error(`${name} broke`);
    run(name, args);
  };
  press();
  active = "board";
  press();
  failing = "lasso.focus";
  active = "main";
  press();
  failing = "pane.focus";
  active = "board";
  press();
  host.focus = { space: "s1", tab: "t1", pane: null, terminal: "t7" };
  press();
  assert.deepEqual(host.notes.map((n) => [n.title, n.body, n.level]), [
    ['Could not show "board" in "work-stack"', "layout.select broke", "error"],
    ['Could not show "main" in "work-stack"', "layout.select broke", "error"],
    ["Could not give the board the keyboard", "lasso.focus broke", "error"],
    ["Could not give pane p1 the keyboard", "pane.focus broke", "error"],
    ["Could not give terminal t7 the keyboard", "pane.focus broke", "error"],
  ]);
  assert.deepEqual(host.runs, [SHOW_BOARD[0], SHOW_TAB[0], SHOW_TAB[0]], "the switches that did not fail");
});

test("UI: a press on the board button whose switch throws says so", async () => {
  const { host, press } = await boardButton();
  host.panes = () => {
    throw new Error("panes broke");
  };
  press("right");
  assert.deepEqual(host.notes.map((n) => [n.title, n.body, n.level]), [["Board button failed", "panes broke", "error"]]);
});

test("UI: the board button is on the accent while the board layer shows the board, as the tab row then marks no tab, and plain otherwise", async () => {
  let tree = () => layerLayout("main");
  const { render } = await boardButton({ tree: () => tree() });
  const look = () => {
    const el = byId(render(), "board-open");
    return [el.with.bg?.[0] ?? null, el.with.text_color[0]];
  };
  const hovered = () => {
    const style = { with: {} };
    const proxy = { bg: (c) => ((style.with.bg = c), proxy), text_color: (c) => ((style.with.text_color = c), proxy) };
    byId(render(), "board-open").with.hover[0](proxy);
    return style.with;
  };
  assert.deepEqual(look(), [null, "#muted"], "the tab's content shows");
  assert.deepEqual(hovered(), { bg: "#hover", text_color: "#fg" }, "hovered while the tab's content shows");
  tree = () => layerLayout("board");
  assert.deepEqual(look(), ["#accent", "#onaccent"], "the board shows");
  assert.deepEqual(hovered(), {}, "hovered while the board shows: it stays on the accent");
  tree = () => null;
  assert.deepEqual(look(), [null, "#muted"], "a layout without the layer");
});

test("UI: the board button is an icon, named Board for the pointer and screen readers, that switches on the press of any mouse button and starts no window drag", async () => {
  const { host, render } = await boardButton();
  host.panes = () => [];
  const el = byId(render(), "board-open");
  assert.deepEqual([el.with.tooltip, el.with.accessibility_label], [["Board"], ["Board"]]);
  const presses = el.calls.filter((c) => c[0] === "on_mouse_down");
  assert.deepEqual(presses.map((c) => c[1]), ["left", "right", "middle"]);
  for (const [, button, handler] of presses) {
    let stopped = 0;
    handler({ button }, { stop_propagation: () => stopped++ });
    assert.equal(stopped, 1, `a ${button} press starts no window drag`);
  }
  assert.equal(host.runs.length, 3, "each press switches");
  assert.equal(el.with.on_click, undefined, "the release does not switch back");
  assert.deepEqual(el.kids.map((k) => k.with.path?.[0]), ["mods/board-button/board.svg"]);
  assert.match(readFileSync(join(buttonDir, "board.svg"), "utf8"), /^<svg [^>]*stroke="currentColor"/, "tinted with the text color");
});

test("the personal layout puts the board button left of the tabs, in a row as high as the tab bar", () => {
  const layout = personalLayout();
  const row = findById(layout, "tab-row");
  assert.ok(row, "a tab-row");
  assert.deepEqual([row.type, row.size, row.resizable], ["row", { px: 42 }, false]);
  assert.deepEqual(row.children.map((c) => [c.id, c.content?.mod, c.size, c.window_drag]), [
    ["board-button", "board-button", { px: 36 }, true],
    ["tabs", "board-tabs", { weight: 1 }, true],
  ], "both move the window, as the tab bar did");
  assert.equal(findById(layout, "work").children[0], row, "first in the work column");
});

test("the personal layout's work area is the board layer: a stack of the shown tab's content, shown first, and the board as the layer's copy", () => {
  const layout = personalLayout();
  const body = findById(layout, "work-body");
  const stack = body.children[0];
  assert.equal(stack.type, "stack", "where the tab's content was");
  const [tab, boardBlock] = stack.children;
  assert.equal(stack.active, tab.id, "the tab's content shows first");
  assert.deepEqual([tab.type, tab.content.tab, boardBlock.type, boardBlock.content], ["block", "active", "block", { mod: "lasso", props: { layer: true } }]);
  assert.equal(stack.children.length, 2);
});

// ---- The tab bar (mods/board-tabs/) ----

const tabsBase = join(tabsDir, "upstream/main.js");
// The two files the tab bar compares at start: herdr's tabs mod and its base.
const SHIPPED_TABS = "/fake-home/mods/tabs/main.js";
const TABS_BASE = "/fake-home/mods/board-tabs/upstream/main.js";
const TABS_THEME = { ...THEME, raised: "#raised", dim: "#dim", working: "#working", blocked: "#blocked", done: "#done" };
// The tab bar's module, fresh as at the next start: herdr runs module code
// once per source version, shared by every copy.
let tabsImports = 0;
const tabsModule = async (file = join(tabsDir, "main.js")) => (await import(`${pathToFileURL(file).href}?start=${++tabsImports}`)).default;

// A fake host on which herdr's tabs mod is the tab bar's base.
function tabsHost() {
  const host = fakeHost();
  const base = readFileSync(tabsBase, "utf8");
  host.files = { [SHIPPED_TABS]: base, [TABS_BASE]: base };
  return host;
}

// A tab bar of `Tabs` on `host`, whose layout() is `tree()` and whose shown
// space has the tabs t1 and t2, t2 the shown one; render() draws it.
async function tabBar({ Tabs, tree = () => null, host = tabsHost() } = {}) {
  Tabs ??= await tabsModule();
  host.layout = () => tree();
  host.theme = () => TABS_THEME;
  host.window = () => null;
  host.image = (path) => element("image").path(path);
  host.panes = () => [];
  host.spaceList = [{ id: "s1", name: "x", active: true, tabs: [{ id: "t1", name: "one", named: true, active: false }, { id: "t2", name: "two", named: true, active: true }] }];
  globalThis.__boardHost = host;
  const view = new Tabs();
  const cx = fakeCx();
  view.init({}, cx);
  await settle();
  return { host, view, render: () => view.render(cx) };
}

// A drawing as data: each element's kind, calls (a function as "fn", a
// scroll handle as "scroll") and children.
const drawn = (el) => (typeof el === "string" ? el : {
  kind: el.kind,
  calls: el.calls.map(([name, ...args]) => [name, ...args.map((a) => (typeof a === "function" ? "fn" : a?.scroll_to_item ? "scroll" : a))]),
  kids: el.kids.map(drawn),
});

// How the tab bar draws a tab: its border, background and text colour, and
// whether it has a close button.
const tabLook = (bar, id) => {
  const el = byId(bar, `tab-${id}`);
  return [el.with.border_color[0], el.with.bg[0], el.with.text_color[0], Boolean(byId(el, `close-${id}`))];
};
const MARKED = ["#border", "#raised", "#fg", true];
const PLAIN = ["#chrome", "#chrome", "#muted", false];

test("UI: the tab bar marks no tab as the shown one while the board layer shows the board, and marks it again when the tab's content shows", async () => {
  let active = "main";
  const { render } = await tabBar({ tree: () => layerLayout(active) });
  const looks = () => [tabLook(render(), "t1"), tabLook(render(), "t2")];
  assert.deepEqual(looks(), [PLAIN, MARKED], "the tab's content shows");
  active = "board";
  assert.deepEqual(looks(), [PLAIN, PLAIN], "the board shows");
  active = "main";
  assert.deepEqual(looks(), [PLAIN, MARKED], "the tab's content again");
});

test("UI: the tab bar draws as herdr's tabs mod does in a layout without a board layer and while the layer shows the tab's content", async () => {
  const herdrs = await tabsModule(tabsBase);
  const withoutLayer = () => {
    const tree = layerLayout("main");
    const stack = findById(tree, "work-stack");
    stack.children = stack.children.filter((c) => c.id !== "board");
    return tree;
  };
  for (const [name, tree] of [["no layout", () => null], ["no board layer", withoutLayer], ["the tab's content", () => layerLayout("main")]]) {
    const copy = await tabBar({ tree });
    const theirs = await tabBar({ Tabs: herdrs, tree });
    assert.deepEqual(drawn(copy.render()), drawn(theirs.render()), name);
  }
  const copy = await tabBar({ tree: () => layerLayout("board") });
  const theirs = await tabBar({ Tabs: herdrs, tree: () => layerLayout("board") });
  assert.notDeepEqual(drawn(copy.render()), drawn(theirs.render()), "the board shows");
});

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

// What the tab bar changes in herdr's tabs mod besides its marked blocks
// (upstream, layer shape): a port applies these to herdr's new main.js.
const BOARD_LINES = [
  ["-", 'import { spaces, panes, run, openOverlay, theme, window, shared, layout, settings } from "herdr";'],
  ["+", 'import { appHome, checking, notify, readTextFile, spaces, panes, run, openOverlay, theme, window, shared, layout, settings } from "herdr";'],
  ["-", "  init() {"],
  ["+", "  init(_props, cx) {"],
  ["+", "    compareWithHerdr(cx);"],
  ["+", "    const boardShown = Boolean(boardLayer(layout())?.shown);"],
  ["+", "      const marked = c.active && !boardShown;"],
  ["-", "        .border(1).border_color(c.active ? t.border : t.chrome).bg(c.active ? t.raised : t.chrome).text_color(c.active ? t.foreground : t.muted)"],
  ["+", "        .border(1).border_color(marked ? t.border : t.chrome).bg(marked ? t.raised : t.chrome).text_color(marked ? t.foreground : t.muted)"],
  ["-", "        .when(c.active, el => el.child(div().id(`close-${c.id}`).text_color(t.dim).on_mouse_down(\"left\", stop).on_click((_e, cx) => { cx.stop_propagation(); run(\"tab.close\", { id: c.id }); }).child(svg(\"mods/pane/close.svg\").size(12))));"],
  ["+", "        .when(marked, el => el.child(div().id(`close-${c.id}`).text_color(t.dim).on_mouse_down(\"left\", stop).on_click((_e, cx) => { cx.stop_propagation(); run(\"tab.close\", { id: c.id }); }).child(svg(\"mods/pane/close.svg\").size(12))));"],
];

test("the tab bar is herdr's tabs mod as upstream/main.js holds it, with the board lines and its two marked blocks alone, and its mod.json names herdr's tabs mod and a version as what it is cloned from", () => {
  const copy = readFileSync(join(tabsDir, "main.js"), "utf8");
  const blocks = ["upstream", "layer shape"].map((name) => markedCopy(join(tabsDir, "main.js"), name));
  assert.ok(blocks.every(Boolean), "the upstream and layer shape blocks");
  const rest = blocks.reduce((text, block) => text.replace(`${block}// ---- end ${block.match(/^\/\/ ---- ([^:]+):/)[1]} ----\n\n`, ""), copy);
  assert.equal(rest.match(/^\/\/ ---- /gm), null, "no other marked block");
  assert.deepEqual(lineDiff(readFileSync(tabsBase, "utf8").split("\n"), rest.split("\n")), BOARD_LINES);
  const { name, version } = JSON.parse(readFileSync(join(tabsDir, "mod.json"), "utf8")).cloned_from;
  assert.equal(name, "tabs");
  assert.ok(typeof version === "string" && version.trim() !== "", `a version: ${version}`);
});

const UPSTREAM_NOTICE = [["herdr hat seinen Tab-Mod geändert", "Die eigene Kopie (mods/board-tabs) nachziehen: README, „herdr app“.", "warning"]];
const notices = (host) => host.notes.map((n) => [n.title, n.body, n.level]);

// console.warn's lines while `fn` runs.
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

test("UI: at start the tab bar says in German when herdr's tabs mod is no longer its base, once a start, and nothing while it is", async () => {
  const base = readFileSync(tabsBase, "utf8");
  const host = tabsHost();
  await tabBar({ host });
  assert.deepEqual(host.notes, [], "herdr's is the base");
  const Tabs = await tabsModule();
  const changed = fakeHost();
  changed.files = { [SHIPPED_TABS]: `${base}// herdr's next version\n`, [TABS_BASE]: base };
  await tabBar({ Tabs, host: changed });
  assert.deepEqual(notices(changed), UPSTREAM_NOTICE, "herdr's changed");
  await tabBar({ Tabs, host: changed });
  assert.deepEqual(notices(changed), UPSTREAM_NOTICE, "a second window of the same start");
  const next = fakeHost();
  next.files = changed.files;
  await tabBar({ host: next });
  assert.deepEqual(notices(next), UPSTREAM_NOTICE, "the next start");
});

const SHIPPED_MISSING = ["herdr hat keinen Tab-Mod mehr unter mods/tabs", "Die eigene Kopie (mods/board-tabs) prüfen: README, „herdr app“.", "warning"];
const BASE_MISSING = ["Der eigenen Kopie (mods/board-tabs) fehlt ihre Basis", "Ohne upstream/main.js vergleicht sie herdrs Tab-Mod nicht: README, „herdr app“.", "warning"];

test("UI: at start the tab bar says in German when herdr's tabs mod or its own base is missing, and writes no warning to the log", async () => {
  const base = readFileSync(tabsBase, "utf8");
  for (const [name, files, said] of [
    ["herdr's missing", { [TABS_BASE]: base }, [SHIPPED_MISSING]],
    ["the base missing", { [SHIPPED_TABS]: `${base}// next\n` }, [BASE_MISSING]],
    ["both missing", {}, [SHIPPED_MISSING, BASE_MISSING]],
  ]) {
    const host = fakeHost();
    host.files = files;
    const lines = await warnLines(() => tabBar({ host }));
    assert.deepEqual([lines, notices(host)], [[], said], name);
  }
});

test("UI: a read the tab bar's comparison with herdr's tabs mod cannot make says so in herdr's log as a warning and shows no notice for it", async () => {
  const base = readFileSync(tabsBase, "utf8");
  for (const [name, files, fails, line, said] of [
    ["herdr's failed", { [TABS_BASE]: base }, SHIPPED_TABS, "board-tabs: cannot compare with herdr's tabs mod: tabs/main.js: read broke", []],
    ["the base failed", { [SHIPPED_TABS]: `${base}// next\n` }, TABS_BASE, "board-tabs: cannot compare with herdr's tabs mod: board-tabs/upstream/main.js: read broke", []],
    ["herdr's failed, the base missing", {}, SHIPPED_TABS, "board-tabs: cannot compare with herdr's tabs mod: tabs/main.js: read broke", [BASE_MISSING]],
  ]) {
    const host = fakeHost();
    host.files = files;
    const read = host.readTextFile;
    host.readTextFile = async (path) => {
      if (path === fails) throw new Error("read broke");
      return read(path);
    };
    const lines = await warnLines(() => tabBar({ host }));
    assert.deepEqual([lines, notices(host)], [[line], said], name);
  }
});

test("UI: under herdr-app check the tab bar compares nothing", async () => {
  const host = fakeHost();
  const reads = [];
  host.readTextFile = async (path) => (reads.push(path), null);
  host.checking = () => true;
  const lines = await warnLines(() => tabBar({ host }));
  assert.deepEqual([reads, lines, host.notes], [[], [], []]);
});
