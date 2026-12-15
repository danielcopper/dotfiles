# Review agents

Which agents review a change, how a fix round is reviewed, and where each finding goes — for `/implement`, `/pr-review`
and a plain session alike. The scale holds everywhere; routing and grouping are for a change of our own, and someone
else's PR goes by the last paragraph.

## Which agents run

Read the diff (`git diff --name-status <range>`, and `git diff <range>` for content triggers such as error handling)
and start every agent whose trigger hits, in parallel in one message. The table alone decides; there are no size tiers.

- **Code** — production code, a changed test file, or a changed instruction file (agent definition, skill,
  `AGENTS.md`, `CLAUDE.md`, `.claude/rules/`, this file).
- **Production code** — a changed source file outside tests, docs and config, and an instruction file the diff adds a
  rule, section or skill to. A change to an instruction file's existing rules is only code.
- **Prose** — a comment, docstring, doc page, README, ADR or invariant register the diff adds or changes, and an
  instruction file the diff adds a rule, section or skill to. Docs written for humans (READMEs, `docs/`, ADRs) are
  prose only.

| Agent | Run when | Why |
|---|---|---|
| `reviewer` | code changed | does the diff deliver the spec; correctness; project-guideline violations |
| `architecture-reviewer` | production code changed | fit with the tree: reuse, one home per fact, sibling patterns, written rules and design practice, less code, no site left doing the old behaviour |
| `prose-reviewer` | prose changed | is every sentence true at head, and every comment and instruction needed; in a first review, the comments already in the touched units too; docs for humans and commit messages for truth only |
| `test-reviewer` | test files changed (`*Tests*`, `*.test.*`, `*.spec.*`, `test_*.py`, `*_test.py`, `tests/**`) | do new tests pin the claimed behaviour? At most one mutation probe per new "Done when" test |
| `failure-reviewer` | first review only: error handling changed (`try`/`catch`/`except`, `Result<>`, `.catch(`, fallback branches and defaults, retries, discarded exit codes) | swallowed failures, unasked fallbacks, fail-open paths, messages for the wrong audience |
| `security-reviewer` | first review only: the change touches a security topic — untrusted input (network, other people's repositories or files, model output) reaching a shell, subprocess, path or URL; auth, tokens or credentials; permissions, guards or safety hooks; deserialising outside data; a service exposed to the network. A shell call or path write with the owner's own values is none | exploitable paths from an untrusted source to a sink |

The last three rows are the **specialists**. Exception: a single-file edit the lead writes itself, or a fix round's
delta, that changes only docs written for humans or only comments gets `prose-reviewer` alone; in a fix round its
prompt carries every finding to judge and it gives the verdict on each. For an unusually complex or critical change,
the lead offers the user a Fable-model reviewer and starts it only on their yes.

## Fix rounds

After the first review and each fix round, the findings sent to the implementer go out in one fix dispatch. Such a
dispatch carrying a Critical or Important finding has its delta reviewed as the next **fix round**; one carrying only
Minor findings gets no round, and the final pass reads it. A change gets at most two fix rounds. A fix round reviews
only the delta, `git diff <last-reviewed> HEAD`, also across an autosquash; after a rebase onto a moved base the lead
agrees the range with the user first (`git range-diff`). Every agent starts fresh. Who runs in a round below holds
unless the exception in "Which agents run" covers the delta.

The **findings to judge** are those the last fix dispatch sent to the implementer, plus earlier ones a verdict left not
or partially addressed — not those waiting on the user's list.

- `reviewer` — always, in the re-review shape of `agents/reviewer.md`, with the previous round's saved files and the
  findings to judge.
- `prose-reviewer` — when the delta changes prose; `architecture-reviewer` — when it adds a unit (a function, file,
  constant, section, or rule of an instruction file). Both get the previous round's saved files, so an earlier topic is
  no new finding.
- `test-reviewer` — when the delta changes a test file.

After fix round 2, every open Critical or Important finding goes on the user's list with the lead's recommendation.
When a fix round's findings are mostly new cases rather than defects in what the change set out to do, the lead stops
the rounds early the same way.

When the rounds end, the loop ends with them unless a fix dispatch changed the branch since the first review. Then one
**final pass** reads the whole change, base to head: `reviewer` in the re-review shape with the findings to judge, and
`architecture-reviewer`, `prose-reviewer` and `test-reviewer` where their triggers hit the whole change, each with every
earlier round's saved files, so a topic raised before is no new finding. Its findings are routed like any other, and
those sent to the implementer, Minor ones included, go out in one fix dispatch that one **verify-only** pass by
`reviewer` alone checks; what that pass leaves open, the breakage it reports and its `### Noticed` items go on the
user's list. The loop ends there, or after the final pass when it sends the implementer nothing.

A finding the user rules fix now — during the rounds, after them, with or without a final pass — gets one fix dispatch
of its own, reviewed with a fix round's cast but not counted against the two; no round follows it, and what that review
leaves open or finds goes on the user's list. One landing during the rounds counts as a fix that changed the branch, so
the final pass still follows them.

A PR re-review (`/pr-review`, after the author pushed fixes) is a fix round with the user's earlier threads as the
findings to judge, and `security-reviewer` runs as well when its trigger hits the author's new delta; N counts the
user's earlier rounds on the PR (ask when unclear). After re-review 2 every open thread goes on the user's list with the
lead's recommendation, and no re-review runs unless the user asks.

## Routing the findings

Merge all findings into one list, each tagged with its agent. Every agent grades on one scale — Critical, Important
or Minor, with a score from 0 to 100 and nothing below 50 reported — as its definition under `agents/` sets.

On a change of our own, the lead checks each finding at its artifact — the cited file:line, quoted text or command —
and it is fixed as recommended, without asking the user; fix rounds run without a go. Only what needs the user goes on
**the user's list**:

- **On the change** → the implementer, reviewed as "Fix rounds" says. It goes on the user's list instead when its fix
  changes behaviour or touches a decision recorded in the issue, or when the lead recommends deferring or dropping it,
  with the reason. A finding about a case the spec leaves out — what the change is not for, or its Out of scope — is no
  defect of the change: it goes on the user's list in the defer-or-drop group, recommended as a later issue or as an
  accepted gap, and reaches the implementer only when the user rules it in. One that does not hold at its artifact, or
  cannot be confirmed, is listed marked "not confirmed".
- **By-catch** (tagged `pre-existing`, or listed by the implementer) goes by its class, as
  [`agents/implementer.md`](agents/implementer.md), "## Scope", defines small:
  - **Small** → fixed in this change as its own commit; the PR body names it in one sentence.
  - **Changes behaviour** → the user's list, recommending a fix here; a yes becomes a decision of the issue.
  - **Large** → the user's list: fix here, open an issue, or drop. Nobody proposes an issue by default.

The user's list is one list, each entry with the lead's recommendation, handed to the user when the review loop ends;
it stops the run earlier only when the work cannot go on without an answer. Whatever the user rules fix now goes to the
implementer as "Fix rounds" says.

On the user's list, findings are grouped: those the lead recommends deferring or dropping, one group per theme,
deduplicated, ruled as a whole or split; findings whose fix changes behaviour or touches a decision, not-confirmed
findings, behaviour-changing by-catch, large by-catch, the cap's leftovers, and what a verify-only pass or a ruling's
review leaves open or reports, each a group of its own with its own choices. A group names each finding on a line of its
own; every finding stays in its saved file (`skills/implement/dispatch.md`). None is dropped.

**Someone else's PR** (`/pr-review`) has no implementer: every finding, `pre-existing` included, goes on the user's
list, which `/pr-review` keeps as one task per finding, and a `pre-existing` finding's comment asks the contributor
whether they fix it in their PR.
