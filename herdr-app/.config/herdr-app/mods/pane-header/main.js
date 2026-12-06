import { View, div, svg, image } from "gpui-kit";
import { h_flex } from "gpui-base";
import { panes, props, run, theme, home, terminals, notify, readTextFile, appHome, checking, layoutOptions } from "herdr";

function icon(p, size, color) {
  if (!p?.icon) return null;
  return p.tint ? svg(p.icon).size(size).flex_none().text_color(color) : image(p.icon).w(size).h(size).flex_none();
}

function folder(cwd) {
  if (!cwd) return "";
  const h = home();
  return cwd === h ? "~" : cwd.startsWith(h + "/") ? "~" + cwd.slice(h.length) : cwd;
}

function programInk(theme, background) {
  const rgb = [1, 3, 5].map(i => parseInt(background.slice(i, i + 2), 16));
  const linear = channel => {
    const srgb = channel / 255;
    return srgb <= 0.04045 ? srgb / 12.92 : ((srgb + 0.055) / 1.055) ** 2.4;
  };
  const light = 0.2126 * linear(rgb[0]) + 0.7152 * linear(rgb[1]) + 0.0722 * linear(rgb[2]);
  const black = (light + 0.05) / 0.05;
  const white = 1.05 / (light + 0.05);
  const ink = black >= white ? 0 : 255;
  const mix = weight => "#" + rgb.map(channel =>
    Math.round(channel + (ink - channel) * weight).toString(16).padStart(2, "0")
  ).join("");
  const foreground = mix(1);
  return {
    ...theme, foreground, muted: foreground, dim: mix(0.78), hover: mix(0.12),
    accent: foreground, working: foreground, blocked: foreground, done: foreground,
  };
}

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

// ---- switch: pane-header/main.js alone ----
const HELPER_LABEL = "campfire";

function sideOf(p, pairs, terms) {
  if (pairs.some((pair) => pair.chat === p.pane)) return "chat";
  const helper = p.terminal ? terms.find((k) => k.address === p.terminal)?.labels?.[HELPER_LABEL] : null;
  return pairs.some((pair) => pair.terminal === p.pane) || (typeof helper === "string" && helper !== "") ? "terminal" : null;
}

// mod.open takes no props, so campfire's copy acts on the focused pane.
function swap(pane) {
  run("pane.focus", { pane });
  run("mod.open", { name: "campfire" });
}

const shownCount = (all, tab, pairs) =>
  all.filter((o) => o.tab === tab).length - pairs.filter((pair) => all.some((o) => o.pane === pair.terminal && o.tab === tab)).length;

const POSITIONS = ["left", "centre", "right"];

function switchAt() {
  const at = layoutOptions().switch_position;
  return POSITIONS.includes(at) ? at : "left";
}

// herdr's four hover buttons (a 14 px icon, padding 3) and the header's gaps of 8 between them.
const BUTTONS_W = 4 * (3 + 14 + 3) + 3 * 8;

function swapSwitch(t, pane, shown) {
  const side = (view, label) => {
    const on = shown === view;
    return div().id(`ph-${view}-${pane}`).h(18).px(7).flex().items_center().rounded(5)
      .when(on, (el) => el.bg(t.accent + "24").text_color(t.accent))
      .when(!on, (el) => el.text_color(t.dim).cursor_pointer().hover((s) => s.bg(t.hover).text_color(t.foreground))
        .on_click((_e, cx) => {
          cx.stop_propagation();
          swap(pane);
        }))
      .child(label);
  };
  return h_flex().id(`ph-switch-${pane}`).flex_none().h(22).p(2).gap(2).items_center().rounded(7)
    .border_1().border_color(t.dim + "40").text_size(11).font_medium()
    .child(side("chat", "Chat"))
    .child(side("terminal", "Terminal"));
}
// ---- end switch ----

export default class Pane extends View {
  init(_props, cx) {
    this.hovered = false;
    compareAtStart(cx, { by: "pane-header", name: "sheet-pane mod", shipped: "mods/sheet-pane/main.js", base: "mods/pane-header/upstream/main.js", ours: "mods/pane-header" });
  }

