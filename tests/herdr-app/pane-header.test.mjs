// Tests for the herdr pane header (mods/pane-header/); README, "herdr app",
// says what they cover and how to run them.

import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import process from "node:process";
import { setImmediate } from "node:timers";
import { fileURLToPath, pathToFileURL } from "node:url";
import { element, installHerdr, lineDiff, markedCopy, sized } from "./herdr-stub.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const appDir = resolve(here, "../../herdr-app/.config/herdr-app");
const modsDir = join(appDir, "mods");
const headDir = join(modsDir, "pane-header");
const realHome = process.env.HOME;
installHerdr("__headHost");

// mise run herdr-pane-header-test sets PANE_HEADER_TEST_PERMISSION; then node
// must run under its permission model, and this test fails rather than skips.
const underTask = Boolean(process.env.PANE_HEADER_TEST_PERMISSION);
test("under mise run herdr-pane-header-test reads stay in the repo and nothing is written", { skip: !underTask && !process.permission && "node runs without --permission" }, () => {
  assert.ok(process.permission, "PANE_HEADER_TEST_PERMISSION is set but node runs without --permission");
  assert.equal(process.permission.has("fs.read", join(realHome, ".bashrc")), false);
  assert.equal(process.permission.has("fs.write", realHome), false);
  assert.equal(process.permission.has("fs.write", modsDir), false);
  assert.equal(process.permission.has("fs.read", join(headDir, "main.js")), true);
});

const THEME = Object.fromEntries(["background", "foreground", "muted", "dim", "hover", "accent", "working", "blocked", "done"].map((c) => [c, `#${c}`]));
const CLAUDE = { key: "claude", name: "Claude Code", icon: "icons/claude.svg", tint: false, agent: true, shell: false };
const SHELL = { key: "shell", name: "bash", icon: "icons/shell.svg", tint: true, agent: false, shell: true };

// The two files the pane header compares at start: herdr's sheet-pane mod and its base.
const SHIPPED = "/fake-home/mods/sheet-pane/main.js";
const BASE = "/fake-home/mods/pane-header/upstream/main.js";
const BASE_TEXT = readFileSync(join(headDir, "upstream/main.js"), "utf8");

// Tab x1: the Claude session's terminal t7 in pane p1 and its chat, the
// campfire pane p2; a shell t8 in pane p3 beside them.
function fakeHost({ labels = { "campfire.chat": "p2" }, pane = "p1" } = {}) {
  const host = {
    runs: [],
    overlays: [],
    paneList: [
      { pane: "p1", terminal: "t7", tab: "x1", title: "✳ Fix the build", name: null, cwd: "/home/u/proj", branch: "main", status: "working", program: CLAUDE, focused: true, zoomed: false, program_background: null },
      { pane: "p2", terminal: null, mod: "campfire", tab: "x1", title: "campfire", name: null, focused: false, zoomed: false },
      { pane: "p3", terminal: "t8", tab: "x1", title: "bash", name: null, cwd: "/home/u/proj", branch: "main", status: null, program: SHELL, focused: false, zoomed: false, program_background: null },
    ],
    terminalList: [
      { address: "t7", labels: { "usage.provider": "claude", ...labels } },
      { address: "t8", labels: {} },
    ],
    panes: () => host.paneList,
    terminals: () => host.terminalList,
    props: () => ({ pane }),
    run: (name, args) => host.runs.push([name, args]),
    openOverlay: (spec) => (host.overlays.push(spec), `overlay-${host.overlays.length}`),
    theme: () => THEME,
    home: () => "/home/u",
    appHome: () => "/fake-home",
    optionsValue: {},
    layoutOptions: () => host.optionsValue,
    checkingNow: false,
    checking: () => host.checkingNow,
    notes: [],
    notify: (n) => host.notes.push([n.title, n.body, n.level]),
    files: { [SHIPPED]: BASE_TEXT, [BASE]: BASE_TEXT },
    reads: [],
    readTextFile: async (path) => {
      host.reads.push(path);
      const now = host.files[path];
      if (now instanceof Error) throw now;
      return now ?? null;
    },
    div: () => element("div"),
    h_flex: () => element("h_flex"),
    svg: (path) => element("svg").path(path),
    image: (path) => element("image").path(path),
  };
  return host;
}

