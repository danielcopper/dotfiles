import { View, div, svg, image } from "gpui-kit";
import { h_flex, v_flex, ScrollHandle } from "gpui-base";
import { appHome, checking, closeOverlay, exec, focused, notify, props, readTextFile, setShared, writeTextFile, spaces, panes, run, openOverlay, theme, window, shared, layout, settings } from "herdr";

// ---- upstream: tab-bar/main.js alone ----
// herdr's tabs mod (upstream/main.js) plus the lines tab-bar.test.mjs lists;
// README, "herdr app", says how to port.

// Module code runs once per source version, shared by every copy.
let compared = false;

function compareWithHerdr(cx) {
  if (compared || checking()) return;
  compared = true;
  const read = async (path) => {
    try {
      return await readTextFile(`${appHome()}/mods/${path}`);
    } catch (e) {
      console.warn(`tab-bar: cannot compare with herdr's tabs mod: ${path}: ${e?.message ?? e}`);
      return undefined;
    }
  };
  cx.spawn(async () => {
    const [shipped, base] = await Promise.all([read("tabs/main.js"), read("tab-bar/upstream/main.js")]);
    if (shipped === null) notify({ title: "herdr hat keinen Tab-Mod mehr unter mods/tabs", body: "Die eigene Kopie (mods/tab-bar) prüfen: README, „herdr app“.", level: "warning" });
    if (base === null) notify({ title: "Der eigenen Kopie (mods/tab-bar) fehlt ihre Basis", body: "Ohne upstream/main.js vergleicht sie herdrs Tab-Mod nicht: README, „herdr app“.", level: "warning" });
    if (typeof shipped === "string" && typeof base === "string" && shipped !== base) {
      notify({ title: "herdr hat seinen Tab-Mod geändert", body: "Die eigene Kopie (mods/tab-bar) nachziehen: README, „herdr app“.", level: "warning" });
    }
  });
}
// ---- end upstream ----

// ---- layer: the same in leader/main.js and tab-bar/main.js, its code in herdr-lasso's src/ui/layer.js ----
// (a mod here is one main.js: README, "herdr app"; tab-bar.test.mjs checks
// that the copies match.)

// ---- layer shape: the same in leader/main.js, tab-bar/main.js and focus-history/main.js, its code in herdr-lasso's src/ui/layer.js ----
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
// The buttons after the tabs: Files, Changes, the board, and one per mod
// whose mod.json declares a button; settings.json arranges and renames them.
// README, "herdr app", describes both formats.

const SETTINGS = "tab-bar/settings.json";
// Copies of this mod (the bar, its ⋮ popup) learn of a write through it.
const SETTINGS_SHARED = "tab-bar.settings";
const BOARD = "lasso";
const MORE = "more";
const MOD_ICON = "mods/tab-bar/mod.svg";
// A press becomes a drag only after this long and this far, as in
// better-tabs (munza/herdr-mods, Apache-2.0); a press older than
// DRAG_STALE_MS was released where the bar did not see it.
const DRAG_MS = 400;
const DRAG_PX = 12;
const DRAG_STALE_MS = 15000;
// What the buttons leave the tabs at least, in px.
const MIN_TABS = 200;
// The last folder may have no mod.json, so the script ends with exit 0.
const LIST_MODS = `for d in "$1"/*/; do [ -f "$d/mod.json" ] && basename "$d"; done; exit 0`;
const FILES_THERE = `for f; do [ -f "$f" ] && printf '%s\\n' "$f"; done; exit 0`;

const settingsPath = () => `${appHome()}/${SETTINGS}`;
const message = (e) => String(e?.message ?? e).split("\n")[0];

function builtInButtons() {
  return [
    { id: "files", label: "Files", icon: "mods/files/file.svg", action: { panel: "files" }, order: 10, builtIn: true },
    { id: "changes", label: "Changes", icon: "mods/changes/changes.svg", action: { panel: "changes" }, order: 20, builtIn: true },
    { id: BOARD, label: "Board", icon: "mods/tab-bar/board.svg", action: { board: true }, order: 30, builtIn: true },
  ];
}

// svg() and image() take a path under the app's folder; a bare name is one
// of herdr's program icons (icons/<name>.svg).
function iconPath(value, mod = null) {
  if (typeof value !== "string" || !value.trim() || value.startsWith("/") || value.split("/").includes("..")) return null;
  if (value.includes("/")) return value;
  if (mod) return `mods/${mod}/${value}`;
  return `icons/${value.replace(/\.svg$/i, "")}.svg`;
}

