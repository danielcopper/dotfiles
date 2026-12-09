// Workspace spaces: stable colored avatars, worktrees under their checkout,
// grouped by machine when more than one is known. After a space's name, the repo
// its first terminal is in now, only where unusual: branch, ahead/behind. Under it its tabs and panes, the agents list at the bottom. Click to
// switch, right-click for its menu, drag to reorder.

import { View, div, svg, image } from "gpui-kit";
import { v_flex, h_flex, ScrollHandle } from "gpui-base";
import { spaces, machines, panes, run, openOverlay, exec, hc, theme, shared, setShared, watchFolder, window, layout, notify, readTextFile, appHome, checking, settings, home, agents, terminals, focused, setAgentOrder, closeOverlay, props, nextCommand, layoutOptions } from "herdr";

function find(node, id) {
  if (node?.id === id) return node;
  for (const child of node?.children ?? []) {
    const found = find(child, id);
    if (found) return found;
  }
  return null;
}

// The sidebar's rail goes by its width, not a flag: dragging its edge narrows it too.
const narrow = () => (find(layout(), "sidebar")?.size?.px ?? Infinity) < 160;

// Where a space is now: its first terminal's live folder, else where it was made.
// `ps`: panes(), read once by the caller (each read copies every pane).
function place(s, ps) {
  const tabs = new Set((s.tabs ?? []).map((c) => c.id));
  return ps.find((p) => tabs.has(p.tab) && p.cwd)?.cwd || s.folder;
}
const rowHeight = ({ tree }) => (tree ? 28 : 30);
const RAIL_CELL = 32;
// A space's name and its git tail never shrink below this, so a short one ("api")
// stays readable instead of turning into an ellipsis next to a long branch.
const SIDE_MIN = 48;
const railCell = (el) => h_flex().flex_none().justify_center().child(el);
const where = (s, ps) => JSON.stringify([s.machine ?? null, place(s, ps)]);
const base = (path) => path.replace(/\/+$/, "").split("/").pop();
// A repo's name from its git folder: the folder holding .git, a bare repo's own
// name, or the folder holding a hidden bare repo (<project>/.bare).
const repoName = (common) => {
  if (common.endsWith("/.git")) return base(common.slice(0, -5));
  const own = base(common);
  return own === ".bare" ? base(common.slice(0, -own.length - 1)) : own.replace(/\.git$/, "");
};
// Changes made outside Herdr (an editor's save, a commit in another app): looked
// for this often, in repos the list shows, while the window is in front.
const FALLBACK = 60000;
// Places looked at together (two git runs each). All at once, a few hundred spaces
// run out of the app's open files (256 when started from the Dock on macOS) or
// past a machine core's 16 running execs, and those spaces wait for FALLBACK.
const AT_ONCE = 6;

// Both runs, finished: a place isn't done while one of its runs still holds a slot.
async function both(a, b) {
  const done = await Promise.allSettled([a, b]);
  const failed = done.find((d) => d.status === "rejected");
  if (failed) throw failed.reason;
  return done.map((d) => d.value);
}

