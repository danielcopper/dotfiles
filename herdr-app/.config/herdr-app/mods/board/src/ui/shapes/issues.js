// The issues shape: an Issues tab's view, the owner's open or closed issues
// as one list walked as one column, grouped by repo under a group row with
// its name and count (kinds/issues.js, issueLines), or one repo's alone
// without one (its solo repo, the field „Repo:“ beside the view switch,
// ui/modals/solo.js). A row has its key, title, type and labels, session,
// milestone, assignees and age, a line across its top in its issue type's
// color, and on a closed issue a stripe at its left by why it was closed
// (closedTone). A group row folds its rows away and back (toggleGroupFold;
// groupFoldsKey says where that is kept). The repo menu (R) turns a repo
// off and on: the read leaves the repos turned off out, so one turned on
// waits for the next read, its group row with the spinner at the list's
// end. The list draws whole only the lines about where it stands
// (ui/band.js), as a table does. The data: parseGithubIssues's
// (sources/github.js). View fields it reads: id, tab, settingsPath,
// hideRepos.

import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { NOTHING_SHOWS, ageLabel, cardLabel, findRow, withRow } from "../../shared.js";
import { withRepoView } from "../../kinds/list.js";
import {
  closedTone, groupFoldsKey, issueLines, issueSoloSwitch, issueSwitches, issuesFromSaved, keptIssues, readsOtherRepos, savedIssues, soloKey, soloRepoOf, storedGroupFolds,
  toggledGroupFolds,
} from "../../kinds/issues.js";
import { itemSessions } from "../../sessions.js";
import { tellOutcomes } from "../../actions/write.js";
import { unclearAssignLines } from "../../actions/assign.js";
import { linesLeftBand, scrollToLine, windowedLines, windowedState } from "../band.js";
import {
  ROW_BORDER, foldChevron, groupHead, labelChip, limitNote, listRow, loadingLine, selectedLook, sessionChip, shownOf, store, toggleRepoSetting, toneChip, typeChip, typeLine,
} from "../helpers.js";
import { toneColor } from "../tones.js";

const issuesState = (b) => b.shapeState.issues;

// Cached per tab, so that draws do not parse the store.
function groupFoldsOf(b, view) {
  const kept = issuesState(b).groupFolds;
  if (!kept.has(view.tab.id)) kept.set(view.tab.id, storedGroupFolds(store.get(groupFoldsKey(view.tab.id))));
  return kept.get(view.tab.id);
}

const ISSUES_ASSIGN = { find: findRow, withItem: withRow, where: "in der Liste" };

// A row's and a group row's height: each is drawn this high, so the band
// needs no measure.
export const ISSUE_ROW_H = 34;
export const ISSUE_GROUP_H = 28;
const GROUP_PAD = 20;

const ISSUE_W = { key: 170, milestone: 140, assignees: 150, age: 70 };

const issueVisible = (b, data) => (r) => b.visible(r, data);
const issueLinesOf = (b, st, view) => issueLines(st.data, issueVisible(b, st.data), st.soloRepo, groupFoldsOf(b, view));
const issueLineHeight = (line) => (line.row ? ISSUE_ROW_H : ISSUE_GROUP_H);
const selectionKey = (line) => line.row?.key ?? (line.folded ? line.group.id : null);
const issueNav = (b, st, view) => [{ id: "issues", shown: issueLinesOf(b, st, view).flatMap((l) => (l.row ? [l.row] : l.folded ? [{ key: l.group.id, foldedGroup: true }] : [])) }];

function selectedRepoGroup(b, st, view) {
  const key = st.sel?.key;
  let group = null;
  for (const l of key ? issueLinesOf(b, st, view) : []) {
    if (l.group) group = l.group;
    if (selectionKey(l) === key) return group;
  }
  return null;
}

function writeGroupFolds(key, folds) {
  if (folds.size) return !store.setText(key, JSON.stringify([...folds]));
  store.remove(key);
  return store.text(key) === null;
}

// Against the store: another copy of the board may have changed it since.
// While it refuses them, against the session's: the store's would drop the
// folds it never kept.
function toggleStoredGroupFold(b, view, id) {
  const tab = view.tab.id;
  const refused = issuesState(b).foldsRefused;
  const key = groupFoldsKey(tab);
  const folds = toggledGroupFolds(refused.has(tab) ? groupFoldsOf(b, view) : storedGroupFolds(store.get(key)), id);
  if (writeGroupFolds(key, folds)) refused.delete(tab);
  else refused.add(tab);
  return folds;
}

// z or Enter chooses the new selection, a click only reselects, as on a Sprint.
function toggleGroupFold(b, view, id, chosen, cx) {
  const st = b.state(view.id);
  const before = st.sel?.key ? selectedRepoGroup(b, st, view) : null;
  const folds = toggleStoredGroupFold(b, view, id);
  issuesState(b).groupFolds.set(view.tab.id, folds);
  const lines = issueLinesOf(b, st, view);
  const gone = before && !lines.some((l) => selectionKey(l) === st.sel.key);
  const to = !gone ? null : folds.has(before.id) ? before.id : lines[lines.findIndex((l) => l.group?.id === before.id) + 1]?.row?.key ?? null;
  if (!to) b.keepSelection(view);
  else {
    b.reselect(view, { col: 0, key: to });
    if (chosen) b.choose(view, { col: 0, key: to }, cx);
  }
  cx.notify();
}

