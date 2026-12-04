// Tests for the herdr leader mod (herdr-app/.config/herdr-app/mods/leader/main.js):
// how Tab, shift-Tab and Esc reach it, and what focus-history records for the
// leader's Tab, driven through the Leader and FocusHistory classes with a fake
// herdr. Run with `mise run herdr-leader-test` (README, "herdr app"), or from
// the repo root with `node --test tests/herdr-app/leader.test.mjs`.
//
// The mods import "gpui-kit", "gpui-base" and "herdr", which only herdr
// provides. A resolve/load hook hands node a stand-in for each that exports
// every name the importing mod asks for: View as an empty class, everything else as a
// function that calls the fake host a test puts in globalThis.__leaderHost,
// and throws when there is none. Elements (div, h_flex, v_flex) record the
// builder calls made on them, so a test can find the handlers render
// registered. LEADER_MAIN points the tests at another copy of main.js (to see
// a test fail against a broken one), FOCUS_HISTORY_MAIN at another copy of
// mods/focus-history/main.js, whose record of the focus the leader's Tab
// reads and whose render the tests here drive too.
//
// README, "herdr app", says what these tests check. That the leader's
// bindings come before herdr's own bindings of those keys is the app's
// behaviour, which no test here covers.

import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { registerHooks } from "node:module";
import { join, dirname, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { scrollCallsIn } from "./herdr-stub.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const modDir = resolve(here, "../../herdr-app/.config/herdr-app/mods/leader");
const mainPath = process.env.LEADER_MAIN ? resolve(process.env.LEADER_MAIN) : join(modDir, "main.js");
const historyPath = process.env.FOCUS_HISTORY_MAIN
  ? resolve(process.env.FOCUS_HISTORY_MAIN)
  : resolve(here, "../../herdr-app/.config/herdr-app/mods/focus-history/main.js");
const keysPath = resolve(here, "../../herdr-app/.config/herdr-app/keys.json");
const personalPath = resolve(here, "../../herdr-app/.config/herdr-app/layouts/personal.json");
const STUBBED = new Set(["gpui-kit", "gpui-base", "herdr"]);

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
        const h = globalThis.__leaderHost?.[name];
        if (!h) throw new Error(\`${specifier} \${name} is not available under node\`);
        return h(...a);
      };`,
      ...list
        .split(",")
        .filter(Boolean)
        .map((n) => (n === "View" ? "export class View {}" : `export const ${n} = call("${n}");`)),
    ].join("\n");
    return { format: "module", source, shortCircuit: true };
  },
});

const leaderModule = await import(pathToFileURL(mainPath).href);
const historyModule = await import(pathToFileURL(historyPath).href);

// mise run herdr-leader-test sets LEADER_TEST_PERMISSION; then node must run
// under its permission model, and this test fails rather than skips.
const underTask = Boolean(process.env.LEADER_TEST_PERMISSION);
test("under mise run herdr-leader-test reads stay in the repo and nothing is written", { skip: !underTask && !process.permission && "node runs without --permission" }, () => {
  assert.ok(process.permission, "LEADER_TEST_PERMISSION is set but node runs without --permission");
  assert.equal(process.permission.has("fs.read", join(process.env.HOME, ".bashrc")), false);
  assert.equal(process.permission.has("fs.write", process.env.HOME), false);
  assert.equal(process.permission.has("fs.write", modDir), false);
  assert.equal(process.permission.has("fs.read", mainPath), true);
});

test("the leader and focus-history ask for no scroll area, by scrollCallsIn in herdr-stub.mjs: the tests here record calls and draw no tree the scroll height check could read. It sees only a scroll call or lazy list written out by its name in their source, none reached another way", () => {
  for (const path of [mainPath, historyPath]) assert.deepEqual(scrollCallsIn(readFileSync(path, "utf8")), [], path);
});

// An element that records every builder call and returns itself.
function element() {
  const calls = [];
  const el = new Proxy({}, {
    get: (_t, name) => (name === "calls" ? calls : (...args) => (calls.push([name, ...args]), el)),
  });
  return el;
}
const callsOf = (el, name) => el.calls.filter((c) => c[0] === name).map((c) => c.slice(1));

const SOCKET = "/tmp/tmux-1000/default";
const TTY = "/dev/pts/7";

// A layout with the shown tab, a status bar mod and, unless `history` is
// false, the empty block that keeps focus-history running, as
// layouts/personal.json has them.
function historyLayout(history = true) {
  const children = [
    { id: "tab", type: "block", content: { tab: "active" } },
    { id: "status", type: "block", content: { mod: "status-bar" }, size: { px: 28 } },
  ];
  if (history) children.push({ id: "focus-history", type: "block", content: { mod: "focus-history" }, size: { px: 0 } });
  return { id: "root", type: "row", children };
}
const HISTORY_LAYOUT = historyLayout();
const NOT_RECORDING = "Focus history is not recording here";

// The fake herdr: two panes, p1 focused after p2; a tmux with prefix C-Space
// on terminal t1, none of whose keys repeat. `history` is what
// focus-history recorded, `focusedPane` the pane focused() names (null: a
// layout terminal block has the focus), `layout` what layout() returns (by
// default one with a focus-history block). `leaderState` is what
// focus-history left in shared("leader.state") before the leader started;
// host.command(name) hands the leader a key command (leader.<name>).
// `failRun`: a command run() throws for.
function fakeHost({ history = { current: "p1", previous: "p2" }, focusedPane = "p1", layout = HISTORY_LAYOUT, leaderState = null, failRun = null } = {}) {
  const shared = new Map([["focus.history", history], ["leader.state", leaderState]]);
  const waiting = [];
  const host = {
    runs: [],
    notes: [],
    closed: [],
    sent: [],
    shared: (key) => shared.get(key) ?? null,
    setShared: (key, value) => shared.set(key, value),
    run: (name, args) => {
      if (name === failRun) throw new Error(`${name} broke`);
      host.runs.push([name, args]);
    },
    notify: (n) => host.notes.push(n),
    props: () => ({ overlay: "mod-leader" }),
    closeOverlay: (id) => host.closed.push(id),
    checking: () => false,
    nextCommand: () => new Promise((resolve) => waiting.push(resolve)),
    command: async (name) => {
      await settle();
      assert.ok(waiting.length, `nobody waits for ${name}`);
      waiting.shift()(name);
      await settle();
    },
    panes: () => [{ pane: "p1" }, { pane: "p2" }],
    spaces: () => [],
    machines: () => [{ name: null, layout: "ready" }],
    focused: () => ({ pane: focusedPane, terminal: "t1", shown: null }),
    theme: () => ({}),
    layout: () => layout,
    options: {},
    layoutOptions: () => host.options,
    window: () => ({ platform: "linux" }),
    hc: async () => ({ code: 0, stdout: JSON.stringify({ pid: 4242, foreground: { argv: ["bash"], pid: 4242 } }), stderr: "" }),
    exec: async (tool, args) => {
      if (tool === "sh") return { code: 0, stdout: `${SOCKET}\n${TTY}\nC-Space\n500\n0\n\n`, stderr: "" };
      if (tool === "tmux") host.sent.push(args.slice(args.indexOf(TTY) + 1));
      return { code: 0, stdout: "", stderr: "" };
    },
    div: element,
    h_flex: element,
    v_flex: element,
  };
  return host;
}

// bind_keys: what the fake keymap does with the bindings; by default it
// takes them all.
function fakeCx(bindKeys = (bindings) => bindings.length) {
  const cx = {
    bound: [],
    stopped: 0,
    focus_handle: () => ({ focus() {} }),
    bind_keys: (bindings) => (cx.bound.push(...bindings), bindKeys(bindings)),
    spawn: (fn) => Promise.resolve().then(() => fn(cx)),
    timer: { after() {}, every() {} },
    notify() {},
    stop_propagation: () => cx.stopped++,
  };
  return cx;
}

async function settle() {
  for (let i = 0; i < 30; i++) await new Promise((r) => setImmediate(r));
}

// `host`: a fake herdr made beforehand, in place of fakeHost(options).
async function openLeader({ bindKeys, host = null, ...options } = {}) {
  host ??= fakeHost(options);
  globalThis.__leaderHost = host;
  const leader = new leaderModule.default();
  const cx = fakeCx(bindKeys);
  leader.init({}, cx);
  await settle();
  return { leader, cx, host };
}

const PLAIN = { shift: false, control: false, alt: false, platform: false, function: false };
// Each key the leader binds, as GPUI hands it to on_key_down.
const KEY = {
  tab: { key: "tab", keystroke: "tab", modifiers: PLAIN },
  "shift-tab": { key: "tab", keystroke: "shift-tab", modifiers: { ...PLAIN, shift: true } },
  escape: { key: "escape", keystroke: "escape", modifiers: PLAIN },
};
const X = { key: "x", keystroke: "x", key_char: "x", modifiers: PLAIN };

// A key as GPUI hands it to the root's on_key_down.
async function pressRaw(leader, cx, event) {
  const [handler] = callsOf(leader.render(cx), "on_key_down").map(([h]) => h);
  assert.ok(handler, "the root has no on_key_down");
  handler(event, cx);
  await settle();
}

// The root's handler for the action bound to `keystroke`, as GPUI runs it
// when that binding matches. GPUI dispatches a matching binding's action
// first and gives the key to on_key_down only when no action stopped it
// (window.rs, dispatch_key_event); there an action stops by default in the
// bubble phase. This stand-in is stricter: an action that doesn't call
// stop_propagation goes on to on_key_down as the same key, so a key handled
// twice shows in the results.
async function pressBound(leader, cx, keystroke) {
  const binding = cx.bound.find((b) => b.keystroke === keystroke);
  assert.ok(binding, `no binding for ${keystroke}`);
  const handler = callsOf(leader.render(cx), "on_action").find(([action]) => action === binding.action)?.[1];
  assert.ok(handler, `the root has no handler for ${binding.action}`);
  const stopped = cx.stopped;
  handler({ action: binding.action }, cx);
  await settle();
  if (cx.stopped === stopped) await pressRaw(leader, cx, KEY[keystroke]);
}

const BOUND = ["tab", "shift-tab", "escape"];

test("the leader binds tab, shift-tab and escape in the key context its root declares, and handles each action", async () => {
  const { leader, cx } = await openLeader();
  assert.deepEqual(cx.bound.map((b) => b.keystroke), BOUND);
  const root = leader.render(cx);
  const contexts = callsOf(root, "key_context").map(([c]) => c);
  assert.equal(contexts.length, 1);
  for (const b of cx.bound) assert.equal(b.context, contexts[0], b.keystroke);
  const handled = callsOf(root, "on_action").map(([action]) => action);
  for (const b of cx.bound) assert.ok(handled.includes(b.action), `no handler for ${b.action}`);
});

test("every leader that opens binds its keys again", async () => {
  const first = await openLeader();
  const second = await openLeader();
  assert.deepEqual(first.cx.bound.map((b) => b.keystroke), BOUND);
  assert.deepEqual(second.cx.bound, first.cx.bound);
});

