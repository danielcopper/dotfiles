// Remembers the pane the focus is in and the one before it, across tabs and
// spaces, for the leader's Tab, like tmux.conf's Tab across sessions
// (@alt_cur/@alt_prev). Herdr re-renders a mod when live data it read
// changes, the focus and the layout among it (AGENTS.md, live data), so
// render compares the place the focus is in (place) with the last one it
// saw and, when it changed, moves current to previous in one shared value,
// unless it is a place one of its own jumps passes on its way (the jumps
// block) or one in a run of the leader's o and i (joinRun):
//   shared("focus.history") = { current, previous }   (pane ids)
// The board is no place: nothing is recorded while the layout's board layer
// shows it, so showing the board and bringing the tab's content back leave
// the history as it was.
// A copy runs only where something shows it, so the personal layout carries
// an empty block that keeps it running. A focused layout terminal block has
// no pane and is not recorded.
//
// Being always there, it also takes ctrl-space in the personal layout
// (keys.json "layout:personal": focus-history.leader). Pressed twice fast,
// the second ctrl-space can come before the leader has the keyboard, where
// the global mod.open:leader would close the leader again. So it keeps
// shared("leader.state") = { at, ready, pending } for the leader:
// - no leader open: it opens one and notes { at, ready: false };
// - that leader still starting: each press adds to `pending` (the leader's
//   init says what it does with them);
// - leader ready: it hands the press on as leader.send_prefix, however long
//   the leader has been open, since herdr's AGENTS.md doesn't say whether
//   "mod:leader" or "layout:personal" wins while the leader has the keyboard.
// The leader clears the state when it closes. A state still not ready after
// LEADER_STALE_MS keeps the leader from opening for at most that long, and a
// start of this mod (herdr started, a file saved, the layout shown again)
// drops whatever state was left.
//
// The jumplist and the recent spaces (README, "herdr app"):
//   shared("focus.jumps") = { steps, at, spaces }   ({ space, tab, pane, machine } each)

import { View, div } from "gpui-kit";
import { focused, shared, setShared, run, nextCommand, checking, layout, spaces, panes, machines, notify } from "herdr";

const LEADER_STALE_MS = 10000;

// ---- place: the same in leader/main.js and focus-history/main.js ----
// (a mod here is one main.js: README, "herdr app"; tab-bar.test.mjs checks
// that both copies match.)
// A focused layout terminal block has no pane, and the board is no place,
// so the place of either is null.
function place(layer) {
  return layer?.shown ? null : (focused()?.pane ?? null);
}
// ---- end place ----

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

// ---- jumps: focus-history/main.js alone ----
export const DEPTH = 50;
// herdr runs the commands a mod runs after its turn, one at a time, so a
// place a jump passes on its way can render.
export const JUMP_MS = 1500;

const NO_JUMPS = { steps: [], at: -1, spaces: [] };

// What the focus arriving at `place` makes of the jumps: { jumps, pending,
// passing }. `pending` is a jump under way until `until`, `via` the targets
// ({ tab, at }) of the jumps it replaced, whose commands herdr runs first.
// Until then a place on a tab of that chain puts the jumps' `at` on its step
// (a back or forward jump's), any other is one it passes, and its own tab,
// on its pane when it names one, ends it, unless a tab in `via` is its tab
// too: commands still to run may leave and come back. With `stay` its tab
// is the one the focus was on when it started, which counts only once the
// focus was on another tab of the chain.
export function recordPlace(jumps, place, pending, now) {
  const before = jumps ?? NO_JUMPS;
  const live = pending && now < pending.until;
  if (live) {
    const own = place.tab === pending.tab;
    const onTarget = own && !pending.stay && (!pending.pane || place.pane === pending.pane);
    if (!onTarget || pending.via?.some((v) => v.tab === pending.tab)) {
      const chain = own ? (pending.stay ? null : pending) : pending.via?.filter((v) => v.tab === place.tab).at(-1);
      const at = chain && before.steps[chain.at]?.tab === place.tab ? chain.at : before.at;
      const released = chain && pending.stay ? { ...pending, stay: false } : pending;
      return { jumps: at === before.at ? before : { ...before, at }, pending: released, passing: !onTarget };
    }
  }
  const same = (a, b) => a?.space === b.space && a?.tab === b.tab && a?.pane === b.pane;
  let { steps, at } = before;
  if (live && steps[pending.at]?.tab === place.tab) at = pending.at;
  if (steps[at]?.tab === place.tab) {
    if (!same(steps[at], place)) steps = steps.map((s, i) => (i === at ? place : s));
  } else {
    steps = [...steps.slice(0, at + 1), place].slice(-DEPTH);
    at = steps.length - 1;
  }
  const spaces = same(before.spaces[0], place) ? before.spaces : [place, ...before.spaces.filter((s) => s.space !== place.space)].slice(0, DEPTH);
  const changed = steps !== before.steps || at !== before.at || spaces !== before.spaces;
  return { jumps: changed ? { steps, at, spaces } : before, pending: null, passing: false };
}