async function settle() {
  for (let i = 0; i < 30; i++) await new Promise((r) => setImmediate(r));
}

// The pane header's module, fresh as at the next start: herdr runs module
// code once per source version, shared by every copy.
let imports = 0;
const headModule = async (file = join(headDir, "main.js")) => (await import(`${pathToFileURL(file).href}?start=${++imports}`)).default;

async function header(host, file, Head) {
  Head ??= await headModule(file);
  globalThis.__headHost = host;
  const view = new Head();
  view.init({ pane: host.props().pane }, { spawn: (fn) => Promise.resolve().then(() => fn()) });
  await settle();
  // An element answers every property, `then` too: returned bare, an await would wait on it for good.
  return { tree: sized(view.render()), view };
}

function find(el, pick) {
  if (!el || typeof el === "string") return null;
  if (pick(el)) return el;
  for (const kid of el.kids) {
    const found = find(kid, pick);
    if (found) return found;
  }
  return null;
}
const byId = (el, id) => find(el, (e) => e.with.id?.[0] === id);
const texts = (el) => (typeof el === "string" ? [el] : el.kids.flatMap(texts));
const clickOf = (el) => el.calls.find((c) => c[0] === "on_click")?.[1];
const fakeCx = () => {
  const cx = { stopped: 0 };
  return Object.assign(cx, { stop_propagation: () => cx.stopped++ });
};
const HELPER = "http://127.0.0.1:41234#sample-token";
const swapRuns = (pane) => [["pane.focus", { pane }], ["mod.open", { name: "campfire" }]];
// A drawn tree as plain data, each handler as "handler": two copies' trees compare by what they draw.
const plain = (el) => (typeof el === "string" || !el ? el : {
  kind: el.kind,
  calls: el.calls.map((c) => c.map((a) => (typeof a === "function" ? "handler" : a))),
  kids: el.kids.map(plain),
});

// ---- The copy of herdr's sheet-pane mod ----

const BLOCKS = ["compare", "pair", "switch"];

// What the pane header changes in herdr's sheet-pane mod besides its marked
// blocks: a port applies these to herdr's new main.js.
const HEAD_LINES = [
  ["-", "import { panes, props, run, theme, home } from \"herdr\";"],
  ["+", "import { panes, props, run, theme, home, terminals, notify, readTextFile, appHome, checking, layoutOptions } from \"herdr\";"],
  ["-", "  init() { this.hovered = false; }"],
  ["+", "  init(_props, cx) {"],
  ["+", "    this.hovered = false;"],
  ["+", "    compareAtStart(cx, { by: \"pane-header\", name: \"sheet-pane mod\", shipped: \"mods/sheet-pane/main.js\", base: \"mods/pane-header/upstream/main.js\", ours: \"mods/pane-header\" });"],
  ["+", "  }"],
  ["+", "      .when(!this.hovered, (el) => el.invisible())"],
  ["-", "    const st = p.status;"],
  ["+", "    const terms = terminals();"],
  ["+", "    const pairs = pairsIn(terms, all);"],
  ["+", "    const st = statusOf(p, all, pairs);"],
  ["+", "    const side = sideOf(p, pairs, terms);"],
  ["+", "    const at = switchAt();"],
  ["+", "    const sw = side && swapSwitch(t, pane, side, !this.hovered && switchShown() === \"hover\");"],
  ["+", "      .when(Boolean(sw) && at === \"left\", (el) => el.child(sw))"],
  ["-", "        .child(`Zoomed · ${all.filter(o => o.tab === p.tab).length} panes`)))"],
  ["+", "        .child(`Zoomed · ${shownCount(all, p.tab, pairs)} panes`)))"],
  ["-", "      .when(this.hovered, el => el"],
  ["+", "      .when(Boolean(sw) && at === \"right\", (el) => el.child(sw))"],
  ["+", "      .when(this.hovered || (Boolean(sw) && at === \"right\"), el => el"],
];