for (const [name, bindKeys, title, reason] of [
  ["throws", () => { throw new Error("bad keystroke"); }, "Leader: Tab, shift-Tab and Esc not bound", "bad keystroke"],
  ["adds fewer than asked", () => 2, "Leader: Tab, shift-Tab and Esc not all bound", "2 of 3 bindings added"],
]) {
  test(`a bind_keys that ${name} is said in a toast; Esc and a second ctrl-space still work`, async () => {
    const { host } = await openLeader({ bindKeys });
    assert.deepEqual(host.notes.map((n) => [n.title, n.body, n.level]), [[title, reason, "error"]]);
    await host.command("escape");
    assert.deepEqual(host.closed, ["mod-leader"]);

    const again = await openLeader({ bindKeys });
    await again.host.command("send_prefix");
    await pressRaw(again.leader, again.cx, X);
    assert.deepEqual(again.host.sent, [["C-Space", "x"]]);
  });
}

for (const [how, press] of [
  ["through its binding", (leader, cx, keystroke) => pressBound(leader, cx, keystroke)],
  ["as a key", (leader, cx, keystroke) => pressRaw(leader, cx, KEY[keystroke])],
]) {
  test(`Tab ${how} focuses the previous pane and closes the leader`, async () => {
    const { leader, cx, host } = await openLeader();
    await press(leader, cx, "tab");
    assert.deepEqual(host.runs, [["pane.focus", { pane: "p2" }]]);
    assert.deepEqual(host.notes, []);
    assert.deepEqual(host.closed, ["mod-leader"]);
  });

  test(`Tab ${how} with the previous pane gone says so and closes the leader`, async () => {
    const { leader, cx, host } = await openLeader({ history: { current: "p1", previous: "p9" } });
    await press(leader, cx, "tab");
    assert.deepEqual(host.runs, []);
    assert.deepEqual(host.notes.map((n) => n.title), ["No previous pane"]);
    assert.deepEqual(host.closed, ["mod-leader"]);
  });

  test(`Tab ${how} with no previous pane says so and closes the leader`, async () => {
    const { leader, cx, host } = await openLeader({ history: { current: "p1", previous: null } });
    await press(leader, cx, "tab");
    assert.deepEqual(host.runs, []);
    assert.deepEqual(host.notes.map((n) => n.title), ["No previous pane"]);
    assert.deepEqual(host.closed, ["mod-leader"]);
  });

  for (const [what, history] of [
    ["a history whose current pane is not the focused one", { current: "p2", previous: "p1" }],
    ["no focus history at all", null],
  ]) {
    test(`Tab ${how} with ${what} says it has not recorded the focused pane and focuses nothing`, async () => {
      const { leader, cx, host } = await openLeader({ history });
      await press(leader, cx, "tab");
      assert.deepEqual(host.runs, []);
      assert.deepEqual(host.notes.map((n) => [n.title, n.body, n.level]), [[NOT_RECORDING, "It has not recorded the focused pane", "info"]]);
      assert.deepEqual(host.closed, ["mod-leader"]);
    });
  }

  for (const [what, focusedPane] of [["a pane", "p1"], ["a layout terminal block", null]]) {
    test(`Tab ${how} with ${what} focused in a layout without a focus-history block says so and focuses nothing`, async () => {
      const { leader, cx, host } = await openLeader({ layout: historyLayout(false), focusedPane });
      await press(leader, cx, "tab");
      assert.deepEqual(host.runs, []);
      assert.deepEqual(host.notes.map((n) => [n.title, n.body, n.level]), [[NOT_RECORDING, "This layout has no focus-history block; the personal layout has one", "info"]]);
      assert.deepEqual(host.closed, ["mod-leader"]);
    });
  }

  test(`Tab ${how} from a layout terminal block focuses the pane just left`, async () => {
    const { leader, cx, host } = await openLeader({ focusedPane: null });
    await press(leader, cx, "tab");
    assert.deepEqual(host.runs, [["pane.focus", { pane: "p1" }]]);
    assert.deepEqual(host.notes, []);
    assert.deepEqual(host.closed, ["mod-leader"]);
  });

  test(`Tab ${how} from a layout terminal block with the pane just left gone says so`, async () => {
    const { leader, cx, host } = await openLeader({ focusedPane: null, history: { current: "p9", previous: "p2" } });
    await press(leader, cx, "tab");
    assert.deepEqual(host.runs, []);
    assert.deepEqual(host.notes.map((n) => n.title), ["No previous pane"]);
    assert.deepEqual(host.closed, ["mod-leader"]);
  });

  test(`shift-Tab ${how} is no leader key: it closes the leader and runs nothing`, async () => {
    const { leader, cx, host } = await openLeader();
    await press(leader, cx, "shift-tab");
    assert.deepEqual(host.runs, []);
    assert.deepEqual(host.closed, ["mod-leader"]);
  });

  test(`Esc ${how} closes the leader and runs nothing`, async () => {
    const { leader, cx, host } = await openLeader();
    await press(leader, cx, "escape");
    assert.deepEqual(host.runs, []);
    assert.deepEqual(host.notes, []);
    assert.deepEqual(host.closed, ["mod-leader"]);
  });

  test(`after ctrl-space ctrl-space, Tab, shift-Tab and Esc go to tmux after its prefix as Tab, BTab and Escape (${how})`, async () => {
    for (const [keystroke, key] of [["tab", "Tab"], ["shift-tab", "BTab"], ["escape", "Escape"]]) {
      // The second ctrl-space came before the leader had the keyboard.
      const { leader, cx, host } = await openLeader({ leaderState: { at: Date.now(), ready: false, pending: 1 } });
      await press(leader, cx, keystroke);
      assert.deepEqual(host.sent, [["C-Space", key]], keystroke);
      assert.deepEqual(host.runs, [], keystroke);
      assert.deepEqual(host.closed, ["mod-leader"], keystroke);
    }
  });
}

test("a bound key whose handling throws says so in a toast and goes no further", async () => {
  const { leader, cx, host } = await openLeader({ failRun: "pane.focus" });
  await pressBound(leader, cx, "tab");
  assert.deepEqual(host.notes.map((n) => [n.title, n.body, n.level]), [["Leader: Tab failed", "pane.focus broke", "error"]]);
  assert.deepEqual(host.closed, ["mod-leader"]);
});

test("a bound key whose handling throws outside its key's command says so in one toast too", async () => {
  const { leader, cx, host } = await openLeader();
  host.closeOverlay = () => {
    throw new Error("closeOverlay broke");
  };
  await pressBound(leader, cx, "escape");
  assert.deepEqual(host.notes.map((n) => [n.title, n.body, n.level]), [["Leader: Esc failed", "closeOverlay broke", "error"]]);
});

// A layout with a board layer showing `active` ("tab" or "b"), the
// stack and its children named as no layout here names them.
const layerLayout = (active) => ({ id: "root", type: "row", children: [{ id: "work", type: "column", children: [
  { id: "layer", type: "stack", active, children: [{ id: "tab", type: "block", content: { tab: "active" } }, { id: "b", type: "block", content: { mod: "lasso", props: { layer: true } } }] },
] }] });
const B = { key: "b", keystroke: "b", key_char: "b", modifiers: PLAIN };

test("b shows the board layer's board, or the tab's content with the keyboard back, else the board's tab, and closes the leader", async () => {
  for (const [what, layout, runs] of [
    ["the layer showing the tab", layerLayout("tab"), [["layout.select", { stack: "layer", child: "b" }], ["lasso.focus", undefined]]],
    ["the layer showing the board", layerLayout("b"), [["layout.select", { stack: "layer", child: "tab" }], ["pane.focus", { pane: "p1" }]]],
    ["no layer", null, [["tab.new", { name: "Board", mod: "lasso" }]]],
  ]) {
    const { leader, cx, host } = await openLeader();
    host.layout = () => layout;
    await pressRaw(leader, cx, B);
    assert.deepEqual(host.runs, runs, what);
    assert.deepEqual(host.closed, ["mod-leader"], what);
  }
});

test("b in the personal layout without a board layer says so and opens no Board tab", async () => {
  const { leader, cx, host } = await openLeader();
  host.setShared("layout", "personal");
  await pressRaw(leader, cx, B);
  assert.deepEqual(host.runs, []);
  assert.deepEqual(host.notes.map((n) => [n.title, n.level]), [["The personal layout has no board layer", "error"]]);
});

test("a raw key whose command run() throws for says so in a toast; a switch of the board layer that throws names its stack and child", async () => {
  const opened = await openLeader({ failRun: "tab.new" });
  await pressRaw(opened.leader, opened.cx, B);
  assert.deepEqual(opened.host.notes.map((n) => [n.title, n.body, n.level]), [["Leader: b failed", "tab.new broke", "error"]]);
  assert.deepEqual(opened.host.closed, ["mod-leader"]);
  const layered = await openLeader({ failRun: "layout.select" });
  layered.host.layout = () => layerLayout("tab");
  await pressRaw(layered.leader, layered.cx, B);
  assert.deepEqual(layered.host.notes.map((n) => [n.title, n.body]), [['Could not show "b" in "layer"', "layout.select broke"]]);
});

// A refused layout.select leaves layout() as it was, as host.layout here does.
test("b whose layout.select herdr refuses adds no notice of its own and still hands the keyboard on as after a switch", async () => {
  for (const [shown, runs] of [
    ["tab", [["layout.select", { stack: "layer", child: "b" }], ["lasso.focus", undefined]]],
    ["b", [["layout.select", { stack: "layer", child: "tab" }], ["pane.focus", { pane: "p1" }]]],
  ]) {
    const { leader, cx, host } = await openLeader();
    host.layout = () => layerLayout(shown);
    await pressRaw(leader, cx, B);
    assert.deepEqual([host.runs, host.notes], [runs, []], shown);
  }
});

// A layout with the right panel: hidden or not, its width, and the tab its
// stack shows.
const panelLayout = (hidden, size, active) => ({ id: "root", type: "row", children: [
  { id: "panel", type: "column", hidden, size, children: [{ id: "panel-body", type: "stack", active, children: [{ id: "files" }, { id: "changes" }] }] },
] });
const key = (k) => ({ key: k, keystroke: k, key_char: k, modifiers: PLAIN });

test("f e shows the right panel on Files, or hides it when it shows Files", async () => {
  for (const [what, layout, runs] of [
    ["hidden", panelLayout(true, { px: 368 }, "files"), [["layout.select", { stack: "panel-body", child: "files" }], ["layout.show", { id: "panel" }]]],
    ["on Changes", panelLayout(false, { px: 368 }, "changes"), [["layout.select", { stack: "panel-body", child: "files" }], ["layout.show", { id: "panel" }]]],
    ["on Files", panelLayout(false, { px: 368 }, "files"), [["layout.hide", { id: "panel" }]]],
  ]) {
    const { leader, cx, host } = await openLeader();
    host.layout = () => layout;
    await pressRaw(leader, cx, key("f"));
    await pressRaw(leader, cx, key("e"));
    assert.deepEqual(host.runs, runs, what);
  }
});