// A step recorded before steps named their machine has it in its id
// (AGENTS.md: remote ids carry a "<machine>/" prefix).
export function machineOf(step) {
  return step.machine !== undefined ? step.machine : (step.tab.match(/^([^/]+)\//)?.[1] ?? null);
}

// `jumps` is the jumplist once the focus is on `target`, `from` its index
// of `at` until then, `index` the new index of each old step (none for a
// dropped one). From no place (the board, a focused layout terminal block)
// back goes to the step the walk starts from itself.
export function jumpBy(jumps, by, state, { placed = true, start } = {}) {
  const { steps, at, spaces } = jumps ?? NO_JUMPS;
  const walkFrom = start ?? at;
  const kept = [];
  const index = [];
  let keptAt = -1;
  let keptStart = -1;
  let onStep = false;
  steps.forEach((s, i) => {
    if (state(s) === "closed") return;
    if (kept.at(-1)?.tab === s.tab) kept[kept.length - 1] = s;
    else kept.push(s);
    index[i] = kept.length - 1;
    if (i <= at) keptAt = kept.length - 1;
    if (i <= walkFrom) {
      keptStart = kept.length - 1;
      onStep = i === walkFrom;
    }
  });
  let to = (onStep && placed) || by > 0 ? keptStart : keptStart + 1;
  let waiting = null;
  for (to += by; to >= 0 && to < kept.length && state(kept[to]) !== "open"; to += by) waiting ??= kept[to];
  const pruned = { steps: kept, at: keptAt, spaces };
  if (to < 0 || to >= kept.length) return { jumps: pruned, target: null, waiting, index };
  return { jumps: { ...pruned, at: to }, from: keptAt, target: kept[to], waiting: null, index };
}

function reindex(pending, index) {
  const step = (j) => j && { ...j, at: index[j.at] };
  return { ...step(pending), via: pending.via?.map(step) };
}
// ---- end jumps ----

const ranTo = ({ history, end }) => (end === (history?.current ?? null) ? history : { current: end, previous: history?.current ?? null });

function leaderKey() {
  const state = shared("leader.state");
  if (state?.ready) return run("leader.send_prefix");
  if (state && Date.now() - state.at < LEADER_STALE_MS) {
    setShared("leader.state", { ...state, pending: (state.pending ?? 0) + 1 });
    return;
  }
  setShared("leader.state", { at: Date.now(), ready: false });
  run("mod.open", { name: "leader" });
}

export default class FocusHistory extends View {
  init(_props, cx) {
    this.pending = null;
    this.run = null;
    if (checking()) return;
    if (shared("leader.state")) setShared("leader.state", null);
    for (const stale of ["focus.current", "focus.previous"]) if (shared(stale) !== null) setShared(stale, null);
    // A loop of an older build ends at its next cx use (AGENTS.md), hence
    // the notify on every command.
    cx.spawn(async (cx) => {
      for (;;) {
        const command = await nextCommand();
        cx.notify();
        this.handle(command);
      }
    });
  }

  handle(command, { mouse = false } = {}) {
    try {
      if (command === "leader") leaderKey();
      else if (command === "back") this.travel(-1, mouse);
      else if (command === "forward") this.travel(1, mouse);
      else if (command === "go") this.goRequested();
    } catch (e) {
      notify({ title: `Focus history: ${command} failed`, body: String(e?.message ?? e), level: "error" });
    }
  }

  travel(by, mouse) {
    if (mouse) this.endRun();
    else this.joinRun();
    const open = new Set(spaces().flatMap((s) => s.tabs.map((t) => t.id)));
    const ready = new Set(machines().filter((m) => m.layout === "ready").map((m) => m.name));
    const state = (s) => (open.has(s.tab) ? "open" : ready.has(machineOf(s)) ? "closed" : "waiting");
    const placed = place(boardLayer(layout())) !== null;
    const under = this.underWay();
    const { jumps, from, target, waiting, index } = jumpBy(shared("focus.jumps"), by, state, { placed, start: under?.at });
    if (!target) {
      setShared("focus.jumps", jumps);
      if (under) this.pending = reindex(under, index);
      const way = by < 0 ? "back" : "forward";
      const title = waiting ? `The tab to go ${way} to on ${machineOf(waiting) ?? "this computer"} is not ready yet` : `Nothing to go ${way} to`;
      notify({ title, level: "info" });
      return;
    }
    this.go(target, { jumps: { ...jumps, at: from }, to: jumps.at, index });
  }

  // The jumps one leader asks for, its o and i, are one move for its Tab
  // (README): focus.history stays as it was while that leader is open
  // (leader.state.at names it), then goes from the pane the run started from
  // to the pane it reached, a jump still under way moving it on once it
  // arrives. The mouse's buttons open no leader: a jump of theirs ends a run.
  joinRun() {
    const state = shared("leader.state");
    if (!state?.ready || this.run?.leader === state.at) return;
    this.endRun();
    const history = shared("focus.history");
    this.run = { leader: state.at, history, end: history?.current ?? null };
  }

  endRun() {
    if (this.run) this.writeHistory(ranTo(this.run));
    this.run = null;
  }

  // Whether the run takes `counted`, the place a render found; `live`: a
  // jump was under way before that render.
  runOn(counted, live) {
    const open = shared("leader.state")?.at === this.run.leader;
    if (open || live) {
      if (counted) this.run.end = counted;
      if (open) return true;
    }
    this.writeHistory(ranTo(this.run));
    if (live && this.underWay()) return true;
    this.run = null;
    return false;
  }

  writeHistory(history) {
    const now = shared("focus.history");
    if (now?.current !== history?.current || now?.previous !== history?.previous) setShared("focus.history", history);
  }

  underWay() {
    return this.pending && Date.now() < this.pending.until ? this.pending : null;
  }

  // The recent-spaces popup's pick, as shared("focus.go") = { space, tab, pane }.
  goRequested() {
    const target = shared("focus.go");
    setShared("focus.go", null);
    if (target?.space && target.tab) this.go(target);
  }

  // A command herdr refuses gets herdr's own toast and throws nothing here:
  // run() throws only for arguments herdr's command list rejects.
  go(target, { jumps = null, to, index } = {}) {
    const before = shared("focus.jumps");
    const previous = this.pending;
    const pane = target.pane && panes().some((p) => p.pane === target.pane) ? target.pane : null;
    const stay = target.tab === focused()?.tab;
    try {
      if (jumps) setShared("focus.jumps", jumps);
      const under = this.underWay() && (index ? reindex(previous, index) : previous);
      this.pending = { tab: target.tab, pane, at: to, until: Date.now() + JUMP_MS, ...(under && { via: [...(under.via ?? []), { tab: under.tab, at: under.at }], stay }) };
      leaveLayer({ keyboard: false });
      run("space.select", { id: target.space });
      run("tab.select", { id: target.tab });
      if (pane) run("pane.focus", { pane });
    } catch (e) {
      this.pending = previous;
      setShared("focus.jumps", before);
      notify({ title: `Could not go to tab "${target.tab}" in space "${target.space}"`, body: String(e?.message ?? e), level: "error" });
    }
  }

  render() {
    const live = Boolean(this.underWay());
    const here = place(boardLayer(layout()));
    const f = focused();
    const jumps = shared("focus.jumps");
    const machine = here ? (spaces().find((s) => s.id === f.space)?.machine ?? null) : null;
    const recorded = here ? recordPlace(jumps, { space: f.space, tab: f.tab, pane: here, machine }, this.pending, Date.now()) : null;
    if (recorded) {
      this.pending = recorded.pending;
      if (recorded.jumps !== jumps) setShared("focus.jumps", recorded.jumps);
    }
    const counted = here && !recorded.passing ? here : null;
    const taken = this.run ? this.runOn(counted, live) : false;
    const history = shared("focus.history");
    if (!taken && counted && history?.current !== counted) setShared("focus.history", { current: counted, previous: history?.current ?? null });
    return div()
      .id("focus-history")
      .on_window_mouse_up("back", () => this.handle("back", { mouse: true }))
      .on_window_mouse_up("forward", () => this.handle("forward", { mouse: true }));
  }
}
