// Tests for the herdr tab bar (mods/tab-bar/), the copies of the board
// layer's blocks and of the compare block, and the recent-spaces popup's
// lines of the tab bar; README, "herdr app", says what they cover and how
// to run them.

import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import process from "node:process";
import { setImmediate } from "node:timers";
import { fileURLToPath, pathToFileURL } from "node:url";
import { element, installHerdr, lineDiff, markedCopy, runsNotIn, sized, unsizedScrolls } from "./herdr-stub.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const modsDir = resolve(here, "../../herdr-app/.config/herdr-app/mods");
const tabsDir = join(modsDir, "tab-bar");
const lassoSet = Boolean(process.env.HERDR_LASSO_DIR);
const lassoDir = resolve(process.env.HERDR_LASSO_DIR || join(homedir(), "Repos/herdr-mods"));
const lassoLayer = join(lassoDir, "src/lasso/ui/layer.js");
// Asked outside node: under --permission node may not look at a path it was not granted.
const lassoCheck = spawnSync("test", ["-d", lassoDir]);
if (lassoCheck.error || ![0, 1].includes(lassoCheck.status)) {
  throw new Error(`cannot check ${lassoDir}: ${lassoCheck.error?.message ?? `test exited ${lassoCheck.status}`}`);
}
const lassoThere = lassoCheck.status === 0;
const realHome = process.env.HOME;
installHerdr("__boardHost");

