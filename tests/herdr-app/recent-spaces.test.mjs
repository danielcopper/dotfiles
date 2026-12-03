// Tests for the recent-spaces popup (mods/recent-spaces/); README, "herdr
// app", says what they cover and how to run them.

import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import process from "node:process";
import { setImmediate } from "node:timers";
import { fileURLToPath, pathToFileURL } from "node:url";
import { element, installHerdr, markedCopy, sized } from "./herdr-stub.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const modsDir = resolve(here, "../../herdr-app/.config/herdr-app/mods");
const popupPath = process.env.RECENT_SPACES_MAIN ? resolve(process.env.RECENT_SPACES_MAIN) : join(modsDir, "recent-spaces/main.js");
const realHome = process.env.HOME;
installHerdr("__recentHost");

// mise run herdr-recent-spaces-test sets RECENT_SPACES_TEST_PERMISSION; then
// node must run under its permission model, and this test fails rather than
// skips.
const underTask = Boolean(process.env.RECENT_SPACES_TEST_PERMISSION);
test("under mise run herdr-recent-spaces-test reads stay in the repo and nothing is written", { skip: !underTask && !process.permission && "node runs without --permission" }, () => {
  assert.ok(process.permission, "RECENT_SPACES_TEST_PERMISSION is set but node runs without --permission");
  assert.equal(process.permission.has("fs.read", join(realHome, ".bashrc")), false);
  assert.equal(process.permission.has("fs.write", realHome), false);
  assert.equal(process.permission.has("fs.write", modsDir), false);
  assert.equal(process.permission.has("fs.read", popupPath), true);
});

const COLORS = ["chrome", "popover", "border", "muted", "foreground", "hover", "selected", "raised", "dim", "input", "accent", "working", "blocked", "done", "idle", "unknown", "ansi1", "ansi2", "ansi3", "ansi4", "ansi5", "ansi6"];
const THEME = Object.fromEntries(COLORS.map((c) => [c, `#${c}`]));
const prog = (key, name, agent = false) => ({ key, name, icon: `icons/${key}.svg`, tint: !agent, agent, shell: key === "shell" });
const CLAUDE = prog("claude", "Claude Code", true);
const NVIM = prog("nvim", "Neovim");

const tab = (id, index, name, extra = {}) => ({ id, index, name, named: !/^\d+$/.test(name), active: false, status: null, panes: 1, ...extra });
const space = (id, index, name, folder, status, tabs, extra = {}) => ({ id, index, name, named: false, folder, machine: null, branch: null, active: false, status, tabs, ...extra });

// homelab (s1) is shown. dotfiles (s2) has the tab "tests" visited last;
// romm-tender (s3) was never visited; emu-atlas (s4) was last on a tab now
// closed; a space on the machine vps (s5).
function world() {
  return {
    spaces: [
      space("s1", 1, "homelab", "/home/u/Repos/homelab", "working", [tab("t1", 1, "1", { active: true })], { active: true }),
      space("s2", 2, "dotfiles", "/home/u/dotfiles", "idle", [tab("t2", 1, "1", { active: true }), tab("t3", 2, "tests")]),
      space("s3", 3, "romm-tender", "/home/u/Repos/romm-tender", "done", [tab("t4", 1, "1", { active: true })]),
      space("s4", 4, "emu-atlas", "/home/u/Repos/emu-atlas", "blocked", [tab("t5", 1, "1"), tab("t6", 2, "2", { active: true })]),
      space("s5", 5, "api", "/srv/api", null, [tab("t7", 1, "1", { active: true })], { machine: "vps" }),
    ],
    panes: [
      { pane: "p1", terminal: "a1", tab: "t1", cwd: "/home/u/Repos/homelab", program: CLAUDE },
      { pane: "p2", terminal: "a2", tab: "t2", cwd: "/home/u", program: NVIM },
      { pane: "p3", terminal: "a3", tab: "t3", cwd: "/home/u/dotfiles/tests", program: NVIM },
      { pane: "p4", terminal: "a4", tab: "t4", cwd: null, program: CLAUDE },
      { pane: "p6", terminal: "a6", tab: "t6", cwd: "/home/u/Repos/emu-atlas", program: CLAUDE },
      { pane: "p7", terminal: "vps/a7", tab: "t7", cwd: "/srv/api/src", program: NVIM },
    ],
    visited: [
      { space: "s1", tab: "t1", pane: "p1" },
      { space: "s2", tab: "t3", pane: "p3" },
      { space: "s4", tab: "t9", pane: "p9" },
      { space: "gone", tab: "t8", pane: "p8" },
    ],
  };
}

