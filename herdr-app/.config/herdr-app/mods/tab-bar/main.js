import { View, div, svg, image } from "gpui-kit";
import { Button, h_flex, v_flex, Scrollbar, ScrollHandle } from "gpui-base";
import { appHome, checking, closeOverlay, exec, focused, notify, props, readTextFile, setShared, writeTextFile, spaces, panes, run, openOverlay, theme, window, shared, layout, settings, layoutOptions } from "herdr";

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

// ---- layer: the same in leader/main.js, tab-bar/main.js and focus-history/main.js, its code in herdr-mods' src/lasso/ui/layer.js ----
// (a mod here is one main.js: README, "herdr app"; tab-bar.test.mjs checks
// that the copies match.)

// ---- layer shape: the same in leader/main.js, tab-bar/main.js and focus-history/main.js, its code in herdr-mods' src/lasso/ui/layer.js ----
// The board layer (README, "herdr app") is a stack in the layout with a
// block that shows the lasso mod with props { layer: true } and a block
// that shows the shown tab. It is found by that shape, so its ids live in
// the layout alone.

function findNode(node, test) {
  if (!node || typeof node !== "object") return null;
  if (test(node)) return node;
  for (const child of node.children ?? []) {
    const found = findNode(child, test);
    if (found) return found;
  }
  return null;
}

function boardLayer(root) {
  const isBoard = (n) => n.content?.mod === "lasso" && n.content.props?.layer === true;
  const isTab = (n) => n.content?.tab === "active";
  const stack = findNode(root, (n) => n.type === "stack" && (n.children ?? []).some(isBoard) && n.children.some(isTab));
  if (!stack) return null;
  const board = stack.children.find(isBoard).id;
  return { stack: stack.id, board, tab: stack.children.find(isTab).id, shown: stack.active === board };
}
// ---- end layer shape ----

// layout.select leaves the keyboard where it was.
function showTab(layer, { keyboard = true } = {}) {
  try {
    run("layout.select", { stack: layer.stack, child: layer.tab });
  } catch (e) {
    notify({ title: `Could not show "${layer.tab}" in "${layer.stack}"`, body: String(e?.message ?? e), level: "error" });
    return;
  }
  if (!keyboard) return;
  const f = focused();
  const target = f?.pane ? { pane: f.pane } : f?.terminal ? { terminal: f.terminal } : null;
  if (!target) return;
  try {
    run("pane.focus", target);
  } catch (e) {
    const [kind, id] = Object.entries(target)[0];
    notify({ title: `Could not give ${kind} ${id} the keyboard`, body: String(e?.message ?? e), level: "error" });
  }
}

function leaveLayer(options) {
  const layer = boardLayer(layout());
  if (layer?.shown) showTab(layer, options);
}
// ---- end layer ----

// ---- board: the same in leader/main.js and tab-bar/main.js ----
// (a mod here is one main.js: README, "herdr app"; tab-bar.test.mjs checks
// that both copies match.)

function toggleBoard() {
  const layer = boardLayer(layout());
  if (layer?.shown) return leaveLayer();
  if (layer) return showBoard(layer);
  if (shared("layout") === "personal") {
    notify({ title: "The personal layout has no board layer", body: "layouts/personal.json needs a stack with the shown tab and a board block whose props say layer", level: "error" });
    return;
  }
  openBoard();
}

function showBoard(layer) {
  try {
    run("layout.select", { stack: layer.stack, child: layer.board });
  } catch (e) {
    notify({ title: `Could not show "${layer.board}" in "${layer.stack}"`, body: String(e?.message ?? e), level: "error" });
    return;
  }
  try {
    run("lasso.focus");
  } catch (e) {
    notify({ title: "Could not give the board the keyboard", body: String(e?.message ?? e), level: "error" });
  }
}

// Shows the board's tab ("Board", the lasso mod as its only pane) wherever
// it is, found by its pane, so a renamed tab is found too; or opens one in
// the shown space. pane.focus also shows its space and tab; a pane zoomed in
// that tab is unzoomed first, so the board shows.
function openBoard() {
  const board = panes().find((p) => p.mod === "lasso");
  if (!board) {
    run("tab.new", { name: "Board", mod: "lasso" });
    return;
  }
  const zoomed = panes().find((p) => p.tab === board.tab && p.zoomed);
  if (zoomed && zoomed.pane !== board.pane) run("pane.zoom", { pane: zoomed.pane });
  run("pane.focus", { pane: board.pane });
}
// ---- end board ----

// ---- buttons: tab-bar/main.js alone ----
// README, "herdr app", describes the mod.json "button" and settings.json.

const SETTINGS = "tab-bar/settings.json";
// Copies of this mod (the bar, its ⋮ popup) learn of a write through it.
const SETTINGS_SHARED = "tab-bar.settings";
const BOARD = "lasso";
const MORE = "more";
const MOD_ICON = "mods/tab-bar/mod.svg";
// A press becomes a drag only after this long and this far, as in
// better-tabs (munza/herdr-mods, Apache-2.0); a press held longer than
// DRAG_STALE_MS is not taken as a drag (its release may have fallen
// outside the window).
const DRAG_MS = 400;
const DRAG_PX = 12;
const DRAG_STALE_MS = 15000;
const MORE_WIDTH = 28;
// herdr's sheet-tabs gives Files and Changes these widths with their labels.
const LABELLED = new Map([["Files", 64], ["Changes", 86]]);
// The last folder may have no mod.json, so the script ends with exit 0.
const LIST_MODS = `for d in "$1"/*/; do [ -f "$d/mod.json" ] && basename "$d"; done; exit 0`;
const FILES_THERE = `for f; do [ -f "$f" ] && printf '%s\\n' "$f"; done; exit 0`;