const isObject = (v) => Boolean(v) && typeof v === "object" && !Array.isArray(v);

function declaredButton(mod, json) {
  const b = json?.button;
  if (b === undefined) return null;
  const bad = (why) => ({ problem: `mods/${mod}/mod.json, "button": ${why}` });
  if (!isObject(b)) return bad("kein Objekt");
  if (typeof b.label !== "string" || !b.label.trim()) return bad('"label" fehlt');
  if (b.icon !== undefined && typeof b.icon !== "string") return bad('"icon" ist kein Text');
  if (b.order !== undefined && !Number.isFinite(b.order)) return bad('"order" ist keine Zahl');
  const a = b.action;
  let action;
  if (a === "panel") action = { panelMod: mod };
  else if (a === "open") action = { open: mod };
  else if (isObject(a) && typeof a.command === "string" && a.command && (a.args === undefined || isObject(a.args))) action = { command: a.command, args: a.args ?? {} };
  else return bad('"action" ist weder "panel" noch "open" noch { "command", "args" }');
  return { button: { id: mod, label: b.label, icon: iconPath(b.icon, mod), action, order: b.order ?? 100 } };
}

async function scanMods() {
  const dir = `${appHome()}/mods`;
  let names;
  try {
    const r = await exec("sh", ["-c", LIST_MODS, "tab-bar", dir]);
    if (r.code !== 0) throw new Error(r.stderr.trim() || `sh exited ${r.code}`);
    names = r.stdout.split("\n").filter(Boolean);
  } catch (e) {
    console.warn(`tab-bar: cannot list the mods: ${message(e)}`);
    return { buttons: [], problems: [] };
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
    else if (found) buttons.push(found.button);
  }
  return { buttons, problems };
}

function parseSettings(text) {
  const broken = (why) => ({ value: {}, problem: why });
  if (text === null) return { value: {}, problem: null };
  let v;
  try {
    v = JSON.parse(text);
  } catch (e) {
    return broken(`kein gültiges JSON (${message(e)})`);
  }
  if (!isObject(v)) return broken("kein JSON-Objekt");
  const unknown = Object.keys(v).filter((k) => !["order", "hidden", "buttons"].includes(k));
  if (unknown.length) return broken(`unbekannter Schlüssel ${unknown.map((k) => `"${k}"`).join(", ")}`);
  for (const key of ["order", "hidden"]) {
    if (v[key] !== undefined && !(Array.isArray(v[key]) && v[key].every((id) => typeof id === "string"))) return broken(`"${key}" ist keine Liste von Knopf-Namen`);
  }
  if (v.buttons !== undefined) {
    if (!isObject(v.buttons)) return broken('"buttons" ist kein Objekt');
    for (const [id, o] of Object.entries(v.buttons)) {
      if (!isObject(o)) return broken(`"buttons"."${id}" ist kein Objekt`);
      const odd = Object.keys(o).filter((k) => !["label", "icon"].includes(k));
      if (odd.length) return broken(`"buttons"."${id}": unbekannter Schlüssel ${odd.map((k) => `"${k}"`).join(", ")}`);
      for (const k of ["label", "icon"]) if (o[k] !== undefined && (typeof o[k] !== "string" || !o[k].trim())) return broken(`"buttons"."${id}"."${k}" ist kein Text`);
    }
  }
  return { value: v, problem: null };
}

function adoptSettings(view, text, read, at = Date.now()) {
  view.settings = { text, value: read.value, problem: read.problem };
  view.settingsAt = at;
}

function sayBroken(problem) {
  notify({ title: "Tab-Leiste: Einstellungen unbrauchbar", body: `${settingsPath()}: ${problem}. Bis das behoben ist, gelten die Vorgaben, und die Leiste schreibt die Datei nicht.`, level: "error" });
}

function arranged(buttons, value) {
  const rank = new Map((value.order ?? []).map((id, i) => [id, i]));
  return buttons.slice().sort((a, b) => (rank.get(a.id) ?? Infinity) - (rank.get(b.id) ?? Infinity) || a.order - b.order || a.label.localeCompare(b.label));
}