const HISTORY_LAYOUT = { id: "root", type: "column", children: [{ id: "tab", type: "block", content: { tab: "active" } }, { id: "focus-history", type: "block", content: { mod: "focus-history" }, size: { px: 0 } }] };

function fakeHost({ layout = HISTORY_LAYOUT, checking = false } = {}) {
  const w = world();
  const shared = new Map([["focus.jumps", { steps: [], at: -1, spaces: w.visited }], ["space.colors", { s1: "ansi3", s2: "ansi6", s3: "#123456", s4: "ansi5" }]]);
  const host = {
    runs: [],
    notes: [],
    closed: [],
    spaceList: w.spaces,
    paneList: w.panes,
    spaces: () => host.spaceList,
    panes: () => host.paneList,
    shared: (key) => shared.get(key) ?? null,
    setShared: (key, value) => shared.set(key, value),
    run: (name, args) => host.runs.push([name, args]),
    notify: (n) => host.notes.push(n),
    props: () => ({ overlay: "popup-1" }),
    closeOverlay: (id) => host.closed.push(id),
    theme: () => THEME,
    layout: () => layout,
    home: () => "/home/u",
    checking: () => checking,
    "ScrollHandle.new": () => ({ scrolled: [], scroll_to_item(i) {
      this.scrolled.push(i);
    } }),
    div: () => element("div"),
    h_flex: () => element("h_flex"),
    v_flex: () => element("v_flex"),
    svg: (path) => element("svg").path(path),
  };
  return host;
}

function fakeCx() {
  const cx = { notified: 0, stopped: 0 };
  return Object.assign(cx, {
    focus_handle: () => ({ focus() {} }),
    notify: () => cx.notified++,
    stop_propagation: () => cx.stopped++,
  });
}

let imports = 0;
const fresh = async (path) => import(`${pathToFileURL(path).href}?start=${++imports}`);
const popupModule = await fresh(popupPath);