export const issuesShape = {
  state: () => ({ ...windowedState(), groupFolds: new Map(), foldsRefused: new Set() }),
  nav: issueNav,
  selected(b, st, view) {
    const line = issueNav(b, st, view)[0].shown.find((r) => r.key === st.sel?.key);
    return line && !line.foldedGroup ? line : null;
  },
  scrollTo(b, view, sel) {
    const lines = issueLinesOf(b, b.state(view.id), view);
    const at = lines.findIndex((l) => selectionKey(l) === sel.key);
    if (at >= 0) scrollToLine(issuesState(b), lines.map(issueLineHeight), at);
  },
  selectedRepoGroup,
  foldRepoGroup(b, view, st, cx) {
    const group = selectedRepoGroup(b, st, view);
    if (group) toggleGroupFold(b, view, group.id, true, cx);
  },
  bandsLeft: (b) => linesLeftBand(issuesState(b)),
  items: keptIssues,
  openOrClosed: (data) => data.meta.state,
  count(b, data) {
    const rows = keptIssues(data);
    return { shown: rows.filter(issueVisible(b, data)).length, total: rows.length };
  },
  render: (b, t, mono, view, st) => drawIssues(b, t, mono, view, st),
  dirs: ["up", "down"],
  loads: true,
  received(data, st, view) {
    const shown = withRepoView(data, view);
    if (!shown.partial && st.soloRepo && !soloRepoOf(shown, st.soloRepo)) {
      st.soloRepo = null;
      store.remove(soloKey(view.id));
    }
    return shown;
  },
  withView: withRepoView,
  readsAgain: (st, view) => readsOtherRepos(st.loading && st.readFor ? st.readFor.hideRepos : st.data.readHidden, view.hideRepos),
  toggleRepo: toggleRepoSetting,
  repoSwitches: (b, data) => issueSwitches(data, issueVisible(b, data)),
  soloSwitch: (b, st) => issueSoloSwitch(st.data, st.soloRepo),
  toSaved: savedIssues,
  fromSaved: issuesFromSaved,
  warnings: () => [],
  settle: (b, view, due, data, cx) => tellOutcomes(b, unclearAssignLines(due.filter((u) => u.kind === "assign"), data, ISSUES_ASSIGN), cx),
  assign: ISSUES_ASSIGN,
};

const issueCell = (t, w, text) => div().w(w).flex_none().truncate().text_size(12).text_color(t.muted).child(text);

function drawIssues(b, t, mono, view, st) {
  const data = st.data;
  const sessions = b.sessionsNow();
  const now = Date.now();
  const lines = issueLinesOf(b, st, view);
  const row = (r) => {
    const session = itemSessions(sessions, r)[0] ?? null;
    const line = typeLine(t, r, null);
    const tone = closedTone(data, r);
    const chips = [typeChip(t, r), ...r.labels.map((l) => labelChip(t, r, l))].filter(Boolean).map((c) => c.flex_none());
    return listRow(b, t, view, st, r, tone ? toneColor(t, tone) : t.background)
      .h(ISSUE_ROW_H)
      .child(div().w(ISSUE_W.key).flex_none().truncate().font_family(mono).text_size(11.5).text_color(t.muted).child(cardLabel(r)))
      .child(h_flex().flex_1().min_w(0).gap(8).items_center().overflow_hidden()
        .child(div().min_w(0).truncate().child(r.title))
        .children(chips)
        .when(Boolean(session), (el) => el.child(sessionChip(t, session).flex_none())))
      .child(h_flex().w(ISSUE_W.milestone).flex_none().min_w(0).when(Boolean(r.milestone), (el) => el.child(toneChip(t, r.milestone, "muted").min_w(0).truncate())))
      .child(issueCell(t, ISSUE_W.assignees, r.assignees.join(", ")))
      .child(issueCell(t, ISSUE_W.age, ageLabel(r.updatedAt, now)))
      .when(Boolean(line), (el) => el.child(line));
  };
  const groupRow = (l) => {
    if (!l.waiting) {
      return groupHead(t, l.group, shownOf(l.shown, l.held), foldChevron(t, l.folded).id(`fold-${l.group.id}`)).id(`group-${l.group.id}`).h(ISSUE_GROUP_H).px(GROUP_PAD)
        .cursor_pointer()
        .hover((s) => s.bg(t.hover))
        .when(st.sel?.key === l.group.id, (el) => el.border_l(ROW_BORDER).pl(GROUP_PAD - ROW_BORDER).map(selectedLook(t, true, t.border)))
        .on_click((_e, cx) => {
          if (!b.modal) toggleGroupFold(b, view, l.group.id, false, cx);
        });
    }
    const head = groupHead(t, l.group, "").id(`group-${l.group.id}`).h(ISSUE_GROUP_H).px(GROUP_PAD);
    return head.child(st.loading ? loadingLine(t, "Lädt …") : div().text_size(12).text_color(t.muted).child(`nicht gelesen – ${b.keyShown("reload")} liest neu`));
  };
  const list = windowedLines(issuesState(b), "issue-rows", lines, lines.map(issueLineHeight), (l) => (l.row ? row(l.row) : groupRow(l)));
  const box = v_flex().id("issues-box").flex_1().min_h(0);
  if (!list) {
    const what = keptIssues(data).length ? NOTHING_SHOWS : data.partial ? null : data.meta.state === "closed" ? "Keine geschlossenen Issues" : "Keine offenen Issues";
    return box.when(Boolean(what), (el) => el.child(div().p(20).text_color(t.muted).child(what)));
  }
  const note = limitNote(t, data, `Nur die ersten ${data.count} von ${data.total} Issues`);
  return box.child(list).when(Boolean(note), (el) => el.child(note));
}
