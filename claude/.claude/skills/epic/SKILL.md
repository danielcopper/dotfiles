---
name: epic
description: "Put an epic's sub-issues, or the open issues on a topic, in order with the owner — what waits on what, what runs in parallel, and why — and on a later call show what is done, next and unblocked. Never implements. Argument: the epic issue number, or a topic."
disable-model-invocation: true
---

A guidance session above `/implement`: it orders a set of issues with the owner, keeps that order, and names the issue
that is next. It never implements; the owner starts each `/implement <N>` himself.

The **set** is the epic's sub-issues (`/epic <N>`) or the repo's open issues on a topic (`/epic <text>`). The **note**
is `~/Memory/<repo>/epic-<slug>.md`, `<slug>` from the epic's title or the topic and `<repo>` as
[`~/.claude/repo-config.md`](../../repo-config.md) defines it. An issue's **edges** are the issues it is blocked by:
the native ones (`gh api 'repos/{owner}/{repo}/issues/<n>/dependencies/blocked_by'`) and the `Blocked by #<n>` lines
in its body, the two places `/to-issues` writes them. An issue is **unblocked** when every issue it waits on is closed.
An issue's open questions count as `repo-config.md`, "Questions and decisions in an issue", says; steps marked
*(convention)* apply only where that section does.

## 1. Load the set

Load the profile as `repo-config.md` says, for the board; no profile → stop and ask the owner to run `/setup-repo`.
A note `~/Memory/<repo>/epic-*.md` whose epic-or-topic line (step 3) names this epic's number or this topic makes
this a **later call**: go to step 4.

- `/epic <N>`: `gh issue view <N> --comments` and its native sub-issues
  (`gh api 'repos/{owner}/{repo}/issues/<N>/sub_issues'`).
- `/epic <text>`: search the open issues' titles, bodies, labels and milestones for the topic (`gh issue list --state
  open --search …`, `--label`, `--milestone`). Show the owner the issues found, and the near misses left out, each in
  one line with its reason; the owner adjusts the set.

Read each issue with its comments, its edges and, where there is a board, its board state. When every issue in the set
is already closed, go to step 5.

*Done when:* every issue in the set has been read, not just listed, and for a topic the owner has confirmed the set.

## 2. Order it with the owner

Propose an order from the edges. For each issue: what it waits on, what can run in parallel with it, and the reason for
its place — an edge, risk early, a decision another issue needs. Name each edge the owner adds or overrides, beside the
issue. Name each issue's open questions beside it; they are answered in that issue's `/implement` align step, or here
when the owner wants to.

*(convention)* An answer given here goes into its issue as `repo-config.md`, "Questions and decisions in an issue",
says. One that holds for the whole epic goes into the epic body's `## Decisions`, and each sub-issue it covers reads
"See epic #N" in its own `## Decisions`.

*Done when:* the owner has confirmed the order.

## 3. Keep the order

Write the note: front matter as `~/Memory/global/README.md` says, then a line naming the epic's number or the topic's
search, by which a later call finds it, then the issues in order, each with what it waits on, what runs in parallel
with it, and the reason for its place. It stays a note; a GitHub issue only when the owner asks for one, drafted as
`public_text_drafts` in `repo-config.md` says.

Name the first unblocked issue (`/implement <M>`) and stop.

*Done when:* the note holds the confirmed order with its reasons, and the owner has the next issue.

## 4. Later call: show the progress

Read the note; for an epic, read its sub-issues again. Then read each issue's state now: open or closed, its pull
request and its edges from GitHub, its column from the board where there is one. Show the owner what is done, what is
in progress, what is unblocked, and which issue is next in the order. An issue the note does not hold — added to the
epic since — or one closed without a merge goes to the owner, who places it; a changed order goes into the note with
its reason.

When every issue in the set is closed, go to step 5; otherwise name the next issue (`/implement <M>`) and stop.

*Done when:* the owner has seen each issue's state as read now, and the next issue.

## 5. Close

Summarize what shipped. For an epic, ask the owner to confirm closing it; on their yes, `gh issue close <N>`, and its
board item follows as `repo-config.md`, "Board", says. Once the epic is closed, or for a topic, archive the note:

```bash
mise run memory-archive ~/Memory/<repo>/archive/epic-<slug> \
  "Historical — order kept by /epic for <#N or the topic>, closed <date>. Not current." ~/Memory/<repo>/epic-<slug>.md
```

*Done when:* the owner has ruled on closing the epic, and the note of a closed epic or a finished topic is archived.