function openPopup(options) {
  const host = fakeHost(options);
  globalThis.__recentHost = host;
  const popup = new popupModule.default();
  const cx = fakeCx();
  popup.init({}, cx);
  return { host, popup, cx, render: () => sized(popup.render(cx)) };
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
const texts = (el) => (typeof el === "string" ? [el] : el.kids.flatMap(texts));
const all = (el, pick) => (typeof el === "string" ? [] : [...(pick(el) ? [el] : []), ...el.kids.flatMap((k) => all(k, pick))]);
const rowsOf = (root) => byId(root, "recent-list").kids;
const PLAIN = { shift: false, control: false, alt: false, platform: false, function: false };
const key = (k, modifiers = PLAIN) => ({ key: k, keystroke: k, key_char: k.length === 1 ? k : undefined, modifiers });
const press = (root, event, cx) => root.calls.find((c) => c[0] === "on_key_down")[1](event, cx);

test("the rows are the open spaces visited last first, then the others in herdr's space order, and the shown space last, dimmed, as current and without a digit", () => {
  const { render } = openPopup();
  const rows = rowsOf(render());
  assert.deepEqual(rows.map((r) => r.with.id[0]), ["recent-s2", "recent-s4", "recent-s3", "recent-s5", "recent-s1"]);
  assert.deepEqual(rows.map((r) => r.kids[0].kids[0]), ["1", "2", "3", "4", ""]);
  const current = rows.at(-1);
  assert.ok(texts(current).includes("current"));
  assert.equal(current.kids[1].with.opacity?.[0], 0.5);
  assert.equal(current.kids[2].with.text_color[0], "#dim");
  assert.equal(rows[0].kids[2].with.text_color[0], "#foreground");
  assert.ok(!texts(rows[0]).includes("current"));
});

test("a row names the space, its folder under ~ (in full on another machine) and the tab a pick lands on: the one visited last, else the tab its space shows, an unnamed tab by its pane's program", () => {
  const { render } = openPopup();
  const byRow = Object.fromEntries(rowsOf(render()).map((r) => [r.with.id[0], texts(r)]));
  assert.deepEqual(byRow["recent-s2"], ["1", "D", "dotfiles", "~", "tests", "2"]);
  assert.deepEqual(byRow["recent-s4"], ["2", "E", "emu-atlas", "~/Repos/emu-atlas", "Claude Code", "2", "!"]);
  assert.deepEqual(byRow["recent-s3"], ["3", "R", "romm-tender", "~/Repos/romm-tender", "Claude Code", "1"]);
  assert.deepEqual(byRow["recent-s5"], ["4", "A", "api", "/srv/api/src", "Neovim", "1"]);
  assert.deepEqual(byRow["recent-s1"], ["", "H", "homelab", "~/Repos/homelab", "current"]);
  const layers = all(rowsOf(render())[0], (e) => e.kind === "svg" && e.with.path[0] === "mods/workspace-chrome/layers.svg");
  assert.equal(layers.length, 1);
});

test("it opens with the space visited last selected, and Enter goes there through focus-history: the space, the tab visited last and its pane", () => {
  const { host, cx, render } = openPopup();
  const root = render();
  assert.equal(rowsOf(root)[0].with.bg?.[0], "#selected");
  assert.equal(rowsOf(root).filter((r) => r.with.bg).length, 1);
  press(root, key("enter"), cx);
  assert.deepEqual(host.closed, ["popup-1"]);
  assert.deepEqual(host.shared("focus.go"), { space: "s2", tab: "t3", pane: "p3" });
  assert.deepEqual(host.runs, [["focus-history.go", undefined]]);
});

test("a row names an unnamed agent tab by its agent's title, as the tab bar does", () => {
  const { host, render } = openPopup();
  host.paneList = host.paneList.map((p) => (p.pane === "p6" ? { ...p, title: "✳ Fix the build" } : p));
  const row = rowsOf(render()).find((r) => r.with.id[0] === "recent-s4");
  assert.deepEqual(texts(row), ["2", "E", "emu-atlas", "~/Repos/emu-atlas", "Fix the build", "2", "!"]);
});

test("the digits go from 1 to 9: the tenth row and those after it have none", () => {
  const { host, render } = openPopup();
  const more = Array.from({ length: 6 }, (_, i) => space(`m${i}`, i + 6, `m${i}`, "/tmp", null, [tab(`mt${i}`, 1, "1", { active: true })]));
  host.spaceList = [...host.spaceList, ...more];
  const digits = rowsOf(render()).map((r) => r.kids[0].kids[0]);
  assert.deepEqual(digits, ["1", "2", "3", "4", "5", "6", "7", "8", "9", "", ""]);
});

test("a click on a row goes to its space; a row lights up under the mouse unless it is the selected one, and the shown space's row takes no click", () => {
  const { host, render } = openPopup();
  const rows = rowsOf(render());
  assert.deepEqual(rows.map((r) => [Boolean(r.with.on_click), Boolean(r.with.cursor_pointer), Boolean(r.with.hover)]), [
    [true, true, false],
    [true, true, true],
    [true, true, true],
    [true, true, true],
    [false, false, false],
  ]);
  const lit = element("div");
  rows[1].with.hover[0](lit);
  assert.deepEqual(lit.with.bg, ["#hover"]);
  rows[2].with.on_click[0]({}, fakeCx());
  assert.deepEqual(host.shared("focus.go"), { space: "s3", tab: "t4", pane: null });
  assert.deepEqual(host.runs, [["focus-history.go", undefined]]);
  assert.deepEqual(host.closed, ["popup-1"]);
});

test("a pick whose tab visited last is closed goes to the tab its space shows, with no pane", () => {
  const { host, cx, render } = openPopup();
  press(render(), key("2"), cx);
  assert.deepEqual(host.shared("focus.go"), { space: "s4", tab: "t6", pane: null });
  assert.deepEqual(host.runs, [["focus-history.go", undefined]]);
});

test("↓ and j, ↑ and k move the selection, held at the first and the last row, and keep it in view", () => {
  const { popup, cx, render } = openPopup();
  const selected = () => rowsOf(render()).findIndex((r) => r.with.bg);
  for (const [k, want] of [["down", 1], ["j", 2], ["j", 3], ["down", 4], ["j", 4], ["up", 3], ["k", 2], ["k", 1], ["up", 0], ["k", 0]]) {
    press(render(), key(k), cx);
    assert.equal(selected(), want, k);
  }
  assert.deepEqual(popup.scroll.scrolled, [1, 2, 3, 4, 4, 3, 2, 1, 0, 0]);
});

test("Enter on the shown space and Esc close the popup and go nowhere", () => {
  for (const keys of [["down", "down", "down", "down", "enter"], ["escape"]]) {
    const { host, cx, render } = openPopup();
    for (const k of keys) press(render(), key(k), cx);
    assert.deepEqual(host.closed, ["popup-1"], keys.join(" "));
    assert.deepEqual(host.runs, [], keys.join(" "));
    assert.equal(host.shared("focus.go"), null, keys.join(" "));
  }
});

test("a digit goes to the space of its row; a digit past the rows, another key and a key with ctrl or alt do nothing", () => {
  const { host, cx, render } = openPopup();
  for (const event of [key("5"), key("9"), key("x"), key("j", { ...PLAIN, control: true }), key("enter", { ...PLAIN, alt: true })]) press(render(), event, cx);
  assert.deepEqual([host.closed, host.runs], [[], []]);
  assert.equal(rowsOf(render()).findIndex((r) => r.with.bg), 0);
  press(render(), key("4"), cx);
  assert.deepEqual(host.shared("focus.go"), { space: "s5", tab: "t7", pane: null });
  assert.deepEqual(host.closed, ["popup-1"]);
});

test("in a layout without a focus-history block it says focus history is not recording here and closes; under herdr-app check it does neither", () => {
  const layout = { id: "root", type: "column", children: [{ id: "tab", type: "block", content: { tab: "active" } }] };
  const { host } = openPopup({ layout });
  assert.deepEqual(host.notes.map((n) => [n.title, n.body, n.level]), [["Focus history is not recording here", "This layout has no focus-history block; the personal layout has one", "info"]]);
  assert.deepEqual(host.closed, ["popup-1"]);
  const checked = openPopup({ layout, checking: true });
  assert.deepEqual([checked.host.notes, checked.host.closed], [[], []]);
  checked.render();
});

test("the list's scroll area has a definite height: a row's 30 px per row, at most 12 rows", () => {
  const { host, render } = openPopup();
  assert.deepEqual(byId(render(), "recent-list").with.h, [5 * 30]);
  const many = Array.from({ length: 20 }, (_, i) => space(`m${i}`, i + 6, `m${i}`, "/tmp", null, [tab(`mt${i}`, 1, "1", { active: true })]));
  host.spaceList = [...host.spaceList, ...many];
  assert.deepEqual(byId(render(), "recent-list").with.h, [12 * 30]);
});

test("the header says Recent spaces and its keys", () => {
  const { render } = openPopup();
  assert.deepEqual(texts(render()).slice(0, 2), ["Recent spaces", "↑↓ · Enter · 1-9 space · Esc"]);
});

// ---- The side bar's avatar and agent mark ----

// What a drawn element is, its builder calls in any order.
const drawn = (el) => (typeof el === "string" ? el : { kind: el.kind, calls: el.calls.map((c) => JSON.stringify(c)).sort(), kids: el.kids.map(drawn) });

const NAMES = ["homelab", "❤️ deploy", "👩‍💻 dev", "🇩🇪 de", "1abc", "#️⃣ tag", "©x", "émile", "🖥 server", "\u{1F3F4}\u{E0067}\u{E0062}\u{E0073}\u{E0063}\u{E0074}\u{E007F} scot"];
const STATUSES = ["working", "blocked", "done", "idle", null];

test("each row draws its space's avatar (colour and initial) and agent mark as the side bar draws them", async () => {
  const host = fakeHost();
  host.spaceList = NAMES.map((name, i) => space(`s${i}`, i + 1, name, `/home/u/${i}`, STATUSES[i % STATUSES.length], [tab(`t${i}`, 1, "1", { active: true })], { active: i === 0 }));
  host.paneList = [];
  host.setShared("space.colors", { s1: "#123456", s2: "ansi1", s3: "ansi9" });
  Object.assign(host, {
    machines: () => [],
    agents: () => [],
    terminals: () => [],
    focused: () => null,
    setAgentOrder: () => null,
    readTextFile: async () => null,
    writeTextFile: async () => null,
    exec: async () => ({ code: 1, stdout: "", stderr: "not a git repository" }),
    hc: async () => ({ code: 1, stdout: "", stderr: "" }),
    watchFolder: () => Object.assign(new Promise(() => {}), { cancel() {} }),
    appHome: () => "/fake-home",
    settings: () => ({}),
    window: () => ({ active: false, platform: "linux", visible: true }),
    openOverlay: () => "overlay",
    nextCommand: () => new Promise(() => {}),
    image: (path) => element("image").path(path),
    props: () => ({}),
  });
  globalThis.__recentHost = host;
  const Side = (await fresh(join(modsDir, "side-bar/main.js"))).default;
  const side = new Side();
  const sideCx = Object.assign(fakeCx(), { timer: { every() {}, after() {} } });
  sideCx.spawn = (fn) => Promise.resolve().then(() => fn(sideCx));
  side.init({}, sideCx);
  for (let i = 0; i < 30; i++) await new Promise((r) => setImmediate(r));
  const sideRoot = side.render(sideCx);
  host.props = () => ({ overlay: "popup-1" });
  const popup = new popupModule.default();
  popup.init({}, fakeCx());
  const rows = rowsOf(sized(popup.render(fakeCx())));
  for (const s of host.spaceList) {
    const sideRow = byId(sideRoot, `space-${s.id}`);
    const sideAvatar = all(sideRow, (e) => e.with.size?.[0] === 18 && e.with.rounded?.[0] === 5);
    const sideMark = all(sideRow, (e) => e.with.w?.[0] === 14 && e.with.justify_center);
    assert.equal(sideAvatar.length, 1, s.name);
    assert.equal(sideMark.length, 1, s.name);
    const row = rows.find((r) => r.with.id[0] === `recent-${s.id}`);
    const avatar = drawn(row.kids[1]);
    if (s.active) avatar.calls = avatar.calls.filter((c) => c !== JSON.stringify(["opacity", 0.5]));
    assert.deepEqual(avatar, drawn(sideAvatar[0]), s.name);
    assert.deepEqual(drawn(row.kids.at(-1)), drawn(sideMark[0]), `${s.name}: ${s.status}`);
  }
});

// ---- The copies of the leader's recording block and of the side bar's and tab bar's lines ----

test("the leader and the popup hold the same recording block", () => {
  const recording = markedCopy(join(modsDir, "leader/main.js"), "recording");
  assert.ok(recording?.includes("function recording(root) {"), "the leader has the recording block");
  assert.equal(markedCopy(popupPath, "recording"), recording);
});

// Lines compared trimmed, comments left out. Each run of the copy's lines
// between blank lines and the heads and ends of its own functions is a run
// of the original's; in its own function, a line that returns what the
// original computes in a longer line is found there as that expression.
test("the popup's spaces and tabs blocks hold lines of the side bar and the tab bar word for word", () => {
  for (const [block, mod, own, needs] of [
    ["spaces", "side-bar", ["function avatar(w, t) {"], ["function place(s, ps) {", "const MARK = {", "const EMOJI = ", "function spaceAvatar(name) {", "const fill = ", "h_flex().size(18)"]],
    ["tabs", "tab-bar", ["function tabLabel(c) {"], ["const clean = ", "function label(tab, lead) {", "const lead = panes()"]],
  ]) {
    const source = readFileSync(join(modsDir, mod, "main.js"), "utf8");
    const original = `\n${source.split("\n").map((l) => l.trim()).filter((l) => l && !l.startsWith("//")).join("\n")}\n`;
    const copy = markedCopy(popupPath, block);
    for (const need of needs) assert.ok(copy?.includes(need), `${block}: ${need}`);
    let run = [];
    let inOwn = false;
    const end = () => {
      if (run.length) assert.ok(original.includes(`\n${run.join("\n")}\n`), `${block}: ${run.join(" / ")}`);
      run = [];
    };
    for (const line of copy.split("\n").map((l) => l.trim()).filter((l) => !l.startsWith("//"))) {
      const returned = inOwn && line.match(/^return (.*);$/)?.[1];
      if (!line) end();
      else if (own.includes(line) || (inOwn && line === "}")) {
        end();
        inOwn = line !== "}";
      } else if (returned && !original.includes(`\n${line}\n`)) {
        end();
        assert.ok(source.includes(returned), `${block}: ${line}`);
      } else run.push(line);
    }
    end();
    assert.equal(inOwn, false, `${block}: an own function without its end`);
  }
});