test("Z switches the right panel between its normal width and wide, and shows a hidden one wide", async () => {
  for (const [what, layout, runs] of [
    ["normal", panelLayout(false, { px: 368 }, "files"), [["layout.resize", { id: "panel", weight: 2 }]]],
    ["wide", panelLayout(false, { weight: 2 }, "files"), [["layout.resize", { id: "panel", px: 368 }]]],
    ["hidden", panelLayout(true, { px: 368 }, "files"), [["layout.resize", { id: "panel", weight: 2 }], ["layout.show", { id: "panel" }]]],
  ]) {
    const { leader, cx, host } = await openLeader();
    host.layout = () => layout;
    await pressRaw(leader, cx, { ...key("Z"), key: "z", modifiers: { ...PLAIN, shift: true } });
    assert.deepEqual(host.runs, runs, what);
  }
});

const sidebarLayout = (size, hidden = false) => ({ id: "root", cloned_from: { name: "main" }, type: "row", children: [
  { id: "sidebar", type: "column", size, hidden }, { id: "sheet-left-margin", type: "row", size: { px: 8 }, hidden: !hidden },
] });

test("a runs herdr's sidebar toggle as its fold button does: an open sidebar folds to the 44 px rail, or under Sidebar button hide hides with sheet-left-margin shown, its width remembered for the layout; from the rail or hidden it comes back at that width", async () => {
  for (const [what, options, layout, remembered, runs] of [
    ["open, rail", {}, sidebarLayout({ px: 300 }), null, [["layout.resize", { id: "sidebar", px: 44 }]]],
    ["open, hide", { sidebar_button: "hide" }, sidebarLayout({ px: 300 }), null, [["layout.hide", { id: "sidebar" }], ["layout.show", { id: "sheet-left-margin" }]]],
    ["rail", {}, sidebarLayout({ px: 44 }), 300, [["layout.resize", { id: "sidebar", px: 300 }]]],
    ["hidden", { sidebar_button: "hide" }, sidebarLayout({ px: 300 }, true), 300, [["layout.resize", { id: "sidebar", px: 300 }], ["layout.show", { id: "sidebar" }], ["layout.hide", { id: "sheet-left-margin" }]]],
  ]) {
    const { leader, cx, host } = await openLeader();
    host.layout = () => layout;
    host.options = options;
    host.setShared("layout", "personal");
    if (remembered) host.setShared('["sidebar.width","personal"]', remembered);
    await pressRaw(leader, cx, key("a"));
    assert.deepEqual(host.runs, runs, what);
    assert.equal(host.shared('["sidebar.width","personal"]'), 300, `${what}: the width remembered for the layout`);
  }
});

test("a in a layout without a sidebar says so in an info notice and changes nothing", async () => {
  const { leader, cx, host } = await openLeader();
  host.layout = () => ({ id: "root", type: "column", children: [{ id: "tabs", type: "block", content: { mod: "tabs" } }, { id: "main", type: "block", content: { tab: "active" } }] });
  await pressRaw(leader, cx, key("a"));
  assert.deepEqual([host.runs, host.notes.map((n) => [n.title, n.body, n.level])], [[], [["This layout has no sidebar", undefined, "info"]]]);
});

// A shifted letter as GPUI hands it to on_key_down: key "h", key_char "H".
const shifted = (k) => ({ key: k.toLowerCase(), keystroke: `shift-${k.toLowerCase()}`, key_char: k, modifiers: { ...PLAIN, shift: true } });
const RESIZE = [["H", "left"], ["J", "down"], ["K", "up"], ["L", "right"]];

// A cx whose timer keeps each callback, so a test can let REPEAT_MS pass.
function timedCx(cx) {
  const timers = [];
  cx.timer = { after: (ms, fn) => timers.push({ ms, fn }), every() {} };
  return timers;
}

test("H, J, K and L resize the focused pane left, down, up and right and keep the leader open to repeat", async () => {
  for (const [k, direction] of RESIZE) {
    const { leader, cx, host } = await openLeader();
    await pressRaw(leader, cx, shifted(k));
    assert.deepEqual(host.runs, [["pane.resize", { direction }]], k);
    assert.deepEqual(host.notes, [], k);
    assert.deepEqual(host.closed, [], k);
  }
});

test("H, J, K and L repeat as one kind of key: mixed in one repeat each resizes, h ends it, and a pause closes the leader", async () => {
  const { leader, cx, host } = await openLeader();
  const timers = timedCx(cx);
  for (const [k] of RESIZE) await pressRaw(leader, cx, shifted(k));
  await pressRaw(leader, cx, shifted("H"));
  assert.deepEqual(host.runs.map(([name, args]) => [name, args.direction]), [
    ["pane.resize", "left"], ["pane.resize", "down"], ["pane.resize", "up"], ["pane.resize", "right"], ["pane.resize", "left"],
  ]);
  assert.deepEqual(host.closed, []);
  // Only the last press's pause closes the leader.
  for (const t of timers.slice(0, -1)) t.fn(cx);
  assert.deepEqual(host.closed, []);
  timers.at(-1).fn(cx);
  assert.deepEqual(host.closed, ["mod-leader"]);

  const other = await openLeader();
  await pressRaw(other.leader, other.cx, shifted("L"));
  await pressRaw(other.leader, other.cx, key("h"));
  assert.deepEqual(other.host.runs, [["pane.resize", { direction: "right" }]], "h ends a resize repeat and goes nowhere");
  assert.deepEqual(other.host.closed, ["mod-leader"]);
});

test("H, J, K and L while the board layer shows the board run nothing, say nothing and close the leader; with the tab's content shown they resize", async () => {
  for (const [k, direction] of RESIZE) {
    for (const [what, layout, runs, closed] of [
      ["the board shown", layerLayout("b"), [], ["mod-leader"]],
      ["the personal layout's board shown", personal("board"), [], ["mod-leader"]],
      ["the tab's content shown", layerLayout("tab"), [["pane.resize", { direction }]], []],
    ]) {
      const { leader, cx, host } = await openLeader({ layout });
      await pressRaw(leader, cx, shifted(k));
      assert.deepEqual(host.runs, runs, `${k}, ${what}`);
      assert.deepEqual(host.notes, [], `${k}, ${what}`);
      assert.deepEqual(host.closed, closed, `${k}, ${what}`);
    }
  }
});

test("the key list shows H, J, K and L under Panes as resize left, down, up and right", async () => {
  const { leader, cx } = await openLeader();
  leader.expanded = true;
  const columns = [];
  const walk = (el) => {
    if (!Array.isArray(el?.calls)) return;
    if (callsOf(el, "min_w").some(([w]) => w === 110)) columns.push(textsOf(el));
    for (const c of el.calls) for (const a of c.slice(1).flat()) walk(a);
  };
  walk(leader.render(cx));
  const panes = columns.find((texts) => texts[0] === "Panes");
  assert.ok(panes, columns.map((t) => t[0]).join(" | "));
  const at = panes.indexOf("H");
  assert.ok(at > 0, panes.join(" | "));
  assert.deepEqual(panes.slice(at, at + 8), ["H", "resize left", "J", "resize down", "K", "resize up", "L", "resize right"]);
});

test("a digit or a repeating key whose command run() throws for says so in one toast naming the key", async () => {
  for (const [k, failing] of [["1", "tab.select"], ["h", "pane.go"]]) {
    const { leader, cx, host } = await openLeader({ failRun: failing });
    await pressRaw(leader, cx, key(k));
    assert.deepEqual(host.notes.map((n) => [n.title, n.body, n.level]), [[`Leader: ${k} failed`, `${failing} broke`, "error"]], k);
  }
});

test("keys.json still hands the leader a second ctrl-space and Esc", () => {
  const section = JSON.parse(readFileSync(keysPath, "utf8"))["mod:leader"];
  assert.equal(section?.["ctrl-space"], "leader.send_prefix");
  assert.equal(section?.escape, "leader.escape");
});

// ---- The board and the focus history ----

// layouts/personal.json, its work-stack showing `active`: "main" (the shown
// tab's content) or "board". `board` renames the stack's board child to that
// id (`active` names it by the new id then).
function personal(active, board = "board") {
  const tree = JSON.parse(readFileSync(personalPath, "utf8"));
  const find = (n) => (n.id === "work-stack" ? n : (n.children ?? []).map(find).find(Boolean));
  const stack = find(tree);
  stack.children.find((c) => c.id === "board").id = board;
  stack.active = active;
  return tree;
}
const SHOW_MAIN = ["layout.select", { stack: "work-stack", child: "main" }];

test("Tab from the board layer's board shows the tab's content again and focuses the pane just left, the pane under it too, whatever the board child's id", async () => {
  for (const board of ["board", "layer-b"]) {
    for (const current of ["p1", "p2"]) {
      const what = `${board} ${current}`;
      const { cx, leader, host } = await openLeader({ layout: personal(board, board), history: { current, previous: current === "p1" ? "p2" : "p1" } });
      await pressBound(leader, cx, "tab");
      assert.deepEqual(host.runs, [SHOW_MAIN, ["pane.focus", { pane: current }]], what);
      assert.deepEqual(host.notes, [], what);
      assert.deepEqual(host.closed, ["mod-leader"], what);
    }
  }
});

test("Tab never shows the board: a history that names the board child says there is no previous pane, from a pane, a layout terminal block or the board, and in a layout without a board layer", async () => {
  for (const [what, layout, focusedPane, history] of [
    ["a pane", personal("main"), "p1", { current: "p1", previous: "board" }],
    ["a layout terminal block", personal("main"), null, { current: "board", previous: "p1" }],
    ["the board", personal("board"), "p1", { current: "board", previous: "p1" }],
    ["no board layer", HISTORY_LAYOUT, "p1", { current: "p1", previous: "board" }],
  ]) {
    const { cx, leader, host } = await openLeader({ layout, focusedPane, history });
    await pressBound(leader, cx, "tab");
    assert.deepEqual(host.runs, [], what);
    assert.deepEqual(host.notes.map((n) => n.title), ["No previous pane"], what);
  }
});

test("Tab from a layout terminal block with no focus history at all in a layout without a board layer says there is no previous pane", async () => {
  const { cx, leader, host } = await openLeader({ focusedPane: null, history: null });
  await pressBound(leader, cx, "tab");
  assert.deepEqual(host.runs, []);
  assert.deepEqual(host.notes.map((n) => n.title), ["No previous pane"]);
});

// Every string an element and the elements under it were given.
const textsOf = (el) =>
  el.calls.flatMap((c) => c.slice(1)).flatMap((a) => (Array.isArray(a) ? a : [a])).flatMap((a) => (typeof a === "string" ? [a] : Array.isArray(a?.calls) ? textsOf(a) : []));

test("the key list names Tab's action last pane", async () => {
  const { leader, cx } = await openLeader();
  leader.expanded = true;
  const texts = textsOf(leader.render(cx));
  assert.ok(texts.includes("last pane"), texts.join(" | "));
  assert.ok(!texts.includes("last place"));
});