test("the pane header is herdr's sheet-pane mod as upstream/main.js holds it, with its lines and its marked blocks (compare, pair, switch) alone; its mod.json names herdr's sheet-pane mod and a version as what it is cloned from, and its LICENSE is herdr's", () => {
  const copy = readFileSync(join(headDir, "main.js"), "utf8");
  const blocks = BLOCKS.map((name) => markedCopy(join(headDir, "main.js"), name));
  assert.ok(blocks.every(Boolean), BLOCKS.join(", "));
  const rest = blocks.reduce((text, block) => text.replace(`${block}// ---- end ${block.match(/^\/\/ ---- ([^:]+):/)[1]} ----\n\n`, ""), copy);
  assert.equal(rest.match(/^\/\/ ---- /gm), null, "no other marked block");
  assert.deepEqual(lineDiff(readFileSync(join(headDir, "upstream/main.js"), "utf8").split("\n"), rest.split("\n")), HEAD_LINES);
  const { name, version } = JSON.parse(readFileSync(join(headDir, "mod.json"), "utf8")).cloned_from;
  assert.equal(name, "sheet-pane");
  assert.ok(typeof version === "string" && version.trim() !== "", `a version: ${version}`);
  assert.equal(readFileSync(join(headDir, "LICENSE"), "utf8"), readFileSync(join(modsDir, "tab-bar/LICENSE"), "utf8"));
});

test("the personal layout offers the switch's position in Settings > Look: left or right, left by default", () => {
  const option = JSON.parse(readFileSync(join(appDir, "layouts/personal.json"), "utf8")).options?.switch_position;
  assert.deepEqual([option?.kind, option?.label, option?.default, option?.choices?.map((c) => c.value)], ["choice", "Switch position", "left", ["left", "right"]]);
});

test("the personal layout offers when the switch shows in Settings > Look: on hover or always, on hover by default", () => {
  const option = JSON.parse(readFileSync(join(appDir, "layouts/personal.json"), "utf8")).options?.show_switch;
  assert.deepEqual([option?.kind, option?.label, option?.default, option?.choices?.map((c) => [c.value, c.label])], ["choice", "Show switch", "hover", [["hover", "On hover"], ["always", "Always"]]]);
});

test("the personal layout's panes have the pane header as their header", () => {
  const found = [];
  const walk = (n) => {
    if (n?.content?.pane?.header) found.push(n.content.pane.header.content);
    for (const c of n?.children ?? []) walk(c);
  };
  walk(JSON.parse(readFileSync(join(appDir, "layouts/personal.json"), "utf8")));
  assert.deepEqual(found, [{ mod: "pane-header" }]);
});

// ---- The switch ----

test("the side bar and the pane header hold the same pair block", () => {
  const pair = markedCopy(join(headDir, "main.js"), "pair");
  assert.ok(pair?.includes("function pairsIn(terms, ps) {"), "the pane header has the pair block");
  assert.ok(pair.startsWith("// ---- pair: the same in side-bar/main.js and pane-header/main.js ----\n"), "its head names the two");
  assert.equal(markedCopy(join(modsDir, "side-bar/main.js"), "pair"), pair);
});

test("UI: a pane outside a pair and without campfire-claude's helper draws as herdr's sheet-pane draws it, with no switch", async () => {
  const gone = fakeHost({ pane: "p2" });
  gone.paneList.splice(0, 1);
  const cases = [
    ["a terminal without the labels", fakeHost({ labels: {}, pane: "p1" })],
    ["the label naming a pane that is not there", fakeHost({ labels: { "campfire.chat": "p9" }, pane: "p1" })],
    ["the label empty", fakeHost({ labels: { "campfire.chat": "" }, pane: "p1" })],
    ["the label naming the terminal's own pane", fakeHost({ labels: { "campfire.chat": "p1" }, pane: "p1" })],
    ["the helper's label empty", fakeHost({ labels: { campfire: "" }, pane: "p1" })],
    ["a campfire pane no terminal names", fakeHost({ labels: {}, pane: "p2" })],
    ["a campfire pane whose terminal's pane is gone", gone],
    ["a shell beside a pair", fakeHost({ pane: "p3" })],
  ];
  for (const [what, host] of cases) {
    const { tree: ours } = await header(host);
    const { tree: herdrs } = await header(host, join(headDir, "upstream/main.js"));
    assert.deepEqual(plain(ours), plain(herdrs), what);
    assert.equal(byId(ours, `ph-switch-${host.props().pane}`), null, what);
  }
});