// mise run herdr-tab-bar-test sets TAB_BAR_TEST_PERMISSION; then node must run
// under its permission model, and this test fails rather than skips.
const underTask = Boolean(process.env.TAB_BAR_TEST_PERMISSION);
test("under mise run herdr-tab-bar-test reads stay in the repo and the herdr-mods checkout and nothing is written", { skip: !underTask && !process.permission && "node runs without --permission" }, () => {
  assert.ok(process.permission, "TAB_BAR_TEST_PERMISSION is set but node runs without --permission");
  assert.equal(process.permission.has("fs.read", join(realHome, ".bashrc")), false);
  assert.equal(process.permission.has("fs.read", join(dirname(lassoDir), "not-herdr-mods")), false);
  if (lassoThere) assert.equal(process.permission.has("fs.read", lassoLayer), true, lassoLayer);
  assert.equal(process.permission.has("fs.write", realHome), false);
  assert.equal(process.permission.has("fs.write", modsDir), false);
  assert.equal(process.permission.has("fs.read", join(tabsDir, "main.js")), true);
});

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
    // Rejects a stale `expected` as herdr's does.
    writes: [],
    writeTextFile: async (path, text, expected) => {
      host.writes.push({ path, text, expected });
      if ((host.files[path] ?? null) !== expected) throw new Error("The file changed outside Herdr.");
      host.files[path] = text;
      return null;
    },
    // sh -c <script> <name> <args...>: the mods folder's mods with a mod.json,
    // or the args that are files, from `files`.
    execs: [],
    exec: async (command, args) => {
      host.execs.push([command, ...args]);
      assert.deepEqual([command, args[0], args[2]], ["sh", "-c", "tab-bar"]);
      const listed = args[1].includes("basename")
        ? Object.keys(host.files).map((p) => p.match(/^\/fake-home\/mods\/([^/]+)\/mod\.json$/)?.[1]).filter(Boolean)
        : args.slice(3).filter((p) => typeof host.files[p] === "string");
      return { code: 0, stdout: listed.map((l) => `${l}\n`).join(""), stderr: "" };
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
    setShared: (key, value) => {
      host.sharedValues[key] = value;
    },
    propsValue: {},
    props: () => host.propsValue,
    overlays: [],
    openOverlay: (spec) => (host.overlays.push(spec), `overlay-${host.overlays.length}`),
    closed: [],
    closeOverlay: (id) => host.closed.push(id),
    settings: () => ({ zoom: 1 }),
    optionsValue: {},
    layoutOptions: () => host.optionsValue,
    theme: () => ({}),
    "ScrollHandle.new": () => ({ scroll_to_item() {} }),
    "Button.new": (id) => element("button").id(id),
    "Scrollbar.horizontal": (id) => element("scrollbar").of(id),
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

function fakeCx() {
  const cx = { stopped: 0, notified: 0 };
  return Object.assign(cx, {
    spawn: (fn) => Promise.resolve().then(() => fn(cx)),
    notify: () => {
      cx.notified++;
    },
    stop_propagation: () => {
      cx.stopped++;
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

// ---- The board layer (layouts/personal.json) ----

const findById = (node, id) => (node?.id === id ? node : (node?.children ?? []).map((c) => findById(c, id)).find(Boolean) ?? null);
const personalLayout = () => JSON.parse(readFileSync(resolve(modsDir, "../layouts/personal.json"), "utf8"));
// `active`: "main" shows the tab's content, "board" the board.
const layerLayout = (active) => {
  const tree = personalLayout();
  findById(tree, "work-stack").active = active;
  return tree;
};
const SHOW_BOARD = [["layout.select", { stack: "work-stack", child: "board" }], ["lasso.focus", undefined]];
// The tab's content again, the keyboard back to the focused pane (the fake
// host's p1).
const SHOW_TAB = [["layout.select", { stack: "work-stack", child: "main" }], ["pane.focus", { pane: "p1" }]];

// ---- The copies of the board layer's blocks and of the compare block ----

// Comment lines left out: each repo words its copy's comments for itself.
const codeOf = (block) => block?.split("\n").filter((line) => !line.trimStart().startsWith("//")).join("\n") ?? null;

test("the leader, the tab bar and focus-history hold the same board layer block, the leader and the tab bar the same board toggle, the leader and focus-history the same place", () => {
  const history = join(modsDir, "focus-history/main.js");
  const files = [join(tabsDir, "main.js"), join(modsDir, "leader/main.js"), history];
  const layer = markedCopy(files[0], "layer");
  assert.ok(layer?.includes("function boardLayer(root) {") && layer.includes("function leaveLayer(options) {"), "the tab bar has the layer block");
  for (const file of files.slice(1)) assert.equal(markedCopy(file, "layer"), layer, file);
  const shape = markedCopy(files[0], "layer shape");
  assert.ok(shape?.includes("function boardLayer(root) {") && !shape.includes("function showTab("), "the tab bar's layer block has the layer shape");
  const toggle = markedCopy(files[0], "board");
  assert.ok(toggle?.includes("function toggleBoard() {") && toggle.includes("function openBoard() {"), "the tab bar has the board block");
  assert.equal(markedCopy(files[1], "board"), toggle, "the leader's");
  const place = markedCopy(files[1], "place");
  assert.ok(place?.includes("function place(layer) {"), "the leader has the place block");
  assert.equal(markedCopy(history, "place"), place, "focus-history's");
});

const lassoSkip = !lassoSet && !lassoThere && `no herdr-mods checkout at ${lassoDir}`;
test("herdr-mods' src/lasso/ui/layer.js holds the code of the tab bar's layer block and its layer shape", { skip: lassoSkip }, () => {
  assert.ok(lassoThere, `HERDR_LASSO_DIR: no directory at ${lassoDir}`);
  assert.ok(!process.permission || process.permission.has("fs.read", lassoLayer), `not readable under --permission: ${lassoLayer}`);
  assert.ok(existsSync(lassoLayer), `the herdr-mods checkout has no ${lassoLayer}`);
  const bar = join(tabsDir, "main.js");
  for (const block of ["layer", "layer shape"]) {
    const code = codeOf(markedCopy(bar, block));
    assert.ok(code?.includes("function boardLayer(root) {"), `the tab bar's ${block} block`);
    assert.equal(codeOf(markedCopy(lassoLayer, block)), code, block);
  }
});

test("the tab bar, the side bar, the status bar, upstream-watch and the pane header hold the same compare block", () => {
  const compare = markedCopy(join(tabsDir, "main.js"), "compare");
  assert.ok(compare?.includes("async function compareWithHerdr({ by, name, shipped, base, ours, say = (notice) => notify(notice) }) {"), "the tab bar has the compare block");
  assert.ok(compare.startsWith("// ---- compare: the same in tab-bar/main.js, side-bar/main.js, status-bar/main.js, upstream-watch/main.js and pane-header/main.js ----\n"), "its head names the five");
  for (const mod of ["side-bar", "status-bar", "upstream-watch", "pane-header"]) assert.equal(markedCopy(join(modsDir, `${mod}/main.js`), "compare"), compare, mod);
});

test("the recent-spaces popup's tabs block holds lines of the tab bar word for word", () => {
  const copy = markedCopy(join(modsDir, "recent-spaces/main.js"), "tabs");
  for (const need of ["const clean = ", "function label(tab, lead) {", "const lead = panes()"]) assert.ok(copy?.includes(need), need);
  assert.deepEqual(runsNotIn(copy, readFileSync(join(tabsDir, "main.js"), "utf8"), ["function tabLabel(c) {"]), []);
});

// ---- The board button (mods/tab-bar/) ----

const THEME = {
  chrome: "#chrome", border: "#border", muted: "#muted", foreground: "#fg", hover: "#hover", selected: "#selected",
  accent: "#accent", accent_foreground: "#onaccent",
};

// The tab bar, with the panes the board button tests start from. `click`
// presses a mouse button on the board button and releases it there.
async function boardButton({ tree = () => null } = {}) {
  const { host, view, render } = await tabBar({ tree });
  host.panes = () => [{ pane: "p1", mod: "lasso", tab: "t1" }];
  const handlers = (button = "left") => {
    const el = byId(render(), "board-open");
    const down = handlerOf(el, "on_mouse_down", button), up = handlerOf(el, "on_mouse_up", button);
    assert.ok(down && up, `handlers for a ${button} press and its release`);
    return { down, up };
  };
  const event = (button) => ({ button, click_count: 1, position: { x: 5, y: 5 } });
  const click = (button = "left", { down, up } = handlers(button)) => {
    down(event(button), fakeCx());
    up(event(button), fakeCx());
  };
  return { host, view, render, click, handlers, event };
}

test("UI: in a layout without a board layer a click on the board button shows the board's tab wherever it is, else opens one named Board", async () => {
  const { host, click } = await boardButton();
  host.panes = () => [];
  click();
  assert.deepEqual(host.runs.splice(0), [["tab.new", { name: "Board", mod: "lasso" }]]);
  host.panes = () => [{ pane: "p1", mod: "lasso", tab: "t1" }];
  click();
  assert.deepEqual(host.runs.splice(0), [["pane.focus", { pane: "p1" }]]);
  host.panes = () => [{ pane: "p2", tab: "t1", zoomed: true }, { pane: "p1", mod: "lasso", tab: "t1" }];
  click();
  assert.deepEqual(host.runs.splice(0), [["pane.zoom", { pane: "p2" }], ["pane.focus", { pane: "p1" }]]);
});

test("UI: the personal layout without a board layer says so on a click on the board button and opens no Board tab", async () => {
  const { host, click } = await boardButton();
  host.sharedValues.layout = "personal";
  host.panes = () => [];
  click();
  assert.deepEqual(host.runs, []);
  assert.deepEqual(host.notes.map((n) => [n.title, n.body, n.level]), [
    ["The personal layout has no board layer", "layouts/personal.json needs a stack with the shown tab and a board block whose props say layer", "error"],
  ]);
});

test("UI: a click of any mouse button on the board button shows the layer's board once and gives it the keyboard, the next the tab's content with the keyboard back; the press alone switches nothing", async () => {
  let active = "main";
  const { host, click, handlers, event } = await boardButton({ tree: () => layerLayout(active) });
  for (const button of ["left", "right", "middle"]) {
    active = "main";
    const { down, up } = handlers(button);
    down(event(button), fakeCx());
    assert.deepEqual(host.runs, [], `${button}: the press`);
    up(event(button), fakeCx());
    assert.deepEqual(host.runs.splice(0), SHOW_BOARD, `${button}: no Board tab`);
    active = "board";
    click(button);
    assert.deepEqual(host.runs.splice(0), SHOW_TAB, button);
  }
  host.focus = { space: "s1", tab: "t1", pane: null, terminal: "t7" };
  click();
  assert.deepEqual(host.runs.splice(0), [SHOW_TAB[0], ["pane.focus", { terminal: "t7" }]], "a focused terminal outside a pane");
  host.focus = null;
  click();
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
  const { host, click } = await boardButton({ tree: renamed });
  click();
  assert.deepEqual(host.runs.splice(0), [["layout.select", { stack: "s", child: "t" }], ["pane.focus", { pane: "p1" }]]);
  active = "t";
  click();
  assert.deepEqual(host.runs.splice(0), [["layout.select", { stack: "s", child: "b" }], ["lasso.focus", undefined]]);
  for (const broken of [
    (stack) => (stack.children[0].content = { mod: "files", props: { layer: true } }),
    (stack) => (stack.children[0].content = { mod: "lasso" }),
    (stack) => (stack.children[0].content = { mod: "lasso", props: { layer: "yes" } }),
    (stack) => (stack.children[1].content = { mod: "pane" }),
    (stack) => (stack.type = "row"),
  ]) {
    const { host: other, click: clickOther } = await boardButton({ tree: () => {
      const tree = renamed();
      broken(findById(tree, "s"));
      return tree;
    } });
    other.panes = () => [];
    clickOther();
    assert.deepEqual(other.runs, [["tab.new", { name: "Board", mod: "lasso" }]], `no layer: ${broken}`);
  }
});

test("UI: a switch of the board layer that run() throws for says which stack and child; a hand-over of the keyboard that throws says so apart", async () => {
  let active = "main";
  let failing = "layout.select";
  const { host, click } = await boardButton({ tree: () => layerLayout(active) });
  const run = host.run;
  host.run = (name, args) => {
    if (name === failing) throw new Error(`${name} broke`);
    run(name, args);
  };
  click();
  active = "board";
  click();
  failing = "lasso.focus";
  active = "main";
  click();
  failing = "pane.focus";
  active = "board";
  click();
  host.focus = { space: "s1", tab: "t1", pane: null, terminal: "t7" };
  click();
  assert.deepEqual(host.notes.map((n) => [n.title, n.body, n.level]), [
    ['Could not show "board" in "work-stack"', "layout.select broke", "error"],
    ['Could not show "main" in "work-stack"', "layout.select broke", "error"],
    ["Could not give the board the keyboard", "lasso.focus broke", "error"],
    ["Could not give pane p1 the keyboard", "pane.focus broke", "error"],
    ["Could not give terminal t7 the keyboard", "pane.focus broke", "error"],
  ]);
  assert.deepEqual(host.runs, [SHOW_BOARD[0], SHOW_TAB[0], SHOW_TAB[0]], "the switches that did not fail");
});

test("UI: a click on the board button whose switch throws says so", async () => {
  const { host, click, handlers } = await boardButton();
  const right = handlers("right");
  host.panes = () => {
    throw new Error("panes broke");
  };
  click("right", right);
  assert.deepEqual(host.notes.map((n) => [n.title, n.body, n.level]), [["Lasso button failed", "panes broke", "error"]]);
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

test("UI: the board button shows its icon and Board beside it, named Board for the pointer and screen readers, takes the press and release of any mouse button, and its press starts no window drag", async () => {
  const { host, render } = await boardButton();
  host.panes = () => [];
  const el = byId(render(), "board-open");
  assert.deepEqual([el.with.tooltip, el.with.accessibility_label], [["Lasso"], ["Lasso"]]);
  const presses = el.calls.filter((c) => c[0] === "on_mouse_down");
  assert.deepEqual(presses.map((c) => c[1]), ["left", "right", "middle"]);
  assert.deepEqual(el.calls.filter((c) => c[0] === "on_mouse_up").map((c) => c[1]), ["left", "right", "middle"]);
  for (const [, button, handler] of presses) {
    const cx = fakeCx();
    handler({ button, position: { x: 5, y: 5 } }, cx);
    assert.equal(cx.stopped, 1, `a ${button} press starts no window drag`);
  }
  assert.deepEqual(host.runs, [], "a press alone switches nothing");
  assert.deepEqual(el.kids.map((k) => (typeof k === "string" ? k : k.with.path?.[0])), ["mods/tab-bar/board.svg", "Lasso"]);
  assert.match(readFileSync(join(tabsDir, "board.svg"), "utf8"), /^<svg [^>]*stroke="currentColor"/, "tinted with the text color");
});

test("the personal layout shows the tab bar in herdr's tabs block, 46 px high and moving the window, first in the work column", () => {
  const layout = personalLayout();
  const tabs = findById(layout, "tabs");
  assert.deepEqual([tabs.type, tabs.content, tabs.size, tabs.window_drag], ["block", { mod: "tab-bar" }, { px: 46 }, true]);
  assert.equal(findById(layout, "work").children[0], tabs, "first in the work column");
});

test("the personal layout's sheet holds the board layer: a stack of the shown tab's content, shown first, and the board as the layer's copy, beside the panel", () => {
  const layout = personalLayout();
  const sheet = findById(layout, "sheet");
  const stack = sheet.children[0];
  assert.equal(stack.type, "stack", "where herdr's main layout has the tab's content");
  const [tab, boardBlock] = stack.children;
  assert.equal(stack.active, tab.id, "the tab's content shows first");
  assert.deepEqual([tab.type, tab.content.tab, boardBlock.type, boardBlock.content], ["block", "active", "block", { mod: "lasso", props: { layer: true } }]);
  assert.equal(stack.children.length, 2);
  assert.deepEqual(sheet.children.map((c) => c.id), [stack.id, "panel"]);
});

// ---- The tab bar (mods/tab-bar/) ----

const tabsBase = join(tabsDir, "upstream/main.js");
// The two files the tab bar compares at start: herdr's tabs mod and its base.
const SHIPPED_TABS = "/fake-home/mods/tabs/main.js";
const TABS_BASE = "/fake-home/mods/tab-bar/upstream/main.js";
const TABS_THEME = { ...THEME, background: "#background", raised: "#raised", dim: "#dim", working: "#working", blocked: "#blocked", done: "#done" };
// The tab bar's module, fresh as at the next start: herdr runs module code
// once per source version, shared by every copy.
let tabsImports = 0;
const tabsModule = async (file = join(tabsDir, "main.js")) => (await import(`${pathToFileURL(file).href}?start=${++tabsImports}`)).default;

function tabsHost() {
  const host = fakeHost();
  const base = readFileSync(tabsBase, "utf8");
  host.files = { [SHIPPED_TABS]: base, [TABS_BASE]: base };
  return host;
}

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
  return { host, view, render: () => sized(view.render(cx)) };
}

test("UI: every tab bar the tests here draw passes the scroll height check (side-bar.test.mjs says what it reads); the tab strip passes it by its h_full() under its holder's h_full() under the bar's size_full(), and fails it without any of them", async () => {
  const { render } = await tabBar();
  const own = render();
  delete byId(own, "tab-scroll").with.h_full;
  assert.deepEqual(unsizedScrolls(own), ["tab-bar > div > tab-scroll"], "without its h_full()");
  const holder = render();
  delete chainTo(holder, (e) => e.with.id?.[0] === "tab-scroll").at(-2).with.h_full;
  assert.deepEqual(unsizedScrolls(holder), ["tab-bar > div > tab-scroll"], "without its holder's h_full()");
  const bars = render();
  delete bars.with.size_full;
  assert.deepEqual(unsizedScrolls(bars), ["tab-bar > div > tab-scroll"], "without the bar's size_full()");
});

const drawn = (el) => (typeof el === "string" ? el : {
  kind: el.kind,
  calls: el.calls.map(([name, ...args]) => [name, ...args.map((a) => (typeof a === "function" ? "fn" : a?.scroll_to_item ? "scroll" : a))]),
  kids: el.kids.map(drawn),
});

const tabLook = (bar, id) => {
  const el = byId(bar, `tab-${id}`);
  const feet = byId(bar, `tab-slot-${id}`).kids.filter((k) => k.with.path?.[0]?.startsWith("mods/sheet-tabs/foot-")).length;
  return [el.with.bg?.[0] ?? null, el.with.text_color[0], Boolean(byId(el, `close-${id}`)), feet];
};
const MARKED = ["#background", "#fg", true, 2];
const PLAIN = [null, "#muted", false, 0];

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

// herdr's sheet-tabs mod as its base holds it, fresh as at the next start.
const sheetTabsMain = join(modsDir, "upstream/sheet-tabs/main.js");
const sheetTabsModule = async () => (await import(`${pathToFileURL(sheetTabsMain).href}?start=${++tabsImports}`)).default;

const look = (el) => {
  const strip = (d) => (typeof d === "string" ? d : { ...d, calls: d.calls.filter(([name]) => !name.startsWith("on_")), kids: d.kids.map(strip) });
  return strip(drawn(el));
};
const buttonLook = (el) => {
  const shape = look(el);
  return { ...shape, calls: shape.calls.filter(([name]) => !["id", "tooltip", "accessibility_label"].includes(name)) };
};

// sheet-tabs knows no board: it draws the same tabs with none shown.
async function besideSheetTabs({ panes = [], tree = () => personalLayout(), tabs, board = false, host = tabsHost() } = {}) {
  const world = (host, shownTabs) => {
    host.panes = () => panes;
    host.window = () => ({ platform: "linux", buttons: true, maximized: false });
    host.settings = () => ({ zoom: 1 });
    host.layoutOptions = () => ({});
    if (shownTabs) host.spaceList[0].tabs = shownTabs;
  };
  const ours = await tabBar({ host, tree: () => {
    const t = tree();
    if (t && board) findById(t, "work-stack").active = "board";
    return t;
  } });
  world(ours.host, tabs);
  const theirs = await tabBar({ Tabs: await sheetTabsModule(), tree });
  world(theirs.host, tabs);
  if (board) theirs.host.spaceList[0].tabs = theirs.host.spaceList[0].tabs.map((tab) => ({ ...tab, active: false }));
  const draw = (bar) => () => {
    globalThis.__boardHost = bar.host;
    return bar.render();
  };
  return { ours: draw(ours), theirs: draw(theirs) };
}

const NVIM = { name: "Neovim", key: "nvim", icon: "icons/nvim.svg", tint: false };
const SHELL = { name: "bash", key: "bash", icon: "icons/terminal.svg", tint: true, shell: true };
const ONE_PANE = [{ pane: "p1", tab: "t2", program: NVIM, program_background: "#1e1e2e" }];
const SPLIT = [{ pane: "p1", tab: "t2", program: SHELL }, { pane: "p2", tab: "t2", program: NVIM, program_background: "#1e1e2e", focused: true }];
const SPLIT_FIRST = [{ pane: "p1", tab: "t2", program: NVIM, program_background: "#1e1e2e" }, { pane: "p2", tab: "t2", program: SHELL, focused: true }];

test("UI: the tab bar draws its tabs, its +, Files and Changes, its window buttons and its row's margins as herdr's sheet-tabs mod does (mods/upstream/sheet-tabs): the shown tab merged into the sheet, in the program's background where the tab has one pane or a zoomed one, else in the theme's", async () => {
  const panelOn = () => {
    const tree = personalLayout();
    findById(tree, "panel").hidden = false;
    findById(tree, "panel-body").active = "changes";
    return tree;
  };
  const cases = [
    ["one pane with a program background", ONE_PANE],
    ["one light program background", [{ pane: "p1", tab: "t2", program: NVIM, program_background: "#f0f0f0" }]],
    ["two panes, the focused one with a background", SPLIT],
    ["two panes, the first with a background", SPLIT_FIRST],
    ["two panes, one zoomed", [{ pane: "p1", tab: "t2", program: SHELL }, { pane: "p2", tab: "t2", program: NVIM, program_background: "#1e1e2e", zoomed: true }]],
    ["no program background", [{ pane: "p1", tab: "t2", program: SHELL }, { pane: "p3", tab: "t1", program: NVIM }]],
    ["Changes shown", [], panelOn],
    ["no layout", [], () => null],
  ];
  for (const [name, panes, tree] of cases) {
    const tabs = [{ id: "t1", name: "one", named: true, active: false, status: "working" }, { id: "t2", name: "two", named: true, active: true, status: "done", zoomed: panes.some((p) => p.zoomed) }];
    const { ours, theirs } = await besideSheetTabs({ panes, tree, tabs });
    const [a, b] = [ours(), theirs()];
    for (const id of ["tab-slot-t1", "tab-slot-t2", "tab-new", "minimize", "maximize", "close-window"]) assert.deepEqual(look(byId(a, id)), look(byId(b, id)), `${name}: ${id}`);
    for (const id of ["files", "changes"]) assert.deepEqual(buttonLook(byId(a, `button-${id}`)), buttonLook(byId(b, `panel-${id}`)), `${name}: ${id}`);
    assert.deepEqual(look(byId(a, "tab-scroll")).calls, look(byId(b, "tab-scroll")).calls, `${name}: the tab strip`);
    assert.deepEqual([a.with.pl, a.with.pr], [b.with.pl, b.with.pr], `${name}: the row's margins`);
  }
  assert.deepEqual(tabLook((await besideSheetTabs({ panes: ONE_PANE })).ours(), "t2"), ["#1e1e2e", "#ffffff", true, 2], "one pane: the program's background, its ink");
  assert.deepEqual(tabLook((await besideSheetTabs({ panes: SPLIT })).ours(), "t2"), MARKED, "split: the theme's background");
  assert.deepEqual(tabLook((await besideSheetTabs({ panes: SPLIT_FIRST })).ours(), "t2"), MARKED, "split, the first pane with a background: the theme's");
});

test("UI: ⋮ has the form of herdr's sheet-tabs' +: 28 px square, rounded 6, muted, on hover the hover fill and the foreground", async () => {
  const { ours, theirs } = await besideSheetTabs();
  const [a, b] = [byId(ours(), "buttons-more"), byId(theirs(), "tab-new")];
  assert.deepEqual(buttonLook(a).calls, buttonLook(b).calls);
  assert.deepEqual(buttonLook(a).calls.filter(([name]) => ["size", "rounded", "text_color"].includes(name)), [["size", 28], ["rounded", 6], ["text_color", "#muted"]]);
  const hovered = (el) => {
    const style = element("style");
    el.with.hover[0](style);
    return style.calls;
  };
  assert.deepEqual(hovered(a), hovered(b));
  assert.deepEqual(hovered(a), [["bg", "#hover"], ["text_color", "#fg"]]);
});

test("UI: while the board layer shows the board, the tab bar fills no tab and draws its tabs as herdr's sheet-tabs draws them with none shown", async () => {
  const { ours, theirs } = await besideSheetTabs({ panes: ONE_PANE, board: true });
  const [a, b] = [ours(), theirs()];
  for (const id of ["tab-slot-t1", "tab-slot-t2"]) assert.deepEqual(look(byId(a, id)), look(byId(b, id)), id);
  assert.deepEqual(tabLook(a, "t2"), PLAIN);
});

const resizeBar = (bar, width) => bar.calls.find((c) => c[0] === "on_size_change")[1]({ width, height: 46 }, fakeCx());
const sidebarHidden = () => {
  const tree = personalLayout();
  findById(tree, "sidebar").hidden = true;
  return tree;
};

test("UI: in each of its stages (labels, icons, none, the shown tab squeezed, compact, the sidebar hidden) the tab bar draws its shown tab, Files and Changes, its window buttons, its margins and Show sidebar as herdr's sheet-tabs does, ours wider by ⋮ and the buttons' gaps", async () => {
  const withoutLasso = () => {
    const host = tabsHost();
    host.files["/fake-home/tab-bar/settings.json"] = JSON.stringify({ hidden: ["lasso"] });
    return host;
  };
  // ⋮ 28 and a gap of 3 for each of Files and Changes: 34 px more with buttons, 28 without.
  const cases = [
    ["labels", 700, 734, personalLayout],
    ["labels, the shown tab squeezed", 420, 454, personalLayout],
    ["icons", 400, 434, personalLayout],
    ["icons, the shown tab squeezed", 350, 384, personalLayout],
    ["no buttons", 300, 328, personalLayout],
    ["no buttons, the shown tab squeezed", 290, 318, personalLayout],
    ["compact", 200, 228, personalLayout],
    ["compact, 89 px left for the tabs beside + and ⋮", 238, 266, personalLayout],
    ["compact, 62 px left for the tabs beside + and ⋮", 211, 239, personalLayout],
    ["the sidebar hidden", 448, 482, sidebarHidden],
    ["the sidebar hidden, compact", 228, 256, sidebarHidden],
  ];
  const tabs = [{ id: "t1", name: "one", named: true, active: false, status: "working" }, { id: "t2", name: "a tab with a long name", named: true, active: true, status: "done", zoomed: true }];
  for (const [name, theirWidth, ourWidth, tree] of cases) {
    const { ours, theirs } = await besideSheetTabs({ panes: ONE_PANE, tree, tabs, host: withoutLasso() });
    resizeBar(ours(), ourWidth);
    resizeBar(theirs(), theirWidth);
    const [a, b] = [ours(), theirs()];
    for (const id of ["tab-slot-t1", "tab-slot-t2", "tab-new"]) assert.deepEqual(look(byId(a, id)), look(byId(b, id)), `${name}: ${id}`);
    for (const id of ["files", "changes"]) assert.deepEqual(byId(a, `button-${id}`) && buttonLook(byId(a, `button-${id}`)), byId(b, `panel-${id}`) && buttonLook(byId(b, `panel-${id}`)), `${name}: ${id}`);
    const captions = (bar) => look(chainTo(bar, (e) => e.with.id?.[0] === "minimize").at(-2));
    assert.deepEqual(captions(a), captions(b), `${name}: the window buttons`);
    assert.deepEqual([a.with.pl, a.with.pr], [b.with.pl, b.with.pr], `${name}: the row's margins`);
    const restore = (bar) => (byId(bar, "restore-sidebar") ? look(bar.kids[0]) : null);
    assert.deepEqual(restore(a), restore(b), `${name}: Show sidebar, first in the row`);
  }
});

test("UI: while the sidebar is hidden the tab bar shows herdr's Show sidebar button left of the tabs, whose click runs herdr's sidebar toggle as the leader's a does (the width remembered for the layout, the sidebar shown, sheet-left-margin hidden) and starts no window drag; while the sidebar shows it has none", async () => {
  const { host, render } = await tabBar({ tree: sidebarHidden });
  const bar = render();
  const button = byId(bar, "restore-sidebar");
  assert.equal(bar.kids[0], chainTo(bar, (e) => e.with.id?.[0] === "restore-sidebar").at(-2), "first in the row");
  assert.deepEqual([button.kind, button.with.tooltip, button.with.accessibility_label, button.kids[0].with.path], ["button", ["Show sidebar"], ["Show sidebar"], ["mods/workspace-chrome/sidebar.svg"]]);
  const cx = fakeCx();
  handlerOf(button, "on_mouse_down")({}, cx);
  assert.equal(cx.stopped, 1);
  host.runs.splice(0);
  host.sharedValues.layout = "personal";
  clickOf(button)({}, fakeCx());
  assert.deepEqual(host.runs, [["layout.resize", { id: "sidebar", px: 268 }], ["layout.show", { id: "sidebar" }], ["layout.hide", { id: "sheet-left-margin" }]]);
  assert.equal(host.sharedValues['["sidebar.width","personal"]'], 268, "the width remembered for the layout");
  assert.ok(readFileSync(join(modsDir, "leader/main.js"), "utf8").includes('["a", "sidebar", "View", toggleSidebarHere, {}],'), "the leader's a");
  const shown = await tabBar({ tree: () => personalLayout() });
  assert.equal(byId(shown.render(), "restore-sidebar"), null);
});

test("UI: the tab bar shows herdr's sheet-left-margin while the sidebar is hidden and hides it while the sidebar shows, as herdr's sheet-tabs does, and leaves it alone while it already follows", async () => {
  const tree = (sidebarHidden, marginHidden) => () => {
    const t = personalLayout();
    findById(t, "sidebar").hidden = sidebarHidden;
    findById(t, "sheet-left-margin").hidden = marginHidden;
    return t;
  };
  for (const [sidebarHidden, marginHidden, runs] of [
    [true, true, [["layout.show", { id: "sheet-left-margin" }]]],
    [false, false, [["layout.hide", { id: "sheet-left-margin" }]]],
    [true, false, []],
    [false, true, []],
  ]) {
    const { host, render } = await tabBar({ tree: tree(sidebarHidden, marginHidden) });
    host.runs.splice(0);
    render();
    assert.deepEqual(host.runs.filter(([name]) => name.startsWith("layout.")), runs, `sidebar hidden ${sidebarHidden}, margin hidden ${marginHidden}`);
  }
});

test("UI: at each render the tab bar keeps the sidebar in step with Sidebar button as herdr's sheet-tabs does: a sidebar on the rail is hidden at the width remembered for the layout (else herdr's 268) when Hide is chosen, a hidden one comes back on the rail with its width remembered when Fold to rail is, one dragged narrow under Hide stays, and a width only the old key holds is remembered for the layout", async () => {
  const sidebarAt = (px, hidden) => () => {
    const t = personalLayout();
    Object.assign(findById(t, "sidebar"), { size: { px }, hidden });
    findById(t, "sheet-left-margin").hidden = !hidden;
    return t;
  };
  const KEY = '["sidebar.width","personal"]';
  const renders = async (Tabs, tree, modes, shared) => {
    const { host, render } = await tabBar({ Tabs, tree });
    host.settings = () => ({ zoom: 1 });
    Object.assign(host.sharedValues, { layout: "personal", ...shared });
    const runs = [];
    for (const mode of modes) {
      host.optionsValue = { sidebar_button: mode };
      host.runs.splice(0);
      render();
      runs.push(host.runs.filter(([name]) => name.startsWith("layout.")));
    }
    return { runs, width: host.sharedValues[KEY] };
  };
  const HIDE = [["layout.hide", { id: "sidebar" }], ["layout.show", { id: "sheet-left-margin" }]];
  const cases = [
    ["on the rail, then Hide", sidebarAt(44, false), ["rail", "hide"], { [KEY]: 300 }, { runs: [[], [...HIDE, ["layout.resize", { id: "sidebar", px: 300 }]]], width: 300 }],
    ["on the rail with no width remembered, then Hide", sidebarAt(44, false), ["rail", "hide"], {}, { runs: [[], [...HIDE, ["layout.resize", { id: "sidebar", px: 268 }]]], width: undefined }],
    ["hidden, then Fold to rail", sidebarAt(300, true), ["hide", "rail"], {}, { runs: [[], [["layout.resize", { id: "sidebar", px: 44 }], ["layout.show", { id: "sidebar" }], ["layout.hide", { id: "sheet-left-margin" }]]], width: 300 }],
    ["dragged narrow under Hide", sidebarAt(100, false), ["hide", "hide"], {}, { runs: [[], []], width: undefined }],
    ["on the rail, the old key holding a width", sidebarAt(44, false), ["rail"], { "sidebar.width": 320 }, { runs: [[]], width: 320 }],
  ];
  for (const [name, tree, modes, shared, want] of cases) {
    const ours = await renders(undefined, tree, modes, shared);
    assert.deepEqual(ours, want, name);
    assert.deepEqual(ours, await renders(await sheetTabsModule(), tree, modes, shared), `${name}: as sheet-tabs`);
  }
});

// What the tab bar changes in herdr's tabs mod besides its marked blocks
// (compare, layer, board, buttons, sheet, sidebar): a port applies these to herdr's
// new main.js. A line marked "sheet-tabs" is one of herdr's sheet-tabs mod
// (mods/upstream/sheet-tabs/main.js), word for word.
const BAR_LINES = [
  ["-", "import { h_flex, ScrollHandle } from \"gpui-base\";"],
  ["-", "import { spaces, panes, run, openOverlay, theme, window, shared, layout, settings } from \"herdr\";"],
  ["+", "import { Button, h_flex, v_flex, Scrollbar, ScrollHandle } from \"gpui-base\";"],
  ["+", "import { appHome, checking, closeOverlay, exec, focused, notify, props, readTextFile, setShared, writeTextFile, spaces, panes, run, openOverlay, theme, window, shared, layout, settings, layoutOptions } from \"herdr\";"],
  ["-", "  init() {"],
  ["+", "  init(_props, cx) {"],
  ["+", "    compareAtStart(cx, { by: \"tab-bar\", name: \"tabs mod\", shipped: \"mods/tabs/main.js\", base: \"mods/tab-bar/upstream/main.js\", ours: \"mods/tab-bar\" });"],
  ["+", "    startButtons(this, cx);"],
  ["+", "  syncSidebar(sidebar) {", "sheet-tabs"],
  ["+", "    const previous = this.sidebarMode;", "sheet-tabs"],
  ["+", "    const mode = this.sidebarMode = sidebarMode();", "sheet-tabs"],
  ["+", "    if (!sidebar) return;", "sheet-tabs"],
  ["+", "", "sheet-tabs"],
  ["+", "    const width = sidebar.size?.px ?? DEFAULT_SIDEBAR_WIDTH;", "sheet-tabs"],
  ["+", "    // Only on a switch from rail, or while hidden: a visible sidebar being dragged narrow is the user's.", "sheet-tabs"],
  ["+", "    if (mode === \"hide\" && !expanded(width) && (previous === \"rail\" || sidebar.hidden)) {", "sheet-tabs"],
  ["+", "      if (previous === \"rail\" && !sidebar.hidden) hideSidebar();", "sheet-tabs"],
  ["+", "      const remembered = shared(sidebarWidthKey());", "sheet-tabs"],
  ["+", "      resizeSidebar(expanded(remembered) ? remembered : DEFAULT_SIDEBAR_WIDTH);", "sheet-tabs"],
  ["+", "    } else if (mode === \"rail\" && previous === \"hide\" && sidebar.hidden) {", "sheet-tabs"],
  ["+", "      if (expanded(width)) setShared(sidebarWidthKey(), width);", "sheet-tabs"],
  ["+", "      resizeSidebar(railWidth());", "sheet-tabs"],
  ["+", "      showSidebar();", "sheet-tabs"],
  ["+", "    }", "sheet-tabs"],
  ["+", "  }", "sheet-tabs"],
  ["+", "", "sheet-tabs"],
  ["+", "    if (this.menu) return renderMenu(this);"],
  ["+", "    const allPanes = panes();", "sheet-tabs"],
  ["+", "    const root = layout(), sidebar = find(root, \"sidebar\"), w = window();"],
  ["+", "    rememberWidth(root, sidebar);", "sheet-tabs"],
  ["+", "    this.syncSidebar(sidebar);", "sheet-tabs"],
  ["+", "    // With the sidebar gone the sheet would touch the window's edge: give it the same margin as on the right.", "sheet-tabs"],
  ["+", "    const leftMargin = find(root, \"sheet-left-margin\");"],
  ["+", "    if (leftMargin && Boolean(leftMargin.hidden) === Boolean(sidebar?.hidden))", "sheet-tabs"],
  ["+", "      run(sidebar?.hidden ? \"layout.show\" : \"layout.hide\", { id: \"sheet-left-margin\" });", "sheet-tabs"],
  ["+", "    // Old saved rails and a dragged-narrow sidebar can be smaller than the window buttons.", "sheet-tabs"],
  ["+", "    const lightsPadding = w?.platform === \"macos\" && w.titlebar === \"none\" && !w.fullscreen && root?.traffic_lights", "sheet-tabs"],
  ["+", "      ? Math.max(0, (root.traffic_lights[0] + 64) / settings().zoom - (sidebar?.hidden ? 0 : sidebar?.size?.px ?? 0))", "sheet-tabs"],
  ["+", "      : 0;", "sheet-tabs"],
  ["-", "    const button = (id, label, action) => div().id(id).size(26).flex_none().flex().items_center().justify_center().rounded(6).text_color(t.dim).hover(s => s.bg(t.hover).text_color(t.foreground))"],
  ["-", "      .on_mouse_down(\"left\", stop).on_click(action).child(label);"],
  ["+", "    const boardShown = Boolean(boardLayer(layout())?.shown);"],
  ["+", "    const tabs = boardShown ? shown.map(tab => ({ ...tab, active: false })) : shown;"],
  ["+", "    const panel = find(root, \"panel\"), body = find(root, \"panel-body\");"],
  ["+", "    const enabled = shared(\"workspace.panels\") ?? [\"files\", \"changes\"];", "sheet-tabs"],
  ["+", "    const windows = w?.platform === \"windows\";", "sheet-tabs"],
  ["+", "    const rowWidth = (this.rowWidth ?? Infinity) / settings().zoom;", "sheet-tabs"],
  ["+", "    const captions = w?.buttons ? 3 * (windows ? 28 : 22) + 2 * 8 + 16 : 0;", "sheet-tabs"],
  ["+", "    const restore = sidebar?.hidden ? 28 : 0;", "sheet-tabs"],
  ["+", "    const compact = rowWidth - Math.max(11, lightsPadding) - 12 - captions - restore - 28 - MORE_WIDTH < 90;"],
  ["+", "    const left = Math.max(compact ? 4 : 11, lightsPadding);", "sheet-tabs"],
  ["+", "    const right = compact ? 4 : 12;", "sheet-tabs"],
  ["+", "    const captionWidth = w?.buttons && compact ? 3 * 20 + 2 * 4 : captions;", "sheet-tabs"],
  ["+", "    const tabRoom = rowWidth - left - right - restore - captionWidth - 28 - MORE_WIDTH;"],
  ["+", "    const chips = buttonChips(this, enabled);"],
  ["+", "    const { panelWidths, iconWidths } = chips;"],
  ["+", "    // Keep room for the active tab before giving any of it to the panels.", "sheet-tabs"],
  ["+", "    const panelLabels = tabRoom >= 110 + panelWidths;", "sheet-tabs"],
  ["+", "    const panelIcons = panelLabels || tabRoom >= 110 + iconWidths;", "sheet-tabs"],
  ["+", "    const tabWidth = tabRoom - (panelLabels ? panelWidths : panelIcons ? iconWidths : 0);", "sheet-tabs"],
  ["+", "    const narrowTab = tabWidth < 145;", "sheet-tabs"],
  ["+", "    const button = (id, icon, label, action, round = false, size = round ? 22 : 28) => div().id(id).size(size).flex_none().flex().items_center().justify_center()", "sheet-tabs"],
  ["+", "      .rounded(round ? size / 2 : 6).when(round, el => el.bg(t.raised)).text_color(t.muted).hover(s => s.bg(t.hover).text_color(t.foreground))", "sheet-tabs"],
  ["+", "      .accessibility_label(label).tooltip(label).on_mouse_down(\"left\", stop).on_click(action).child(icon);", "sheet-tabs"],
  ["+", "    // A full-screen program that paints its own background (black, say) fills the sheet under the", "sheet-tabs"],
  ["+", "    // active tab: the tab takes that color too, so it still reads as part of the sheet.", "sheet-tabs"],
  ["+", "    const onSheet = allPanes.filter(p => p.tab === selected);", "sheet-tabs"],
  ["+", "    const sheetColor = (onSheet.find(p => p.zoomed) ?? (onSheet.length === 1 ? onSheet[0] : null))?.program_background ?? null;", "sheet-tabs"],
  ["+", "    const sheetInk = sheetColor && inkOn(sheetColor);", "sheet-tabs"],
  ["+", "    const closeInk = sheetColor && mix(sheetColor, sheetInk, 0.78);", "sheet-tabs"],
  ["+", "    const foot = side => svg(`mods/sheet-tabs/foot-${side}.svg`).size(9).absolute().bottom(0).text_color(sheetColor ?? t.background);", "sheet-tabs"],
  ["-", "      return h_flex().id(`tab-${c.id}`).h(29).px(10).gap(7).rounded(7).items_center().flex_none().text_size(12.8)"],
  ["-", "        // A rename or status dot on this or an earlier tab can push the active one out."],
  ["-", "        .when(i <= active, el => el.on_size_change((_size, cx) => { this.scroll.scroll_to_item(active); cx.notify(); }))"],
  ["-", "        .border(1).border_color(c.active ? t.border : t.chrome).bg(c.active ? t.raised : t.chrome).text_color(c.active ? t.foreground : t.muted)"],
  ["-", "        .hover(s => s.bg(t.hover))"],
  ["-", "        .on_mouse_down(\"left\", (e, cx) => { cx.stop_propagation(); this.pressed = i; if (e.click_count === 2) run(\"tab.rename\", { id: c.id }); })"],
  ["-", "        .on_mouse_up(\"left\", () => {"],
  ["-", "          const from = this.pressed; this.pressed = null;"],
  ["-", "          if (from !== null && from !== i) run(\"tab.move\", { id: shown[from].id, index: space.tabs.findIndex(x => x.id === c.id) + 1 });"],
  ["+", "      const programSheet = c.active && sheetColor;", "sheet-tabs"],
  ["+", "      const ink = c.active ? sheetInk ?? t.foreground : t.muted;", "sheet-tabs"],
  ["+", "      const squeeze = c.active && narrowTab;", "sheet-tabs"],
  ["+", "      const tab = h_flex().id(`tab-${c.id}`).h(TAB_HEIGHT).px(squeeze ? 4 : 13).gap(squeeze ? 4 : 7).rounded_t(9).items_center().flex_none().text_size(12.5)", "sheet-tabs"],
  ["+", "        .when(c.active, el => el.bg(sheetColor ?? t.background).font_medium()", "sheet-tabs"],
  ["+", "          .when(Number.isFinite(tabWidth), tab => tab.max_w(Math.max(0, tabWidth - (compact ? 0 : 18))).tooltip(name)))", "sheet-tabs"],
  ["+", "        .when(!programSheet, el => el.hover(s => s.bg(t.hover)))", "sheet-tabs"],
  ["+", "        .text_color(ink)", "sheet-tabs"],
  ["+", "        .on_mouse_down(\"left\", (e, cx) => { cx.stop_propagation(); press(this, { tab: i }, e, cx); if (e.click_count === 2) run(\"tab.rename\", { id: c.id }); })"],
  ["+", "        .on_mouse_up(\"left\", (e, cx) => {"],
  ["+", "          const from = released(this, cx);"],
  ["+", "          if (from && from.tab === undefined) return;"],
  ["+", "          if (from?.tab !== undefined && from.tab !== i && dragged(from, e)) run(\"tab.move\", { id: shown[from.tab].id, index: space.tabs.findIndex(x => x.id === c.id) + 1 });"],
  ["+", "        .map(el => tabTarget(this, el, t, c.id, i, shown.length))"],
  ["-", "        .when(Boolean(program?.icon), el => el.child(program.tint ? svg(program.icon).size(14).text_color(t.muted) : image(program.icon).size(14)))"],
  ["-", "        .child(div().max_w(170).truncate().child(c.zoomed ? `${name} Z` : name))"],
  ["-", "        .when(c.status === \"working\", el => el.child(svg(\"mods/workspace-chrome/spinner.svg\").size(12).flex_none().text_color(t.working).spin(900)))"],
  ["-", "        .when(c.status === \"blocked\" || c.status === \"done\", el => el.child(div().size(6).rounded(3).bg(t[c.status])))"],
  ["-", "        .when(c.active, el => el.child(div().id(`close-${c.id}`).text_color(t.dim).on_mouse_down(\"left\", stop).on_click((_e, cx) => { cx.stop_propagation(); run(\"tab.close\", { id: c.id }); }).child(svg(\"mods/pane/close.svg\").size(12))));"],
  ["-", "    };"],
  ["-", "    const root = layout(), sidebar = find(root, \"sidebar\"), w = window();"],
  ["-", "    // Old saved rails and a dragged-narrow sidebar can be smaller than the window buttons."],
  ["-", "    const lightsPadding = w?.platform === \"macos\" && w.titlebar === \"none\" && !w.fullscreen && root?.traffic_lights"],
  ["-", "      ? Math.max(10, (root.traffic_lights[0] + 64) / settings().zoom - (sidebar?.hidden ? 0 : sidebar?.size?.px ?? 0))"],
  ["-", "      : 10;"],
  ["-", "    const panel = find(root, \"panel\"), body = find(root, \"panel-body\");"],
  ["-", "    const enabled = shared(\"workspace.panels\") ?? [\"files\", \"changes\"];"],
  ["-", "    this.syncPanel(space, panel, body, enabled);"],
  ["-", "    const panelButton = (id, label, icon) => {"],
  ["-", "      const on = panel && !panel.hidden && body?.active === id;"],
  ["-", "      return h_flex().id(`panel-${id}`).h(26).px(8).gap(5).flex_none().items_center().rounded(6)"],
  ["-", "        .text_size(12).bg(on ? t.selected : t.chrome).text_color(on ? t.foreground : t.muted)"],
  ["-", "        .hover(s => s.bg(t.hover)).on_mouse_down(\"left\", stop)"],
  ["-", "        .on_click(() => {"],
  ["-", "          if (on) run(\"layout.hide\", { id: \"panel\" });"],
  ["-", "          else { run(\"layout.select\", { stack: \"panel-body\", child: id }); run(\"layout.show\", { id: \"panel\" }); }"],
  ["-", "        }).child(svg(icon).size(14)).child(label);"],
  ["+", "        .when(Boolean(program?.icon), el => el.child(div().flex_none().opacity(c.active ? 1 : 0.6)", "sheet-tabs"],
  ["+", "          .child(program.tint ? svg(program.icon).size(14).text_color(ink) : image(program.icon).size(14))))", "sheet-tabs"],
  ["+", "        .child(div().min_w(0).max_w(170).truncate().child(name))", "sheet-tabs"],
  ["+", "        .when(!squeeze && Boolean(c.zoomed), el => el.child(svg(\"mods/pane/unzoom.svg\").size(12).flex_none().text_color(t.accent)))", "sheet-tabs"],
  ["+", "        .when(!squeeze && c.status === \"working\", el => el.child(svg(\"mods/workspace-chrome/spinner.svg\").size(12).flex_none().text_color(t.working).spin(900)))", "sheet-tabs"],
  ["+", "        .when(!squeeze && (c.status === \"blocked\" || c.status === \"done\"), el => el.child(div().size(6).rounded(3).bg(t[c.status])))", "sheet-tabs"],
  ["+", "        .when(c.active && !squeeze, el => el.child(div().id(`close-${c.id}`).flex_none().text_color(closeInk ?? t.dim).hover(s => s.text_color(ink))", "sheet-tabs"],
  ["+", "          .accessibility_label(\"Close tab\").tooltip(\"Close tab\")", "sheet-tabs"],
  ["+", "          .on_mouse_down(\"left\", stop).on_click((_e, cx) => { cx.stop_propagation(); run(\"tab.close\", { id: c.id }); }).child(svg(\"mods/pane/close.svg\").size(12))));", "sheet-tabs"],
  ["+", "      return h_flex().id(`tab-slot-${c.id}`).relative().h(TAB_HEIGHT).items_start().flex_none()", "sheet-tabs"],
  ["+", "        .when(c.active && !compact, el => el.px(9))", "sheet-tabs"],
  ["+", "        // A rename or status dot on this or an earlier tab can push the active one out.", "sheet-tabs"],
  ["+", "        .when(i <= active, el => el.on_size_change((_size, cx) => { this.scroll.scroll_to_item(active); cx.notify(); }))", "sheet-tabs"],
  ["+", "        .child(tab)", "sheet-tabs"],
  ["+", "        .when(c.active && !compact, el => el.child(foot(\"left\").left(0)))", "sheet-tabs"],
  ["+", "        .when(c.active && !compact, el => el.child(foot(\"right\").right(0)));", "sheet-tabs"],
  ["-", "    return h_flex().size_full().min_w(0).px(10).pl(lightsPadding).gap(3).items_center().bg(t.chrome).border_b(1).border_color(t.border)"],
  ["-", "      .on_mouse_up(\"left\", () => { this.pressed = null; })"],
  ["+", "    const buttons = buttonGroup(this, chips, { t, panel, body, labels: panelLabels, icons: panelIcons });"],
  ["+", "    this.syncPanel(space, panel, body, [...enabled, ...buttons.panels]);"],
  ["+", "    const windowIcon = name => svg(`mods/tabs/win-${name}.svg`).size(windows && !compact ? 16 : 14);", "sheet-tabs"],
  ["+", "    const captionSize = compact ? 20 : windows ? 28 : 22;", "sheet-tabs"],
  ["+", "    return h_flex().id(\"tab-bar\").relative().size_full().min_w(0).pl(left).pr(right)"],
  ["+", "      .on_size_change(({ width }, cx) => {", "sheet-tabs"],
  ["+", "        if (width === this.rowWidth) return;", "sheet-tabs"],
  ["+", "        this.rowWidth = width;", "sheet-tabs"],
  ["+", "        cx.notify();", "sheet-tabs"],
  ["+", "      })", "sheet-tabs"],
  ["+", "      .map(el => endPresses(this, el))"],
  ["-", "      .child(h_flex().id(\"tab-scroll\").flex_1().min_w(0).h_full().items_center().gap(3).overflow_x_scrollbar().track_scroll(this.scroll)"],
  ["-", "        .on_size_change((_size, cx) => { if (active >= 0) { this.scroll.scroll_to_item(active); cx.notify(); } })"],
  ["-", "        .children(shown.map(item)))"],
  ["-", "      .child(button(\"tab-new\", \"+\", () => openOverlay({ mod: \"new-menu\", kind: \"popup\", width: 250, height: 512 })))"],
  ["-", "      .when(enabled.includes(\"files\"), el => el.child(panelButton(\"files\", \"Files\", \"mods/files/file.svg\")))"],
  ["-", "      .when(enabled.includes(\"changes\"), el => el.child(panelButton(\"changes\", \"Changes\", \"mods/changes/changes.svg\")))"],
  ["-", "      .when(w?.buttons, el => el.child(button(\"minimize\", w.platform === \"windows\" ? svg(\"mods/tabs/win-min.svg\").size(16) : \"−\", () => run(\"window.minimize\")))"],
  ["-", "        .child(button(\"maximize\", w.platform === \"windows\" ? svg(`mods/tabs/${w.maximized ? \"win-restore\" : \"win-max\"}.svg`).size(16) : \"□\", () => run(\"window.maximize\")))"],
  ["-", "        .child(button(\"close-window\", w.platform === \"windows\" ? svg(\"mods/tabs/win-close.svg\").size(16) : svg(\"mods/pane/close.svg\").size(13), () => run(\"window.close\"))));"],
  ["+", "      .when(Boolean(sidebar?.hidden), el => el.child(h_flex().h(TAB_HEIGHT).self_end().flex_none().items_center()", "sheet-tabs"],
  ["+", "        .child(Button.new(\"restore-sidebar\").size(28).flex_none().flex().items_center().justify_center().rounded(6)", "sheet-tabs"],
  ["+", "          .text_color(t.muted).hover(s => s.bg(t.hover).text_color(t.foreground)).focus(s => s.bg(t.selected))", "sheet-tabs"],
  ["+", "          .accessibility_label(\"Show sidebar\").tooltip(\"Show sidebar\").on_mouse_down(\"left\", stop)", "sheet-tabs"],
  ["+", "          .on_click(toggleSidebar).child(svg(\"mods/workspace-chrome/sidebar.svg\").size(15)))))", "sheet-tabs"],
  ["+", "      .child(div().relative().flex_initial().min_w(0).h_full()", "sheet-tabs"],
  ["+", "        .child(h_flex().id(\"tab-scroll\").h_full().items_end().overflow_x_scroll().track_scroll(this.scroll)", "sheet-tabs"],
  ["+", "          .on_size_change((_size, cx) => { if (active >= 0) { this.scroll.scroll_to_item(active); cx.notify(); } })", "sheet-tabs"],
  ["+", "          .children(tabs.map(item)))"],
  ["+", "        .when(shown.length > 0, el => el.child(Scrollbar.horizontal(\"tab-scroll\").viewport_from_layout().absolute().top(6).left(0).right(0).h(9))))", "sheet-tabs"],
  ["+", "      .child(div().h(TAB_HEIGHT).self_end().flex_none().flex().items_center()", "sheet-tabs"],
  ["+", "        .child(button(\"tab-new\", svg(\"mods/workspace-chrome/plus.svg\").size(15), \"New tab\", () => openOverlay({ mod: \"new-menu\", kind: \"popup\", width: 250, height: 512 }))))", "sheet-tabs"],
  ["+", "      .child(div().flex_1())", "sheet-tabs"],
  ["+", "      .child(h_flex().h(TAB_HEIGHT).self_end().flex_none().items_center()", "sheet-tabs"],
  ["+", "        .child(buttons.element)"],
  ["+", "        .when(w?.buttons, el => el.child(h_flex().ml(compact ? 0 : 16).gap(compact ? 4 : 8).flex_none()", "sheet-tabs"],
  ["+", "          .child(button(\"minimize\", windowIcon(\"min\"), \"Minimize\", () => run(\"window.minimize\"), !windows, captionSize))", "sheet-tabs"],
  ["+", "          .child(button(\"maximize\", windowIcon(w.maximized ? \"restore\" : \"max\"), w.maximized ? \"Restore\" : \"Maximize\", () => run(\"window.maximize\"), !windows, captionSize))", "sheet-tabs"],
  ["+", "          .child(button(\"close-window\", windowIcon(\"close\"), \"Close window\", () => run(\"window.close\"), !windows, captionSize)))));", "sheet-tabs"],
];

test("the tab bar is herdr's tabs mod as upstream/main.js holds it, with its lines and its six marked blocks alone, and its mod.json names herdr's tabs mod and a version as what it is cloned from", () => {
  const copy = readFileSync(join(tabsDir, "main.js"), "utf8");
  const blocks = ["compare", "layer", "board", "buttons", "sheet", "sidebar"].map((name) => markedCopy(join(tabsDir, "main.js"), name));
  assert.ok(blocks.every(Boolean), "the compare, layer, board, buttons, sheet and sidebar blocks");
  const rest = blocks.reduce((text, block) => text.replace(`${block}// ---- end ${block.match(/^\/\/ ---- ([^:]+):/)[1]} ----\n\n`, ""), copy);
  assert.equal(rest.match(/^\/\/ ---- /gm), null, "no other marked block");
  assert.deepEqual(lineDiff(readFileSync(tabsBase, "utf8").split("\n"), rest.split("\n")), BAR_LINES.map(([sign, line]) => [sign, line]));
  const { name, version } = JSON.parse(readFileSync(join(tabsDir, "mod.json"), "utf8")).cloned_from;
  assert.equal(name, "tabs");
  assert.ok(typeof version === "string" && version.trim() !== "", `a version: ${version}`);
});

test("the tab bar's sheet block and the lines BAR_LINES marks as sheet-tabs' are herdr's sheet-tabs mod's, as its base in mods/upstream holds it", () => {
  const source = readFileSync(sheetTabsMain, "utf8");
  const block = markedCopy(join(tabsDir, "main.js"), "sheet");
  for (const need of ["const TAB_HEIGHT = 35;", "function inkOn(hex) {", "function mix(background, foreground, weight) {"]) assert.ok(block?.includes(need), need);
  assert.deepEqual(runsNotIn(block, source, []), []);
  const lines = new Set(source.split("\n").map((l) => l.trim()));
  const taken = BAR_LINES.filter(([, , from]) => from === "sheet-tabs");
  assert.ok(taken.length > 0, "lines taken from sheet-tabs");
  assert.deepEqual(taken.filter(([sign, line]) => sign !== "+" || !lines.has(line.trim())), []);
});

const UPSTREAM_NOTICE = [["herdr changed its tabs mod", 'Port the change to the copy (mods/tab-bar): README, "herdr app".', "warning"]];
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

test("UI: at start the tab bar says when herdr's tabs mod is no longer its base, once a start, and nothing while it is", async () => {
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

const SHIPPED_MISSING = ["herdr has no tabs mod at mods/tabs any more", 'Check the copy (mods/tab-bar): README, "herdr app".', "warning"];
const BASE_MISSING = ["The copy of herdr's tabs mod (mods/tab-bar) has lost its base", 'Without upstream/main.js it cannot compare itself with herdr\'s tabs mod: README, "herdr app".', "warning"];

test("UI: at start the tab bar says when herdr's tabs mod or its own base is missing, and writes no warning to the log", async () => {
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
    ["herdr's failed", { [TABS_BASE]: base }, SHIPPED_TABS, "tab-bar: cannot compare with herdr's tabs mod: tabs/main.js: read broke", []],
    ["the base failed", { [SHIPPED_TABS]: `${base}// next\n` }, TABS_BASE, "tab-bar: cannot compare with herdr's tabs mod: tab-bar/upstream/main.js: read broke", []],
    ["herdr's failed, the base missing", {}, SHIPPED_TABS, "tab-bar: cannot compare with herdr's tabs mod: tabs/main.js: read broke", [BASE_MISSING]],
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

test("UI: under herdr-app check the tab bar compares nothing, looks for no mods and reads no settings", async () => {
  const host = fakeHost();
  const reads = [];
  host.readTextFile = async (path) => (reads.push(path), null);
  host.checking = () => true;
  const lines = await warnLines(() => tabBar({ host }));
  assert.deepEqual([reads, host.execs, lines, host.notes], [[], [], [], []]);
});

// ---- The buttons (mods/tab-bar/, its buttons block) ----

const SETTINGS_FILE = "/fake-home/tab-bar/settings.json";
const NOT_SAVED = "Tab bar: arrangement not saved";
const UNUSABLE = "Tab bar: settings unusable";
const NO_ICONS = "Tab bar: button icons not found";
const MOD_PROBLEMS = "Tab bar: problems in the mods' buttons";
// A long press that moved far enough to be a drag, in ms and px.
const DRAG = { ms: 500, dx: 40 };

function withMods(host, mods) {
  for (const [name, button] of Object.entries(mods)) {
    host.files[`/fake-home/mods/${name}/mod.json`] = JSON.stringify(button === undefined ? { place: "none" } : { place: "none", button });
  }
  return host;
}

// alpha and beta declare a button, plain none.
function buttonsHost() {
  const host = withMods(tabsHost(), {
    alpha: { label: "Zeta", icon: "z.svg", order: 50, action: "open" },
    beta: { label: "Beta", icon: "b.svg", action: { command: "tab.new", args: { name: "x" } } },
    plain: undefined,
  });
  host.files["/fake-home/mods/alpha/z.svg"] = "<svg/>";
  host.files["/fake-home/mods/beta/b.svg"] = "<svg/>";
  return host;
}

// localStorage outlives a test: a panel an earlier one left open is not restored here.
async function buttonsBar({ host = buttonsHost(), tree = () => null } = {}) {
  localStorage.removeItem("panels");
  const bar = await tabBar({ host, tree });
  bar.render();
  host.runs.splice(0);
  return bar;
}

const buttonIds = (bar) => byId(bar, "tab-buttons").kids.map((k) => k.with.id[0]);
const handlerOf = (el, kind, button = "left") => el.calls.find((c) => c[0] === kind && c[1] === button)?.[2];
const clickOf = (el) => el.calls.find((c) => c[0] === "on_click")?.[1];
const shows = (el) => el.kids.map((k) => (typeof k === "string" ? k : k.with.path?.[0] ?? k.kids[0]));
const savedSettings = (host) => JSON.parse(host.files[SETTINGS_FILE]);

// A press of `mouse` frozen in time: `at(ms)` moves the clock, `over(id, …)`
// the pointer over the element of that id, `dx` px from the press and at `x`
// of its 100 px width, with `held` the button held (the pressed one unless
// given, false for none). `release(id, …)` lets go over the element of that
// id, or over the bar's background for null, as herdr passes it on: to the
// bar's window observer first, then to the element, then to the bar; with
// `outside`, a point against the bar's box, the observer alone hears it.
// `release` answers how often it asked for a redraw.
const BAR_BOX = { x: 0, y: 0, width: 1000, height: 42 };
async function heldDrag(render, from, body, mouse = "left") {
  let now = 1_000_000;
  const realNow = Date.now;
  Date.now = () => now;
  try {
    handlerOf(byId(render(), from), "on_mouse_down", mouse)({ button: mouse, click_count: 1, position: { x: 100, y: 10 } }, fakeCx());
    const over = (id, { dx = 40, x = 10, held = mouse } = {}) => {
      const move = byId(render(), id).calls.find((c) => c[0] === "on_mouse_move")?.[1];
      assert.ok(move, `${id} follows the pointer`);
      move({ position: { x: 100 + dx, y: 10 }, local_position: { x, y: 5 }, bounds: { x: 0, y: 0, width: 100, height: 26 }, pressed_button: held || undefined }, fakeCx());
    };
    const leave = (id) => byId(render(), id).calls.find((c) => c[0] === "on_hover")[1](false, fakeCx());
    const release = (id, { dx = 40, x = 10, outside = null } = {}) => {
      const bar = render();
      const position = outside ?? { x: 100 + dx, y: 10 };
      const up = { button: mouse, click_count: 1, position };
      const cx = fakeCx();
      handlerOf(bar, "on_window_mouse_up", mouse)({ ...up, local_position: position, bounds: BAR_BOX }, cx);
      if (outside) return cx.notified;
      if (id !== null) handlerOf(byId(bar, id), "on_mouse_up", mouse)?.({ ...up, local_position: { x, y: 5 }, bounds: { x: 0, y: 0, width: 100, height: 26 } }, cx);
      handlerOf(bar, "on_mouse_up", mouse)({ ...up, local_position: position, bounds: BAR_BOX }, cx);
      return cx.notified;
    };
    await body({ at: (ms) => (now = 1_000_000 + ms), over, leave, release });
  } finally {
    Date.now = realNow;
  }
  await settle();
}

// A left press on `from` and, `ms` later and `dx` px further right, its
// release on `to` at `x` of its 100 px width.
const gesture = (render, from, to, { ms = 0, dx = 0, x = 10 } = {}) => heldDrag(render, from, async ({ at, release }) => {
  at(ms);
  release(to, { dx, x });
});

test("UI: the tab bar shows Files, Changes and Board, then a button per mod whose mod.json declares one, by order and label, then ⋮; a declaration it cannot use is said in a warning and gets no button", async () => {
  const host = withMods(buttonsHost(), {
    broken: { label: "B", action: "sideways" },
    nolabel: { action: "open" },
    lasso: { label: "Lasso's own", action: "open" },
    "tab-bar": { label: "Me", action: "open" },
    blank: { label: "C", action: { command: " " } },
  });
  const { render } = await buttonsBar({ host });
  assert.deepEqual(buttonIds(render()), ["button-files", "button-changes", "board-open", "button-alpha", "button-beta", "buttons-more"]);
  assert.deepEqual(["button-files", "button-changes", "board-open", "button-alpha", "button-beta"].map((id) => shows(byId(render(), id))), [
    ["mods/files/file.svg", "Files"], ["mods/changes/changes.svg", "Changes"], ["mods/tab-bar/board.svg", "Lasso"], ["mods/alpha/z.svg", "Zeta"], ["mods/beta/b.svg", "Beta"],
  ]);
  assert.deepEqual(notices(host), [[MOD_PROBLEMS, [
    'mods/broken/mod.json, "button": "action" is neither "panel" nor "open" nor { "command", "args" }; no button',
    'mods/nolabel/mod.json, "button": "label" is empty or not text; no button',
    'mods/blank/mod.json, "button": "action" is neither "panel" nor "open" nor { "command", "args" }; no button',
  ].join("\n"), "warning"]]);
  host.sharedValues["workspace.panels"] = ["changes"];
  assert.deepEqual(buttonIds(render()), ["button-changes", "board-open", "button-alpha", "button-beta", "buttons-more"], "Files left out where the welcome left it out");
});

test("UI: a click on a button runs its action: Files and Changes show or hide their panel, open opens the mod, a command runs with its args, panel shows the mod's block in the side panel or says there is none", async () => {
  const host = withMods(buttonsHost(), { side: { label: "Side", action: "panel" }, lost: { label: "Lost", action: "panel" } });
  const tree = layerLayout("main");
  findById(tree, "panel-body").children.push({ id: "side-block", type: "block", content: { mod: "side" } });
  const { render } = await buttonsBar({ host, tree: () => tree });
  await gesture(render, "button-files", "button-files");
  assert.deepEqual(host.runs.splice(0), [["layout.select", { stack: "panel-body", child: "files" }], ["layout.show", { id: "panel" }]]);
  findById(tree, "panel").hidden = false;
  findById(tree, "panel-body").active = "files";
  await gesture(render, "button-files", "button-files");
  assert.deepEqual(host.runs.splice(0), [["layout.hide", { id: "panel" }]], "Files again hides it");
  await gesture(render, "button-alpha", "button-alpha");
  assert.deepEqual(host.runs.splice(0), [["mod.open", { name: "alpha" }]]);
  await gesture(render, "button-beta", "button-beta");
  assert.deepEqual(host.runs.splice(0), [["tab.new", { name: "x" }]]);
  await gesture(render, "button-side", "button-side");
  assert.deepEqual(host.runs.splice(0), [["layout.select", { stack: "panel-body", child: "side-block" }], ["layout.show", { id: "panel" }]]);
  assert.deepEqual(host.notes, []);
  await gesture(render, "button-lost", "button-lost");
  assert.deepEqual(host.runs.splice(0), []);
  assert.deepEqual(notices(host), [['No place for "Lost" in the side panel', "No block of the layout's panel-body stack shows the mod lost.", "error"]]);
});

test("UI: a button shows the count shared('mod-badges') holds for it, 99+ above 99, and none at 0 or for what is no number", async () => {
  const { host, render } = await buttonsBar();
  const badge = (id) => byId(render(), id).kids[2]?.kids[0] ?? null;
  host.sharedValues["mod-badges"] = { files: 3, lasso: 100, beta: 0, alpha: "5", changes: 99 };
  assert.deepEqual(["button-files", "board-open", "button-beta", "button-alpha", "button-changes"].map(badge), ["3", "99+", null, null, "99"]);
  host.sharedValues["mod-badges"] = { files: 0 };
  assert.equal(badge("button-files"), null);
});

test("UI: a button dragged onto another lands before or after it, by the half it is dropped on, and the order is written to the settings file and shared", async () => {
  const { host, render } = await buttonsBar();
  await gesture(render, "button-beta", "button-files", { ...DRAG, x: 10 });
  assert.deepEqual(host.writes.map((w) => [w.path, w.expected]), [[SETTINGS_FILE, null]]);
  assert.deepEqual(savedSettings(host), { order: ["beta", "files", "changes", "lasso", "alpha"], hidden: [] });
  assert.equal(host.sharedValues["tab-bar.settings"].text, host.files[SETTINGS_FILE]);
  assert.deepEqual(buttonIds(render()), ["button-beta", "button-files", "button-changes", "board-open", "button-alpha", "buttons-more"]);
  const before = host.files[SETTINGS_FILE];
  await gesture(render, "button-files", "button-alpha", { ...DRAG, x: 90 });
  assert.equal(host.writes.at(-1).expected, before);
  assert.deepEqual(savedSettings(host).order, ["beta", "changes", "lasso", "alpha", "files"]);
  assert.match(host.files[SETTINGS_FILE], /^\{\n {2}"order": \[\n/, "indented by two, by hand to edit");
  assert.deepEqual(host.notes, []);
});

const menuRows = (menu) => byId(menu, "buttons-menu").kids.map((k) => k.with.id?.[0] ?? k.kids[0]);

test("UI: a button dropped on ⋮ is hidden; a click on ⋮ opens the menu with the hidden buttons; a click there runs one and closes the menu, a pin brings one back to the front and keeps the menu open without it", async () => {
  const { host, render } = await buttonsBar();
  await gesture(render, "button-changes", "buttons-more", DRAG);
  assert.deepEqual(savedSettings(host), { hidden: ["changes"] });
  await gesture(render, "button-beta", "buttons-more", DRAG);
  assert.deepEqual(buttonIds(render()), ["button-files", "board-open", "button-alpha", "buttons-more"]);
  await gesture(render, "buttons-more", "buttons-more");
  const spec = host.overlays.at(-1);
  assert.deepEqual([spec.mod, spec.kind, spec.props.menu.buttons.map((b) => b.id)], ["tab-bar", "popup", ["changes", "beta"]]);

  host.propsValue = { ...spec.props, overlay: "overlay-1" };
  const menu = await tabBar({ host });
  const shown = menu.render();
  assert.deepEqual(menuRows(shown), ["menu-beta", "menu-changes"]);
  assert.deepEqual(shows(byId(shown, "menu-changes")).slice(0, 1), ["mods/changes/changes.svg"]);
  clickOf(byId(shown, "menu-changes"))({}, fakeCx());
  assert.deepEqual([host.closed.splice(0), host.runs.splice(0)], [["overlay-1"], [["layout.select", { stack: "panel-body", child: "changes" }], ["layout.show", { id: "panel" }]]], "a click runs it and closes the menu");
  const drawnAt = [];
  const pin = (id) => {
    const cx = fakeCx();
    cx.notify = () => drawnAt.push(menuRows(menu.render()));
    clickOf(byId(menu.render(), `pin-${id}`))({}, cx);
  };
  pin("changes");
  await settle();
  assert.deepEqual(savedSettings(host), { hidden: ["beta"], order: ["changes", "files", "lasso", "alpha", "beta"] });
  assert.deepEqual([host.closed, drawnAt.at(-1)], [[], ["menu-beta"]], "the menu stays open, drawn again without the pinned one");
  pin("beta");
  await settle();
  assert.deepEqual(savedSettings(host), { hidden: [], order: ["beta", "changes", "files", "lasso", "alpha"] });
  assert.deepEqual([host.closed, drawnAt.at(-1)], [[], ["No hidden buttons"]], "none left");
  host.propsValue = {};
  assert.deepEqual(buttonIds(render()), ["button-beta", "button-changes", "button-files", "board-open", "button-alpha", "buttons-more"], "the bar follows the menu's writes");
  assert.deepEqual(host.notes, []);
});

test("UI: a pin the ⋮ menu cannot write keeps the menu open with the button and its pin", async () => {
  const { host, render } = await buttonsBar();
  await gesture(render, "button-changes", "buttons-more", DRAG);
  await gesture(render, "buttons-more", "buttons-more");
  host.propsValue = { ...host.overlays.at(-1).props, overlay: "overlay-1" };
  const menu = await tabBar({ host });
  host.files[SETTINGS_FILE] = "{";
  clickOf(byId(menu.render(), "pin-changes"))({}, fakeCx());
  await settle();
  host.propsValue = {};
  const shown = menu.render();
  assert.deepEqual([host.closed, menuRows(shown), Boolean(byId(shown, "pin-changes"))], [[], ["menu-changes"], true]);
  assert.deepEqual(notices(host).map((n) => n[0]), ["Tab bar: arrangement not saved"]);
});

function stageOf(bar) {
  const chips = byId(bar, "tab-buttons").kids.filter((k) => k.with.id[0] !== "buttons-more");
  if (!chips.length) return "none";
  const labelled = chips.map((k) => k.kids.some((kid) => typeof kid === "string"));
  assert.ok(labelled.every((l) => l === labelled[0]), "every button in one stage");
  return labelled[0] ? "labels" : "icons";
}

test("UI: the buttons show their labels while the tabs keep 110 px beside them, as herdr's sheet-tabs does with Files and Changes, else their icons alone, else none; in px at the window's zoom", async () => {
  const { host, render } = await buttonsBar();
  const at = (width) => {
    resizeBar(render(), width);
    return stageOf(render());
  };
  assert.deepEqual([at(1000), at(500), at(300)], ["labels", "icons", "none"]);
  assert.deepEqual(buttonIds(render()), ["buttons-more"], "⋮ stays");
  assert.deepEqual(buttonIds((resizeBar(render(), 500), render())), ["button-files", "button-changes", "board-open", "button-alpha", "button-beta", "buttons-more"], "the icons in the buttons' order");
  const chip = byId(render(), "button-alpha");
  assert.deepEqual([shows(chip), chip.with.tooltip, chip.with.accessibility_label], [["mods/alpha/z.svg"], ["Zeta"], ["Zeta"]], "an icon alone, named for the pointer and screen readers");
  host.sharedValues["mod-badges"] = { alpha: 3 };
  assert.deepEqual(shows(byId(render(), "button-alpha")), ["mods/alpha/z.svg", "3"], "an icon keeps its count");
  delete host.sharedValues["mod-badges"];
  await gesture(render, "button-alpha", "button-alpha");
  assert.deepEqual(host.runs.splice(0), [["mod.open", { name: "alpha" }]], "an icon runs its button");
  host.settings = () => ({ zoom: 2 });
  assert.deepEqual([at(1118), at(1117)], ["labels", "icons"]);
});

test("UI: the buttons' stages change where sheet-tabs' room math puts them: Files 64 px and Changes 86 with their labels as in sheet-tabs, another label 38 and 7 a letter, an icon 32, a count 24, each with 3 of gap, beside + and ⋮ of 28, the margins, the window buttons and Show sidebar; a px less is the next stage", async () => {
  // Files 67, Changes 89, Lasso 76, Zeta 69, Beta 69 with their labels; 35 each as icons.
  const cases = [
    ["no window buttons", {}, 559, 364],
    ["linux's window buttons", { window: { platform: "linux", buttons: true } }, 657, 462],
    ["windows' window buttons", { window: { platform: "windows", buttons: true } }, 675, 480],
    ["the sidebar hidden", { tree: sidebarHidden }, 587, 392],
    ["a count on Files", { badges: { files: 3 } }, 583, 388],
    ["Files relabelled Dateien", { settings: { buttons: { files: { label: "Dateien" } } } }, 582, 364],
    ["Lasso hidden", { settings: { hidden: ["lasso"] } }, 483, 329],
    ["Zeta relabelled constructor", { settings: { buttons: { alpha: { label: "constructor" } } } }, 608, 364],
  ];
  for (const [name, { window: win = null, tree = () => null, badges, settings }, labels, icons] of cases) {
    const host = buttonsHost();
    if (settings) host.files[SETTINGS_FILE] = JSON.stringify(settings);
    const { render } = await buttonsBar({ host, tree });
    host.window = () => win;
    if (badges) host.sharedValues["mod-badges"] = badges;
    const at = (width) => {
      resizeBar(render(), width);
      return stageOf(render());
    };
    assert.deepEqual([at(labels), at(labels - 1), at(icons), at(icons - 1)], ["labels", "icons", "icons", "none"], name);
  }
});

test("UI: the shown tab takes the room left beside the buttons as its widest and keeps its name as a tooltip; with fewer than 145 px its side padding narrows to 4 px and it drops its close button and its zoom and status marks, as herdr's sheet-tabs' does", async () => {
  const { host, render } = await buttonsBar();
  host.spaceList[0].tabs = [{ id: "t1", name: "one", named: true, active: false, status: "working" }, { id: "t2", name: "two", named: true, active: true, status: "done", zoomed: true }];
  const tabAt = (width) => {
    resizeBar(render(), width);
    const tab = byId(render(), "tab-t2");
    return { px: tab.with.px[0], gap: tab.with.gap[0], max_w: tab.with.max_w?.[0] ?? null, tooltip: tab.with.tooltip?.[0] ?? null, close: Boolean(byId(tab, "close-t2")), marks: tab.kids.length };
  };
  const full = { px: 13, gap: 7, tooltip: "two", close: true, marks: 4 };
  const squeezed = { px: 4, gap: 4, tooltip: "two", close: false, marks: 1 };
  // tabWidth: 449 px less with the labels, 254 less with the icons, 79 less without buttons.
  assert.deepEqual([tabAt(594), tabAt(593)], [{ ...full, max_w: 127 }, { ...squeezed, max_w: 126 }], "with the labels");
  assert.deepEqual([tabAt(399), tabAt(398)], [{ ...full, max_w: 127 }, { ...squeezed, max_w: 126 }], "with the icons");
  assert.deepEqual([tabAt(224), tabAt(223)], [{ ...full, max_w: 127 }, { ...squeezed, max_w: 126 }], "without buttons");
  assert.deepEqual(tabAt(140), { ...squeezed, max_w: 76 }, "compact: its 4 px margins, no 18 off the room");
  const t1 = byId(render(), "tab-t1");
  assert.equal(t1.kids.length, 2, "a tab not shown keeps its status mark");
  assert.equal(t1.with.max_w, undefined);
  resizeBar(render(), Infinity);
  assert.equal(byId(render(), "tab-t2").with.max_w, undefined, "no bound while the row's width is unknown");
});

test("UI: with fewer than 90 px left for the tabs and the buttons beside the full margins, the window buttons, + and ⋮ the row turns compact as herdr's sheet-tabs does: 4 px margins, window buttons of 20 px 4 apart and no gap before them, the shown tab without its feet and side padding", async () => {
  const { host, render } = await buttonsBar({ tree: () => personalLayout() });
  host.window = () => ({ platform: "linux", buttons: true });
  const rowAt = (width) => {
    resizeBar(render(), width);
    const bar = render();
    const captions = chainTo(bar, (e) => e.with.id?.[0] === "minimize").at(-2);
    const slot = byId(bar, "tab-slot-t2");
    return { pl: bar.with.pl[0], pr: bar.with.pr[0], caption: byId(bar, "minimize").with.size[0], ml: captions.with.ml[0], gap: captions.with.gap[0], feet: slot.kids.length - 1, px: slot.with.px?.[0] ?? null };
  };
  // compact: width - 11 - 12 - captions 98 - + 28 - ⋮ 28 < 90.
  assert.deepEqual([rowAt(267), rowAt(266)], [
    { pl: 11, pr: 12, caption: 22, ml: 16, gap: 8, feet: 2, px: 9 },
    { pl: 4, pr: 4, caption: 20, ml: 0, gap: 4, feet: 0, px: null },
  ]);
  host.window = () => ({ platform: "windows", buttons: true });
  resizeBar(render(), 200);
  assert.deepEqual(["minimize", "maximize", "close-window"].map((id) => [byId(render(), id).with.size[0], byId(render(), id).kids[0].with.size[0]]), [[20, 14], [20, 14], [20, 14]], "windows' too, its icons at 14");
});

test("UI: without a settings file the buttons keep their default order and nothing is said; a broken one is said, its defaults hold, even for what it would change, and it is never written", async () => {
  const quiet = await buttonsBar();
  assert.deepEqual([buttonIds(quiet.render()), quiet.host.notes], [["button-files", "button-changes", "board-open", "button-alpha", "button-beta", "buttons-more"], []]);
  for (const [text, problem] of [
    ["{", "not valid JSON"],
    ["[]", "not a JSON object"],
    ['{"order": ["beta"], "hidden": ["files"], "buttons": {"beta": {"label": "Bee"}}, "extra": 1}', 'unknown key "extra"'],
    ['{"order": "files"}', '"order" is not a list of button ids'],
    ['{"order": ["beta"], "hidden": [1]}', '"hidden" is not a list of button ids'],
    ['{"buttons": []}', '"buttons" is not an object'],
    ['{"order": ["beta"], "buttons": {"files": {"label": 3}}}', '"buttons"."files"."label" is empty or not text'],
    ['{"buttons": {"files": {"label": " "}}}', '"buttons"."files"."label" is empty or not text'],
    ['{"buttons": {"files": {"color": "red"}}}', '"buttons"."files": unknown key "color"'],
    ['{"hidden": ["files"], "buttons": {"files": {"icon": "/abs/board.svg"}}}', '"buttons"."files"."icon" is absolute or has a ".." part'],
    ['{"buttons": {"files": {"icon": "mods/../outside.svg"}}}', '"buttons"."files"."icon" is absolute or has a ".." part'],
  ]) {
    const host = buttonsHost();
    host.files[SETTINGS_FILE] = text;
    const { render } = await buttonsBar({ host });
    assert.deepEqual(buttonIds(render()), ["button-files", "button-changes", "board-open", "button-alpha", "button-beta", "buttons-more"], text);
    assert.equal(host.notes.length, 1, text);
    assert.equal(host.notes[0].title, UNUSABLE, text);
    assert.ok(host.notes[0].body.startsWith(`${SETTINGS_FILE}: ${problem}`), `${text}: ${host.notes[0].body}`);
    assert.ok(host.notes[0].body.endsWith(". Until it is fixed and the bar starts again or writes it, the defaults hold; while it is unusable, the bar does not write it."), host.notes[0].body);
    assert.deepEqual(shows(byId(render(), "button-files")), ["mods/files/file.svg", "Files"], text);
    await gesture(render, "button-beta", "button-files", DRAG);
    assert.deepEqual([host.writes, host.files[SETTINGS_FILE]], [[], text], text);
    assert.equal(host.notes[1].title, NOT_SAVED, text);
    assert.ok(host.notes[1].body.startsWith(`${SETTINGS_FILE}: ${problem}`), text);
  }
});

test("UI: a drag after a hand edit of the settings file keeps the edit and writes over what the file holds, read again when it changes under the write; a write that keeps failing is said", async () => {
  const host = buttonsHost();
  host.files[SETTINGS_FILE] = '{\n  "order": ["changes"]\n}\n';
  const { render } = await buttonsBar({ host });
  assert.deepEqual(buttonIds(render())[0], "button-changes", "read at start");
  const edited = '{ "hidden": ["alpha"], "buttons": { "beta": { "label": "Bee" } } }';
  host.files[SETTINGS_FILE] = edited;
  await gesture(render, "button-beta", "button-files", DRAG);
  assert.deepEqual(host.writes.map((w) => w.expected), [edited]);
  assert.deepEqual(savedSettings(host), { hidden: ["alpha"], buttons: { beta: { label: "Bee" } }, order: ["beta", "files", "changes", "lasso", "alpha"] });
  assert.deepEqual(buttonIds(render()), ["button-beta", "button-files", "button-changes", "board-open", "buttons-more"]);

  const write = host.writeTextFile;
  const meanwhile = '{ "hidden": ["lasso"] }';
  let raced = false;
  host.writeTextFile = async (path, text, expected) => {
    if (!raced) {
      raced = true;
      host.files[SETTINGS_FILE] = meanwhile;
    }
    return write(path, text, expected);
  };
  await gesture(render, "button-files", "buttons-more", DRAG);
  assert.deepEqual(host.writes.slice(1).map((w) => w.expected === meanwhile), [false, true], "refused, then over the file as it is now");
  assert.deepEqual(savedSettings(host), { hidden: ["lasso", "files"] });
  assert.deepEqual(host.notes, []);

  const now = host.files[SETTINGS_FILE];
  host.writeTextFile = async () => {
    throw new Error("disk full");
  };
  await gesture(render, "button-alpha", "buttons-more", DRAG);
  assert.equal(host.files[SETTINGS_FILE], now);
  assert.deepEqual(notices(host), [[NOT_SAVED, `${SETTINGS_FILE}: disk full`, "error"]]);
});

test("UI: settings.json gives a button another label and icon, a path under the app's folder or one of herdr's program icons; an icon that is not there gives way to the declared one, then the default, and one warning names them", async () => {
  const host = withMods(buttonsHost(), { gamma: { label: "Gamma", icon: "missing.svg", action: "open" } });
  host.files["/fake-home/icons/git.svg"] = "<svg/>";
  host.files["/fake-home/mods/beta/pic.png"] = "png";
  host.files[SETTINGS_FILE] = JSON.stringify({ buttons: {
    files: { label: "Dateien", icon: "git" },
    changes: { icon: "icons/nope.svg" },
    lasso: { label: "Brett" },
    alpha: { icon: "mods/alpha/gone.svg" },
    beta: { label: "Bee", icon: "mods/beta/pic.png" },
  } });
  const { render } = await buttonsBar({ host });
  assert.deepEqual(["button-files", "button-changes", "board-open", "button-alpha", "button-beta", "button-gamma"].map((id) => shows(byId(render(), id))), [
    ["icons/git.svg", "Dateien"],
    ["mods/changes/changes.svg", "Changes"],
    ["mods/tab-bar/board.svg", "Brett"],
    ["mods/alpha/z.svg", "Zeta"],
    ["mods/beta/pic.png", "Bee"],
    ["mods/tab-bar/mod.svg", "Gamma"],
  ]);
  assert.equal(byId(render(), "button-beta").kids[0].kind, "image", "a picture in its own colours");
  assert.deepEqual(byId(render(), "board-open").with.tooltip, ["Brett"]);
  assert.deepEqual(notices(host), [[NO_ICONS, ["/fake-home/icons/nope.svg", "/fake-home/mods/alpha/gone.svg", "/fake-home/mods/gamma/missing.svg"].join("\n"), "warning"]]);
});

test("UI: a tab dragged onto another moves there with tab.move, at that tab's place", async () => {
  const { host, render } = await buttonsBar();
  host.spaceList[0].tabs.push({ id: "t3", name: "three", named: true, active: false });
  await gesture(render, "tab-t1", "tab-t3", DRAG);
  assert.deepEqual(host.runs.splice(0), [["tab.move", { id: "t1", index: 3 }]]);
  await gesture(render, "tab-t3", "tab-t1", { ms: 500, dx: -40 });
  assert.deepEqual(host.runs.splice(0), [["tab.move", { id: "t3", index: 1 }]]);
});

test("UI: a quick press or one that hardly moves is a click, never a drag, for tabs and buttons alike, and so is a press the bar never saw released", async () => {
  const { host, render } = await buttonsBar();
  for (const [name, gest] of [["quick", { ms: 100, dx: 40 }], ["still", { ms: 500, dx: 5 }], ["stale", { ms: 20000, dx: 40 }]]) {
    await gesture(render, "tab-t1", "tab-t2", gest);
    assert.deepEqual(host.runs.splice(0), [["tab.select", { id: "t2" }]], name);
    await gesture(render, "button-beta", "button-files", gest);
    assert.deepEqual([host.runs.splice(0), host.writes], [[], []], `${name}: a click that slipped off its button runs nothing`);
  }
});

test("UI: a press held exactly 400 ms that moved exactly 12 px is a drag, for tabs and buttons alike; a ms or a px less is a click", async () => {
  const { host, render } = await buttonsBar();
  await gesture(render, "tab-t1", "tab-t2", { ms: 400, dx: 12 });
  assert.deepEqual(host.runs.splice(0), [["tab.move", { id: "t1", index: 2 }]]);
  await gesture(render, "button-beta", "button-files", { ms: 400, dx: 12 });
  assert.deepEqual(savedSettings(host).order, ["beta", "files", "changes", "lasso", "alpha"]);
  for (const gest of [{ ms: 399, dx: 40 }, { ms: 500, dx: 11.9 }]) {
    await gesture(render, "tab-t1", "tab-t2", gest);
    assert.deepEqual(host.runs.splice(0), [["tab.select", { id: "t2" }]], JSON.stringify(gest));
    await gesture(render, "button-files", "button-alpha", gest);
    assert.equal(host.writes.length, 1, JSON.stringify(gest));
  }
});

test("UI: a tab dragged and dropped on itself is a click on it", async () => {
  const { host, render } = await buttonsBar();
  await gesture(render, "tab-t1", "tab-t1", DRAG);
  assert.deepEqual(host.runs, [["tab.select", { id: "t1" }]]);
});

test("UI: a button pressed and released over a tab selects no tab and moves nothing; a press elsewhere released on ⋮ opens no menu", async () => {
  const { host, render } = await buttonsBar();
  for (const gest of [DRAG, {}]) {
    await gesture(render, "button-beta", "tab-t1", gest);
    assert.deepEqual([host.runs, host.writes], [[], []], JSON.stringify(gest));
  }
  await gesture(render, "tab-t1", "buttons-more", DRAG);
  await gesture(render, "button-beta", "buttons-more");
  handlerOf(byId(render(), "buttons-more"), "on_mouse_up")({ button: "left", click_count: 1, position: { x: 1, y: 1 } }, fakeCx());
  assert.deepEqual([host.overlays, host.runs, host.writes], [[], [], []]);
});

test("UI: a drag of the board button moves it like any other button and shows or hides nothing", async () => {
  const { host, render } = await buttonsBar({ tree: () => layerLayout("main") });
  await gesture(render, "board-open", "button-files", DRAG);
  assert.deepEqual(host.runs, []);
  assert.deepEqual(savedSettings(host).order, ["lasso", "files", "changes", "alpha", "beta"]);
  await gesture(render, "board-open", "buttons-more", DRAG);
  assert.deepEqual([host.runs, savedSettings(host).hidden], [[], ["lasso"]]);
});

test("UI: every button's press, ⋮'s too, starts no window drag", async () => {
  const { render } = await buttonsBar();
  const bar = render();
  for (const id of ["button-files", "button-changes", "board-open", "button-alpha", "button-beta", "buttons-more"]) {
    const presses = byId(bar, id).calls.filter((c) => c[0] === "on_mouse_down");
    assert.ok(presses.length, id);
    for (const [, button, handler] of presses) {
      const cx = fakeCx();
      handler({ button, click_count: 1, position: { x: 1, y: 1 } }, cx);
      assert.equal(cx.stopped, 1, `${id}, ${button}`);
    }
  }
});

test("UI: the side panel a mod's button shows is remembered per space, as Files and Changes are", async () => {
  const host = withMods(buttonsHost(), { side: { label: "Side", action: "panel" } });
  const tree = layerLayout("main");
  findById(tree, "panel-body").children.push({ id: "side-block", type: "block", content: { mod: "side" } });
  const { render } = await buttonsBar({ host, tree: () => tree });
  const s2 = { id: "s2", name: "y", active: false, tabs: [{ id: "t9", name: "nine", named: true, active: true }] };
  host.spaceList.push(s2);
  await gesture(render, "button-side", "button-side");
  assert.deepEqual(host.runs.splice(0), [["layout.select", { stack: "panel-body", child: "side-block" }], ["layout.show", { id: "panel" }]]);
  Object.assign(findById(tree, "panel"), { hidden: false });
  findById(tree, "panel-body").active = "side-block";
  render();
  [host.spaceList[0].active, s2.active] = [false, true];
  render();
  assert.deepEqual(host.runs.splice(0), [["layout.hide", { id: "panel" }]], "a space that never had a panel");
  findById(tree, "panel").hidden = true;
  render();
  [host.spaceList[0].active, s2.active] = [true, false];
  render();
  assert.deepEqual(host.runs.splice(0), [["layout.select", { stack: "panel-body", child: "side-block" }], ["layout.show", { id: "panel" }]], "back where Side was open");
});

test("UI: ⋮ lists the hidden buttons while the others show, and hands every button, in the buttons' order, to its menu once the bar has no room for them; a pin there only for the hidden ones, and a pinned one stays listed without it", async () => {
  const host = buttonsHost();
  host.files[SETTINGS_FILE] = JSON.stringify({ hidden: ["changes"] });
  const { render } = await buttonsBar({ host });
  let view, menu;
  const menuAt = async (width) => {
    resizeBar(render(), width);
    await gesture(render, "buttons-more", "buttons-more");
    host.propsValue = { ...host.overlays.at(-1).props, overlay: "overlay-1" };
    view = await tabBar({ host });
    menu = view.render();
    return host.overlays.at(-1).props.menu.buttons.map((b) => [b.id, Boolean(byId(menu, `pin-${b.id}`))]);
  };
  assert.deepEqual(await menuAt(1000), [["changes", true]], "with their labels");
  assert.deepEqual(await menuAt(400), [["changes", true]], "as icons");
  assert.deepEqual(await menuAt(300), [["files", false], ["changes", true], ["lasso", false], ["alpha", false], ["beta", false]], "none in the bar");
  host.runs.splice(0);
  clickOf(byId(menu, "menu-alpha"))({}, fakeCx());
  assert.deepEqual(host.runs, [["mod.open", { name: "alpha" }]], "one without a pin runs its button");
  host.closed.splice(0);
  clickOf(byId(menu, "pin-changes"))({}, fakeCx());
  await settle();
  host.propsValue = {};
  assert.deepEqual(savedSettings(host).hidden, [], "pinned");
  const pinned = view.render();
  assert.deepEqual([host.closed, menuRows(pinned).map((id) => [id, Boolean(byId(pinned, id.replace("menu-", "pin-")))])], [[], [["menu-beta", false], ["menu-changes", false], ["menu-files", false], ["menu-lasso", false], ["menu-alpha", false]]], "listed still, without its pin");
});

test("UI: buttons of the same order follow their labels, not their mods' folder names", async () => {
  const host = withMods(buttonsHost(), { zed: { label: "Aardvark", action: "open" } });
  const { render } = await buttonsBar({ host });
  assert.deepEqual(buttonIds(render()), ["button-files", "button-changes", "board-open", "button-alpha", "button-zed", "button-beta", "buttons-more"]);
});

test("UI: a drag keeps the ids in settings.json the bar does not know at the end of the order, in their order", async () => {
  const host = buttonsHost();
  host.files[SETTINGS_FILE] = '{"order": ["gone", "changes", "away"]}';
  const { render } = await buttonsBar({ host });
  await gesture(render, "button-beta", "button-files", DRAG);
  assert.deepEqual(savedSettings(host).order, ["changes", "beta", "files", "lasso", "alpha", "gone", "away"]);
});

test("UI: mods that cannot be listed are said in a warning; until the next start a drag or a pin keeps the ids settings.json orders where they are", async () => {
  for (const [name, fail, said] of [
    ["sh fails", async () => {
      throw new Error("spawn sh ENOENT");
    }, "Cannot list /fake-home/mods: spawn sh ENOENT"],
    ["sh exits 2", async () => ({ code: 2, stdout: "", stderr: "sh: 1: cannot open\n" }), "Cannot list /fake-home/mods: sh: 1: cannot open"],
  ]) {
    const host = buttonsHost();
    host.files[SETTINGS_FILE] = '{"order": ["alpha", "changes", "beta"]}';
    const real = host.exec;
    host.exec = (command, args) => (args[1].includes("basename") ? fail() : real(command, args));
    const { render } = await buttonsBar({ host });
    assert.deepEqual(buttonIds(render()), ["button-changes", "button-files", "board-open", "buttons-more"], name);
    assert.deepEqual(notices(host), [["Tab bar: mod buttons missing until the next start", said, "warning"]], name);
    await gesture(render, "button-files", "button-changes", DRAG);
    assert.deepEqual(savedSettings(host).order, ["alpha", "files", "changes", "beta", "lasso"], name);
    await gesture(render, "button-files", "buttons-more", DRAG);
    await gesture(render, "buttons-more", "buttons-more");
    host.propsValue = { ...host.overlays.at(-1).props, overlay: "overlay-1" };
    const menu = await tabBar({ host });
    clickOf(byId(menu.render(), "pin-files"))({}, fakeCx());
    await settle();
    host.propsValue = {};
    assert.deepEqual(savedSettings(host).order, ["files", "alpha", "changes", "beta", "lasso"], `${name}: the pin`);
  }
});

test("UI: a mod's icon is a path in its own folder, never under the app's folder; one that leaves it with .. or / or is empty is ignored, its button kept, and the warning names it", async () => {
  const host = withMods(buttonsHost(), {
    alpha: { label: "Zeta", icon: "img/z.svg", action: "open" },
    beta: { label: "Beta", icon: "icons/git.svg", action: "open" },
    gamma: { label: "Gamma", icon: "../outside.svg", action: "open" },
    delta: { label: "Delta", icon: "/abs/board.svg", action: "open" },
    epsilon: { label: "Epsilon", icon: " ", action: "open" },
  });
  for (const path of ["/fake-home/mods/alpha/img/z.svg", "/fake-home/icons/git.svg", "/fake-home/mods/gamma/../outside.svg", "/fake-home/../outside.svg", "/fake-home/mods/delta//abs/board.svg", "/fake-home//abs/board.svg", "/abs/board.svg"]) {
    host.files[path] = "<svg/>";
  }
  const { render } = await buttonsBar({ host });
  assert.deepEqual(["button-alpha", "button-beta", "button-gamma", "button-delta", "button-epsilon"].map((id) => shows(byId(render(), id))[0]), [
    "mods/alpha/img/z.svg", "mods/tab-bar/mod.svg", "mods/tab-bar/mod.svg", "mods/tab-bar/mod.svg", "mods/tab-bar/mod.svg",
  ]);
  assert.deepEqual(notices(host), [
    [MOD_PROBLEMS, [
      'mods/gamma/mod.json, "button": "icon" is absolute or has a ".." part; the icon is ignored',
      'mods/delta/mod.json, "button": "icon" is absolute or has a ".." part; the icon is ignored',
      'mods/epsilon/mod.json, "button": "icon" is empty; the icon is ignored',
    ].join("\n"), "warning"],
    [NO_ICONS, "/fake-home/mods/beta/icons/git.svg", "warning"],
  ]);
});

test("UI: icons a hand edit names are looked for at the next write, the missing ones said, and a second bar takes the write over with what was found", async () => {
  const host = buttonsHost();
  host.files["/fake-home/icons/git.svg"] = "<svg/>";
  const first = await buttonsBar({ host });
  const second = await buttonsBar({ host });
  host.files[SETTINGS_FILE] = '{ "buttons": { "files": { "icon": "git" }, "changes": { "icon": "icons/none.svg" } } }';
  await gesture(first.render, "button-beta", "button-files", DRAG);
  assert.deepEqual(["button-files", "button-changes"].map((id) => shows(byId(first.render(), id))[0]), ["icons/git.svg", "mods/changes/changes.svg"]);
  assert.deepEqual(notices(host), [[NO_ICONS, "/fake-home/icons/none.svg", "warning"]]);
  assert.deepEqual(shows(byId(second.render(), "button-files")), ["icons/git.svg", "Files"], "the second bar");
});

test("UI: icons the bar cannot look for are said in a warning; a button shows an icon already found, else its own or the default one, until a button is moved, hidden or pinned", async () => {
  for (const [name, fail, said] of [
    ["sh fails", async () => {
      throw new Error("spawn sh ENOENT");
    }, "spawn sh ENOENT"],
    ["sh exits 2", async () => ({ code: 2, stdout: "", stderr: "sh: 1: cannot open\n" }), "sh: 1: cannot open"],
  ]) {
    const host = buttonsHost();
    host.files["/fake-home/icons/git.svg"] = "<svg/>";
    host.files[SETTINGS_FILE] = '{ "buttons": { "files": { "icon": "git" } } }';
    const real = host.exec;
    host.exec = (command, args) => (args[1].includes("basename") ? real(command, args) : fail());
    const { render } = await buttonsBar({ host });
    assert.deepEqual(["button-files", "button-alpha"].map((id) => shows(byId(render(), id))[0]), ["mods/files/file.svg", "mods/tab-bar/mod.svg"], name);
    assert.deepEqual(notices(host), [["Tab bar: cannot look for the buttons' icons", `${said}. A button shows the first of its icons already found, else its own icon (built-in) or the default one (mod); the bar looks again when a button is moved, hidden or pinned, or when it starts.`, "warning"]], name);
    host.exec = real;
    await gesture(render, "button-beta", "button-files", DRAG);
    assert.deepEqual(["button-files", "button-alpha"].map((id) => shows(byId(render(), id))[0]), ["icons/git.svg", "mods/alpha/z.svg"], `${name}: the next drag`);
    assert.equal(host.notes.length, 1, `${name}: nothing more said`);
  }
});

test("the scripts that list the mods and look for the icons do so under a real sh, in the repo's mods folder", async () => {
  const home = resolve(modsDir, "..");
  const host = tabsHost();
  host.appHome = () => home;
  host.files[`${home}/tab-bar/settings.json`] = JSON.stringify({ buttons: {
    files: { icon: "mods/tab-bar/board.svg" },
    changes: { icon: "mods/tab-bar/upstream" },
    lasso: { icon: "mods/tab-bar/no such.svg" },
  } });
  const outputs = [];
  host.exec = async (command, args) => {
    const r = spawnSync(command, args, { encoding: "utf8" });
    outputs.push(r.stdout);
    return { code: r.status, stdout: r.stdout, stderr: r.stderr };
  };
  const { render } = await buttonsBar({ host });
  const withJson = readdirSync(modsDir).filter((d) => existsSync(join(modsDir, d, "mod.json")));
  assert.deepEqual(outputs[0].split("\n").filter(Boolean).sort(), withJson.sort());
  assert.deepEqual(outputs[1], `${home}/mods/tab-bar/board.svg\n`);
  assert.deepEqual(["button-files", "button-changes", "board-open"].map((id) => shows(byId(render(), id))[0]), ["mods/tab-bar/board.svg", "mods/changes/changes.svg", "mods/tab-bar/board.svg"]);
});

const follows = (render, id) => byId(render(), id).calls.some((c) => c[0] === "on_mouse_move");

// Where the bar draws the drop line: the id of the element that holds it,
// the side and how far out.
function dropLines(bar) {
  const found = [];
  const walk = (el) => {
    if (!el || typeof el === "string") return;
    const line = el.kids.find((k) => typeof k !== "string" && k.with.id?.[0] === "drop-line");
    if (line) found.push([el.with.id[0], el.with.relative ? "relative" : null, line.with.left ? ["before", line.with.left[0]] : ["after", line.with.right[0]], line.with.absolute ? "absolute" : null]);
    el.kids.forEach(walk);
  };
  walk(bar);
  return found;
}

test("UI: while a button is dragged a line shows where it would land, before or after the button under the pointer by its half, and ⋮ is marked when under it; nothing shows before the press is a drag, over the dragged button, without the left button held, once the pointer leaves, or after the drop", async () => {
  const { host, render } = await buttonsBar();
  const moreLook = () => {
    const el = byId(render(), "buttons-more");
    return [el.with.bg?.[0] ?? null, el.with.border_color?.[0] ?? null];
  };
  await heldDrag(render, "button-beta", async ({ at, over, leave, release }) => {
    at(100);
    over("button-files");
    assert.deepEqual(dropLines(render()), [], "too soon");
    at(500);
    over("button-files", { dx: 5 });
    assert.deepEqual(dropLines(render()), [], "too close");
    over("button-files", { x: 10 });
    assert.deepEqual(dropLines(render()), [["button-files", "relative", ["before", -2.5], "absolute"]]);
    over("button-files", { x: 90 });
    assert.deepEqual(dropLines(render()), [["button-files", "relative", ["after", -2.5], "absolute"]]);
    over("button-beta", { x: 90 });
    assert.deepEqual(dropLines(render()), [], "over itself");
    over("button-alpha", { x: 90, held: false });
    assert.deepEqual(dropLines(render()), [], "no button held");
    over("board-open", { x: 90 });
    assert.deepEqual(dropLines(render()), [["board-open", "relative", ["after", -2.5], "absolute"]]);
    leave("board-open");
    assert.deepEqual(dropLines(render()), [], "the pointer left");
    assert.deepEqual(moreLook(), [null, null]);
    over("buttons-more");
    assert.deepEqual([moreLook(), dropLines(render())], [["#selected", "#accent"], []], "⋮");
    leave("buttons-more");
    assert.deepEqual(moreLook(), [null, null], "⋮ left");
    over("button-alpha", { x: 90 });
    assert.equal(release("button-alpha", { x: 90 }), 1, "the drop draws the bar again");
  });
  assert.deepEqual(dropLines(render()), [], "after the drop");
  assert.deepEqual(savedSettings(host).order, ["files", "changes", "lasso", "alpha", "beta"], "where the line showed");
});

test("UI: while a tab is dragged a line shows where it would land, on the edge between two tabs, which have no gap: after the tab under the pointer when it came from its left, before it from its right, inside the first and the last tab, where the tab row can clip; buttons take no tab", async () => {
  const { host, render } = await buttonsBar();
  host.spaceList[0].tabs.push({ id: "t3", name: "three", named: true, active: false });
  assert.equal(follows(render, "tab-t1"), false, "no press, nothing follows the pointer");
  await heldDrag(render, "tab-t1", async ({ at, over, release }) => {
    at(500);
    over("tab-t2");
    assert.deepEqual(dropLines(render()), [["tab-t2", "relative", ["after", -1], "absolute"]], "on the edge between two tabs");
    over("tab-t3");
    assert.deepEqual(dropLines(render()), [["tab-t3", "relative", ["after", 0], "absolute"]], "the last tab");
    over("tab-t1");
    assert.deepEqual(dropLines(render()), [], "over itself");
    assert.equal(follows(render, "button-files"), false, "a button");
    over("tab-t3");
    release("tab-t3");
  });
  assert.deepEqual(host.runs.splice(0), [["tab.move", { id: "t1", index: 3 }]]);
  await heldDrag(render, "tab-t3", async ({ at, over }) => {
    at(500);
    over("tab-t2");
    assert.deepEqual(dropLines(render()), [["tab-t2", "relative", ["before", -1], "absolute"]], "on the edge between two tabs");
    over("tab-t1");
    assert.deepEqual(dropLines(render()), [["tab-t1", "relative", ["before", 0], "absolute"]], "the first tab");
  });
});

test("UI: a press let go over the bar's background or outside the bar ends there: its drop line goes, and a later move or release over the bar that the bar saw no press for marks, moves and runs nothing", async () => {
  const { host, render } = await buttonsBar();
  for (const [name, where] of [["the background", null], ["above the bar", { x: 300, y: -1 }], ["below the bar", { x: 300, y: 42 }], ["left of the bar", { x: -1, y: 10 }], ["right of the bar", { x: 1000, y: 10 }]]) {
    await heldDrag(render, "button-beta", async ({ at, over, release }) => {
      at(500);
      over("button-files");
      assert.equal(dropLines(render()).length, 1, name);
      assert.equal(release(null, { outside: where }), 1, `${name}: the release draws the bar again`);
      assert.deepEqual(dropLines(render()), [], name);
      assert.equal(follows(render, "button-alpha"), false, `${name}: nothing follows the pointer`);
      release("button-alpha", { x: 90 });
    });
    assert.deepEqual([host.runs, host.writes, host.notes], [[], [], []], name);
  }
});

test("UI: a right or middle press on the board button that is held and moved stays a click: let go on Board it shows the board, elsewhere it marks, moves and runs nothing and ends there", async () => {
  for (const mouse of ["right", "middle"]) {
    const { host, render } = await buttonsBar({ tree: () => layerLayout("main") });
    await heldDrag(render, "board-open", async ({ at, over, release }) => {
      at(500);
      over("button-files");
      assert.deepEqual(dropLines(render()), [], mouse);
      release("button-files");
      assert.equal(follows(render, "button-changes"), false, `${mouse}: the press ended`);
    }, mouse);
    assert.deepEqual([host.runs, host.writes], [[], []], mouse);
    await heldDrag(render, "board-open", async ({ at, over, release }) => {
      at(500);
      over("button-files");
      release("board-open");
    }, mouse);
    assert.deepEqual(host.runs.splice(0), SHOW_BOARD, mouse);
  }
});

test("UI: the ⋮ menu takes over the icons the bar looked for: a pin there looks for none again and names a missing one no second time", async () => {
  const host = withMods(buttonsHost(), { gamma: { label: "Gamma", icon: "missing.svg", action: "open" } });
  const { render } = await buttonsBar({ host });
  await gesture(render, "button-gamma", "buttons-more", DRAG);
  await gesture(render, "buttons-more", "buttons-more");
  host.propsValue = { ...host.overlays.at(-1).props, overlay: "overlay-1" };
  const menu = await tabBar({ host });
  clickOf(byId(menu.render(), "pin-gamma"))({}, fakeCx());
  await settle();
  host.propsValue = {};
  assert.equal(savedSettings(host).order[0], "gamma", "pinned");
  assert.equal(host.execs.filter((x) => x[2].includes("printf")).length, 1, "one look for the icons");
  assert.deepEqual(notices(host), [[NO_ICONS, "/fake-home/mods/gamma/missing.svg", "warning"]]);
});
