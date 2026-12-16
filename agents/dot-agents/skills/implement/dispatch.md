# Dispatching the implementer and the review agents

The agent definitions under `~/.claude/agents/` carry the working rules, test and commit discipline, escalation,
scoring and report contracts. Include the shared memex lookup guidance for agents without global
instructions. Otherwise supply only the task facts below and the sentence "Implementer dispatch" names.
Models come from the definitions. Use another model only on the user's yes.

## Brief file

The lead writes `~/Memory/<repo>/brief-<N>.md` before dispatching — paste nothing an agent can read. It holds:

- **Issue** — `#<N>`, plus the epic `#<E>` when the issue says "See epic #E"
- **Worktree** — the absolute path, and the **base SHA**
- **Gate** and **agent rules** — verbatim from the `## Pipeline` of `AGENTS.md` (else `CLAUDE.md`), or the profile in a foreign repo
  ([`~/.claude/repo-config.md`](../../repo-config.md))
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

Save every report next to the brief: the implementer's whole to `report-<N>.md`, a fix round's appended; a review
agent's as an extract to `review-<N>-<round>-<agent>.md` — per finding its file:line, severity, score, what is wrong,
the evidence and the suggested fix, plus the `reviewer`'s ⚠️ items, every verdict that is not "addressed", and a
verify-only pass's `### Noticed` items. The final pass saves as `review-<N>-final-<agent>.md`, the verify-only pass as
`review-<N>-verify-reviewer.md`, the review of the user's K-th fix-now ruling as `review-<N>-ruling<K>-<agent>.md`. Fix
dispatches and later rounds work from these files.

### Status routing

| Status | Lead action |
|---|---|
| `DONE` | Proceed to review |
| `DONE_WITH_CONCERNS` | Every concern goes to the reviewer as a named risk; one that touches correctness or scope also goes on the user's list, or to the user at once when the work cannot go on without the answer |
| `BLOCKED` / `NEEDS_CONTEXT` | When the work cannot go on without the answer, take the specifics to the user now, put a decision into the issue (convention repo) or the brief, and resume it with the answer; otherwise put them on the user's list and resume it to finish what does not depend on them |

A question an agent asks mid-run reaches the user verbatim, at the time `SKILL.md`, step 3, sets; the lead answers only
what the issue or the repo's facts already answer.

## Review dispatch

Start the agents [`review-agents.md`](../../review-agents.md) names. Each gets the range as two SHAs and fetches the
diff itself: `<base>` is the merge base with main (`git -C <wt> merge-base HEAD origin/main`), in a fix round the last
reviewed commit as `review-agents.md`, "Fix rounds", sets. Beyond that:

- `reviewer` — the brief path, the saved report path and the repo's review checks
- `architecture-reviewer` — the worktree, the brief path, and per decision the old behaviour it replaces
- `prose-reviewer` — the worktree and the brief path; on the drafted PR body (`SKILL.md`, step 8), the worktree,
  `<base SHA>..HEAD` and the body's path `~/Memory/<repo>/pr-body-<N>.md`
- `test-reviewer` — the worktree, the brief path, the saved report path and the gate's test command
- `failure-reviewer`, `security-reviewer` — the worktree and the brief path

Pass the scope and earlier findings without judging them — "don't flag X" or "treat Y as minor" corrupts the review.
The lead checks only a finding's facts, as `review-agents.md`, "Routing the findings", says.

## Fix dispatch

When the routing in `review-agents.md` sends findings to the implementer, spawn a fresh `implementer` — never resume
the previous one, whose context grows with every round and whose prompt cache has usually expired by then — with the same brief, the saved
report and review files, and the findings to fix, ending the prompt as above; those files are its memory of the
earlier rounds. It fixes and reports; then `review-agents.md`, "Fix rounds", says which review follows: a fix round,
none until the final pass, the verify-only pass, or a ruling's review.

A finding against a comment or docstring — wrong, repeated, or restating code — is fixed by deleting it; the prompt
says so. Only a contract the code cannot show is rewritten, in the fewest words, and a fix adds no comment, not even a
pointer to the doc that holds the fact.