// A fake herdr in the personal layout whose pane.focus and layout.select
// change what focused() and layout() say. focus-history renders once after
// each change and after each Tab, not after each command a handler runs, as
// herdr refreshes at the next draw. `world` holds the focused pane and what
// the work-stack shows; change(fn) changes it as the person or another mod
// would.
function personalWorld(board = "board") {
  const world = { pane: "p1", active: "main" };
  const host = fakeHost({ history: null });
  host.focused = () => ({ pane: world.pane, terminal: "t1", shown: null });
  host.layout = () => personal(world.active, board);
  globalThis.__leaderHost = host;
  const history = new historyModule.default();
  const record = host.run;
  host.run = (name, args) => {
    record(name, args);
    if (name === "pane.focus") world.pane = args.pane;
    if (name === "layout.select" && args.stack === "work-stack") world.active = args.child;
  };
  const change = (fn) => {
    fn(world);
    history.render();
  };
  const tab = async () => {
    const { leader, cx } = await openLeader({ host });
    await pressBound(leader, cx, "tab");
    history.render();
    assert.deepEqual(host.notes, []);
  };
  history.render();
  return { world, host, change, tab, recorded: () => host.shared("focus.history") };
}

test("focus-history never records the board: showing it and bringing the tab's content back leave the history as it was, and a pane focused on the way back counts as a focus change", () => {
  const { change, recorded } = personalWorld();
  assert.deepEqual(recorded(), { current: "p1", previous: null });
  change((w) => (w.pane = "p2"));
  assert.deepEqual(recorded(), { current: "p2", previous: "p1" });
  change((w) => (w.active = "board"));
  assert.deepEqual(recorded(), { current: "p2", previous: "p1" });
  change((w) => (w.pane = "p1"));
  assert.deepEqual(recorded(), { current: "p2", previous: "p1" }, "a focus change under the shown board");
  change((w) => ((w.pane = "p2"), (w.active = "main")));
  assert.deepEqual(recorded(), { current: "p2", previous: "p1" });
  change((w) => (w.active = "board"));
  change((w) => ((w.active = "main"), (w.pane = "p1")));
  assert.deepEqual(recorded(), { current: "p1", previous: "p2" });
});

test("focus-history in a layout without a board layer records the focused pane alone", () => {
  const host = fakeHost({ history: null, layout: historyLayout() });
  let pane = "p1";
  host.focused = () => ({ pane, terminal: "t1", shown: null });
  globalThis.__leaderHost = host;
  const history = new historyModule.default();
  history.render();
  pane = "p2";
  history.render();
  assert.deepEqual(host.shared("focus.history"), { current: "p2", previous: "p1" });
  pane = null;
  history.render();
  assert.deepEqual(host.shared("focus.history"), { current: "p2", previous: "p1" }, "a layout terminal block is not recorded");
});

test("pane A, pane B, the board: Tab goes to B with the board hidden, Tab again to A, and back and forth, whatever the board child's id", async () => {
  for (const board of ["board", "layer-b"]) {
    const { world, change, tab, recorded } = personalWorld(board);
    change((w) => (w.pane = "p2"));
    change((w) => (w.active = board));
    await tab();
    assert.deepEqual([world.active, world.pane], ["main", "p2"], board);
    assert.deepEqual(recorded(), { current: "p2", previous: "p1" }, board);
    await tab();
    assert.deepEqual([world.active, world.pane], ["main", "p1"], board);
    await tab();
    assert.deepEqual([world.active, world.pane], ["main", "p2"], board);
  }
});

test("pane A, pane B, the board, then a press in pane A that brings the tab's content back: Tab goes to B, Tab again to A", async () => {
  const { world, change, tab } = personalWorld();
  change((w) => (w.pane = "p2"));
  change((w) => (w.active = "board"));
  change((w) => ((w.active = "main"), (w.pane = "p1")));
  await tab();
  assert.deepEqual([world.active, world.pane], ["main", "p2"]);
  await tab();
  assert.deepEqual([world.active, world.pane], ["main", "p1"]);
});

// ---- The jumplist: focus-history's jumps block, its commands, and o and i ----

const { recordPlace, jumpBy, machineOf, DEPTH, JUMP_MS } = historyModule;
const P = (tab, pane = `${tab}-p`, space = "s1") => ({ space, tab, pane });
const tabsOf = (jumps) => jumps.steps.map((s) => s.tab);
const walk = (places, jumps = null) => places.reduce((j, p) => recordPlace(j, p, null, 0).jumps, jumps);
const allOpen = () => "open";

test("a step is a tab: a new tab adds one, another pane in the same tab changes the step's pane, and the same place again changes nothing", () => {
  let jumps = walk([P("t1", "p1")]);
  assert.deepEqual(jumps, { steps: [P("t1", "p1")], at: 0, spaces: [P("t1", "p1")] });
  jumps = walk([P("t1", "p2")], jumps);
  assert.deepEqual(jumps.steps, [P("t1", "p2")]);
  jumps = walk([P("t2", "p3")], jumps);
  assert.deepEqual([jumps.steps, jumps.at], [[P("t1", "p2"), P("t2", "p3")], 1]);
  const again = recordPlace(jumps, P("t2", "p3"), null, 0);
  assert.equal(again.jumps, jumps);
  assert.equal(again.passing, false);
});

test("the jumplist keeps 50 steps: the 51st drops the oldest", () => {
  const tabs = Array.from({ length: 51 }, (_, i) => P(`t${i + 1}`));
  const full = walk(tabs.slice(0, 50));
  assert.equal(full.steps.length, 50);
  assert.deepEqual([full.steps[0].tab, full.at], ["t1", 49]);
  const over = walk([tabs[50]], full);
  assert.equal(over.steps.length, 50);
  assert.deepEqual([over.steps[0].tab, over.steps.at(-1).tab, over.at], ["t2", "t51", 49]);
  assert.equal(DEPTH, 50);
});

test("going somewhere new after going back drops the forward steps; arriving on the step gone back to adds none", () => {
  let jumps = walk(["t1", "t2", "t3", "t4"].map((t) => P(t)));
  jumps = jumpBy(jumps, -1, allOpen).jumps;
  jumps = jumpBy(jumps, -1, allOpen).jumps;
  assert.deepEqual([tabsOf(jumps), jumps.at], [["t1", "t2", "t3", "t4"], 1]);
  jumps = walk([P("t2", "other")], jumps);
  assert.deepEqual([tabsOf(jumps), jumps.at, jumps.steps[1].pane], [["t1", "t2", "t3", "t4"], 1, "other"]);
  jumps = walk([P("t9")], jumps);
  assert.deepEqual([tabsOf(jumps), jumps.at], [["t1", "t2", "t9"], 2]);
});

test("back and forward step one tab, with none past either end", () => {
  const jumps = walk(["t1", "t2", "t3"].map((t) => P(t)));
  const back = jumpBy(jumps, -1, allOpen);
  assert.deepEqual([back.target, back.jumps.at], [P("t2"), 1]);
  assert.deepEqual(jumpBy(jumps, 1, allOpen).target, null);
  const first = jumpBy(jumpBy(back.jumps, -1, allOpen).jumps, -1, allOpen);
  assert.equal(first.target, null);
  assert.equal(first.jumps.at, 0);
  assert.deepEqual(jumpBy(first.jumps, 1, allOpen).target, P("t2"));
  assert.equal(jumpBy(null, -1, allOpen).target, null);
  assert.equal(jumpBy(null, 1, allOpen).target, null);
});

test("closed tabs are skipped and dropped; two steps that then meet on one tab become the later one; index gives each old step's new index", () => {
  const open = (...closed) => (step) => (closed.includes(step.tab) ? "closed" : "open");
  const jumps = walk(["t1", "t2", "t3", "t4"].map((t) => P(t)));
  const back = jumpBy(jumps, -1, open("t3"));
  assert.deepEqual([back.target, tabsOf(back.jumps), back.jumps.at, back.index], [P("t2"), ["t1", "t2", "t4"], 1, [0, 1, , 2]]);

  const met = walk([P("t1", "first"), P("t2"), P("t1", "later"), P("t3")]);
  const merged = jumpBy(met, -1, open("t2"));
  assert.deepEqual([merged.target, tabsOf(merged.jumps), merged.jumps.at, merged.index], [P("t1", "later"), ["t1", "t3"], 0, [0, , 0, 1]]);
});

test("with the focus's own step closed, back goes to the open step before it and forward to the one after it", () => {
  const open = (step) => (step.tab === "t3" ? "closed" : "open");
  const last = walk(["t1", "t2", "t3"].map((t) => P(t)));
  assert.deepEqual(jumpBy(last, -1, open).target, P("t2"));
  assert.equal(jumpBy(last, 1, open).target, null);
  const middle = { ...walk(["t1", "t3", "t4"].map((t) => P(t))), at: 1 };
  assert.deepEqual(jumpBy(middle, -1, open).target, P("t1"));
  assert.deepEqual(jumpBy(middle, 1, open).target, P("t4"));
});

test("from no place, back goes to the step the focus left and forward to the one after it, and neither adds a step", () => {
  const away = { placed: false };
  const last = walk(["t1", "t2", "t3"].map((t) => P(t)));
  const back = jumpBy(last, -1, allOpen, away);
  assert.deepEqual([back.target, tabsOf(back.jumps), back.jumps.at], [P("t3"), ["t1", "t2", "t3"], 2]);
  assert.equal(jumpBy(last, 1, allOpen, away).target, null);
  const middle = { ...last, at: 1 };
  assert.deepEqual([jumpBy(middle, -1, allOpen, away).target, jumpBy(middle, -1, allOpen, away).jumps.at], [P("t2"), 1]);
  assert.deepEqual([jumpBy(middle, 1, allOpen, away).target, jumpBy(middle, 1, allOpen, away).jumps.at], [P("t3"), 2]);
  const closed = (step) => (step.tab === "t3" ? "closed" : "open");
  assert.deepEqual(jumpBy(last, -1, closed, away).target, P("t2"));
  assert.equal(jumpBy(null, -1, allOpen, away).target, null);
});

test("a step that waits for its machine is skipped and kept; a walk that finds no tab past one names the nearest it skipped", () => {
  const jumps = walk(["t1", "t2", "t3"].map((t) => P(t)));
  const state = (step) => (step.tab === "t2" ? "waiting" : "open");
  const back = jumpBy(jumps, -1, state);
  assert.deepEqual([back.target, back.waiting, tabsOf(back.jumps), back.jumps.at], [P("t1"), null, ["t1", "t2", "t3"], 0]);
  const forward = jumpBy(back.jumps, 1, state);
  assert.deepEqual([forward.target, forward.waiting, tabsOf(forward.jumps), forward.jumps.at], [P("t3"), null, ["t1", "t2", "t3"], 2]);
  const waits = (...tabs) => (step) => (tabs.includes(step.tab) ? "waiting" : "open");
  assert.deepEqual(jumpBy(walk([P("t1"), P("t2"), P("t3")]), -1, waits("t1", "t2")), { jumps: walk([P("t1"), P("t2"), P("t3")]), target: null, waiting: P("t2"), index: [0, 1, 2] });
  const first = { ...walk([P("t1"), P("t2"), P("t3")]), at: 0 };
  assert.deepEqual([jumpBy(first, 1, waits("t2", "t3")).target, jumpBy(first, 1, waits("t2", "t3")).waiting], [null, P("t2")]);
  assert.equal(jumpBy(walk([P("t1"), P("t2")]), -1, waits("t2")).waiting, null);
});

