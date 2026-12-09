// Tests for the herdr side bar (mods/side-bar/); README, "herdr app", says
// what they cover and how to run them.

import { AsyncLocalStorage } from "node:async_hooks";
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import process from "node:process";
import { setImmediate } from "node:timers";
import { fileURLToPath, pathToFileURL } from "node:url";
import { element, installHerdr, lineDiff, markedCopy, runsNotIn, sized, unsizedScrolls } from "./herdr-stub.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const appDir = resolve(here, "../../herdr-app/.config/herdr-app");
const modsDir = join(appDir, "mods");
const sideDir = join(modsDir, "side-bar");
const realHome = process.env.HOME;
const memory = installHerdr("__sideHost");

// herdr gives each copy of a mod its own localStorage file by its props
// (mods.rs mod_store_path); `memory` is the store of a copy without props.
// What a copy runs, starts or is called back for runs under its props.
const copyProps = new AsyncLocalStorage();
const stores = new Map();
const propsNow = () => copyProps.getStore() ?? globalThis.__sideHost?.propsValue ?? null;
function storeOf(props) {
  if (!props || !Object.keys(props).length) return memory;
  const key = JSON.stringify(props);
  if (!stores.has(key)) stores.set(key, new Map());
  return stores.get(key);
}
const partStore = (part) => storeOf({ part });
Object.defineProperty(globalThis, "localStorage", {
  configurable: true,
  value: {
    getItem: (k) => storeOf(propsNow()).get(k) ?? null,
    setItem: (k, v) => storeOf(propsNow()).set(k, String(v)),
    removeItem: (k) => storeOf(propsNow()).delete(k),
    key: (i) => [...storeOf(propsNow()).keys()][i] ?? null,
    get length() {
      return storeOf(propsNow()).size;
    },
  },
});
function forget() {
  memory.clear();
  stores.clear();
}
// herdr hands shared values over as JSON, a copy each way (mods.rs shared, setShared).
const overJson = (value) => (value === undefined ? null : JSON.parse(JSON.stringify(value)));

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

const COLORS = ["chrome", "border", "muted", "foreground", "hover", "selected", "raised", "dim", "input", "accent", "working", "blocked", "done", "idle", "unknown", "ansi1", "ansi2", "ansi3", "ansi4", "ansi5", "ansi6"];
const THEME = Object.fromEntries(COLORS.map((c) => [c, `#${c}`]));

const prog = (key, name, { agent = false, tint = true } = {}) => ({ key, name, icon: `icons/${key}.svg`, tint, agent, shell: key === "shell" });
const CLAUDE = prog("claude", "Claude Code", { agent: true, tint: false });
const SHELL = prog("shell", "bash");
const NVIM = prog("nvim", "Neovim");
const CODEX = prog("codex", "Codex", { agent: true, tint: false });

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

// herdr's spaces and agents mods, the side bar's bases, and where the side bar reads them at start.
const COMPARED = {
  spaces: { shipped: "/fake-home/mods/spaces/main.js", base: "/fake-home/mods/side-bar/upstream/main.js", text: readFileSync(join(sideDir, "upstream/main.js"), "utf8") },
  agents: { shipped: "/fake-home/mods/agents/main.js", base: "/fake-home/mods/side-bar/upstream/agents.js", text: readFileSync(join(sideDir, "upstream/agents.js"), "utf8") },
};
const UNCHANGED = Object.fromEntries(Object.values(COMPARED).flatMap((m) => [[m.shipped, m.text], [m.base, m.text]]));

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
    // herdr's mods as the side bar's bases hold them: no notice at start.
    files: { ...UNCHANGED },
    reads: [],
    writes: [],
    writeTextFile: async (path, text, expected) => {
      host.writes.push({ path, text, expected });
      return null;
    },
    readTextFile: async (path) => {
      host.reads.push(path);
      const now = host.files[path];
      if (now instanceof Error) throw now;
      return now ?? null;
    },
    exec: async () => ({ code: 1, stdout: "", stderr: "not a git repository" }),
    hc: async () => ({ code: 1, stdout: "", stderr: "" }),
    // Each watch is pending until a test ends it with paths or fails it, or cancel() ends it with none.
    watches: [],
    watchFolder: (path) => {
      const watch = { path, done: false };
      const pending = new Promise((resolve, reject) => {
        watch.end = (paths) => {
          watch.done = true;
          resolve(paths);
        };
        watch.fail = (error) => {
          watch.done = true;
          reject(error);
        };
      });
      host.watches.push(watch);
      return Object.assign(pending, { cancel: () => watch.end([]) });
    },
    appHome: () => "/fake-home",
    home: () => "/home/u",
    checking: () => false,
    notify: (n) => host.notes.push(n),
    run: (name, args) => host.runs.push([name, args]),
    tree: null,
    layout: () => host.tree,
    windowValue: { active: false, platform: "linux", visible: true },
    window: () => host.windowValue,
    sharedValues: {},
    shared: (key) => overJson(host.sharedValues[key] ?? null),
    setShared: (key, value) => {
      host.sharedValues[key] = overJson(value);
    },
    propsValue: {},
    props: () => copyProps.getStore() ?? host.propsValue,
    overlays: [],
    openOverlay: (spec) => (host.overlays.push(spec), `overlay-${host.overlays.length}`),
    closed: [],
    closeOverlay: (id) => host.closed.push(id),
    commands: [],
    nextCommand: () => new Promise((r) => host.commands.push(r)),
    settingsValue: {},
    settings: () => host.settingsValue,
    optionsValue: {},
    layoutOptions: () => host.optionsValue,
    theme: () => THEME,
    scrolls: [],
    "ScrollHandle.new": () => {
      const handle = { scroll_to_item: (index) => host.scrolls.push([handle, index]) };
      return handle;
    },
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

function cancellable(timers, timer) {
  timers.push(timer);
  return { cancel: () => (timer.cancelled = true) };
}