const settingsPath = () => `${appHome()}/${SETTINGS}`;
const message = (e) => String(e?.message ?? e).split("\n")[0];

function builtInButtons() {
  return [
    { id: "files", label: "Files", icon: "mods/files/file.svg", action: { panel: "files" }, order: 10, builtIn: true },
    { id: "changes", label: "Changes", icon: "mods/changes/changes.svg", action: { panel: "changes" }, order: 20, builtIn: true },
    { id: BOARD, label: "Lasso", icon: "mods/tab-bar/board.svg", action: { board: true }, order: 30, builtIn: true },
  ];
}

const isObject = (v) => Boolean(v) && typeof v === "object" && !Array.isArray(v);
const isText = (v) => typeof v === "string" && Boolean(v.trim());
const iconProblem = (value) => (!isText(value) ? "is empty" : value.startsWith("/") || value.split("/").includes("..") ? 'is absolute or has a ".." part' : null);

// svg() and image() take a path under the app's folder.
function iconPath(value, mod = null) {
  if (iconProblem(value)) return null;
  if (mod) return `mods/${mod}/${value}`;
  if (value.includes("/")) return value;
  return `icons/${value.replace(/\.svg$/i, "")}.svg`;
}

function declaredButton(mod, json) {
  const b = json?.button;
  if (b === undefined) return null;
  const said = (why) => `mods/${mod}/mod.json, "button": ${why}`;
  const bad = (why) => ({ problem: said(`${why}; no button`) });
  if (!isObject(b)) return bad("is not an object");
  if (!isText(b.label)) return bad('"label" is empty or not text');
  if (b.icon !== undefined && typeof b.icon !== "string") return bad('"icon" is not text');
  if (b.order !== undefined && !Number.isFinite(b.order)) return bad('"order" is not a number');
  const a = b.action;
  let action;
  if (a === "panel") action = { panelMod: mod };
  else if (a === "open") action = { open: mod };
  else if (isObject(a) && isText(a.command) && (a.args === undefined || isObject(a.args))) action = { command: a.command, args: a.args ?? {} };
  else return bad('"action" is neither "panel" nor "open" nor { "command", "args" }');
  const iconWrong = b.icon === undefined ? null : iconProblem(b.icon);
  return { button: { id: mod, label: b.label, icon: iconPath(b.icon, mod), action, order: b.order ?? 100 }, problem: iconWrong && said(`"icon" ${iconWrong}; the icon is ignored`) };
}

async function sh(script, args) {
  const r = await exec("sh", ["-c", script, "tab-bar", ...args]);
  if (r.code !== 0) throw new Error(r.stderr.trim() || `sh exited ${r.code}`);
  return r.stdout;
}

async function scanMods() {
  const dir = `${appHome()}/mods`;
  let names;
  try {
    names = (await sh(LIST_MODS, [dir])).split("\n").filter(Boolean);
  } catch (e) {
    return { buttons: [], problems: [], failed: `Cannot list ${dir}: ${message(e)}` };
  }
  const taken = new Set(["tab-bar", ...builtInButtons().map((b) => b.id)]);
  const buttons = [], problems = [];
  for (const mod of names.filter((n) => !taken.has(n))) {
    let json;
    try {
      json = JSON.parse(await readTextFile(`${dir}/${mod}/mod.json`));
    } catch {
      continue;
    }
    const found = declaredButton(mod, json);
    if (found?.problem) problems.push(found.problem);
    if (found?.button) buttons.push(found.button);
  }
  return { buttons, problems, failed: null };
}

function parseSettings(text) {
  const broken = (why) => ({ value: {}, problem: why });
  if (text === null) return { value: {}, problem: null };
  let v;
  try {
    v = JSON.parse(text);
  } catch (e) {
    return broken(`not valid JSON (${message(e)})`);
  }
  if (!isObject(v)) return broken("not a JSON object");
  const unknown = Object.keys(v).filter((k) => !["order", "hidden", "buttons"].includes(k));
  if (unknown.length) return broken(`unknown key ${unknown.map((k) => `"${k}"`).join(", ")}`);
  for (const key of ["order", "hidden"]) {
    if (v[key] !== undefined && !(Array.isArray(v[key]) && v[key].every((id) => typeof id === "string"))) return broken(`"${key}" is not a list of button ids`);
  }
  if (v.buttons !== undefined) {
    if (!isObject(v.buttons)) return broken('"buttons" is not an object');
    for (const [id, o] of Object.entries(v.buttons)) {
      if (!isObject(o)) return broken(`"buttons"."${id}" is not an object`);
      const odd = Object.keys(o).filter((k) => !["label", "icon"].includes(k));
      if (odd.length) return broken(`"buttons"."${id}": unknown key ${odd.map((k) => `"${k}"`).join(", ")}`);
      for (const k of ["label", "icon"]) if (o[k] !== undefined && !isText(o[k])) return broken(`"buttons"."${id}"."${k}" is empty or not text`);
      const iconWrong = o.icon === undefined ? null : iconProblem(o.icon);
      if (iconWrong) return broken(`"buttons"."${id}"."icon" ${iconWrong}`);
    }
  }
  return { value: v, problem: null };
}

function adoptSettings(view, text, read, at = Date.now()) {
  view.settings = { text, value: read.value, problem: read.problem };
  view.settingsAt = at;
}

function sayBroken(problem) {
  notify({ title: "Tab bar: settings unusable", body: `${settingsPath()}: ${problem}. Until it is fixed and the bar starts again or writes it, the defaults hold; while it is unusable, the bar does not write it.`, level: "error" });
}