test("a step's machine is the one it names, else its tab id's machine prefix, else none", () => {
  assert.equal(machineOf({ tab: "vps/t5", machine: null }), null);
  assert.equal(machineOf({ tab: "t5", machine: "vps" }), "vps");
  assert.equal(machineOf({ tab: "vps/t5" }), "vps");
  assert.equal(machineOf({ tab: "t5" }), null);
});

test(`a jump's own window: places it passes before its tab are no steps for ${JUMP_MS} ms, its tab ends it and adds no step, and after the window a place counts again`, () => {
  const jumps = walk(["t1", "t2", "t3"].map((t) => P(t)));
  const { jumps: moved, target } = jumpBy(jumps, -1, allOpen);
  const pending = { tab: target.tab, until: 1000 + JUMP_MS };
  const passed = recordPlace(moved, P("t3"), pending, 1000 + JUMP_MS - 1);
  assert.deepEqual([passed.passing, passed.jumps, passed.pending], [true, moved, pending]);
  const arrived = recordPlace(moved, P("t2", "landed"), pending, 1001);
  assert.deepEqual([arrived.passing, arrived.pending, tabsOf(arrived.jumps), arrived.jumps.at, arrived.jumps.steps[1].pane], [false, null, ["t1", "t2", "t3"], 1, "landed"]);
  const late = recordPlace(moved, P("t9"), pending, 1000 + JUMP_MS);
  assert.deepEqual([late.passing, late.pending, tabsOf(late.jumps)], [false, null, ["t1", "t2", "t9"]]);
});

test(`a back or forward jump moves the jumplist's at onto its step only once the focus is on its tab within ${JUMP_MS} ms; the focus there later is a visit like any other; a jump whose window ends elsewhere changes nothing`, () => {
  const jumps = walk(["t1", "t2", "t3"].map((t) => P(t)));
  const { jumps: there, from, target } = jumpBy(jumps, -1, allOpen);
  assert.deepEqual([from, there.at], [2, 1]);
  const left = { ...there, at: from };
  const pending = { tab: target.tab, pane: target.pane, at: there.at, until: 1000 + JUMP_MS };
  const passed = recordPlace(left, P("t3"), pending, 1001);
  assert.deepEqual([passed.passing, passed.jumps.at], [true, 2]);
  const arrived = recordPlace(left, P("t2"), pending, 1001);
  assert.deepEqual([arrived.passing, arrived.pending, tabsOf(arrived.jumps), arrived.jumps.at], [false, null, ["t1", "t2", "t3"], 1]);
  assert.equal(recordPlace({ ...left, spaces: [P("t2")] }, P("t2"), pending, 1001).jumps.at, 1, "with the recent spaces already on that place");
  const late = recordPlace(left, P("t2", "other"), pending, 1000 + JUMP_MS);
  assert.deepEqual([late.pending, late.jumps.steps.map((s) => s.pane), late.jumps.at], [null, ["t1-p", "t2-p", "t3-p", "other"], 3]);
  const refused = recordPlace(left, P("t3"), pending, 1000 + JUMP_MS);
  assert.deepEqual([refused.passing, refused.pending], [false, null]);
  assert.equal(refused.jumps, left);
});

test("a jump whose at names a step of another tab arrives as a visit from where it started", () => {
  const jumps = walk(["t1", "t3", "t4"].map((t) => P(t)));
  const pending = { tab: "t2", pane: null, at: 1, until: 1000 + JUMP_MS };
  const arrived = recordPlace(jumps, P("t2"), pending, 1001);
  assert.deepEqual([arrived.pending, tabsOf(arrived.jumps), arrived.jumps.at], [null, ["t1", "t3", "t4", "t2"], 3]);
});

test("a jump to a pane that is there passes its tab's other panes on its way and ends on that pane", () => {
  const jumps = walk(["t1", "t2"].map((t) => P(t)));
  const pending = { tab: "t1", pane: "t1-p", until: 1000 };
  const passed = recordPlace(jumps, P("t1", "other"), pending, 999);
  assert.deepEqual([passed.passing, passed.jumps, passed.pending], [true, jumps, pending]);
  const arrived = recordPlace(jumps, P("t1"), pending, 999);
  assert.deepEqual([arrived.passing, arrived.pending], [false, null]);
});

test("the recent spaces hold one place per space, the last visited first, with the pane last focused there", () => {
  const jumps = walk([P("t1", "p1", "s1"), P("t3", "p4", "s2"), P("t2", "p3", "s1"), P("t2", "p9", "s1")]);
  assert.deepEqual(jumps.spaces, [P("t2", "p9", "s1"), P("t3", "p4", "s2")]);
});

// Spaces as herdr keeps them: s1 with t1 (p1, p2) and t2 (p3), s2 with t3
// (p4) and t4 (p5), and on the machine vps, vps/s3 with vps/t5 (vps/p6),
// which herdr lists only while vps's layout (world.vps) is ready. A space
// shows its last shown tab, a tab its last focused pane. run() applies
// space.select, tab.select, pane.focus and the work stack's layout.select,
// and focus-history renders after each, as herdr may between the commands a
// mod queued. A command in world.refused changes nothing and throws
// nothing; world.throws names one run() throws for. While world.held, run()
// only queues the command, as herdr does until the mod's turn ends, and
// release(n, skip) runs n queued after the first skip, herdr refusing the
// rest. visit(pane) is the person going there; world.block: a layout
// terminal block has the focus.
async function jumpWorld() {
  const TABS = { t1: ["s1", ["p1", "p2"]], t2: ["s1", ["p3"]], t3: ["s2", ["p4"]], t4: ["s2", ["p5"]], "vps/t5": ["vps/s3", ["vps/p6"]] };
  const MACHINE = { s1: null, s2: null, "vps/s3": "vps" };
  const world = {
    space: "s1", shown: { s1: "t1", s2: "t3", "vps/s3": "vps/t5" }, pane: { t1: "p1", t2: "p3", t3: "p4", t4: "p5", "vps/t5": "vps/p6" },
    active: "main", block: false, vps: "ready", throws: null, refused: new Set(), held: false, closed: new Set(), gone: new Set(),
  };
  const host = fakeHost({ history: null });
  const tab = () => world.shown[world.space];
  host.focused = () => ({ space: world.space, tab: tab(), pane: world.block ? null : world.pane[tab()], terminal: "x", shown: null });
  host.layout = () => personal(world.active);
  host.machines = () => [{ name: null, layout: "ready" }, { name: "vps", layout: world.vps }];
  const listed = (space) => MACHINE[space] === null || world.vps === "ready";
  const openTabs = () => Object.keys(TABS).filter((t) => !world.closed.has(t) && listed(TABS[t][0]));
  host.spaces = () => Object.keys(MACHINE).filter(listed).map((id) => ({ id, machine: MACHINE[id], active: world.space === id, tabs: openTabs().filter((t) => TABS[t][0] === id).map((t) => ({ id: t })) }));
  host.panes = () => openTabs().flatMap((t) => TABS[t][1].filter((p) => !world.gone.has(p)).map((p) => ({ pane: p, tab: t })));
  globalThis.__leaderHost = host;
  const history = new historyModule.default();
  history.init({}, fakeCx());
  const focusPane = (pane) => {
    const t = Object.keys(TABS).find((k) => TABS[k][1].includes(pane));
    world.space = TABS[t][0];
    world.shown[world.space] = t;
    world.pane[t] = pane;
  };
  const record = host.run;
  const queue = [];
  host.run = (name, args) => {
    if (name === world.throws) throw new Error(`${name} broke`);
    record(name, args);
    if (world.held) queue.push([name, args]);
    else apply(name, args);
  };
  const release = (n = queue.length, skip = 0) => {
    world.held = false;
    for (const [name, args] of queue.splice(0).slice(skip, skip + n)) apply(name, args);
  };
  const apply = (name, args) => {
    if (world.refused.has(name)) return;
    if (name === "space.select") world.space = args.id;
    if (name === "tab.select") {
      world.space = TABS[args.id][0];
      world.shown[world.space] = args.id;
    }
    if (name === "pane.focus") {
      focusPane(args.pane);
      world.block = false;
    }
    if (name === "layout.select" && args.stack === "work-stack") world.active = args.child;
    history.render();
  };
  const visit = (pane) => {
    focusPane(pane);
    history.render();
  };
  history.render();
  const where = () => [world.space, tab(), world.pane[tab()]];
  const steps = () => host.shared("focus.jumps").steps.map((s) => s.pane);
  return { world, host, history, visit, where, steps, release };
}

test("back and forward go to the tabs visited, each on the pane last focused there, space, tab and pane in that order, and add no step", async () => {
  const { host, visit, where, steps } = await jumpWorld();
  visit("p2");
  visit("p4");
  visit("p5");
  visit("p3");
  assert.deepEqual(steps(), ["p2", "p4", "p5", "p3"]);
  host.runs.length = 0;
  await host.command("back");
  assert.deepEqual(host.runs, [["space.select", { id: "s2" }], ["tab.select", { id: "t4" }], ["pane.focus", { pane: "p5" }]]);
  assert.deepEqual(where(), ["s2", "t4", "p5"]);
  await host.command("back");
  await host.command("back");
  assert.deepEqual(where(), ["s1", "t1", "p2"]);
  await host.command("forward");
  assert.deepEqual(where(), ["s2", "t3", "p4"]);
  assert.deepEqual(steps(), ["p2", "p4", "p5", "p3"]);
  assert.deepEqual(host.notes, []);
});

test("a tab a jump passes on its way is no step and no pane for Tab: the leader's Tab after it goes back to where the jump started", async () => {
  const { host, visit, where, steps } = await jumpWorld();
  visit("p4");
  visit("p3");
  visit("p5");
  await host.command("back");
  // space.select s2 shows t4, s2's tab shown last, before tab.select t3.
  await host.command("back");
  assert.deepEqual(where(), ["s2", "t3", "p4"]);
  // space.select s1 shows t2 before tab.select t1.
  await host.command("back");
  assert.deepEqual(where(), ["s1", "t1", "p1"]);
  assert.deepEqual(steps(), ["p1", "p4", "p3", "p5"]);
  assert.deepEqual(host.shared("focus.history"), { current: "p1", previous: "p4" });
});

test("back with nothing before, and forward with nothing after, say so and go nowhere", async () => {
  const { host, visit } = await jumpWorld();
  visit("p3");
  host.runs.length = 0;
  await host.command("forward");
  await host.command("back");
  await host.command("back");
  assert.deepEqual(host.runs.map(([name]) => name), ["space.select", "tab.select", "pane.focus"]);
  assert.deepEqual(host.notes.map((n) => [n.title, n.level]), [["Nothing to go forward to", "info"], ["Nothing to go back to", "info"]]);
});

