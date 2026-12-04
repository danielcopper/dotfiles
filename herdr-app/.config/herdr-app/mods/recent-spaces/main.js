// The recent-spaces popup; README, "herdr app", says what it shows and which
// keys it takes.

import { View, div, svg } from "gpui-kit";
import { v_flex, h_flex, ScrollHandle } from "gpui-base";
import { spaces, panes, shared, setShared, run, props, closeOverlay, theme, layout, notify, home, checking, layoutOptions } from "herdr";

const ROW = 30;
const ROWS_SHOWN = 12;

// ---- recording: the same in leader/main.js and recent-spaces/main.js ----
// (a mod here is one main.js: README, "herdr app"; recent-spaces.test.mjs
// checks that both copies match.)
const NOT_RECORDING = "Focus history is not recording here";

const hasHistory = (node) => node?.content?.mod === "focus-history" || (node?.children ?? []).some(hasHistory);

function recording(root) {
  if (hasHistory(root)) return true;
  notify({ title: NOT_RECORDING, body: "This layout has no focus-history block; the personal layout has one", level: "info" });
  return false;
}
// ---- end recording ----

// ---- spaces: lines of side-bar/main.js, herdr's spaces and sheet-side mods, where they are explained ----
// side-bar.test.mjs checks them against side-bar/main.js.
function place(s, ps) {
  const tabs = new Set((s.tabs ?? []).map((c) => c.id));
  return ps.find((p) => tabs.has(p.tab) && p.cwd)?.cwd || s.folder;
}