  button(t, id, icon, command, args) {
    return div()
      .id(id)
      .p(3)
      .rounded(4)
      .text_color(t.dim)
      .hover((s) => s.bg(t.hover).text_color(t.foreground))
      .on_click((_e, cx) => {
        cx.stop_propagation();
        run(command, args);
      })
      .child(svg(`mods/pane/${icon}.svg`).size(14));
  }

  render() {
    const pane = props()?.pane;
    const all = panes();
    const p = all.find(p => p.pane === pane);
    if (!p) return div();
    const base = theme();
    const background = p.program_background;
    const t = background ? programInk(base, background) : base;
    // A program that sets no title leaves the terminal's address ("t16"): that isn't a name.
    const title = p.title && p.title !== p.terminal && !/^t\d+$/.test(p.title) ? p.title : null;
    const name = p.name || ((p.program?.agent || p.program?.shell) && p.program.name) || title || p.program?.name || "terminal";
    const pic = icon(p.program, 14, p.focused ? t.foreground : t.dim);
    const st = p.status;
    const terms = terminals();
    const pairs = pairsIn(terms, all);
    const side = sideOf(p, pairs, terms);
    const at = switchAt();
    const sw = side && swapSwitch(t, pane, side);
    return h_flex()
      .id(`pane-head-${pane}`)
      .size_full()
      .px(14)
      .gap(8)
      .items_center()
      .when(!background, el => el.bg(t.background))
      .text_size(12.5)
      .on_hover((hovered, cx) => { this.hovered = hovered; cx.notify(); })
      .on_click(() => run("pane.focus", { pane }))
      .when(Boolean(pic), (el) => el.child(div().flex_none().opacity(p.focused || background ? 1 : 0.6).child(pic)))
      .child(div().flex_none().truncate().max_w(260).font_medium().text_color(p.focused ? t.foreground : t.muted).child(name))
      .when(Boolean(sw) && at === "left", (el) => el.child(sw))
      .when(p.zoomed, el => el.child(h_flex().id(`ph-zoomed-${pane}`).flex_none().h(20).px(7).gap(5).items_center().rounded(6)
        .bg(t.accent + "24").text_size(11).font_medium().text_color(t.accent).cursor_pointer()
        .hover(s => s.bg(t.accent + "38")).tooltip("Show all panes")
        .on_click((_e, cx) => { cx.stop_propagation(); run("pane.zoom", { pane }); })
        .child(svg("mods/pane/unzoom.svg").size(12))
        .child(`Zoomed · ${shownCount(all, p.tab, pairs)} panes`)))
      .child(div().flex_1().truncate().text_color(t.dim).child(p.branch ? `${folder(p.cwd)} · ${p.branch}` : folder(p.cwd)))
      .when(Boolean(sw) && at === "right", (el) => el.child(sw))
      .when(st === "working", el => el.child(svg("mods/workspace-chrome/spinner.svg").size(12).flex_none().text_color(t.working).spin(900)))
      .when(st === "blocked", el => el.child(div().flex_none().px(6).h(18).flex().items_center().rounded(5).bg(t.blocked + "26").text_size(10.5).font_semibold().text_color(t.blocked).child("Needs you")))
      .when(st === "done", el => el.child(div().size(7).flex_none().rounded(4).bg(t.done)))
      .when(this.hovered, el => el
        .child(this.button(t, `ph-r-${pane}`, "split-right", "pane.split", { direction: "right", pane }))
        .child(this.button(t, `ph-d-${pane}`, "split-down", "pane.split", { direction: "down", pane }))
        .child(this.button(t, `ph-z-${pane}`, p.zoomed ? "unzoom" : "zoom", "pane.zoom", { pane }))
        .child(this.button(t, `ph-x-${pane}`, "close", "pane.close", { pane })))
      .when(Boolean(sw) && at === "right" && !this.hovered, (el) => el.child(div().id(`ph-keep-${pane}`).flex_none().w(BUTTONS_W)))
      .when(Boolean(sw) && at === "centre", (el) => el.child(div().id(`ph-centre-${pane}`).absolute().top(0).bottom(0).left(0).right(0)
        .flex().items_center().justify_center().child(sw.bg(background ?? t.background).on_click((_e, cx) => cx.stop_propagation()))));
  }
}