test("back with only a closed tab before says there is nothing to go back to and drops it", async () => {
  const { world, host, visit, steps } = await jumpWorld();
  visit("p2");
  visit("p4");
  world.closed.add("t1");
  host.runs.length = 0;
  await host.command("back");
  assert.deepEqual(host.runs, []);
  assert.deepEqual(host.notes.map((n) => [n.title, n.level]), [["Nothing to go back to", "info"]]);
  assert.deepEqual(steps(), ["p4"]);
});

test("back skips a closed tab and lands on a tab whose pane is gone on the pane the tab shows", async () => {
  const { world, host, visit, where, steps } = await jumpWorld();
  visit("p2");
  visit("p4");
  visit("p5");
  world.closed.add("t3");
  // Closing p2 leaves t1 on p1.
  world.gone.add("p2");
  world.pane.t1 = "p1";
  host.runs.length = 0;
  await host.command("back");
  assert.deepEqual(host.runs, [["space.select", { id: "s1" }], ["tab.select", { id: "t1" }]]);
  assert.deepEqual(where(), ["s1", "t1", "p1"]);
  assert.deepEqual(steps(), ["p1", "p5"]);
});

test("back while the board layer shows the board shows the tab's content first and goes to the tab left for the board", async () => {
  const { world, host, visit, where } = await jumpWorld();
  visit("p4");
  world.active = "board";
  host.runs.length = 0;
  await host.command("back");
  assert.deepEqual(host.runs[0], SHOW_MAIN);
  assert.deepEqual([world.active, ...where()], ["main", "s2", "t3", "p4"]);
});

test("the mouse's back and forward buttons, released anywhere in the window, go back and forward", async () => {
  const { history, visit, where } = await jumpWorld();
  visit("p4");
  const handlers = Object.fromEntries(callsOf(history.render(), "on_window_mouse_up"));
  assert.deepEqual(Object.keys(handlers).sort(), ["back", "forward"]);
  handlers.back({}, fakeCx());
  assert.deepEqual(where(), ["s1", "t1", "p1"]);
  handlers.forward({}, fakeCx());
  assert.deepEqual(where(), ["s2", "t3", "p4"]);
});

test("a mouse button whose handling throws says so as the commands do", async () => {
  const { host, history, visit, where } = await jumpWorld();
  visit("p4");
  const handlers = Object.fromEntries(callsOf(history.render(), "on_window_mouse_up"));
  host.machines = () => {
    throw new Error("machines broke");
  };
  for (const button of ["back", "forward"]) assert.doesNotThrow(() => handlers[button]({}, fakeCx()), button);
  assert.deepEqual(host.notes.map((n) => [n.title, n.body, n.level]), [["Focus history: back failed", "machines broke", "error"], ["Focus history: forward failed", "machines broke", "error"]]);
  assert.deepEqual(where(), ["s2", "t3", "p4"]);
});

test("go takes the recent-spaces popup's pick from shared focus.go, clears it, goes there and adds that tab as a step", async () => {
  const { host, visit, where, steps } = await jumpWorld();
  visit("p5");
  host.setShared("focus.go", { space: "s1", tab: "t2", pane: "p3" });
  host.runs.length = 0;
  await host.command("go");
  assert.deepEqual(host.runs, [["space.select", { id: "s1" }], ["tab.select", { id: "t2" }], ["pane.focus", { pane: "p3" }]]);
  assert.equal(host.shared("focus.go"), null);
  assert.deepEqual(where(), ["s1", "t2", "p3"]);
  assert.deepEqual(steps(), ["p1", "p5", "p3"]);
});

test("the board and a focused layout terminal block are no step: focus-history rendered there leaves the jumplist as it was; back from there goes to the tab left for it and forward to the tab after that, adding no step", async () => {
  for (const away of ["board", "block"]) {
    const { world, host, history, visit, where, steps } = await jumpWorld();
    const leave = () => {
      if (away === "board") world.active = "board";
      else world.block = true;
      history.render();
    };
    visit("p2");
    visit("p4");
    const before = host.shared("focus.jumps");
    leave();
    visit("p5");
    assert.equal(host.shared("focus.jumps"), before, away);
    await host.command("back");
    assert.deepEqual([world.active, ...where()], ["main", "s2", "t3", "p4"], away);
    await host.command("back");
    assert.deepEqual([world.active, ...where()], ["main", "s1", "t1", "p2"], away);
    leave();
    await host.command("forward");
    assert.deepEqual([world.active, ...where()], ["main", "s2", "t3", "p4"], away);
    assert.deepEqual([steps(), host.shared("focus.jumps").at], [["p2", "p4"], 1], away);
    assert.deepEqual(host.notes, [], away);
  }
});

test("the pane a jump's tab shows before the jump's pane gets the focus is no pane for Tab", async () => {
  const { host, visit, where } = await jumpWorld();
  for (const pane of ["p2", "p3", "p1", "p4"]) visit(pane);
  for (let i = 0; i < 3; i++) await host.command("back");
  assert.deepEqual(where(), ["s1", "t1", "p2"]);
  assert.deepEqual(host.shared("focus.history"), { current: "p2", previous: "p3" });
});

test("a step on a machine whose layout is loading is skipped and kept, and gone back to once it is ready", async () => {
  const { world, host, visit, where, steps } = await jumpWorld();
  visit("p2");
  visit("vps/p6");
  visit("p4");
  assert.deepEqual(host.shared("focus.jumps").steps[1].machine, "vps");
  world.vps = "loading";
  await host.command("back");
  assert.deepEqual(where(), ["s1", "t1", "p2"]);
  assert.deepEqual(steps(), ["p2", "vps/p6", "p4"]);
  world.vps = "ready";
  await host.command("forward");
  assert.deepEqual(where(), ["vps/s3", "vps/t5", "vps/p6"]);
  assert.deepEqual(host.notes, []);
});

test("back or forward with only tabs on a machine whose layout is loading that way says the tab on that machine is not ready yet, and keeps it", async () => {
  const { world, host, visit, steps } = await jumpWorld();
  visit("vps/p6");
  visit("p4");
  world.closed.add("t1");
  world.vps = "loading";
  host.runs.length = 0;
  await host.command("back");
  assert.deepEqual(host.runs, []);
  assert.deepEqual(host.notes.map((n) => [n.title, n.level]), [["The tab to go back to on vps is not ready yet", "info"]]);
  assert.deepEqual(steps(), ["vps/p6", "p4"]);
  const ahead = await jumpWorld();
  ahead.visit("vps/p6");
  await ahead.host.command("back");
  ahead.world.vps = "loading";
  await ahead.host.command("forward");
  assert.deepEqual(ahead.host.notes.map((n) => [n.title, n.level]), [["The tab to go forward to on vps is not ready yet", "info"]]);
});

test("a step stored without its machine counts as on the machine its tab id names", async () => {
  const { world, host, visit, where, steps } = await jumpWorld();
  visit("p2");
  visit("vps/p6");
  visit("p4");
  const jumps = host.shared("focus.jumps");
  host.setShared("focus.jumps", { ...jumps, steps: jumps.steps.map(({ machine, ...step }) => step) });
  world.vps = "loading";
  await host.command("back");
  assert.deepEqual(where(), ["s1", "t1", "p2"]);
  assert.deepEqual(steps(), ["p2", "vps/p6", "p4"]);
});

test("a waiting step is named by its machine: its tab id's when stored without one, this computer for a local one", async () => {
  const remote = await jumpWorld();
  remote.visit("vps/p6");
  remote.visit("p4");
  const jumps = remote.host.shared("focus.jumps");
  remote.host.setShared("focus.jumps", { ...jumps, steps: jumps.steps.map(({ machine, ...step }) => step) });
  remote.world.closed.add("t1");
  remote.world.vps = "loading";
  await remote.host.command("back");
  assert.deepEqual(remote.host.notes.map((n) => n.title), ["The tab to go back to on vps is not ready yet"]);
  const local = await jumpWorld();
  local.visit("p2");
  local.visit("p4");
  local.world.closed.add("t1");
  local.host.machines = () => [{ name: null, layout: "loading" }, { name: "vps", layout: "ready" }];
  await local.host.command("back");
  assert.deepEqual(local.host.notes.map((n) => n.title), ["The tab to go back to on this computer is not ready yet"]);
});

// A tab.select that throws leaves the focus on s2's shown tab, a place like
// any other once the jump has failed.
for (const [broken, after] of [["space.select", ["p2", "p4", "p3", "p5"]], ["tab.select", ["p2", "p4", "p3", "p4", "p5"]]]) {
  test(`a jump whose ${broken} run() throws for says so naming the tab and its space, keeps the jumplist as it was and the commands going, and a visit after it counts`, async () => {
    const { world, host, visit, steps } = await jumpWorld();
    visit("p2");
    visit("p4");
    visit("p3");
    const before = host.shared("focus.jumps");
    world.throws = broken;
    await host.command("back");
    assert.deepEqual(host.notes.map((n) => [n.title, n.body, n.level]), [['Could not go to tab "t3" in space "s2"', `${broken} broke`, "error"]]);
    assert.equal(host.shared("focus.jumps"), before);
    world.throws = null;
    host.runs.length = 0;
    await host.command("leader");
    assert.deepEqual(host.runs, [["mod.open", { name: "leader" }]]);
    visit("p5");
    assert.deepEqual(steps(), after);
  });
}

const REFUSED = ["space.select", "tab.select", "pane.focus"];

async function backOnce(t) {
  t.mock.timers.enable({ apis: ["Date"], now: 1000 });
  const world = await jumpWorld();
  for (const pane of ["p2", "p4", "p5", "p3"]) world.visit(pane);
  await world.host.command("back");
  assert.deepEqual(world.where(), ["s2", "t4", "p5"]);
  return { ...world, at: () => world.host.shared("focus.jumps").at };
}

test(`a jump herdr refuses leaves the jumplist on the tab it started from, with no notice of ours, and after ${JUMP_MS} ms the tabs ahead are still there to go forward to`, async (t) => {
  const { world, host, history, where, steps, at } = await backOnce(t);
  assert.equal(at(), 2);
  REFUSED.forEach((name) => world.refused.add(name));
  host.runs.length = 0;
  await host.command("back");
  assert.deepEqual(host.runs.map(([name]) => name), REFUSED);
  assert.deepEqual([where(), at()], [["s2", "t4", "p5"], 2]);
  t.mock.timers.tick(JUMP_MS);
  history.render();
  assert.deepEqual([steps(), at()], [["p2", "p4", "p5", "p3"], 2]);
  assert.deepEqual(host.notes, []);
  world.refused.clear();
  await host.command("forward");
  assert.deepEqual(where(), ["s1", "t2", "p3"]);
});

async function heldWorld(t) {
  t.mock.timers.enable({ apis: ["Date"], now: 1000 });
  const world = await jumpWorld();
  for (const pane of ["p2", "p4", "p5", "p3"]) world.visit(pane);
  world.world.held = true;
  world.host.runs.length = 0;
  return { ...world, at: () => world.host.shared("focus.jumps").at };
}