function arranged(buttons, value) {
  const rank = new Map((value.order ?? []).map((id, i) => [id, i]));
  return buttons.slice().sort((a, b) => (rank.get(a.id) ?? Infinity) - (rank.get(b.id) ?? Infinity) || a.order - b.order || a.label.localeCompare(b.label));
}

// The changes a drag or a pin makes, to the settings as the file holds them
// at the write. Ids of buttons the bar does not know move to the end, in
// their order, unless the mods could not be listed: then they keep their
// place. moved() follows better-tabs' placeToolbarAction (munza/herdr-mods,
// Apache-2.0).
function moved(buttons, id, target, { after = false, keepUnknown = false } = {}) {
  return (value) => {
    const ids = arranged(buttons, value).map((b) => b.id);
    const unknown = (value.order ?? []).filter((x) => !ids.includes(x));
    const order = (keepUnknown ? [...new Set([...(value.order ?? []), ...ids])] : ids).filter((x) => x !== id);
    let at = target === null ? 0 : order.indexOf(target);
    if (at < 0) at = order.length;
    else if (target !== null && after) at++;
    order.splice(at, 0, id);
    return { ...value, order: keepUnknown ? order : [...order, ...unknown], hidden: (value.hidden ?? []).filter((x) => x !== id) };
  };
}

const hiddenToo = (id) => (value) => ({ ...value, hidden: [...new Set([...(value.hidden ?? []), id])] });

async function saveSettings(view, change, cx) {
  const path = settingsPath();
  let why = null;
  for (let attempt = 0; attempt < 2; attempt++) {
    let text;
    try {
      text = await readTextFile(path);
    } catch (e) {
      why = `cannot be read (${message(e)})`;
      break;
    }
    const read = parseSettings(text);
    if (read.problem) {
      adoptSettings(view, text, read);
      why = read.problem;
      break;
    }
    const next = `${JSON.stringify(change(read.value), null, 2)}\n`;
    try {
      if (next !== text) await writeTextFile(path, next, text);
    } catch (e) {
      why = message(e);
      continue;
    }
    adoptSettings(view, next, parseSettings(next), Math.max(Date.now(), (shared(SETTINGS_SHARED)?.at ?? 0) + 1));
    await checkIcons(view, iconCandidates(view), cx);
    setShared(SETTINGS_SHARED, { text: next, at: view.settingsAt, icons: Object.fromEntries(view.icons) });
    cx.notify();
    return true;
  }
  notify({ title: "Tab bar: arrangement not saved", body: `${path}: ${why}`, level: "error" });
  cx.notify();
  return false;
}

async function checkIcons(view, paths, cx) {
  const fresh = [...new Set(paths)].filter((p) => p && !view.icons.has(p));
  if (!fresh.length) return;
  const home = appHome();
  let there;
  try {
    there = new Set((await sh(FILES_THERE, fresh.map((p) => `${home}/${p}`))).split("\n"));
  } catch (e) {
    notify({ title: "Tab bar: cannot look for the buttons' icons", body: `${message(e)}. A button shows the first of its icons already found, else its own icon (built-in) or the default one (mod); the bar looks again when a button is moved, hidden or pinned, or when it starts.`, level: "warning" });
    return;
  }
  for (const p of fresh) view.icons.set(p, there.has(`${home}/${p}`));
  const missing = fresh.filter((p) => !view.icons.get(p));
  if (missing.length) notify({ title: "Tab bar: button icons not found", body: missing.map((p) => `${home}/${p}`).join("\n"), level: "warning" });
  cx.notify();
}

const iconChoices = (b, over) => [iconPath(over?.icon), b.builtIn ? null : b.icon];

function iconCandidates(view) {
  const over = view.settings.value.buttons ?? {};
  return view.buttons.flatMap((b) => iconChoices(b, over[b.id]));
}

// The ⋮ popup is another copy of this mod, with props { menu }.
function startButtons(view, cx) {
  view.buttons = builtInButtons();
  view.icons = new Map();
  view.pressed = null;
  view.drop = null;
  view.scanFailed = false;
  adoptSettings(view, null, { value: {}, problem: null }, 0);
  const menu = props()?.menu;
  view.menu = menu ? { ...menu, buttons: [...menu.buttons], hidden: [...menu.hidden] } : null;
  if (view.menu) {
    view.buttons = view.menu.all;
    view.icons = new Map(Object.entries(view.menu.icons ?? {}));
    view.scanFailed = Boolean(view.menu.scanFailed);
  }
  if (view.menu || checking()) return;
  cx.spawn(async (cx) => {
    const [scan, text] = await Promise.all([scanMods(), readTextFile(settingsPath()).then((t) => ({ t }), (e) => ({ e }))]);
    if (text.e) {
      adoptSettings(view, null, { value: {}, problem: `cannot be read (${message(text.e)})` });
    } else {
      adoptSettings(view, text.t, parseSettings(text.t));
    }
    if (view.settings.problem) sayBroken(view.settings.problem);
    view.buttons = [...builtInButtons(), ...scan.buttons];
    if (scan.problems.length) notify({ title: "Tab bar: problems in the mods' buttons", body: scan.problems.join("\n"), level: "warning" });
    if (scan.failed) {
      view.scanFailed = true;
      notify({ title: "Tab bar: mod buttons missing until the next start", body: scan.failed, level: "warning" });
    }
    cx.notify();
    await checkIcons(view, iconCandidates(view), cx);
  });
}

function panelChild(body, action) {
  if (action.panel) return action.panel;
  if (action.panelMod) return (body?.children ?? []).find((c) => c.content?.mod === action.panelMod)?.id ?? null;
  return null;
}

function badgeOf(id) {
  const n = shared("mod-badges")?.[id];
  return typeof n === "number" && Number.isFinite(n) && n > 0 ? n : 0;
}