test("UI: the terminal of a pair shows the switch on Terminal; a click on Chat gives the terminal the keyboard and opens campfire with mod.open", async () => {
  const host = fakeHost();
  const { tree } = await header(host);
  const sw = byId(tree, "ph-switch-p1");
  assert.ok(sw, "the switch");
  assert.deepEqual(texts(sw), ["Chat", "Terminal"]);
  assert.equal(byId(sw, "ph-terminal-p1").with.text_color[0], "#accent", "Terminal is the side shown");
  assert.equal(byId(sw, "ph-chat-p1").with.text_color[0], "#dim");
  assert.equal(clickOf(byId(sw, "ph-terminal-p1")), undefined, "the side shown takes no click");
  const cx = fakeCx();
  clickOf(byId(sw, "ph-chat-p1"))({}, cx);
  assert.deepEqual(host.runs, swapRuns("p1"));
  assert.equal(cx.stopped, 1, "the header's own click, which focuses the pane, does not run");
  assert.deepEqual(host.overlays, []);
});

test("UI: the chat of a pair shows the switch on Chat; a click on Terminal gives the chat the keyboard and opens campfire with mod.open", async () => {
  const host = fakeHost({ pane: "p2" });
  const { tree } = await header(host);
  const sw = byId(tree, "ph-switch-p2");
  assert.ok(sw, "the switch");
  assert.equal(byId(sw, "ph-chat-p2").with.text_color[0], "#accent", "Chat is the side shown");
  assert.equal(clickOf(byId(sw, "ph-chat-p2")), undefined, "the side shown takes no click");
  const cx = fakeCx();
  clickOf(byId(sw, "ph-terminal-p2"))({}, cx);
  assert.deepEqual(host.runs, swapRuns("p2"));
  assert.equal(cx.stopped, 1);
  assert.deepEqual(host.overlays, []);
});

test("UI: a terminal whose session runs with campfire-claude (its label campfire) and has no chat shows the switch on Terminal; a click on Chat gives it the keyboard and opens campfire with mod.open", async () => {
  for (const [what, labels] of [["no chat", { campfire: HELPER }], ["a chat label naming no pane", { campfire: HELPER, "campfire.chat": "p9" }]]) {
    const host = fakeHost({ labels });
    const { tree } = await header(host);
    const sw = byId(tree, "ph-switch-p1");
    assert.ok(sw, what);
    assert.equal(byId(sw, "ph-terminal-p1").with.text_color[0], "#accent", what);
    clickOf(byId(sw, "ph-chat-p1"))({}, fakeCx());
    assert.deepEqual(host.runs, swapRuns("p1"), what);
  }
});

const idOf = (el) => (typeof el === "string" ? null : el.with?.id?.[0] ?? null);
const switchIndex = (tree) => tree.kids.findIndex((k) => idOf(k) === "ph-switch-p1");
const hover = (view, on) => view.render().calls.find((c) => c[0] === "on_hover")[1](on, { notify() {} });
const isButton = (el) => /^ph-[rdzx]-p1$/.test(idOf(el) ?? "");
const buttonsOf = (tree) => tree.kids.filter(isButton);
const shown = (el) => (typeof el === "string" || !el ? el : { ...el, calls: el.calls.filter((c) => c[0] !== "invisible"), kids: el.kids.map(shown) });

test("UI: the switch stands where the layout option switch_position says, read at each draw: left right after the session's name, right after the folder and the session's state mark; an unknown value, the dropped centre, or none is left; the header is otherwise herdr's", async () => {
  const host = fakeHost();
  const { tree: herdrs } = await header(fakeHost(), join(headDir, "upstream/main.js"));
  const { view } = await header(host);
  const draw = (value) => {
    host.optionsValue = value === undefined ? {} : { switch_position: value };
    return sized(view.render());
  };
  for (const value of [undefined, "left", "middle", "centre"]) {
    const tree = draw(value);
    const at = switchIndex(tree);
    assert.deepEqual(texts(tree.kids[at - 1]), ["Claude Code"], `${value}: after the name`);
    assert.deepEqual(plain(tree).kids.filter((_, i) => i !== at), plain(herdrs).kids, `${value}: otherwise herdr's`);
  }
  const right = draw("right");
  const at = switchIndex(right);
  assert.ok(texts(right.kids[at - 2]).includes("~/proj · main"), "right: after the folder");
  assert.ok(right.kids[at - 1].kind === "svg" && right.kids[at - 1].with.spin, "right: after the state mark");
  assert.deepEqual(plain(right).kids.filter((_, i) => i !== at && !isButton(right.kids[i])), plain(herdrs).kids, "right: otherwise herdr's, the hidden buttons aside");
});