test("back twice before the first jump arrives goes two tabs back, the jumplist staying put until the focus is on the second", async (t) => {
  const { host, where, steps, release, at } = await heldWorld(t);
  await host.command("back");
  await host.command("back");
  assert.deepEqual(host.runs.slice(3), [["space.select", { id: "s2" }], ["tab.select", { id: "t3" }], ["pane.focus", { pane: "p4" }]]);
  assert.equal(at(), 3);
  release();
  assert.deepEqual([where(), steps(), at()], [["s2", "t3", "p4"], ["p2", "p4", "p5", "p3"], 1]);
  assert.deepEqual(host.notes, []);
});

test("back, then forward before that jump arrives, goes back to the tab the jumps started from", async (t) => {
  const { host, where, steps, release, at } = await heldWorld(t);
  await host.command("back");
  await host.command("forward");
  assert.deepEqual(host.runs.slice(3), [["space.select", { id: "s1" }], ["tab.select", { id: "t2" }], ["pane.focus", { pane: "p3" }]]);
  release();
  assert.deepEqual([where(), steps(), at()], [["s1", "t2", "p3"], ["p2", "p4", "p5", "p3"], 3]);
});

test("back, then forward, with focus-history rendered before either jump's commands ran, goes back to the tab the jumps started from, leaves the jumplist as it was and counts a visit right after", async (t) => {
  const { host, history, visit, where, steps, release, at } = await heldWorld(t);
  await host.command("back");
  await host.command("forward");
  history.render();
  assert.equal(at(), 3);
  release();
  assert.deepEqual([where(), steps(), at()], [["s1", "t2", "p3"], ["p2", "p4", "p5", "p3"], 3]);
  visit("p1");
  assert.deepEqual([steps(), at()], [["p2", "p4", "p5", "p3", "p1"], 4]);
});

for (const [closed, kept, to] of [[[], ["p2", "p4", "p5", "p3"], 2], [["t1"], ["p4", "p5", "p3"], 1]]) {
  test(`a second back herdr refuses after the first arrived puts the jumplist on the tab the first went to as the focus gets there, and leaves it there after ${JUMP_MS} ms (closed tabs: ${closed.join(", ") || "none"})`, async (t) => {
    const { world, host, history, where, steps, release, at } = await heldWorld(t);
    await host.command("back");
    closed.forEach((tab) => world.closed.add(tab));
    await host.command("back");
    release(3);
    assert.deepEqual([where(), steps(), at()], [["s2", "t4", "p5"], kept, to]);
    t.mock.timers.tick(JUMP_MS);
    history.render();
    assert.deepEqual([steps(), at()], [kept, to]);
    assert.deepEqual(host.notes, []);
  });
}

test(`back after a second back herdr refused, with nothing rendered since its ${JUMP_MS} ms, goes on from the tab the first back reached`, async (t) => {
  const { host, where, release, at } = await heldWorld(t);
  await host.command("back");
  await host.command("back");
  release(3);
  t.mock.timers.tick(JUMP_MS);
  await host.command("back");
  assert.deepEqual([where(), at()], [["s2", "t3", "p4"], 1]);
});

test(`a visit after a second back herdr refused, with nothing rendered since its ${JUMP_MS} ms, counts after the tab the first back reached`, async (t) => {
  const { host, visit, steps, release, at } = await heldWorld(t);
  await host.command("back");
  await host.command("back");
  release(3);
  t.mock.timers.tick(JUMP_MS);
  visit("p1");
  assert.deepEqual([steps(), at()], [["p2", "p4", "p5", "p1"], 3]);
});

test("three backs before any jump arrives, herdr running only the third's commands, put the jumplist on the third's tab", async (t) => {
  const { host, where, steps, release, at } = await heldWorld(t);
  for (let i = 0; i < 3; i++) await host.command("back");
  release(3, 6);
  assert.deepEqual([where(), steps(), at()], [["s1", "t1", "p2"], ["p2", "p4", "p5", "p3"], 0]);
});

test("back, forward, back and forward, with focus-history rendered before any of their commands ran, go back to the tab the jumps started from and leave the jumplist as it was", async (t) => {
  const { host, history, where, steps, release, at } = await heldWorld(t);
  for (const command of ["back", "forward", "back", "forward"]) await host.command(command);
  history.render();
  release();
  assert.deepEqual([where(), steps(), at()], [["s1", "t2", "p3"], ["p2", "p4", "p5", "p3"], 3]);
});

test("back, forward and back before any jump arrives land on the first back's tab: the jumplist goes there and its pane becomes Tab's current pane", async (t) => {
  const { host, where, steps, release, at } = await heldWorld(t);
  for (const command of ["back", "forward", "back"]) await host.command(command);
  release();
  assert.deepEqual([where(), steps(), at()], [["s2", "t4", "p5"], ["p2", "p4", "p5", "p3"], 2]);
  assert.deepEqual(host.shared("focus.history"), { current: "p5", previous: "p3" });
});

test(`back, then back to a step on the tab the focus is on, with focus-history rendered before their commands ran and herdr refusing them, leave the jumplist where it was after ${JUMP_MS} ms, and back goes on from there`, async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: 1000 });
  const { world, host, history, visit, where, release } = await jumpWorld();
  for (const pane of ["p3", "p4", "p3"]) visit(pane);
  const at = () => host.shared("focus.jumps").at;
  world.held = true;
  await host.command("back");
  await host.command("back");
  history.render();
  release(0);
  t.mock.timers.tick(JUMP_MS);
  history.render();
  const settled = at();
  await host.command("back");
  assert.deepEqual([settled, where(), at()], [3, ["s2", "t3", "p4"], 2]);
});

test("a recent-spaces pick while a back is under way goes there and counts after the tab the back reached", async (t) => {
  const { host, where, steps, release, at } = await heldWorld(t);
  await host.command("back");
  host.setShared("focus.go", { space: "s1", tab: "t1", pane: "p2" });
  await host.command("go");
  release();
  assert.deepEqual([host.notes, where(), steps(), at()], [[], ["s1", "t1", "p2"], ["p2", "p4", "p5", "p2"], 3]);
});

for (const [closed, broken, to] of [[[], "tab.select", ["t3", "s2"]], [["t3"], "space.select", ["t1", "s1"]]]) {
  test(`a back whose ${broken} run() throws for while a jump is under way leaves that jump going: its arrival puts the jumplist on its tab (closed tabs: ${closed.join(", ") || "none"})`, async (t) => {
    const { world, host, where, steps, release, at } = await heldWorld(t);
    await host.command("back");
    closed.forEach((tab) => world.closed.add(tab));
    world.throws = broken;
    await host.command("back");
    world.throws = null;
    assert.deepEqual(host.notes.map((n) => n.title), [`Could not go to tab "${to[0]}" in space "${to[1]}"`]);
    release();
    assert.deepEqual([where(), steps(), at()], [["s2", "t4", "p5"], ["p2", "p4", "p5", "p3"], 2]);
  });
}

for (const ran of ["before", "after"]) {
  test(`a back that finds nothing while two jumps are under way drops the closed tab, and the first jump, the only one herdr runs, puts the jumplist on its tab as the focus gets there (run ${ran} that back)`, async (t) => {
    const { world, host, where, steps, release, at } = await heldWorld(t);
    await host.command("back");
    await host.command("back");
    if (ran === "before") release(3);
    world.closed.add("t1");
    await host.command("back");
    assert.deepEqual(host.notes.map((n) => n.title), ["Nothing to go back to"]);
    if (ran === "after") release(3);
    assert.deepEqual([where(), steps(), at()], [["s2", "t4", "p5"], ["p4", "p5", "p3"], 1]);
  });
}

test("back again with only closed tabs before the jump under way drops them, and that jump arriving puts the jumplist on its tab", async (t) => {
  const { world, host, where, steps, release, at } = await heldWorld(t);
  await host.command("back");
  world.closed.add("t1");
  world.closed.add("t3");
  await host.command("back");
  assert.deepEqual(host.notes.map((n) => n.title), ["Nothing to go back to"]);
  assert.deepEqual([steps(), at()], [["p5", "p3"], 1]);
  release();
  assert.deepEqual([where(), steps(), at()], [["s2", "t4", "p5"], ["p5", "p3"], 0]);
});

test(`back after a refused jump's ${JUMP_MS} ms, with nothing rendered since, goes from the tab the jump started from`, async (t) => {
  const { world, host, where, at } = await backOnce(t);
  REFUSED.forEach((name) => world.refused.add(name));
  await host.command("back");
  t.mock.timers.tick(JUMP_MS);
  world.refused.clear();
  await host.command("back");
  assert.deepEqual([where(), at()], [["s2", "t3", "p4"], 1]);
});

test(`a visit after a refused jump's ${JUMP_MS} ms counts after the tab the jump started from`, async (t) => {
  const { world, host, visit, steps, at } = await backOnce(t);
  REFUSED.forEach((name) => world.refused.add(name));
  await host.command("back");
  t.mock.timers.tick(JUMP_MS);
  visit("p1");
  assert.deepEqual([steps(), at()], [["p2", "p4", "p5", "p1"], 3]);
});

test(`a recent-spaces pick herdr refuses adds no step, also after ${JUMP_MS} ms`, async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: 1000 });
  const { world, host, history, visit, steps } = await jumpWorld();
  visit("p2");
  visit("p4");
  REFUSED.forEach((name) => world.refused.add(name));
  host.setShared("focus.go", { space: "s1", tab: "t2", pane: "p3" });
  await host.command("go");
  assert.deepEqual([steps(), host.shared("focus.jumps").at], [["p2", "p4"], 1]);
  t.mock.timers.tick(JUMP_MS);
  history.render();
  assert.deepEqual([steps(), host.shared("focus.jumps").at], [["p2", "p4"], 1]);
  assert.deepEqual(host.notes, []);
});

// The leader's o and i as focus-history sees them: its commands while
// shared("leader.state") names an open leader, which the leader sets ready
// in init and clears in close(). herdr renders every mod after a setShared.
function openedLeader({ host, history }, at) {
  host.setShared("leader.state", { at, ready: true });
  history.render();
}
function closedLeader({ host, history }) {
  host.setShared("leader.state", null);
  history.render();
}
async function leaderTab({ host }) {
  const { leader, cx } = await openLeader({ host });
  await pressBound(leader, cx, "tab");
}
const historyOf = ({ host }) => host.shared("focus.history");

test("o o in one leader go two tabs back and are one move for its Tab: the history stays as it was while the leader is open, and once it closed Tab goes back to the pane the run started from", async () => {
  const world = await jumpWorld();
  for (const pane of ["p2", "p4", "p5", "p3"]) world.visit(pane);
  openedLeader(world, 1);
  await world.host.command("back");
  await world.host.command("back");
  assert.deepEqual([world.where(), world.host.shared("focus.jumps").at], [["s2", "t3", "p4"], 1]);
  assert.deepEqual(historyOf(world), { current: "p3", previous: "p5" });
  closedLeader(world);
  assert.deepEqual(historyOf(world), { current: "p4", previous: "p3" });
  await leaderTab(world);
  assert.deepEqual(world.where(), ["s1", "t2", "p3"]);
  assert.deepEqual(world.host.notes, []);
});

