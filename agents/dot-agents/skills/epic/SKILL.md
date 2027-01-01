---
name: epic
description: "Put an epic's child issues, or the open issues on a topic, in order with the owner — what waits on what, what runs in parallel, and why — and on a later call show what is done, next and unblocked. Never implements. Argument: the epic issue number, or a topic."
disable-model-invocation: true
---

Guidance above `/implement`: each call orders a set of issues with the owner, keeps that order, and names the issue
that is next. It never implements; the owner starts each `/implement <N>` himself.

The **set** is the epic's child issues (`/epic <N>`) or the repo's open issues on a topic (`/epic <text>`). The **note**
is `~/Knowledge/workspace/<repo>/epic-<slug>.md`, `<slug>` from the epic's title or the topic and `<repo>` as
`~/.claude/repo-config.md` defines it. An issue's **edges** are as `repo-config.md`, "Blocking
edges", reads them; an **override** is an edge the owner adds or drops here, kept in the note only and winning over
the edges as read — /epic writes no edge. An issue is **unblocked** when every issue it waits on, its edges with the
overrides applied, is closed. An issue's open questions count as `repo-config.md`, "Questions and decisions in an
issue", says; steps marked *(convention)* apply only in the repo that section's first sentence names.

## 1. Load the set

Load the profile as `repo-config.md` says, for the board; no profile → stop and ask the owner to run `/setup-repo`.
Stop also where `repo-config.md`, "Board", says this skill does not work. On a `forgejo` board, first check `origin`
against the profile, as `repo-config.md`, "Forgejo commands", says; every issue and pull request command then comes from
that section, never from `gh`.

A note `~/Knowledge/workspace/<repo>/epic-*.md` whose epic-or-topic line (step 3) names this epic's number or this topic makes
this a **later call**: go to step 4.

- `/epic <N>`: `gh issue view <N> --comments` and its native sub-issues
  (`gh api 'repos/{owner}/{repo}/issues/<N>/sub_issues'`); on a `forgejo` board its slices ("Parent and slices").
- `/epic <text>`: search the open issues' titles, bodies, labels and milestones for the topic (`gh issue list --state
  open --search …`, `--label`, `--milestone`; on a `forgejo` board "Searching the issues"). Show the owner the issues
  found, and the near misses left out, each in one line with its reason; the owner adjusts the set.

On a `forgejo` board, an edge of the epic into another repository is an ordinary blocker, never a child. Ask the owner
about each other edge that is neither a slice nor ruled on in the note: is that issue a child?

- **Yes:** add `See epic #<N>.` to its `## Decisions`, as `repo-config.md`, "Questions and decisions in an issue", says,
  with the section where it is missing.
- **No:** it is an ordinary blocker of the epic.

Read each issue with its comments, its edges and, where there is a board, its board state. An empty set → stop and
tell the owner. When every issue in the set is already closed, go to step 5.

*Done when:* every issue in the set has been read, not just listed, and for a topic the owner has confirmed the set.

## 2. Order it with the owner

Propose an order from the edges. For each issue: what it waits on, what can run in parallel with it, and the reason for
its place — an edge, risk early, a decision another issue needs. Each edge the owner adds or drops becomes an override,
named beside its issue. Name each issue's open questions beside it; they are answered in that issue's `/implement` align
step, or here when the owner wants to.

*(convention)* An answer given here goes into its issue as `repo-config.md`, "Questions and decisions in an issue",
says. One that holds for the whole epic goes into the epic body's `## Decisions`, and each child issue it covers reads
"See epic #N" in its own `## Decisions`.

*Done when:* the owner has confirmed the order.

## 3. Keep the order

Start the note with a line naming the epic's number or the topic's
search, by which a later call finds it, and the epic's ordinary blockers (step 1), then the issues in order, each with
its edges as read, its overrides, what runs in parallel with it, and the reason for its place. It stays a note; an issue only when the
owner asks for one, drafted as `public_text_drafts` in `repo-config.md` says.

Name the first unblocked issue (`/implement <M>`) and stop.

*Done when:* the note holds the confirmed order with its reasons, and the owner has the next issue.

## 4. Later call: show the progress

Read the note; for an epic, read its child issues again, as step 1 says. Then read each issue's state now: open or
closed, its edges, its pull request, a merged or closed one too, and its column from the board where there is one. Show
the owner what is done, what is in progress, what is unblocked, and which issue is next in the order. An issue the note
does not hold (added to the epic since), an edge added to or dropped from an issue since the note recorded it, or an
issue closed without a merge (in a repo that takes no pull requests: without a commit on the default branch that closes
it) goes to the owner, who rules on it; the note takes the ruling, and a changed order its reason.

When every issue in the set is closed, go to step 5; otherwise name the next issue (`/implement <M>`) and stop.

*Done when:* the owner has seen each issue's state as read now, and the next issue.

## 5. Close

Summarize what shipped. For an epic, ask the owner to confirm closing it; on their yes, `gh issue close <N>` (on a
`forgejo` board as "Closing" says), and its board item follows as `repo-config.md`, "Board", says. Once the epic is
closed, or for a topic, archive the note found in step 1, where one exists (`<note>` its path, `<name>` its file name
without `.md`):

```bash
~/.config/mise/tasks/knowledge-archive ~/Knowledge/archive/<repo>/<name> \
  "Historical — order kept by /epic for <#N or the topic>, closed <date>. Not current." <note>
```

*Done when:* the owner has ruled on closing the epic, and the note, where one exists, of a closed epic or a finished
topic is archived.