test("UI: herdr's hover buttons do not move the switch: on the left nothing before it changes but the switch's own invisible call (show_switch) and the buttons come as herdr's; on the right the four buttons are always laid out and only invisible (not drawn, taking no click or tooltip) while the header is not hovered", async () => {
  for (const value of ["left", "right"]) {
    const host = fakeHost();
    host.optionsValue = { switch_position: value };
    const { view } = await header(host);
    const still = sized(view.render());
    hover(view, true);
    const hovered = sized(view.render());
    const upTo = (tree) => plain(tree).kids.slice(0, switchIndex(tree) + 1);
    assert.ok(switchIndex(still) > 0, value);
    assert.deepEqual(upTo(hovered), upTo(still).map(shown), value);
    assert.deepEqual(buttonsOf(hovered).map((b) => b.with.invisible), [undefined, undefined, undefined, undefined], `${value}: shown on hover`);
    if (value === "left") {
      assert.deepEqual(buttonsOf(still), [], "left: herdr's, no buttons unhovered");
      continue;
    }
    assert.deepEqual(buttonsOf(still).map((b) => b.with.invisible), [[], [], [], []], "right: laid out, invisible");
    assert.deepEqual(shown(plain(still)), plain(hovered), "right: the same row hovered or not");
  }
});

test("UI: the layout option show_switch, read at each draw: on hover (the default, and for a value it does not know) the switch is laid out always and only invisible while the header is not hovered; always it is visible; either way the row is the same hovered or not, its invisible calls aside", async () => {
  for (const position of ["left", "right"]) {
    for (const [value, unhovered] of [[undefined, true], ["hover", true], ["sometimes", true], ["always", false]]) {
      const host = fakeHost();
      const what = `${position}, ${value}`;
      const { view } = await header(host);
      host.optionsValue = value === undefined ? { switch_position: position } : { switch_position: position, show_switch: value };
      const still = sized(view.render());
      hover(view, true);
      const hovered = sized(view.render());
      const switchOf = (tree) => tree.kids[switchIndex(tree)];
      assert.ok(switchIndex(still) > 0, what);
      assert.deepEqual(switchOf(still).with.invisible, unhovered ? [] : undefined, `${what}: unhovered`);
      assert.equal(switchOf(hovered).with.invisible, undefined, `${what}: hovered`);
      const upTo = (tree) => plain(tree).kids.slice(0, switchIndex(tree) + 1);
      assert.deepEqual(shown({ calls: [], kids: upTo(still) }), { calls: [], kids: upTo(hovered) }, `${what}: the same row up to the switch`);
    }
  }
});

const STATES = [["working", "spinner"], ["blocked", "Needs you"], ["done", "dot"]];
const stateIn = (tree) => {
  const kids = tree.kids.filter((k) => typeof k !== "string");
  if (kids.some((k) => k.kind === "svg" && k.with.spin)) return "spinner";
  if (kids.some((k) => texts(k).includes("Needs you"))) return "Needs you";
  if (kids.some((k) => k.with.size?.[0] === 7 && k.with.bg?.[0] === "#done")) return "dot";
  return null;
};

test("UI: the header of a pair's chat shows its terminal's state, as the terminal's header does; a chat whose terminal has none shows none", async () => {
  for (const [status, mark] of [...STATES, [null, null]]) {
    const host = fakeHost({ pane: "p2" });
    host.paneList[0].status = status;
    assert.equal(stateIn((await header(host)).tree), mark, `${status}: the chat`);
    const own = fakeHost({ pane: "p1" });
    own.paneList[0].status = status;
    assert.equal(stateIn((await header(own)).tree), mark, `${status}: the terminal`);
  }
});