test("o i o i in one leader, ending on the pane they started from, leave Tab's history as it was", async () => {
  const world = await jumpWorld();
  for (const pane of ["p4", "p5", "p3", "p2", "p1"]) world.visit(pane);
  openedLeader(world, 1);
  for (const command of ["back", "forward", "back", "forward"]) await world.host.command(command);
  closedLeader(world);
  assert.deepEqual([world.where(), historyOf(world)], [["s1", "t1", "p1"], { current: "p1", previous: "p2" }]);
});

test("a single o in a leader is one move: Tab goes back to the pane it left", async () => {
  const world = await jumpWorld();
  for (const pane of ["p2", "p4", "p5", "p3"]) world.visit(pane);
  openedLeader(world, 1);
  await world.host.command("back");
  closedLeader(world);
  assert.deepEqual(historyOf(world), { current: "p5", previous: "p3" });
  await leaderTab(world);
  assert.deepEqual(world.where(), ["s1", "t2", "p3"]);
});

for (const rendered of [true, false]) {
  test(`o in each of two leaders is two moves: Tab goes back to the tab the first o reached (focus-history ${rendered ? "rendered" : "not rendered"} between the leaders)`, async () => {
    const world = await jumpWorld();
    for (const pane of ["p2", "p4", "p5", "p3"]) world.visit(pane);
    openedLeader(world, 1);
    await world.host.command("back");
    if (rendered) {
      closedLeader(world);
      openedLeader(world, 2);
    } else world.host.setShared("leader.state", { at: 2, ready: true });
    await world.host.command("back");
    closedLeader(world);
    assert.deepEqual(historyOf(world), { current: "p4", previous: "p5" });
    await leaderTab(world);
    assert.deepEqual(world.where(), ["s2", "t4", "p5"]);
  });
}

test("o, then an o herdr refuses, in one leader: once it closed, within the refused jump's window, Tab goes back from the tab the first o reached to the pane the run started from", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: 1000 });
  const world = await jumpWorld();
  for (const pane of ["p2", "p4", "p5", "p3"]) world.visit(pane);
  openedLeader(world, 1);
  await world.host.command("back");
  REFUSED.forEach((name) => world.world.refused.add(name));
  await world.host.command("back");
  closedLeader(world);
  assert.deepEqual(historyOf(world), { current: "p5", previous: "p3" });
  world.world.refused.clear();
  await leaderTab(world);
  assert.deepEqual(world.where(), ["s1", "t2", "p3"]);
  assert.deepEqual(world.host.notes, []);
});

test("o o in one leader that closes before the second jump arrives are still one move: Tab goes back to the pane the run started from", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: 1000 });
  const world = await jumpWorld();
  for (const pane of ["p2", "p4", "p5", "p3"]) world.visit(pane);
  openedLeader(world, 1);
  await world.host.command("back");
  world.world.held = true;
  await world.host.command("back");
  closedLeader(world);
  assert.deepEqual(historyOf(world), { current: "p5", previous: "p3" });
  world.release();
  assert.deepEqual([world.where(), historyOf(world)], [["s2", "t3", "p4"], { current: "p4", previous: "p3" }]);
});

test("the mouse's back button while a leader is open is a move of its own at once, as without a leader", async () => {
  const world = await jumpWorld();
  for (const pane of ["p2", "p4", "p5", "p3"]) world.visit(pane);
  openedLeader(world, 1);
  const handlers = Object.fromEntries(callsOf(world.history.render(), "on_window_mouse_up"));
  handlers.back({}, fakeCx());
  assert.deepEqual([world.where(), historyOf(world)], [["s2", "t4", "p5"], { current: "p5", previous: "p3" }]);
});

test("an o, then the mouse's back button, in one leader: the o is its move once the button is pressed, and the button's jump a move of its own", async () => {
  const world = await jumpWorld();
  for (const pane of ["p2", "p4", "p5", "p3"]) world.visit(pane);
  openedLeader(world, 1);
  await world.host.command("back");
  const handlers = Object.fromEntries(callsOf(world.history.render(), "on_window_mouse_up"));
  handlers.back({}, fakeCx());
  assert.deepEqual([world.where(), historyOf(world)], [["s2", "t3", "p4"], { current: "p4", previous: "p5" }]);
  closedLeader(world);
  assert.deepEqual(historyOf(world), { current: "p4", previous: "p5" });
});

test("a pane change after an o while the leader is open joins the o's move: once the leader closed, Tab goes back from that pane to the pane the o left", async () => {
  const world = await jumpWorld();
  for (const pane of ["p2", "p4", "p5", "p3"]) world.visit(pane);
  openedLeader(world, 1);
  await world.host.command("back");
  world.visit("p1");
  assert.deepEqual(historyOf(world), { current: "p3", previous: "p5" });
  closedLeader(world);
  assert.deepEqual(historyOf(world), { current: "p1", previous: "p3" });
});

test("a pane change after the leader of an o closed and another opened, with no render between, is a move of its own", async () => {
  const world = await jumpWorld();
  for (const pane of ["p2", "p4", "p5", "p3"]) world.visit(pane);
  openedLeader(world, 1);
  await world.host.command("back");
  world.host.setShared("leader.state", { at: 2, ready: true });
  world.visit("p4");
  closedLeader(world);
  assert.deepEqual(historyOf(world), { current: "p4", previous: "p5" });
});

test("an o in the leader itself, opened and closed by its own code, is one move for its Tab", async () => {
  const world = await jumpWorld();
  for (const pane of ["p2", "p4", "p5", "p3"]) world.visit(pane);
  const { leader, cx } = await openLeader({ host: world.host });
  world.history.render();
  await pressRaw(leader, cx, key("o"));
  assert.deepEqual(world.host.runs.at(-1), ["focus-history.back", undefined]);
  await world.host.command("back");
  assert.deepEqual([world.where(), historyOf(world)], [["s2", "t4", "p5"], { current: "p3", previous: "p5" }]);
  await pressBound(leader, cx, "escape");
  world.history.render();
  assert.deepEqual([world.host.closed, historyOf(world)], [["mod-leader"], { current: "p5", previous: "p3" }]);
});

test("a command whose handling throws says so and the commands go on", async () => {
  const { host, visit, where } = await jumpWorld();
  visit("p4");
  host.machines = () => {
    throw new Error("machines broke");
  };
  await host.command("back");
  assert.deepEqual(host.notes.map((n) => [n.title, n.body, n.level]), [["Focus history: back failed", "machines broke", "error"]]);
  host.machines = () => [{ name: null, layout: "ready" }];
  await host.command("back");
  assert.deepEqual(where(), ["s1", "t1", "p1"]);
});

test("a start of focus-history clears the shared keys focus.current and focus.previous", () => {
  const host = fakeHost();
  host.setShared("focus.current", "p1");
  host.setShared("focus.previous", "p2");
  globalThis.__leaderHost = host;
  new historyModule.default().init({}, fakeCx());
  assert.equal(host.shared("focus.current"), null);
  assert.equal(host.shared("focus.previous"), null);
});

const JUMP_KEYS = [["o", "focus-history.back"], ["i", "focus-history.forward"]];

test("o and i ask focus-history to go back and forward and keep the leader open to repeat", async () => {
  for (const [k, command] of JUMP_KEYS) {
    const { leader, cx, host } = await openLeader();
    await pressRaw(leader, cx, key(k));
    assert.deepEqual(host.runs, [[command, undefined]], k);
    assert.deepEqual(host.closed, [], k);
  }
});

test("o and i repeat as one kind of key: mixed in one repeat each goes, h ends it, and a pause closes the leader", async () => {
  const { leader, cx, host } = await openLeader();
  const timers = timedCx(cx);
  for (const k of ["o", "o", "i", "o"]) await pressRaw(leader, cx, key(k));
  assert.deepEqual(host.runs.map(([name]) => name), ["focus-history.back", "focus-history.back", "focus-history.forward", "focus-history.back"]);
  assert.deepEqual(host.closed, []);
  for (const t of timers.slice(0, -1)) t.fn(cx);
  assert.deepEqual(host.closed, []);
  timers.at(-1).fn(cx);
  assert.deepEqual(host.closed, ["mod-leader"]);

  const other = await openLeader();
  await pressRaw(other.leader, other.cx, key("i"));
  await pressRaw(other.leader, other.cx, key("h"));
  assert.deepEqual(other.host.runs, [["focus-history.forward", undefined]], "h ends a jump repeat and goes nowhere");
  assert.deepEqual(other.host.closed, ["mod-leader"]);
});

test("o and i in a layout without a focus-history block say focus history is not recording here and go nowhere", async () => {
  for (const [k] of JUMP_KEYS) {
    const { leader, cx, host } = await openLeader({ layout: historyLayout(false) });
    await pressRaw(leader, cx, key(k));
    assert.deepEqual(host.runs, [], k);
    assert.deepEqual(host.notes.map((n) => [n.title, n.body, n.level]), [[NOT_RECORDING, "This layout has no focus-history block; the personal layout has one", "info"]], k);
  }
});

test("w opens the recent-spaces popup and closes the leader", async () => {
  const { leader, cx, host } = await openLeader();
  await pressRaw(leader, cx, key("w"));
  assert.deepEqual(host.runs, [["mod.open", { name: "recent-spaces" }]]);
  assert.deepEqual(host.closed, ["mod-leader"]);
});

test("the key list shows o back and i forward last under Tabs, and w recent spaces last under Spaces", async () => {
  const { leader, cx } = await openLeader();
  leader.expanded = true;
  const columns = [];
  const walkColumns = (el) => {
    if (!Array.isArray(el?.calls)) return;
    if (callsOf(el, "min_w").some(([w]) => w === 110)) columns.push(textsOf(el));
    for (const c of el.calls) for (const a of c.slice(1).flat()) walkColumns(a);
  };
  walkColumns(leader.render(cx));
  const column = (name) => columns.find((texts) => texts[0] === name) ?? [];
  assert.deepEqual(column("Tabs").slice(-4), ["o", "back", "i", "forward"]);
  assert.deepEqual(column("Spaces").slice(-2), ["w", "recent spaces"]);
});

test("z zooms the focused pane and closes the leader, in the personal layout too and whatever a side bar left in shared side-bar.keyboard", async () => {
  const personal = JSON.parse(readFileSync(personalPath, "utf8"));
  for (const [what, layout, keyboard] of [["the personal layout", personal, null], ["a flag a side bar left", personal, "personal"], ["a layout without the side bar", HISTORY_LAYOUT, null]]) {
    const { leader, cx, host } = await openLeader();
    host.layout = () => layout;
    host.setShared("layout", "personal");
    host.setShared("side-bar.keyboard", keyboard);
    await pressRaw(leader, cx, key("z"));
    assert.deepEqual([host.runs, host.closed], [[["pane.zoom", {}]], ["mod-leader"]], what);
  }
});

test("the key list shows z under Panes as zoom", async () => {
  const { leader, cx } = await openLeader();
  leader.expanded = true;
  const texts = textsOf(leader.render(cx));
  const at = texts.indexOf("z");
  assert.ok(at > 0, texts.join(" | "));
  assert.equal(texts[at + 1], "zoom");
});