const iconElement = (path) => (/\.svg$/i.test(path) ? svg(path) : image(path)).size(14);

function shownButton(view, b) {
  const over = view.settings.value.buttons?.[b.id] ?? {};
  const icon = iconChoices(b, over).find((p) => p && view.icons.get(p) === true) ?? (b.builtIn ? b.icon : MOD_ICON);
  return { ...b, label: over.label ?? b.label, icon };
}

function act(b) {
  try {
    const a = b.action;
    if (a.board) return toggleBoard();
    if (a.open) return run("mod.open", { name: a.open });
    if (a.command) return run(a.command, a.args);
    const root = layout(), panel = find(root, "panel"), body = find(root, "panel-body");
    const child = panelChild(body, a);
    if (!child) {
      notify({ title: `No place for "${b.label}" in the side panel`, body: `No block of the layout's panel-body stack shows the mod ${a.panelMod}.`, level: "error" });
      return;
    }
    if (panel && !panel.hidden && body?.active === child) run("layout.hide", { id: "panel" });
    else {
      run("layout.select", { stack: "panel-body", child });
      run("layout.show", { id: "panel" });
    }
  } catch (e) {
    console.log(e?.stack ?? String(e));
    notify({ title: b.action.board ? "Lasso button failed" : `Button "${b.label}" failed`, body: message(e), level: "error" });
  }
}

function dragged(from, e) {
  const held = Date.now() - from.at;
  if (!from.point || !e?.position || held < DRAG_MS || held > DRAG_STALE_MS) return false;
  return Math.hypot(e.position.x - from.point.x, e.position.y - from.point.y) >= DRAG_PX;
}

const afterHalf = (e) => (e?.local_position?.x ?? 0) > (e?.bounds?.width ?? Infinity) / 2;

// The press is drawn again so the drop targets follow the pointer.
function press(view, what, e, cx) {
  view.pressed = { ...what, at: Date.now(), point: e?.position };
  view.drop = null;
  cx.notify();
}

function released(view, cx) {
  const from = view.pressed;
  view.pressed = null;
  if (view.drop) {
    view.drop = null;
    cx.notify();
  }
  return from;
}

// Where a drop lands while a drag of `kind` passes over `el`: `after` says
// on which side of `id`, null for nowhere.
function dropTarget(view, el, kind, id, after, mark) {
  const from = view.pressed;
  if (from?.[kind] === undefined) return el;
  const here = () => view.drop?.kind === kind && view.drop.id === id;
  const aim = (drop, cx) => {
    if (drop?.kind === view.drop?.kind && drop?.id === view.drop?.id && drop?.after === view.drop?.after) return;
    view.drop = drop;
    cx.notify();
  };
  return el
    .on_mouse_move((e, cx) => {
      const side = view.pressed === from ? after(from, e) : null;
      aim(side !== null && e.pressed_button === "left" && dragged(from, e) ? { kind, id, after: side } : null, cx);
    })
    .on_hover((over, cx) => {
      if (!over && here()) aim(null, cx);
    })
    .when(here(), (el) => mark(el, view.drop.after));
}

// better-tabs' DropLine (munza/herdr-mods, Apache-2.0), centred on the
// `gap` between two buttons or tabs; tab-scroll clips what lies outside it:
// before the first tab, and after the last one once the tabs fill the row.
function dropLine(t, { first = false, last = false, gap = 3 } = {}) {
  return (el, after) => el.relative().child(div().id("drop-line").absolute().top(2).bottom(2).w(2).rounded(1).bg(t.accent)
    .when(after, (el) => el.right(last ? 0 : -(gap + 2) / 2))
    .when(!after, (el) => el.left(first ? 0 : -(gap + 2) / 2)));
}

// A tab lands at the dropped-on tab's place, so after it when it comes
// from its left.
const tabTarget = (view, el, t, id, i, count) => dropTarget(view, el, "tab", id, (from) => (from.tab === i ? null : from.tab < i), dropLine(t, { first: i === 0, last: i === count - 1, gap: 0 }));

const releasedOutside = (e) => Boolean(e?.local_position && e.bounds) && (e.local_position.x < 0 || e.local_position.y < 0 || e.local_position.x >= e.bounds.width || e.local_position.y >= e.bounds.height);

// herdr hands a release to the window's observers before the elements under
// the pointer, which still need the press.
function endPresses(view, el) {
  return ["left", "right", "middle"].reduce((el, mouse) => el
    .on_mouse_up(mouse, (_e, cx) => released(view, cx))
    .on_window_mouse_up(mouse, (e, cx) => {
      if (releasedOutside(e)) released(view, cx);
    }), el);
}

// Buttons run on the release: their press may begin a drag.
function release(view, target, e, cx, all, mouse = "left") {
  const from = view.pressed;
  if (!from?.button || from.mouse !== mouse) return false;
  released(view, cx);
  if (mouse !== "left" || !dragged(from, e)) {
    const b = all.find((x) => x.id === from.button);
    if (from.button === target && b) act(b);
    return true;
  }
  const change = target === MORE ? hiddenToo(from.button) : target !== from.button ? moved(view.buttons, from.button, target, { after: afterHalf(e), keepUnknown: view.scanFailed }) : null;
  if (change) cx.spawn((cx) => saveSettings(view, change, cx));
  return true;
}

function badgeElement(t, n) {
  return div().px(5).h(16).flex().items_center().rounded(8).bg(t.accent).text_color(t.accent_foreground).text_size(10).font_semibold().child(n > 99 ? "99+" : String(n));
}

const chipWidth = (b, labels) => (labels ? LABELLED.get(b.label) ?? 38 + 7 * b.label.length : 32) + (badgeOf(b.id) ? 24 : 0) + 3;