// Keep the whole leading emoji in the avatar (same rule in spaces and picker).
// Newer pictographs such as 🖥 may be drawn as emoji without VS16. A trailing
// selector, modifier or joiner can signal that we matched only part of a glyph.
const EMOJI = /^(?:[#*0-9]\uFE0F?\u20E3|\p{Regional_Indicator}{2}|(?:\p{Emoji_Presentation}|(?=[\u{1F000}-\u{1FFFF}])\p{Extended_Pictographic}|\p{Extended_Pictographic}(?=\uFE0F)|\p{Emoji_Modifier_Base}(?=\p{Emoji_Modifier}))\uFE0F?[\p{Emoji_Modifier}\u{E0020}-\u{E007F}]*(?:\u200D\p{Extended_Pictographic}\uFE0F?\p{Emoji_Modifier}?)*)(?![\p{Grapheme_Extend}\p{Emoji_Modifier}\u200D])/u;

// A space speaks up only when something in it needs you.
export function glyph(status) {
  return status === "blocked" || status === "done" ? "●" : "·";
}

export function tone(t, status) {
  return t[status] ?? t.unknown;
}

// ---- sheet: side-bar/main.js alone, lines of herdr's sheet-side mod (mods/upstream/sheet-side/spaces.js and agents.js) ----
export const PALETTE = [
  ["ansi6", "Cyan"], ["ansi3", "Yellow"], ["ansi4", "Blue"],
  ["ansi5", "Magenta"], ["ansi2", "Green"], ["ansi1", "Red"],
];
export const DEFAULT_COLOR = PALETTE[0][0];
// A colored square with the space's first letter, or its leading emoji. Theme colors can be
// too pale under a letter, so color names map to one strong color per hue, light and dark alike.
const STRONG = { ansi6: "#1b8a7e", ansi3: "#c8653a", ansi4: "#3f74d9", ansi5: "#7461e0", ansi2: "#2f8f55", ansi1: "#c24f84" };
const lettersOn = () => layoutOptions().space_marks === "letter";
// The color a space shows.
export const markFill = (t, color) => lettersOn() && STRONG[color ?? DEFAULT_COLOR] || colorFill(t, color);
const luminance = hex => {
  const [r, g, b] = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255)
    .map(c => c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const letterMark = (name, fill, size, text) => h_flex().size(size).flex_none().rounded(5).bg(fill)
  .items_center().justify_center().text_size(text).font_bold()
  // White on the strong colors; on a custom color, whichever of white or near-black reads better.
  .text_color(/^#[0-9a-f]{6}$/i.test(fill) && !Object.values(STRONG).includes(fill) && luminance(fill) > 0.18 ? "#1b1b1b" : "#ffffff")
  .child(EMOJI.exec(name)?.[0] ?? ([...name][0]?.toUpperCase() ?? "?"));

const colorFill = (t, color) => typeof color === "string" && /^#[0-9a-f]{6}$/i.test(color)
  ? color : t[color ?? DEFAULT_COLOR] ?? t[DEFAULT_COLOR];

// Agent address -> helpers folded (true) or shown (false), as the person last chose. Read fresh
// each time: several copies of this mod share the store, and none may write over another's click.
function helperChoices() {
  try {
    const value = JSON.parse(localStorage.getItem("helpers.folded") ?? "{}");
    return value && typeof value === "object" && !Array.isArray(value) ? value : {};
  } catch { return {}; }
}
const saveHelperChoices = choices => localStorage.setItem("helpers.folded", JSON.stringify(choices));
// ---- end sheet ----

// ---- sidebar: the same in side-bar/main.js, tab-bar/main.js and leader/main.js, herdr's sheet-side sidebar.js (mods/upstream/sheet-side) ----
// Its lines without its import and `export`, in a scope of their own:
// tab-bar and leader have a findNode of their own.
const { DEFAULT_SIDEBAR_WIDTH, expanded, railWidth, sidebarMode, sidebarWidthKey, resizeSidebar, rememberWidth, toggleSidebar, hideSidebar, showSidebar } = (() => {
  const SIDEBAR = { id: "sidebar" };
  const DEFAULT_SIDEBAR_WIDTH = 268;
  const expanded = width => typeof width === "number" && width >= 160;
  const railWidth = () => window()?.platform === "macos" ? 76 : 44;
  const sidebarMode = () => layoutOptions().sidebar_button === "hide" ? "hide" : "rail";
  const sidebarWidthKey = (name = shared("layout")) => JSON.stringify(["sidebar.width", name]);
  const resizeSidebar = px => run("layout.resize", { ...SIDEBAR, px });
  // A hidden sidebar leaves the sheet at the window's edge, so a margin takes its place.
  // Both changes go out together: one resize for the terminals, not two.
  const MARGIN = { id: "sheet-left-margin" };
  const hideSidebar = () => { run("layout.hide", SIDEBAR); run("layout.show", MARGIN); };
  const showSidebar = () => { run("layout.show", SIDEBAR); run("layout.hide", MARGIN); };

  function rememberWidth(root, sidebar) {
    if (!sidebar || (!sidebar.hidden && expanded(sidebar.size?.px))) return;
    const key = sidebarWidthKey();
    if (expanded(shared(key))) return;
    const source = root?.cloned_from?.name;
    const inherited = [
      sidebar.size?.px,
      source ? shared(sidebarWidthKey(source)) : null,
      shared("sidebar.width"),
    ].find(expanded);
    if (inherited !== undefined) setShared(key, inherited);
  }

  function findNode(node, id) {
    if (node?.id === id) return node;
    for (const child of node?.children ?? []) {
      const found = findNode(child, id);
      if (found) return found;
    }
    return null;
  }

  function toggleSidebar() {
    const root = layout();
    const sidebar = findNode(root, SIDEBAR.id);
    if (!sidebar) return;
    const width = sidebar.size?.px ?? DEFAULT_SIDEBAR_WIDTH;
    if (sidebar.hidden || !expanded(width)) {
      rememberWidth(root, sidebar);
      const remembered = shared(sidebarWidthKey());
      resizeSidebar(expanded(width) ? width : expanded(remembered) ? remembered : DEFAULT_SIDEBAR_WIDTH);
      if (sidebar.hidden) showSidebar();
      return;
    }
    setShared(sidebarWidthKey(), width);
    if (sidebarMode() === "hide") hideSidebar();
    else resizeSidebar(railWidth());
  }
  return { DEFAULT_SIDEBAR_WIDTH, expanded, railWidth, sidebarMode, sidebarWidthKey, resizeSidebar, rememberWidth, toggleSidebar, hideSidebar, showSidebar };
})();
// ---- end sidebar ----

// ---- compare: the same in tab-bar/main.js, side-bar/main.js, status-bar/main.js, upstream-watch/main.js and pane-header/main.js ----
// herdr's file as it was when copied (its base) beside what was made from
// it: says when herdr's file is no longer that base; README, "herdr app",
// says how to port.

// Module code runs once per source version, shared by every copy.
const compared = new Set();

function compareAtStart(cx, what) {
  if (compared.has(what.base) || checking()) return;
  compared.add(what.base);
  cx.spawn(() => compareWithHerdr(what));
}

// FNV-1a: herdr's file has no version of its own, so its text stands for one.
function digest(text) {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193) >>> 0;
  return h.toString(16).padStart(8, "0");
}

// `shipped`: herdr's file, `base`: the base kept of it, both relative to
// appHome(); `name` calls herdr's file in the notices, `ours` what was made
// from it, `by` the mod in the log. Paths shown are relative to herdr's top
// folder (mods/, layouts/), a base inside `ours` to `ours`. `say` gets each
// notice with what it is about ("herdr" or "base") and that one's version.
// It returns whether both files were read.
async function compareWithHerdr({ by, name, shipped, base, ours, say = (notice) => notify(notice) }) {
  const top = `${shipped.split("/")[0]}/`;
  const shown = (path) => (path.startsWith(top) ? path.slice(top.length) : path);
  const read = async (path) => {
    try {
      return await readTextFile(`${appHome()}/${path}`);
    } catch (e) {
      console.warn(`${by}: cannot compare with herdr's ${name}: ${shown(path)}: ${e?.message ?? e}`);
      return undefined;
    }
  };
  const [now, kept] = await Promise.all([read(shipped), read(base)]);
  const where = `${top}${shown(shipped).split("/")[0]}`;
  const without = base.startsWith(`${ours}/`) ? base.slice(ours.length + 1) : shown(base);
  if (now === null) say({ title: `herdr has no ${name} at ${where} any more`, body: `Check the copy (${ours}): README, "herdr app".`, level: "warning" }, "herdr", "gone");
  if (kept === null) say({ title: `The copy of herdr's ${name} (${ours}) has lost its base`, body: `Without ${without} it cannot compare itself with herdr's ${name}: README, "herdr app".`, level: "warning" }, "base", "missing");
  if (typeof now === "string" && typeof kept === "string" && now !== kept) {
    say({ title: `herdr changed its ${name}`, body: `Port the change to the copy (${ours}): README, "herdr app".`, level: "warning" }, "herdr", digest(now));
  }
  return typeof now === "string" && typeof kept === "string";
}
// ---- end compare ----

// ---- usage: the same in side-bar/main.js and status-bar/main.js ----
// What a terminal's usage.* labels say: its provider, model, context,
// compactions, worktree and limits. README, "herdr app", holds the label
// contract.

const whole = (v) => (/^\d+$/.test(v ?? "") ? Number(v) : null);

export function readUsage(labels) {
  const at = (key) => labels?.[key] || null;
  const provider = at("usage.provider");
  if (!provider) return null;
  const percent = whole(at("usage.context.percent"));
  const limits = (at("usage.limits") ?? "").split(",").filter(Boolean).map((id) => {
    const of = (key) => at(`usage.limit.${id}.${key}`);
    return {
      id, name: of("name") ?? id, kind: of("kind") === "amount" ? "amount" : "percent", percent: whole(of("percent")), resetsAt: whole(of("resets_at")),
      window: whole(of("window")), scope: of("scope"), severity: of("severity"), amount: of("amount"),
    };
  });
  const compactions = whole(at("usage.compactions"));
  return {
    provider,
    model: at("usage.model"),
    context: percent === null ? null : { percent, tokens: whole(at("usage.context.tokens")), size: whole(at("usage.context.size")), guessed: at("usage.context.guessed") === "1" },
    compactions: compactions ? { count: compactions, trigger: at("usage.compaction.trigger"), pre: whole(at("usage.compaction.pre")), post: whole(at("usage.compaction.post")) } : null,
    worktree: at("usage.worktree"),
    at: whole(at("usage.at")) ?? 0,
    limits,
    limitsAt: whole(at("usage.limits.at")),
    extra: at("usage.extra"),
  };
}

export const usageLevel = (percent) => (percent >= 80 ? "blocked" : percent >= 50 ? "working" : "done");

export const tokenCount = (n) => (n >= 1e6 ? `${Math.round(n / 1e5) / 10}m` : `${Math.round(n / 1000)}k`);

export function usageByTerminal() {
  return new Map(terminals().filter((t) => t.program?.agent).map((t) => [t.address, readUsage(t.labels)]).filter(([, u]) => u));
}
// ---- end usage ----

// ---- read: the same in side-bar/main.js, status-bar/main.js and file-popup/main.js ----
// The folder may be a repo you do not trust: README, "herdr app", says what
// these rule out.
const READ = ["--no-optional-locks", "--no-lazy-fetch", "-c", "core.fsmonitor=false", "-c", "core.untrackedCache=false", "-c", "safe.bareRepository=explicit"];
// ---- end read ----

// ---- pair: the same in side-bar/main.js and pane-header/main.js ----
// A terminal and its chat: README, "herdr app".
const CHAT_LABEL = "campfire.chat";

function pairsIn(terms, ps) {
  return terms.flatMap((k) => {
    const chat = k.labels?.[CHAT_LABEL];
    const terminal = ps.find((p) => p.terminal === k.address);
    return typeof chat === "string" && terminal && chat !== terminal.pane && ps.some((p) => p.pane === chat) ? [{ terminal: terminal.pane, chat }] : [];
  });
}
// ---- end pair ----

// ---- tree: side-bar/main.js alone ----
// Under a space's row its tabs and panes; README, "herdr app", says what
// the rows show.

const OPEN_KEY = "spaces-open";
const MACHINES_FOLDED = "machines.folded";

function startTree(view) {
  view.gitSaid = new Set();
  loadFolds(view);
  view.layoutHidden = new Set();
  view.layoutRead = false;
  view.pairsSeen = [];
}

// Which pane of a pair is hidden only herdr's layout document says.
const LAYOUT_DOC = "herdr-app";
const PAIRS_SETTLED_MS = 60000;
const PAIRS_UNSETTLED_MS = 1000;
const LAYOUT_RETRY_MS = 5000;
const HELLO = JSON.stringify({ jsonrpc: "2.0", id: 1, method: "hello", params: { generation: 1 } });
// hc connect takes its requests on stdin, which exec does not give a program.
const PIPED = String.raw`printf "%s\n%s\n" "$1" "$2" | hc connect`;

function hiddenOf(pair, hidden) {
  if (hidden.has(pair.terminal) === hidden.has(pair.chat)) return null;
  return hidden.has(pair.terminal) ? pair.terminal : pair.chat;
}

// Neither hidden: a pair in a tab never shown, whose campfire copy has not run yet; campfire shows the chat by default.
function leftOut(view, pair) {
  const neither = !view.layoutHidden.has(pair.terminal) && !view.layoutHidden.has(pair.chat);
  return neither && view.layoutRead ? pair.terminal : hiddenOf(pair, view.layoutHidden);
}

function hiddenNodes(doc) {
  const hidden = new Set();
  const walk = (node) => {
    if (node?.hidden && !node.children) hidden.add(node.id);
    for (const child of node?.children ?? []) walk(child);
  };
  for (const space of doc?.spaces ?? []) for (const tab of space.tabs ?? []) walk(tab.root);
  return hidden;
}

async function readLayoutDoc() {
  const request = JSON.stringify({ jsonrpc: "2.0", id: 2, method: "doc.get", params: { name: LAYOUT_DOC } });
  const ran = await exec("sh", ["-c", PIPED, "sh", HELLO, request]);
  const answer = ran.stdout.split("\n").map((line) => {
    try { return JSON.parse(line); } catch { return null; }
  }).find((message) => message?.id === 2);
  if (!answer?.result) throw new Error(answer?.error?.message ?? (ran.stderr.trim().split("\n")[0] || `hc connect exited with ${ran.code}`));
  if (!Array.isArray(answer.result.value?.spaces)) throw new Error("it has no spaces");
  return answer.result.value;
}

// A swap gives the pane it shows the keyboard: a new focused pane may mean a new hidden one.
function watchPairs(view, cx) {
  if (window()?.visible === false) return;
  const pairs = pairsIn(terminals(), panes());
  if (JSON.stringify(pairs) !== JSON.stringify(view.pairsSeen)) {
    view.pairsSeen = pairs;
    cx.notify();
  }
  if (view.readingLayout) return;
  if (!pairs.length) {
    view.layoutHidden = new Set();
    view.layoutRead = false;
    view.layoutKey = null;
    return;
  }
  const key = JSON.stringify([pairs, focused()?.pane ?? null]);
  const every = pairs.every((pair) => hiddenOf(pair, view.layoutHidden)) ? PAIRS_SETTLED_MS : PAIRS_UNSETTLED_MS;
  const since = Date.now() - view.layoutAt;
  if (view.layoutFailed ? since < LAYOUT_RETRY_MS : key === view.layoutKey && since < every) return;
  view.readingLayout = true;
  cx.spawn(async (cx) => {
    try {
      view.layoutHidden = hiddenNodes(await readLayoutDoc());
      view.layoutRead = true;
      view.layoutFailed = false;
    } catch (e) {
      view.layoutHidden = new Set();
      view.layoutRead = false;
      if (!view.layoutFailed) console.warn(`side-bar: cannot read herdr's layout document for the pairs: ${e?.message ?? e}`);
      view.layoutFailed = true;
    }
    view.readingLayout = false;
    view.layoutKey = key;
    view.layoutAt = Date.now();
    cx.notify();
  });
}

// The tick's pairs: a render reads the terminals once, for their usage labels.
function shownPanes(view, mine, ps) {
  const byPane = new Map(ps.map((p) => [p.pane, p]));
  const left = new Set();
  const shown = new Map();
  for (const pair of view.pairsSeen) {
    const hidden = leftOut(view, pair);
    if (!hidden || !byPane.has(pair.terminal) || !byPane.has(pair.chat)) continue;
    left.add(hidden);
    const show = hidden === pair.terminal ? pair.chat : pair.terminal;
    shown.set(show, { ...byPane.get(pair.terminal), pane: show, focused: byPane.get(pair.terminal).focused || byPane.get(pair.chat).focused });
  }
  return mine.filter((p) => !left.has(p.pane)).map((p) => shown.get(p.pane) ?? p);
}

const treeOf = (view) => (view.part === "agents" ? COPIES.get("spaces") : view);

function shownOf(view, pane) {
  const tree = treeOf(view);
  const pair = tree?.pairsSeen?.find((p) => p.terminal === pane || p.chat === pane);
  if (!pair || hiddenOf(pair, tree.layoutHidden) !== pane) return pane;
  return pane === pair.terminal ? pair.chat : pair.terminal;
}

function chatFocused(view, pane, ps) {
  const chat = treeOf(view)?.pairsSeen?.find((p) => p.terminal === pane)?.chat;
  return Boolean(chat && ps.find((p) => p.pane === chat)?.focused);
}

function loadFolds(view) {
  try { view.open = JSON.parse(localStorage.getItem(OPEN_KEY) ?? "{}"); } catch { view.open = {}; }
  if (!view.open || typeof view.open !== "object" || Array.isArray(view.open)) view.open = {};
  try { view.folded = new Set(JSON.parse(localStorage.getItem(MACHINES_FOLDED) ?? "[]")); } catch { view.folded = new Set(); }
}

function sayRefused(view, key, r) {
  if (view.gitSaid.has(key)) return;
  view.gitSaid.add(key);
  const [on, cwd] = JSON.parse(key);
  console.warn(`side-bar: git in ${cwd}${on ? ` on ${on}` : ""} failed: ${r.stderr.trim().split("\n")[0] || `git rev-parse failed with ${r.code}`}`);
}

const isOpen = (view, w) => view.open[w.id] ?? true;

function toggleOpen(view, w, cx) {
  view.open[w.id] = !isOpen(view, w);
  localStorage.setItem(OPEN_KEY, JSON.stringify(view.open));
  cx.notify();
}

const allOpen = (view) => spaces().every((w) => isOpen(view, w));

function toggleAll(view, cx) {
  const open = !allOpen(view);
  for (const w of spaces()) view.open[w.id] = open;
  localStorage.setItem(OPEN_KEY, JSON.stringify(view.open));
  cx.notify();
}

function modeToggle(view, t) {
  const open = allOpen(view);
  return div().id("space-mode").size(26).flex_none().flex().items_center().justify_center().rounded(6)
    .when(open, (el) => el.bg(t.selected).text_color(t.foreground))
    .hover((s) => s.bg(t.hover).text_color(t.foreground))
    .tooltip(open ? "Fold every space" : "Unfold every space")
    .on_click((_e, cx) => toggleAll(view, cx))
    .child(svg("mods/workspace-chrome/layers.svg").size(14));
}

function tabLabel(tab, lead) {
  const name = title(tab, lead);
  return /^\d+$/.test(name) && !tab.named ? lead?.program?.name || name : name;
}

const markCell = (t, status) => h_flex().w(14).flex_none().justify_center().child(statusMark(t, status, true));

function badge(w, ps) {
  if (w.status === "blocked") return w.status;
  const tabs = new Set(w.tabs.map((tab) => tab.id));
  return ps.some((p) => tabs.has(p.tab) && p.status === "working") ? "working" : w.status;
}

function spaceExtras(view, w, t) {
  const ps = view.panesNow ?? panes();
  const open = isOpen(view, w);
  const tabs = new Set(w.tabs.map((tab) => tab.id));
  const inSpace = ps.filter((p) => tabs.has(p.tab));
  const hidden = inSpace.length - shownPanes(view, inSpace, ps).length;
  const count = w.tabs.reduce((n, tab) => n + (tab.panes ?? 0), 0) - hidden;
  const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;
  return [
    ...(open ? [] : [h_flex().id(`counts-${w.id}`).flex_none().gap(3).items_center().text_size(11).text_color(t.dim)
      .tooltip(`${plural(w.tabs.length, "tab")}, ${plural(count, "pane")}`)
      .child(svg("mods/workspace-chrome/layers.svg").size(11)).child(String(w.tabs.length))
      .child(div().w(4))
      .child(svg("mods/workspace-chrome/terminal.svg").size(11)).child(String(count)),
    markCell(t, badge(w, ps))]),
    div().id(`fold-${w.id}`).flex_none().text_color(t.dim).hover((s) => s.text_color(t.foreground))
      .tooltip(open ? "Fold" : "Unfold")
      .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
      .on_click((_e, cx) => {
        cx.stop_propagation();
        toggleOpen(view, w, cx);
      })
      .child(svg(`mods/workspace-chrome/chevron-${open ? "down" : "right"}.svg`).size(11)),
  ];
}

// ---- folder: the same in side-bar/main.js and recent-spaces/main.js ----
// (a mod here is one main.js: README, "herdr app"; side-bar.test.mjs checks
// that both copies match.)
function relPlace(w, cwd, at) {
  if (!cwd || cwd === at) return "";
  if (at && cwd.startsWith(`${at}/`)) return cwd.slice(at.length + 1);
  const h = w.machine ? null : home();
  if (h && cwd === h) return "~";
  return h && cwd.startsWith(`${h}/`) ? `~/${cwd.slice(h.length + 1)}` : cwd;
}
// ---- end folder ----

const paneIcon = (t, p) => icon(p.program, LOGO, t.foreground) ?? svg("mods/workspace-chrome/square.svg").size(LOGO).flex_none().text_color(t.muted);

// One height for tab and pane rows, and a space's row that far above its
// first: 4 px between the logos of any two.
const TREE_ROW = 24;
const OPEN_GAP = 4;
const LINE_UP = 4;

export const openGap = (view, w) => (isOpen(view, w) && w.tabs.length > 0 ? OPEN_GAP : 0);
const spaceRowH = (view, w, tree) => rowHeight({ tree }) - openGap(view, w);

function treeLine(t, line) {
  return div().w(9).h(TREE_ROW / 2 + LINE_UP).border_l(1.5).border_color(t.input)
    .when(line === "└" || line === "├", (el) => el.border_b(1.5).rounded_bl(6));
}

export const CONTEXTS = ["a", "b", "c"];
const CONTEXT = "c";
const RING_STEP = 5;
// Geist's and GeistMono's ascent and descent span 1.3 em.
const EM_BOX = 1.3;
const NAME_GAP = (TREE_ROW - 12.5 * EM_BOX) / 2;
const WORKTREE_LINE = 10 * EM_BOX;
// GeistMono's glyphs are 0.6 em wide; 0.65 leaves room where the text falls back to the UI font.
const GLYPH = 0.65 * 11;
const PERCENT_W = Math.ceil("100%".length * GLYPH);

function monoText(el) {
  const mono = settings()?.font_family;
  return el.text_size(11).when(typeof mono === "string", (e) => e.font_family(mono));
}

function ring(t, percent, color) {
  const step = Math.min(100, Math.round(percent / RING_STEP) * RING_STEP);
  const layer = (path, c) => svg(path).size(12).absolute().left(0).top(0).text_color(c);
  return div().relative().size(12).flex_none().ml(6)
    .child(layer("mods/side-bar/rings/ring.svg", t.raised))
    .when(step > 0, (el) => el.child(layer(`mods/side-bar/rings/ring-${step}.svg`, color)));
}

function paneRow(view, t, w, p, { label, pad, line, at, use, since, aged }) {
  const on = p.focused;
  const style = view.context ?? CONTEXT;
  const ctx = use?.context ?? null;
  const tree = use?.worktree ?? null;
  const folder = relPlace(w, p.cwd, at);
  const where = tree && style !== "c" ? `⑂ ${tree}` : folder;
  const tall = style === "c" && Boolean(tree);
  const color = ctx ? t[usageLevel(ctx.percent)] : null;
  const top = [
    div().flex_initial().min_w(0).truncate().text_color(on ? t.foreground : t.muted).child(label),
    where ? monoText(div().flex_1().min_w(0).ml(6).truncate().text_color(t.dim)).child(where) : div().flex_1(),
    ...(ctx && style === "a" ? [monoText(div().flex_none().min_w(PERCENT_W).ml(6).text_right().font_medium().text_color(color)).child(`${ctx.percent}%`)] : []),
    ...(ctx && style === "c" ? [ring(t, ctx.percent, color)] : []),
    ...(aged ? [ageCell(t, since ? duration(Date.now() - since) : null).ml(2)] : []),
    markCell(t, p.status).ml(6),
  ];
  const cell = programCell(view, p.terminal, p.program, p.status, t, paneIcon(t, p)).mr(9);
  const row = h_flex().id(`pane-${p.pane}`).h(tall ? TREE_ROW + WORKTREE_LINE : TREE_ROW).flex_none().pl(pad).pr(8).rounded(8).text_size(12.5)
    .when(!tall, (el) => el.items_center())
    .when(tall, (el) => el.items_start())
    .when(on, (el) => el.bg(t.raised))
    .when(!on, (el) => el.hover((s) => s.bg(t.hover)))
    .map(keyRow(view, t, `pane-${p.pane}`, { area: "spaces", space: w.id, parent: `space-${w.id}`, enter: () => handTo({ pane: p.pane }) }))
    .on_click(() => run("pane.focus", { pane: p.pane }))
    .when(Boolean(line), (el) => el.child(div().w(9).mr(4).flex_none()))
    .when(!tall, (el) => el.child(cell).children(top))
    .when(tall, (el) => el.child(cell.mt((TREE_ROW - 20) / 2)).child(v_flex().flex_1().min_w(0)
      .child(h_flex().h(TREE_ROW).items_center().children(top))
      .child(monoText(div().mt(-NAME_GAP).h(WORKTREE_LINE).truncate().text_color(t.dim)).text_size(10).line_height(`${WORKTREE_LINE}px`).child(`→ ${tree}`))))
    .when(Boolean(ctx) && style === "b", (el) => el.relative()
      .tooltip(`Context ${ctx.percent}%${ctx.tokens !== null && ctx.size !== null ? ` · ${tokenCount(ctx.tokens)}/${tokenCount(ctx.size)}` : ""}`)
      .child(div().absolute().left(pad + (line ? 13 : 0) + 22 + 9).right(28).bottom(2).h(2).rounded(1).bg(`${t.border}80`)
        .child(div().h(2).w(`${Math.min(100, ctx.percent)}%`).rounded(1).bg(color))));
  return { el: row, h: tall ? TREE_ROW + WORKTREE_LINE : TREE_ROW, line, pad };
}

function tabHead(view, t, w, tab, label, n) {
  const show = () => {
    run("space.select", { id: w.id });
    run("tab.select", { id: tab.id });
  };
  const row = h_flex().id(`tab-${tab.id}`).h(TREE_ROW).flex_none().pl(35).pr(8).gap(6).rounded(8).items_center().text_size(12.5)
    .hover((s) => s.bg(t.hover))
    .map(keyRow(view, t, `tab-${tab.id}`, { area: "spaces", space: w.id, parent: `space-${w.id}`, enter: () => enterTab(w, tab, show) }))
    .on_click(show)
    .child(div().flex_initial().min_w(0).truncate().text_color(tab.active ? t.foreground : t.muted).when(tab.active, (el) => el.font_medium()).child(label))
    .child(div().flex_1())
    .child(div().flex_none().text_size(11).text_color(t.dim).child(String(n)))
    .child(markCell(t, tab.status));
  return { el: row, h: TREE_ROW, line: null };
}

// The tree draws before the agents list stamps a changed state.
function agentAges(view) {
  const list = view.agentsNow ?? agents();
  view.agentsView.track(list, Date.now());
  return new Map(list.map((a) => [a.address, view.agentsView.since(a)]));
}

// A row without an age keeps the empty cell while another shown row has one, so rings and percents stay in one column.
function treeAged(view, ps, ages) {
  const shown = new Set(spaces().filter((w) => isOpen(view, w)).flatMap((w) => w.tabs.map((tab) => tab.id)));
  return ps.some((p) => shown.has(p.tab) && Boolean(ages.get(p.terminal)));
}

function tabRows(view, w, t) {
  const ps = view.panesNow ?? panes();
  const leads = leadPanes(ps);
  const at = place(w, ps);
  const usage = view.usageNow ?? usageByTerminal();
  const ages = agentAges(view);
  const aged = treeAged(view, ps, ages);
  return w.tabs.flatMap((tab) => {
    const mine = shownPanes(view, ps.filter((p) => p.tab === tab.id), ps);
    const label = tabLabel(tab, leads.get(tab.id));
    if (mine.length === 1) return [paneRow(view, t, w, mine[0], { label, pad: 35, at, use: usage.get(mine[0].terminal), since: ages.get(mine[0].terminal), aged })];
    return [tabHead(view, t, w, tab, label, mine.length), ...mine.map((p, i) => paneRow(view, t, w, p, {
      label: p.name || p.program?.name || p.title || p.mod || p.pane, pad: 39, line: i === mine.length - 1 ? "└" : "├", at, use: usage.get(p.terminal), since: ages.get(p.terminal), aged,
    }))];
  });
}

// An unfolded space is one child of the list with its rows, so the list
// scrolls to it as to a folded one. The tree lines come last, over every
// row's background.
function withTabs(view, r, t, row) {
  if (!isOpen(view, r.w)) return row;
  const rows = tabRows(view, r.w, t);
  let y = spaceRowH(view, r.w, r.tree);
  const lines = [];
  for (const { h, line, pad } of rows) {
    if (line) lines.push(treeLine(t, line).absolute().left(pad + CURSOR_BORDER).top(y - LINE_UP));
    y += h;
  }
  return v_flex().id(`space-tree-${r.w.id}`).relative().flex_none().child(row).children(rows.map((x) => x.el))
    .when(lines.length > 0, (el) => el.child(div().id(`tree-lines-${r.w.id}`).absolute().left(0).top(0).children(lines)));
}
// ---- end tree ----

// ---- agents: side-bar/main.js alone ----
// herdr's agents mod (upstream/agents.js), changed: its lines
// side-bar.test.mjs lists as AGENTS_LINES. Like the spaces mod, herdr's,
// Apache-2.0 (LICENSE).

// Drops what an agent puts before its title: a status glyph or spinner and the separator
// after it ("✦  Working", "⠋ - Thinking"), and Codex's blinking "[ ! ] " / "[ . ] " mark.
// Stops at an opening bracket or quote, so a title that starts with one ("[web] login") keeps it,
// and at an emoji ("🔴 login", "❤️ deploy"), except for known status marks.
const clean = (s) => (s ?? "").replace(/^(?:\[ [!.] \] |[✋⏳]\uFE0F?(?=\s)|(?!(?:\p{Emoji}\uFE0F|[#*]\u20E3))[^\p{L}\p{N}\p{Ps}\p{Pi}\p{Emoji_Presentation}])+/u, "").trim();

function leadPanes(all) {
  const leads = new Map();
  for (const p of all) {
    if (!p.terminal) continue;
    const current = leads.get(p.tab);
    // First agent, else first focused terminal, else first terminal in the tab.
    if (!current || (!current.program?.agent && (p.program?.agent || (!current.focused && p.focused)))) leads.set(p.tab, p);
  }
  return leads;
}

function title(tab, l) {
  const prog = l?.program?.name;
  const live = clean(l?.title);
  // clean() would strip a path's leading ~ or /: test the title with only its status glyph gone.
  const path = /^[~/]|^[A-Za-z]:\\/.test((l?.title ?? "").replace(/^[^\p{L}\p{N}~/]+/u, ""));
  const telling = live && live !== (l?.terminal ?? l?.address) && live !== prog && !path && !live.includes("@") && live.toLowerCase() !== l?.program?.key;
  return (tab.name === prog || !tab.named) && telling ? live : tab.name;
}
const RANK = { blocked: 4, done: 3, working: 2, idle: 1 };
// A sub-agent without a pane isn't in agents(): its raw word, error counting as
// blocked. It's never done: it reports to its parent, and the parent's done is the news.
// A kept sub-agent (one with a pane) is in agents() too: it keeps its own status, done included.
const kidStatus = (k, listed) => {
  if (listed.has(k.address)) return listed.get(k.address);
  const s = k.status;
  return s === "error" ? "blocked" : s === "done" ? "idle" : s;
};
const SORTS = [
  { id: "priority", label: "Priority", icon: "clock" },
  { id: "grouped", label: "Grouped by space", icon: "layers" },
];
const sortOf = () => SORTS.find((s) => s.id === shared("agents.sort")) ?? SORTS[0];
const SECTION = { 4: "Needs you", 3: "Done", 2: "Working", 1: "Idle" };
const SECTION_STATUS = { 4: "blocked", 3: "done", 2: "working" };
const AGENTS_OPEN = "agents-open";
const HELPERS_FOLDED = "helpers.folded";
const PINS = "pins";
const AGENTS_MAX = 240;
const ROW_H = 30, SUB_H = 26, RAIL_H = 26;
const JUMP = "jump_oldest_waiting";

function duration(ms) {
  const m = Math.floor(ms / 60000);
  if (m < 1) return "<1m";
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  return h < 24 ? `${h}h` : `${Math.floor(h / 24)}d`;
}

// duration() is three glyphs up to 99 days; a longer age widens its cell.
const AGE_W = Math.ceil("<1m".length * GLYPH);
const ageCell = (t, text) => monoText(div().flex_none().min_w(AGE_W).text_right().text_color(t.dim)).when(Boolean(text), (el) => el.child(text));

// The agent's icon from the app's program table: a one-color glyph or a picture.
function icon(p, size, color) {
  if (!p?.icon) return null;
  return p.tint ? svg(p.icon).size(size).flex_none().text_color(color) : image(p.icon).w(size).h(size).flex_none();
}

class Agents {
  constructor(side) {
    this.side = side;
  }

  init(_props, cx) {
    if (props()?.sortMenu) return;
    compareAtStart(cx, { by: "side-bar", name: "agents mod", shipped: "mods/agents/main.js", base: "mods/side-bar/upstream/agents.js", ours: "mods/side-bar" });
    this.load();
    this.folded = new Set();
    // Each agent's last state and when it changed (ms), kept across restarts.
    this.changed = readAges();
    this.migratingPins = new Set();
    cx.timer.every(30000, (cx) => {
      if (window()?.visible === false) return;
      if ((shows(this.side, "agents") && this.open) || (shows(this.side, "spaces") && spaces().some((w) => isOpen(this.side, w)))) cx.notify();
    });
  }

  load() {
    this.open = localStorage.getItem(AGENTS_OPEN) === "true";
    try { this.pendingPins = JSON.parse(localStorage.getItem(PINS) ?? "[]"); } catch { this.pendingPins = []; }
    if (!Array.isArray(this.pendingPins)) this.pendingPins = [];
    if (!this.pendingPins.length) localStorage.removeItem(PINS);
  }

  jumpOldestWaiting() {
    const list = agents();
    this.track(list, Date.now());
    const waiting = list.filter((a) => a.status === "blocked");
    if (!waiting.length) {
      notify({ title: "No agent is waiting for you", level: "info" });
      return;
    }
    run("pane.focus", { pane: shownOf(this.side, waiting.reduce((o, a) => (this.since(a) < this.since(o) ? a : o)).pane) });
  }

  toggle(cx) {
    this.open = !this.open;
    localStorage.setItem(AGENTS_OPEN, String(this.open));
    cx.notify();
  }

  // Stamps agents whose state changed. Done and idle count as one: looking at a
  // finished agent turns done into idle, and looking isn't the agent doing anything.
  track(list, now) {
    this.changed = { ...readAges() };
    let dirty = false;
    for (const a of list) {
      const s = a.status === "done" ? "idle" : a.status;
      if (this.changed[a.address]?.s === s) continue;
      this.changed[a.address] = { s, at: now };
      dirty = true;
    }
    if (!dirty) return;
    // Gone and old: the list alone is empty right after a start.
    const listed = new Set(list.map((a) => a.address));
    for (const [k, c] of Object.entries(this.changed)) if (!listed.has(k) && now - c.at > 30 * 86400000) delete this.changed[k];
    setShared(AGES, this.changed);
  }

  // Either part may drop an age record, so the agents list looks at every render.
  dropStaleFolds(list) {
    const listed = new Set(list.map((a) => a.address));
    // A fold outlives its agent only as long as the agent's age record does.
    const choices = helperChoices();
    const stale = Object.keys(choices).filter(a => !listed.has(a) && !(a in this.changed));
    if (stale.length) { for (const a of stale) delete choices[a]; saveHelperChoices(choices); }
  }

  // Keep offline pins until their terminal returns, and keep each pending until
  // core echoes the label so a failed write doesn't erase the old pin.
  migratePins(all) {
    const listed = new Map(all.filter((t) => t.state === "live").map((t) => [t.address, t]));
    const pending = this.pendingPins.filter((address) => {
      const terminal = listed.get(address);
      if (!terminal) return true;
      if (terminal.labels?.["herdr.pinned"]) return false;
      if (!this.migratingPins.has(address)) {
        this.migratingPins.add(address);
        run("terminal.pin", { terminal: address, pinned: true });
      }
      return true;
    });
    if (pending.length === this.pendingPins.length) return;
    this.pendingPins = pending;
    if (pending.length) localStorage.setItem("pins", JSON.stringify(pending));
    else localStorage.removeItem("pins");
  }

  // Older cores send no since for remote agents.
  since(a) {
    return a.since ?? this.changed[a.address]?.at ?? 0;
  }

  rank(a) {
    return RANK[a.status] ?? 0;
  }

  sortMenu(t) {
    const on = sortOf().id;
    return v_flex()
      .w_full()
      .p(5)
      .bg(t.popover)
      .text_size(12.8)
      .child(div().px(8).pt(4).pb(6).text_size(11).text_color(t.dim).child("Sort agents"))
      .children(SORTS.map((s) => h_flex()
        .id(`sort-${s.id}`)
        .h(31)
        .px(8)
        .gap(9)
        .rounded(7)
        .items_center()
        .text_color(t.foreground)
        .hover((el) => el.bg(t.hover))
        .on_click(() => {
          setShared("agents.sort", s.id);
          closeOverlay(props().overlay);
        })
        .child(svg(`mods/workspace-chrome/${s.icon}.svg`).size(14).flex_none().text_color(t.muted))
        .child(div().flex_1().child(s.label))
        .when(s.id === on, (el) => el.child(svg("mods/workspace-chrome/check.svg").size(14).flex_none().text_color(t.foreground)))));
  }

  peek(addr) {
    run("terminal.peek", { terminal: addr });
  }

  // Live sub-agents of `addr`, depth first, each with the tree lines in front of it.
  tree(all, addr, lead = []) {
    const kids = all.filter((k) => k.parent === addr && k.state === "live");
    return kids.flatMap((k, i) => {
      const last = i === kids.length - 1;
      return [
        { t: k, lines: [...lead, last ? "└" : "├"] },
        ...this.tree(all, k.address, [...lead, last ? "" : "│"]),
      ];
    });
  }

  subRow(t, s, shown, compact) {
    const k = s.t;
    const st = kidStatus(k, this.listed);
    const pic = icon(k.program, LOGO, t.foreground);
    const on = k.address === shown;
    return h_flex()
      .id(`sub-${k.address}`)
      .pl(39)
      .pr(8)
      .rounded(8)
      .h(SUB_H)
      .flex_none()
      .gap(0)
      .items_center()
      .text_size(12.5)
      .when(on, (el) => el.bg(t.raised))
      .hover((s) => s.bg(t.hover))
      .map(subKey(this, t, k))
      .on_click(() => (this.listed.has(k.address) ? run("pane.focus", { terminal: k.address }) : this.peek(k.address)))
      .children(s.lines.map(l => div().self_start().mt(-4).w(9).h(17).mr(4).flex_none()
        .when(Boolean(l), el => el.border_l(1.5).border_color(t.input))
        .when(l === "└" || l === "├", el => el.border_b(1.5).rounded_bl(6))))
      .child(programCell(this.side, k.address, k.program, st, t, pic).mr(9))
      .child(div().flex_1().truncate().text_color(on ? t.foreground : t.muted).child(k.name || k.template || k.program?.name || k.address))
      .child(this.status(t, { status: st }, compact));
  }

  // compact: a ! for blocked, in a 14 px cell or where a header already says "Needs you".
  status(t, a, compact = false) {
    const color = t[a.status] ?? t.dim;
    if (a.status === "working") return svg("mods/workspace-chrome/spinner.svg").size(12).mx(1).flex_none().text_color(t.working).spin(900);
    if (a.status === "blocked" && compact) return div().size(14).flex_none().rounded(4).bg(t.blocked + "26").text_size(10.5).font_bold().text_color(t.blocked).flex().items_center().justify_center().child("!");
    if (a.status === "blocked") return div().flex_none().px(6).h(18).rounded(5).bg(t.blocked + "26").text_size(10.5).font_semibold().text_color(t.blocked).flex().items_center().child("Needs you");
    // Idle: a ring; done: a dot.
    if (a.status === "idle") return div().size(7).mx(3).flex_none().rounded(4).border(1.5).border_color(t.idle ?? t.dim);
    return div().size(7).mx(3).flex_none().rounded(4).bg(a.status === "done" ? color : t.dim + "00");
  }

  render(cx) {
    const t = theme();
    if (props()?.sortMenu) return this.sortMenu(t);
    const collapsed = narrow();
    const sort = sortOf();
    let list = this.side.agentsNow ?? agents();
    const ps = this.side.panesNow ?? panes();
    const raised = (a) => a.focused || chatFocused(this.side, a.pane, ps);
    this.listed = new Map(list.map((a) => [a.address, a.status]));
    const all = terminals();
    this.migratePins(all);
    pruneFigures(this.side, new Set([...list, ...all].filter((a) => kidStatus(a, this.listed) === "working").map((a) => a.address)));
    const shown = focused()?.agent;
    const now = Date.now();
    this.track(list, now);
    this.dropStaleFolds(list);
    // A kept sub-agent (one with a pane) is in agents() too: where a tree shows
    // it, it gets no row of its own, unless it's pinned.
    const nested = new Set(collapsed ? [] : list.flatMap((a) => this.tree(all, a.address).map((s) => s.t.address)));
    list = list.filter((a) => a.pinned || !nested.has(a.address));
    const tabCounts = new Map();
    for (const a of list) tabCounts.set(a.tab, (tabCounts.get(a.tab) ?? 0) + 1);
    const byPriority = sort.id === "priority";
    // A helper's done is its own row's news: it doesn't pull a working parent out of Working.
    const kidRank = (k) => { const s = kidStatus(k, this.listed); return RANK[s === "done" ? "idle" : s] ?? 0; };
    const urgency = new Map(list.map((a) => [a.address, Math.max(this.rank(a), ...this.tree(all, a.address).map((s) => kidRank(s.t)))]));
    const rankOf = (a) => urgency.get(a.address);
    if (byPriority) list = [...list].sort((x, y) => rankOf(y) - rankOf(x) || this.since(y) - this.since(x) || y.seq - x.seq);
    const pinned = list.filter((a) => a.pinned);
    const rest = list.filter((a) => !a.pinned);
    list = [...pinned, ...rest];
    setAgentOrder(list.map((a) => a.address));
    const counts = { blocked: 0, done: 0, working: 0 };
    for (const a of list) if (SECTION_STATUS[rankOf(a)]) counts[SECTION_STATUS[rankOf(a)]]++;
    if (!this.open) return this.section(t, collapsed, list, [], counts);

    const choices = helperChoices();
    const withKids = (a, i) => {
      const subs = collapsed ? [] : this.tree(all, a.address);
      const forced = subs.some((s) => kidStatus(s.t, this.listed) === "blocked");
      // Until the person chooses, the layout's option decides; a helper that needs you always shows.
      const folded = (choices[a.address] ?? layoutOptions().helpers === "folded") && !forced;
      const r = [row(a, i, subs, folded, forced), collapsed ? RAIL_H : ROW_H];
      if (folded) return [r];
      return [r, ...subs.map((s) => [this.subRow(t, s, shown, byPriority), SUB_H])];
    };

    const toggleHelpers = (a, folded) => (cx) => {
      saveHelperChoices({ ...helperChoices(), [a.address]: !folded });
      cx.notify();
    };
    const clickHelpers = (a, folded) => (_e, cx) => {
      cx.stop_propagation();
      toggleHelpers(a, folded)(cx);
    };
    // The fold chevron; folded, the count too, colored by the most urgent one.
    const fold = (a, subs, folded, forced) => {
      const sts = subs.map((s) => kidStatus(s.t, this.listed));
      const top = sts.reduce((m, s) => ((RANK[s] ?? 0) > (RANK[m] ?? 0) ? s : m), null);
      const open = !folded;
      return div()
        .id(`fold-${a.address}`)
        .h(18)
        .px(3)
        .gap(3)
        .flex()
        .items_center()
        .rounded(4)
        .text_size(11)
        .text_color(open ? t.dim : (t[top] ?? t.dim))
        .when(!forced, (el) => el.cursor_pointer()
          .hover((s) => s.bg(t.hover).text_color(t.foreground))
          .on_click(clickHelpers(a, folded))
          .tooltip(folded ? "Show helpers" : "Hide helpers"))
        .child(svg(`mods/workspace-chrome/chevron-${open ? "down" : "right"}.svg`).size(11).flex_none())
        .when(!open, (el) => el.child(String(subs.length)));
    };

    // A row reads "space \u00b7 detail": the detail is a tab someone named or the
    // agent's own title, never an automatic tab number unless two rows would
    // otherwise read the same.
    // Read the pane snapshot once: every host read copies the whole list into JS.
    const leads = leadPanes(this.side.panesNow);
    const tabs = new Map(spaces().flatMap(s => s.tabs).map(tab => [tab.id, tab]));
    const labels = new Map(list.map(a => {
      const tab = tabs.get(a.tab);
      const many = tabCounts.get(a.tab) > 1;
      return [a.address, tab ? title(many ? { ...tab, named: false } : tab, many ? a : leads.get(a.tab)) : (a.title || a.program?.name || "")];
    }));
    const label = (a) => labels.get(a.address);
    const detail = new Map(list.map(a => [a.address, /^\d+$/.test(label(a)) ? null : label(a)]));
    const seen = {};
    for (const a of list) { const k = `${a.space_name}\u0000${detail.get(a.address) ?? ""}`; seen[k] = (seen[k] ?? 0) + 1; }
    for (const a of list) {
      if (detail.get(a.address) == null && seen[`${a.space_name}\u0000`] > 1) detail.set(a.address, label(a));
    }

    const row = (a, i, subs = [], folded = false, forced = false) => {
      const pic = icon(a.program, LOGO, t.foreground);
      const more = detail.get(a.address);
      // An agent on another machine (`vps/t7`) says which.
      const machine = a.address.includes("/") ? a.address.split("/")[0] : null;
      if (collapsed) {
        return h_flex()
          .id(`ag-${a.address}`)
          .h(RAIL_H)
          .mx(6)
          .px(2)
          .rounded(6)
          .flex_none()
          .items_center()
          .gap(4)
          .when(raised(a), (el) => el.bg(t.selected))
          .hover((s) => s.bg(t.hover))
          .map(agentKey(this, t, a, null))
          .on_click(() => run("pane.focus", { pane: shownOf(this.side, a.pane) }))
          .child(div().flex_1().min_w(0).whitespace_nowrap().text_right().text_color(raised(a) ? t.foreground : t.muted).child(String(i + 1)))
          .child(h_flex().w(14).flex_none().items_center().justify_center().child(this.status(t, a, true)));
      }
      const when = this.since(a);
      const idle = a.status === "idle" && !raised(a);
      const isPinned = a.pinned;
      const pin = div()
        .id(`pin-${a.address}`)
        .flex_none()
        .p(2)
        .rounded(4)
        .text_color(t.dim)
        .cursor_pointer()
        .hover((s) => s.bg(t.hover).text_color(t.foreground))
        .tooltip(isPinned ? "Unpin" : "Pin to the top")
        .on_click((_e, cx) => {
          cx.stop_propagation();
          run("terminal.pin", { terminal: a.address, pinned: !isPinned });
          // The row moves away from under the pointer, and no hover-out comes.
          this.hovered = null;
          cx.notify();
        })
        .child(svg(`mods/workspace-chrome/${isPinned ? "pin-off" : "pin"}.svg`).size(13));
      // Under a space header the space goes without saying; an automatic tab number says nothing.
      // Without a space header above (priority, pinned) the row names its space.
      const full = byPriority || isPinned;
      const name = full ? a.space_name || label(a) : more ?? (/^\d+$/.test(label(a)) ? a.program?.name || label(a) : label(a));
      return h_flex()
        .id(`ag-${a.address}`)
        .px(8)
        .h(ROW_H)
        .flex_none()
        .rounded(8)
        .items_center()
        .gap(9)
        .when(raised(a), (el) => el.bg(t.selected))
        .cursor_pointer()
        .hover((s) => s.bg(t.hover))
        .map(agentKey(this, t, a, subs.length > 0 && !forced ? toggleHelpers(a, folded) : null))
        .on_hover((on, cx) => {
          if (on) this.hovered = a.address;
          else if (this.hovered === a.address) this.hovered = null;
          cx.notify();
        })
        .on_click(() => run("pane.focus", { pane: shownOf(this.side, a.pane) }))
        .child(programCell(this.side, a.address, a.program, a.status, t, pic).id(`agent-fold-${a.address}`)
          .when(subs.length > 0 && !forced, el => el.on_click(clickHelpers(a, folded))))
        .child(h_flex().flex_1().min_w(0).gap(5).items_center()
          .child(div().min_w(0).max_w(full && more ? 120 : 200).truncate().text_color(idle ? t.muted : t.foreground).child(name))
          .when(full && Boolean(more), el => el.child(div().flex_1().min_w(0).truncate().text_color(t.dim).child(`\u00b7 ${more}`))))
        .when(Boolean(machine), el => el.child(div().text_size(10).text_color(t.dim).child(machine)))
        .when(subs.length > 0, el => el.child(fold(a, subs, folded, forced)))
        .child(this.hovered === a.address ? h_flex().flex_none().min_w(AGE_W).justify_end().child(pin) : ageCell(t, when ? duration(now - when) : null))
        .child(h_flex().min_w(14).flex_none().items_center().justify_center().child(this.status(t, a, byPriority && !isPinned)));
    };

    // Groups in list order: spaces (grouped) or priority sections. Agents of a
    // space are next to each other in agents(), so neighbours make a group.
    const groups = pinned.length ? [{ id: "pinned", label: "Pinned", status: null, members: pinned }] : [];
    for (const a of rest) {
      const r = rankOf(a) || RANK.idle;
      const id = byPriority ? `sec-${r}` : `sp-${a.space}`;
      if (groups.at(-1)?.id === id) groups.at(-1).members.push(a);
      else groups.push({ id, label: byPriority ? SECTION[r] : a.space_name || "", status: byPriority ? SECTION_STATUS[r] : null, members: [a] });
    }

    // A group's header; it folds the group. Folded, it says how many and the most urgent state.
    const header = (g) => {
      const open = !this.folded.has(g.id);
      const top = g.members.reduce((m, a) => ((RANK[a.status] ?? 0) > (RANK[m] ?? 0) ? a.status : m), null);
      return h_flex()
        .id(g.id)
        .px(8)
        .pt(8)
        .h(ROW_H)
        .flex_none()
        .gap(6)
        .items_center()
        .text_size(11)
        .font_medium()
        .cursor_pointer()
        .hover((s) => s.text_color(t.foreground))
        .map(groupKey(this, t, g.id))
        .on_click((_e, cx) => {
          open ? this.folded.add(g.id) : this.folded.delete(g.id);
          cx.notify();
        })
        .child(div().truncate().text_color(t[g.status] ?? t.dim).child(g.label))
        .when(byPriority || !open, (el) => el.child(div().text_color(t.dim).child(String(g.members.length))))
        .child(div().flex_1())
        .when(!open, (el) => el
          .when(!byPriority && top && top !== "idle", (el) => el.child(this.status(t, { status: top }, true)))
          .child(svg("mods/workspace-chrome/chevron-right.svg").size(11).flex_none().text_color(t.dim)));
    };
    const rows = collapsed
      ? list.flatMap(withKids)
      : groups.flatMap((g) => [[header(g), ROW_H], ...(this.folded.has(g.id) ? [] : g.members.flatMap(withKids))]);

    return this.section(t, collapsed, list, rows, counts);
  }

  // A scroll area in a flex_none column gets no height from its rows: it is given theirs.
  section(t, collapsed, list, rows, counts) {
    const toggle = (_e, cx) => this.toggle(cx);
    const whole = this.side.part === null;
    const listH = (pad) => Math.min(AGENTS_MAX, rows.reduce((sum, [, h]) => sum + h, pad));
    const fill = (el, pad) => (whole ? el.flex_none().h(listH(pad)) : el.flex_1().min_h(0));
    const frame = () => (whole ? v_flex().flex_none().border_t(1).border_color(t.border) : v_flex().size_full().min_h(0));
    if (collapsed) {
      const top = ["blocked", "done", "working"].find((s) => counts[s] > 0) ?? null;
      return frame().pt(4)
        .child(h_flex().id("agents-head").h(26).mx(6).rounded(6).flex_none().items_center().justify_center().gap(4)
          .text_size(11).text_color(t.dim).hover((s) => s.bg(t.hover))
          .tooltip(this.open ? "Fold the agents" : "Agents")
          .map(agentsHeadKey(this, t))
          .on_click(toggle)
          .when(!this.open, (el) => el.child(top ? this.status(t, { status: top }, true) : svg("mods/workspace-chrome/chevron-right.svg").size(11)))
          .when(this.open, (el) => el.child(svg("mods/workspace-chrome/chevron-down.svg").size(11))))
        .when(this.open, (el) => el.child(fill(v_flex().id("ag-list"), 0).overflow_y_scrollbar().mode("always").track_scroll(this.side.agentsScroll).children(rows.map(([el]) => el))))
        .child(h_flex().h(28).items_center().justify_center()
          .child(div().id("collapse").text_size(13).text_color(t.dim).hover((s) => s.text_color(t.foreground)).tooltip("Expand sidebar").on_click(toggleSidebar).child("»")));
    }
    const sort = sortOf();
    return frame()
      .child(h_flex().id("agents-head").h(36).pl(12).pr(16).gap(7).flex_none().items_center().cursor_pointer()
        .text_color(t.dim).hover((s) => s.text_color(t.foreground))
        .map(agentsHeadKey(this, t))
        .on_click(toggle)
        .child(svg(`mods/workspace-chrome/chevron-${this.open ? "down" : "right"}.svg`).size(11).flex_none())
        .child(div().text_size(11.5).font_medium().child("Agents"))
        .child(div().flex_1())
        .when(!this.open, (el) => el.child(agentCounts(t, counts)))
        .when(this.open, (el) => el.child(div()
          .id("ag-sort")
          .text_size(11)
          .text_color(t.dim)
          .hover((s) => s.text_color(t.foreground))
          .on_click((_e, cx) => {
            cx.stop_propagation();
            openOverlay({ mod: "side-bar", kind: "popup", width: 200, height: 140, props: { sortMenu: true } });
          })
          .tooltip(`Sort agents: ${sort.label}`)
          .child(svg(`mods/workspace-chrome/${sort.icon}.svg`).size(14)))))
      .when(this.open && list.length === 0, (el) =>
        el.child(div().px(12).pb(10).text_size(12).text_color(t.dim).child("No agent status yet. Agents show up here when they report their status. Older versions and agents inside tmux may not.")))
      .when(this.open && list.length > 0, (el) => el.child(fill(v_flex().id("ag-list"), 8).px(8).pb(8).overflow_y_scrollbar().mode("always").track_scroll(this.side.agentsScroll).children(rows.map(([el]) => el))));
  }
}

const statusMark = (t, status, compact) => Agents.prototype.status(t, { status }, compact);

function agentCounts(t, counts) {
  const mark = (status, n) => {
    if (status === "working") return svg("mods/workspace-chrome/spinner.svg").size(12).flex_none().text_color(n ? t.working : t.dim).when(n > 0, (el) => el.spin(900));
    if (status === "blocked") return div().size(14).flex_none().rounded(4).bg((n ? t.blocked : t.dim) + "26").text_size(10.5).font_bold().text_color(n ? t.blocked : t.dim).flex().items_center().justify_center().child("!");
    return div().size(7).mx(3).flex_none().rounded(4).bg(n ? t.done : t.dim);
  };
  return h_flex().flex_none().gap(10).items_center().text_size(11)
    .children(["blocked", "done", "working"].map((status) => h_flex().id(`agents-${status}`).gap(4).items_center()
      .text_color(counts[status] ? t[status] : t.dim)
      .child(mark(status, counts[status]))
      .child(String(counts[status]))));
}
// ---- end agents ----

// ---- figures: side-bar/main.js alone ----
// A working agent's row shows a moving figure in place of its logo; README,
// "herdr app". tests/herdr-app/side-bar-figures.py draws the stills and
// writes STILLS.

const ROTATION = 45;
const SHOW_FIGURES = true;
const PX = 2;
const FIGURES = {
  claude: ["c-hop", "c-look", "c-star", "c-tap", "c-coin", "c-waddle"],
  codex: ["x-type", "x-face", "x-keys", "x-run", "x-think"],
  pi: ["p-hop", "p-run", "p-dots", "p-stack"],
  opencode: ["o-scan", "o-trail", "o-eyes", "o-breathe", "o-type", "o-build"],
};
// w and h in grid pixels; themed: a -dark and a -light still; order: the still of each frame in turn, ms: how long it shows.
export const STILLS = {
  "c-hop": { w: 11, h: 10, themed: true, order: [0, 1, 2, 3, 4, 5, 4], ms: [200, 200, 400, 200, 1000, 240, 800] },
  "c-tap": { w: 11, h: 10, themed: false, order: [0, 1, 0, 1, 0, 1, 2, 3, 4, 3], ms: [240, 240, 240, 240, 120, 120, 360, 1200, 120, 720] },
  "c-coin": { w: 11, h: 10, themed: true, order: [0, 1, 2, 3, 4, 5, 4, 3, 6, 1, 7, 8, 9, 10, 9], ms: [240, 120, 120, 120, 120, 120, 120, 120, 120, 120, 120, 120, 1440, 360, 720] },
  "c-waddle": { w: 11, h: 10, themed: false, order: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 11, 10, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23], ms: [240, 240, 240, 240, 240, 240, 240, 240, 240, 240, 360, 1440, 120, 480, 360, 240, 240, 240, 240, 240, 240, 240, 240, 240, 240, 240] },
  "c-look": { w: 11, h: 10, themed: false, order: [0, 1, 2, 1], ms: [1880, 520, 1880, 520] },
  "c-star": { w: 9, h: 9, themed: false, order: [0, 1, 2, 3, 4, 5, 4, 3, 2, 1], ms: [480, 240, 240, 240, 240, 480, 240, 240, 240, 240] },
  "x-type": { w: 11, h: 10, themed: false, order: [0, 1, 2, 3, 0, 1], ms: [240, 240, 240, 240, 240, 440] },
  "x-run": { w: 11, h: 10, themed: false, order: [0, 1, 2, 1, 0, 1, 2, 1], ms: [240, 240, 240, 240, 240, 240, 240, 440] },
  "x-face": { w: 11, h: 10, themed: false, order: [0, 1, 2, 3, 4, 5, 6, 7, 8, 7, 6, 5, 4, 3, 2, 1], ms: [920, 200, 120, 80, 80, 80, 120, 200, 920, 200, 120, 80, 80, 80, 120, 200] },
  "x-keys": { w: 11, h: 10, themed: false, order: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27, 28, 29, 30, 29, 28, 27, 26, 25, 24, 23, 22, 21, 20, 19, 18, 17, 16, 15, 14, 13, 12, 11, 10, 9, 8, 7, 6, 5, 4, 3, 2, 1], ms: [40, 40, 40, 40, 40, 40, 40, 40, 40, 40, 40, 40, 40, 40, 40, 40, 40, 40, 40, 40, 40, 40, 40, 40, 40, 40, 40, 40, 40, 40, 40, 40, 40, 40, 40, 40, 40, 40, 40, 40, 40, 40, 40, 40, 40, 40, 40, 40, 40, 40, 40, 40, 40, 40, 40, 40, 40, 40, 40, 40] },
  "x-think": { w: 11, h: 10, themed: false, order: [0, 1, 2, 3, 0, 1], ms: [300, 300, 300, 300, 300, 560] },
  "p-run": { w: 8, h: 10, themed: true, order: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9], ms: [160, 160, 160, 160, 160, 160, 160, 160, 160, 160] },
  "p-dots": { w: 8, h: 10, themed: true, order: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9], ms: [160, 160, 160, 160, 160, 160, 160, 160, 160, 160] },
  "p-stack": { w: 8, h: 10, themed: true, order: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27, 28], ms: [140, 140, 140, 140, 140, 140, 140, 140, 140, 140, 140, 140, 140, 140, 140, 140, 140, 140, 140, 1940, 280, 280, 280, 280, 280, 280, 280, 280, 400] },
  "p-hop": { w: 8, h: 10, themed: true, order: [0, 1, 2, 1], ms: [440, 80, 440, 80] },
  "o-trail": { w: 9, h: 11, themed: true, order: [0, 1, 2, 3, 4, 5, 6, 7], ms: [180, 180, 180, 180, 180, 180, 180, 180] },
  "o-eyes": { w: 9, h: 11, themed: true, order: [0, 1, 0, 2, 0, 3], ms: [1800, 1200, 320, 800, 800, 240] },
  "o-type": { w: 9, h: 11, themed: true, order: [0, 1, 0, 2, 3, 4, 5, 6, 7, 8, 9, 8, 9], ms: [800, 600, 800, 220, 220, 220, 440, 220, 220, 220, 600, 800, 1000] },
  "o-build": { w: 9, h: 11, themed: true, order: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23], ms: [160, 160, 160, 160, 160, 160, 160, 160, 160, 160, 160, 160, 1800, 160, 160, 160, 160, 160, 160, 160, 160, 160, 160, 320] },
  "o-scan": { w: 9, h: 11, themed: true, order: [0, 1, 2, 3, 4, 3, 2, 1], ms: [680, 160, 120, 120, 720, 120, 120, 160] },
};

function figure(view, id, t) {
  if (id === "o-breathe") {
    const breath = (from, to) => ({ from, to, period: 4800 });
    return svg("mods/side-bar/figures/opencode-o.svg").w(18).h(22).flex_none().text_color(t.foreground)
      .loop("width", breath(18, 15.3))
      .loop("height", breath(22, 18.7))
      .loop("opacity", breath(1, 0.35));
  }
  const still = STILLS[id];
  const theme = still.themed ? (settings()?.dark ? "-dark" : "-light") : "";
  view.stillsDrawn.add(id);
  const n = still.order[frameAt(still, Date.now()).frame];
  return image(`mods/side-bar/figures/${id}${theme}-${n}.png`).w(still.w * PX).h(still.h * PX).flex_none();
}

// From the clock, so every copy and row shows a figure at the same frame.
function frameAt(still, now) {
  let t = now % still.ms.reduce((a, b) => a + b, 0), frame = 0;
  while (t >= still.ms[frame]) t -= still.ms[frame++];
  return { frame, left: still.ms[frame] - t };
}

// Called from keysTick past its visibility check.
function stepStills(view, cx) {
  if (!view.stillsDrawn.size) return;
  const now = Date.now();
  const due = now + Math.min(...[...view.stillsDrawn].map((id) => frameAt(STILLS[id], now).left));
  if (view.stepping && view.stepping.due <= due) return;
  view.stepping?.timer.cancel();
  view.stepping = { due, timer: cx.timer.after(due - now, (cx) => {
    view.stepping = null;
    if (!window()?.visible || !view.stillsDrawn.size) return;
    stepStills(view, cx);
    view.stillsDrawn = new Set();
    cx.notify();
  }) };
}

// Module code is shared by copies: both parts draw an agent with the same figure.
const SHOWN = { figures: new Map(), turns: 0 };

function startFigures(view, cx) {
  view.figures = SHOWN.figures;
  view.turnsSeen = SHOWN.turns;
  view.rotation = ROTATION;
  view.context = CONTEXT;
  view.showFigures = SHOW_FIGURES;
  view.rotating = null;
  view.stillsDrawn = new Set();
  view.stepping = null;
  if (checking()) return;
  cx.spawn((cx) => followSettings((read) => applySettings(view, cx, read)));
}

function applySettings(view, cx, read) {
  view.rotation = read.rotation;
  view.context = read.context;
  view.showFigures = read.figures;
  if (!view.showFigures) {
    view.rotating?.cancel();
    view.rotating = null;
    view.stepping?.timer.cancel();
    view.stepping = null;
    view.stillsDrawn.clear();
  } else if (!view.rotating) rotateAfter(view, cx, view.rotation * 1000);
  cx.notify();
}

function pickFigure(key, not) {
  const ids = FIGURES[key].filter((id) => id !== not);
  return ids[Math.floor(Math.random() * ids.length)];
}

function figureFor(view, address, key, now) {
  let at = view.figures.get(address);
  if (!at || at.key !== key) {
    at = { key, id: pickFigure(key, null), since: now };
    view.figures.set(address, at);
  }
  return at.id;
}

// Mod timers keep running while the window is not seen; a change then would render for nobody.
function rotateAfter(view, cx, ms) {
  view.rotating = cx.timer.after(ms, (cx) => {
    const now = Date.now(), interval = view.rotation * 1000;
    for (const at of view.figures.values()) {
      if (now - at.since < interval) continue;
      if (window()?.visible) {
        at.id = pickFigure(at.key, at.id);
        SHOWN.turns++;
      }
      at.since = now;
    }
    if (view.turnsSeen !== SHOWN.turns) {
      view.turnsSeen = SHOWN.turns;
      cx.notify();
    }
    rotateAfter(view, cx, Math.min(interval, ...[...view.figures.values()].map((at) => at.since + interval - now)));
  });
}

function pruneFigures(view, working) {
  for (const p of view.panesNow) if (p.status === "working") working.add(p.terminal);
  for (const address of view.figures.keys()) if (!working.has(address)) view.figures.delete(address);
}

const LOGO = 20;
const logoCell = () => h_flex().w(22).h(20).flex_none().items_center().justify_center();

function figureCell(view, address, program, status, t) {
  if (!view.showFigures || status !== "working" || !address || !FIGURES[program?.key]) return null;
  return logoCell().child(figure(view, figureFor(view, address, program.key, Date.now()), t));
}

function programCell(view, address, program, status, t, logo) {
  return figureCell(view, address, program, status, t) ?? logoCell().when(Boolean(logo), (el) => el.child(logo));
}
// ---- end figures ----

// ---- settings: side-bar/main.js alone ----
// The side bar's settings.json; README, "herdr app", says what it holds.

const SETTINGS_DIR = "side-bar";
const SETTINGS = `${SETTINGS_DIR}/settings.json`;
const SETTING_KEYS = ["context", "figures", "rotation"];

export function parseSettings(text) {
  if (text === null) return { value: {}, problems: [], dropped: [] };
  const rejectAll = (problem) => ({ value: {}, problems: [problem], dropped: SETTING_KEYS });
  let v;
  try {
    v = JSON.parse(text);
  } catch (e) {
    return rejectAll(`not valid JSON (${String(e?.message ?? e).split("\n")[0]})`);
  }
  if (!v || typeof v !== "object" || Array.isArray(v)) return rejectAll("not a JSON object");
  const unknown = Object.keys(v).filter((k) => !SETTING_KEYS.includes(k));
  if (unknown.length) return rejectAll(`unknown key ${unknown.map((k) => `"${k}"`).join(", ")}`);
  const value = { ...v }, problems = [], dropped = [];
  if (v.context !== undefined && !CONTEXTS.includes(v.context)) {
    problems.push(`"context" is not ${CONTEXTS.map((c) => `"${c}"`).join(", ").replace(/, ([^,]*)$/, " or $1")}`);
    dropped.push("context");
    delete value.context;
  }
  if (v.figures !== undefined && typeof v.figures !== "boolean") {
    problems.push('"figures" is not true or false');
    dropped.push("figures");
    delete value.figures;
  }
  if (v.rotation !== undefined && !(Number.isFinite(v.rotation) && v.rotation >= 1)) {
    problems.push('"rotation" is not a number of seconds, 1 or more');
    dropped.push("rotation");
    delete value.rotation;
  }
  return { value, problems, dropped };
}

let settingsSaid = "";

// A watch ends with [] only when cancelled: watch and read again all the same.
// herdr rejects one for a missing folder, past 64 folders and when the folder goes.
async function followSettings(apply) {
  for (let watching = true; watching; ) {
    const changed = watchFolder(`${appHome()}/${SETTINGS_DIR}`).then(() => true, () => false);
    apply(await readSettings());
    watching = await changed;
  }
  apply(await readSettings());
}

async function readSettings() {
  const path = `${appHome()}/${SETTINGS}`;
  let read;
  try {
    read = parseSettings(await readTextFile(path));
  } catch (e) {
    read = { value: {}, problems: [`cannot be read (${String(e?.message ?? e).split("\n")[0]})`], dropped: SETTING_KEYS };
  }
  const problems = read.problems.join("; ");
  if (problems && problems !== settingsSaid) {
    const held = [
      ...(read.dropped.includes("context") ? [`pane rows show the context as "${CONTEXT}"`] : []),
      ...(read.dropped.includes("figures") ? ["working agents show their figures"] : []),
      ...(read.dropped.includes("rotation") ? [read.value.figures === false ? "the figures stay off" : `the figures change every ${ROTATION} s`] : []),
    ];
    notify({ title: "Side bar: settings unusable", body: `${path}: ${problems}. Until it is fixed, ${held.join(" and ")}.`, level: "error" });
  }
  settingsSaid = problems;
  return { rotation: read.value.rotation ?? ROTATION, context: read.value.context ?? CONTEXT, figures: read.value.figures ?? SHOW_FIGURES };
}
// ---- end settings ----

// ---- keys: side-bar/main.js alone ----
// The side bar by keyboard: pane.go hands it the keyboard (mod.json's
// focusable); README, "herdr app", says what each key does.

const KEY_MOVES = { j: "down", down: "down", k: "up", up: "up", g: "first", z: "fold", space: "fold", enter: "enter", escape: "back", l: "right", right: "right" };
const SHIFTED_MOVES = { g: "last" };
const GG_WINDOW = 500;
const NAMED_KEYS = new Set(["down", "up", "space", "enter", "escape", "right"]);
// Every row keeps it, so the cursor lighting it moves nothing.
const CURSOR_BORDER = 1;
const NO_BORDER = "#00000000";

function startKeys(view, cx) {
  view.keyHandle = cx.focus_handle();
  view.agentsScroll = ScrollHandle.new();
  view.keys = false;
  view.keyFrom = null;
  view.cursor = null;
  view.gAt = null;
  view.rows = [];
  view.rowsNow = [];
  view.keyAt = new Map();
  if (checking()) return;
  cx.timer.every(250, (cx) => keysTick(view, cx));
}

// herdr tells no mod it lost the keyboard; a popup over it closing sends "focus" again.
function keysTick(view, cx) {
  if (!window()?.visible) return;
  stepStills(view, cx);
  if (view.keys && !view.keyHandle.is_focused() && !shared("leader.state")) return leaveKeys(view, cx);
  if (!view.redraw) return;
  view.redraw = false;
  cx.notify();
}

function takeKeys(view, cx) {
  if (!view.keys) {
    view.keyFrom = focused();
    if (passes(view, "focus")) {
      view.keyFrom = null;
      return;
    }
    view.keys = true;
    view.cursor = startRow(view);
  }
  view.keyHandle.focus();
  cx.notify();
}

function leaveKeys(view, cx) {
  view.keys = false;
  view.keyFrom = null;
  view.gAt = null;
  cx.notify();
}

function startRow(view) {
  const f = view.keyFrom;
  const machine = spaces().find((s) => s.id === f?.space)?.machine ?? "local";
  const ids = [`pane-${f?.pane}`, `tab-${f?.tab}`, `space-${f?.space}`, `machine-${machine}`];
  return ids.find((id) => view.rows.some((r) => r.id === id)) ?? view.rows[0]?.id ?? null;
}

function nearest(before, rows, id) {
  const drawn = new Set(rows.map((r) => r.id));
  const at = before.findIndex((r) => r.id === id);
  for (let d = 1; at >= 0 && d < before.length; d++) {
    for (const i of [at + d, at - d]) if (drawn.has(before[i]?.id)) return before[i].id;
  }
  return rows[0]?.id ?? null;
}

const showsCursor = (view) => view.keys && (view.keyHandle.is_focused() || Boolean(shared("leader.state")));

// at: the row's child index in its scroll area; space: the space whose child of the list holds it;
// parent: the row it is drawn under.
function keyRow(view, t, id, { area = null, at = null, space = null, parent = null, enter = null, fold = null } = {}) {
  const index = area === "agents" ? view.rowsNow.filter((r) => r.area === "agents").length : at;
  view.rowsNow.push({ id, area, at: index, space, parent, enter, fold });
  return (el) => el.border(CURSOR_BORDER).border_color(showsCursor(view) && view.cursor === id ? t.accent : NO_BORDER);
}

// Whether it ran a pane.focus.
function handTo(f) {
  if (f?.pane) run("pane.focus", { pane: f.pane });
  else if (f?.terminal) run("pane.focus", { terminal: f.terminal });
  else return false;
  return true;
}

// A run takes effect after the key that ran it, so focused() names the pane
// to go to only where the row's space and tab are shown already.
function enterTab(w, tab, show) {
  const shown = w.active && Boolean(tab?.active);
  show();
  // herdr hands the keyboard to the focused pane of the tab this shows.
  if (!shown || handTo(focused())) return true;
  notify({ title: `${w.name} has no pane to go to`, level: "info" });
  return false;
}

const spaceKey = (view, t, w) => keyRow(view, t, `space-${w.id}`, {
  area: "spaces", space: w.id, parent: `machine-${w.machine ?? "local"}`,
  enter: () => enterTab(w, w.tabs.find((tab) => tab.active), () => run("space.select", { id: w.id })),
  fold: narrow() ? null : (cx) => toggleOpen(view, w, cx),
});

function machineKey(view, t, m, at, login) {
  const fold = (cx) => {
    view.folded.has(m) ? view.folded.delete(m) : view.folded.add(m);
    localStorage.setItem("machines.folded", JSON.stringify([...view.folded]));
    cx.notify();
  };
  return keyRow(view, t, `machine-${m ?? "local"}`, { area: "spaces", at, fold, enter: login ? () => run("app.settings", { section: "machines" }) : fold });
}

const foldAgents = (agents, id) => (cx) => {
  agents.folded.has(id) ? agents.folded.delete(id) : agents.folded.add(id);
  cx.notify();
};

// The head is built after the list's rows but drawn above them.
function agentsHeadKey(agents, t) {
  const draw = keyRow(agents.side, t, "agents-head", { enter: (cx) => agents.toggle(cx), fold: (cx) => agents.toggle(cx) });
  const rows = agents.side.rowsNow;
  const first = rows.findIndex((r) => r.area === "agents");
  if (first >= 0) rows.splice(first, 0, rows.pop());
  return draw;
}

const groupKey = (agents, t, id) => keyRow(agents.side, t, id, { area: "agents", enter: foldAgents(agents, id), fold: foldAgents(agents, id) });

// The agents block draws a group's header before its agents and an agent before its helpers.
const drawnLast = (agents, test) => agents.side.rowsNow.filter((r) => r.area === "agents" && test(r)).at(-1)?.id;

const agentKey = (agents, t, a, fold) => keyRow(agents.side, t, `ag-${a.address}`, {
  area: "agents", parent: drawnLast(agents, (r) => !/^(ag|sub)-/.test(r.id)) ?? "agents-head",
  enter: () => handTo({ pane: shownOf(agents.side, a.pane) }),
  fold,
});

const subKey = (agents, t, k) => keyRow(agents.side, t, `sub-${k.address}`, {
  area: "agents", parent: drawnLast(agents, (r) => r.id.startsWith("ag-")),
  enter: () => (agents.listed.has(k.address) ? handTo({ terminal: k.address }) : agents.peek(k.address)),
});

// Runs last in a render, when every row has said where it is.
function keyboard(view, root) {
  const before = view.rows;
  view.rows = view.rowsNow;
  view.rowsNow = [];
  if (view.keys && !view.rows.some((r) => r.id === view.cursor)) {
    view.cursor = view.cursor === null ? startRow(view) : nearest(before, view.rows, view.cursor);
    view.redraw = true;
  }
  return view.keys ? root.track_focus(view.keyHandle).on_key_down((e, cx) => pressKey(view, e, cx)) : root;
}

function reveal(view, row) {
  const at = row.space === null ? row.at : view.keyAt.get(row.space);
  if (at === null || at === undefined) return;
  if (row.area === "agents") view.agentsScroll.scroll_to_item(at);
  else if (row.area === "spaces") view.scroll.scroll_to_item(at);
}

function cameFrom(f) {
  if (f?.pane) return panes().some((p) => p.pane === f.pane) ? { pane: f.pane } : null;
  return f?.terminal && terminals().some((k) => k.address === f.terminal) ? { terminal: f.terminal } : null;
}

function moveTo(view, next, cx) {
  if (!next) return;
  view.cursor = next.id;
  reveal(view, next);
  cx.notify();
}

const move = (view, by, cx) => moveTo(view, view.rows[view.rows.findIndex((r) => r.id === view.cursor) + by], cx);

function step(view, by, cx) {
  const next = view.rows.findIndex((r) => r.id === view.cursor) + by;
  if (next < 0 || next >= view.rows.length) return passes(view, by > 0 ? "down" : "up");
  return move(view, by, cx);
}

function foldingRow(view, row) {
  let r = row;
  while (r && !r.fold) r = view.rows.find((x) => x.id === r.parent);
  return r ?? null;
}

function foldNearest(view, row, cx) {
  const target = foldingRow(view, row);
  if (!target) return false;
  if (target !== row) moveTo(view, target, cx);
  return target.fold(cx);
}

function firstRow(view, cx) {
  const now = Date.now();
  const second = view.gAt !== null && now - view.gAt <= GG_WINDOW;
  view.gAt = second ? null : now;
  if (second) return passes(view, "first") || moveTo(view, view.rows[0], cx);
}

// Each returns whether the side bar lets go of the keyboard.
const KEY_ACTIONS = {
  down: (view, row, cx) => step(view, 1, cx),
  up: (view, row, cx) => step(view, -1, cx),
  first: (view, row, cx) => firstRow(view, cx),
  last: (view, row, cx) => passes(view, "last") || moveTo(view, view.rows.at(-1), cx),
  fold: foldNearest,
  enter: (view, row, cx) => row?.enter?.(cx) === true,
  back: (view) => {
    if (!handTo(cameFrom(view.keyFrom))) run("pane.go", { direction: "right" });
    return true;
  },
  right: () => {
    run("pane.go", { direction: "right" });
    return true;
  },
};

function pressKey(view, e, cx) {
  const m = e.modifiers ?? {};
  if (m.control || m.alt || m.platform || m.function) return;
  cx.stop_propagation();
  const action = m.shift ? SHIFTED_MOVES[e.key] : KEY_MOVES[NAMED_KEYS.has(e.key) ? e.key : (e.key_char ?? e.key)];
  if (action !== "first") view.gAt = null;
  if (!action) return;
  try {
    if (KEY_ACTIONS[action](view, view.rows.find((r) => r.id === view.cursor), cx) === true) leaveKeys(view, cx);
  } catch (err) {
    console.log(err?.stack ?? String(err));
    notify({ title: `Side bar: ${e.keystroke ?? e.key} failed`, body: String(err?.message ?? err), level: "error" });
  }
}
// ---- end keys ----

// ---- parts: side-bar/main.js alone ----
// The personal layout shows the side bar as two copies, a block each, the
// spaces and the agents (props.part); a copy without a part draws both.
// README, "herdr app", says what each part keeps and how the keyboard and
// the agents' fold go between them.

const shows = (view, part) => view.part === null || view.part === part;

// Per part: the other part, its own localStorage keys and their loader, and
// where the other part's cursor lands when a key or "focus" goes past this one.
const PARTS = {
  spaces: { other: "agents", keys: [OPEN_KEY, MACHINES_FOLDED], load: loadFolds, hands: { down: "first", last: "last" } },
  agents: { other: "spaces", keys: [AGENTS_OPEN, HELPERS_FOLDED, PINS], load: (view) => view.agentsView.load(), hands: { up: "last", first: "first", focus: "start" } },
};

// Module code is shared by copies, so the other part's key handle is found here.
const COPIES = new Map();
const HAND = "side-bar.keys";

// localStorage is kept per mod and props, so what both parts read lives in shared().
const AGES = "side-bar.changed";

function readAges() {
  const value = shared(AGES);
  return value && typeof value === "object" && !Array.isArray(value) ? value : {};
}

function startPart(view, cx) {
  view.part = props()?.part ?? null;
  view.fitAsked = null;
  if (!PARTS[view.part] || props()?.sortMenu) return;
  COPIES.set(view.part, view);
  if (checking()) return;
  // shared.json outlives the run that made a hand-off.
  if (view.part === "spaces" && shared(HAND) !== null) setShared(HAND, null);
  takeOver(view, cx);
}

function leavePart(view) {
  if (COPIES.get(view.part) === view) COPIES.delete(view.part);
}

// `at`: "first", "last" or "start" (where a "focus" puts the cursor) in the other part.
function handOff(view, at) {
  const other = COPIES.get(PARTS[view.part].other);
  if (!other) return false;
  setShared(HAND, { to: other.part, at, from: view.keyFrom });
  other.keyHandle.focus();
  return true;
}

const passes = (view, action) => Boolean(PARTS[view.part]?.hands[action]) && handOff(view, PARTS[view.part].hands[action]);

function takeHand(view) {
  const hand = shared(HAND);
  if (hand?.to !== view.part) return;
  setShared(HAND, null);
  view.keys = true;
  view.keyFrom = hand.from ?? null;
  view.gAt = null;
  view.cursor = (hand.at === "first" ? view.rows[0]?.id : hand.at === "last" ? view.rows.at(-1)?.id : startRow(view)) ?? null;
  const row = view.rows.find((r) => r.id === view.cursor);
  if (row) reveal(view, row);
}

const AGENTS_BLOCK = "agents";
const agentsSizeKey = () => JSON.stringify(["side-bar.agents-size", shared("layout")]);

// The folded agents part's height: its header; in the rail its header and ».
export const foldedHeight = (collapsed) => (collapsed ? 4 + 26 + 28 : 36);

function keptSize() {
  const kept = shared(agentsSizeKey());
  return { weight: kept?.weight > 0 ? kept.weight : 1 };
}

// Unfolded the block has a weight (the layout's or a drag's), folded a px.
function fitAgents(view, collapsed) {
  const node = find(layout(), AGENTS_BLOCK);
  if (!node) return;
  const px = node.size?.px;
  let want = null;
  if (!view.agentsView.open && px !== foldedHeight(collapsed)) {
    if (px === undefined) setShared(agentsSizeKey(), node.size ?? { weight: 1 });
    want = { id: AGENTS_BLOCK, px: foldedHeight(collapsed) };
  } else if (view.agentsView.open && px !== undefined) want = { id: AGENTS_BLOCK, ...keptSize() };
  const asked = want && JSON.stringify(want);
  if (asked !== view.fitAsked && want) run("layout.resize", want);
  view.fitAsked = asked;
}

// herdr's localStorage file of a side bar copy without props, the one that drew both lists.
const OLD_STORE = "data/side-bar/store.json";
const TAKEN = "store-taken";
let oldStoreSaid = false;

function sayOldStore(path, what) {
  if (oldStoreSaid) return;
  oldStoreSaid = true;
  console.warn(`side-bar: ${path} ${what}: what the side bar kept there is not taken over`);
}

function takeOver(view, cx) {
  const { keys, load } = PARTS[view.part];
  if ([...keys, TAKEN].some((k) => localStorage.getItem(k) !== null)) return;
  cx.spawn(async (cx) => {
    const path = `${appHome()}/${OLD_STORE}`;
    let old;
    try {
      const text = await readTextFile(path);
      old = text === null ? null : JSON.parse(text);
      if (old !== null && (!old || typeof old !== "object" || Array.isArray(old))) throw new Error("not a JSON object");
    } catch (e) {
      sayOldStore(path, `cannot be read (${String(e?.message ?? e).split("\n")[0]})`);
      return;
    }
    localStorage.setItem(TAKEN, OLD_STORE);
    if (old === null) {
      sayOldStore(path, "is missing");
      return;
    }
    for (const k of keys) if (typeof old[k] === "string" && localStorage.getItem(k) === null) localStorage.setItem(k, old[k]);
    load(view);
    mergeAges(old.changed);
    cx.notify();
  });
}

// The first render may have stamped an agent already: of the same state the older stamp wins.
function mergeAges(text) {
  let old;
  try { old = JSON.parse(text ?? "{}"); } catch { return; }
  if (!old || typeof old !== "object" || Array.isArray(old)) return;
  const now = readAges();
  const merged = { ...now };
  for (const [a, c] of Object.entries(old)) {
    if (typeof c?.s !== "string" || !Number.isFinite(c?.at)) continue;
    if (!now[a] || (now[a].s === c.s && c.at < now[a].at)) merged[a] = c;
  }
  setShared(AGES, merged);
}
// ---- end parts ----

export default class Spaces extends View {
  init(_props, cx) {
    startPart(this, cx);
    this.agentsView = new Agents(this);
    this.agentsView.init(_props, cx);
    if (props()?.sortMenu) return;
    compareAtStart(cx, { by: "side-bar", name: "spaces mod", shipped: "mods/spaces/main.js", base: "mods/side-bar/upstream/main.js", ours: "mods/side-bar" });
    startTree(this);
    startFigures(this, cx);
    startKeys(this, cx);
    cx.spawn(async (cx) => {
      for (;;) {
        const command = await nextCommand();
        if (command === JUMP && shows(this, "agents")) this.agentsView.jumpOldestWaiting();
        else if (command === "focus") takeKeys(this, cx);
        cx.notify();
      }
    });
    this.git = {}; // where() -> { name, branch, ahead, behind, repo, linked }, null: not a repo
    this.checked = {}; // where() -> when it was last looked at
    this.unsure = new Set(); // where()s git couldn't answer for (a machine away)
    this.pending = new Set(); // where()s to look at next
    this.busy = {}; // pane -> an agent working or a program in front of its shell
    this.ready = {}; // machine -> its layout was readable at the last look
    this.at = {}; // space -> its where() at the last look
    this.watching = new Map(); // local repos' pending folder watches
    // Spaces made while this runs wait (at most a moment) for their git, so a
    // worktree appears under its repo instead of jumping there.
    this.shown = new Set(spaces().map((s) => s.id));
    this.born = {};
    this.pressed = null;
    this.over = null;
    this.scroll = ScrollHandle.new(); // the list's position: the active space is brought into view through it
    this.activeAt = -1; // the active space's place among the list's children (headers and rows), -1 when not drawn
    this.machines = [];
    try {
      this.reconnecting = JSON.parse(localStorage.getItem("machines.reconnecting") ?? "{}");
      if (!this.reconnecting || typeof this.reconnecting !== "object" || Array.isArray(this.reconnecting)) this.reconnecting = {};
      for (const state of Object.values(this.reconnecting)) state.busy = false;
    } catch { this.reconnecting = {}; }
    if (!shows(this, "spaces")) return;
    this.refreshMachines(cx);
    cx.timer.every(15000, () => (this.machinesOwed = true));
    // Refresh only when the refs could have changed (see `due`).
    cx.timer.every(250, (cx) => this.checkNew(cx));
  }

  async close() {
    leavePart(this);
  }

  checkNew(cx) {
    const now = Date.now();
    const sp = spaces();
    for (const s of sp) if (!this.shown.has(s.id)) this.born[s.id] ??= now;
    const due = this.due(now, sp, panes());
    if (due.size) this.refreshGit(due, cx);
    if (sp.some((s) => !this.shown.has(s.id)) || this.orderingDue(now)) cx.notify();
    if (this.machinesOwed && window()?.visible !== false) {
      this.machinesOwed = false;
      this.refreshMachines(cx);
    }
    watchPairs(this, cx);
  }

  // Places whose git could have changed: new ones (a new space, a cd), where a
  // command or an agent's turn just ended (a checkout, a commit, edits), those on
  // a machine that is back, and repos in view whose fallback is due.
  due(now, sp, ps) {
    // Moved there: what it knew of that place may be old.
    const at = {};
    for (const s of sp) at[s.id] = where(s, ps);
    const keys = new Set(Object.values(at).filter((k) => JSON.parse(k)[1]));
    for (const k of Object.keys(this.git)) if (!keys.has(k)) {
      delete this.git[k];
      delete this.checked[k];
      this.unsure.delete(k);
    }
    const repos = new Set(Object.values(this.git).filter(Boolean).map((g) => g.repo));
    for (const [repo, pending] of this.watching) if (!repos.has(JSON.stringify([null, repo]))) {
      this.watching.delete(repo);
      pending.cancel();
    }
    const due = new Set([...keys].filter((k) => !(k in this.git)));
    for (const [id, k] of Object.entries(at)) if (this.at[id] && this.at[id] !== k && keys.has(k)) due.add(k);
    this.at = at;
    const spaceOf = {};
    for (const s of sp) for (const t of s.tabs ?? []) spaceOf[t.id] = s;
    const busy = {};
    for (const p of ps) {
      if (!p.terminal || !spaceOf[p.tab]) continue;
      busy[p.pane] = p.status === "working" || !(p.program?.shell || p.program?.agent);
      if (this.busy[p.pane] && !busy[p.pane]) this.sameRepo(at[spaceOf[p.tab].id], keys).forEach((k) => due.add(k));
    }
    this.busy = busy;
    for (const m of machines()) {
      const ready = m.layout === "ready";
      if (ready && this.ready[m.name] === false) for (const k of keys) if (JSON.parse(k)[0] === m.name) due.add(k);
      this.ready[m.name] = ready;
    }
    if (window().active) {
      for (const k of keys) {
        const asks = this.git[k] || this.unsure.has(k);
        if (asks && !this.folded.has(JSON.parse(k)[0]) && now - (this.checked[k] ?? 0) > FALLBACK) due.add(k);
      }
    }
    return due;
  }

  // `key` and the other places in its repo (a commit there moves their ahead/behind).
  sameRepo(key, keys) {
    const repo = this.git[key]?.repo;
    return [key, ...(repo ? [...keys].filter((k) => this.git[k]?.repo === repo) : [])];
  }

  refreshMachines(cx) {
    cx.spawn(async cx => {
      try { const r = await hc(["machine", "ls", "--json"]); if (r.code === 0) this.machines = (JSON.parse(r.stdout).machines ?? []).filter((m) => !m.temporary); } catch {}
      cx.notify();
    });
  }

  rebuilt(machine) {
    return machine?.state === "unreachable" && /^a different core answers there \("[^"]+"\)$/.test(machine.why ?? "");
  }

  reconnect(machine, cx) {
    const name = machine.name;
    if (this.reconnecting[name]?.busy) return;
    const state = this.reconnecting[name] ??= { machine, removed: false };
    state.busy = true;
    state.error = null;
    localStorage.setItem("machines.reconnecting", JSON.stringify(this.reconnecting));
    cx.notify();
    cx.spawn(async cx => {
      try {
        const ask = async args => {
          const r = await hc([...args, "--json"]);
          if (r.code !== 0) {
            let error;
            try { error = JSON.parse(r.stdout || r.stderr).error?.message; } catch {}
            throw new Error(error || r.stderr || r.stdout || "Couldn't connect.");
          }
        };
        if (!state.removed) {
          await ask(["machine", "rm", name]);
          state.removed = true;
          localStorage.setItem("machines.reconnecting", JSON.stringify(this.reconnecting));
        }
        const args = ["machine", "add"];
        if (machine.via) args.push("--via", machine.target);
        else args.push(machine.target);
        args.push("--name", name);
        if (machine.session) args.push("--session", machine.session);
        if (machine.temporary) args.push("--temp");
        await ask(args);
        this.folded.delete(name);
        localStorage.setItem("machines.folded", JSON.stringify([...this.folded]));
        delete this.reconnecting[name];
      } catch (e) {
        state.error = String(e.message ?? e);
        state.busy = false;
      }
      localStorage.setItem("machines.reconnecting", JSON.stringify(this.reconnecting));
      this.refreshMachines(cx);
      cx.notify();
    });
  }

  // One look at a time, each place once however often it was asked for meanwhile.
  refreshGit(keys, cx) {
    for (const k of keys) this.pending.add(k);
    if (this.refreshing) return;
    this.refreshing = true;
    cx.spawn(async (cx) => {
      while (this.pending.size) {
        const keys = [...this.pending];
        this.pending.clear();
        let next = 0;
        await Promise.all(Array.from({ length: Math.min(AT_ONCE, keys.length) }, async () => {
          while (next < keys.length) await this.check(keys[next++], cx);
        }));
      }
      this.refreshing = false;
      cx.notify();
    });
  }

  // One place's git: branch, ahead/behind, its repo.
  async check(key, cx) {
    const [on, cwd] = JSON.parse(key);
    this.checked[key] = Date.now();
    this.unsure.delete(key);
    try {
      // Ref-only reads avoid scanning the worktree or waking its index watch.
      // Two reads: a folder name may itself contain a newline.
      const [r, common] = await both(
        exec("env", ["LC_ALL=C", "git", ...READ, "rev-parse", "--path-format=absolute", "--show-toplevel"], { cwd, on }),
        exec("env", ["LC_ALL=C", "git", ...READ, "rev-parse", "--path-format=absolute", "--git-common-dir"], { cwd, on }),
      );
      if (r.code !== 0 || common.code !== 0) {
        // Only git's own "no" is remembered as no repo; anything else is asked again.
        if (!/not a git repository/i.test(r.code !== 0 ? r.stderr : common.stderr)) {
          this.unsure.add(key);
          this.git[key] ??= null;
          sayRefused(this, key, r.code !== 0 ? r : common);
        } else this.git[key] = null;
        return;
      }
      // The repo's own .git folder names it; a worktree's top differs from it.
      const top = r.stdout.replace(/\n$/, ""), repo = common.stdout.replace(/\n$/, "");
      const [branch, counts] = await both(
        exec("git", [...READ, "symbolic-ref", "-q", "HEAD"], { cwd, on }),
        exec("git", [...READ, "rev-list", "--left-right", "--count", "HEAD...@{upstream}"], { cwd, on }),
      );
      const name = repoName(repo);
      const [ahead, behind] = counts.code === 0 ? counts.stdout.trim().split(/\s+/).map(Number) : [0, 0];
      const info = { name, branch: branch.code === 0 ? branch.stdout.trim().replace(/^refs\/heads\//, "") : "(detached)", ahead, behind, repo: JSON.stringify([on, repo]), linked: repo !== `${top}/.git` };
      this.git[key] = info;
      if (!on) this.watch(repo, cx);
    } catch {
      // Couldn't ask (the machine is away): keep what it showed, look again later.
      this.git[key] ??= null;
      this.unsure.add(key);
    }
  }

  watch(repo, cx) {
    if (this.watching.has(repo)) return;
    const pending = watchFolder(repo);
    this.watching.set(repo, pending);
    cx.spawn(async (cx) => {
      let current = pending;
      try {
        for (;;) {
          await current;
          if (this.watching.get(repo) !== current) return;
          const mine = JSON.stringify([null, repo]);
          const keys = Object.keys(this.git).filter((k) => this.git[k]?.repo === mine);
          if (!keys.length) break;
          this.refreshGit(keys, cx);
          current = watchFolder(repo);
          this.watching.set(repo, current);
        }
      } catch {}
      if (this.watching.get(repo) === current) this.watching.delete(repo);
    });
  }

  menu(w) {
    // A popup is as tall as its items; height is only the most.
    openOverlay({ mod: "menu", kind: "popup", width: 200, height: 260, props: { tab: "space", target: { id: w.id } } });
  }

  orderingDue(now) {
    return this.ordering && now - this.ordering.at >= 1000
      && this.ordering.machines.every(name => machines().some(m => m.name === name && m.layout === "ready"));
  }

  // Spaces in order, each worktree space moved under its main checkout's.
  ordered() {
    const sp = spaces(), ps = panes();
    const ready = (w) => this.shown.has(w.id) || where(w, ps) in this.git || Date.now() - (this.born[w.id] ??= Date.now()) > 1500;
    for (const w of sp) if (!this.shown.has(w.id) && ready(w)) this.shown.add(w.id);
    const list = sp.map((w, i) => ({ w, i, g: this.git[where(w, ps)] ?? null }));
    const mains = new Set(list.filter((r) => r.g && !r.g.linked).map((r) => r.g.repo));
    const nested = (r) => r.g?.linked && mains.has(r.g.repo);
    const out = [];
    const placed = new Set(); // repos whose worktrees are listed (under the first of its spaces)
    for (const r of list) {
      if (nested(r)) continue;
      out.push({ ...r, tree: null });
      if (!r.g || r.g.linked || placed.has(r.g.repo)) continue;
      placed.add(r.g.repo);
      const kids = list.filter((k) => nested(k) && k.g.repo === r.g.repo);
      kids.forEach((k, n) => out.push({ ...k, tree: n === kids.length - 1 ? "└─" : "├─" }));
    }
    // Simulate the batch so later indexes include earlier moves. An attempted
    // write can lose a sync conflict: allow the echo to settle before retrying.
    const order = sp.map(w => w.id);
    const target = out.map(r => r.w.id);
    const key = JSON.stringify([order, target, machines()]);
    if (order.every((id, i) => id === target[i])) {
      this.ordering = null;
    } else if (this.ordering?.key !== key || this.orderingDue(Date.now())) {
      const moved = new Set();
      this.ordering = { key, at: Date.now(), machines: [] };
      for (let i = 0; i < out.length; i++) {
        const from = order.indexOf(out[i].w.id);
        if (from === i) continue;
        run("space.move", { id: out[i].w.id, index: i + 1 });
        moved.add(out[i].w.machine ?? null);
        order.splice(i, 0, order.splice(from, 1)[0]);
      }
      this.ordering.machines = [...moved];
    }
    return out.filter(r => this.shown.has(r.w.id));
  }

  // The rows, under a header per machine once one isn't this computer.
  grouped(t, collapsed) {
    const rows = this.ordered();
    const draw = (r) => {
      const fill = markFill(t, (shared("space.colors") ?? {})[r.w.id]);
      return collapsed ? this.compact(r, t, fill) : withTabs(this, r, t, this.row(r, t, fill));
    };
    // Where the active space's row lands among the children this returns: the list scrolls by its direct
    // children, and machine headers, login notes and loading rows count too.
    this.activeAt = -1;
    this.keyAt = new Map();
    let before = 0;
    const remote = [...new Set([...rows.map(r => r.w.machine).filter(Boolean), ...this.machines.map(m => m.name), ...Object.keys(this.reconnecting)])].sort();
    const loading = m => {
      const layout = machines().find(k => k.name === m)?.layout;
      return layout === "loading" || (!layout && this.machines.some(k => k.name === m && k.state === "connected"))
        || spaces().some(s => (s.machine ?? null) === m && !this.shown.has(s.id));
    };
    const loadingRow = m => h_flex().id(`machine-loading-${m ?? "local"}`).h(28).flex_none().px(collapsed ? 0 : 8).items_center().when(collapsed, el => el.justify_center()).text_size(12).text_color(t.dim).child(collapsed ? "…" : "Loading…");
    if (!remote.length) {
      if (loading(null) && !rows.length) return [loadingRow(null)];
      this.activeAt = rows.findIndex(r => r.w.active);
      rows.forEach((r, i) => this.keyAt.set(r.w.id, i));
      return rows.map(draw);
    }
    const machineNames = [null, ...remote];
    return machineNames.flatMap((m) => {
      const mine = rows.filter((r) => (r.w.machine ?? null) === m);
      const repair = this.reconnecting[m];
      const machine = this.machines.find(k => k.name === m) ?? repair?.machine;
      const connected = !m || machine?.state === "connected";
      const rebuilt = this.rebuilt(machine) || !!repair;
      const login = machine?.state === "needs_login" ? `hc machine login ${m}` : null;
      const folded = this.folded.has(m);
      const icon = svg(`mods/workspace-chrome/${m ? "server" : "monitor"}.svg`).size(13).flex_none();
      const badge = div().absolute().right(-3).bottom(-2).size(6).rounded(3).border_1().border_color(t.chrome).bg(connected ? t.ansi2 : t.dim);
      const head = h_flex().id(`machine-${m ?? "local"}`).h(26).flex_none().px(collapsed ? 0 : 8).gap(7).items_center().text_size(11).text_color(t.dim)
        .when(collapsed, el => el.mt(4).w(RAIL_CELL).justify_center().rounded(6).tooltip(login ? `${m} needs a login: run ${login}. Click for Copy.` : m ? `${m} · ${connected ? "connected" : (machine?.state ?? "asleep").replace(/_/g, " ")}` : "This computer"))
        .cursor_pointer().hover(s => s.bg(t.hover))
        .map(machineKey(this, t, m, before, collapsed && login))
        .on_click((_e, cx) => {
          if (collapsed && login) { run("app.settings", { section: "machines" }); return; }
          folded ? this.folded.delete(m) : this.folded.add(m);
          localStorage.setItem("machines.folded", JSON.stringify([...this.folded]));
          cx.notify();
        })
        .when(machine?.keeps_running_after_logout === false, el => el.child(div().id(`machine-logout-${m}`)
          .flex_none().text_color(t.blocked).tooltip("Agents stop when you disconnect. Click for the fix.")
          .on_click((_e, cx) => { cx.stop_propagation(); openOverlay({ mod: "machine-add", kind: "dialog", width: 560 }); }).child("⚠")))
        .when(!collapsed, el => el.child(icon))
        .when(collapsed, el => el.child(div().relative().flex_none().child(icon).when(Boolean(m), el => el.child(badge))))
        .when(!collapsed, el => el.child(div().flex_1().truncate().child(m ?? "This computer"))
          .when(!connected && !rebuilt && !login, el => el.child(div().flex_none().child((machine?.state ?? "asleep").replace(/_/g, " "))))
          .when(rebuilt, el => el.child(h_flex().flex_none().gap(3).items_center()
            .child(div().max_w(140).truncate().child(repair?.error || "rebuilt ·"))
            .child(div().id(`machine-connect-${m}`).text_color(repair?.error ? t.blocked : t.muted)
              .hover(s => s.text_color(t.foreground))
              .tooltip(repair?.error || "This machine was rebuilt or replaced. Click to connect to the new one.")
              .on_click((_e, cx) => { cx.stop_propagation(); this.reconnect(machine, cx); })
              .child(repair?.busy ? "Connecting…" : "Connect"))))
          .when(connected, el => el.child(div().id(`machine-add-${m ?? "local"}`).flex_none().px(4).rounded(4).hover(s => s.bg(t.hover).text_color(t.foreground))
            .on_click((_e, cx) => { cx.stop_propagation(); run("space.new", { machine: m ?? "" }); }).child("+")))
          .child(div().size(6).rounded(3).flex_none().bg(connected ? t.ansi2 : t.dim))
          .child(svg(`mods/workspace-chrome/chevron-${folded ? "right" : "down"}.svg`).size(11).flex_none()));
      const empty = h_flex().id(`machine-new-${m ?? "local"}`).h(28).flex_none().px(collapsed ? 0 : 8).gap(7).items_center().rounded(7)
        .text_size(12).text_color(t.dim).hover(s => s.bg(t.hover).text_color(t.foreground))
        .on_click(() => run("space.new", { machine: m ?? "" }))
        .when(collapsed, el => el.w(RAIL_CELL).rounded(6).justify_center().tooltip(`New space on ${m ?? "this computer"}`)
          .child(h_flex().size(18).rounded(5).border_1().border_color(t.dim).items_center().justify_center()
            .child(svg("mods/workspace-chrome/plus.svg").size(10))))
        .when(!collapsed, el => el.child(svg("mods/workspace-chrome/plus.svg").size(12)).child("New space there"));
      if (!collapsed && rebuilt) { before += 1; return [head]; }
      const cell = collapsed ? railCell : (el) => el;
      const guidance = !collapsed && login ? [v_flex().px(8).pb(6).gap(3).flex_none()
        .child(div().text_size(11).text_color(t.blocked).child("needs a login: run"))
        .child(h_flex().gap(5).items_center()
          .child(div().flex_1().min_w(0).truncate().tooltip(login).text_size(11).text_color(t.muted).child(login))
          .child(div().id(`machine-login-copy-${m}`).flex_none().px(5).py(2).rounded(4)
            .text_size(11).text_color(t.foreground).bg(t.raised).cursor_pointer().hover(s => s.bg(t.hover))
            .on_click((_e, cx) => { cx.stop_propagation(); cx.write_to_clipboard(login); this.copiedLogin = login; cx.notify(); })
            .child(this.copiedLogin === login ? "Copied" : "Copy")))] : [];
      const items = [cell(head), ...guidance, ...(folded ? [] : mine.length ? mine.map(draw) : [loading(m) ? loadingRow(m) : cell(empty)])];
      const first = folded ? -1 : mine.findIndex(r => r.w.active);
      if (first >= 0) this.activeAt = before + 1 + guidance.length + first;
      mine.forEach((r, i) => this.keyAt.set(r.w.id, before + 1 + guidance.length + i));
      before += items.length;
      return items;
    });
  }

  // Only what's unusual, after the name: "herdr \u00b7 spike \u21912 \u21931". The repo or
  // branch goes when the name already says it (a worktree is named after its branch),
  // and master/main go: nearly every space is on one. When the row is full, it
  // and the name both start from their text's width and give way in proportion.
  gitTail(g, tree, name, t) {
    const raw = g.branch ?? "detached";
    const fullName = name.toLowerCase();
    const emoji = EMOJI.exec(name)?.[0];
    const label = emoji ? name.slice(emoji.length).trim().toLowerCase() : fullName;
    const same = (a) => {
      const text = a.toLowerCase();
      return text === fullName || text === label;
    };
    const branch = same(raw) || raw === "master" || raw === "main" ? "" : raw;
    const repo = tree || same(g.name) ? "" : g.name;
    const where = [repo, branch].filter(Boolean).join(" \u00b7 ");
    return h_flex()
      .flex_auto()
      .min_w(where ? SIDE_MIN : 0)
      .gap(5)
      .justify_end()
      .items_center()
      .text_size(11.5)
      .text_color(t.dim)
      .when(Boolean(where), (el) => el.child(div().min_w(0).truncate().child(where)))
      .when(g.ahead > 0, (el) => el.child(div().flex_none().text_color(t.ansi2).child(`\u2191${g.ahead}`)))
      .when(g.behind > 0, (el) => el.child(div().flex_none().text_color(t.ansi1).child(`\u2193${g.behind}`)));
  }

  row({ w, i, g, tree }, t, fill) {
    const on = w.active;
    const fromIndex = this.pressed === null ? -1 : spaces().findIndex(s => s.id === this.pressed);
    const emoji = EMOJI.exec(w.name)?.[0];
    const letters = lettersOn();
    return v_flex()
      .relative()
      .id(`space-${w.id}`)
      .px(8)
      .h(spaceRowH(this, w, tree)).pt(openGap(this, w))
      .flex_none()
      .justify_center()
      .rounded(8)
      .when(on, (el) => el.bg(t.selected))
      .when(!on, (el) => el.hover((s) => s.bg(t.hover)))
      .map(spaceKey(this, t, w))
      .when(this.pressed === w.id && this.over !== w.id, (el) => el.opacity(0.5))
      .when(this.pressed !== null && this.over === w.id && this.pressed !== w.id, (el) => el.child(
        div().absolute().left(0).right(0).h(2).bg(t.accent)
          .when(fromIndex < i, line => line.bottom(0))
          .when(fromIndex > i, line => line.top(0)),
      ))
      .on_mouse_down("left", () => {
        this.pressed = w.id;
        this.over = w.id;
        this.pressedShown = w.active;
      })
      .on_mouse_move((_e, cx) => {
        const source = spaces().find(s => s.id === this.pressed);
        const over = source && (source.machine ?? null) === (w.machine ?? null) ? w.id : null;
        if (this.pressed !== null && this.over !== over) {
          this.over = over;
          cx.notify();
        }
      })
      .on_mouse_up("left", (_e, cx) => {
        const from = this.pressed;
        const over = this.over;
        this.pressed = null;
        this.over = null;
        if (from !== null && over === w.id && from !== w.id) {
          const index = spaces().findIndex(s => s.id === w.id);
          if (index !== -1) run("space.move", { id: from, index: index + 1 });
        } else if (from === w.id && this.pressedShown) toggleOpen(this, w, cx);
        else if (from === w.id) run("space.select", { id: w.id });
        cx.notify();
      })
      .on_mouse_down("right", () => this.menu(w))
      .child(
        h_flex()
          .gap(9)
          .items_center()
          .when(Boolean(tree), el => el.pl(22).child(svg("mods/workspace-chrome/branch.svg").size(13).flex_none().text_color(t.dim)))
          .when(!tree && letters, el => el.child(letterMark(w.name, fill, 18, 10.5)))
          .when(!tree && !letters, el => el.child(h_flex().w(15).flex_none().items_center().justify_center()
            .child(emoji ? div().text_size(13).child(emoji) : div().size(9).rounded(3).bg(fill))))
          .child(div().flex_initial().min_w(SIDE_MIN).truncate().text_color(on ? t.foreground : t.muted).child(emoji && !tree ? w.name.slice(emoji.length).trimStart() : w.name))
          .child(g ? this.gitTail(g, tree, w.name, t) : div().flex_1())
          .children(spaceExtras(this, w, t)),
      );
  }

  compact({ w }, t, fill) {
    const emoji = EMOJI.exec(w.name)?.[0];
    return railCell(h_flex()
      .id(`space-${w.id}`)
      .relative()
      .w(RAIL_CELL)
      .h(26)
      .rounded(6)
      .justify_center()
      .items_center()
      .when(w.active, (el) => el.bg(t.selected))
      .when(!w.active, (el) => el.hover((s) => s.bg(t.hover)))
      .map(spaceKey(this, t, w))
      .on_click(() => run("space.select", { id: w.id }))
      .tooltip(w.name)
      // The same mark as the open list (the color dot a size up), so a folded space is still recognised.
      .child(lettersOn() ? letterMark(w.name, fill, 18, 10.5)
        : emoji ? div().text_size(14).child(emoji)
        : div().size(12).rounded(4).bg(fill).opacity(w.active ? 1 : 0.75))
      .child(div().absolute().right(2).text_size(10).text_color(tone(t, w.status)).child(glyph(w.status))));
  }

  render() {
    const t = theme();
    if (props()?.sortMenu) return this.agentsView.render();
    takeHand(this);
    this.panesNow = panes();
    this.usageNow = usageByTerminal();
    this.agentsNow = agents();
    const collapsed = narrow();
    if (this.part === "agents") {
      fitAgents(this, collapsed);
      return v_flex().size_full().min_h(0).bg(t.chrome).text_size(13).child(this.agentsView.render()).map((root) => keyboard(this, root));
    }
    const palette = ["ansi6", "ansi3", "ansi4", "ansi5", "ansi2", "ansi1"];
    const sp = spaces();
    const ids = new Set(sp.map(p => p.id));
    const kept = Object.fromEntries(Object.entries(shared("space.colors") ?? {}).filter(([id]) => ids.has(id)));
    let changed = Object.keys(kept).length !== Object.keys(shared("space.colors") ?? {}).length;
    for (const p of sp) {
      if (kept[p.id] || p.name === "~") continue;
      const uses = c => Object.values(kept).filter(v => v === c).length;
      kept[p.id] = palette.reduce((best, c) => uses(c) < uses(best) ? c : best);
      changed = true;
    }
    if (changed) setShared("space.colors", kept);
    const list = this.grouped(t, collapsed);
    // Bring the active space into view when it, or its place in the list, changes; a row already in view stays put.
    const active = sp.find(p => p.active)?.id;
    if (active !== this.revealed || this.activeAt !== this.revealedAt) {
      this.revealed = active;
      this.revealedAt = this.activeAt;
      if (this.activeAt >= 0) this.scroll.scroll_to_item(this.activeAt);
    }
    return v_flex().size_full().min_h(0).bg(t.chrome).text_size(13)
      .child(h_flex().h(31).pl(16).pr(10).items_center().justify_between().text_size(11.5).text_color(t.dim)
        .when(collapsed, el => el.pl(0).pr(0).justify_center())
        .when(!collapsed, el => el.child("Spaces").child(div().flex_1()).child(modeToggle(this, t)))
        .child(div().id("space-new").size(26).flex_none().flex().items_center().justify_center().rounded(6).hover(s => s.bg(t.hover).text_color(t.foreground))
          .on_click(() => run("space.new")).child(svg("mods/workspace-chrome/plus.svg").size(14))))
      .child(v_flex().flex_1().min_h(0).px(collapsed ? 0 : 8).pb(14).overflow_y_scrollbar().mode("always").track_scroll(this.scroll)
        // A block above (another mod's) growing, or the window resizing, shrinks this list and can push the active space out.
        .on_size_change((_size, cx) => { if (this.activeAt >= 0) { this.scroll.scroll_to_item(this.activeAt); cx.notify(); } })
        .on_mouse_up("left", (_e, cx) => { this.pressed = null; cx.notify(); })
        .children(list))
      .when(shows(this, "agents"), (el) => el.child(this.agentsView.render()))
      .map((root) => keyboard(this, root));
  }
}