// The changes a drag or a pin makes, to the settings as the file holds them
// at the write; ids the bar does not show now keep their place at the end.
// moved() follows better-tabs' placeToolbarAction (munza/herdr-mods,
// Apache-2.0).
function moved(buttons, id, target, after) {
  return (value) => {
    const ids = arranged(buttons, value).map((b) => b.id);
    const order = ids.filter((x) => x !== id);
    let at = target === null ? 0 : order.indexOf(target);
    if (at < 0) at = order.length;
    else if (target !== null && after) at++;
    order.splice(at, 0, id);
    const others = (value.order ?? []).filter((x) => !ids.includes(x));
    return { ...value, order: [...order, ...others], hidden: (value.hidden ?? []).filter((x) => x !== id) };
  };
}

const hiddenToo = (id) => (value) => ({ ...value, hidden: [...new Set([...(value.hidden ?? []), id])] });

// Re-reads the file and makes the change over what it holds now, so a hand
// edit made meanwhile stays; a broken file is never written.
async function saveSettings(view, change, cx) {
  const path = settingsPath();
  let why = null;
  for (let attempt = 0; attempt < 2; attempt++) {
    let text;
    try {
      text = await readTextFile(path);
    } catch (e) {
      why = `ließ sich nicht lesen (${message(e)})`;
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
      adoptSettings(view, next, parseSettings(next), Math.max(Date.now(), (shared(SETTINGS_SHARED)?.at ?? 0) + 1));
      setShared(SETTINGS_SHARED, { text: next, at: view.settingsAt });
      cx.notify();
      return true;
    } catch (e) {
      why = message(e);
    }
  }
  notify({ title: "Tab-Leiste: Anordnung nicht gespeichert", body: `${path}: ${why}`, level: "error" });
  cx.notify();
  return false;
}

async function checkIcons(view, paths, cx) {
  const fresh = [...new Set(paths)].filter((p) => p && !view.icons.has(p));
  if (!fresh.length) return;
  const home = appHome();
  try {
    const r = await exec("sh", ["-c", FILES_THERE, "tab-bar", ...fresh.map((p) => `${home}/${p}`)]);
    const there = new Set(r.stdout.split("\n"));
    for (const p of fresh) view.icons.set(p, there.has(`${home}/${p}`));
  } catch (e) {
    console.warn(`tab-bar: cannot look for the buttons' icons: ${message(e)}`);
    return;
  }
  cx.notify();
}

function iconCandidates(view) {
  const over = view.settings.value.buttons ?? {};
  return view.buttons.flatMap((b) => [iconPath(over[b.id]?.icon), b.builtIn ? null : b.icon]);
}

// The ⋮ popup is another copy of this mod, with props { menu }.
function startButtons(view, cx) {
  view.buttons = builtInButtons();
  view.icons = new Map();
  view.pressed = null;
  adoptSettings(view, null, { value: {}, problem: null }, 0);
  view.menu = props()?.menu ?? null;
  if (view.menu || checking()) return;
  cx.spawn(async (cx) => {
    const [scan, text] = await Promise.all([scanMods(), readTextFile(settingsPath()).then((t) => ({ t }), (e) => ({ e }))]);
    if (text.e) {
      adoptSettings(view, null, { value: {}, problem: `ließ sich nicht lesen (${message(text.e)})` });
    } else {
      adoptSettings(view, text.t, parseSettings(text.t));
    }
    if (view.settings.problem) sayBroken(view.settings.problem);
    view.buttons = [...builtInButtons(), ...scan.buttons];
    if (scan.problems.length) notify({ title: "Tab-Leiste: Knopf eines Mods nicht gezeigt", body: scan.problems.join("\n"), level: "warning" });
    cx.notify();
    await checkIcons(view, iconCandidates(view), cx);
  });
}

function trackWidth(view, size) {
  const width = size.width / (settings().zoom || 1);
  if (width === view.width) return false;
  view.width = width;
  return true;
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

const iconElement = (path) => (/\.svg$/i.test(path) ? svg(path) : image(path)).size(14).flex_none();

function shownButton(view, b) {
  const over = view.settings.value.buttons?.[b.id] ?? {};
  const icon = [iconPath(over.icon), b.builtIn ? null : b.icon].find((p) => p && view.icons.get(p) === true) ?? (b.builtIn ? b.icon : MOD_ICON);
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
      notify({ title: `Kein Platz für „${b.label}“ im Seitenpanel`, body: `Im Stack panel-body des Layouts zeigt kein Block den Mod ${a.panelMod}.`, level: "error" });
      return;
    }
    if (panel && !panel.hidden && body?.active === child) run("layout.hide", { id: "panel" });
    else {
      run("layout.select", { stack: "panel-body", child });
      run("layout.show", { id: "panel" });
    }
  } catch (e) {
    console.log(e?.stack ?? String(e));
    notify({ title: b.action.board ? "Board button failed" : `Knopf „${b.label}“ fehlgeschlagen`, body: message(e), level: "error" });
  }
}

