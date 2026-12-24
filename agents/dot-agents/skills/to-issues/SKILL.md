---
name: to-issues
description: Break a plan, spec, or PRD into independently-grabbable issues using tracer-bullet vertical slices, and publish them on the repo's board. Use when user wants to convert a plan into issues, create implementation tickets, or break down work into issues.
---

# To Issues

Break a plan into independently-grabbable issues using vertical slices (tracer bullets).

Publishes the issues and puts them on the repo's board, where it has one.

## Process

### 1. Read the board

Read the repo's profile, `~/Knowledge/workspace/<repo>/repo-profile.md`, as `~/.claude/repo-config.md` gives its path and schema. Without a profile, stop and ask the user to run `/setup-repo`; on an `azure-devops` board, or when `origin`'s host is not github.com and the board is not `forgejo`, stop with one line: this skill publishes to GitHub, and to Forgejo only on a `forgejo` board, which `/setup-repo` sets up. Otherwise its `board` decides the board step in Publish, as `repo-config.md`, "Board", says; on a `github` board, also read the board's `Priority` options, as `repo-config.md`, "GitHub commands", reads them.

On a `forgejo` board, first check `origin` against the profile, as `repo-config.md`, "Forgejo commands", says. Every issue command, reading included, then comes from that section, never from `gh`.

### 2. Gather context

Work from whatever is already in the conversation context. If the user passes an issue reference (issue number or URL) as an argument, fetch it with `gh issue view <ref> --comments` and read its full body and comments. On a `forgejo` board, "Reading an issue" in `repo-config.md`, "Forgejo commands", does that for an issue of the profile's repository; for any other, ask the user to paste it.

### 3. Explore the codebase (optional)

If you have not already explored the codebase, do so to understand the current state of the code. Issue titles and descriptions should use the project's domain glossary vocabulary, and respect ADRs in the area you're touching.

Look for opportunities to prefactor the code to make the implementation easier. "Make the change easy, then make the easy change."

### 4. Draft vertical slices

Break the plan into **tracer bullet** issues. Each issue is a thin vertical slice that cuts through ALL integration layers end-to-end, NOT a horizontal slice of one layer.

Slices may be 'HITL' or 'AFK'. HITL slices require human interaction, such as an architectural decision or a design review. AFK slices can be implemented and merged without human interaction. Prefer AFK over HITL where possible.

<vertical-slice-rules>
- Each slice delivers a narrow but COMPLETE path through every layer (schema, API, UI, tests)
- A completed slice is demoable or verifiable on its own
- Each slice is sized to fit in a single fresh context window
- Any prefactoring should be done first
- Prefer many thin slices over few thick ones
</vertical-slice-rules>

**Wide refactors are the exception to vertical slicing.** A **wide refactor** is one mechanical change — rename a column, retype a shared symbol — whose **blast radius** fans across the whole codebase, so a single edit breaks thousands of call sites at once and no vertical slice can land green. Don't force it into a tracer bullet; sequence it as **expand–contract**. First expand: add the new form beside the old so nothing breaks (one issue). Then migrate the call sites over in batches sized by blast radius (per package, per directory), each batch its own issue blocked by the expand issue, keeping CI green batch to batch because the old form still exists. Finally contract: delete the old form once no caller remains, in a last issue blocked by every migrate batch. When even the batches can't stay green alone, keep the sequence but let them share an integration branch that all block a final integrate-and-verify issue — green is promised only there.

### 5. Quiz the user

Present the proposed breakdown as a numbered list. For each slice, show:

- **Title**: short descriptive name
- **Type**: HITL / AFK
- **Blocked by**: which other slices (if any) must complete first
- **User stories covered**: which user stories this addresses (if the source material has them)
- **Priority**: one of the board's `Priority` options, where it has that field

Ask the user:

- Does the granularity feel right? (too coarse / too fine)
- Are the dependency relationships correct?
- Should any slices be merged or split further?
- Are the correct slices marked as HITL and AFK?
- Are the priorities right?

Iterate until the user approves the breakdown.

### 6. Publish

On a `forgejo` board, this replaces steps 1 to 4: publish each approved slice, blockers first, with the issue body template below and the commands in `repo-config.md`, "Forgejo commands": "Creating an issue", then "Recording a blocking edge" for each issue the slice is blocked by. When the source was an existing issue (an epic or a PRD) of the profile's repository, record one more, with that parent as the blocked issue and the slice as its blocker: Forgejo has no sub-issues. For a source issue of any other repository, record no such edge, cite it in the body by its URL instead of `#<N>`, and tell the user that no parent link was recorded.

On GitHub, detect the target repo from `git remote get-url origin` (parse `owner/name`).

For each approved slice, in dependency order (blockers first) so each blocker exists before the issues it gates — its internal id is then available for the native blocking relationship (the blocked_by sub-step below):

1. Create the issue. First write the title and the body to a file each with a file tool, since in a shell command backticks and `$NAME` in them would be expanded:
   ```
   gh issue create -R <owner>/<name> --title "$(cat <titlefile>)" --body-file <tmpfile> --assignee @me
   ```
   Capture the returned issue URL and number.
2. Put the issue on the board in Ready, as `repo-config.md`, "Board", says — on a `github` board with the commands under "GitHub commands", which also set its approved priority.
3. Record each blocking edge natively. For every issue this slice is **blocked by**, create the dependency through GitHub's issue-dependency API rather than relying on body text alone:
   ```
   gh api repos/<owner>/<name>/issues/<this-issue-number>/dependencies/blocked_by \
     --method POST -F issue_id=<blocker-issue-id>
   ```
   `issue_id` is the blocker's **internal id**, not its issue number — resolve it with `gh api repos/<owner>/<name>/issues/<blocker-number> --jq .id`. Publishing blockers first (above) guarantees the blocker exists before this call. If the endpoint is unavailable (older GitHub Enterprise, missing scope), fall back to a `Blocked by #<n>` line under the `Type:` line.
4. When the source was an existing issue (an epic or a PRD), link this issue to it natively as a sub-issue — `sub_issue_id` is this issue's internal id, resolved the same way:
   ```
   gh api repos/<owner>/<name>/issues/<parent-number>/sub_issues \
     --method POST -F sub_issue_id=<this-issue-id>
   ```

Use the issue body template below.

<issue-template>
Type: AFK

(or `Type: HITL — <the step that needs the human>`)

## Today

What exists now, from the user's perspective, as far as this slice is concerned.

## Wanted

A concise description of this vertical slice. Describe the end-to-end behavior, not layer-by-layer implementation.

Avoid specific file paths or code snippets — they go stale fast.

## Decisions

Only what the planning conversation actually settled: "See epic #<N>." when the source was an existing issue, plus the slice's own settled decisions, numbered `- D1: …`, `- D2: …`. With neither, leave the section out rather than writing "None." — the issue then is not ready until its questions are answered, and "None." is decided later, in `/implement`'s align step.

## To decide

The slice's open points, one checkbox each (`- [ ] …`). Leave the section out when there is none.

## Done when

- [ ] Criterion 1
- [ ] Criterion 2

Each criterion becomes a test that is seen failing first; one that only a manual check on hardware can show ends in "(device)".

## Out of scope

What this slice leaves untouched. Leave the section out when there is nothing to name.

</issue-template>

Do NOT close or edit the body of any parent issue; the native link (a sub-issue, on Forgejo a dependency) is the only change it gets.

Report all created issue URLs to the user at the end.
