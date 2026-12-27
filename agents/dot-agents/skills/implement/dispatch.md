# Dispatching the implementer and the review agents

The agent definitions under `~/.claude/agents/` carry the working rules, test and commit discipline, escalation,
scoring and report contracts. Include the shared memex lookup guidance for agents without global
instructions. Otherwise supply only the task facts below and the sentence "Implementer dispatch" names.
Models come from the definitions. Use another model only on the user's yes.

## Brief file

The lead writes `~/Knowledge/workspace/<repo>/brief-<N>.md` before dispatching — paste nothing an agent can read. It holds:

- **Issue** — `#<N>`, plus the epic `#<E>` when the issue says "See epic #E"; on a `forgejo` board also the
  command that reads them (`~/.claude/repo-config.md`, "Forgejo commands", "Reading an issue"), filled in
- **Worktree** — the absolute path, and the **base SHA**
- **Gate** and **agent rules** — verbatim from the `## Pipeline` of `AGENTS.md` (else `CLAUDE.md`), or the profile in a foreign repo
  (`~/.claude/repo-config.md`)
- **Extras** — task-specific only: files to read first, an exemplar to match, verification specifics, an ADR to write

In a convention repo the issue is the spec (`## Wanted`, `## Decisions`, `## Done when`, `## Out of scope`, and the
epic's `## Decisions`), so the brief holds nothing else and a decision never lives in the brief. An issue with an open
question or without `## Decisions` is not dispatched. In any other repo the brief adds **Goal** (two or three
sentences, naming what the change is for and what it is not for — "against a mistake, not against an attacker"),
**Done criteria**, **In scope** and **Out of scope**. In a convention repo the issue's `## Wanted` names what the change
is not for.

A change to a guard — a hook, a filter, a permission or deny rule, a lint — has among its Done criteria (in a
convention repo its `## Done when`) a count of the false denials the change causes on real recent work (session
transcripts, CI logs), beside the gaps it closes.

Where the exemplar is a mockup, the Extras give each shape its CSS draws beyond a box with a radius (a shadow or a
border on a rounded box, a bar clipped by `overflow`) as geometry: its path, radii and offsets, worked out from that
CSS and compared with the mockup in a browser. Elements that look alike are named with the CSS mechanism that draws
each.

## Division of work

The lead tracks the agreed scope, takes open decisions to the owner, dispatches agents, verifies findings and runs
the final gate. When the runtime does not load a role definition automatically, tell the agent to read
`~/.claude/agents/<role>.md` before starting. A Codex task name alone does not load that file.
The implementer owns technical investigation, the change and its tests. While implementation is underway, inspect
the live diff only to resolve a concrete blocker. Keep implementation and test edits with the implementer.
Reviewers inspect the completed change independently. Check their findings at the affected lines and use the saved
reports to avoid repeating the full review. These roles apply to Claude Code and Codex.

## Implementer dispatch

Spawn `implementer` with the brief path and any session constraint the user added. End the prompt with: *"Send your
full report as a message. Your final answer is then one sentence: status and head."*

Keep the implementer report in `report-<N>.md` next to the brief. Append fixes to it.
Record review findings in `review-<N>-<round>-<agent>.md` only when there are findings,
warnings or unresolved verdicts. Include the reviewed SHA, file and line, severity, score,
evidence, suggested fix and verdict. Summarize clean results in the report.

### Status routing

| Status | Lead action |
|---|---|
| `DONE` | Proceed to review |
| `DONE_WITH_CONCERNS` | Every concern goes to the reviewer as a named risk; one that touches correctness or scope also goes on the user's list, or to the user at once when the work cannot go on without the answer |
| `BLOCKED` / `NEEDS_CONTEXT` | When the work cannot go on without the answer, take the specifics to the user now, put a decision into the issue (convention repo) or the brief, and resume it with the answer; otherwise put them on the user's list and resume it to finish what does not depend on them |

A question an agent asks mid-run reaches the user verbatim, at the time `SKILL.md`, step 3, sets; the lead answers only
what the issue or the repo's facts already answer.

## Review dispatch

Start the agents `~/.claude/review-agents.md` names. Each gets the range as two SHAs and fetches the
diff itself: `<base>` is the merge base with main (`git -C <wt> merge-base HEAD origin/main`), in a fix round the last
reviewed commit as `review-agents.md`, "Fix rounds", sets. Beyond that:

- `reviewer` — the brief path, the saved report path and the repo's review checks
- `architecture-reviewer` — the worktree, the brief path, and per decision the old behaviour it replaces
- `prose-reviewer` — the worktree and the brief path; on the drafted PR body (`SKILL.md`, step 8), the worktree,
  `<base SHA>..HEAD` and the body's path `~/Knowledge/workspace/<repo>/pr-body-<N>.md`
- `test-reviewer` — the worktree, the brief path, the saved report path and the gate's test command
- `failure-reviewer`, `security-reviewer` — the worktree and the brief path

Pass the scope and earlier findings without judging them — "don't flag X" or "treat Y as minor" corrupts the review.
The lead checks only a finding's facts, as `review-agents.md`, "Routing the findings", says.

## Fix dispatch

Send the batched findings to a fresh implementer with the brief, report and relevant reviews.
Use the same prompt ending as the initial dispatch. Apply `review-agents.md`, "Fix rounds", to
the resulting delta.

A finding against a comment or docstring — wrong, repeated, or restating code — is fixed by deleting it; the prompt
says so. Only a contract the code cannot show is rewritten, in the fewest words, and a fix adds no comment, not even a
pointer to the doc that holds the fact.