// On a herdr before 0.1.18 the shown board leaves on any press outside it,
// this one too (herdr-lasso's leaveOnPress); a switch on the release would
// undo that.
function pressBoard(board, cx) {
  cx.stop_propagation();
  act(board);
}

function dragged(from, e) {
  const held = Date.now() - from.at;
  if (!from.point || !e?.position || held < DRAG_MS || held > DRAG_STALE_MS) return false;
  return Math.hypot(e.position.x - from.point.x, e.position.y - from.point.y) >= DRAG_PX;
}

// Buttons run on the release: their press may begin a drag.
function release(view, target, e, cx, all) {
  const from = view.pressed;
  if (!from?.button) return false;
  if (!dragged(from, e)) {
    const b = all.find((x) => x.id === from.button);
    if (from.button === target && b && !b.action.board) act(b);
    return true;
  }
  const after = (e.local_position?.x ?? 0) > (e.bounds?.width ?? Infinity) / 2;
  const change = target === MORE ? hiddenToo(from.button) : target !== from.button ? moved(view.buttons, from.button, target, after) : null;
  if (change) cx.spawn((cx) => saveSettings(view, change, cx));
  return true;
}

function badgeElement(t, n) {
  return div().px(5).h(16).flex().items_center().rounded(8).bg(t.accent).text_color(t.accent_foreground).text_size(10).font_semibold().child(n > 99 ? "99+" : String(n));
}

function buttonGroup(view, { t, panel, body, enabled, reserved }) {
  const w = shared(SETTINGS_SHARED);
  if (typeof w?.text === "string" && w.text !== view.settings.text && w.at >= view.settingsAt) adoptSettings(view, w.text, parseSettings(w.text), w.at);
  const all = arranged(view.buttons, view.settings.value)
    .filter((b) => !b.action.panel || enabled.includes(b.action.panel))
    .map((b) => shownButton(view, b));
  const hidden = new Set(view.settings.value.hidden ?? []);
  const room = view.width === undefined ? Infinity : view.width - reserved - 10 - 29 - 29 - MIN_TABS;
  const bar = [], menu = [];
  let used = 0;
  for (const b of all) {
    const width = 38 + 7 * b.label.length + (badgeOf(b.id) ? 24 : 0);
    if (hidden.has(b.id) || menu.some((m) => !hidden.has(m.id)) || used + width > room) menu.push(b);
    else {
      used += width;
      bar.push(b);
    }
  }
  const boardShown = Boolean(boardLayer(layout())?.shown);
  const chip = (b) => {
    const board = Boolean(b.action.board);
    const child = panelChild(body, b.action);
    const on = board ? boardShown : Boolean(child && panel && !panel.hidden && body?.active === child);
    const n = badgeOf(b.id);
    return h_flex().id(board ? "board-open" : `button-${b.id}`).h(26).px(8).gap(5).flex_none().items_center().rounded(6).text_size(12)
      // While the board shows, the tabs mark no tab and its button carries
      // the mark: the accent.
      .when(board, (el) => el.text_color(on ? t.accent_foreground : t.muted).when(on, (el) => el.bg(t.accent)).hover((s) => (on ? s : s.bg(t.hover).text_color(t.foreground))))
      .when(!board, (el) => el.bg(on ? t.selected : t.chrome).text_color(on ? t.foreground : t.muted).hover((s) => s.bg(t.hover)))
      .tooltip(b.label)
      .accessibility_label(b.label)
      .on_mouse_down("left", (e, cx) => {
        view.pressed = { button: b.id, at: Date.now(), point: e?.position };
        if (board) pressBoard(b, cx);
        else cx.stop_propagation();
      })
      .when(board, (el) => el.on_mouse_down("right", (_e, cx) => pressBoard(b, cx)).on_mouse_down("middle", (_e, cx) => pressBoard(b, cx)))
      .on_mouse_up("left", (e, cx) => release(view, b.id, e, cx, all))
      .child(iconElement(b.icon))
      .child(b.label)
      .when(n > 0, (el) => el.child(badgeElement(t, n)));
  };
  const more = div().id("buttons-more").size(26).flex_none().flex().items_center().justify_center().rounded(6).text_color(t.dim)
    .hover((s) => s.bg(t.hover).text_color(t.foreground))
    .tooltip("More buttons; drop a button here to hide it")
    .accessibility_label("More buttons")
    .on_mouse_down("left", (_e, cx) => {
      cx.stop_propagation();
      view.pressed = { more: true };
    })
    .on_mouse_up("left", (e, cx) => {
      if (release(view, MORE, e, cx, all) || !view.pressed?.more) return;
      openOverlay({ mod: "tab-bar", kind: "popup", width: 240, height: Math.min(420, Math.max(1, menu.length) * 34 + 10), props: { menu: { buttons: menu, all: view.buttons } } });
    })
    .child("⋮");
  const panels = all.filter((b) => b.action.panelMod).map((b) => panelChild(body, b.action)).filter(Boolean);
  return { panels, element: h_flex().id("tab-buttons").flex_none().gap(3).items_center().children(bar.map(chip)).child(more) };
}