// focus_handle() has the keyboard from focus() until a test sets focused = false.
function fakeCx() {
  const cx = { stopped: 0, notified: 0, timers: [] };
  return Object.assign(cx, {
    focus_handle: () => {
      const handle = { focused: false, focus: () => (handle.focused = true), is_focused: () => handle.focused };
      return handle;
    },
    spawn: (fn) => Promise.resolve().then(() => fn(cx)),
    notify: () => {
      cx.notified++;
    },
    stop_propagation: () => {
      cx.stopped++;
    },
    timer: {
      every: (ms, fn) => cancellable(cx.timers, { ms, fn: AsyncLocalStorage.bind(fn) }),
      after: (ms, fn) => cancellable(cx.timers, { ms, fn: AsyncLocalStorage.bind(fn), once: true }),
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

function handlersAsCopy(tree, asCopy) {
  if (!tree || typeof tree === "string") return tree;
  for (const call of tree.calls) {
    for (let i = 1; i < call.length; i++) if (typeof call[i] === "function") call[i] = ((fn) => (...a) => asCopy(fn, ...a))(call[i]);
    tree.with[call[0]] = call.slice(1);
  }
  for (const kid of tree.kids) handlersAsCopy(kid, asCopy);
  return tree;
}

async function sideBar({ Side, host = fakeHost(), keep = false } = {}) {
  Side ??= await sideModule();
  if (!keep) forget();
  globalThis.__sideHost = host;
  const asCopy = AsyncLocalStorage.snapshot();
  const view = new Side();
  const cx = fakeCx();
  view.init({}, cx);
  await settle();
  return { host, view, cx, render: () => asCopy(() => handlersAsCopy(sized(view.render(cx)), asCopy)) };
}

// ---- The copies of herdr's spaces and agents mods ----

const sideBase = join(sideDir, "upstream/main.js");

const BLOCKS = ["compare", "usage", "read", "pair", "tree", "agents", "figures", "settings", "keys", "parts", "sheet", "sidebar"];

// What the side bar changes in herdr's spaces mod besides its marked blocks:
// a port applies these to herdr's new main.js. A line marked "sheet-side" is
// one of herdr's sheet-side mod (mods/upstream/sheet-side), word for word.
const SIDE_LINES = [
  ["-", "// its first terminal is in now, only where unusual: branch, ahead/behind. Agent state lives in the agents list, not here. Click to"],
  ["+", "// its first terminal is in now, only where unusual: branch, ahead/behind. Under it its tabs and panes, the agents list at the bottom. Click to"],
  ["-", "import { View, div, svg } from \"gpui-kit\";"],
  ["+", "import { View, div, svg, image } from \"gpui-kit\";"],
  ["-", "import { spaces, machines, panes, run, openOverlay, exec, hc, theme, shared, setShared, watchFolder, window, layout } from \"herdr\";"],
  ["+", "import { spaces, machines, panes, run, openOverlay, exec, hc, theme, shared, setShared, watchFolder, window, layout, notify, readTextFile, appHome, checking, settings, home, agents, terminals, focused, setAgentOrder, closeOverlay, props, nextCommand, layoutOptions } from \"herdr\";"],
  ["-", "// What a stored color name looks like on an avatar (the same in every mod"],
  ["-", "// that draws space avatars): one strong color per hue, light and dark alike."],
  ["-", "const MARK = { ansi6: \"#22a99a\", ansi3: \"#e3814f\", ansi4: \"#5b8def\", ansi5: \"#8b7cf6\", ansi2: \"#3fae6a\", ansi1: \"#d9649a\" };"],
  ["-", ""],
  ["-", "function spaceAvatar(name) {"],
  ["-", "  return EMOJI.exec(name)?.[0] ?? ([...name][0]?.toUpperCase() ?? \"?\");"],
  ["-", "}"],
  ["+", "    startPart(this, cx);"],
  ["+", "    this.agentsView = new Agents(this);"],
  ["+", "    this.agentsView.init(_props, cx);"],
  ["+", "    if (props()?.sortMenu) return;"],
  ["+", "    compareAtStart(cx, { by: \"side-bar\", name: \"spaces mod\", shipped: \"mods/spaces/main.js\", base: \"mods/side-bar/upstream/main.js\", ours: \"mods/side-bar\" });"],
  ["+", "    startTree(this);"],
  ["+", "    startFigures(this, cx);"],
  ["+", "    startKeys(this, cx);"],
  ["+", "    cx.spawn(async (cx) => {"],
  ["+", "      for (;;) {"],
  ["+", "        const command = await nextCommand();"],
  ["+", "        if (command === JUMP && shows(this, \"agents\")) this.agentsView.jumpOldestWaiting();"],
  ["+", "        else if (command === \"focus\") takeKeys(this, cx);"],
  ["+", "        cx.notify();"],
  ["+", "      }"],
  ["+", "    });"],
  ["-", "    try { this.folded = new Set(JSON.parse(localStorage.getItem(\"machines.folded\") ?? \"[]\")); } catch { this.folded = new Set(); }"],
  ["+", "    if (!shows(this, \"spaces\")) return;"],
  ["-", "    cx.timer.every(15000, cx => this.refreshMachines(cx));"],
  ["+", "    cx.timer.every(15000, () => (this.machinesOwed = true));"],
  ["+", "  async close() {"],
  ["+", "    leavePart(this);"],
  ["+", "  }"],
  ["+", ""],
  ["+", "    if (this.machinesOwed && window()?.visible !== false) {"],
  ["+", "      this.machinesOwed = false;"],
  ["+", "      this.refreshMachines(cx);"],
  ["+", "    }"],
  ["+", "    watchPairs(this, cx);"],
  ["-", "        exec(\"git\", [\"rev-parse\", \"--path-format=absolute\", \"--show-toplevel\"], { cwd, on }),"],
  ["-", "        exec(\"git\", [\"rev-parse\", \"--path-format=absolute\", \"--git-common-dir\"], { cwd, on }),"],
  ["+", "        exec(\"env\", [\"LC_ALL=C\", \"git\", ...READ, \"rev-parse\", \"--path-format=absolute\", \"--show-toplevel\"], { cwd, on }),"],
  ["+", "        exec(\"env\", [\"LC_ALL=C\", \"git\", ...READ, \"rev-parse\", \"--path-format=absolute\", \"--git-common-dir\"], { cwd, on }),"],
  ["+", "          sayRefused(this, key, r.code !== 0 ? r : common);"],
  ["-", "        exec(\"git\", [\"symbolic-ref\", \"-q\", \"HEAD\"], { cwd, on }),"],
  ["-", "        exec(\"git\", [\"rev-list\", \"--left-right\", \"--count\", \"HEAD...@{upstream}\"], { cwd, on }),"],
  ["+", "        exec(\"git\", [...READ, \"symbolic-ref\", \"-q\", \"HEAD\"], { cwd, on }),"],
  ["+", "        exec(\"git\", [...READ, \"rev-list\", \"--left-right\", \"--count\", \"HEAD...@{upstream}\"], { cwd, on }),"],
  ["-", "    const draw = (r) => (collapsed ? this.compact(r, t) : this.row(r, t));"],
  ["+", "    const draw = (r) => {"],
  ["+", "      const fill = markFill(t, (shared(\"space.colors\") ?? {})[r.w.id]);"],
  ["+", "      return collapsed ? this.compact(r, t, fill) : withTabs(this, r, t, this.row(r, t, fill));"],
  ["+", "    };"],
  ["+", "    this.keyAt = new Map();"],
  ["+", "      rows.forEach((r, i) => this.keyAt.set(r.w.id, i));"],
  ["+", "        .map(machineKey(this, t, m, before, collapsed && login))"],
  ["+", "      mine.forEach((r, i) => this.keyAt.set(r.w.id, before + 1 + guidance.length + i));"],
  ["-", "  row({ w, i, g, tree }, t) {"],
  ["+", "  row({ w, i, g, tree }, t, fill) {"],
  ["-", "    const colors = shared(\"space.colors\") ?? {};"],
  ["-", "    const color = colors[w.id] ?? \"ansi6\";"],
  ["-", "    const fill = color.startsWith(\"#\") ? color : (MARK[color] ?? t[color]);"],
  ["+", "    const emoji = EMOJI.exec(w.name)?.[0];", "sheet-side"],
  ["+", "    const letters = lettersOn();", "sheet-side"],
  ["-", "      .h(rowHeight({ tree }))"],
  ["+", "      .h(spaceRowH(this, w, tree)).pt(openGap(this, w))"],
  ["+", "      .map(spaceKey(this, t, w))"],
  ["+", "        this.pressedShown = w.active;"],
  ["-", "        } else if (from === w.id) run(\"space.select\", { id: w.id });"],
  ["+", "        } else if (from === w.id && this.pressedShown) toggleOpen(this, w, cx);"],
  ["+", "        else if (from === w.id) run(\"space.select\", { id: w.id });"],
  ["-", "          .when(!tree, el => el.child(h_flex().size(18).flex_none().rounded(5).bg(fill).items_center().justify_center().text_size(10.5).font_bold().text_color(\"#ffffff\").child(spaceAvatar(w.name))))"],
  ["-", "          .child(div().flex_initial().min_w(SIDE_MIN).truncate().text_color(t.foreground).child(w.name))"],
  ["-", "          .child(g ? this.gitTail(g, tree, w.name, t) : div().flex_1()),"],
  ["+", "          .when(!tree && letters, el => el.child(letterMark(w.name, fill, 18, 10.5)))", "sheet-side"],
  ["+", "          .when(!tree && !letters, el => el.child(h_flex().w(15).flex_none().items_center().justify_center()", "sheet-side"],
  ["+", "            .child(emoji ? div().text_size(13).child(emoji) : div().size(9).rounded(3).bg(fill))))", "sheet-side"],
  ["+", "          .child(div().flex_initial().min_w(SIDE_MIN).truncate().text_color(on ? t.foreground : t.muted).child(emoji && !tree ? w.name.slice(emoji.length).trimStart() : w.name))", "sheet-side"],
  ["+", "          .child(g ? this.gitTail(g, tree, w.name, t) : div().flex_1())"],
  ["+", "          .children(spaceExtras(this, w, t)),"],
  ["-", "  compact({ w, i }, t) {"],
  ["+", "  compact({ w }, t, fill) {", "sheet-side"],
  ["+", "    const emoji = EMOJI.exec(w.name)?.[0];", "sheet-side"],
  ["+", "      .map(spaceKey(this, t, w))"],
  ["-", "      .child(div().text_color(w.active ? t.foreground : t.muted).child(String(i + 1)))"],
  ["-", "      .child(div().absolute().right(5).text_color(tone(t, w.status)).child(glyph(w.status))));"],
  ["+", "      .tooltip(w.name)", "sheet-side"],
  ["+", "      // The same mark as the open list (the color dot a size up), so a folded space is still recognised.", "sheet-side"],
  ["+", "      .child(lettersOn() ? letterMark(w.name, fill, 18, 10.5)", "sheet-side"],
  ["+", "        : emoji ? div().text_size(14).child(emoji)", "sheet-side"],
  ["+", "        : div().size(12).rounded(4).bg(fill).opacity(w.active ? 1 : 0.75))", "sheet-side"],
  ["+", "      .child(div().absolute().right(2).text_size(10).text_color(tone(t, w.status)).child(glyph(w.status))));", "sheet-side"],
  ["+", "    if (props()?.sortMenu) return this.agentsView.render();"],
  ["+", "    takeHand(this);"],
  ["+", "    this.panesNow = panes();"],
  ["+", "    this.usageNow = usageByTerminal();"],
  ["+", "    this.agentsNow = agents();"],
  ["+", "    if (this.part === \"agents\") {"],
  ["+", "      fitAgents(this, collapsed);"],
  ["+", "      return v_flex().size_full().min_h(0).bg(t.chrome).text_size(13).child(this.agentsView.render()).map((root) => keyboard(this, root));"],
  ["+", "    }"],
  ["-", "        .when(!collapsed, el => el.child(\"Spaces\"))"],
  ["+", "        .when(!collapsed, el => el.child(\"Spaces\").child(div().flex_1()).child(modeToggle(this, t)))"],
  ["-", "        .children(list));"],
  ["+", "        .children(list))"],
  ["+", "      .when(shows(this, \"agents\"), (el) => el.child(this.agentsView.render()))"],
  ["+", "      .map((root) => keyboard(this, root));"],
];

test("the side bar is herdr's spaces mod as upstream/main.js holds it, with its lines and its marked blocks alone, and its mod.json names herdr's spaces mod and a version as what it is cloned from", () => {
  const copy = readFileSync(join(sideDir, "main.js"), "utf8");
  const blocks = BLOCKS.map((name) => markedCopy(join(sideDir, "main.js"), name));
  assert.ok(blocks.every(Boolean), BLOCKS.join(", "));
  const rest = blocks.reduce((text, block) => text.replace(`${block}// ---- end ${block.match(/^\/\/ ---- ([^:]+):/)[1]} ----\n\n`, ""), copy);
  assert.equal(rest.match(/^\/\/ ---- /gm), null, "no other marked block");
  assert.deepEqual(lineDiff(readFileSync(sideBase, "utf8").split("\n"), rest.split("\n")), SIDE_LINES.map(([sign, line]) => [sign, line]));
  const { name, version } = JSON.parse(readFileSync(join(sideDir, "mod.json"), "utf8")).cloned_from;
  assert.equal(name, "spaces");
  assert.ok(typeof version === "string" && version.trim() !== "", `a version: ${version}`);
});

test("the recent-spaces popup's spaces block holds lines of the side bar word for word, and the two hold the same folder block", () => {
  const popup = join(modsDir, "recent-spaces/main.js");
  const copy = markedCopy(popup, "spaces");
  for (const need of ["function place(s, ps) {", "const EMOJI = ", "const STRONG = {", "const lettersOn = () =>", "export const markFill = ", "const letterMark = ", "const colorFill = "]) assert.ok(copy?.includes(need), need);
  assert.deepEqual(runsNotIn(copy, readFileSync(join(sideDir, "main.js"), "utf8"), []), []);
  const folder = markedCopy(join(sideDir, "main.js"), "folder");
  assert.ok(folder?.includes("function relPlace(w, cwd, at) {"), "the side bar has the folder block");
  assert.equal(markedCopy(popup, "folder"), folder);
});

// What the agents block, after its opening comment, changes in herdr's
// agents mod: a port applies these to herdr's new main.js. A line marked
// "sheet-side" is one of herdr's sheet-side mod, word for word.
const AGENTS_LINES = [
  ["-", "// Agents in grouped or priority views; parents take their most urgent sub-agent's place."],
  ["-", ""],
  ["-", "import { View, div, image, svg } from \"gpui-kit\";"],
  ["-", "import { v_flex, h_flex } from \"gpui-base\";"],
  ["-", "import { agents, terminals, panes, focused, spaces, run, theme, shared, setShared, setAgentOrder, openOverlay, closeOverlay, props, window, layout } from \"herdr\";"],
  ["-", ""],
  ["-", "function find(node, id) {"],
  ["-", "  if (node?.id === id) return node;"],
  ["-", "  for (const child of node?.children ?? []) {"],
  ["-", "    const found = find(child, id);"],
  ["-", "    if (found) return found;"],
  ["-", "  }"],
  ["-", "  return null;"],
  ["-", "}"],
  ["-", ""],
  ["-", "// The sidebar's rail goes by its width, not a flag: dragging its edge narrows it too."],
  ["-", "const narrow = () => (find(layout(), \"sidebar\")?.size?.px ?? Infinity) < 160;"],
  ["-", ""],
  ["-", "// To the rail (on macOS wide enough for the traffic lights), or back to the width it had."],
  ["-", "function toggleSidebar() {"],
  ["-", "  const width = find(layout(), \"sidebar\")?.size?.px;"],
  ["-", "  if (!narrow()) setShared(\"sidebar.width\", width);"],
  ["-", "  // Mods edited before the rail went by width still read the flag."],
  ["-", "  setShared(\"sidebar.collapsed\", !narrow());"],
  ["-", "  run(\"layout.resize\", { id: \"sidebar\", px: narrow() ? (shared(\"sidebar.width\") ?? 268) : window()?.platform === \"macos\" ? 76 : 44 });"],
  ["-", "}"],
  ["-", ""],
  ["+", "const AGENTS_OPEN = \"agents-open\";"],
  ["+", "const HELPERS_FOLDED = \"helpers.folded\";"],
  ["+", "const PINS = \"pins\";"],
  ["+", "const AGENTS_MAX = 240;"],
  ["+", "const ROW_H = 30, SUB_H = 26, RAIL_H = 26;"],
  ["+", "const JUMP = \"jump_oldest_waiting\";"],
  ["+", "// duration() is three glyphs up to 99 days; a longer age widens its cell."],
  ["+", "const AGE_W = Math.ceil(\"<1m\".length * GLYPH);"],
  ["+", "const ageCell = (t, text) => monoText(div().flex_none().min_w(AGE_W).text_right().text_color(t.dim)).when(Boolean(text), (el) => el.child(text));"],
  ["+", ""],
  ["-", "export default class Agents extends View {"],
  ["+", "class Agents {"],
  ["+", "  constructor(side) {"],
  ["+", "    this.side = side;"],
  ["+", "  }"],
  ["+", ""],
  ["+", "    compareAtStart(cx, { by: \"side-bar\", name: \"agents mod\", shipped: \"mods/agents/main.js\", base: \"mods/side-bar/upstream/agents.js\", ours: \"mods/side-bar\" });"],
  ["+", "    this.load();"],
  ["-", "    try { this.changed = JSON.parse(localStorage.getItem(\"changed\") ?? \"{}\"); } catch { this.changed = {}; }"],
  ["-", "    if (!this.changed || typeof this.changed !== \"object\" || Array.isArray(this.changed)) this.changed = {};"],
  ["-", "    try { this.pendingPins = JSON.parse(localStorage.getItem(\"pins\") ?? \"[]\"); } catch { this.pendingPins = []; }"],
  ["-", "    if (!Array.isArray(this.pendingPins)) this.pendingPins = [];"],
  ["-", "    if (!this.pendingPins.length) localStorage.removeItem(\"pins\");"],
  ["+", "    this.changed = readAges();"],
  ["-", "    cx.timer.every(30000, (cx) => cx.notify());"],
  ["+", "    cx.timer.every(30000, (cx) => {"],
  ["+", "      if (window()?.visible === false) return;"],
  ["+", "      if ((shows(this.side, \"agents\") && this.open) || (shows(this.side, \"spaces\") && spaces().some((w) => isOpen(this.side, w)))) cx.notify();"],
  ["+", "    });"],
  ["+", "  load() {"],
  ["+", "    this.open = localStorage.getItem(AGENTS_OPEN) === \"true\";"],
  ["+", "    try { this.pendingPins = JSON.parse(localStorage.getItem(PINS) ?? \"[]\"); } catch { this.pendingPins = []; }"],
  ["+", "    if (!Array.isArray(this.pendingPins)) this.pendingPins = [];"],
  ["+", "    if (!this.pendingPins.length) localStorage.removeItem(PINS);"],
  ["+", "  }"],
  ["+", ""],
  ["+", "  jumpOldestWaiting() {"],
  ["+", "    const list = agents();"],
  ["+", "    this.track(list, Date.now());"],
  ["+", "    const waiting = list.filter((a) => a.status === \"blocked\");"],
  ["+", "    if (!waiting.length) {"],
  ["+", "      notify({ title: \"No agent is waiting for you\", level: \"info\" });"],
  ["+", "      return;"],
  ["+", "    }"],
  ["+", "    run(\"pane.focus\", { pane: shownOf(this.side, waiting.reduce((o, a) => (this.since(a) < this.since(o) ? a : o)).pane) });"],
  ["+", "  }"],
  ["+", ""],
  ["+", "  toggle(cx) {"],
  ["+", "    this.open = !this.open;"],
  ["+", "    localStorage.setItem(AGENTS_OPEN, String(this.open));"],
  ["+", "    cx.notify();"],
  ["+", "  }"],
  ["+", ""],
  ["+", "    this.changed = { ...readAges() };"],
  ["-", "    localStorage.setItem(\"changed\", JSON.stringify(this.changed));"],
  ["+", "    setShared(AGES, this.changed);"],
  ["+", "  // Either part may drop an age record, so the agents list looks at every render."],
  ["+", "  dropStaleFolds(list) {"],
  ["+", "    const listed = new Set(list.map((a) => a.address));"],
  ["+", "    // A fold outlives its agent only as long as the agent's age record does.", "sheet-side"],
  ["+", "    const choices = helperChoices();", "sheet-side"],
  ["+", "    const stale = Object.keys(choices).filter(a => !listed.has(a) && !(a in this.changed));"],
  ["+", "    if (stale.length) { for (const a of stale) delete choices[a]; saveHelperChoices(choices); }", "sheet-side"],
  ["+", "  }"],
  ["+", ""],
  ["+", "  // Older cores send no since for remote agents."],
  ["-", "    return this.changed[a.address]?.at ?? 0;"],
  ["+", "    return a.since ?? this.changed[a.address]?.at ?? 0;"],
  ["-", "    const pic = icon(k.program, 14, t.foreground);"],
  ["+", "    const pic = icon(k.program, LOGO, t.foreground);"],
  ["-", "      .h(26)"],
  ["+", "      .h(SUB_H)"],
  ["+", "      .map(subKey(this, t, k))"],
  ["-", "      .when(Boolean(pic), el => el.child(div().mr(8).child(pic)))"],
  ["+", "      .child(programCell(this.side, k.address, k.program, st, t, pic).mr(9))"],
  ["-", "  // compact: a ! for blocked where a header already says \"Needs you\"."],
  ["+", "  // compact: a ! for blocked, in a 14 px cell or where a header already says \"Needs you\"."],
  ["-", "    let list = agents();"],
  ["+", "    let list = this.side.agentsNow ?? agents();"],
  ["+", "    const ps = this.side.panesNow ?? panes();"],
  ["+", "    const raised = (a) => a.focused || chatFocused(this.side, a.pane, ps);"],
  ["+", "    pruneFigures(this.side, new Set([...list, ...all].filter((a) => kidStatus(a, this.listed) === \"working\").map((a) => a.address)));"],
  ["+", "    this.dropStaleFolds(list);"],
  ["+", "    const counts = { blocked: 0, done: 0, working: 0 };"],
  ["+", "    for (const a of list) if (SECTION_STATUS[rankOf(a)]) counts[SECTION_STATUS[rankOf(a)]]++;"],
  ["+", "    if (!this.open) return this.section(t, collapsed, list, [], counts);"],
  ["+", "    const choices = helperChoices();", "sheet-side"],
  ["-", "      const r = row(a, i, subs);"],
  ["-", "      if (this.folded.has(a.address)) return [r];"],
  ["-", "      return [r, ...subs.map((s) => this.subRow(t, s, shown, byPriority))];"],
  ["+", "      const forced = subs.some((s) => kidStatus(s.t, this.listed) === \"blocked\");"],
  ["+", "      // Until the person chooses, the layout's option decides; a helper that needs you always shows.", "sheet-side"],
  ["+", "      const folded = (choices[a.address] ?? layoutOptions().helpers === \"folded\") && !forced;", "sheet-side"],
  ["+", "      const r = [row(a, i, subs, folded, forced), collapsed ? RAIL_H : ROW_H];"],
  ["+", "      if (folded) return [r];"],
  ["+", "      return [r, ...subs.map((s) => [this.subRow(t, s, shown, byPriority), SUB_H])];"],
  ["+", "    const toggleHelpers = (a, folded) => (cx) => {"],
  ["+", "      saveHelperChoices({ ...helperChoices(), [a.address]: !folded });", "sheet-side"],
  ["+", "      cx.notify();"],
  ["+", "    };"],
  ["+", "    const clickHelpers = (a, folded) => (_e, cx) => {"],
  ["+", "      cx.stop_propagation();"],
  ["+", "      toggleHelpers(a, folded)(cx);"],
  ["+", "    };"],
  ["-", "    const fold = (a, subs) => {"],
  ["+", "    const fold = (a, subs, folded, forced) => {"],
  ["-", "      const open = !this.folded.has(a.address);"],
  ["+", "      const open = !folded;"],
  ["-", "        .cursor_pointer()"],
  ["-", "        .hover((s) => s.bg(t.hover).text_color(t.foreground))"],
  ["-", "        .on_click((_e, cx) => {"],
  ["-", "          cx.stop_propagation();"],
  ["-", "          open ? this.folded.add(a.address) : this.folded.delete(a.address);"],
  ["-", "          cx.notify();"],
  ["-", "        })"],
  ["+", "        .when(!forced, (el) => el.cursor_pointer()"],
  ["+", "          .hover((s) => s.bg(t.hover).text_color(t.foreground))"],
  ["+", "          .on_click(clickHelpers(a, folded))"],
  ["+", "          .tooltip(folded ? \"Show helpers\" : \"Hide helpers\"))"],
  ["-", "    const leads = leadPanes(panes());"],
  ["+", "    const leads = leadPanes(this.side.panesNow);"],
  ["-", "    const row = (a, i, subs = []) => {"],
  ["-", "      const pic = icon(a.program, 16, t.foreground);"],
  ["+", "    const row = (a, i, subs = [], folded = false, forced = false) => {"],
  ["+", "      const pic = icon(a.program, LOGO, t.foreground);"],
  ["-", "          .h(26)"],
  ["+", "          .h(RAIL_H)"],
  ["-", "          .when(a.focused, (el) => el.bg(t.selected))"],
  ["+", "          .when(raised(a), (el) => el.bg(t.selected))"],
  ["-", "          .on_click(() => run(\"pane.focus\", { pane: a.pane }))"],
  ["-", "          .child(div().flex_1().min_w(0).whitespace_nowrap().text_right().text_color(a.focused ? t.foreground : t.muted).child(String(i + 1)))"],
  ["+", "          .map(agentKey(this, t, a, null))"],
  ["+", "          .on_click(() => run(\"pane.focus\", { pane: shownOf(this.side, a.pane) }))"],
  ["+", "          .child(div().flex_1().min_w(0).whitespace_nowrap().text_right().text_color(raised(a) ? t.foreground : t.muted).child(String(i + 1)))"],
  ["-", "      const idle = a.status === \"idle\" && !a.focused;"],
  ["+", "      const idle = a.status === \"idle\" && !raised(a);"],
  ["-", "        .h(30)"],
  ["+", "        .h(ROW_H)"],
  ["-", "        .when(a.focused, (el) => el.bg(t.selected))"],
  ["+", "        .when(raised(a), (el) => el.bg(t.selected))"],
  ["+", "        .map(agentKey(this, t, a, subs.length > 0 && !forced ? toggleHelpers(a, folded) : null))"],
  ["-", "        .on_click(() => run(\"pane.focus\", { pane: a.pane }))"],
  ["-", "        .when(Boolean(pic), el => el.child(div().id(`agent-fold-${a.address}`)"],
  ["-", "          .when(subs.length > 0, el => el.on_click((_e, cx) => {"],
  ["-", "            cx.stop_propagation();"],
  ["-", "            this.folded.has(a.address) ? this.folded.delete(a.address) : this.folded.add(a.address);"],
  ["-", "            cx.notify();"],
  ["-", "          })).child(pic)))"],
  ["+", "        .on_click(() => run(\"pane.focus\", { pane: shownOf(this.side, a.pane) }))"],
  ["+", "        .child(programCell(this.side, a.address, a.program, a.status, t, pic).id(`agent-fold-${a.address}`)"],
  ["+", "          .when(subs.length > 0 && !forced, el => el.on_click(clickHelpers(a, folded))))"],
  ["-", "        .when(subs.length > 0, el => el.child(fold(a, subs)))"],
  ["-", "        .when(this.hovered === a.address, el => el.child(pin))"],
  ["-", "        .when(this.hovered !== a.address && Boolean(when), el => el.child(div().flex_none().text_size(11).text_color(t.dim).child(duration(now - when))))"],
  ["-", "        .child(this.status(t, a, byPriority && !isPinned));"],
  ["+", "        .when(subs.length > 0, el => el.child(fold(a, subs, folded, forced)))"],
  ["+", "        .child(this.hovered === a.address ? h_flex().flex_none().min_w(AGE_W).justify_end().child(pin) : ageCell(t, when ? duration(now - when) : null))"],
  ["+", "        .child(h_flex().min_w(14).flex_none().items_center().justify_center().child(this.status(t, a, byPriority && !isPinned)));"],
  ["-", "        .h(30)"],
  ["+", "        .h(ROW_H)"],
  ["+", "        .map(groupKey(this, t, g.id))"],
  ["-", "      : groups.flatMap((g) => [header(g), ...(this.folded.has(g.id) ? [] : g.members.flatMap(withKids))]);"],
  ["+", "      : groups.flatMap((g) => [[header(g), ROW_H], ...(this.folded.has(g.id) ? [] : g.members.flatMap(withKids))]);"],
  ["-", "    return v_flex()"],
  ["-", "      .size_full()"],
  ["-", "      .min_h(0)"],
  ["-", "      .bg(t.chrome)"],
  ["-", "      .border_t(1)"],
  ["-", "      .border_color(t.border)"],
  ["-", "      .text_size(13)"],
  ["-", "      .when(!collapsed, (el) =>"],
  ["-", "        el.child("],
  ["-", "          h_flex()"],
  ["-", "            .px(16)"],
  ["-", "            .h(41)"],
  ["-", "            .pt(14)"],
  ["-", "            .pb(5)"],
  ["-", "            .flex_none()"],
  ["-", "            .items_center()"],
  ["-", "            .justify_between()"],
  ["-", "            .child(div().text_size(11.5).font_medium().text_color(t.dim).child(\"Agents\"))"],
  ["-", "            .child("],
  ["-", "              div()"],
  ["-", "                .id(\"ag-sort\")"],
  ["-", "                .text_size(11)"],
  ["-", "                .text_color(t.dim)"],
  ["-", "                .hover((s) => s.text_color(t.foreground))"],
  ["-", "                .on_click(() => openOverlay({ mod: \"agents\", kind: \"popup\", width: 200, height: 140, props: { sortMenu: true } }))"],
  ["-", "                .tooltip(`Sort agents: ${sort.label}`)"],
  ["-", "                .child(svg(`mods/workspace-chrome/${sort.icon}.svg`).size(14)),"],
  ["-", "            ),"],
  ["-", "        ),"],
  ["-", "      )"],
  ["-", "      .when(list.length === 0 && !collapsed, (el) =>"],
  ["-", "        el.child(div().px(12).text_size(12).text_color(t.dim).child(\"No agent status yet. Agents show up here when they report their status. Older versions and agents inside tmux may not.\")),"],
  ["-", "      )"],
  ["-", "      .child(v_flex().id(\"ag-list\").flex_1().min_h(0).px(collapsed ? 0 : 8).overflow_y_scrollbar().mode(\"always\").children(rows))"],
  ["-", "      .when(collapsed, (el) =>"],
  ["-", "        el.child("],
  ["-", "          h_flex()"],
  ["-", "            .h(28)"],
  ["-", "            .items_center()"],
  ["-", "            .justify_center()"],
  ["-", "            .child("],
  ["-", "              div()"],
  ["-", "                .id(\"collapse\")"],
  ["-", "                .text_size(13)"],
  ["-", "                .text_color(t.dim)"],
  ["-", "                .hover((s) => s.text_color(t.foreground))"],
  ["-", "                .on_click(toggleSidebar)"],
  ["-", "                .child(\"»\"),"],
  ["-", "            ),"],
  ["-", "        ),"],
  ["-", "      );"],
  ["+", "    return this.section(t, collapsed, list, rows, counts);"],
  ["+", ""],
  ["+", "  // A scroll area in a flex_none column gets no height from its rows: it is given theirs."],
  ["+", "  section(t, collapsed, list, rows, counts) {"],
  ["+", "    const toggle = (_e, cx) => this.toggle(cx);"],
  ["+", "    const whole = this.side.part === null;"],
  ["+", "    const listH = (pad) => Math.min(AGENTS_MAX, rows.reduce((sum, [, h]) => sum + h, pad));"],
  ["+", "    const fill = (el, pad) => (whole ? el.flex_none().h(listH(pad)) : el.flex_1().min_h(0));"],
  ["+", "    const frame = () => (whole ? v_flex().flex_none().border_t(1).border_color(t.border) : v_flex().size_full().min_h(0));"],
  ["+", "    if (collapsed) {"],
  ["+", "      const top = [\"blocked\", \"done\", \"working\"].find((s) => counts[s] > 0) ?? null;"],
  ["+", "      return frame().pt(4)"],
  ["+", "        .child(h_flex().id(\"agents-head\").h(26).mx(6).rounded(6).flex_none().items_center().justify_center().gap(4)"],
  ["+", "          .text_size(11).text_color(t.dim).hover((s) => s.bg(t.hover))"],
  ["+", "          .tooltip(this.open ? \"Fold the agents\" : \"Agents\")"],
  ["+", "          .map(agentsHeadKey(this, t))"],
  ["+", "          .on_click(toggle)"],
  ["+", "          .when(!this.open, (el) => el.child(top ? this.status(t, { status: top }, true) : svg(\"mods/workspace-chrome/chevron-right.svg\").size(11)))"],
  ["+", "          .when(this.open, (el) => el.child(svg(\"mods/workspace-chrome/chevron-down.svg\").size(11))))"],
  ["+", "        .when(this.open, (el) => el.child(fill(v_flex().id(\"ag-list\"), 0).overflow_y_scrollbar().mode(\"always\").track_scroll(this.side.agentsScroll).children(rows.map(([el]) => el))))"],
  ["+", "        .child(h_flex().h(28).items_center().justify_center()"],
  ["+", "          .child(div().id(\"collapse\").text_size(13).text_color(t.dim).hover((s) => s.text_color(t.foreground)).tooltip(\"Expand sidebar\").on_click(toggleSidebar).child(\"»\")));"],
  ["+", "    }"],
  ["+", "    const sort = sortOf();"],
  ["+", "    return frame()"],
  ["+", "      .child(h_flex().id(\"agents-head\").h(36).pl(12).pr(16).gap(7).flex_none().items_center().cursor_pointer()"],
  ["+", "        .text_color(t.dim).hover((s) => s.text_color(t.foreground))"],
  ["+", "        .map(agentsHeadKey(this, t))"],
  ["+", "        .on_click(toggle)"],
  ["+", "        .child(svg(`mods/workspace-chrome/chevron-${this.open ? \"down\" : \"right\"}.svg`).size(11).flex_none())"],
  ["+", "        .child(div().text_size(11.5).font_medium().child(\"Agents\"))"],
  ["+", "        .child(div().flex_1())"],
  ["+", "        .when(!this.open, (el) => el.child(agentCounts(t, counts)))"],
  ["+", "        .when(this.open, (el) => el.child(div()"],
  ["+", "          .id(\"ag-sort\")"],
  ["+", "          .text_size(11)"],
  ["+", "          .text_color(t.dim)"],
  ["+", "          .hover((s) => s.text_color(t.foreground))"],
  ["+", "          .on_click((_e, cx) => {"],
  ["+", "            cx.stop_propagation();"],
  ["+", "            openOverlay({ mod: \"side-bar\", kind: \"popup\", width: 200, height: 140, props: { sortMenu: true } });"],
  ["+", "          })"],
  ["+", "          .tooltip(`Sort agents: ${sort.label}`)"],
  ["+", "          .child(svg(`mods/workspace-chrome/${sort.icon}.svg`).size(14)))))"],
  ["+", "      .when(this.open && list.length === 0, (el) =>"],
  ["+", "        el.child(div().px(12).pb(10).text_size(12).text_color(t.dim).child(\"No agent status yet. Agents show up here when they report their status. Older versions and agents inside tmux may not.\")))"],
  ["+", "      .when(this.open && list.length > 0, (el) => el.child(fill(v_flex().id(\"ag-list\"), 8).px(8).pb(8).overflow_y_scrollbar().mode(\"always\").track_scroll(this.side.agentsScroll).children(rows.map(([el]) => el))));"],
  ["+", "  }"],
  ["+", "const statusMark = (t, status, compact) => Agents.prototype.status(t, { status }, compact);"],
  ["+", ""],
  ["+", "function agentCounts(t, counts) {"],
  ["+", "  const mark = (status, n) => {"],
  ["+", "    if (status === \"working\") return svg(\"mods/workspace-chrome/spinner.svg\").size(12).flex_none().text_color(n ? t.working : t.dim).when(n > 0, (el) => el.spin(900));"],
  ["+", "    if (status === \"blocked\") return div().size(14).flex_none().rounded(4).bg((n ? t.blocked : t.dim) + \"26\").text_size(10.5).font_bold().text_color(n ? t.blocked : t.dim).flex().items_center().justify_center().child(\"!\");"],
  ["+", "    return div().size(7).mx(3).flex_none().rounded(4).bg(n ? t.done : t.dim);"],
  ["+", "  };"],
  ["+", "  return h_flex().flex_none().gap(10).items_center().text_size(11)"],
  ["+", "    .children([\"blocked\", \"done\", \"working\"].map((status) => h_flex().id(`agents-${status}`).gap(4).items_center()"],
  ["+", "      .text_color(counts[status] ? t[status] : t.dim)"],
  ["+", "      .child(mark(status, counts[status]))"],
  ["+", "      .child(String(counts[status]))));"],
  ["+", "}"],
  ["+", ""],
];

test("the side bar's agents block is herdr's agents mod as upstream/agents.js holds it, with its lines alone", () => {
  const block = markedCopy(join(sideDir, "main.js"), "agents");
  assert.ok(block, "the agents block");
  const body = block.slice(block.indexOf("\n\n") + 2);
  assert.deepEqual(lineDiff(COMPARED.agents.text.split("\n"), body.split("\n")), AGENTS_LINES.map(([sign, line]) => [sign, line]));
});

const sheetSideDir = join(modsDir, "upstream/sheet-side");
const sheetSide = ["spaces.js", "agents.js"].map((f) => readFileSync(join(sheetSideDir, f), "utf8")).join("\n");

test("the side bar's sheet block and the lines SIDE_LINES and AGENTS_LINES mark as sheet-side's are herdr's sheet-side mod's, as its base in mods/upstream holds it", () => {
  const block = markedCopy(join(sideDir, "main.js"), "sheet");
  for (const need of ["const STRONG = {", "const lettersOn = () =>", "export const markFill = ", "const letterMark = ", "const colorFill = ", "function helperChoices() {", "const saveHelperChoices = "]) assert.ok(block?.includes(need), need);
  assert.deepEqual(runsNotIn(block, sheetSide, []), []);
  const lines = new Set(sheetSide.split("\n").map((l) => l.trim()));
  const taken = [...SIDE_LINES, ...AGENTS_LINES].filter(([, , from]) => from === "sheet-side");
  assert.ok(taken.length > 0, "lines taken from sheet-side");
  assert.deepEqual(taken.filter(([sign, line]) => sign !== "+" || !lines.has(line.trim())), []);
});

test("the side bar, the tab bar and the leader hold the same sidebar block: herdr's sheet-side sidebar.js word for word but its import and export, in a scope that gives what herdr's sheet-tabs imports of it but SIDEBAR and findNode, toggleSidebar among them; sheet-tabs ships the same file", () => {
  const source = readFileSync(join(sheetSideDir, "sidebar.js"), "utf8");
  assert.equal(readFileSync(join(modsDir, "upstream/sheet-tabs/sidebar.js"), "utf8"), source, "sheet-tabs' sidebar.js");
  const block = markedCopy(join(sideDir, "main.js"), "sidebar");
  for (const mod of ["tab-bar", "leader"]) assert.equal(markedCopy(join(modsDir, mod, "main.js"), "sidebar"), block, mod);
  const imported = readFileSync(join(modsDir, "upstream/sheet-tabs/main.js"), "utf8").match(/^import \{ (.*) \} from "\.\/sidebar\.js";$/m)[1];
  const names = imported.split(", ").filter((n) => n !== "SIDEBAR" && n !== "findNode").join(", ");
  assert.ok(names.includes("toggleSidebar"), names);
  const lines = block.split("\n");
  const open = lines.indexOf(`const { ${names} } = (() => {`);
  const close = lines.indexOf(`  return { ${names} };`);
  assert.ok(open > 0 && close > open && lines[close + 1] === "})();", `a scope that gives ${names}`);
  const want = source.replace(/\n+$/, "").split("\n").slice(2).map((l) => l.replace(/^export /, ""));
  assert.deepEqual(lines.slice(open + 1, close).map((l) => l.replace(/^ {2}/, "")), want);
});

const SAID = {
  spaces: {
    changed: ["herdr changed its spaces mod", 'Port the change to the copy (mods/side-bar): README, "herdr app".', "warning"],
    shipped: ["herdr has no spaces mod at mods/spaces any more", 'Check the copy (mods/side-bar): README, "herdr app".', "warning"],
    base: ["The copy of herdr's spaces mod (mods/side-bar) has lost its base", 'Without upstream/main.js it cannot compare itself with herdr\'s spaces mod: README, "herdr app".', "warning"],
    failed: "side-bar: cannot compare with herdr's spaces mod: spaces/main.js: read broke",
  },
  agents: {
    changed: ["herdr changed its agents mod", 'Port the change to the copy (mods/side-bar): README, "herdr app".', "warning"],
    shipped: ["herdr has no agents mod at mods/agents any more", 'Check the copy (mods/side-bar): README, "herdr app".', "warning"],
    base: ["The copy of herdr's agents mod (mods/side-bar) has lost its base", 'Without upstream/agents.js it cannot compare itself with herdr\'s agents mod: README, "herdr app".', "warning"],
    failed: "side-bar: cannot compare with herdr's agents mod: agents/main.js: read broke",
  },
};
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

// The other mod's pair as the base holds it, this mod's as `files` says.
function baseHost(mod, files) {
  const host = fakeHost();
  const { shipped, base } = COMPARED[mod];
  host.files = { ...UNCHANGED, ...files };
  for (const path of [shipped, base]) if (!(path in files)) delete host.files[path];
  return host;
}

test("UI: at start the side bar says when herdr's spaces mod or its agents mod is no longer its base, once a start, and nothing while it is", async () => {
  for (const mod of ["spaces", "agents"]) {
    const { shipped, base, text } = COMPARED[mod];
    const same = baseHost(mod, { [shipped]: text, [base]: text });
    await sideBar({ host: same });
    assert.deepEqual(notices(same), [], `${mod}: herdr's is the base`);
    const Side = await sideModule();
    const changed = baseHost(mod, { [shipped]: `${text}// herdr's next version\n`, [base]: text });
    await sideBar({ Side, host: changed });
    assert.deepEqual(notices(changed), [SAID[mod].changed], `${mod}: herdr's changed`);
    await sideBar({ Side, host: changed });
    assert.deepEqual(notices(changed), [SAID[mod].changed], `${mod}: a second copy of the same start`);
    const next = baseHost(mod, changed.files);
    await sideBar({ host: next });
    assert.deepEqual(notices(next), [SAID[mod].changed], `${mod}: the next start`);
  }
});

test("UI: at start the side bar says when herdr's spaces or agents mod or its base of it is missing, and a read it cannot make only in herdr's log", async () => {
  for (const mod of ["spaces", "agents"]) {
    const { shipped, base, text } = COMPARED[mod];
    for (const [name, files, said] of [
      ["herdr's missing", { [base]: text }, [SAID[mod].shipped]],
      ["the base missing", { [shipped]: text }, [SAID[mod].base]],
      ["both missing", {}, [SAID[mod].shipped, SAID[mod].base]],
    ]) {
      const host = baseHost(mod, files);
      const lines = await warnLines(() => sideBar({ host }));
      assert.deepEqual([lines, notices(host)], [[], said], `${mod}: ${name}`);
    }
    const host = baseHost(mod, { [base]: text, [shipped]: new Error("read broke") });
    const lines = await warnLines(() => sideBar({ host }));
    assert.deepEqual([lines, notices(host)], [[SAID[mod].failed], []], `${mod}: a read broke`);
  }
});

test("UI: under herdr-app check the side bar compares nothing and reads nothing", async () => {
  const host = fakeHost();
  host.checking = () => true;
  const lines = await warnLines(() => sideBar({ host }));
  assert.deepEqual([host.reads, lines, host.notes], [[], [], []]);
});

// ---- A space's git ----

test("a space's git runs with the status bar's overrides, rev-parse in the C locale, in its folder on its machine, and reads its branch and how far it is from its upstream", async () => {
  const HARDENED = ["--no-optional-locks", "--no-lazy-fetch", "-c", "core.fsmonitor=false", "-c", "core.untrackedCache=false", "-c", "safe.bareRepository=explicit"];
  const answers = { "--show-toplevel": "/srv/app\n", "--git-common-dir": "/srv/app/.git\n", HEAD: "refs/heads/main\n", "HEAD...@{upstream}": "2\t1\n" };
  const host = fakeHost();
  const asked = [];
  host.exec = async (cmd, args, opts) => (asked.push([cmd, args, opts]), { code: 0, stdout: answers[args.at(-1)], stderr: "" });
  const { view, cx } = await sideBar({ host });
  asked.length = 0;
  const key = JSON.stringify(["vps", "/srv/app/src"]);
  await view.check(key, cx);
  const where = { cwd: "/srv/app/src", on: "vps" };
  assert.deepEqual(asked, [
    ["env", ["LC_ALL=C", "git", ...HARDENED, "rev-parse", "--path-format=absolute", "--show-toplevel"], where],
    ["env", ["LC_ALL=C", "git", ...HARDENED, "rev-parse", "--path-format=absolute", "--git-common-dir"], where],
    ["git", [...HARDENED, "symbolic-ref", "-q", "HEAD"], where],
    ["git", [...HARDENED, "rev-list", "--left-right", "--count", "HEAD...@{upstream}"], where],
  ]);
  assert.deepEqual([view.git[key].branch, view.git[key].ahead, view.git[key].behind], ["main", 2, 1]);
});

test("a space's git that refuses its folder leaves the space to be asked again and is said on the console once for that place; git's own no repo is said nowhere", async () => {
  const key = JSON.stringify(["vps", "/srv/app/src"]);
  for (const [name, answer, said] of [
    ["a git older than 2.44", { code: 129, stderr: "error: unknown option `no-lazy-fetch'\nusage: git [-v | --version]" }, "error: unknown option `no-lazy-fetch'"],
    ["a bare repo it was not pointed at", { code: 128, stderr: "fatal: cannot use bare repository '/srv/app/x' (safe.bareRepository is 'explicit')" }, "fatal: cannot use bare repository '/srv/app/x' (safe.bareRepository is 'explicit')"],
    ["a folder of another owner", { code: 128, stderr: "fatal: detected dubious ownership in repository at '/srv/app'\nTo add an exception" }, "fatal: detected dubious ownership in repository at '/srv/app'"],
    ["without a word", { code: 2, stderr: "" }, "git rev-parse failed with 2"],
  ]) {
    const host = fakeHost();
    host.exec = async () => ({ stdout: "", ...answer });
    const { view, cx } = await sideBar({ host });
    const lines = await warnLines(async () => {
      await view.check(key, cx);
      await view.check(key, cx);
    });
    assert.deepEqual(lines, [`side-bar: git in /srv/app/src on vps failed: ${said}`], name);
    assert.deepEqual([view.git[key], view.unsure.has(key)], [null, true], name);
  }
  const host = fakeHost();
  host.exec = async () => ({ code: 128, stdout: "", stderr: "fatal: not a git repository (or any of the parent directories): .git" });
  const { view, cx } = await sideBar({ host });
  const lines = await warnLines(() => view.check(key, cx));
  assert.deepEqual([lines, view.git[key], view.unsure.has(key)], [[], null, false]);
});

// ---- The tree: spaces, tabs and panes ----

// The rows under a space, by id; null while it is folded.
const under = (bar, space) => {
  const box = byId(bar, `space-tree-${space}`);
  return box ? box.kids.slice(1).map(idOf).filter((id) => id !== `tree-lines-${space}`) : null;
};
const extras = (bar, space) => {
  const row = byId(bar, `space-${space}`);
  return row.kids[0].kids;
};

test("UI: a folded space's row counts its tabs and panes, after its name, with a tooltip that says so, then its badge; unfolded, nothing stands in their place", async () => {
  const { render, cx } = await sideBar();
  const unfolded = extras(render(), "s2");
  assert.equal(byId(render(), "counts-s2"), null, "unfolded: no counts");
  assert.deepEqual(unfolded.slice(-2).map((k) => [k.with.flex_1 !== undefined, k.with.w?.[0] ?? null, idOf(k)]), [[true, null, null], [false, null, "fold-s2"]], "after the name's tail the chevron alone");
  clickOf(byId(render(), "fold-s2"))({}, cx);
  const counts = byId(render(), "counts-s2");
  assert.deepEqual(texts(counts), ["2", "3"]);
  assert.deepEqual(all(counts, (e) => e.kind === "svg").map((e) => e.with.path[0]), ["mods/workspace-chrome/layers.svg", "mods/workspace-chrome/terminal.svg"]);
  assert.deepEqual(counts.with.tooltip, ["2 tabs, 3 panes"]);
  const folded = extras(render(), "s2");
  assert.deepEqual(folded.map(idOf), [...unfolded.slice(0, -1).map(idOf), "counts-s2", null, "fold-s2"], "folded: the counts and the badge before the chevron, the rest as unfolded");
  assert.equal(folded.at(-2).with.w[0], 14, "the badge's 14 px cell");
  assert.equal(byId(render(), "counts-s1"), null, "s1 still unfolded");
  const { host, render: one, cx: oneCx } = await sideBar();
  host.spaceList = [{ ...host.spaceList[0], tabs: [{ ...host.spaceList[0].tabs[1] }] }];
  clickOf(byId(one(), "fold-s1"))({}, oneCx);
  assert.deepEqual(byId(one(), "counts-s1").with.tooltip, ["1 tab, 1 pane"]);
});

const opened = (bar, ids = ["s1", "s2"]) => ids.map((s) => under(bar, s) !== null);
const show = (host, id) => host.spaceList.forEach((s) => (s.active = s.id === id));

test("UI: a space nobody folded or unfolded starts unfolded; its chevron folds and unfolds it, kept for the next start; which space is shown folds or unfolds none; its press selects no space", async () => {
  const { host, render, cx } = await sideBar();
  assert.deepEqual(opened(render()), [true, true], "the shown space and the other");
  const chevron = byId(render(), "fold-s2");
  const down = handlerOf(chevron, "on_mouse_down");
  const press = fakeCx();
  down({}, press);
  assert.equal(press.stopped, 1, "the press stops at the chevron: no drag, no select");
  clickOf(chevron)({}, cx);
  assert.deepEqual(opened(render()), [true, false], "folded");
  show(host, "s2");
  assert.deepEqual(opened(render()), [true, false], "s2 shown: still folded, s1 still unfolded");
  clickOf(byId(render(), "fold-s1"))({}, cx);
  show(host, "s1");
  assert.deepEqual(opened(render()), [false, false], "s1 folded, then shown: still folded");
  clickOf(byId(render(), "fold-s2"))({}, cx);
  assert.deepEqual(opened(render()), [false, true], "unfolded");
  const next = await sideBar({ keep: true });
  assert.deepEqual(opened(next.render()), [false, true], "the next start");
  assert.deepEqual([host.runs, next.host.runs], [[], []]);
});

const rowPress = (bar, space) => handlerOf(byId(bar.render(), `space-${space}`), "on_mouse_down")({}, bar.cx);
const rowRelease = (bar, space) => handlerOf(byId(bar.render(), `space-${space}`), "on_mouse_up")({}, bar.cx);
const rowClick = (bar, space) => {
  rowPress(bar, space);
  rowRelease(bar, space);
};

test("UI: a click on the shown space's row folds and unfolds it as its chevron does, kept alike, and selects nothing; a click on another space's row only shows it; whether the space was shown counts at the press, so the click that shows a space never folds it", async () => {
  const bar = await sideBar();
  rowClick(bar, "s1");
  assert.deepEqual([opened(bar.render()), bar.host.runs], [[false, true], []], "the shown space folds");
  const byRow = memory.get("spaces-open");
  rowClick(bar, "s1");
  assert.deepEqual([opened(bar.render()), bar.host.runs], [[true, true], []], "and unfolds");
  const chevron = await sideBar();
  clickOf(byId(chevron.render(), "fold-s1"))({}, chevron.cx);
  assert.equal(memory.get("spaces-open"), byRow, "kept as the chevron keeps it");
  const other = await sideBar();
  rowClick(other, "s2");
  assert.deepEqual([opened(other.render()), other.host.runs], [[true, true], [["space.select", { id: "s2" }]]], "another space: shown, nothing folds");
  const shows = await sideBar();
  rowPress(shows, "s2");
  show(shows.host, "s2");
  rowRelease(shows, "s2");
  assert.deepEqual([opened(shows.render()), shows.host.runs], [[true, true], [["space.select", { id: "s2" }]]], "shown between press and release: the click shows it, nothing folds");
  const left = await sideBar();
  rowPress(left, "s1");
  show(left.host, "s2");
  rowRelease(left, "s1");
  assert.deepEqual([opened(left.render()), left.host.runs], [[false, true], []], "shown at the press, another shown since: it folds");
});

test("UI: a press on the shown space's row dragged onto another space's row moves it there and folds none", async () => {
  const bar = await sideBar();
  rowPress(bar, "s1");
  byId(bar.render(), "space-s2").calls.find((c) => c[0] === "on_mouse_move")[1]({}, bar.cx);
  rowRelease(bar, "s2");
  assert.deepEqual([opened(bar.render()), bar.host.runs], [[true, true], [["space.move", { id: "s1", index: 2 }]]]);
});

test("UI: Enter on the shown space's row, and a click on it in the narrow rail, show it as before and fold nothing", async () => {
  const bar = await keyed();
  goTo(bar, "space-s1");
  press(bar, "enter");
  assert.deepEqual([opened(bar.render()), bar.host.runs], [[true, true], [["space.select", { id: "s1" }], ["pane.focus", { pane: "p1" }]]], "Enter");
  const host = keysHost();
  host.tree = { id: "sidebar", size: { px: 44 } };
  const rail = await sideBar({ host });
  clickOf(byId(rail.render(), "space-s1"))({}, rail.cx);
  host.tree = null;
  assert.deepEqual([opened(rail.render()), host.runs], [[true, true], [["space.select", { id: "s1" }]]], "the narrow rail");
});

test("UI: the button beside + folds every space when all are unfolded, else unfolds every space, once, kept for the next start; it is lit while all are unfolded; a space made later starts unfolded", async () => {
  const { render, cx } = await sideBar();
  const mode = () => byId(render(), "space-mode");
  assert.deepEqual([mode().with.tooltip, mode().with.bg], [["Fold every space"], ["#selected"]]);
  clickOf(mode())({}, cx);
  assert.deepEqual(opened(render()), [false, false], "all were unfolded: all folded");
  assert.deepEqual([mode().with.tooltip, mode().with.bg], [["Unfold every space"], undefined]);
  clickOf(byId(render(), "fold-s1"))({}, cx);
  assert.deepEqual(opened(render()), [true, false], "a chevron after it");
  assert.deepEqual([mode().with.tooltip, mode().with.bg], [["Unfold every space"], undefined], "one unfolded: not lit");
  clickOf(mode())({}, cx);
  assert.deepEqual(opened(render()), [true, true], "one was folded: all unfolded");
  assert.deepEqual([mode().with.tooltip, mode().with.bg], [["Fold every space"], ["#selected"]]);
  clickOf(byId(render(), "fold-s2"))({}, cx);
  assert.deepEqual(opened(render()), [true, false], "a chevron after it");
  const next = await sideBar({ keep: true });
  assert.deepEqual([opened(next.render()), byId(next.render(), "space-mode").with.bg], [[true, false], undefined], "the next start");
  clickOf(byId(next.render(), "space-mode"))({}, next.cx);
  assert.equal(byId(next.render(), "space-mode").with.bg[0], "#selected");
  clickOf(byId(next.render(), "space-mode"))({}, next.cx);
  assert.deepEqual(opened(next.render()), [false, false], "unfolded all, then folded all");
  const later = fakeHost();
  later.spaceList.push({ id: "s3", index: 3, name: "notes", named: false, folder: "/home/u/notes", machine: null, active: false, status: null, tabs: [] });
  const after = await sideBar({ host: later, keep: true });
  assert.deepEqual(opened(after.render(), ["s1", "s2", "s3"]), [false, false, true], "kept, and s3, made after it, unfolded");
});

test("UI: a tab with one pane is one row, its icon and title; a tab with more is a row with its pane count and its panes beneath on tree lines; the button beside + and a layout choice kept from before change neither", async () => {
  memory.clear();
  memory.set("spaces-detailed", "true");
  const { render, cx } = await sideBar({ keep: true });
  const bar = render();
  assert.deepEqual(under(bar, "s1"), ["tab-t1", "pane-p1", "pane-p2", "pane-p3"]);
  assert.deepEqual(under(bar, "s2"), ["tab-t3", "pane-p4", "pane-p5", "pane-p6"]);
  assert.deepEqual(texts(byId(bar, "tab-t1")).slice(0, 2), ["Fix alert routing", "2"]);
  assert.deepEqual(texts(byId(bar, "tab-t3")).slice(0, 1), ["nvim config"], "a named tab keeps its name");
  assert.deepEqual(texts(byId(bar, "pane-p3")).slice(0, 1), ["Neovim"], "an unnamed tab's number gives way to its program");
  assert.deepEqual(byId(bar, "tree-lines-s1").kids.map((l) => [Boolean(l.with.border_l), Boolean(l.with.border_b)]), [[true, true], [true, true]], "two lines, p1's and p2's; none for a tab's only pane");
  assert.deepEqual([byId(bar, "pane-p1").with.pl[0], byId(bar, "pane-p3").with.pl[0]], [39, 35]);
  assert.deepEqual(byId(bar, "pane-p3").kids[0].kids[0].with.path, ["icons/nvim.svg"]);
  assert.deepEqual(byId(bar, "pane-p6").kids.find((k) => k.kids?.[0]?.kind === "image").kids[0].with.path, ["icons/claude.svg"], "a picture icon as image()");
  clickOf(byId(render(), "space-mode"))({}, cx);
  clickOf(byId(render(), "space-mode"))({}, cx);
  assert.deepEqual([under(render(), "s1"), under(render(), "s2")], [under(bar, "s1"), under(bar, "s2")], "folded and unfolded again: the same rows");
});

test("UI: an unfolded space's row keeps 2 px below its avatar and its tab and pane rows are 24 px: 4 px between the avatar and the first row's 20 px logo, as between any two rows' logos; a folded space's row and one without tabs keep herdr's 30 px", async () => {
  const { render, cx } = await sideBar();
  const bar = render();
  const space = byId(bar, "space-s1");
  const pt = space.with.pt?.[0] ?? 0;
  const below = (space.with.h[0] - pt - 18) / 2;
  assert.deepEqual([space.with.h[0], pt, below], [26, 4, 2]);
  const rows = under(bar, "s1").map((id) => byId(bar, id).with.h[0]);
  assert.deepEqual(rows, [24, 24, 24, 24]);
  assert.deepEqual([below + (24 - 20) / 2, 24 - 20], [4, 4], "the space to its first row as row to row");
  clickOf(byId(render(), "fold-s1"))({}, cx);
  assert.deepEqual([byId(render(), "space-s1").with.h[0], byId(render(), "space-s1").with.pt[0]], [30, 0], "folded");
  const later = fakeHost();
  later.spaceList.push({ id: "s3", index: 3, name: "notes", named: false, folder: "/home/u/notes", machine: null, active: false, status: null, tabs: [] });
  const none = byId((await sideBar({ host: later })).render(), "space-s3");
  assert.deepEqual([none.with.h[0], none.with.pt[0]], [30, 0], "no tabs");
});

test("UI: an unfolded space draws its tree lines last, over every row's background: each at its pane row's padding inside the row's 1 px cursor border, from 4 px above that row to the middle of its first line, past a row made taller by a worktree; the rows keep the lines' 13 px", async () => {
  const bar = (await sideBar({ host: usageHost() })).render();
  const box = byId(bar, "space-tree-s1");
  const lines = box.kids.at(-1);
  assert.deepEqual([idOf(lines), lines.with.absolute, lines.with.left, lines.with.top], ["tree-lines-s1", [], [0], [0]], "the last child, on top");
  const p1 = byId(bar, "pane-p1");
  const tall = p1.with.h[0];
  assert.ok(tall > 24, "p1 has a worktree line");
  assert.deepEqual(lines.kids.map((l) => [l.with.absolute, l.with.left[0], l.with.top[0], l.with.h[0], l.with.w[0]]), [
    [[], 39 + 1, 26 + 24 - 4, 12 + 4, 9],
    [[], 39 + 1, 26 + 24 + tall - 4, 12 + 4, 9],
  ]);
  assert.deepEqual(["pane-p1", "pane-p2"].map((id) => [all(byId(bar, id), (e) => e.with.border_l).length, byId(bar, id).kids[0].with.w[0], byId(bar, id).kids[0].with.mr[0]]), [[0, 9, 4], [0, 9, 4]]);
});

test("UI: a click on a pane row focuses that pane, on a tab row shows its space and tab", async () => {
  const { render, host, cx } = await sideBar();
  clickOf(byId(render(), "pane-p3"))({}, cx);
  clickOf(byId(render(), "tab-t1"))({}, cx);
  assert.deepEqual(host.runs, [["pane.focus", { pane: "p3" }], ["space.select", { id: "s1" }], ["tab.select", { id: "t1" }]]);
});

test("UI: a pane row names its folder only where it differs from the space's, below it relative, under home with ~, home itself as ~, on another machine in full", async () => {
  const { render } = await sideBar();
  const bar = render();
  const folder = (id) => texts(byId(bar, id))[1] ?? null;
  assert.deepEqual(["p1", "p2", "p3", "p4", "p5", "p6"].map((p) => folder(`pane-${p}`)), [null, "ansible", null, null, "/tmp", "nvim"]);
  const { host, render: again } = await sideBar();
  host.paneList[1].cwd = "/home/u/elsewhere";
  assert.equal(texts(byId(again(), "pane-p2"))[1], "~/elsewhere");
  host.paneList[1].cwd = "/home/u";
  assert.equal(texts(byId(again(), "pane-p2"))[1], "~");
  host.paneList[1].cwd = "/home/user";
  assert.equal(texts(byId(again(), "pane-p2"))[1], "/home/user", "a folder whose name only starts like home's");
  host.spaceList[0].machine = "vps";
  for (const cwd of ["/home/u", "/home/u/elsewhere"]) {
    host.paneList[1].cwd = cwd;
    assert.equal(texts(byId(again(), "pane-p2"))[1], cwd, "on another machine, whose home this one does not know");
  }
});

test("UI: the focused pane's row is marked raised, the others are not", async () => {
  const { render } = await sideBar();
  const bar = render();
  assert.deepEqual(["pane-p1", "pane-p2", "pane-p3"].map((id) => byId(bar, id).with.bg?.[0] ?? null), ["#raised", null, null]);
});

test("UI: a folded space's badge is its most urgent agent, a spinner while an agent in it works, the red ! instead once one needs you; unfolded, its row shows no badge", async () => {
  const { host, render, cx } = await sideBar();
  const badgeOf = (space) => {
    const cell = extras(render(), space).find((k) => typeof k !== "string" && k.with.w?.[0] === 14);
    return cell ? markOf(cell) : null;
  };
  assert.deepEqual([badgeOf("s1"), badgeOf("s2")], [null, null], "unfolded: s1 working, s2 needing you");
  clickOf(byId(render(), "fold-s2"))({}, cx);
  assert.equal(badgeOf("s2"), "blocked", "folded, needing you");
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
  host.spaceList[0].status = null;
  host.paneList.forEach((p) => (p.status = null));
  assert.equal(badgeOf("s1"), "none", "folded, no agent");
  host.spaceList[0].status = "blocked";
  clickOf(byId(render(), "fold-s1"))({}, cx);
  assert.equal(badgeOf("s1"), null, "unfolded again: none, though one needs you");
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
  if (id?.startsWith("space-tree-")) {
    const row = el.kids[0];
    const gap = row.with.pt?.[0] ?? 0;
    return asHerdrs({ ...row, calls: row.calls.filter((c) => c[0] !== "pt").map((c) => (c[0] === "h" ? ["h", c[1] + gap] : c)) });
  }
  const kids = el.kids.filter((k) => {
    const kid = idOf(k);
    return !(kid?.startsWith("counts-") || kid?.startsWith("fold-") || kid === "space-mode" || (typeof k !== "string" && k.kind === "h_flex" && k.with.w?.[0] === 14) || (typeof k !== "string" && k.kind === "div" && k.calls.length === 1 && k.calls[0][0] === "flex_1" && el.kids.some((x) => idOf(x) === "space-mode")));
  });
  return { ...el, kids: kids.map(asHerdrs) };
}

// Without the clear 1 px border every row the keyboard cursor reaches keeps.
function withoutCursor(el) {
  if (typeof el === "string") return el;
  const at = el.calls.findIndex((c, i) => c[0] === "border" && c[1] === 1 && el.calls[i + 1]?.[0] === "border_color" && el.calls[i + 1][1] === "#00000000");
  const calls = at < 0 ? el.calls : el.calls.filter((_c, i) => i !== at && i !== at + 1);
  return { ...el, calls, kids: el.kids.map(withoutCursor) };
}

async function bothDrawn(tree) {
  const herdrs = await sideModule(sideBase);
  const mine = await sideBar();
  mine.host.tree = tree;
  const theirs = await sideBar({ Side: herdrs });
  theirs.host.tree = tree;
  const drawnMine = mine.render();
  assert.equal(idOf(drawnMine.kids.at(-1).kids[0]), "agents-head", "the agents section last");
  return [withoutCursor({ ...drawnMine, kids: drawnMine.kids.slice(0, -1) }), theirs.render()];
}

// Without what sheet-side draws in their place (tested below): a space's
// mark and name in a row, its mark, tooltip and status glyph in the rail.
function withoutMarks(el) {
  if (typeof el === "string") return el;
  if (idOf(el)?.startsWith("space-") && el.with.w?.[0] === 32) return { ...el, calls: el.calls.filter((c) => c[0] !== "tooltip"), kids: [] };
  if (idOf(el)?.startsWith("space-") && el.kind === "v_flex" && !idOf(el).startsWith("space-tree-")) {
    const [line, ...rest] = el.kids;
    const kept = line.kids.filter((k) => typeof k === "string" || !((k.kind === "h_flex" && (k.with.size?.[0] === 18 || k.with.w?.[0] === 15)) || k.with.min_w?.[0] === 48));
    return { ...el, kids: [{ ...line, kids: kept.map(withoutMarks) }, ...rest.map(withoutMarks)] };
  }
  return { ...el, kids: el.kids.map(withoutMarks) };
}

test("UI: in the narrow rail the spaces draw as herdr's spaces mod draws them, but for the keyboard cursor's border, each space's mark, tooltip and status glyph and the agents section below", async () => {
  const [mine, theirs] = await bothDrawn({ id: "sidebar", size: { px: 44 } });
  assert.deepEqual(drawn(withoutMarks(mine)), drawn(withoutMarks(theirs)));
  assert.notDeepEqual(drawn(mine), drawn(theirs));
});

test("UI: wide, a space's row and the list draw as herdr's spaces mod draws them, but for the keyboard cursor's border, the space's mark and name, the counts, badge, chevron, an unfolded space's row's room below, the tabs and panes, the mode button and the agents section below", async () => {
  const [mine, theirs] = await bothDrawn(null);
  assert.deepEqual(drawn(withoutMarks(asHerdrs(mine))), drawn(withoutMarks(theirs)));
  assert.notDeepEqual(drawn(mine), drawn(theirs));
});

// herdr's sheet-side SpaceList (mods/upstream/sheet-side/spaces.js), fresh.
const sheetSpaceList = async () => (await import(`${pathToFileURL(join(sheetSideDir, "spaces.js")).href}?start=${++imports}`)).SpaceList;

// homelab (shown) and an emoji-named space in theme colours, two more in
// custom colours, one light and one dark.
function marksHost(options) {
  const host = fakeHost();
  const bare = (id, index, name) => ({ id, index, name, named: true, folder: `/home/u/${id}`, machine: null, branch: "main", active: false, status: "done", tabs: [] });
  host.spaceList = [host.spaceList[0], { ...host.spaceList[1], name: "🎮 dotfiles" }, bare("s3", 3, "light"), bare("s4", 4, "dark")];
  host.sharedValues["space.colors"] = { s1: "ansi3", s2: "ansi4", s3: "#f4c282", s4: "#1b2b3b" };
  host.optionsValue = options;
  return host;
}

async function sheetSideRows(host, collapsed) {
  const SpaceList = await sheetSpaceList();
  globalThis.__sideHost = host;
  const checking = host.checking;
  host.checking = () => true;
  const list = new SpaceList(fakeCx(), false);
  host.checking = checking;
  return { kind: "rows", with: {}, calls: [], kids: list.rows(THEME, collapsed, host.spaces()) };
}

const markAndName = (row) => row.kids[0].kids.slice(0, 2);
const asPair = (row) => ({ kind: "mark and name", calls: [], kids: markAndName(row) });
const railMark = (cell) => ({ kind: "rail mark", calls: cell.calls.filter((c) => c[0] === "tooltip"), kids: cell.kids });

test("UI: a space's mark and name draw as herdr's sheet-side draws them under each Space marks option, read at every render: color, the default, a 9 px dot in the theme's colour or the leading emoji, letter its first letter or emoji on herdr's strong colour; the name without its leading emoji, muted but on the shown space; in the rail the mark a size up, its tooltip and status glyph; a worktree under its repo has the branch icon in place of a mark and keeps its name in full", async () => {
  for (const options of [{}, { space_marks: "color" }, { space_marks: "letter" }]) {
    for (const [tree, collapsed] of [[null, false], [{ id: "sidebar", size: { px: 44 } }, true]]) {
      const host = marksHost(options);
      host.tree = tree;
      const { render } = await sideBar({ host });
      const mine = render();
      const theirs = await sheetSideRows(marksHost(options), collapsed);
      for (const s of host.spaceList) {
        const pick = collapsed ? railMark : asPair;
        assert.deepEqual(drawn(pick(withoutCursor(byId(mine, `space-${s.id}`)))), drawn(pick(byId(theirs, `space-${s.id}`))), `${JSON.stringify(options)} ${collapsed ? "rail" : "wide"}: ${s.name}`);
      }
    }
  }
  const host = marksHost({});
  const { render } = await sideBar({ host });
  const [dot, name] = markAndName(byId(render(), "space-s1"));
  assert.deepEqual([dot.with.w, dot.kids[0].with.size, dot.kids[0].with.bg, name.with.text_color, name.kids], [[15], [9], ["#ansi3"], ["#foreground"], ["homelab"]]);
  const [emoji, plain] = markAndName(byId(render(), "space-s2"));
  assert.deepEqual([emoji.kids[0].kids, plain.with.text_color, plain.kids], [["🎮"], ["#muted"], ["dotfiles"]]);
  host.optionsValue = { space_marks: "letter" };
  const letters = (id) => markAndName(byId(render(), `space-${id}`))[0];
  assert.deepEqual(["s1", "s2", "s3", "s4"].map((id) => [letters(id).with.bg[0], letters(id).with.text_color[0], letters(id).kids[0]]), [["#c8653a", "#ffffff", "H"], ["#3f74d9", "#ffffff", "🎮"], ["#f4c282", "#1b1b1b", "L"], ["#1b2b3b", "#ffffff", "D"]]);

  const trees = marksHost({});
  trees.spaceList = [...trees.spaceList, { ...trees.spaceList[2], id: "s5", index: 5, name: "🎮 feat", folder: "/home/u/s5" }];
  trees.exec = async (_cmd, args, { cwd }) => {
    if (cwd !== "/home/u/s3" && cwd !== "/home/u/s5") return { code: 128, stdout: "", stderr: "fatal: not a git repository" };
    const answers = { "--show-toplevel": `${cwd}\n`, "--git-common-dir": "/home/u/s3/.git\n", HEAD: "refs/heads/feat\n", "HEAD...@{upstream}": "0\t0\n" };
    return { code: 0, stdout: answers[args.at(-1)], stderr: "" };
  };
  const withTree = await sideBar({ host: trees });
  withTree.view.checkNew(withTree.cx);
  await settle();
  for (const options of [{}, { space_marks: "letter" }]) {
    trees.optionsValue = options;
    const line = byId(withTree.render(), "space-s5").kids[0];
    const [branch, name] = line.kids;
    assert.deepEqual([line.with.pl, branch.kind, branch.with.path, name.kids], [[22], "svg", ["mods/workspace-chrome/branch.svg"], ["🎮 feat"]], JSON.stringify(options));
    assert.deepEqual(all(line, (e) => e.with.size?.[0] === 18 || e.with.w?.[0] === 15 || e.with.size?.[0] === 9), [], `${JSON.stringify(options)}: no mark`);
  }
});

// ---- The agents section ----

const agent = (address, pane, space, tab, status, extra = {}) => ({
  address, pane, space, space_name: space === "s1" ? "homelab" : "dotfiles", tab, tab_index: 1, tab_name: "1",
  status, since: null, app: "claude", program: CLAUDE, title: "Claude Code", pane_name: null, seq: 1, pinned: false, focused: false, ...extra,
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
  assert.deepEqual([list.with.h, Boolean(list.with.overflow_y_scrollbar), list.with.flex_none], [[7 * 30 + 8], true, []]);
  assert.deepEqual(list.kids.map(idOf), ["sec-4", "ag-a6", "ag-a8", "sec-3", "ag-a7", "sec-2", "ag-a1"]);
  assert.equal(byId(render(), "agents-blocked"), null, "unfolded: no counts in the header");
  const next = await sideBar({ host: agentsHost(), keep: true });
  assert.notEqual(byId(next.render(), "ag-list"), null, "unfolded at the next start");
  clickOf(byId(next.render(), "agents-head"))({}, next.cx);
  const again = await sideBar({ host: agentsHost(), keep: true });
  assert.equal(byId(again.render(), "ag-list"), null, "folded at the start after");
});

test("UI: the open list is as tall as its rows and the 8 px below them, at most 240 px, and scrolls beyond; in the narrow rail as tall as its rows", async () => {
  const host = agentsHost();
  host.terminals = () => [{ address: "a1", state: "live" }, { address: "k1", parent: "a1", state: "live", status: "working", program: CLAUDE }];
  const { render, cx } = await sideBar({ host });
  clickOf(byId(render(), "agents-head"))({}, cx);
  const tall = (list) => list.kids.reduce((sum, row) => sum + row.with.h[0], 0);
  let list = byId(render(), "ag-list");
  assert.deepEqual(list.kids.map((row) => [idOf(row), row.with.h[0]]), [["sec-4", 30], ["ag-a6", 30], ["sec-3", 30], ["ag-a7", 30], ["sec-2", 30], ["ag-a1", 30], ["sub-k1", 26]]);
  assert.deepEqual([list.with.h, list.with.pb, list.with.max_h], [[tall(list) + 8], [8], undefined], "no max_h: its rows would stop at it and never scroll");
  for (let i = 0; i < 6; i++) host.agentList.push(agent(`b${i}`, `q${i}`, "s2", "t3", "idle"));
  list = byId(render(), "ag-list");
  assert.ok(tall(list) > 240, String(tall(list)));
  assert.deepEqual([list.with.h, Boolean(list.with.overflow_y_scrollbar)], [[240], true]);
  host.agentList.length = 3;
  host.tree = { id: "sidebar", size: { px: 44 } };
  list = byId(render(), "ag-list");
  assert.deepEqual([list.kids.map((row) => row.with.h[0]), list.with.h], [[26, 26, 26], [78]]);
});

test("every tree the side bar, tab bar and status bar tests draw passes the scroll height check: a scroll area has h() or size() of its own, or size_full(), h_full() or flex_1() in a column under a parent with a definite height. It reads drawn trees, so it sees only what the tests draw and no layout: heights alone. flex_1() in a row is no height; the agents list as it was, flex_none() with only max_h() in a part without a height, fails, and so does flex_1() in a part with only max_h()", async () => {
  const was = element("v_flex").size_full().child(element("v_flex").flex_none().border_t(1)
    .child(element("v_flex").id("ag-list").flex_none().max_h(240).min_h(0).px(8).pb(8).overflow_y_scrollbar().mode("always")));
  assert.deepEqual(unsizedScrolls(was), ["v_flex > v_flex > ag-list"]);
  assert.throws(() => sized(was), /ag-list/);
  const grown = element("v_flex").size_full().child(element("v_flex").flex_none().border_t(1).max_h(240)
    .child(element("v_flex").id("ag-list").flex_1().min_h(0).px(8).overflow_y_scrollbar().mode("always")));
  assert.deepEqual(unsizedScrolls(grown), ["v_flex > v_flex > ag-list"]);
  const row = element("h_flex").h(30).child(element("div").id("strip").flex_1().overflow_x_scrollbar());
  assert.deepEqual(unsizedScrolls(row), ["h_flex > strip"]);
  const { host, render, cx } = await sideBar({ host: agentsHost() });
  clickOf(byId(render(), "agents-head"))({}, cx);
  for (const [name, tree] of [["wide", null], ["the narrow rail", { id: "sidebar", size: { px: 44 } }]]) {
    host.tree = tree;
    const unsized = render();
    delete byId(unsized, "ag-list").with.h;
    delete unsized.with.size_full;
    assert.deepEqual(unsizedScrolls(unsized), ["v_flex > v_flex", "v_flex > v_flex > ag-list"], `${name}: the spaces list without the root's height, the agents list without its own`);
  }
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

test("UI: of agents that have waited since the same moment the jump takes the first in herdr's agents list", async () => {
  const now = Date.now;
  try {
    Date.now = () => 1000;
    const { host, render } = await sideBar({ host: agentsHost() });
    host.agentList[2].status = "blocked";
    render();
    await command(host, "jump_oldest_waiting");
    assert.deepEqual(host.runs.at(-1), ["pane.focus", { pane: "p6" }], "a6 first");
    host.agentList = [host.agentList[2], host.agentList[1], host.agentList[0]];
    await command(host, "jump_oldest_waiting");
    assert.deepEqual(host.runs.at(-1), ["pane.focus", { pane: "p7" }], "a7 first");
  } finally {
    Date.now = now;
  }
});

// a6 seen waiting at 1000, a7 at 5000, a1 working since 1000, each by the side bar's own record.
async function agedAgents() {
  let clock = 1000;
  Date.now = () => clock;
  const bar = await sideBar({ host: agentsHost() });
  bar.render();
  clock = 5000;
  bar.host.agentList[2].status = "blocked";
  bar.render();
  return { ...bar, at: (ms) => (clock = ms) };
}

test("UI: the jump goes by herdr's since where an agent has one, and by the side bar's own record of when it saw the state change where since is null", async () => {
  const now = Date.now;
  try {
    const { host } = await agedAgents();
    const [, a6, a7] = host.agentList;
    a7.since = 500;
    await command(host, "jump_oldest_waiting");
    assert.deepEqual(host.runs.at(-1), ["pane.focus", { pane: "p7" }], "a7 waits since 500 by herdr, a6 since 1000 by the record");
    a6.since = 200;
    await command(host, "jump_oldest_waiting");
    assert.deepEqual(host.runs.at(-1), ["pane.focus", { pane: "p6" }], "a6 since 200, a7 since 500, both by herdr");
    a6.since = 9000;
    await command(host, "jump_oldest_waiting");
    assert.deepEqual(host.runs.at(-1), ["pane.focus", { pane: "p7" }], "herdr's since over the record's 1000");
  } finally {
    Date.now = now;
  }
});

test("UI: the priority sort puts the newer state first within a section by herdr's since where an agent has one, and by the side bar's own record where since is null", async () => {
  const now = Date.now;
  try {
    const { host, render } = await agedAgents();
    assert.deepEqual(host.orders.at(-1), ["a7", "a6", "a1"], "by the record: a7 since 5000, a6 since 1000");
    const [, a6, a7] = host.agentList;
    a6.since = 6000;
    a7.since = 2000;
    render();
    assert.deepEqual(host.orders.at(-1), ["a6", "a7", "a1"], "by herdr");
    a6.since = null;
    render();
    assert.deepEqual(host.orders.at(-1), ["a7", "a6", "a1"], "a7 since 2000 by herdr, a6 since 1000 by the record");
  } finally {
    Date.now = now;
  }
});

test("UI: an agent's row shows how long it has been in its state by herdr's since where it has one, and by the side bar's own record where since is null", async () => {
  const now = Date.now;
  try {
    const { host, render, cx, at } = await agedAgents();
    clickOf(byId(render(), "agents-head"))({}, cx);
    const ages = () => ["a6", "a7", "a1"].map((a) => texts(byId(render(), `ag-${a}`)).filter((s) => /^(<1m|\d+[mhd])$/.test(s)));
    const hour = 3600000;
    at(1000 + 2 * hour);
    assert.deepEqual(ages(), [["2h"], ["1h"], ["2h"]], "by the record: a7 seen 4 s later than a6 and a1");
    host.agentList[1].since = Date.now() - 5 * 60000;
    host.agentList[0].since = Date.now() - 3 * 24 * hour;
    assert.deepEqual(ages(), [["5m"], ["1h"], ["3d"]], "a6 and a1 by herdr, a7 by the record");
  } finally {
    Date.now = now;
  }
});

const AGE = /^(<1m|\d+[mhd])$/;
const ageIn = (row) => row.kids.find((k) => typeof k !== "string" && AGE.test(texts(k)[0] ?? "")) ?? null;
const looks = (el) => ["flex_none", "text_size", "text_color"].map((k) => el.with[k]);

test("UI: a pane row whose terminal is an agent's shows how long the agent has been in its state, right before its mark, in the agents rows' small dim text, by herdr's since where it has one and by the side bar's own record where since is null; a row without an agent shows none", async () => {
  const now = Date.now;
  try {
    const { host, render, cx, at } = await agedAgents();
    const hour = 3600000;
    at(1000 + 2 * hour);
    const age = (p) => {
      const row = byId(render(), `pane-${p}`);
      const el = ageIn(row);
      return el && [texts(el)[0], row.kids.indexOf(el) === row.kids.findIndex((k) => typeof k !== "string" && k.with.w?.[0] === 14) - 1];
    };
    assert.deepEqual(["p1", "p2", "p3", "p4", "p5", "p6"].map(age), [["2h", true], null, null, null, null, ["2h", true]], "by the record");
    const [a1, a6] = host.agentList;
    a6.since = Date.now() - 5 * 60000;
    a1.since = Date.now() - 3 * 24 * hour;
    assert.deepEqual([age("p1"), age("p6")], [["3d", true], ["5m", true]], "by herdr");
    clickOf(byId(render(), "agents-head"))({}, cx);
    const bar = render();
    assert.deepEqual(looks(ageIn(byId(bar, "pane-p6"))), looks(ageIn(byId(bar, "ag-a6"))), "as the agents row draws it");
    assert.deepEqual(looks(ageIn(byId(bar, "pane-p6"))), [[], [11], ["#dim"]]);
  } finally {
    Date.now = now;
  }
});

test("UI: a pane row's age counts from the render that first sees its agent's new state, where herdr gives no since, though the tree draws before the agents list", async () => {
  const now = Date.now;
  try {
    const { host, render, at } = await agedAgents();
    at(1000 + 2 * 3600000);
    host.agentList[0].status = "idle";
    assert.equal(texts(ageIn(byId(render(), "pane-p1")))[0], "<1m");
  } finally {
    Date.now = now;
  }
});

// GeistMono's glyphs are 0.6 em wide, 0.65 em a glyph where the text falls back to the UI font, at 11 px.
const GLYPH = 0.65 * 11;
const AGE_W = Math.ceil(3 * GLYPH);
const isAgeCell = (k) => typeof k !== "string" && k.with.min_w?.[0] === AGE_W && Boolean(k.with.text_right);
const cellLooks = (el) => ["flex_none", "min_w", "text_right", "font_family", "text_size", "text_color"].map((k) => el.with[k]);

test("UI: an age stands right-aligned in the mono font in a cell as wide as three of its glyphs at 0.65 em, the widest duration() gives up to 99 days, in a pane row and an agents row alike", async () => {
  const now = Date.now;
  try {
    Date.now = () => 1000 * 86400000;
    const host = agentsHost();
    host.settingsValue.font_family = "GeistMono";
    const { render, cx } = await sideBar({ host });
    clickOf(byId(render(), "agents-head"))({}, cx);
    const seen = [];
    for (const ms of [30000, 59 * 60000, 23 * 3600000, 99 * 86400000]) {
      host.agentList[0].since = Date.now() - ms;
      const bar = render();
      const [mine, listed] = [byId(bar, "pane-p1"), byId(bar, "ag-a1")].map((row) => row.kids[row.kids.length - 2]);
      assert.deepEqual(cellLooks(mine), cellLooks(listed), "the same cell in both");
      assert.ok(texts(mine)[0].length * GLYPH <= AGE_W, texts(mine)[0]);
      seen.push([texts(mine)[0], texts(listed)[0]]);
    }
    assert.deepEqual(seen, [["<1m", "<1m"], ["59m", "59m"], ["23h", "23h"], ["99d", "99d"]]);
    assert.deepEqual(cellLooks(byId(render(), "pane-p1").kids.at(-2)), [[], [AGE_W], [], ["GeistMono"], [11], ["#dim"]]);
  } finally {
    Date.now = now;
  }
});

test("UI: with context a the percent stands right-aligned in the mono font in a cell as wide as 100% at 0.65 em a glyph", async () => {
  const host = usageHost("a");
  host.settingsValue.font_family = "GeistMono";
  const list = host.terminals();
  host.terminals = () => list.map((t) => (t.address === "a6" ? { ...t, labels: usageLabels(100) } : t));
  const bar = (await sideBar({ host })).render();
  const cell = (id) => byId(bar, id).kids[markIndex(byId(bar, id).kids) - 2];
  const width = Math.ceil(4 * GLYPH);
  assert.deepEqual(["pane-p2", "pane-p6"].map((id) => [texts(cell(id))[0], ...["flex_none", "min_w", "text_right", "font_family"].map((k) => cell(id).with[k])]), [
    ["23%", [], [width], [], ["GeistMono"]],
    ["100%", [], [width], [], ["GeistMono"]],
  ]);
  assert.ok("100%".length * GLYPH <= width);
});

test("UI: while any unfolded space shows an agent's pane, every pane row keeps an age cell, empty where its terminal is no agent's, so rings stand in one column; with no agent's pane shown no row has one", async () => {
  const host = agentsHost();
  host.agentList = [host.agentList[0]];
  const { render, cx } = await sideBar({ host });
  const ids = ["p1", "p2", "p3", "p4", "p5", "p6"];
  const cells = () => {
    const bar = render();
    return ids.map((p) => {
      const kids = byId(bar, `pane-${p}`)?.kids;
      if (!kids) return "folded";
      const el = kids[markIndex(kids) - 1];
      return isAgeCell(el) ? texts(el).join("") : null;
    });
  };
  assert.deepEqual(cells(), ["<1m", "", "", "", "", ""], "homelab's Claude ages every row, dotfiles' too");
  clickOf(byId(render(), "fold-s1"))({}, cx);
  assert.deepEqual(cells(), ["folded", "folded", "folded", null, null, null], "homelab folded: no agent's pane shown");
  const plain = await sideBar({ host: fakeHost() });
  assert.deepEqual(ids.map((p) => isAgeCell(byId(plain.render(), `pane-${p}`).kids.at(-2))), [false, false, false, false, false, false], "no agents");
  const bar = (await sideBar({ host: usageHost() })).render();
  const ringAt = (id) => {
    const kids = byId(bar, id).kids;
    return [ringOf(kids[markIndex(kids) - 2])?.length, isAgeCell(kids[markIndex(kids) - 1]), texts(kids[markIndex(kids) - 1]).join("")];
  };
  assert.deepEqual([ringAt("pane-p2"), ringAt("pane-p6")], [[2, true, ""], [2, true, "<1m"]], "the shell's ring before an empty age cell, the Claude's before its age");
});

test("UI: an agents row keeps its age cell, empty where the agent has no age; while the row is hovered its pin takes that cell; its mark stands in a 14 px cell", async () => {
  const host = agentsHost();
  const { render, cx } = await sideBar({ host });
  clickOf(byId(render(), "agents-head"))({}, cx);
  host.agentList[0].since = 0;
  const row = (id) => byId(render(), id);
  const marks = ["ag-a1", "ag-a6", "ag-a7"].map((id) => {
    const mark = row(id).kids.at(-1);
    return [mark.kind, mark.with.min_w, mark.with.flex_none, mark.with.justify_center];
  });
  assert.deepEqual(marks, Array(3).fill(["h_flex", [14], [], []]));
  const empty = row("ag-a1").kids.at(-2);
  assert.deepEqual([isAgeCell(empty), texts(empty)], [true, []], "no age, the cell kept");
  row("ag-a6").calls.find((c) => c[0] === "on_hover")[1](true, cx);
  const hovered = row("ag-a6").kids.at(-2);
  assert.deepEqual([hovered.with.min_w, hovered.with.flex_none, hovered.with.justify_end, idOf(hovered.kids[0])], [[AGE_W], [], [], "pin-a6"]);
  assert.equal(all(row("ag-a6"), (e) => idOf(e) === "pin-a6").length, 1, "the pin once");
});

test("UI: every 30 s the side bar draws again while the agents list or any space is unfolded, so the ages move on; with the list and every space folded it does not", async () => {
  const bar = await sideBar({ host: agentsHost() });
  const { render, cx } = bar;
  const tick = () => timerTick(bar, 30000);
  assert.equal(tick(), 1, "the spaces unfolded, the list folded");
  clickOf(byId(render(), "space-mode"))({}, cx);
  assert.equal(tick(), 0, "every space and the list folded");
  clickOf(byId(render(), "fold-s2"))({}, cx);
  assert.equal(tick(), 1, "one space unfolded");
  clickOf(byId(render(), "fold-s2"))({}, cx);
  clickOf(byId(render(), "agents-head"))({}, cx);
  assert.equal(tick(), 1, "the list unfolded");
});

test("UI: a render reads herdr's agents once, however many spaces show their panes, the agents list folded or not", async () => {
  const host = agentsHost();
  let asked = 0;
  host.agents = () => (asked++, host.agentList);
  const { render, cx } = await sideBar({ host });
  const count = () => {
    asked = 0;
    render();
    return asked;
  };
  assert.equal(count(), 1, "every space unfolded, the list folded");
  clickOf(byId(render(), "agents-head"))({}, cx);
  assert.equal(count(), 1, "the list unfolded");
  clickOf(byId(render(), "space-mode"))({}, cx);
  assert.equal(count(), 1, "every space folded");
});

test("the jump is in the palette as a side-bar action, the side bar's own command, and on no key", () => {
  const mod = JSON.parse(readFileSync(join(sideDir, "mod.json"), "utf8"));
  assert.deepEqual(mod.palette, [{ title: "Side bar: jump to the oldest waiting agent", command: "side-bar.jump_oldest_waiting", words: "agents blocked needs you waiting" }]);
  const keys = JSON.parse(readFileSync(join(appDir, "keys.json"), "utf8"));
  const bound = Object.entries(keys).flatMap(([section, b]) => Object.entries(b).filter(([, action]) => String(action).startsWith("side-bar.")).map(([key]) => `${section}: ${key}`));
  assert.deepEqual(bound, []);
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

test("UI: the rail's » says Expand sidebar and runs herdr's sidebar toggle: back to the width remembered for the layout, else herdr's 268; from a hidden sidebar it shows it and hides sheet-left-margin", async () => {
  const { host, render, cx } = await sideBar({ host: agentsHost() });
  host.sharedValues.layout = "personal";
  host.sharedValues['["sidebar.width","personal"]'] = 300;
  host.tree = { id: "root", children: [{ id: "sidebar", size: { px: 44 } }] };
  const expand = byId(render(), "collapse");
  assert.deepEqual([expand.with.tooltip, expand.kids], [["Expand sidebar"], ["»"]]);
  clickOf(expand)({}, cx);
  assert.deepEqual(host.runs, [["layout.resize", { id: "sidebar", px: 300 }]]);
  host.runs.length = 0;
  host.tree = { id: "root", children: [{ id: "sidebar", size: { px: 44 }, hidden: true }] };
  clickOf(byId(render(), "collapse"))({}, cx);
  assert.deepEqual(host.runs, [["layout.resize", { id: "sidebar", px: 300 }], ["layout.show", { id: "sidebar" }], ["layout.hide", { id: "sheet-left-margin" }]]);
});

// ---- An agent's helpers ----

// a1 (working) with two helpers, k1 working and k2 as given; the agents list unfolded.
async function helpersBar(k2 = "idle", options = {}, { keep = false } = {}) {
  if (!keep) memory.clear();
  memory.set("agents-open", "true");
  const host = agentsHost();
  host.terminals = () => [{ address: "a1", state: "live" }, { address: "k1", parent: "a1", state: "live", status: "working", program: CLAUDE }, { address: "k2", parent: "a1", state: "live", status: k2, program: CLAUDE }];
  host.optionsValue = options;
  return sideBar({ host, keep: true });
}

test("UI: an agent's helpers start as the layout's Helpers option says: shown without it and with show; with folded only the chevron right and their count, in the most urgent helper's colour", async () => {
  for (const [options, shown] of [[{}, true], [{ helpers: "show" }, true], [{ helpers: "folded" }, false]]) {
    const bar = (await helpersBar("idle", options)).render();
    assert.deepEqual([byId(bar, "sub-k1") !== null, byId(bar, "sub-k2") !== null], [shown, shown], JSON.stringify(options));
    const fold = byId(bar, "fold-a1");
    const want = shown ? ["mods/workspace-chrome/chevron-down.svg", [], "#dim", "Hide helpers"] : ["mods/workspace-chrome/chevron-right.svg", ["2"], "#working", "Show helpers"];
    assert.deepEqual([fold.kids[0].with.path[0], texts(fold), fold.with.text_color[0], fold.with.tooltip[0]], want, JSON.stringify(options));
  }
});

test("UI: a click on an agent's helper chevron or its logo keeps that agent's choice in localStorage (helpers.folded) over the option and across starts; a choice whose agent is gone and has no age record left is dropped", async () => {
  const first = await helpersBar("idle", { helpers: "folded" });
  clickOf(byId(first.render(), "fold-a1"))({}, first.cx);
  assert.equal(memory.get("helpers.folded"), JSON.stringify({ a1: false }));
  assert.notEqual(byId(first.render(), "sub-k1"), null, "shown against the option");
  const again = await helpersBar("idle", { helpers: "folded" }, { keep: true });
  assert.notEqual(byId(again.render(), "sub-k1"), null, "kept for the next start");
  clickOf(byId(again.render(), "agent-fold-a1"))({}, again.cx);
  assert.equal(memory.get("helpers.folded"), JSON.stringify({ a1: true }));
  assert.equal(byId(again.render(), "sub-k1"), null, "the logo folds them too");
  memory.set("helpers.folded", JSON.stringify({ a1: true, gone: true, aged: false }));
  const last = await helpersBar("idle", {}, { keep: true });
  last.host.sharedValues["side-bar.changed"] = { aged: { s: "idle", at: Date.now() } };
  last.render();
  assert.deepEqual(JSON.parse(memory.get("helpers.folded")), { a1: true, aged: false });
});

test("UI: a helper that needs you keeps the helpers shown, against the agent's kept fold and the folded option; its chevron then takes no click, nor the agent's logo, and z under the cursor folds the agent's group instead", async () => {
  memory.clear();
  memory.set("helpers.folded", JSON.stringify({ a1: true }));
  const { render } = await helpersBar("blocked", { helpers: "folded" }, { keep: true });
  const bar = render();
  assert.notEqual(byId(bar, "sub-k2"), null);
  const fold = byId(bar, "fold-a1");
  assert.deepEqual([fold.kids[0].with.path[0], texts(fold), clickOf(fold), fold.with.cursor_pointer, fold.with.tooltip, clickOf(byId(bar, "agent-fold-a1"))], ["mods/workspace-chrome/chevron-down.svg", [], undefined, undefined, undefined, undefined]);
  memory.clear();
  memory.set("agents-open", "true");
  const host = agentsKeysHost();
  host.terminals = () => [{ address: "a1", state: "live" }, { address: "k1", parent: "a1", state: "live", status: "blocked", program: CLAUDE }];
  const keyedBar = await keyed(host, { keep: true });
  goTo(keyedBar, "ag-a1");
  press(keyedBar, "z");
  const group = cursor(keyedBar);
  assert.ok(keyedBar.view.agentsView.folded.has(group), `z folds the agent's group, ${group}`);
  press(keyedBar, "z");
  assert.notEqual(byId(keyedBar.render(), "sub-k1"), null);
  assert.equal(memory.get("helpers.folded"), undefined);
});

test("the personal layout shows the side bar's spaces and agents parts in herdr's sidebar-lists column, between herdr's sheet-side top and foot blocks, as herdr's main layout has them, in place of herdr's spaces and agents; the agents block's min is its folded header, so folding can shrink it there", async () => {
  const { foldedHeight } = await import(`${pathToFileURL(join(sideDir, "main.js")).href}?start=${++imports}`);
  const layout = JSON.parse(readFileSync(join(appDir, "layouts/personal.json"), "utf8"));
  const sidebar = layout.children.find((c) => c.id === "sidebar");
  const main = JSON.parse(readFileSync(join(appDir, "layouts/upstream/main.json"), "utf8"));
  const theirs = main.children.find((c) => c.id === "sidebar").children;
  assert.deepEqual([sidebar.children[0], sidebar.children[2]], [theirs[0], theirs.at(-1)]);
  const [lists, mine] = [theirs[1], sidebar.children[1]];
  assert.deepEqual(mine.children.map((c) => c.content), [{ mod: "side-bar", props: { part: "spaces" } }, { mod: "side-bar", props: { part: "agents" } }]);
  const shape = (node) => ({ ...node, children: node.children.map(({ content, min, ...rest }) => rest) });
  assert.deepEqual(shape(mine), shape(lists), "herdr's column, its divider and its blocks' ids and sizes");
  assert.deepEqual(mine.children.map((c) => c.min), [lists.children[0].min, foldedHeight(false)]);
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
// Beside herdr's spaces mod's 250 ms and 15 s and its agents mod's 30 s.
const figureTimers = (cx) => cx.timers.map((t) => t.ms).filter((ms) => ![250, 15000, 30000].includes(ms));
const settingsNotes = (host) => host.notes.filter((n) => n.title === "Side bar: settings unusable");

function assertSettingsNotice(host, name, said, held) {
  const notes = settingsNotes(host);
  if (!said) return assert.deepEqual(notes, [], name);
  assert.equal(notes.length, 1, name);
  assert.ok(notes[0].body.startsWith(`${FIGURE_SETTINGS}: ${said}`), `${name}: ${notes[0].body}`);
  assert.ok(notes[0].body.endsWith(held), `${name}: ${notes[0].body}`);
  assert.equal(notes[0].level, "error", name);
}

// What a logo cell shows: a still's path, "loop:<properties>", "frames" or "icon:<path>".
function logoOf(row) {
  const cell = row.kids.find((k) => typeof k !== "string" && (k.with.w?.[0] === 22 || k.with.mr?.[0] === 8));
  const still = all(cell, (e) => e.kind === "image" && e.with.path[0].startsWith("mods/side-bar/figures/"))[0];
  if (still) return still.with.path[0];
  if (all(cell, (e) => e.with.frames).length) return "frames";
  const loops = all(cell, (e) => e.calls.some((c) => c[0] === "loop")).flatMap((e) => e.calls.filter((c) => c[0] === "loop").map((c) => c[1]));
  if (loops.length) return `loop:${[...new Set(loops)].join(",")}`;
  return `icon:${all(cell, (e) => e.kind === "svg" || e.kind === "image")[0]?.with.path[0]}`;
}

// The figure a logo cell shows, whatever its frame: "mods/side-bar/figures/c-hop-dark" for c-hop-dark-3.png.
const figureOf = (row) => logoOf(row).replace(/-\d+\.png$/, "");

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
  assert.match(logoOf(byId(bar, "pane-p1")), /^mods\/side-bar\/figures\/c-.*-\d+\.png$/, "Claude Code working in the tree");
  assert.match(logoOf(byId(bar, "ag-a1")), /^mods\/side-bar\/figures\/c-.*-\d+\.png$/, "and in the agents list");
  assert.equal(figureOf(byId(bar, "ag-a1")), figureOf(byId(bar, "pane-p1")), "the same figure in both");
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

test("UI: a figure keeps 9 px to the label in a tree pane row and a sub-agent row, as the agents rows' gap does", async () => {
  const host = agentsHost();
  host.terminals = () => [{ address: "a1", state: "live" }, { address: "k1", parent: "a1", state: "live", status: "working", program: CLAUDE }];
  const { render, cx } = await sideBar({ host });
  clickOf(byId(render(), "agents-head"))({}, cx);
  const bar = render();
  const figureCellOf = (row) => row.kids.find((k) => typeof k !== "string" && k.with.w?.[0] === 22);
  assert.deepEqual(figureCellOf(byId(bar, "pane-p1")).with.mr, [9], "tree pane row");
  assert.deepEqual(figureCellOf(byId(bar, "sub-k1")).with.mr, [9], "sub-agent row");
  assert.deepEqual(byId(bar, "ag-a1").with.gap, [9], "agents row");
});

// Where a row's label starts, in px from the row's left edge.
function labelX(row) {
  const at = row.kids.findIndex((k) => typeof k !== "string" && all(k, (e) => e.with.truncate).length > 0);
  const width = (el) => el.with.w?.[0] ?? el.with.size?.[0] ?? el.kids.reduce((sum, k) => sum + outer(k), 0);
  const outer = (el) => (el.with.ml?.[0] ?? 0) + width(el) + (el.with.mr?.[0] ?? 0);
  return (row.with.pl?.[0] ?? row.with.px?.[0] ?? 0) + row.kids.slice(0, at).reduce((sum, k) => sum + outer(k), 0) + at * (row.with.gap?.[0] ?? 0);
}

test("UI: an agent's label in the tree stays put when it starts or stops working: in a pane row and a sub-agent row its logo sits in the figure's 22 px cell, 9 px before the label", async () => {
  const host = agentsHost();
  const kids = [{ address: "a1", state: "live" }, { address: "k1", parent: "a1", state: "live", status: "working", program: CLAUDE }];
  host.terminals = () => kids;
  const { render, cx } = await sideBar({ host });
  clickOf(byId(render(), "agents-head"))({}, cx);
  const xs = () => {
    const bar = render();
    return [labelX(byId(bar, "pane-p1")), labelX(byId(bar, "sub-k1"))];
  };
  assert.deepEqual(xs(), [39 + 13 + 22 + 9, 39 + 13 + 22 + 9], "working");
  for (const status of ["idle", "done", "blocked", null]) {
    host.paneList[0].status = kids[1].status = status;
    assert.deepEqual(xs(), [39 + 13 + 22 + 9, 39 + 13 + 22 + 9], String(status));
    assert.equal(logoOf(byId(render(), "sub-k1")), "icon:icons/claude.svg", `${status}: the sub-agent's logo`);
  }
  const cell = byId(render(), "pane-p1").kids.find((k) => typeof k !== "string" && k.with.w?.[0] === 22);
  assert.deepEqual([cell.with.items_center, cell.with.justify_center, logoOf(byId(render(), "pane-p1"))], [[], [], "icon:icons/claude.svg"], "the logo centred in the cell");
});

test("UI: every program's logo, an agent's or not, sits in the figure's 22 x 20 cell at 20 px, centred, 9 px before its label, in the tree, the agents list and its sub-agent rows, so their labels line up", async () => {
  const GEMINI = prog("gemini", "Gemini", { agent: true, tint: false });
  const host = agentsHost();
  host.terminals = () => [{ address: "a1", state: "live" }, { address: "g1", parent: "a1", state: "live", status: "working", program: GEMINI }];
  host.agentList[2].program = { key: "aider", name: "Aider", agent: true };
  const { render, cx } = await sideBar({ host });
  clickOf(byId(render(), "agents-head"))({}, cx);
  const bar = render();
  const rows = (ids) => ids.map((id) => labelX(byId(bar, id)));
  assert.deepEqual(rows(["pane-p1", "pane-p2", "pane-p4", "pane-p5", "sub-g1"]), Array(5).fill(39 + 13 + 22 + 9), "on tree lines: Claude Code working, a shell, nvim, a shell, an agent without figures");
  assert.deepEqual(rows(["pane-p3", "pane-p6"]), Array(2).fill(35 + 22 + 9), "a tab's only pane: nvim, Claude Code waiting");
  assert.deepEqual(rows(["ag-a1", "ag-a6", "ag-a7"]), Array(3).fill(8 + 22 + 9), "the agents list, an agent without a logo too");
  const logo = (id) => {
    const cell = byId(bar, id).kids.find((k) => typeof k !== "string" && k.with.w?.[0] === 22);
    const pic = all(cell, (e) => e.kind === "svg" || e.kind === "image")[0];
    return [cell.with.h[0], Boolean(cell.with.items_center && cell.with.justify_center), pic.with.path[0], pic.with.size ?? [pic.with.w[0], pic.with.h[0]]];
  };
  assert.deepEqual(["pane-p2", "pane-p3", "pane-p6", "sub-g1", "ag-a6"].map(logo), [
    [20, true, "icons/shell.svg", [20]],
    [20, true, "icons/nvim.svg", [20]],
    [20, true, "icons/claude.svg", [20, 20]],
    [20, true, "icons/gemini.svg", [20, 20]],
    [20, true, "icons/claude.svg", [20, 20]],
  ]);
});

test("UI: a pane whose program has no logo, or that has no program, holds herdr's square in the logo cell at 20 px, centred, its label lined up with the others", async () => {
  const host = fakeHost();
  host.paneList[1].program = null;
  host.paneList[2].program = { key: "ed", name: "ed", tint: true, agent: false };
  const bar = (await sideBar({ host })).render();
  const square = (id) => {
    const cell = byId(bar, id).kids.find((k) => typeof k !== "string" && k.with.w?.[0] === 22);
    const pic = all(cell, (e) => e.kind === "svg" || e.kind === "image")[0];
    return [cell.with.h[0], Boolean(cell.with.items_center && cell.with.justify_center), pic.kind, pic.with.path[0], pic.with.size];
  };
  assert.deepEqual(["pane-p2", "pane-p3"].map(square), Array(2).fill([20, true, "svg", "mods/workspace-chrome/square.svg", [20]]));
  assert.deepEqual([labelX(byId(bar, "pane-p2")), labelX(byId(bar, "pane-p3"))], [39 + 13 + 22 + 9, 35 + 22 + 9]);
});

test("UI: the figures: 21 across Claude Code, Codex, Pi and OpenCode, 20 as stills that are in the mod's figures folder (one set a theme where it needs one, picked by the theme's darkness), OpenCode's O pulsing with loop() every 4.8 s", async () => {
  const files = new Set(readdirSync(join(sideDir, "figures")));
  const seen = new Set(), looks = new Set(), periods = new Set();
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
        for (const call of all(row, (e) => e.calls.some((c) => c[0] === "loop")).flatMap((e) => e.calls.filter((c) => c[0] === "loop"))) periods.add(call[2].period);
        seen.add(`${key}:${i}:${shown.replace(/(-(dark|light))?-\d+\.png$/, ".png")}`);
        if (shown.endsWith(".png")) {
          assert.ok(files.has(shown.split("/").at(-1)), `${shown} is in figures/`);
          if (/-(dark|light)-\d+\.png$/.test(shown)) assert.match(shown, dark ? /-dark-\d+\.png$/ : /-light-\d+\.png$/);
        }
      }
    }
  }
  const kinds = [...seen].map((s) => s.split(":").slice(2).join(":").replace(/^mods\/side-bar\/figures\/.*\.png$/, "still"));
  assert.equal(looks.size, 21, "21 figures, each drawn differently");
  assert.equal(seen.size, 21, [...seen].join("\n"));
  assert.deepEqual([kinds.filter((k) => k === "still").length, kinds.filter((k) => k === "frames").length, kinds.filter((k) => k.startsWith("loop:")).length], [20, 0, 1]);
  assert.deepEqual([...periods], [4800], "the O's pulse");
  assert.ok([...seen].some((x) => x.startsWith("opencode:") && x.endsWith(":loop:width,height,opacity")), "the O pulses: it grows, shrinks and fades");
  const used = new Set([...seen].map((s) => s.split("/").at(-1)));
  for (const f of files) if (f !== "opencode-o.svg") assert.ok(used.has(f.replace(/(-(dark|light))?-\d+\.png$/, ".png")), `${f} is drawn`);
});

test("the side bar draws its figures at the generator's sizes: each still's size, which come a theme, and figures/ holds the stills STILLS names and no other", async () => {
  const side = await import(`${pathToFileURL(join(sideDir, "main.js")).href}?start=${++imports}`);
  const py = readFileSync(join(here, "side-bar-figures.py"), "utf8");
  const scale = Number(py.match(/^SCALE = (\d+)$/m)[1]);
  const files = readdirSync(join(sideDir, "figures")).filter((f) => f !== "opencode-o.svg");
  const sizes = Object.fromEntries(files.map((f) => {
    const bytes = readFileSync(join(sideDir, "figures", f));
    return [f, { png: bytes.subarray(1, 4).toString() === "PNG", w: bytes.readUInt32BE(16) / scale, h: bytes.readUInt32BE(20) / scale }];
  }));
  const named = Object.entries(side.STILLS).flatMap(([id, { w, h, themed, order }]) =>
    (themed ? ["-dark", "-light"] : [""]).flatMap((theme) => [...new Set(order)].map((n) => [`${id}${theme}-${n}.png`, { png: true, w, h }])));
  assert.deepEqual(sizes, Object.fromEntries(named));
});

test("UI: an agent that starts working draws its figure at random; it changes to another exactly an interval (45 s at first) after it came, on its own clock, never the same twice in a row, with one render a change and none while the window is not seen; working again later draws anew", async () => {
  const now = Date.now;
  try {
    let clock = 100000;
    Date.now = () => clock;
    const { host, render, cx } = await withRandom(0, () => sideBar());
    const shown = (pane = "pane-p1") => figureOf(byId(render(), pane));
    const first = await withRandom(0.99, () => shown());
    assert.equal(first, "mods/side-bar/figures/c-waddle", "the last of Claude Code's six");
    let timer = cx.timers.find((t) => t.once);
    assert.equal(timer?.ms, 45000, "the first look an interval after the start");
    // The timer fired at `at`: the renders it asks for, and in how many ms it looks again.
    const fire = (at, random = 0.99) => withRandom(random, () => {
      clock = at;
      const tickCx = fakeCx();
      timer.fn(tickCx);
      timer = tickCx.timers.find((t) => t.once);
      return [tickCx.notified, timer?.ms];
    });
    assert.deepEqual(await fire(144999), [0, 1], "a ms before its interval: no change, no render");
    assert.equal(shown(), first);
    const seen = [first];
    for (let i = 1; i <= 8; i++) {
      assert.deepEqual(await fire(100000 + 45000 * i), [1, 45000], `change ${i}: one render`);
      seen.push(shown());
    }
    seen.forEach((id, i) => i && assert.notEqual(id, seen[i - 1], `change ${i}`));
    clock = 485000;
    host.paneList[1] = { ...host.paneList[1], status: "working", program: programOf("codex") };
    const second = await withRandom(0, () => shown("pane-p2"));
    assert.deepEqual(await fire(505000), [1, 25000], "the first figure's interval; the second's comes 25 s later");
    assert.equal(shown("pane-p2"), second);
    assert.deepEqual(await fire(530000), [1, 20000], "the second figure's interval");
    assert.notEqual(shown("pane-p2"), second);
    const hidden = shown();
    host.windowValue = { ...host.windowValue, visible: false };
    assert.deepEqual(await fire(550000), [0, 25000], "not seen: no change, no render");
    assert.equal(shown(), hidden);
    host.windowValue = { ...host.windowValue, visible: true };
    assert.deepEqual(await fire(575000), [1, 20000], "seen again: the second figure's next interval");
    assert.equal(shown(), hidden, "the first waits for its own next interval");
    clock = 580000;
    host.paneList[0].status = "idle";
    render();
    host.paneList[0].status = "working";
    assert.equal(await withRandom(0, () => shown()), "mods/side-bar/figures/c-hop-light", "working again: a new draw, the first of the six here");
    assert.deepEqual(await fire(600000), [0, 20000], "the new draw's interval starts anew");
  } finally {
    Date.now = now;
  }
});

test("UI: a figure follows its pane's program: another agent there while it works draws that agent's figure", async () => {
  const host = fakeHost();
  const { render } = await withRandom(0, () => sideBar({ host }));
  assert.match(await withRandom(0, () => logoOf(byId(render(), "pane-p1"))), /^mods\/side-bar\/figures\/c-/);
  host.paneList[0].program = programOf("codex");
  assert.match(await withRandom(0, () => logoOf(byId(render(), "pane-p1"))), /^mods\/side-bar\/figures\/x-/);
});

test("UI: the interval comes from side-bar/settings.json, hand-edited; without it 45 s; a file it cannot use is said once a start and 45 s hold; it is never written; under herdr-app check it reads nothing and starts no timer", async () => {
  for (const [name, text, ms, said] of [
    ["missing", undefined, 45000, null],
    ["hand-edited", '{ "rotation": 50 }\n', 50000, null],
    ["empty object", "{}", 45000, null],
    ["not JSON", "{ rotation: 50 }", 45000, "not valid JSON"],
    ["no object", "[50]", 45000, "not a JSON object"],
    ["unknown key", '{ "rotation": 50, "speed": 2 }', 45000, 'unknown key "speed"'],
    ["no number", '{ "rotation": "50" }', 45000, '"rotation" is not a number of seconds, 1 or more'],
    ["under a second", '{ "rotation": 0.5 }', 45000, '"rotation" is not a number of seconds, 1 or more'],
    ["a context beside it", '{ "rotation": 50, "context": "a" }', 50000, null],
    ["a context it cannot use", '{ "rotation": 50, "context": "d" }', 50000, '"context" is not "a", "b" or "c"'],
    ["unreadable", new Error("read broke"), 45000, "cannot be read (read broke)"],
  ]) {
    const host = fakeHost();
    if (text !== undefined) host.files[FIGURE_SETTINGS] = text;
    const { cx } = await sideBar({ host });
    assert.deepEqual(figureTimers(cx), [ms], name);
    assertSettingsNotice(host, name, said, ms === 45000 ? "the figures change every 45 s." : 'pane rows show the context as "c".');
    assert.deepEqual(host.writes, [], `${name}: never written`);
  }
  const unusable = (host) => settingsNotes(host).length;
  const broken = () => Object.assign(fakeHost(), { files: { ...UNCHANGED, [FIGURE_SETTINGS]: "[45]" } });
  const Side = await sideModule();
  const [one, two, next] = [broken(), broken(), broken()];
  await sideBar({ Side, host: one });
  await sideBar({ Side, host: two });
  await sideBar({ host: next });
  assert.deepEqual([unusable(one), unusable(two), unusable(next)], [1, 0, 1], "once a start: not for a second copy, again at the next start");
  const host = fakeHost();
  host.checking = () => true;
  const { cx } = await sideBar({ host });
  assert.deepEqual([figureTimers(cx), host.reads], [[], []]);
});

test('UI: "figures": false in side-bar/settings.json shows a working agent its logo and starts no change of figures; true and a missing key show figures; another value is said and figures show; an interval it cannot use beside false is said and the figures stay off', async () => {
  const LOGO = /^icon:icons\/claude\.svg$/, FIGURE = /^mods\/side-bar\/figures\/c-.*-\d+\.png$/;
  for (const [name, text, logo, ms, said, held] of [
    ["off", '{ "figures": false }', LOGO, [], null],
    ["off beside an interval", '{ "figures": false, "rotation": 50 }', LOGO, [], null],
    ["off beside an interval it cannot use", '{ "figures": false, "rotation": 0 }', LOGO, [], '"rotation" is not a number of seconds, 1 or more', "the figures stay off."],
    ["on", '{ "figures": true }', FIGURE, [45000], null],
    ["missing", "{}", FIGURE, [45000], null],
    ["no boolean", '{ "figures": "off" }', FIGURE, [45000], '"figures" is not true or false', "working agents show their figures."],
  ]) {
    const host = agentsHost();
    host.files[FIGURE_SETTINGS] = text;
    const { render, cx } = await sideBar({ host });
    clickOf(byId(render(), "agents-head"))({}, cx);
    const bar = render();
    assert.match(logoOf(byId(bar, "pane-p1")), logo, `${name}: in the tree`);
    assert.match(logoOf(byId(bar, "ag-a1")), logo, `${name}: in the agents list`);
    assert.deepEqual(figureTimers(cx), ms, name);
    assertSettingsNotice(host, name, said, held);
  }
});

// ---- Context and worktree of a pane whose terminal has usage labels ----

// Claude's limits as the status bar's supplier writes them from a /usage report.
const supplier = await import(`${pathToFileURL(join(modsDir, "status-bar/main.js")).href}?supplier`);
const LIMITS = Object.fromEntries(Object.entries(supplier.limitLabels(supplier.limitsIn(JSON.stringify({
  type: "assistant", usage_report: { rate_limits: { limits: [
    { kind: "session", percent: 42, resets_at: "2030-03-17T17:46:40Z", severity: "normal" },
    { kind: "weekly_all", percent: 68, resets_at: "2030-03-20T01:20:00Z", severity: "normal" },
    { kind: "weekly_scoped", percent: 0, resets_at: "2030-03-20T01:20:00Z", severity: "warning", scope: { model: { display_name: "Fable" } } },
  ], extra_usage: { is_enabled: false } } },
})), 1800000000)).filter(([, v]) => v !== ""));
const usageLabels = (percent, extra = {}) => ({
  "herdr.space": "s1", "usage.provider": "claude", "usage.model": "Opus 5.5", "usage.context.percent": String(percent),
  "usage.context.tokens": String(percent * 2000), "usage.context.size": "200000", "usage.at": "1800000000", ...LIMITS, ...extra,
});

test("a terminal's usage labels read as its provider, model, context, compactions, worktree, limits in their listed order, their age and extra usage; without usage.provider as none", async () => {
  const { readUsage } = await import(`${pathToFileURL(join(sideDir, "main.js")).href}?start=${++imports}`);
  const more = {
    "usage.worktree": "feature/side-bar", "usage.context.guessed": "1", "usage.compactions": "2", "usage.compaction.trigger": "auto", "usage.compaction.pre": "390000", "usage.compaction.post": "18000",
    "usage.limits.at": "1799999900",
  };
  assert.deepEqual(readUsage(usageLabels(61, more)), {
    provider: "claude", model: "Opus 5.5", context: { percent: 61, tokens: 122000, size: 200000, guessed: true }, worktree: "feature/side-bar", at: 1800000000,
    compactions: { count: 2, trigger: "auto", pre: 390000, post: 18000 },
    limits: [
      { id: "session", name: "5h", kind: "percent", percent: 42, resetsAt: 1900000000, window: 18000, scope: null, severity: "normal", amount: null },
      { id: "weekly_all", name: "wk", kind: "percent", percent: 68, resetsAt: 1900200000, window: 604800, scope: null, severity: "normal", amount: null },
      { id: "weekly_fable", name: "wk Fable", kind: "percent", percent: 0, resetsAt: 1900200000, window: 604800, scope: "Fable", severity: "warning", amount: null },
    ],
    limitsAt: 1799999900, extra: "off",
  });
  assert.deepEqual([readUsage(usageLabels(61)).context.guessed, readUsage(usageLabels(61)).compactions], [false, null], "no guess, no compaction");
  assert.equal(readUsage({ "usage.model": "Opus 5.5", "usage.context.percent": "61" }), null);
  assert.equal(readUsage(undefined), null);
  assert.deepEqual(readUsage({ "usage.provider": "openrouter", "usage.limits": "credits", "usage.limit.credits.kind": "amount", "usage.limit.credits.amount": "$4.20 left", "usage.context.percent": "6.5" }), {
    provider: "openrouter", model: null, context: null, compactions: null, worktree: null, at: 0,
    limits: [{ id: "credits", name: "credits", kind: "amount", percent: null, resetsAt: null, window: null, scope: null, severity: null, amount: "$4.20 left" }],
    limitsAt: null, extra: null,
  }, "an amount, a name taken from the id, a percent that is no whole number left out");
});

test("a usage level: under 50 done, under 80 working, from 80 blocked; token counts in k under a million, else in m to one decimal", async () => {
  const { usageLevel, tokenCount } = await import(`${pathToFileURL(join(sideDir, "main.js")).href}?start=${++imports}`);
  assert.deepEqual([0, 49, 50, 79, 80, 100].map(usageLevel), ["done", "done", "working", "working", "blocked", "blocked"]);
  assert.deepEqual([0, 1499, 999499, 1000000, 1250000].map(tokenCount), ["0k", "1k", "999k", "1m", "1.3m"]);
});

// homelab's Claude (a1, p1) at 61 % with a worktree and below it a Codex
// (a2, p2) at 23 %, dotfiles' Claude (a6, p6, its tab's only pane) at 87 %;
// the shell a5 still carries the labels of a Claude that ran in it.
function usageHost(context) {
  const host = agentsHost();
  host.paneList = host.paneList.map((p) => (p.pane === "p2" ? { ...p, program: CODEX } : p));
  host.terminals = () => [
    { address: "a1", state: "live", program: CLAUDE, labels: usageLabels(61, { "usage.worktree": "feature/side-bar" }) },
    { address: "a2", state: "live", program: CODEX, labels: usageLabels(23, { "usage.provider": "codex", "usage.model": "GPT-5" }) },
    { address: "a3", state: "live", program: NVIM, labels: { "herdr.space": "s1" } },
    { address: "a5", state: "live", program: SHELL, labels: usageLabels(23, { "usage.worktree": "feature/gone" }) },
    { address: "a6", state: "live", program: CLAUDE, labels: usageLabels(87) },
  ];
  if (context) host.files[FIGURE_SETTINGS] = JSON.stringify({ context });
  return host;
}
const ringOf = (row) => {
  const box = all(row, (e) => e.with.size?.[0] === 12 && e.with.relative)[0];
  return box && box.kids.map((k) => [k.with.path[0], k.with.text_color[0], k.with.absolute ? "absolute" : ""]);
};
const markIndex = (kids) => kids.findIndex((k) => typeof k !== "string" && k.with.w?.[0] === 14);

test("UI: by default (c) a pane with usage labels shows its context as a 12 px ring before its mark, its arc in the colour of its level (under 50 done, under 80 working, else blocked) on a raised track, its folder kept; a worktree goes on a second line, → and its branch in 10 px mono set in a line as high as the font's 1.3 em, right under the name's glyphs, and the row keeps the space above the name below the worktree", async () => {
  const { render } = await sideBar({ host: usageHost() });
  const bar = render();
  const p1 = byId(bar, "pane-p1"), p2 = byId(bar, "pane-p2"), p6 = byId(bar, "pane-p6");
  assert.deepEqual([ringOf(p1), ringOf(p2), ringOf(p6)], [
    [["mods/side-bar/rings/ring.svg", "#raised", "absolute"], ["mods/side-bar/rings/ring-60.svg", "#working", "absolute"]],
    [["mods/side-bar/rings/ring.svg", "#raised", "absolute"], ["mods/side-bar/rings/ring-25.svg", "#done", "absolute"]],
    [["mods/side-bar/rings/ring.svg", "#raised", "absolute"], ["mods/side-bar/rings/ring-85.svg", "#blocked", "absolute"]],
  ]);
  const top = p1.kids.at(-1).kids[0];
  const at = markIndex(top.kids);
  assert.deepEqual([ringOf(top.kids[at - 2]).length, texts(top.kids[at - 1])], [2, ["<1m"]], "the ring before the agent's age, right before the mark");
  const second = p1.kids.at(-1).kids[1];
  assert.deepEqual([top.with.h, p1.with.items_start], [[24], []], "the first line 24 px as a row is");
  assert.deepEqual([texts(second), second.with.text_size, second.with.line_height], [["→ feature/side-bar"], [10], ["13px"]]);
  // Geist and GeistMono, the name's and the owner's mono font: ascent 1005 and descent 295 in 1000 units per em.
  const em = (px) => px * (1005 + 295) / 1000;
  const nameGap = (24 - em(12.5)) / 2;
  assert.deepEqual([second.with.h[0], 24 + second.with.mt[0]], [em(10), 24 - nameGap], "the worktree's glyphs fill its line, which starts where the name's end");
  assert.equal(p1.with.h[0], 24 + second.with.mt[0] + second.with.h[0] + nameGap, "below the worktree the space above the name");
  assert.deepEqual([p2.with.h, texts(p2)[1], p6.with.h], [[24], "ansible", [24]], "no worktree: one line, the folder kept");
  assert.deepEqual([labelX(p1), labelX(p2), labelX(p6)], [39 + 13 + 22 + 9, 39 + 13 + 22 + 9, 35 + 22 + 9], "the labels stay put");
  assert.deepEqual(p1.kids.find((k) => typeof k !== "string" && k.with.w?.[0] === 22).with.mt, [2], "the logo centred on the first line");
  assert.equal(ringOf(byId(bar, "pane-p3")), undefined, "a pane without usage labels: no ring");
  const unusable = (await sideBar({ host: usageHost("d") })).render();
  assert.equal(ringOf(byId(unusable, "pane-p1")).length, 2, "a context it cannot use: c");
});

test("UI: a ring below its first 5 % step shows the track alone; a context over 100 % the full ring", async () => {
  const host = usageHost();
  const list = host.terminals();
  host.terminals = () => list.map((t) => (t.address === "a1" ? { ...t, labels: usageLabels(2) } : t.address === "a6" ? { ...t, labels: usageLabels(110) } : t));
  const bar = (await sideBar({ host })).render();
  assert.deepEqual(ringOf(byId(bar, "pane-p1")), [["mods/side-bar/rings/ring.svg", "#raised", "absolute"]]);
  assert.deepEqual(ringOf(byId(bar, "pane-p6"))[1], ["mods/side-bar/rings/ring-100.svg", "#blocked", "absolute"]);
});

test("UI: with context a a pane with usage labels shows its percent before its mark in the colour of its level, and a worktree, ⑂ and its branch, in place of its folder", async () => {
  const { render } = await sideBar({ host: usageHost("a") });
  const bar = render();
  const pct = (id) => {
    const row = byId(bar, id);
    const el = row.kids[markIndex(row.kids) - 2];
    return [texts(el)[0], el.with.text_color[0]];
  };
  assert.deepEqual([pct("pane-p1"), pct("pane-p2"), pct("pane-p6")], [["61%", "#working"], ["23%", "#done"], ["87%", "#blocked"]]);
  const beforeMark = (id) => texts(byId(bar, id).kids[markIndex(byId(bar, id).kids) - 1]).join("");
  assert.deepEqual(["pane-p1", "pane-p2", "pane-p6"].map(beforeMark), ["<1m", "", "<1m"], "an agent's age between its percent and its mark, the shell's age cell empty");
  assert.deepEqual([texts(byId(bar, "pane-p1"))[1], texts(byId(bar, "pane-p2"))[1]], ["⑂ feature/side-bar", "ansible"]);
  assert.deepEqual(["pane-p1", "pane-p6"].map((id) => byId(bar, id).with.h), [[24], [24]]);
  assert.equal(all(bar, (e) => e.with.path?.[0]?.startsWith("mods/side-bar/rings/")).length, 0, "no ring");
});

test("UI: with context b a pane with usage labels has a 2 px bar under its label and folder, as long as its context, in the colour of its level, the numbers in its tooltip; a worktree as with a", async () => {
  const { render } = await sideBar({ host: usageHost("b") });
  const bar = render();
  const under = (id) => {
    const row = byId(bar, id);
    const track = row.kids.find((k) => typeof k !== "string" && k.with.absolute);
    return [Boolean(row.with.relative), track.with.left[0], track.with.right[0], track.with.bottom[0], track.with.h[0], track.kids[0].with.w[0], track.kids[0].with.bg[0], row.with.tooltip[0]];
  };
  assert.deepEqual(under("pane-p1"), [true, labelX(byId(bar, "pane-p1")), 28, 2, 2, "61%", "#working", "Context 61% · 122k/200k"]);
  assert.deepEqual(under("pane-p6"), [true, labelX(byId(bar, "pane-p6")), 28, 2, 2, "87%", "#blocked", "Context 87% · 174k/200k"]);
  assert.equal(texts(byId(bar, "pane-p1"))[1], "⑂ feature/side-bar");
  assert.equal(byId(bar, "pane-p3").kids.find((k) => typeof k !== "string" && k.with.absolute), undefined, "no bar without usage labels");
});

test("UI: usage labels change no row without them, nor the row of a terminal whose program is no agent (a shell a Claude left them in), nor anything in the agents list", async () => {
  // A figure's frame comes from the clock: the two renders compared are drawn at one time.
  await withClock(() => withRandom(0, async () => {
    const plain = await sideBar({ host: agentsHost() });
    clickOf(byId(plain.render(), "agents-head"))({}, plain.cx);
    for (const context of ["a", "b", "c"]) {
      const labelled = await sideBar({ host: usageHost(context) });
      clickOf(byId(labelled.render(), "agents-head"))({}, labelled.cx);
      const [one, two] = [plain.render(), labelled.render()];
      for (const id of ["pane-p3", "pane-p4", "pane-p5", "tab-t1", "ag-list"]) assert.deepEqual(drawn(byId(two, id)), drawn(byId(one, id)), `${context}: ${id}`);
    }
  }));
});

test("UI: a render reads the terminals once for their usage labels, however many spaces show their panes", async () => {
  const host = usageHost();
  const list = host.terminals;
  let asked = 0;
  host.terminals = () => (asked++, list());
  const { render, cx } = await sideBar({ host });
  const count = () => {
    asked = 0;
    render();
    return asked;
  };
  const open = count();
  clickOf(byId(render(), "space-mode"))({}, cx);
  assert.equal(count(), open, "every space folded: as often as with every space open");
});

test("the rings: a track and an arc a 5 % step from 5 to 100, each a stroke on a 12 px circle starting at the top, drawn in the text colour", () => {
  const n = (x) => String(Math.round(x * 1000) / 1000);
  const head = '<svg xmlns="http://www.w3.org/2000/svg" width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="2.4">';
  const want = { "ring.svg": `${head}<circle cx="6" cy="6" r="4.5"/></svg>\n` };
  for (let p = 5; p <= 100; p += 5) {
    const a = (2 * Math.PI * p) / 100;
    want[`ring-${p}.svg`] = `${head}${p === 100 ? '<circle cx="6" cy="6" r="4.5"/>' : `<path d="M6 1.5A4.5 4.5 0 ${p > 50 ? 1 : 0} 1 ${n(6 + 4.5 * Math.sin(a))} ${n(6 - 4.5 * Math.cos(a))}"/>`}</svg>\n`;
  }
  const dir = join(sideDir, "rings");
  assert.deepEqual(Object.fromEntries(readdirSync(dir).sort().map((f) => [f, readFileSync(join(dir, f), "utf8")])), Object.fromEntries(Object.entries(want).sort()));
});

// ---- The settings read again when they change ----

const SETTINGS_FOLDER = "/fake-home/side-bar";
const settingsWatches = (host) => host.watches.filter((w) => w.path === SETTINGS_FOLDER);
const settingsReads = (host) => host.reads.filter((p) => p === FIGURE_SETTINGS).length;
const pendingFigureTimers = (cx) => figureTimers({ timers: cx.timers.filter((t) => !t.cancelled) });

// The file changes (undefined: it is removed) and its folder's pending watch ends with its path.
async function changeSettings(host, text) {
  if (text === undefined) delete host.files[FIGURE_SETTINGS];
  else host.files[FIGURE_SETTINGS] = text;
  for (const watch of settingsWatches(host).filter((w) => !w.done)) watch.end([FIGURE_SETTINGS]);
  await settle();
}

const contextShown = (bar) => {
  if (all(bar, (e) => e.with.path?.[0]?.startsWith("mods/side-bar/rings/")).length) return "c";
  if (texts(byId(bar, "pane-p1")).includes("61%")) return "a";
  return "neither";
};

test("UI: figures turned off in side-bar/settings.json while the side bar runs show a working agent its logo in the tree and the agents list and cancel the change of figures; turned on again they show figures and schedule one change, never a second beside it; off after a change of figure fired cancels the change that one scheduled", async () => {
  const host = agentsHost();
  const { render, cx } = await sideBar({ host });
  clickOf(byId(render(), "agents-head"))({}, cx);
  const logos = () => {
    const bar = render();
    return [logoOf(byId(bar, "pane-p1")), logoOf(byId(bar, "ag-a1"))];
  };
  const FIGURE = /^mods\/side-bar\/figures\/c-.*-\d+\.png$/;
  assert.ok(logos().every((l) => FIGURE.test(l)), "on at the start");
  assert.deepEqual(pendingFigureTimers(cx), [45000]);
  const drawn = cx.notified;
  await changeSettings(host, '{ "figures": false }');
  assert.ok(cx.notified > drawn, "drawn again");
  assert.deepEqual(logos(), ["icon:icons/claude.svg", "icon:icons/claude.svg"], "off");
  assert.deepEqual(pendingFigureTimers(cx), [], "off: no change of figure scheduled");
  await changeSettings(host, '{ "figures": true }');
  assert.ok(logos().every((l) => FIGURE.test(l)), "on again");
  assert.deepEqual(pendingFigureTimers(cx), [45000], "on again: one change scheduled");
  await changeSettings(host, '{ "figures": true, "rotation": 50 }');
  assert.deepEqual(pendingFigureTimers(cx), [45000], "on while on: still the one");
  const fired = cx.timers.find((t) => t.once && !t.cancelled);
  const tickCx = fakeCx();
  fired.fn(tickCx);
  const next = tickCx.timers.find((t) => t.once);
  const pending = () => figureTimers({ timers: [...cx.timers, ...tickCx.timers].filter((t) => t !== fired && !t.cancelled) });
  assert.deepEqual(pending(), [next.ms], "the change of figure fired and scheduled the next");
  await changeSettings(host, '{ "figures": false }');
  assert.ok(next.cancelled, "off after a change of figure: the change it scheduled is cancelled");
  assert.deepEqual(pending(), [], "off after a change of figure: none pending");
  await changeSettings(host, '{ "figures": true }');
  assert.deepEqual(pending(), [45000], "on again: one change pending");
  assert.deepEqual(settingsNotes(host), []);
});

test("UI: a rotation and a context changed in side-bar/settings.json while the side bar runs hold from then on, the rotation from the next change of figure; a removed file brings the defaults back", async () => {
  const now = Date.now;
  try {
    let clock = 100000;
    Date.now = () => clock;
    const host = usageHost();
    host.files[FIGURE_SETTINGS] = '{ "rotation": 50 }';
    const { render, cx } = await sideBar({ host });
    assert.equal(contextShown(render()), "c");
    let timer = cx.timers.find((t) => t.once);
    assert.equal(timer.ms, 50000);
    await changeSettings(host, '{ "rotation": 20, "context": "a" }');
    assert.equal(contextShown(render()), "a", "the context changed");
    assert.deepEqual(pendingFigureTimers(cx), [50000], "the pending change stays");
    const fire = (at) => {
      assert.ok(!timer.cancelled, `the timer at ${at} is pending`);
      clock = at;
      const tickCx = fakeCx();
      timer.fn(tickCx);
      timer = tickCx.timers.find((t) => t.once);
      return [tickCx.notified, timer?.ms];
    };
    assert.deepEqual(fire(150000), [1, 20000], "the pending change comes as scheduled, the next 20 s after it");
    await changeSettings(host, undefined);
    assert.equal(contextShown(render()), "c", "removed: the default context");
    assert.deepEqual(fire(170000), [0, 25000], "removed: 45 s after the last change");
    assert.deepEqual(settingsNotes(host), []);
  } finally {
    Date.now = now;
  }
});

test("UI: a side-bar/settings.json that becomes unusable while the side bar runs is said once; the same problem found again is not said, another problem is, and after a usable file the same problem is said again", async () => {
  const host = fakeHost();
  await sideBar({ host });
  const said = () => settingsNotes(host).map((n) => n.body.slice(FIGURE_SETTINGS.length + 2));
  await changeSettings(host, "[45]");
  assert.deepEqual(said(), ["not a JSON object. Until it is fixed, pane rows show the context as \"c\" and working agents show their figures and the figures change every 45 s."]);
  await changeSettings(host, "[50]");
  assert.equal(said().length, 1, "the same problem");
  await changeSettings(host, '{ "rotation": 0 }');
  assert.deepEqual(said().slice(1), ['"rotation" is not a number of seconds, 1 or more. Until it is fixed, the figures change every 45 s.'], "another problem");
  await changeSettings(host, "{}");
  assert.equal(said().length, 2, "a usable file");
  await changeSettings(host, '{ "rotation": 0 }');
  assert.equal(said().length, 3, "the same problem after a usable file");
  assert.deepEqual(host.writes, [], "never written");
});

test("UI: a watch on the settings folder that ends without paths is started again and the file read again; a refused watch or a missing folder gets the file read once more at the start and those settings hold, with no notice, no error and no second watch", async () => {
  const host = agentsHost();
  const { render } = await sideBar({ host });
  assert.deepEqual([settingsWatches(host).length, settingsReads(host)], [1, 1], "one watch, one read at the start");
  host.files[FIGURE_SETTINGS] = '{ "figures": false }';
  settingsWatches(host)[0].end([]);
  await settle();
  assert.deepEqual([settingsWatches(host).length, settingsWatches(host).filter((w) => !w.done).length, settingsReads(host)], [2, 1, 2], "watched and read again");
  assert.equal(logoOf(byId(render(), "pane-p1")), "icon:icons/claude.svg", "what it read holds");
  for (const [name, error] of [
    ["refused", "already watching 64 folders"],
    ["missing folder", `${SETTINGS_FOLDER}: No such file or directory (os error 2)`],
  ]) {
    const host = fakeHost();
    host.files[FIGURE_SETTINGS] = '{ "rotation": 50 }';
    const asked = [];
    host.watchFolder = (path) => (asked.push(path), Object.assign(Promise.reject(new Error(error)), { cancel() {} }));
    const { cx } = await sideBar({ host });
    host.files[FIGURE_SETTINGS] = '{ "rotation": 20 }';
    await settle();
    assert.deepEqual(asked, [SETTINGS_FOLDER], `${name}: asked once`);
    assert.deepEqual([settingsReads(host), pendingFigureTimers(cx)], [2, [50000]], `${name}: read once more, those settings hold`);
    assert.deepEqual(host.notes, [], `${name}: no notice`);
  }
});

test("UI: a settings folder removed while the side bar runs, its watch failing, gets the file read once more: the defaults hold, with no notice, no error and no further watch", async () => {
  const host = usageHost();
  host.files[FIGURE_SETTINGS] = '{ "figures": false, "context": "a" }';
  const { render } = await sideBar({ host });
  const shown = () => {
    const bar = render();
    return [contextShown(bar), logoOf(byId(bar, "pane-p1"))];
  };
  assert.deepEqual(shown(), ["a", "icon:icons/claude.svg"]);
  delete host.files[FIGURE_SETTINGS];
  settingsWatches(host)[0].fail(new Error("stopped watching"));
  await settle();
  const [context, logo] = shown();
  assert.deepEqual([context, /^mods\/side-bar\/figures\/c-.*-\d+\.png$/.test(logo)], ["c", true], "the defaults hold");
  assert.deepEqual([settingsWatches(host).length, settingsReads(host)], [1, 2], "read once more, no further watch");
  assert.deepEqual(host.notes, []);
});

test("UI: under herdr-app check the side bar watches no settings folder", async () => {
  const host = fakeHost();
  host.checking = () => true;
  await sideBar({ host });
  assert.deepEqual(settingsWatches(host), []);
});

// ---- The figures' stills, stepped from the clock ----

const { STILLS } = await import(`${pathToFileURL(join(sideDir, "main.js")).href}?stills`);

// The still a figure shows `now`, and in how many ms the next one comes: its frames end to end since the clock's 0.
function stillAt(id, now) {
  const { order, ms } = STILLS[id];
  let t = now % ms.reduce((a, b) => a + b, 0);
  for (let i = 0; ; i++) {
    if (t < ms[i]) return { still: order[i], left: ms[i] - t };
    t -= ms[i];
  }
}

// The side bar's 250 ms tick and its step timers, each run on a cx of its own; pending: the step timers not yet run.
function stepping(bar) {
  const cxs = [], ran = new Set();
  const pending = () => cxs.flatMap((c) => c.timers).filter((t) => t.once && !t.cancelled && !ran.has(t));
  const run = (fn) => {
    const c = fakeCx();
    cxs.push(c);
    fn(c);
    return c.notified;
  };
  return {
    pending,
    tick: () => run((c) => { for (const t of bar.cx.timers.filter((t) => t.ms === 250 && !t.once)) t.fn(c); }),
    step: () => {
      const [timer, ...more] = pending();
      assert.deepEqual(more, [], "one step timer");
      ran.add(timer);
      return run((c) => timer.fn(c));
    },
  };
}

// withRandom for a render, whose element answers then() as every property.
function drawnWith(value, render) {
  const random = Math.random;
  Math.random = () => value;
  try {
    return render();
  } finally {
    Math.random = random;
  }
}

async function withClock(fn) {
  const now = Date.now;
  const clock = { at: 1000000 };
  Date.now = () => clock.at;
  try {
    return await fn(clock);
  } finally {
    Date.now = now;
  }
}

test("UI: a working agent's row shows a still of its figure, the frame the clock gives, the same in the tree and in the agents list; no animated image is drawn anywhere in the side bar", async () => {
  await withClock(async (clock) => {
    const host = agentsHost();
    host.settingsValue = { dark: true };
    const { render, cx } = await sideBar({ host });
    clickOf(byId(drawnWith(0, render), "agents-head"))({}, cx);
    const { order, ms } = STILLS["c-hop"];
    const round = ms.reduce((a, b) => a + b, 0);
    const starts = ms.map((_, i) => ms.slice(0, i).reduce((a, b) => a + b, 0));
    const shown = [];
    for (const at of [...starts.map((t) => 3 * round + t), ...starts.map((t, i) => 3 * round + t + ms[i] - 1)]) {
      clock.at = at;
      const bar = drawnWith(0, render);
      shown.push([logoOf(byId(bar, "pane-p1")), logoOf(byId(bar, "ag-a1"))]);
      assert.deepEqual(all(bar, (e) => e.kind === "image" && !/\.(png|svg)$/.test(e.with.path[0])), [], "no image but stills and icons");
      assert.equal(stillAt("c-hop", at).still, shown.at(-1)[0].match(/-(\d+)\.png$/)[1] * 1);
    }
    const want = [...order, ...order].map((n) => `mods/side-bar/figures/c-hop-dark-${n}.png`);
    assert.deepEqual(shown, want.map((path) => [path, path]), "each frame in turn, from its first ms to its last, in both");
  });
});

test("UI: with a figure drawn the 250 ms tick starts one step timer for the copy, due at the figure's next frame change; its step asks for one redraw and schedules the next; with two figures drawn it is due at the nearer change; a second chain never runs beside it", async () => {
  await withClock(async (clock) => {
    const host = fakeHost();
    const bar = await withRandom(0, () => sideBar({ host }));
    const steps = stepping(bar);
    const draw = () => drawnWith(0, bar.render);
    draw();
    assert.equal(figureOf(byId(bar.render(), "pane-p1")), "mods/side-bar/figures/c-hop-light");
    steps.tick();
    assert.deepEqual(steps.pending().map((t) => t.ms), [stillAt("c-hop", clock.at).left], "due at the next frame change");
    steps.tick();
    assert.equal(steps.pending().length, 1, "the tick again: still the one");
    clock.at += steps.pending()[0].ms;
    assert.equal(steps.step(), 1, "one redraw");
    assert.deepEqual(steps.pending().map((t) => t.ms), [stillAt("c-hop", clock.at).left], "the next step");
    draw();
    steps.tick();
    assert.equal(steps.pending().length, 1, "no second chain");
    clock.at += steps.pending()[0].ms;
    steps.step();
    while (stillAt("x-type", clock.at).left >= stillAt("c-hop", clock.at).left) clock.at += 20;
    host.paneList[1] = { ...host.paneList[1], status: "working", program: programOf("codex") };
    draw();
    assert.equal(figureOf(byId(bar.render(), "pane-p2")), "mods/side-bar/figures/x-type");
    steps.tick();
    assert.deepEqual(steps.pending().map((t) => t.ms), [stillAt("x-type", clock.at).left], "the nearer change of the two");
    clock.at += steps.pending()[0].ms;
    assert.equal(steps.step(), 1);
    assert.deepEqual(steps.pending().map((t) => t.ms), [Math.min(stillAt("x-type", clock.at).left, stillAt("c-hop", clock.at).left)]);
  });
});

test('UI: no step timer runs while no figure is drawn, after the last figure went, while the window is not seen and with "figures": false', async () => {
  await withClock(async (clock) => {
    const idle = fakeHost();
    idle.paneList[0].status = "idle";
    const quiet = await sideBar({ host: idle });
    const none = stepping(quiet);
    quiet.render();
    none.tick();
    assert.deepEqual(none.pending(), [], "no figure drawn");

    const host = fakeHost();
    const bar = await sideBar({ host });
    const steps = stepping(bar);
    bar.render();
    steps.tick();
    assert.equal(steps.pending().length, 1, "a figure drawn");
    clock.at += steps.pending()[0].ms;
    assert.equal(steps.step(), 1);
    host.paneList[0].status = "idle";
    bar.render();
    clock.at += steps.pending()[0].ms;
    assert.equal(steps.step(), 0, "the figure went: no redraw");
    assert.deepEqual(steps.pending(), [], "the chain ended");
    steps.tick();
    assert.deepEqual(steps.pending(), [], "and starts no more");

    host.paneList[0].status = "working";
    bar.render();
    steps.tick();
    assert.equal(steps.pending().length, 1);
    host.windowValue = { ...host.windowValue, visible: false };
    clock.at += steps.pending()[0].ms;
    assert.equal(steps.step(), 0, "not seen: no redraw");
    steps.tick();
    assert.deepEqual(steps.pending(), [], "not seen: no step");
    host.windowValue = { ...host.windowValue, visible: true };
    steps.tick();
    assert.equal(steps.pending().length, 1, "seen again: the figure steps");

    await changeSettings(host, '{ "figures": false }');
    assert.deepEqual(steps.pending(), [], "turned off: the step is cancelled");
    bar.render();
    steps.tick();
    assert.deepEqual(steps.pending(), [], "off: none starts");
    const off = fakeHost();
    off.files[FIGURE_SETTINGS] = '{ "figures": false }';
    const offBar = await sideBar({ host: off });
    const offSteps = stepping(offBar);
    offBar.render();
    offSteps.tick();
    assert.deepEqual(offSteps.pending(), [], "off from the start");
  });
});

test("UI: rotation still changes a working agent's figure, and the new figure steps from then on", async () => {
  await withClock(async (clock) => {
    const host = fakeHost();
    const bar = await withRandom(0, () => sideBar({ host }));
    const steps = stepping(bar);
    const draw = () => drawnWith(0, bar.render);
    const start = clock.at;
    draw();
    steps.tick();
    clock.at = start + 44000;
    steps.step();
    draw();
    const rotation = bar.cx.timers.find((t) => t.once && t.ms === 45000);
    clock.at = start + 45000;
    const turned = fakeCx();
    await withRandom(0.99, () => rotation.fn(turned));
    assert.equal(turned.notified, 1, "the change of figure redraws");
    draw();
    assert.equal(figureOf(byId(bar.render(), "pane-p1")), "mods/side-bar/figures/c-waddle", "a new figure");
    for (let i = 0; i < 2; i++) {
      steps.tick();
      clock.at += steps.pending()[0].ms;
      steps.step();
      draw();
    }
    for (let i = 0; i < 12; i++) {
      steps.tick();
      assert.deepEqual(steps.pending().map((t) => t.ms), [stillAt("c-waddle", clock.at).left], `step ${i}: due at the new figure's next change`);
      assert.equal(logoOf(byId(bar.render(), "pane-p1")), `mods/side-bar/figures/c-waddle-${stillAt("c-waddle", clock.at).still}.png`, `step ${i}: its frame from the clock`);
      clock.at += steps.pending()[0].ms;
      assert.equal(steps.step(), 1);
      draw();
    }
  });
});

// ---- The side bar by keyboard ----

// run() is queued as herdr's is, so focused() still names p1 while the key that ran it is handled.
function keysHost() {
  const host = fakeHost();
  host.sharedValues.layout = "personal";
  host.focusedValue = { space: "s1", tab: "t1", pane: "p1", terminal: "a1", shown: null };
  host.focused = () => host.focusedValue;
  return host;
}

// The side bar as pane.go hands it the keyboard: drawn once, then "focus".
async function keyed(host = keysHost(), { keep = false } = {}) {
  const bar = await sideBar({ host, keep });
  bar.render();
  await command(host, "focus");
  return bar;
}

const PLAIN = { shift: false, control: false, alt: false, platform: false, function: false };
const KEY_CHARS = { space: " " };
const keyEvent = (k, modifiers = {}) => ({ key: k.toLowerCase(), keystroke: k, key_char: KEY_CHARS[k] ?? (k.length === 1 ? k : undefined), modifiers: { ...PLAIN, ...modifiers } });

// A key as GPUI hands it to the root's on_key_down; the cx it went with.
function press(bar, k, modifiers) {
  const handler = bar.render().calls.find((c) => c[0] === "on_key_down")?.[1];
  assert.ok(handler, "the side bar's root takes no keys");
  const cx = fakeCx();
  handler(keyEvent(k, modifiers), cx);
  return cx;
}

// The side bar's 250 ms timers, as one beat of the app's clock runs them.
function tick(bar) {
  const tickCx = fakeCx();
  const timers = bar.cx.timers.filter((t) => t.ms === 250 && !t.once);
  assert.ok(timers.length > 0, "a 250 ms tick");
  for (const t of timers) t.fn(tickCx);
  return tickCx;
}

function timerTick(bar, ms) {
  const tickCx = fakeCx();
  for (const t of bar.cx.timers.filter((t) => t.ms === ms && !t.once)) t.fn(tickCx);
  return tickCx.notified;
}

const lastOf = (el, name) => el.calls.filter((c) => c[0] === name).at(-1)?.[1];
const cursorRows = (tree) => all(tree, (e) => lastOf(e, "border_color") === "#accent").map(idOf);
const cursor = (bar) => {
  const rows = cursorRows(bar.render());
  assert.ok(rows.length <= 1, `one cursor: ${rows}`);
  return rows[0] ?? null;
};
const ROWS = ["space-s1", "tab-t1", "pane-p1", "pane-p2", "pane-p3", "space-s2", "tab-t3", "pane-p4", "pane-p5", "pane-p6", "agents-head"];
// The spaces list's scroll handle: the first scroll area the side bar draws.
const listScroll = (tree) => all(tree, (e) => e.calls.some((c) => c[0] === "track_scroll"))[0].calls.find((c) => c[0] === "track_scroll")[1];

function walk(bar, k) {
  const seen = [cursor(bar)];
  for (;;) {
    press(bar, k);
    if (cursor(bar) === seen.at(-1)) return seen;
    seen.push(cursor(bar));
  }
}

// Moves the cursor down, else up, to the row `id`.
function goTo(bar, id) {
  for (const k of ["j", "k"]) {
    const seen = walk(bar, k);
    if (seen.includes(id)) {
      while (cursor(bar) !== id) press(bar, k === "j" ? "k" : "j");
      return;
    }
  }
  assert.fail(`the cursor never reaches ${id}`);
}

// Agents a1 (working, with a live sub-agent k1) and a6 (needs you); the agents list unfolded.
function agentsKeysHost() {
  const host = keysHost();
  host.agentList = [agent("a1", "p1", "s1", "t1", "working"), agent("a6", "p6", "s2", "t4", "blocked")];
  host.agents = () => host.agentList;
  host.terminals = () => [{ address: "a1", state: "live" }, { address: "k1", parent: "a1", state: "live", status: "working", program: CLAUDE }];
  return host;
}

// s2 on the machine vps.
function machineKeysHost(state = "connected") {
  const host = keysHost();
  host.spaceList[1].machine = "vps";
  host.machines = () => [{ name: "vps", layout: "ready" }];
  host.hc = async () => ({ code: 0, stdout: JSON.stringify({ machines: [{ name: "vps", state }] }), stderr: "" });
  return host;
}

test("the side bar's mod.json makes it focusable, so pane.go reaches it from the leftmost pane", () => {
  assert.equal(JSON.parse(readFileSync(join(sideDir, "mod.json"), "utf8")).focusable, true);
});

test("UI: \"focus\" gives the side bar the keyboard: it focuses its own handle, its root takes keys and the cursor starts on the focused pane's row, and it writes no shared value; before it, no cursor and no keys", async () => {
  const bar = await sideBar({ host: keysHost() });
  const before = bar.render();
  assert.deepEqual([cursorRows(before), before.calls.filter((c) => ["track_focus", "on_key_down"].includes(c[0]))], [[], []]);
  const written = [];
  const setShared = bar.host.setShared;
  bar.host.setShared = (key, value) => {
    written.push(key);
    setShared(key, value);
  };
  await command(bar.host, "focus");
  const root = bar.render();
  const handle = root.calls.find((c) => c[0] === "track_focus")?.[1];
  assert.ok(handle?.is_focused(), "its handle has the keyboard");
  assert.deepEqual([cursorRows(root), written], [["pane-p1"], []]);
});

test("UI: the cursor is a 1 px border in the theme's accent on every row kind it reaches, over the row's own background, which it leaves as it was; each of those rows keeps a 1 px border, clear, while the cursor is elsewhere or the side bar has no keyboard, so nothing moves", async () => {
  const host = () => {
    const h = machineKeysHost();
    const withAgents = agentsKeysHost();
    h.agentList = withAgents.agentList;
    h.agents = () => h.agentList;
    h.terminals = withAgents.terminals;
    h.agentList[0].focused = true;
    return h;
  };
  memory.clear();
  memory.set("agents-open", "true");
  const without = (await sideBar({ host: host(), keep: true })).render();
  const bar = await keyed(host(), { keep: true });
  walk(bar, "j");
  const rows = walk(bar, "k").reverse();
  const kinds = ["machine-local", "space-s1", "tab-t1", "pane-p1", "agents-head", "sec-4", "ag-a1", "sub-k1"];
  for (const id of kinds) assert.ok(rows.includes(id), `the cursor reaches ${id}`);
  for (const id of rows) {
    goTo(bar, id);
    const tree = bar.render();
    for (const other of rows) {
      const el = byId(tree, other);
      assert.deepEqual([el.with.border, lastOf(el, "border_color")], [[1], other === id ? "#accent" : "#00000000"], `${other}, the cursor on ${id}`);
      assert.deepEqual(el.calls.filter((c) => c[0] === "bg"), byId(without, other).calls.filter((c) => c[0] === "bg"), `${other}: its background`);
    }
  }
  for (const id of rows) assert.deepEqual([byId(without, id).with.border, lastOf(byId(without, id), "border_color")], [[1], "#00000000"], `${id} without the keyboard`);
  assert.deepEqual(["space-s1", "ag-a1"].map((id) => lastOf(byId(without, id), "bg")), ["#selected", "#selected"], "the shown space and the focused agent keep the selection colour");
});

test("UI: the cursor starts on the focused pane's row, else its tab's, else its space's (folded, or in the narrow rail), else its machine's", async () => {
  const at = async (focus, change = () => {}) => {
    const host = keysHost();
    host.focusedValue = focus;
    change(host);
    return cursor(await keyed(host));
  };
  assert.equal(await at({ space: "s2", tab: "t3", pane: "p5", terminal: "a5" }), "pane-p5");
  assert.equal(await at({ space: "s2", tab: "t3", pane: null, terminal: "x9" }), "tab-t3", "a layout terminal block: no pane");
  memory.set("spaces-open", JSON.stringify({ s2: false }));
  const host = keysHost();
  host.focusedValue = { space: "s2", tab: "t4", pane: "p6", terminal: "a6" };
  assert.equal(cursor(await keyed(host, { keep: true })), "space-s2", "folded");
  assert.equal(await at({ space: "s2", tab: "t4", pane: "p6", terminal: "a6" }, (h) => (h.tree = { id: "sidebar", size: { px: 44 } })), "space-s2", "the rail");
  const machine = machineKeysHost();
  machine.focusedValue = { space: "s2", tab: "t4", pane: "p6", terminal: "a6" };
  const away = await sideBar({ host: machine });
  clickOf(byId(away.render(), "machine-vps"))({}, away.cx);
  away.render();
  await command(machine, "focus");
  assert.equal(cursor(away), "machine-vps", "its machine folded");
});

test("UI: j and ↓ move the cursor down through every row the side bar shows, k and ↑ up, and it stays at either end; each move brings its row into view: a space's row, tab or pane by that space's place in the spaces list, a machine's head by its own, an agents row by its place in the agents list", async () => {
  const host = agentsKeysHost();
  const bar = await keyed(host);
  clickOf(byId(bar.render(), "agents-head"))({}, bar.cx);
  const rows = [...ROWS, "sec-4", "ag-a6", "sec-2", "ag-a1", "sub-k1"];
  assert.deepEqual(walk(bar, "j"), rows.slice(2));
  assert.deepEqual(walk(bar, "k"), [...rows].reverse());
  assert.deepEqual([press(bar, "down"), cursor(bar)].slice(1), ["tab-t1"]);
  press(bar, "up");
  assert.equal(cursor(bar), "space-s1");
  const tree = bar.render();
  const list = listScroll(tree), agentsList = byId(tree, "ag-list").calls.find((c) => c[0] === "track_scroll")[1];
  assert.notEqual(list, agentsList);
  host.scrolls.length = 0;
  walk(bar, "j");
  const by = (handle) => host.scrolls.filter(([h]) => h === handle).map(([, i]) => i);
  assert.deepEqual(by(list), [0, 0, 0, 0, 1, 1, 1, 1, 1], "tab-t1 … pane-p6: s1 is the list's first child, s2 its second");
  assert.deepEqual(by(agentsList), [0, 1, 2, 3, 4], "sec-4 … sub-k1; the agents head is no child of a scroll area");
  const machine = machineKeysHost();
  const remote = await keyed(machine);
  const at = listScroll(remote.render());
  machine.scrolls.length = 0;
  walk(remote, "j");
  assert.deepEqual(machine.scrolls.filter(([h]) => h === at).map(([, i]) => i), [1, 1, 2, 3, 3, 3, 3, 3], "pane-p2 … pane-p6: machine-local, s1, machine-vps, s2");
});

test("UI: z and Space fold and unfold the row under the cursor where a click folds it: a space, a machine, the agents, a group of them, an agent's sub-agents; j then goes past the folded rows", async () => {
  const host = agentsKeysHost();
  const bar = await keyed(host);
  press(bar, "k");
  press(bar, "k");
  press(bar, "z");
  assert.deepEqual([opened(bar.render()), cursor(bar)], [[false, true], "space-s1"]);
  press(bar, "j");
  assert.equal(cursor(bar), "space-s2", "past the folded space");
  press(bar, "k");
  press(bar, "space");
  assert.deepEqual(opened(bar.render()), [true, true], "Space unfolds");
  for (let i = 0; i < 10; i++) press(bar, "j");
  assert.equal(cursor(bar), "agents-head");
  press(bar, "z");
  assert.notEqual(byId(bar.render(), "ag-list"), null, "the agents unfold");
  press(bar, "j");
  press(bar, "z");
  press(bar, "j");
  assert.equal(cursor(bar), "sec-2", "past the folded group");
  press(bar, "j");
  assert.equal(cursor(bar), "ag-a1");
  press(bar, "z");
  assert.equal(byId(bar.render(), "sub-k1"), null, "its sub-agents fold");
  press(bar, "j");
  assert.equal(cursor(bar), "ag-a1", "the last row");
  assert.deepEqual(host.runs, []);
  const machine = machineKeysHost();
  const remote = await keyed(machine);
  assert.deepEqual(walk(remote, "k"), ["pane-p1", "tab-t1", "space-s1", "machine-local"]);
  press(remote, "z");
  assert.equal(byId(remote.render(), "space-s1"), null, "its machine folds");
  press(remote, "j");
  assert.equal(cursor(remote), "machine-vps");
  machine.scrolls.length = 0;
  press(remote, "j");
  assert.deepEqual(machine.scrolls.map(([, i]) => i), [2], "s2 after the two machine heads, s1 folded away");
});

test("UI: z and Space on a row that does not fold fold the nearest row it is drawn under that does and move the cursor there, into view: a single-pane tab's row, a tab head and a pane under it their space; a sub-agent its agent's helpers, an agent without helpers its group; in the narrow rail a space its machine", async () => {
  const host = agentsKeysHost();
  const bar = await keyed(host);
  goTo(bar, "pane-p3");
  host.scrolls.length = 0;
  press(bar, "z");
  assert.deepEqual([opened(bar.render()), cursor(bar), host.scrolls.map(([, i]) => i)], [[false, true], "space-s1", [0]], "a single-pane tab's row");
  press(bar, "space");
  goTo(bar, "tab-t3");
  press(bar, "z");
  assert.deepEqual([opened(bar.render()), cursor(bar)], [[true, false], "space-s2"], "a tab head");
  press(bar, "z");
  goTo(bar, "pane-p5");
  press(bar, "space");
  assert.deepEqual([opened(bar.render()), cursor(bar)], [[true, false], "space-s2"], "a pane under a tab head: its space, as a tab does not fold");
  press(bar, "z");
  clickOf(byId(bar.render(), "agents-head"))({}, bar.cx);
  goTo(bar, "sub-k1");
  press(bar, "z");
  assert.deepEqual([byId(bar.render(), "sub-k1"), cursor(bar), JSON.parse(memory.get("helpers.folded") ?? "{}")], [null, "ag-a1", { a1: true }], "a sub-agent");
  goTo(bar, "ag-a6");
  press(bar, "z");
  assert.deepEqual([byId(bar.render(), "ag-a6"), cursor(bar)], [null, "sec-4"], "an agent without helpers");
  assert.deepEqual(host.runs, []);
  const machine = machineKeysHost();
  machine.tree = { id: "sidebar", size: { px: 44 } };
  const rail = await keyed(machine);
  goTo(rail, "space-s2");
  press(rail, "z");
  assert.deepEqual([byId(rail.render(), "space-s2"), cursor(rail)], [null, "machine-vps"], "a space in the narrow rail");
});

test("UI: G moves the cursor to the last row and g then g within 500 ms to the first, each into view as j and k bring theirs; a lone g does nothing, a later g or one after another key starts a new gg", async () => {
  const host = agentsKeysHost();
  const bar = await keyed(host);
  clickOf(byId(bar.render(), "agents-head"))({}, bar.cx);
  const tree = bar.render();
  const list = listScroll(tree), agentsList = byId(tree, "ag-list").calls.find((c) => c[0] === "track_scroll")[1];
  const by = (handle) => host.scrolls.filter(([h]) => h === handle).map(([, i]) => i);
  const now = Date.now;
  let clock = 1000;
  Date.now = () => clock;
  try {
    host.scrolls.length = 0;
    press(bar, "G", { shift: true });
    assert.deepEqual([cursor(bar), by(agentsList)], ["sub-k1", [4]], "G");
    press(bar, "g");
    assert.equal(cursor(bar), "sub-k1", "a lone g");
    clock += 500;
    press(bar, "g");
    assert.deepEqual([cursor(bar), by(list)], ["space-s1", [0]], "gg within 500 ms");
    press(bar, "G", { shift: true });
    press(bar, "g");
    clock += 501;
    press(bar, "g");
    assert.equal(cursor(bar), "sub-k1", "gg too slow");
    clock += 100;
    press(bar, "g");
    assert.equal(cursor(bar), "space-s1", "the late g began a new gg");
    press(bar, "G", { shift: true });
    press(bar, "g");
    press(bar, "k");
    press(bar, "g");
    assert.equal(cursor(bar), "ag-a1", "a key between the two");
  } finally {
    Date.now = now;
  }
  assert.deepEqual(host.runs, []);
});

test("UI: a key fold and a click fold on the same row leave the same state and localStorage: a machine, a group of agents, an agent's sub-agents", async () => {
  const state = (bar) => [[...bar.view.folded], [...bar.view.agentsView.folded], Object.fromEntries([...memory].filter(([k]) => k !== "changed"))];
  const both = async (host, id, click) => {
    memory.clear();
    memory.set("agents-open", "true");
    const clicked = await sideBar({ host: host(), keep: true });
    click(clicked.render(), clicked.cx);
    const byClick = state(clicked);
    memory.clear();
    memory.set("agents-open", "true");
    const keyedBar = await keyed(host(), { keep: true });
    goTo(keyedBar, id);
    press(keyedBar, "z");
    assert.deepEqual(state(keyedBar), byClick, id);
    memory.clear();
    return byClick;
  };
  const machine = await both(machineKeysHost, "machine-vps", (tree, cx) => clickOf(byId(tree, "machine-vps"))({}, cx));
  assert.deepEqual([machine[0], machine[2]["machines.folded"]], [["vps"], "[\"vps\"]"], "kept in localStorage");
  const group = await both(agentsKeysHost, "sec-4", (tree, cx) => clickOf(byId(tree, "sec-4"))({}, cx));
  assert.deepEqual(group[1], ["sec-4"]);
  const subs = await both(agentsKeysHost, "ag-a1", (tree, cx) => clickOf(byId(tree, "agent-fold-a1"))({}, cx));
  assert.deepEqual([subs[1], subs[2]["helpers.folded"]], [[], JSON.stringify({ a1: true })]);
});

test("UI: Enter does what a click on the row does and lets go of the keyboard: a pane row's or an agent's pane gets it, a shown tab its focused pane, the shown space too, where a click folds it; another tab or space is only shown (herdr gives its focused pane the keyboard); then the side bar draws no cursor and takes no keys", async () => {
  const leaves = async (moves, runs, what, change = () => {}) => {
    const host = keysHost();
    host.agentList = [agent("a6", "p6", "s2", "t4", "blocked")];
    host.agents = () => host.agentList;
    change(host);
    memory.set("agents-open", "true");
    const bar = await keyed(host, { keep: true });
    for (const k of moves) press(bar, k);
    press(bar, "enter");
    assert.deepEqual(host.runs, runs, what);
    const root = bar.render();
    assert.deepEqual([cursorRows(root), root.calls.some((c) => c[0] === "on_key_down")], [[], false], what);
  };
  await leaves(["j"], [["pane.focus", { pane: "p2" }]], "a pane row");
  await leaves(["k"], [["space.select", { id: "s1" }], ["tab.select", { id: "t1" }], ["pane.focus", { pane: "p1" }]], "the shown tab: focused()");
  await leaves([], [["space.select", { id: "s1" }], ["tab.select", { id: "t1" }], ["pane.focus", { terminal: "x9" }]], "the shown tab: its terminal block", (h) => (h.focusedValue = { space: "s1", tab: "t1", pane: null, terminal: "x9" }));
  await leaves(["k", "k"], [["space.select", { id: "s1" }], ["pane.focus", { pane: "p1" }]], "the shown space");
  await leaves(["j", "j"], [["space.select", { id: "s1" }], ["tab.select", { id: "t2" }]], "another tab of the shown space", (h) => h.paneList.splice(3, 0, { ...h.paneList[2], pane: "p7", terminal: "a7" }));
  await leaves(["j", "j", "j", "j"], [["space.select", { id: "s2" }], ["tab.select", { id: "t3" }]], "another space's tab");
  await leaves(["j", "j", "j"], [["space.select", { id: "s2" }]], "another space");
  await leaves(Array(10).fill("j"), [["pane.focus", { pane: "p6" }]], "an agent row");
});

test("UI: Enter on a space whose active tab is its second: another space is only shown, as a click shows it; the shown space hands the keyboard to the pane focused in that tab", async () => {
  const secondActive = (h, space) => h.spaceList.find((w) => w.id === space).tabs.forEach((tab, i) => (tab.active = i === 1));
  const enter = async (space, change) => {
    const host = keysHost();
    change(host);
    const bar = await keyed(host);
    goTo(bar, `space-${space}`);
    press(bar, "enter");
    return [host.runs, cursor(bar)];
  };
  assert.deepEqual(await enter("s2", (h) => secondActive(h, "s2")), [[["space.select", { id: "s2" }]], null], "another space, t4 active");
  assert.deepEqual(await enter("s1", (h) => {
    secondActive(h, "s1");
    h.focusedValue = { space: "s1", tab: "t2", pane: "p3", terminal: "a3", shown: null };
  }), [[["space.select", { id: "s1" }], ["pane.focus", { pane: "p3" }]], null], "the shown space, t2 active");
});

test("UI: Enter on the shown space when focused() names no pane says so and keeps the keyboard", async () => {
  for (const focus of [null, { space: "s1", tab: "t1", pane: null, terminal: null, shown: null }]) {
    const host = keysHost();
    const bar = await keyed(host);
    host.focusedValue = focus;
    goTo(bar, "space-s1");
    press(bar, "enter");
    assert.deepEqual([host.runs, host.notes.map((n) => [n.title, n.level]), cursor(bar)],
      [[["space.select", { id: "s1" }]], [["homelab has no pane to go to", "info"]], "space-s1"], String(focus));
  }
});

test("UI: Enter on a row whose click folds folds it and keeps the keyboard: the agents head, a group of agents, a machine; in the narrow rail, on a machine that needs a login, it opens the machines settings as a click does and keeps the keyboard", async () => {
  const host = keysHost();
  host.agentList = [agent("a6", "p6", "s2", "t4", "blocked")];
  host.agents = () => host.agentList;
  const bar = await keyed(host);
  for (let i = 0; i < 8; i++) press(bar, "j");
  press(bar, "enter");
  assert.notEqual(byId(bar.render(), "ag-list"), null, "the agents unfold");
  press(bar, "j");
  press(bar, "enter");
  assert.equal(byId(bar.render(), "ag-a6"), null, "its group folds");
  assert.deepEqual([cursor(bar), host.runs], ["sec-4", []]);
  const machine = machineKeysHost();
  const remote = await keyed(machine);
  for (let i = 0; i < 3; i++) press(remote, "j");
  assert.equal(cursor(remote), "machine-vps");
  press(remote, "enter");
  assert.deepEqual([byId(remote.render(), "space-s2"), cursor(remote), machine.runs], [null, "machine-vps", []], "its spaces fold");
  const clicked = await sideBar({ host: machineKeysHost("needs_login") });
  clicked.host.tree = { id: "sidebar", size: { px: 44 } };
  clickOf(byId(clicked.render(), "machine-vps"))({}, clicked.cx);
  const login = machineKeysHost("needs_login");
  login.tree = clicked.host.tree;
  const rail = await keyed(login);
  goTo(rail, "machine-vps");
  press(rail, "enter");
  assert.deepEqual(login.runs, [["app.settings", { section: "machines" }]]);
  assert.deepEqual([login.runs, cursor(rail)], [clicked.host.runs, "machine-vps"], "as a click, the keyboard kept");
});

test("UI: Enter on a sub-agent does what a click does: a listed one's terminal gets the keyboard and the side bar lets go; an unlisted one is peeked and the side bar keeps the keyboard", async () => {
  for (const listed of [true, false]) {
    const host = () => {
      const h = agentsKeysHost();
      if (listed) h.agentList.push(agent("k1", "p1", "s1", "t1", "working"));
      return h;
    };
    memory.set("agents-open", "true");
    const clicked = await sideBar({ host: host(), keep: true });
    clickOf(byId(clicked.render(), "sub-k1"))({}, clicked.cx);
    const keyHost = host();
    const bar = await keyed(keyHost, { keep: true });
    goTo(bar, "sub-k1");
    press(bar, "enter");
    const want = listed ? [["pane.focus", { terminal: "k1" }]] : [["terminal.peek", { terminal: "k1" }]];
    assert.deepEqual([clicked.host.runs, keyHost.runs], [want, want], String(listed));
    assert.equal(cursor(bar), listed ? null : "sub-k1", String(listed));
    memory.clear();
  }
});

test("UI: Enter on another space's row runs what a click on it runs and lets go of the keyboard; wide and in the narrow rail", async () => {
  for (const tree of [null, { id: "sidebar", size: { px: 44 } }]) {
    const clickHost = keysHost();
    clickHost.tree = tree;
    const clicked = await sideBar({ host: clickHost });
    const row = byId(clicked.render(), "space-s2");
    if (tree) clickOf(row)({}, clicked.cx);
    else {
      handlerOf(row, "on_mouse_down")({}, clicked.cx);
      handlerOf(row, "on_mouse_up")({}, clicked.cx);
    }
    const host = keysHost();
    host.tree = tree;
    const bar = await keyed(host);
    goTo(bar, "space-s2");
    press(bar, "enter");
    assert.deepEqual(clickHost.runs, [["space.select", { id: "s2" }]], String(tree));
    assert.deepEqual([host.runs, cursor(bar)], [clickHost.runs, null], String(tree));
  }
});

test("UI: Esc gives the keyboard back to the pane or terminal block it came from, wherever the cursor is, or goes right when that is gone or nothing was focused; l and → go right as pane.go does; h, ←, other keys and shifted keys but G do nothing; keys with ctrl, alt or the platform key go on to the app's bindings", async () => {
  const back = await keyed();
  press(back, "j");
  press(back, "j");
  press(back, "escape");
  assert.deepEqual([back.host.runs, cursorRows(back.render())], [[["pane.focus", { pane: "p1" }]], []]);
  const gone = await keyed();
  gone.host.paneList = gone.host.paneList.filter((p) => p.pane !== "p1");
  press(gone, "escape");
  assert.deepEqual(gone.host.runs, [["pane.go", { direction: "right" }]], "its pane closed");
  const block = keysHost();
  block.focusedValue = { space: "s1", tab: "t1", pane: null, terminal: "x9" };
  block.terminals = () => [{ address: "x9", state: "live" }];
  const fromBlock = await keyed(block);
  press(fromBlock, "escape");
  assert.deepEqual(block.runs, [["pane.focus", { terminal: "x9" }]], "from a layout terminal block");
  const blockGone = keysHost();
  blockGone.focusedValue = { space: "s1", tab: "t1", pane: null, terminal: "x9" };
  const noBlock = await keyed(blockGone);
  press(noBlock, "escape");
  assert.deepEqual(blockGone.runs, [["pane.go", { direction: "right" }]], "its terminal ended");
  const none = keysHost();
  none.focusedValue = null;
  const fromNothing = await keyed(none);
  press(fromNothing, "escape");
  assert.deepEqual(none.runs, [["pane.go", { direction: "right" }]], "focused() was null");
  for (const k of ["l", "right"]) {
    const right = await keyed();
    press(right, k);
    assert.deepEqual(right.host.runs, [["pane.go", { direction: "right" }]], k);
  }
  const still = await keyed();
  for (const [k, modifiers] of [["h"], ["left"], ["x"], ["tab"], ["J", { shift: true }], ["down", { shift: true }], ["j", { control: true }], ["j", { alt: true }], ["j", { platform: true }]]) {
    const cx = press(still, k, modifiers);
    assert.deepEqual([still.host.runs, cursor(still)], [[], "pane-p1"], k);
    assert.equal(cx.stopped, modifiers?.control || modifiers?.alt || modifiers?.platform ? 0 : 1, `${k}: a key with ctrl, alt or the platform key goes on to the app's bindings`);
  }
});

test("UI: a key that fails in the side bar's own code says so on the console and in an error toast naming the key, and the side bar keeps the keyboard", async () => {
  const log = console.log;
  const lines = [];
  console.log = (line) => lines.push(line);
  try {
    for (const [k, moves, read] of [["escape", [], "panes"], ["enter", ["k"], "focused"]]) {
      const host = keysHost();
      const bar = await keyed(host);
      for (const m of moves) press(bar, m);
      const before = cursor(bar);
      const handler = bar.render().calls.find((c) => c[0] === "on_key_down")[1];
      const works = host[read];
      host[read] = () => {
        throw new Error(`${read} broke`);
      };
      lines.length = 0;
      handler(keyEvent(k), fakeCx());
      host[read] = works;
      assert.deepEqual(host.notes.map((n) => [n.title, n.level]), [[`Side bar: ${k} failed`, "error"]], k);
      assert.match(host.notes[0].body, new RegExp(`${read} broke`), k);
      assert.ok(lines.some((l) => /broke/.test(l)), `${k}: the console`);
      assert.equal(cursor(bar), before, k);
    }
  } finally {
    console.log = log;
  }
});

test("UI: the cursor stays on its row as rows come and go; when its row goes it takes the nearest one, drawn by the next tick, also when the row's whole tab goes", async () => {
  const bar = await keyed();
  press(bar, "j");
  assert.equal(cursor(bar), "pane-p2");
  bar.host.paneList.unshift({ pane: "p0", terminal: "a0", tab: "t1", title: "bash", name: null, cwd: "/home/u/homelab", status: null, program: SHELL, focused: false });
  assert.equal(cursor(bar), "pane-p2", "a row above came");
  bar.host.paneList = bar.host.paneList.filter((p) => p.pane !== "p2");
  assert.equal(cursor(bar), null, "its row went");
  const tickCx = tick(bar);
  assert.deepEqual([tickCx.notified, cursor(bar)], [1, "pane-p3"]);
  assert.equal(tick(bar).notified, 0, "once");
  const tab = await keyed();
  goTo(tab, "pane-p5");
  tab.host.spaceList[1].tabs = tab.host.spaceList[1].tabs.filter((t) => t.id !== "t3");
  tab.host.paneList = tab.host.paneList.filter((p) => p.tab !== "t3");
  tab.render();
  tick(tab);
  assert.equal(cursor(tab), "pane-p6", "its tab closed: the row after it");
});

test("UI: without the keyboard the side bar's tick neither draws again nor writes a shared value", async () => {
  const host = keysHost();
  const bar = await sideBar({ host });
  bar.render();
  const writes = [];
  const set = host.setShared;
  host.setShared = (key, value) => (writes.push(key), set(key, value));
  assert.deepEqual([tick(bar).notified, writes], [0, []]);
});

test("UI: while the window is not seen the side bar's tick does nothing: neither the cursor's new row nor letting go of the keyboard is drawn until the window is seen again", async () => {
  const bar = await keyed();
  press(bar, "j");
  bar.host.paneList = bar.host.paneList.filter((p) => p.pane !== "p2");
  assert.equal(cursor(bar), null, "its row went");
  bar.host.windowValue = { ...bar.host.windowValue, visible: false };
  assert.equal(tick(bar).notified, 0, "not seen");
  bar.host.windowValue = { ...bar.host.windowValue, visible: true };
  assert.deepEqual([tick(bar).notified, cursor(bar)], [1, "pane-p3"], "seen again");
  const handle = bar.render().calls.find((c) => c[0] === "track_focus")[1];
  handle.focused = false;
  bar.host.windowValue = { ...bar.host.windowValue, visible: false };
  assert.equal(tick(bar).notified, 0, "not seen: it keeps the keyboard");
  assert.equal(bar.render().calls.some((c) => c[0] === "track_focus"), true);
  bar.host.windowValue = { ...bar.host.windowValue, visible: true };
  assert.equal(tick(bar).notified, 1, "seen again: it lets go");
  assert.equal(bar.render().calls.some((c) => c[0] === "track_focus"), false);
});

test("UI: the side bar keeps the keyboard while the leader is open over it and draws its cursor there; when something else took the keyboard it lets go at the next tick; a \"focus\" after the leader keeps the cursor, a new one starts on the focused pane again", async () => {
  const bar = await keyed();
  const handle = bar.render().calls.find((c) => c[0] === "track_focus")[1];
  press(bar, "j");
  handle.focused = false;
  bar.host.sharedValues["leader.state"] = { at: 1, ready: true };
  tick(bar);
  assert.equal(cursor(bar), "pane-p2", "the leader is open");
  bar.host.sharedValues["leader.state"] = null;
  await command(bar.host, "focus");
  assert.equal(cursor(bar), "pane-p2", "focus again after the leader");
  handle.focused = false;
  assert.equal(cursor(bar), null, "no cursor without the keyboard");
  const tickCx = tick(bar);
  const root = bar.render();
  assert.deepEqual([tickCx.notified, root.calls.some((c) => c[0] === "track_focus")], [1, false]);
  bar.host.focusedValue = { space: "s2", tab: "t3", pane: "p4", terminal: "a4" };
  await command(bar.host, "focus");
  assert.equal(cursor(bar), "pane-p4", "a new start");
});

test("UI: in the narrow rail the cursor walks the spaces and the agents head; z folds nothing there; Enter on another space shows it and lets go of the keyboard", async () => {
  const host = keysHost();
  host.tree = { id: "sidebar", size: { px: 44 } };
  const bar = await keyed(host);
  assert.deepEqual(walk(bar, "j"), ["space-s1", "space-s2", "agents-head"]);
  press(bar, "k");
  press(bar, "z");
  assert.deepEqual([host.runs, memory.get("spaces-open")], [[], undefined], "nothing folds a space in the rail");
  press(bar, "enter");
  assert.deepEqual([host.runs, cursor(bar)], [[["space.select", { id: "s2" }]], null]);
});

// ---- The spaces and agents parts ----

const OLD_STORE = "/fake-home/data/side-bar/store.json";
const AGES_KEY = "side-bar.changed";
const HAND_KEY = "side-bar.keys";

// A copy of `Side` (a fresh module without it) for one part, under its props.
async function partBar(part, host, { Side, keep = false } = {}) {
  Side ??= await sideModule();
  if (!keep) forget();
  let bar;
  const said = await warnLines(() => copyProps.run({ part }, async () => (bar = await sideBar({ Side, host, keep: true }))));
  return { ...bar, said };
}

// One start of the personal layout: the spaces part's copy, then the agents part's, of one module on one host.
async function parts(host = agentsKeysHost(), { keep = false } = {}) {
  const Side = await sideModule();
  if (!keep) forget();
  const spaces = await partBar("spaces", host, { Side, keep: true });
  const agents = await partBar("agents", host, { Side, keep: true });
  return { host, spaces, agents, said: [...spaces.said, ...agents.said] };
}

// The copies wait for their commands in the order they started: the spaces part's first.
async function commandTo(host, index, name) {
  host.commands.splice(index, 1)[0](name);
  await settle();
}

const sidebarTree = (agentsSize, width = 268) => ({ id: "root", children: [{ id: "sidebar", size: { px: width }, children: [{ id: "sidebar-lists", children: [{ id: "spaces", size: { weight: 1 } }, { id: "agents", size: agentsSize }] }] }] });
const takesKeys = (root) => root.calls.some((c) => c[0] === "on_key_down");
const keyHandleOf = (root) => root.calls.find((c) => c[0] === "track_focus")?.[1] ?? null;
const resizesIn = (host) => host.runs.filter(([name]) => name === "layout.resize");

test("UI: each part draws only its own list, wide and in the narrow rail; a copy without a part draws both", async () => {
  forget();
  partStore("agents").set("agents-open", "true");
  for (const tree of [null, { id: "sidebar", size: { px: 44 } }]) {
    const host = agentsKeysHost();
    host.tree = tree;
    const { spaces, agents } = await parts(host, { keep: true });
    const [s, a] = [spaces.render(), agents.render()];
    const name = tree ? "the rail" : "wide";
    assert.notEqual(byId(s, "space-s1"), null, `${name}: spaces in the spaces part`);
    assert.deepEqual([byId(s, "agents-head"), byId(s, "ag-a1")], [null, null], `${name}: no agents in the spaces part`);
    assert.notEqual(byId(a, "agents-head"), null, `${name}: the agents head in the agents part`);
    assert.notEqual(byId(a, "ag-a1"), null, `${name}: the agents in the agents part`);
    assert.deepEqual([byId(a, "space-s1"), byId(a, "space-new")], [null, null], `${name}: no spaces in the agents part`);
  }
  memory.set("agents-open", "true");
  const whole = (await sideBar({ host: agentsKeysHost(), keep: true })).render();
  assert.deepEqual([byId(whole, "space-s1") !== null, byId(whole, "ag-a1") !== null], [true, true]);
});

test("UI: in the agents part the agents list fills its block, wide and in the rail, under herdr's divider and no line of its own; in a copy without a part it is as tall as its rows", async () => {
  forget();
  partStore("agents").set("agents-open", "true");
  for (const tree of [null, { id: "sidebar", size: { px: 44 } }]) {
    const host = agentsKeysHost();
    host.tree = tree;
    const { agents } = await parts(host, { keep: true });
    const root = agents.render();
    const section = root.kids[0];
    const list = byId(root, "ag-list");
    assert.deepEqual([section.with.size_full, section.with.border_t, list.with.flex_1, list.with.min_h, list.with.h], [[], undefined, [], [0], undefined], tree ? "the rail" : "wide");
  }
  memory.set("agents-open", "true");
  const whole = (await sideBar({ host: agentsKeysHost(), keep: true })).render();
  assert.deepEqual([byId(whole, "ag-list").with.flex_none, byId(whole, "ag-list").with.flex_1], [[], undefined]);
});

test("UI: the agents part asks no machine and no git and keeps no tick for them; the spaces part does", async () => {
  const host = agentsKeysHost();
  const asked = [];
  const by = (what) => asked.push([what, propsNow()?.part]);
  host.hc = async () => (by("machines"), { code: 1, stdout: "", stderr: "" });
  host.exec = async () => (by("git"), { code: 1, stdout: "", stderr: "not a git repository" });
  const { spaces, agents } = await parts(host);
  for (const bar of [spaces, agents]) {
    bar.render();
    tick(bar);
  }
  await settle();
  assert.deepEqual([...new Set(asked.map(([what, part]) => `${what} by ${part}`))], ["machines by spaces", "git by spaces"]);
  const ticks = (bar, ms) => bar.cx.timers.filter((t) => t.ms === ms && !t.once).length;
  assert.deepEqual([ticks(spaces, 15000), ticks(agents, 15000)], [1, 0], "the machines' tick");
  assert.deepEqual([ticks(spaces, 250), ticks(agents, 250)], [2, 1], "git's tick beside the keyboard's");
});

test("UI: the age record both parts go by is one shared value: the spaces part ages a pane row by it with no agents part shown, and the agents part reads the stamps the spaces part made", async () => {
  const now = Date.now;
  try {
    let clock = 1000;
    Date.now = () => clock;
    const host = agentsKeysHost();
    const spaces = await partBar("spaces", host);
    spaces.render();
    assert.deepEqual(host.sharedValues[AGES_KEY], { a1: { s: "working", at: 1000 }, a6: { s: "blocked", at: 1000 } });
    assert.equal(partStore("spaces").get("changed"), undefined, "not in the part's own localStorage");
    clock = 1000 + 2 * 3600000;
    assert.equal(texts(ageIn(byId(spaces.render(), "pane-p6")))[0], "2h");
    partStore("agents").set("agents-open", "true");
    const agents = await partBar("agents", host, { Side: spaces.view.constructor, keep: true });
    assert.equal(texts(ageIn(byId(agents.render(), "ag-a6")))[0], "2h", "the agents part goes by the spaces part's stamp");
  } finally {
    Date.now = now;
  }
});

test("UI: the jump command reaches every shown copy; the agents part alone jumps", async () => {
  const { host } = await parts();
  host.agentList[1].status = "blocked";
  for (const resolve of host.commands.splice(0)) resolve("jump_oldest_waiting");
  await settle();
  assert.deepEqual(host.runs.filter(([name]) => name === "pane.focus"), [["pane.focus", { pane: "p6" }]]);
});

test("UI: both parts draw a working agent with the same figure, and a figure's change drawn by one part's timer is drawn by the other's too", async () => {
  const picks = [0, 0.99];
  await withRandom(() => picks.shift() ?? 0, async () => {
    forget();
    partStore("agents").set("agents-open", "true");
    const { spaces, agents } = await parts(agentsKeysHost(), { keep: true });
    const figureIn = (bar, id) => figureOf(byId(bar.render(), id));
    assert.equal(figureIn(spaces, "pane-p1"), figureIn(agents, "ag-a1"));
    const before = figureIn(agents, "ag-a1");
    const now = Date.now;
    try {
      Date.now = () => now() + 46000;
      Math.random = () => 0.99;
      const timer = (bar) => bar.cx.timers.filter((t) => t.once).at(-1);
      const first = fakeCx(), second = fakeCx();
      timer(spaces).fn(first);
      timer(agents).fn(second);
      assert.deepEqual([first.notified, second.notified], [1, 1], "each part draws the change once");
      assert.notEqual(figureIn(agents, "ag-a1"), before);
      assert.equal(figureIn(spaces, "pane-p1"), figureIn(agents, "ag-a1"));
    } finally {
      Date.now = now;
    }
  });
});

test("UI: every 30 s the spaces part draws again while a space is unfolded, the agents part while its list is", async () => {
  const { spaces, agents } = await parts();
  const tick30 = (bar) => timerTick(bar, 30000);
  assert.deepEqual([tick30(spaces), tick30(agents)], [1, 0], "the spaces unfolded, the agents folded");
  clickOf(byId(agents.render(), "agents-head"))({}, agents.cx);
  clickOf(byId(spaces.render(), "space-mode"))({}, spaces.cx);
  assert.deepEqual([tick30(spaces), tick30(agents)], [0, 1], "every space folded, the agents unfolded");
});

test("UI: while the window is not seen the spaces part asks for no machine list at its 15 s tick and neither part draws at its 30 s tick; seen again, the next tick asks for the list skipped, once, and a tick with none skipped asks for none, the window seen throughout or seen again", async () => {
  forget();
  partStore("agents").set("agents-open", "true");
  const host = agentsKeysHost();
  const asked = [];
  host.hc = async (args) => (asked.push(args.join(" ")), { code: 1, stdout: "", stderr: "" });
  const { spaces, agents } = await parts(host, { keep: true });
  const lists = () => asked.filter((a) => a === "machine ls --json").length;
  const beat = async (bar) => {
    tick(bar);
    await settle();
  };
  assert.equal(lists(), 1, "at the start");
  await beat(spaces);
  assert.equal(lists(), 1, "seen, none skipped: the tick asks for none");
  timerTick(spaces, 15000);
  await beat(spaces);
  assert.equal(lists(), 2, "seen: the tick after the 15 s timer");
  host.windowValue = { ...host.windowValue, visible: false };
  timerTick(spaces, 15000);
  await settle();
  assert.equal(lists(), 2, "not seen: the 15 s timer asks for none");
  assert.deepEqual([timerTick(spaces, 30000), timerTick(agents, 30000)], [0, 0], "not seen: the 30 s ticks draw nothing");
  await beat(spaces);
  assert.equal(lists(), 2, "not seen: the tick asks for none");
  host.windowValue = { ...host.windowValue, visible: true };
  await beat(spaces);
  assert.equal(lists(), 3, "seen again: the next tick asks for the list skipped");
  await beat(spaces);
  assert.equal(lists(), 3, "once");
  host.windowValue = { ...host.windowValue, visible: false };
  await beat(spaces);
  host.windowValue = { ...host.windowValue, visible: true };
  await beat(spaces);
  assert.equal(lists(), 3, "not seen and seen again with no 15 s timer between: the tick asks for none");
  assert.deepEqual([timerTick(spaces, 30000), timerTick(agents, 30000)], [1, 1], "seen again: the 30 s ticks draw");
});

test("UI: j past the spaces part's last row gives the keyboard to the agents part, its cursor on the agents head; k there gives it back, on the spaces' last row; k on the spaces' first row stays; each part draws its cursor and takes keys only while it has the keyboard", async () => {
  forget();
  partStore("agents").set("agents-open", "true");
  const { host, spaces, agents } = await parts(agentsKeysHost(), { keep: true });
  spaces.render();
  agents.render();
  await commandTo(host, 0, "focus");
  for (let i = 0; i < 3; i++) press(spaces, "k");
  assert.deepEqual([cursor(spaces), cursor(agents), takesKeys(agents.render()), host.sharedValues[HAND_KEY] ?? null], ["space-s1", null, false, null], "k on the first row");
  const seen = [cursor(spaces)];
  while (seen.at(-1) !== "pane-p6" && seen.length < 20) {
    press(spaces, "j");
    seen.push(cursor(spaces));
  }
  assert.deepEqual(seen, ROWS.slice(0, -1), "the spaces part's rows, no agents head");
  press(spaces, "j");
  const root = agents.render();
  assert.deepEqual([cursorRows(root), keyHandleOf(root)?.is_focused()], [["agents-head"], true], "the agents part's handle has the keyboard");
  assert.deepEqual([cursor(spaces), takesKeys(spaces.render())], [null, false], "the spaces part takes no keys");
  assert.deepEqual(walk(agents, "j"), ["agents-head", "sec-4", "ag-a6", "sec-2", "ag-a1", "sub-k1"]);
  while (cursor(agents) !== "agents-head") press(agents, "k");
  press(agents, "k");
  assert.deepEqual([cursor(agents), cursor(spaces)], [null, "pane-p6"]);
  press(spaces, "escape");
  assert.deepEqual(host.runs.at(-1), ["pane.focus", { pane: "p1" }], "Esc goes back where the keyboard came from, through the hand-offs");
});

test("UI: G in the spaces part goes to the agents part's last row and shows it, g g in the agents part to the spaces part's first row; g g in the spaces part and G in the agents part stay in their part", async () => {
  forget();
  partStore("agents").set("agents-open", "true");
  const { host, spaces, agents } = await parts(agentsKeysHost(), { keep: true });
  spaces.render();
  agents.render();
  await commandTo(host, 0, "focus");
  press(spaces, "g");
  press(spaces, "g");
  assert.deepEqual([cursor(spaces), cursor(agents)], ["space-s1", null], "g g in the spaces part");
  press(spaces, "g", { shift: true });
  host.scrolls.length = 0;
  const root = agents.render();
  assert.deepEqual([cursor(spaces), cursorRows(root)], [null, ["sub-k1"]]);
  const list = byId(root, "ag-list");
  assert.deepEqual(host.scrolls, [[list.with.track_scroll[0], list.kids.findIndex((k) => byId(k, "sub-k1"))]], "the agents list scrolled to the cursor's row");
  press(agents, "k");
  press(agents, "g", { shift: true });
  assert.deepEqual([cursor(agents), cursor(spaces)], ["sub-k1", null], "G in the agents part");
  press(agents, "g");
  press(agents, "g");
  assert.deepEqual([cursor(agents), cursor(spaces)], [null, "space-s1"]);
});

test("UI: \"focus\" on the agents part hands the keyboard to the spaces part, its cursor on the focused pane's row as when one copy drew both; the spaces part's start clears a hand-off kept in shared from an earlier run", async () => {
  const host = agentsKeysHost();
  host.sharedValues[HAND_KEY] = { to: "agents", at: "last", from: null };
  const { spaces, agents } = await parts(host);
  assert.equal(host.sharedValues[HAND_KEY], null, "cleared");
  const [s, a] = [spaces.render(), agents.render()];
  assert.deepEqual([cursorRows(s), takesKeys(s), cursorRows(a), takesKeys(a)], [[], false, [], false], "the old hand-off is not taken");
  await commandTo(host, 1, "focus");
  const root = spaces.render();
  assert.deepEqual([cursor(agents), cursorRows(root), keyHandleOf(root)?.is_focused()], [null, ["pane-p1"], true]);
});

test("UI: a closed copy is no part to hand the keyboard to: j past the last row then stays", async () => {
  const { host, spaces, agents } = await parts();
  spaces.render();
  await commandTo(host, 0, "focus");
  await agents.view.close();
  goTo(spaces, "pane-p6");
  press(spaces, "j");
  assert.equal(cursor(spaces), "pane-p6");
});

test("UI: a copy of a part that closes after a newer copy of it started leaves the newer one the part to hand the keyboard to", async () => {
  const host = agentsKeysHost();
  const Side = await sideModule();
  forget();
  const spaces = await partBar("spaces", host, { Side, keep: true });
  const older = await partBar("agents", host, { Side, keep: true });
  const newer = await partBar("agents", host, { Side, keep: true });
  await older.view.close();
  spaces.render();
  newer.render();
  await commandTo(host, 0, "focus");
  while (cursor(spaces) !== "pane-p6") press(spaces, "j");
  press(spaces, "j");
  const root = newer.render();
  assert.deepEqual([cursor(spaces), cursorRows(root), keyHandleOf(root)?.is_focused()], [null, ["agents-head"], true]);
});

test("UI: folded, the agents part shrinks its block to the header it draws, 36 px wide and 4 + 26 + 28 px in the rail, and keeps the weight it had in the shared value for the layout; unfolded it gets that weight back; a size dragged while folded goes back to the header without taking that weight's place; a resize asked for is not asked again before the layout shows it", async () => {
  const { foldedHeight } = await import(`${pathToFileURL(join(sideDir, "main.js")).href}?start=${++imports}`);
  const host = agentsKeysHost();
  host.sharedValues.layout = "personal";
  const kept = () => host.sharedValues['["side-bar.agents-size","personal"]'];
  host.tree = sidebarTree({ weight: 0.6 });
  const { agents } = await parts(host);
  let root = agents.render();
  assert.deepEqual(resizesIn(host), [["layout.resize", { id: "agents", px: 36 }]]);
  assert.equal(byId(root, "agents-head").with.h[0], foldedHeight(false), "the header drawn");
  assert.deepEqual(kept(), { weight: 0.6 });
  agents.render();
  assert.equal(resizesIn(host).length, 1, "not again before the layout shows it");
  host.tree = sidebarTree({ px: 36 });
  agents.render();
  host.tree = sidebarTree({ px: 120 });
  agents.render();
  assert.deepEqual(resizesIn(host).at(-1), ["layout.resize", { id: "agents", px: 36 }], "dragged while folded");
  assert.deepEqual(kept(), { weight: 0.6 });
  host.tree = sidebarTree({ px: 36 });
  clickOf(byId(agents.render(), "agents-head"))({}, agents.cx);
  agents.render();
  assert.deepEqual(resizesIn(host).at(-1), ["layout.resize", { id: "agents", weight: 0.6 }]);
  host.tree = sidebarTree({ weight: 0.6 }, 44);
  clickOf(byId(agents.render(), "agents-head"))({}, agents.cx);
  root = agents.render();
  assert.deepEqual(resizesIn(host).at(-1), ["layout.resize", { id: "agents", px: foldedHeight(true) }], "the rail");
  const section = root.kids[0];
  assert.equal(section.with.pt[0] + section.kids.reduce((sum, k) => sum + k.with.h[0], 0), foldedHeight(true), "the rail's header and » drawn");
  const whole = await sideBar({ host: agentsKeysHost() });
  whole.host.tree = sidebarTree({ weight: 1 });
  whole.render();
  assert.deepEqual(whole.host.runs, [], "a copy without a part sizes nothing");
});

test("UI: unfolded at its start, with the weight a drag left, the agents part asks for no resize", async () => {
  const host = agentsKeysHost();
  host.tree = sidebarTree({ weight: 0.7 });
  forget();
  partStore("agents").set("agents-open", "true");
  const { agents } = await parts(host, { keep: true });
  agents.render();
  agents.render();
  assert.deepEqual(resizesIn(host), []);
});

test("UI: at its first start each part takes its own keys from the store of the copy without props, read only: the spaces part the space and machine folds, the agents part the open list, helper folds and pins; the age record goes into the shared value, the older stamp of a state kept and a broken one left out", async () => {
  const now = Date.now;
  try {
    Date.now = () => 9000;
    const host = agentsKeysHost();
    host.spaceList[1].machine = "vps";
    host.machines = () => [{ name: "vps", layout: "ready" }];
    host.hc = async () => ({ code: 0, stdout: JSON.stringify({ machines: [{ name: "vps", state: "connected" }] }), stderr: "" });
    const terminals = host.terminals;
    host.terminals = () => [...terminals(), { address: "a9", state: "live" }];
    host.files[OLD_STORE] = JSON.stringify({
      "spaces-open": JSON.stringify({ s1: false }), "machines.folded": JSON.stringify(["vps"]), "agents-open": "true",
      "helpers.folded": JSON.stringify({ a1: true }), pins: JSON.stringify(["a9"]),
      changed: JSON.stringify({ a1: { s: "working", at: 500 }, a6: { s: "idle", at: 400 }, gone: { s: "idle", at: 300 }, bad: null, soon: { s: "idle", at: "soon" } }),
    });
    let open;
    const gate = new Promise((r) => (open = r));
    const read = host.readTextFile;
    host.readTextFile = async (path) => (path === OLD_STORE ? (await gate, read(path)) : read(path));
    const { spaces, agents } = await parts(host);
    const before = spaces.render();
    assert.deepEqual([byId(before, "pane-p1") !== null, byId(before, "space-s2") !== null], [true, true], "the defaults before the old store is read");
    assert.deepEqual(host.sharedValues[AGES_KEY].a1, { s: "working", at: 9000 }, "stamped before the old store is read");
    open();
    await settle();
    const after = spaces.render();
    assert.deepEqual([byId(after, "pane-p1"), byId(after, "space-s2")], [null, null], "s1 and the machine vps folded as before");
    const list = agents.render();
    assert.notEqual(byId(list, "ag-list"), null, "the list open as before");
    assert.equal(byId(list, "sub-k1"), null, "a1's helpers folded as before");
    assert.deepEqual(host.runs.filter(([name]) => name === "terminal.pin"), [["terminal.pin", { terminal: "a9", pinned: true }]], "a9 pinned as before");
    assert.deepEqual(host.sharedValues[AGES_KEY], { a1: { s: "working", at: 500 }, a6: { s: "blocked", at: 9000 }, gone: { s: "idle", at: 300 } });
    agents.render();
    assert.deepEqual([host.reads.filter((p) => p === OLD_STORE).length, host.writes], [2, []]);
    host.reads.length = 0;
    await parts(host, { keep: true });
    assert.equal(host.reads.filter((p) => p === OLD_STORE).length, 0, "taken over once");
  } finally {
    Date.now = now;
  }
});

test("UI: an old store with none of a part's keys, the age record alone, is taken over once too", async () => {
  const host = agentsKeysHost();
  host.agentList = [];
  host.files[OLD_STORE] = JSON.stringify({ changed: JSON.stringify({ x: { s: "idle", at: 1 } }) });
  await parts(host);
  assert.deepEqual([host.reads.filter((p) => p === OLD_STORE).length, host.sharedValues[AGES_KEY]], [2, { x: { s: "idle", at: 1 } }]);
  host.reads.length = 0;
  await parts(host, { keep: true });
  assert.equal(host.reads.includes(OLD_STORE), false, "not read again");
});

test("UI: a part whose store has its own keys takes nothing from the old store, not the age record either", async () => {
  const host = agentsKeysHost();
  host.files[OLD_STORE] = JSON.stringify({ "spaces-open": JSON.stringify({ s2: false }), changed: JSON.stringify({ x: { s: "idle", at: 1 } }) });
  forget();
  partStore("spaces").set("spaces-open", JSON.stringify({ s1: false }));
  await partBar("spaces", host, { keep: true });
  await settle();
  assert.deepEqual([partStore("spaces").get("spaces-open"), host.reads.includes(OLD_STORE), host.sharedValues[AGES_KEY] ?? null], [JSON.stringify({ s1: false }), false, null]);
});

test("UI: a missing old store leaves the parts at their defaults, said once on the console and not looked for again, with no agent stamped too and after shared.json starts empty", async () => {
  const host = agentsKeysHost();
  host.agentList = [];
  const first = await parts(host);
  first.spaces.render();
  assert.deepEqual(first.said.filter((l) => l.includes(OLD_STORE)), [`side-bar: ${OLD_STORE} is missing: what the side bar kept there is not taken over`]);
  assert.equal(byId(first.agents.render(), "ag-list"), null, "the agents folded, their default");
  host.reads.length = 0;
  await parts(host, { keep: true });
  host.sharedValues = {};
  await parts(host, { keep: true });
  assert.equal(host.reads.includes(OLD_STORE), false, "not looked for again");
});

test("UI: an old store a part cannot read is said once and looked for again by both parts at the next start, after the agents part folded its block", async () => {
  const host = agentsKeysHost();
  host.files[OLD_STORE] = "{";
  host.tree = sidebarTree({ weight: 1 });
  const first = await parts(host);
  assert.equal(first.said.filter((l) => l.startsWith(`side-bar: ${OLD_STORE} cannot be read (`)).length, 1);
  first.spaces.render();
  first.agents.render();
  assert.equal(resizesIn(host).length, 1, "the agents part folded its block");
  host.reads.length = 0;
  await parts(host, { keep: true });
  assert.equal(host.reads.filter((p) => p === OLD_STORE).length, 2, "looked for again by both");
});

// ---- Pairs: a terminal and its chat, one of the two hidden ----

const answered = (value) => ({ code: 0, stdout: `${JSON.stringify({ jsonrpc: "2.0", id: 1, result: {} })}\n${JSON.stringify({ jsonrpc: "2.0", id: 2, result: { value, version: 3 } })}\n`, stderr: "" });

// homelab's tab t1 with Claude's chat beside its terminal: pane p7, the
// campfire pane a1's label campfire.chat names. herdr's layout document
// hides the panes in host.hidden; host.answer, when set, is what the run of
// hc connect gives (code, stdout, stderr).
function pairHost({ hidden = ["p1"], label = "p7" } = {}) {
  const host = fakeHost();
  host.paneList.splice(1, 0, { pane: "p7", terminal: null, mod: "campfire", tab: "t1", title: "campfire", name: null, focused: false, zoomed: false });
  host.spaceList[0].tabs[0].panes = 3;
  host.terminalList = [{ address: "a1", labels: label === null ? {} : { "campfire.chat": label } }, { address: "a2", labels: {} }];
  host.terminals = () => host.terminalList;
  host.hidden = hidden;
  host.answer = null;
  host.docReads = [];
  const leaf = (id) => ({ id, type: "block", ...(host.hidden.includes(id) ? { hidden: true } : {}) });
  host.exec = async (command, args) => {
    if (command !== "sh") return { code: 1, stdout: "", stderr: "not a git repository" };
    host.docReads.push({ script: args[1], request: JSON.parse(args[4]) });
    if (host.answer) return host.answer;
    return answered({ spaces: [{ id: "s1", tabs: [
      { id: "t1", root: { id: "r1", type: "row", children: [{ id: "r2", type: "row", children: [leaf("p1"), leaf("p7")] }, leaf("p2")] } },
      { id: "t2", root: { id: "r3", type: "row", children: [leaf("p3")] } }] }] });
  };
  return host;
}

// The side bar with its first look at the pairs: the spaces part's first tick.
async function pairBar(host) {
  const bar = await sideBar({ host });
  tick(bar);
  await settle();
  return bar;
}

test("UI: a pair is one entry in the tree, where its terminal's label campfire.chat names the chat's pane and herdr's layout document hides one of the two: the shown pane's row, drawn as its terminal's, with the terminal's logo, name, folder and state", async () => {
  for (const [hidden, shown] of [[["p1"], "p7"], [["p7"], "p1"]]) {
    // Needing the user, not working: a working agent's figure is drawn at random.
    const alone = fakeHost();
    alone.paneList[0].status = "blocked";
    const terminal = drawn(byId((await sideBar({ host: alone })).render(), "pane-p1"));
    const host = pairHost({ hidden });
    host.paneList[0].status = "blocked";
    const { render } = await pairBar(host);
    const bar = render();
    assert.deepEqual(under(bar, "s1"), ["tab-t1", `pane-${shown}`, "pane-p2", "pane-p3"], `${hidden} hidden`);
    const entry = drawn(byId(bar, `pane-${shown}`));
    const ids = (el) => (typeof el === "string" ? el : { ...el, calls: el.calls.map((c) => (c[0] === "id" ? ["id", "pane-?"] : c)), kids: el.kids.map(ids) });
    assert.deepEqual(ids(entry), ids(terminal), "drawn as the terminal's row alone would be");
    assert.equal(markOf(byId(bar, `pane-${shown}`)), "blocked", "the session's state");
    assert.deepEqual(host.docReads.map((r) => [r.script, r.request]), [[String.raw`printf "%s\n%s\n" "$1" "$2" | hc connect`, { jsonrpc: "2.0", id: 2, method: "doc.get", params: { name: "herdr-app" } }]]);
  }
});

test("UI: without the label, with the label naming a pane that is not there or the terminal's own, and while herdr's layout document hides both of the two, each pane has its row as before", async () => {
  const cases = [
    ["no label", { label: null }],
    ["a label naming no pane", { label: "p9" }],
    ["a label naming the terminal's own pane", { label: "p1" }],
    ["both hidden", { hidden: ["p1", "p7"] }],
  ];
  for (const [what, given] of cases) {
    const { render } = await pairBar(pairHost(given));
    assert.deepEqual(under(render(), "s1"), ["tab-t1", "pane-p1", "pane-p7", "pane-p2", "pane-p3"], what);
  }
  for (const label of [null, "p9", "p1"]) {
    const host = pairHost({ label });
    await pairBar(host);
    assert.deepEqual(host.docReads, [], `no pair (${label}): the document is not read`);
  }
});

test("UI: a click on a pair's entry, or Enter on it, gives the shown pane the keyboard, the chat or the terminal; the entry is raised while either of the two has it", async () => {
  for (const [hidden, shown] of [[["p1"], "p7"], [["p7"], "p1"]]) {
    const host = pairHost({ hidden });
    const { render, cx } = await pairBar(host);
    clickOf(byId(render(), `pane-${shown}`))({}, cx);
    assert.deepEqual(host.runs, [["pane.focus", { pane: shown }]], `${hidden} hidden`);
    assert.equal(byId(render(), `pane-${shown}`).with.bg?.[0], "#raised", "p1 has the keyboard");
    host.paneList[0].focused = false;
    assert.equal(byId(render(), `pane-${shown}`).with.bg?.[0], undefined, "neither has it");
    host.paneList[1].focused = true;
    assert.equal(byId(render(), `pane-${shown}`).with.bg?.[0], "#raised", "p7 has it");
  }
  const host = pairHost();
  host.paneList[0].focused = false;
  host.paneList[1].focused = true;
  host.focusedValue = { space: "s1", tab: "t1", pane: "p7", terminal: null, shown: null };
  host.focused = () => host.focusedValue;
  const bar = await keyed(host);
  tick(bar);
  await settle();
  assert.equal(cursor(bar), "pane-p7", "the cursor starts on the entry");
  press(bar, "enter");
  assert.deepEqual(host.runs, [["pane.focus", { pane: "p7" }]], "Enter on the entry");
});

test("UI: a tab's pane count, and a folded space's, leave the hidden pane of a pair out, and the terminal where neither is hidden", async () => {
  const { render, cx } = await pairBar(pairHost());
  assert.equal(texts(byId(render(), "tab-t1")).at(-1), "2", "p7 and p2");
  clickOf(byId(render(), "fold-s1"))({}, cx);
  clickOf(byId(render(), "fold-s2"))({}, cx);
  assert.deepEqual(byId(render(), "counts-s1").with.tooltip, ["2 tabs, 3 panes"]);
  assert.deepEqual(byId(render(), "counts-s2").with.tooltip, ["2 tabs, 3 panes"], "another space's count keeps its panes");
  const { render: both, cx: bothCx } = await pairBar(pairHost({ hidden: [] }));
  assert.equal(texts(byId(both(), "tab-t1")).at(-1), "2", "neither hidden: p7 and p2");
  clickOf(byId(both(), "fold-s1"))({}, bothCx);
  assert.deepEqual(byId(both(), "counts-s1").with.tooltip, ["2 tabs, 3 panes"], "neither hidden");
});

test("UI: a pair herdr's layout document hides neither of, as in a tab never shown, is one entry standing for the chat, drawn as its terminal's; a click or Enter on it gives the chat the keyboard, which shows its tab; before the first read and after a failed one each pane has its row", async () => {
  const alone = fakeHost();
  alone.paneList[0].status = "blocked";
  const terminal = drawn(byId((await sideBar({ host: alone })).render(), "pane-p1"));
  const host = pairHost({ hidden: [] });
  host.paneList[0].status = "blocked";
  const bar = await sideBar({ host });
  assert.deepEqual(under(bar.render(), "s1"), ["tab-t1", "pane-p1", "pane-p7", "pane-p2", "pane-p3"], "not read yet");
  tick(bar);
  await settle();
  const tree = bar.render();
  assert.deepEqual(under(tree, "s1"), ["tab-t1", "pane-p7", "pane-p2", "pane-p3"]);
  const ids = (el) => (typeof el === "string" ? el : { ...el, calls: el.calls.map((c) => (c[0] === "id" ? ["id", "pane-?"] : c)), kids: el.kids.map(ids) });
  assert.deepEqual(ids(drawn(byId(tree, "pane-p7"))), ids(terminal), "drawn as the terminal's row alone would be");
  assert.equal(markOf(byId(tree, "pane-p7")), "blocked", "the session's state");
  clickOf(byId(tree, "pane-p7"))({}, bar.cx);
  assert.deepEqual(host.runs, [["pane.focus", { pane: "p7" }]], "a click");
  const keys = pairHost({ hidden: [] });
  keys.focusedValue = { space: "s1", tab: "t1", pane: "p7", terminal: null, shown: null };
  keys.focused = () => keys.focusedValue;
  const keyBar = await keyed(keys);
  tick(keyBar);
  await settle();
  assert.equal(cursor(keyBar), "pane-p7", "the cursor starts on the entry");
  press(keyBar, "enter");
  assert.deepEqual(keys.runs, [["pane.focus", { pane: "p7" }]], "Enter");
  const failed = pairHost({ hidden: [] });
  failed.answer = { code: 1, stdout: "", stderr: "hc: cannot connect to herdr" };
  const warn = console.warn;
  console.warn = () => {};
  try {
    const { render } = await pairBar(failed);
    assert.deepEqual(under(render(), "s1"), ["tab-t1", "pane-p1", "pane-p7", "pane-p2", "pane-p3"], "a failed read");
  } finally {
    console.warn = warn;
  }
});

test("UI: a pair whose chat or terminal closed before the side bar looked again lists the panes that are there", async () => {
  const host = pairHost();
  const { render } = await pairBar(host);
  host.paneList.splice(1, 1);
  assert.deepEqual(under(render(), "s1"), ["tab-t1", "pane-p1", "pane-p2", "pane-p3"]);
  const other = pairHost({ hidden: ["p7"] });
  const { render: drawn } = await pairBar(other);
  other.paneList.splice(0, 1);
  assert.deepEqual(under(drawn(), "s1"), ["tab-t1", "pane-p7", "pane-p2", "pane-p3"], "its terminal closed");
});

// pairHost with the session a1 in the pair's terminal p1 in the agents list, needing you.
function pairAgentsHost(hidden) {
  const host = pairHost({ hidden });
  host.agentList = [agent("a1", "p1", "s1", "t1", "blocked")];
  host.agents = () => host.agentList;
  host.focusedValue = { space: "s1", tab: "t1", pane: "p2", terminal: "a2", shown: null };
  host.focused = () => host.focusedValue;
  return host;
}

const PAIR_SIDES = [[["p1"], "p7"], [["p7"], "p1"], [[], "p1"]];

test("UI: a click on a pair's session in the agents list, wide or in the rail, Enter on it, and the jump to the oldest waiting agent give the shown pane the keyboard, the chat or the terminal", async () => {
  for (const [hidden, shown] of PAIR_SIDES) {
    const what = `${hidden.join() || "neither"} hidden`;
    forget();
    memory.set("agents-open", "true");
    const host = pairAgentsHost(hidden);
    const bar = await keyed(host, { keep: true });
    tick(bar);
    await settle();
    clickOf(byId(bar.render(), "ag-a1"))({}, bar.cx);
    assert.deepEqual(host.runs.at(-1), ["pane.focus", { pane: shown }], `${what}: a click`);
    goTo(bar, "ag-a1");
    press(bar, "enter");
    assert.deepEqual(host.runs.at(-1), ["pane.focus", { pane: shown }], `${what}: Enter`);
    await command(host, "jump_oldest_waiting");
    assert.deepEqual(host.runs.at(-1), ["pane.focus", { pane: shown }], `${what}: the jump`);
    host.tree = { id: "sidebar", size: { px: 44 } };
    host.runs.length = 0;
    clickOf(byId(bar.render(), "ag-a1"))({}, bar.cx);
    assert.deepEqual(host.runs, [["pane.focus", { pane: shown }]], `${what}: a click in the rail`);
  }
});

test("UI: the agents part gives a pair's shown pane the keyboard as the spaces part last read herdr's layout document; before that read, the agent's own pane", async () => {
  for (const [hidden, shown] of PAIR_SIDES) {
    const what = `${hidden.join() || "neither"} hidden`;
    forget();
    partStore("agents").set("agents-open", "true");
    const host = pairAgentsHost(hidden);
    const { spaces, agents } = await parts(host, { keep: true });
    clickOf(byId(agents.render(), "ag-a1"))({}, agents.cx);
    assert.deepEqual(host.runs.at(-1), ["pane.focus", { pane: "p1" }], `${what}: not read yet`);
    tick(spaces);
    await settle();
    clickOf(byId(agents.render(), "ag-a1"))({}, agents.cx);
    assert.deepEqual(host.runs.at(-1), ["pane.focus", { pane: shown }], `${what}: a click`);
    await commandTo(host, 1, "jump_oldest_waiting");
    assert.deepEqual(host.runs.at(-1), ["pane.focus", { pane: shown }], `${what}: the jump`);
  }
});

test("UI: a pair's session in the agents list is raised while its chat or its terminal has the keyboard, as its tree row is, wide, in the rail and in the agents part", async () => {
  const rail = { id: "sidebar", size: { px: 44 } };
  const check = (host, render, what) => {
    const bg = () => lastOf(byId(render(), "ag-a1"), "bg");
    host.paneList[0].focused = false;
    host.agentList[0].focused = false;
    assert.equal(bg(), undefined, `${what}: neither`);
    host.paneList[1].focused = true;
    assert.equal(bg(), "#selected", `${what}: the chat`);
    host.paneList[1].focused = false;
    host.agentList[0].focused = true;
    assert.equal(bg(), "#selected", `${what}: the terminal`);
  };
  for (const tree of [null, rail]) {
    forget();
    memory.set("agents-open", "true");
    const host = pairAgentsHost(["p1"]);
    host.tree = tree;
    const bar = await sideBar({ host, keep: true });
    tick(bar);
    await settle();
    check(host, bar.render, tree ? "the rail" : "wide");
  }
  forget();
  partStore("agents").set("agents-open", "true");
  const host = pairAgentsHost(["p1"]);
  const { spaces, agents } = await parts(host, { keep: true });
  tick(spaces);
  await settle();
  check(host, agents.render, "the agents part");
});

test("the spaces part reads herdr's layout document again when the pairs or the focus change, every 60 s while each pair hides one of its two and nothing changes, every 1 s while one does not, never while the window is not seen; the agents part never reads it", async () => {
  const now = Date.now;
  let clock = 1000;
  Date.now = () => clock;
  try {
    const host = pairHost();
    const { cx } = await pairBar(host);
    const tick = async (ms = 250) => {
      clock += ms;
      for (const t of cx.timers.filter((t) => t.ms === 250 && !t.once)) t.fn(fakeCx());
      await settle();
    };
    assert.equal(host.docReads.length, 1, "at the start");
    await tick();
    assert.equal(host.docReads.length, 1, "nothing changed");
    host.paneList[2].focused = true;
    host.focused = () => ({ pane: "p2" });
    await tick();
    assert.equal(host.docReads.length, 2, "the focus moved");
    host.terminalList[1].labels = { "usage.provider": "claude" };
    await tick();
    assert.equal(host.docReads.length, 2, "another terminal's labels changed, no pair");
    host.paneList.push({ pane: "p8", terminal: null, mod: "campfire", tab: "t1", title: "campfire", name: null, focused: false, zoomed: false });
    host.terminalList[1].labels = { "campfire.chat": "p8" };
    await tick();
    assert.equal(host.docReads.length, 3, "a second pair");
    host.terminalList[1].labels = {};
    host.paneList.pop();
    await tick();
    assert.equal(host.docReads.length, 4, "the second pair gone");
    await tick(5000);
    assert.equal(host.docReads.length, 4, "5 s after the last read, nothing changed");
    await tick(54750);
    assert.equal(host.docReads.length, 4, "59.75 s after it");
    await tick(250);
    assert.equal(host.docReads.length, 5, "60 s after it");
    host.hidden = [];
    await tick(60000);
    assert.equal(host.docReads.length, 6);
    await tick(750);
    assert.equal(host.docReads.length, 6, "neither hidden: 0.75 s after the last read");
    await tick(250);
    assert.equal(host.docReads.length, 7, "neither hidden: 1 s after it");
    host.windowValue.visible = false;
    await tick(60000);
    assert.equal(host.docReads.length, 7, "the window not seen");
    const agents = pairHost();
    const part = await partBar("agents", agents);
    for (const t of part.cx.timers.filter((t) => t.ms === 250)) t.fn(fakeCx());
    await settle();
    assert.equal(agents.docReads.length, 0, "the agents part");
  } finally {
    Date.now = now;
  }
});

test("a layout document the side bar cannot read, or one without spaces, lists each pane of a pair as before, is said once on the console until a read works, and is read again only 5 s later, whatever changed", async () => {
  const now = Date.now;
  let clock = 1000;
  Date.now = () => clock;
  const host = pairHost();
  host.answer = { code: 1, stdout: "", stderr: "hc: cannot connect to herdr\nmore" };
  const warned = [];
  const warn = console.warn;
  console.warn = (...a) => warned.push(a.join(" "));
  try {
    const { render, cx } = await pairBar(host);
    assert.deepEqual(under(render(), "s1"), ["tab-t1", "pane-p1", "pane-p7", "pane-p2", "pane-p3"]);
    const tick = async (ms) => {
      clock += ms;
      host.focused = () => ({ pane: `p${clock}` });
      for (const t of cx.timers.filter((t) => t.ms === 250 && !t.once)) t.fn(fakeCx());
      await settle();
    };
    await tick(4750);
    assert.equal(host.docReads.length, 1, "the focus moved, 4.75 s after a failed read");
    host.answer = { code: 0, stdout: `${JSON.stringify({ jsonrpc: "2.0", id: 2, error: { message: "no such document" } })}\n`, stderr: "" };
    await tick(250);
    assert.equal(host.docReads.length, 2, "5 s after it");
    assert.deepEqual(warned, ["side-bar: cannot read herdr's layout document for the pairs: hc: cannot connect to herdr"]);
    host.answer = null;
    await tick(5000);
    assert.deepEqual(under(render(), "s1"), ["tab-t1", "pane-p7", "pane-p2", "pane-p3"], "read again");
    for (const [what, answer, said] of [
      ["not json", { code: 0, stdout: "not json\n", stderr: "" }, "hc connect exited with 0"],
      ["a document without spaces", answered({ tabs: [] }), "it has no spaces"],
    ]) {
      host.answer = answer;
      await tick(250);
      assert.deepEqual(warned.slice(1), [`side-bar: cannot read herdr's layout document for the pairs: ${said}`], `${what}: said again after a read that worked`);
      assert.deepEqual(under(render(), "s1"), ["tab-t1", "pane-p1", "pane-p7", "pane-p2", "pane-p3"], what);
      const reads = host.docReads.length;
      await tick(1000);
      assert.equal(host.docReads.length, reads, `${what}: not 1 s later, though neither pane is known hidden`);
      host.answer = null;
      await tick(4000);
      assert.equal(host.docReads.length, reads + 1, `${what}: 5 s later`);
      warned.splice(1);
    }
  } finally {
    console.warn = warn;
    Date.now = now;
  }
});