const EMOJI = /^(?:[#*0-9]\uFE0F?\u20E3|\p{Regional_Indicator}{2}|(?:\p{Emoji_Presentation}|(?=[\u{1F000}-\u{1FFFF}])\p{Extended_Pictographic}|\p{Extended_Pictographic}(?=\uFE0F)|\p{Emoji_Modifier_Base}(?=\p{Emoji_Modifier}))\uFE0F?[\p{Emoji_Modifier}\u{E0020}-\u{E007F}]*(?:\u200D\p{Extended_Pictographic}\uFE0F?\p{Emoji_Modifier}?)*)(?![\p{Grapheme_Extend}\p{Emoji_Modifier}\u200D])/u;

export const PALETTE = [
  ["ansi6", "Cyan"], ["ansi3", "Yellow"], ["ansi4", "Blue"],
  ["ansi5", "Magenta"], ["ansi2", "Green"], ["ansi1", "Red"],
];
export const DEFAULT_COLOR = PALETTE[0][0];
// A colored square with the space's first letter, or its leading emoji. Theme colors can be
// too pale under a letter, so color names map to one strong color per hue, light and dark alike.
const STRONG = { ansi6: "#1b8a7e", ansi3: "#c8653a", ansi4: "#3f74d9", ansi5: "#7461e0", ansi2: "#2f8f55", ansi1: "#c24f84" };
const lettersOn = () => layoutOptions().space_marks === "letter";
// The color a space shows: the swatches in its menu use the same one.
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
// ---- end spaces ----

// A space's mark and name as the side bar's row draws them.
function avatar(w, t) {
  const fill = markFill(t, (shared("space.colors") ?? {})[w.id]);
  if (lettersOn()) return letterMark(w.name, fill, 18, 10.5);
  const emoji = EMOJI.exec(w.name)?.[0];
  return h_flex().w(15).flex_none().items_center().justify_center()
    .child(emoji ? div().text_size(13).child(emoji) : div().size(9).rounded(3).bg(fill));
}

function nameOf(w) {
  const emoji = EMOJI.exec(w.name)?.[0];
  return emoji ? w.name.slice(emoji.length).trimStart() : w.name;
}

// ---- tabs: lines of tab-bar/main.js, herdr's tabs mod, where they are explained ----
// tabLabel() is this mod's own; tab-bar.test.mjs checks the rest against
// tab-bar/main.js.
const clean = (s) => (s ?? "").replace(/^[^\p{L}\p{N}\p{Ps}\p{Pi}]+/u, "").replace(/^\[ [!.] \] /, "").trim();
function label(tab, lead) {
  const prog = lead?.program?.name;
  const base = tab.named ? tab.name : prog ?? "Terminal";
  if (!lead?.program?.agent) return base;
  const live = clean(lead.title);
  const path = /^[~/]|^[A-Za-z]:\\/.test((lead.title ?? "").replace(/^[^\p{L}\p{N}~/]+/u, ""));
  const telling = live && live !== lead.terminal && live !== prog && !path && !live.includes("@") && live.toLowerCase() !== lead.program.key;
  return (tab.name === prog || !tab.named) && telling ? live : base;
}

function tabLabel(c) {
  const lead = panes().find(p => p.tab === c.id && p.program?.agent) ?? panes().find(p => p.tab === c.id);
  return label(c, lead);
}
// ---- end tabs ----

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

const folderOf = (space, allPanes) => relPlace(space, place(space, allPanes));

function recentRows(allSpaces, allPanes, visited) {
  const open = new Map(allSpaces.map((s) => [s.id, s]));
  const order = [...new Set([...(visited ?? []).map((v) => v.space).filter((id) => open.has(id)), ...allSpaces.map((s) => s.id)])];
  const last = new Map((visited ?? []).map((v) => [v.space, v]));
  const rows = order.map((id) => {
    const space = open.get(id);
    const seen = last.get(id);
    const tab = space.tabs.find((t) => t.id === seen?.tab) ?? space.tabs.find((t) => t.active) ?? space.tabs[0] ?? null;
    const pane = tab && tab.id === seen?.tab && allPanes.some((p) => p.pane === seen.pane && p.tab === tab.id) ? seen.pane : null;
    return { space, tab, pane, current: space.active };
  });
  return [...rows.filter((r) => !r.current), ...rows.filter((r) => r.current)];
}

const STATUS_MARK = {
  working: (t) => svg("mods/workspace-chrome/spinner.svg").size(12).mx(1).flex_none().text_color(t.working).spin(900),
  blocked: (t) =>
    div().size(14).flex_none().rounded(4).bg(`${t.blocked}26`).text_size(10.5).font_bold().text_color(t.blocked).flex().items_center().justify_center().child("!"),
  idle: (t) => div().size(7).mx(3).flex_none().rounded(4).border(1.5).border_color(t.idle ?? t.dim),
  done: (t) => div().size(7).mx(3).flex_none().rounded(4).bg(t.done),
};

function statusMark(t, status) {
  const mark = STATUS_MARK[status]?.(t) ?? div().size(7).mx(3).flex_none().rounded(4).bg(`${t.dim}00`);
  return h_flex().w(14).flex_none().justify_center().child(mark);
}

export default class RecentSpaces extends View {
  init(_props, cx) {
    this.handle = cx.focus_handle();
    this.handle.focus();
    this.scroll = ScrollHandle.new();
    this.selected = 0;
    if (checking()) return;
    if (!recording(layout())) this.close();
  }

  close() {
    closeOverlay(props().overlay);
  }

  rows() {
    return recentRows(spaces(), panes(), shared("focus.jumps")?.spaces);
  }

  pick(row) {
    this.close();
    if (!row || row.current || !row.tab) return;
    setShared("focus.go", { space: row.space.id, tab: row.tab.id, pane: row.pane });
    run("focus-history.go");
  }

  press(e, cx) {
    if (e.modifiers?.control || e.modifiers?.alt || e.modifiers?.platform) return;
    const rows = this.rows();
    const key = e.key_char ?? e.key;
    if (e.key === "escape") return this.close();
    if (e.key === "enter") return this.pick(rows[this.selected]);
    if (/^[1-9]$/.test(key)) {
      const row = rows[Number(key) - 1];
      if (row && !row.current) this.pick(row);
      return;
    }
    const by = e.key === "up" || key === "k" ? -1 : e.key === "down" || key === "j" ? 1 : 0;
    if (!by) return;
    this.selected = Math.max(0, Math.min(rows.length - 1, this.selected + by));
    this.scroll.scroll_to_item(this.selected);
    cx.notify();
  }

  row(t, allPanes, r, i) {
    const { space, tab, current } = r;
    const selected = i === this.selected;
    return h_flex()
      .id(`recent-${space.id}`)
      .h(ROW)
      .flex_none()
      .px(8)
      .gap(9)
      .items_center()
      .rounded(8)
      .text_size(13)
      .when(selected, (el) => el.bg(t.selected))
      .when(!current, (el) => el.cursor_pointer().on_click(() => this.pick(r)))
      .when(!current && !selected, (el) => el.hover((s) => s.bg(t.hover)))
      .child(div().w(14).flex_none().text_size(12).font_semibold().text_color(t.accent).text_right().child(current || i > 8 ? "" : String(i + 1)))
      .child(current ? avatar(space, t).opacity(0.5) : avatar(space, t))
      .child(div().flex_initial().min_w(0).truncate().text_color(current ? t.dim : t.foreground).child(nameOf(space)))
      .child(div().flex_1().min_w(0).truncate().text_size(11).text_color(t.dim).child(folderOf(space, allPanes)))
      .when(current, (el) => el.child(div().flex_none().text_size(11).text_color(t.dim).child("current")))
      .when(!current && Boolean(tab), (el) =>
        el.child(
          h_flex()
            .flex_none()
            .gap(4)
            .items_center()
            .text_size(11)
            .text_color(t.dim)
            .child(svg("mods/workspace-chrome/layers.svg").size(11))
            .child(div().text_size(12).text_color(t.muted).child(tabLabel(tab)))
            .child(String(tab.index)),
        ),
      )
      .child(statusMark(t, space.status));
  }

  render(_cx) {
    const t = theme();
    const rows = this.rows();
    const allPanes = panes();
    return h_flex()
      .id("recent-spaces")
      .track_focus(this.handle)
      .on_key_down((e, cx) => {
        this.press(e, cx);
        cx.stop_propagation();
      })
      .w_full()
      .justify_center()
      .child(
        v_flex()
          .w_full()
          .p(14)
          .gap(10)
          .rounded(8)
          .border_1()
          .border_color(t.border)
          .bg(t.popover)
          .shadow_md()
          .text_size(12)
          .child(
            h_flex()
              .items_center()
              .justify_between()
              .child(div().text_size(13).font_semibold().text_color(t.foreground).child("Recent spaces"))
              .child(div().text_size(11).text_color(t.dim).child("↑↓ · Enter · 1-9 space · Esc")),
          )
          .child(
            v_flex()
              .id("recent-list")
              .h(Math.min(rows.length, ROWS_SHOWN) * ROW)
              .overflow_y_scrollbar()
              .track_scroll(this.scroll)
              .children(rows.map((r, i) => this.row(t, allPanes, r, i))),
          ),
      );
  }
}