test("UI: on the right the state mark stands before the switch, so a change of state does not move it: the switch and what follows it are the same whatever the state", async () => {
  const rows = [];
  for (const status of ["working", "blocked", "done", null]) {
    const host = fakeHost();
    host.optionsValue = { switch_position: "right" };
    host.paneList[0].status = status;
    const tree = sized((await header(host)).view.render());
    rows.push([status, plain(tree).kids.slice(switchIndex(tree))]);
  }
  for (const [status, row] of rows) assert.deepEqual(row, rows[3][1], `${status}`);
});

test("UI: a pane outside a pair keeps its own state: a chat no terminal names, and a shell beside a pair", async () => {
  for (const [status, mark] of STATES) {
    const lone = fakeHost({ labels: {}, pane: "p2" });
    lone.paneList[0].status = status;
    assert.equal(stateIn((await header(lone)).tree), null, `${status}: a chat outside a pair`);
    const shell = fakeHost({ pane: "p3" });
    shell.paneList[0].status = status;
    assert.equal(stateIn((await header(shell)).tree), null, `${status}: the shell, not the session beside it`);
    shell.paneList[2].status = status;
    assert.equal(stateIn((await header(shell)).tree), mark, `${status}: the shell's own`);
  }
});

test("UI: a zoomed pane's count of the tab's panes counts a pair as one", async () => {
  const zoomed = (labels, pane = "p1") => {
    const host = fakeHost({ labels, pane });
    host.paneList.find((p) => p.pane === pane).zoomed = true;
    return host;
  };
  const count = async (host) => texts(byId((await header(host)).tree, `ph-zoomed-${host.props().pane}`)).find((s) => s.startsWith("Zoomed"));
  assert.equal(await count(zoomed({ "campfire.chat": "p2" })), "Zoomed · 2 panes", "p1 and p2 a pair, p3");
  assert.equal(await count(zoomed({})), "Zoomed · 3 panes", "no pair");
  const apart = zoomed({ "campfire.chat": "p2" }, "p3");
  apart.paneList[2].tab = "x2";
  assert.equal(await count(apart), "Zoomed · 1 panes", "the pair in another tab");
});

// ---- The comparison with herdr's sheet-pane mod ----

test("UI: at its start the pane header compares herdr's sheet-pane mod with its base, once for every copy of a module, and says nothing while the two are the same", async () => {
  const host = fakeHost();
  const Head = await headModule();
  await header(host, undefined, Head);
  await header(host, undefined, Head);
  assert.deepEqual([host.reads.sort(), host.notes], [[BASE, SHIPPED], []]);
});

test("UI: herdr's sheet-pane mod other than its base, gone, or the base lost is said in a warning; a read that fails is one line in herdr's log", async () => {
  const cases = [
    ["changed", { [SHIPPED]: `${BASE_TEXT}// next\n`, [BASE]: BASE_TEXT }, [["herdr changed its sheet-pane mod", 'Port the change to the copy (mods/pane-header): README, "herdr app".', "warning"]]],
    ["gone", { [BASE]: BASE_TEXT }, [["herdr has no sheet-pane mod at mods/sheet-pane any more", 'Check the copy (mods/pane-header): README, "herdr app".', "warning"]]],
    ["the base lost", { [SHIPPED]: BASE_TEXT }, [["The copy of herdr's sheet-pane mod (mods/pane-header) has lost its base", 'Without upstream/main.js it cannot compare itself with herdr\'s sheet-pane mod: README, "herdr app".', "warning"]]],
  ];
  for (const [what, files, notes] of cases) {
    const host = fakeHost();
    host.files = files;
    await header(host);
    assert.deepEqual(host.notes, notes, what);
  }
  const host = fakeHost();
  host.files[SHIPPED] = new Error("read broke");
  const warned = [];
  const warn = console.warn;
  console.warn = (...a) => warned.push(a.join(" "));
  try {
    await header(host);
  } finally {
    console.warn = warn;
  }
  assert.deepEqual([warned, host.notes], [["pane-header: cannot compare with herdr's sheet-pane mod: sheet-pane/main.js: read broke"], []]);
});

test("UI: under herdr-app check the pane header compares nothing", async () => {
  const host = fakeHost();
  host.checkingNow = true;
  await header(host);
  assert.deepEqual(host.reads, []);
});