function buttonChips(view, enabled) {
  const w = shared(SETTINGS_SHARED);
  if (typeof w?.text === "string" && w.text !== view.settings.text && w.at >= view.settingsAt) {
    adoptSettings(view, w.text, parseSettings(w.text), w.at);
    for (const [p, there] of Object.entries(w.icons ?? {})) if (!view.icons.has(p)) view.icons.set(p, there);
  }
  const all = arranged(view.buttons, view.settings.value)
    .filter((b) => !b.action.panel || enabled.includes(b.action.panel))
    .map((b) => shownButton(view, b));
  const hidden = new Set(view.settings.value.hidden ?? []);
  const bar = all.filter((b) => !hidden.has(b.id));
  const sum = (labels) => bar.reduce((n, b) => n + chipWidth(b, labels), 0);
  return { all, bar, hidden: all.filter((b) => hidden.has(b.id)), panelWidths: sum(true), iconWidths: sum(false) };
}

function buttonGroup(view, { all, bar: fitting, hidden }, { t, panel, body, labels, icons }) {
  const bar = icons ? fitting : [];
  const menu = icons ? hidden : all;
  const boardShown = Boolean(boardLayer(layout())?.shown);
  const chip = (b) => {
    const board = Boolean(b.action.board);
    const child = panelChild(body, b.action);
    const on = board ? boardShown : Boolean(child && panel && !panel.hidden && body?.active === child);
    const n = badgeOf(b.id);
    return h_flex().id(board ? "board-open" : `button-${b.id}`).h(28).px(9).gap(6).flex_none().items_center().rounded(7)
      .accessibility_label(b.label)
      .tooltip(b.label)
      .text_size(12.5)
      // While the board shows, the tabs mark no tab and its button carries
      // the mark: the accent.
      .when(board, (el) => el.text_color(on ? t.accent_foreground : t.muted).when(on, (el) => el.bg(t.accent)).hover((s) => (on ? s : s.bg(t.hover).text_color(t.foreground))))
      .when(!board, (el) => el.when(on, (el) => el.bg(t.selected)).text_color(on ? t.foreground : t.muted).hover((s) => s.bg(t.hover)))
      .map((el) => (board ? ["left", "right", "middle"] : ["left"]).reduce((el, mouse) => el
        .on_mouse_down(mouse, (e, cx) => {
          cx.stop_propagation();
          press(view, { button: b.id, mouse }, e, cx);
        })
        .on_mouse_up(mouse, (e, cx) => release(view, b.id, e, cx, all, mouse)), el))
      .map((el) => dropTarget(view, el, "button", b.id, (from, e) => (from.button === b.id ? null : afterHalf(e)), dropLine(t)))
      .child(iconElement(b.icon))
      .when(labels, (el) => el.child(b.label))
      .when(n > 0, (el) => el.child(badgeElement(t, n)));
  };
  const more = div().id("buttons-more").size(28).flex_none().flex().items_center().justify_center().rounded(6).text_color(t.muted)
    .hover((s) => s.bg(t.hover).text_color(t.foreground))
    .tooltip("More buttons; drop a button here to hide it")
    .accessibility_label("More buttons")
    .on_mouse_down("left", (_e, cx) => {
      cx.stop_propagation();
      view.pressed = { more: true };
    })
    .on_mouse_up("left", (e, cx) => {
      if (release(view, MORE, e, cx, all) || !view.pressed?.more) return;
      openOverlay({ mod: "tab-bar", kind: "popup", width: 240, height: Math.min(420, Math.max(1, menu.length) * 34 + 10), props: { menu: { buttons: menu, hidden: hidden.map((b) => b.id), listsAll: !icons, all: view.buttons, icons: Object.fromEntries(view.icons), scanFailed: view.scanFailed } } });
    })
    .map((el) => dropTarget(view, el, "button", MORE, () => false, (el) => el.bg(t.selected).border(1).border_color(t.accent)))
    .child("⋮");
  const panels = all.filter((b) => b.action.panelMod).map((b) => panelChild(body, b.action)).filter(Boolean);
  return { panels, element: h_flex().id("tab-buttons").flex_none().gap(3).items_center().children(bar.map(chip)).child(more) };
}

function renderMenu(view) {
  const t = theme();
  const close = () => closeOverlay(props()?.overlay);
  const rows = view.menu.buttons.slice().sort((a, b) => a.label.localeCompare(b.label));
  const hidden = new Set(view.menu.hidden);
  const row = (b) => {
    const n = badgeOf(b.id);
    return h_flex().id(`menu-${b.id}`).h(32).flex_none().px(8).gap(8).items_center().rounded(6).text_color(t.foreground)
      .hover((s) => s.bg(t.hover))
      .on_click(() => {
        close();
        act(b);
      })
      .child(iconElement(b.icon).flex_none())
      .child(div().flex_1().min_w(0).truncate().child(b.label))
      .when(n > 0, (el) => el.child(badgeElement(t, n)))
      .when(hidden.has(b.id), (el) => el.child(div().id(`pin-${b.id}`).size(22).flex_none().flex().items_center().justify_center().rounded(5).text_color(t.dim)
        .hover((s) => s.bg(t.selected).text_color(t.foreground))
        .tooltip("Show in the bar")
        .accessibility_label(`Show ${b.label} in the bar`)
        .on_click((_e, cx) => {
          cx.stop_propagation();
          cx.spawn(async (cx) => {
            if (!(await saveSettings(view, moved(view.buttons, b.id, null, { keepUnknown: view.scanFailed }), cx))) return;
            view.menu.hidden = view.menu.hidden.filter((id) => id !== b.id);
            if (!view.menu.listsAll) view.menu.buttons = view.menu.buttons.filter((x) => x.id !== b.id);
            cx.notify();
          });
        })
        .child(svg("mods/tab-bar/pin.svg").size(13))));
  };
  return v_flex().id("buttons-menu").size_full().p(5).gap(2).bg(t.popover).text_size(12.5)
    .when(rows.length === 0, (el) => el.child(h_flex().h(32).px(8).items_center().text_color(t.dim).child("No hidden buttons")))
    .children(rows.map(row));
}
// ---- end buttons ----