function renderMenu(view) {
  const t = theme();
  const { buttons, all } = view.menu;
  const close = () => closeOverlay(props()?.overlay);
  const rows = buttons.slice().sort((a, b) => a.label.localeCompare(b.label));
  const row = (b) => {
    const n = badgeOf(b.id);
    return h_flex().id(`menu-${b.id}`).h(32).flex_none().px(8).gap(8).items_center().rounded(6).text_color(t.foreground)
      .hover((s) => s.bg(t.hover))
      .on_click(() => {
        close();
        act(b);
      })
      .child(iconElement(b.icon))
      .child(div().flex_1().min_w(0).truncate().child(b.label))
      .when(n > 0, (el) => el.child(badgeElement(t, n)))
      .child(div().id(`pin-${b.id}`).size(22).flex_none().flex().items_center().justify_center().rounded(5).text_color(t.dim)
        .hover((s) => s.bg(t.selected).text_color(t.foreground))
        .tooltip("Show in the bar")
        .accessibility_label(`Show ${b.label} in the bar`)
        .on_click((_e, cx) => {
          cx.stop_propagation();
          cx.spawn(async (cx) => {
            await saveSettings(view, moved(all, b.id, null, false), cx);
            close();
          });
        })
        .child(svg("mods/tab-bar/pin.svg").size(13)));
  };
  return v_flex().id("buttons-menu").size_full().p(5).gap(2).bg(t.popover).text_size(12.5)
    .when(rows.length === 0, (el) => el.child(h_flex().h(32).px(8).items_center().text_color(t.dim).child("No hidden buttons")))
    .children(rows.map(row));
}
// ---- end buttons ----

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
    compareWithHerdr(cx);
    startButtons(this, cx);
    this.pressed = null;
    this.scroll = ScrollHandle.new();
    try { this.panels = JSON.parse(localStorage.getItem("panels") ?? "{}"); } catch { this.panels = {}; }
    if (!this.panels || typeof this.panels !== "object" || Array.isArray(this.panels)) this.panels = {};
    this.swipe = { acc: 0, steps: 0, at: 0, last: 0 };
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
    if (selected !== this.selected || active !== this.selectedIndex) {
      this.selected = selected;
      this.selectedIndex = active;
      if (active >= 0) this.scroll.scroll_to_item(active);
    }
    const stop = (_e, cx) => cx.stop_propagation();
    const boardShown = Boolean(boardLayer(layout())?.shown);
    const button = (id, label, action) => div().id(id).size(26).flex_none().flex().items_center().justify_center().rounded(6).text_color(t.dim).hover(s => s.bg(t.hover).text_color(t.foreground))
      .on_mouse_down("left", stop).on_click(action).child(label);
    const item = (c, i) => {
      const lead = panes().find(p => p.tab === c.id && p.program?.agent) ?? panes().find(p => p.tab === c.id);
      const program = lead?.program;
      const name = label(c, lead);
      const marked = c.active && !boardShown;
      return h_flex().id(`tab-${c.id}`).h(29).px(10).gap(7).rounded(7).items_center().flex_none().text_size(12.8)
        // A rename or status dot on this or an earlier tab can push the active one out.
        .when(i <= active, el => el.on_size_change((_size, cx) => { this.scroll.scroll_to_item(active); cx.notify(); }))
        .border(1).border_color(marked ? t.border : t.chrome).bg(marked ? t.raised : t.chrome).text_color(marked ? t.foreground : t.muted)
        .hover(s => s.bg(t.hover))
        .on_mouse_down("left", (e, cx) => { cx.stop_propagation(); this.pressed = { tab: i, at: Date.now(), point: e.position }; if (e.click_count === 2) run("tab.rename", { id: c.id }); })
        .on_mouse_up("left", (e) => {
          const from = this.pressed; this.pressed = null;
          if (from?.tab !== undefined && from.tab !== i && dragged(from, e)) run("tab.move", { id: shown[from.tab].id, index: space.tabs.findIndex(x => x.id === c.id) + 1 });
          else run("tab.select", { id: c.id });
        })
        .on_mouse_down("right", (_e, cx) => { cx.stop_propagation(); openOverlay({ mod: "menu", kind: "popup", width: 200, props: { tab: "tab", target: { id: c.id, space: space.id } } }); })
        .when(Boolean(program?.icon), el => el.child(program.tint ? svg(program.icon).size(14).text_color(t.muted) : image(program.icon).size(14)))
        .child(div().max_w(170).truncate().child(c.zoomed ? `${name} Z` : name))
        .when(c.status === "working", el => el.child(svg("mods/workspace-chrome/spinner.svg").size(12).flex_none().text_color(t.working).spin(900)))
        .when(c.status === "blocked" || c.status === "done", el => el.child(div().size(6).rounded(3).bg(t[c.status])))
        .when(marked, el => el.child(div().id(`close-${c.id}`).text_color(t.dim).on_mouse_down("left", stop).on_click((_e, cx) => { cx.stop_propagation(); run("tab.close", { id: c.id }); }).child(svg("mods/pane/close.svg").size(12))));
    };
    const root = layout(), sidebar = find(root, "sidebar"), w = window();
    // Old saved rails and a dragged-narrow sidebar can be smaller than the window buttons.
    const lightsPadding = w?.platform === "macos" && w.titlebar === "none" && !w.fullscreen && root?.traffic_lights
      ? Math.max(10, (root.traffic_lights[0] + 64) / settings().zoom - (sidebar?.hidden ? 0 : sidebar?.size?.px ?? 0))
      : 10;
    const panel = find(root, "panel"), body = find(root, "panel-body");
    const enabled = shared("workspace.panels") ?? ["files", "changes"];
    const buttons = buttonGroup(this, { t, panel, body, enabled, reserved: lightsPadding + (w?.buttons ? 87 : 0) });
    this.syncPanel(space, panel, body, [...enabled, ...buttons.panels]);
    return h_flex().size_full().min_w(0).px(10).pl(lightsPadding).gap(3).items_center().bg(t.chrome).border_b(1).border_color(t.border)
      .id("tab-bar").on_size_change((size, cx) => { if (trackWidth(this, size)) cx.notify(); })
      .on_mouse_up("left", () => { this.pressed = null; })
      .on_scroll_wheel(e => this.wheel(e))
      .child(h_flex().id("tab-scroll").flex_1().min_w(0).h_full().items_center().gap(3).overflow_x_scrollbar().track_scroll(this.scroll)
        .on_size_change((_size, cx) => { if (active >= 0) { this.scroll.scroll_to_item(active); cx.notify(); } })
        .children(shown.map(item)))
      .child(button("tab-new", "+", () => openOverlay({ mod: "new-menu", kind: "popup", width: 250, height: 512 })))
      .child(buttons.element)
      .when(w?.buttons, el => el.child(button("minimize", w.platform === "windows" ? svg("mods/tabs/win-min.svg").size(16) : "−", () => run("window.minimize")))
        .child(button("maximize", w.platform === "windows" ? svg(`mods/tabs/${w.maximized ? "win-restore" : "win-max"}.svg`).size(16) : "□", () => run("window.maximize")))
        .child(button("close-window", w.platform === "windows" ? svg("mods/tabs/win-close.svg").size(16) : svg("mods/pane/close.svg").size(13), () => run("window.close"))));
  }
}