// ---- sheet: tab-bar/main.js alone, lines of herdr's sheet-tabs mod (mods/upstream/sheet-tabs/main.js) ----
// tab-bar.test.mjs checks them against that mod, as it checks the lines of
// render() that BAR_LINES marks as sheet-tabs'.
const TAB_HEIGHT = 35;

// Black or white text, whichever reads better on a program's background.
function inkOn(hex) {
  const lin = v => (v /= 255) <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  const [r, g, b] = [1, 3, 5].map(i => lin(parseInt(hex.slice(i, i + 2), 16)));
  const light = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  return (light + 0.05) / 0.05 >= 1.05 / (light + 0.05) ? "#000000" : "#ffffff";
}

function mix(background, foreground, weight) {
  return "#" + [1, 3, 5].map(i => {
    const base = parseInt(background.slice(i, i + 2), 16);
    const ink = parseInt(foreground.slice(i, i + 2), 16);
    return Math.round(base + (ink - base) * weight).toString(16).padStart(2, "0");
  }).join("");
}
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

function find(node, id) {
  if (node?.id === id) return node;
  for (const child of node?.children ?? []) {
    const found = find(child, id);
    if (found) return found;
  }
  return null;
}

// Same as the agents mod: drops a status glyph, keeps a leading bracket or quote.
const clean = (s) => (s ?? "").replace(/^[^\p{L}\p{N}\p{Ps}\p{Pi}]+/u, "").replace(/^\[ [!.] \] /, "").trim();

// A tab Herdr named (unnamed, or after its program) follows its agent's live
// title, as the agents list does; a name the person gave stays.
function label(tab, lead) {
  const prog = lead?.program?.name;
  const base = tab.named ? tab.name : prog ?? "Terminal";
  if (!lead?.program?.agent) return base;
  const live = clean(lead.title);
  // clean() would strip a path's leading ~ or /: test the title with only its status glyph gone.
  const path = /^[~/]|^[A-Za-z]:\\/.test((lead.title ?? "").replace(/^[^\p{L}\p{N}~/]+/u, ""));
  const telling = live && live !== lead.terminal && live !== prog && !path && !live.includes("@") && live.toLowerCase() !== lead.program.key;
  return (tab.name === prog || !tab.named) && telling ? live : base;
}

export default class Tabs extends View {
  init(_props, cx) {
    compareAtStart(cx, { by: "tab-bar", name: "tabs mod", shipped: "mods/tabs/main.js", base: "mods/tab-bar/upstream/main.js", ours: "mods/tab-bar" });
    startButtons(this, cx);
    this.pressed = null;
    this.scroll = ScrollHandle.new();
    try { this.panels = JSON.parse(localStorage.getItem("panels") ?? "{}"); } catch { this.panels = {}; }
    if (!this.panels || typeof this.panels !== "object" || Array.isArray(this.panels)) this.panels = {};
    this.swipe = { acc: 0, steps: 0, at: 0, last: 0 };
  }

  syncSidebar(sidebar) {
    const previous = this.sidebarMode;
    const mode = this.sidebarMode = sidebarMode();
    if (!sidebar) return;

    const width = sidebar.size?.px ?? DEFAULT_SIDEBAR_WIDTH;
    // Only on a switch from rail, or while hidden: a visible sidebar being dragged narrow is the user's.
    if (mode === "hide" && !expanded(width) && (previous === "rail" || sidebar.hidden)) {
      if (previous === "rail" && !sidebar.hidden) hideSidebar();
      const remembered = shared(sidebarWidthKey());
      resizeSidebar(expanded(remembered) ? remembered : DEFAULT_SIDEBAR_WIDTH);
    } else if (mode === "rail" && previous === "hide" && sidebar.hidden) {
      if (expanded(width)) setShared(sidebarWidthKey(), width);
      resizeSidebar(railWidth());
      showSidebar();
    }
  }

  // One tab per wheel notch. A touchpad or smooth-scrolling mouse sends many
  // small events per gesture: a short swipe or one smoothed notch (about
  // 25 px) switches one tab, a longer swipe keeps going a tab per 60 px, at
  // most one every 100 ms so each shows.
  wheel(e) {
    if (e.delta_lines) {
      if (e.delta_lines.y) run(e.delta_lines.y > 0 ? "tab.prev" : "tab.next");
      return;
    }
    const s = this.swipe, now = Date.now();
    // Phases often arrive only as moves (a macOS touchpad included): a pause
    // or a turn starts a new gesture.
    if (e.touch_phase === "started" || now - s.at > 250 || e.delta.y * s.acc < 0) Object.assign(s, { acc: 0, steps: 0 });
    s.at = now;
    s.acc += e.delta.y;
    const need = s.steps ? 60 : 20;
    if (Math.abs(s.acc) < need || now - s.last < 100) return;
    s.acc -= Math.sign(s.acc) * need;
    s.steps++;
    s.last = now;
    run(e.delta.y > 0 ? "tab.prev" : "tab.next");
  }

  // The side panel is remembered per space: switching shows that space's choice
  // (closed if it never had one), and opening or closing it records it.
  syncPanel(space, panel, body, enabled) {
    if (!space || !panel) return;
    const now = panel.hidden ? null : body?.active ?? null;
    if (space.id !== this.space) {
      const first = this.space === undefined;
      this.space = space.id; this.pending = null;
      if (!(first && !(space.id in this.panels))) {
        const stored = this.panels[space.id] ?? null, want = enabled.includes(stored) ? stored : null;
        if (want !== now) {
          this.pending = { want, until: Date.now() + 1000 };
          if (want) { run("layout.select", { stack: "panel-body", child: want }); run("layout.show", { id: "panel" }); }
          else run("layout.hide", { id: "panel" });
          return;
        }
      }
    }
    // Until the restore lands (or something else won), the old state isn't a choice.
    if (this.pending) {
      if (this.pending.want !== now && Date.now() < this.pending.until) return;
      this.pending = null;
    }
    if (this.panels[space.id] === now) return;
    this.panels[space.id] = now;
    localStorage.setItem("panels", JSON.stringify(this.panels));
  }

  render() {
    if (this.menu) return renderMenu(this);
    const t = theme();
    const space = spaces().find(p => p.active);
    const shown = space?.tabs ?? [];
    const active = shown.findIndex(tab => tab.active);
    const selected = shown[active]?.id;
    const allPanes = panes();
    const root = layout(), sidebar = find(root, "sidebar"), w = window();
    rememberWidth(root, sidebar);
    this.syncSidebar(sidebar);
    // With the sidebar gone the sheet would touch the window's edge: give it the same margin as on the right.
    const leftMargin = find(root, "sheet-left-margin");
    if (leftMargin && Boolean(leftMargin.hidden) === Boolean(sidebar?.hidden))
      run(sidebar?.hidden ? "layout.show" : "layout.hide", { id: "sheet-left-margin" });
    // Old saved rails and a dragged-narrow sidebar can be smaller than the window buttons.
    const lightsPadding = w?.platform === "macos" && w.titlebar === "none" && !w.fullscreen && root?.traffic_lights
      ? Math.max(0, (root.traffic_lights[0] + 64) / settings().zoom - (sidebar?.hidden ? 0 : sidebar?.size?.px ?? 0))
      : 0;
    if (selected !== this.selected || active !== this.selectedIndex) {
      this.selected = selected;
      this.selectedIndex = active;
      if (active >= 0) this.scroll.scroll_to_item(active);
    }
    const stop = (_e, cx) => cx.stop_propagation();
    const boardShown = Boolean(boardLayer(layout())?.shown);
    const tabs = boardShown ? shown.map(tab => ({ ...tab, active: false })) : shown;
    const panel = find(root, "panel"), body = find(root, "panel-body");
    const enabled = shared("workspace.panels") ?? ["files", "changes"];
    const windows = w?.platform === "windows";
    const rowWidth = (this.rowWidth ?? Infinity) / settings().zoom;
    const captions = w?.buttons ? 3 * (windows ? 28 : 22) + 2 * 8 + 16 : 0;
    const restore = sidebar?.hidden ? 28 : 0;
    const compact = rowWidth - Math.max(11, lightsPadding) - 12 - captions - restore - 28 - MORE_WIDTH < 90;
    const left = Math.max(compact ? 4 : 11, lightsPadding);
    const right = compact ? 4 : 12;
    const captionWidth = w?.buttons && compact ? 3 * 20 + 2 * 4 : captions;
    const tabRoom = rowWidth - left - right - restore - captionWidth - 28 - MORE_WIDTH;
    const chips = buttonChips(this, enabled);
    const { panelWidths, iconWidths } = chips;
    // Keep room for the active tab before giving any of it to the panels.
    const panelLabels = tabRoom >= 110 + panelWidths;
    const panelIcons = panelLabels || tabRoom >= 110 + iconWidths;
    const tabWidth = tabRoom - (panelLabels ? panelWidths : panelIcons ? iconWidths : 0);
    const narrowTab = tabWidth < 145;
    const button = (id, icon, label, action, round = false, size = round ? 22 : 28) => div().id(id).size(size).flex_none().flex().items_center().justify_center()
      .rounded(round ? size / 2 : 6).when(round, el => el.bg(t.raised)).text_color(t.muted).hover(s => s.bg(t.hover).text_color(t.foreground))
      .accessibility_label(label).tooltip(label).on_mouse_down("left", stop).on_click(action).child(icon);
    // A full-screen program that paints its own background (black, say) fills the sheet under the
    // active tab: the tab takes that color too, so it still reads as part of the sheet.
    const onSheet = allPanes.filter(p => p.tab === selected);
    const sheetColor = (onSheet.find(p => p.zoomed) ?? (onSheet.length === 1 ? onSheet[0] : null))?.program_background ?? null;
    const sheetInk = sheetColor && inkOn(sheetColor);
    const closeInk = sheetColor && mix(sheetColor, sheetInk, 0.78);
    const foot = side => svg(`mods/sheet-tabs/foot-${side}.svg`).size(9).absolute().bottom(0).text_color(sheetColor ?? t.background);
    const item = (c, i) => {
      const lead = panes().find(p => p.tab === c.id && p.program?.agent) ?? panes().find(p => p.tab === c.id);
      const program = lead?.program;
      const name = label(c, lead);
      const programSheet = c.active && sheetColor;
      const ink = c.active ? sheetInk ?? t.foreground : t.muted;
      const squeeze = c.active && narrowTab;
      const tab = h_flex().id(`tab-${c.id}`).h(TAB_HEIGHT).px(squeeze ? 4 : 13).gap(squeeze ? 4 : 7).rounded_t(9).items_center().flex_none().text_size(12.5)
        .when(c.active, el => el.bg(sheetColor ?? t.background).font_medium()
          .when(Number.isFinite(tabWidth), tab => tab.max_w(Math.max(0, tabWidth - (compact ? 0 : 18))).tooltip(name)))
        .when(!programSheet, el => el.hover(s => s.bg(t.hover)))
        .text_color(ink)
        .on_mouse_down("left", (e, cx) => { cx.stop_propagation(); press(this, { tab: i }, e, cx); if (e.click_count === 2) run("tab.rename", { id: c.id }); })
        .on_mouse_up("left", (e, cx) => {
          const from = released(this, cx);
          if (from && from.tab === undefined) return;
          if (from?.tab !== undefined && from.tab !== i && dragged(from, e)) run("tab.move", { id: shown[from.tab].id, index: space.tabs.findIndex(x => x.id === c.id) + 1 });
          else run("tab.select", { id: c.id });
        })
        .map(el => tabTarget(this, el, t, c.id, i, shown.length))
        .on_mouse_down("right", (_e, cx) => { cx.stop_propagation(); openOverlay({ mod: "menu", kind: "popup", width: 200, props: { tab: "tab", target: { id: c.id, space: space.id } } }); })
        .when(Boolean(program?.icon), el => el.child(div().flex_none().opacity(c.active ? 1 : 0.6)
          .child(program.tint ? svg(program.icon).size(14).text_color(ink) : image(program.icon).size(14))))
        .child(div().min_w(0).max_w(170).truncate().child(name))
        .when(!squeeze && Boolean(c.zoomed), el => el.child(svg("mods/pane/unzoom.svg").size(12).flex_none().text_color(t.accent)))
        .when(!squeeze && c.status === "working", el => el.child(svg("mods/workspace-chrome/spinner.svg").size(12).flex_none().text_color(t.working).spin(900)))
        .when(!squeeze && (c.status === "blocked" || c.status === "done"), el => el.child(div().size(6).rounded(3).bg(t[c.status])))
        .when(c.active && !squeeze, el => el.child(div().id(`close-${c.id}`).flex_none().text_color(closeInk ?? t.dim).hover(s => s.text_color(ink))
          .accessibility_label("Close tab").tooltip("Close tab")
          .on_mouse_down("left", stop).on_click((_e, cx) => { cx.stop_propagation(); run("tab.close", { id: c.id }); }).child(svg("mods/pane/close.svg").size(12))));
      return h_flex().id(`tab-slot-${c.id}`).relative().h(TAB_HEIGHT).items_start().flex_none()
        .when(c.active && !compact, el => el.px(9))
        // A rename or status dot on this or an earlier tab can push the active one out.
        .when(i <= active, el => el.on_size_change((_size, cx) => { this.scroll.scroll_to_item(active); cx.notify(); }))
        .child(tab)
        .when(c.active && !compact, el => el.child(foot("left").left(0)))
        .when(c.active && !compact, el => el.child(foot("right").right(0)));
    };
    const buttons = buttonGroup(this, chips, { t, panel, body, labels: panelLabels, icons: panelIcons });
    this.syncPanel(space, panel, body, [...enabled, ...buttons.panels]);
    const windowIcon = name => svg(`mods/tabs/win-${name}.svg`).size(windows && !compact ? 16 : 14);
    const captionSize = compact ? 20 : windows ? 28 : 22;
    return h_flex().id("tab-bar").relative().size_full().min_w(0).pl(left).pr(right)
      .on_size_change(({ width }, cx) => {
        if (width === this.rowWidth) return;
        this.rowWidth = width;
        cx.notify();
      })
      .map(el => endPresses(this, el))
      .on_scroll_wheel(e => this.wheel(e))
      .when(Boolean(sidebar?.hidden), el => el.child(h_flex().h(TAB_HEIGHT).self_end().flex_none().items_center()
        .child(Button.new("restore-sidebar").size(28).flex_none().flex().items_center().justify_center().rounded(6)
          .text_color(t.muted).hover(s => s.bg(t.hover).text_color(t.foreground)).focus(s => s.bg(t.selected))
          .accessibility_label("Show sidebar").tooltip("Show sidebar").on_mouse_down("left", stop)
          .on_click(toggleSidebar).child(svg("mods/workspace-chrome/sidebar.svg").size(15)))))
      .child(div().relative().flex_initial().min_w(0).h_full()
        .child(h_flex().id("tab-scroll").h_full().items_end().overflow_x_scroll().track_scroll(this.scroll)
          .on_size_change((_size, cx) => { if (active >= 0) { this.scroll.scroll_to_item(active); cx.notify(); } })
          .children(tabs.map(item)))
        .when(shown.length > 0, el => el.child(Scrollbar.horizontal("tab-scroll").viewport_from_layout().absolute().top(6).left(0).right(0).h(9))))
      .child(div().h(TAB_HEIGHT).self_end().flex_none().flex().items_center()
        .child(button("tab-new", svg("mods/workspace-chrome/plus.svg").size(15), "New tab", () => openOverlay({ mod: "new-menu", kind: "popup", width: 250, height: 512 }))))
      .child(div().flex_1())
      .child(h_flex().h(TAB_HEIGHT).self_end().flex_none().items_center()
        .child(buttons.element)
        .when(w?.buttons, el => el.child(h_flex().ml(compact ? 0 : 16).gap(compact ? 4 : 8).flex_none()
          .child(button("minimize", windowIcon("min"), "Minimize", () => run("window.minimize"), !windows, captionSize))
          .child(button("maximize", windowIcon(w.maximized ? "restore" : "max"), w.maximized ? "Restore" : "Maximize", () => run("window.maximize"), !windows, captionSize))
          .child(button("close-window", windowIcon("close"), "Close window", () => run("window.close"), !windows, captionSize)))));
  }
}
