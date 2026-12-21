# Review agents

Which agents review a change, how a fix round is reviewed, and where each finding goes — for `/implement`, `/pr-review`
and a plain session alike. The scale holds everywhere; routing and grouping are for a change of our own, and someone
else's PR goes by the last paragraph.

## Which agents run

Inspect the changed files and diff. Run matching reviewers in parallel against the same snapshot.
Keep it unchanged while they read. Use fresh contexts and pass the relevant earlier findings.
A review with no concrete defect is complete.

| Agent | Run when |
|---|---|
| `reviewer` | Code, tests, configuration or agent instructions change |
| `architecture-reviewer` | A change introduces a module, boundary, shared rule or contract, changes ownership, or replaces behaviour that might survive elsewhere |
| `prose-reviewer` | Human documentation, comments, docstrings, or agent instructions change |
| `test-reviewer` | Test files change |
| `failure-reviewer` | Error handling, fallback, retry or failure reporting changes |
| `security-reviewer` | Untrusted data reaches a shell, subprocess, path or URL, or the change touches authentication, credentials, permissions, guards, external deserialization or network exposure |

Count agent definitions, skills, rule files and this table as instructions. Pure copy edits to
instructions and comment-only or documentation-only changes need just prose review unless
another risk in the table applies. For prose, check truth in human docs and commit messages,
and necessity as well in instructions and code comments. For critical changes, offer the optional
Fable review only where available and only run it with permission.

## Fix rounds

For our changes, batch the confirmed fixes. The lead checks each fix against the original
finding, the final diff and the affected tests. End there for minor fixes with no new risk.

For a Critical or Important fix, a behaviour change or a new risk, run one
focused review of the delta from the last reviewed SHA. Use `reviewer` in re-review mode for
code, tests, configuration and instructions. Add specialists only for risks the fix touches. Pure prose goes to
`prose-reviewer`. Give each agent the earlier findings it must verify. Dispatch the security or
failure reviewer for new paths matching their triggers, including in CI fixes and changes
requested by the owner. After a rebase onto
a moved base, agree the range with the owner using `git range-diff`.

Stop after that check. Bring unresolved defects and new findings to the owner with evidence
and a recommendation. Block landing on unresolved Critical or Important defects. A fix the
owner requests gets the same targeted check. Repeat a full review only on request.

For `pr-review` on someone else's changes, check the author's delta against earlier threads.
Assign earlier threads to `reviewer` to check against the current head, including unchanged
files. Specialists inspect only the delta. Use the table for new risks, including security. After two re-reviews bring open threads to the owner and
wait for a request before another round.

## Routing the findings

Merge all findings into one list, each tagged with its agent. Every agent grades on one scale — Critical, Important
or Minor, with a score from 0 to 100 and nothing below 50 reported — as its definition under `agents/` sets.

The lead checks every finding against the cited evidence. Get the owner's decision before
changing agreed behaviour, scope or a recorded decision. Batch the remaining confirmed
in-scope fixes for the implementer. Without an implementer the lead applies those fixes.

Bring the owner one list (the **user's list** in the skills) of open decisions with evidence and recommendations. Include
unconfirmed findings, proposed changes to agreed behaviour or decisions, anything outside
scope, and proposed deferrals or dismissals. Group related items. Ask early only for blockers.
When the owner chooses a fix, use the same focused verification.

For pre-existing issues use [the implementer's scope rules](agents/implementer.md#scope).
Fix small, behaviour-preserving by-catch in a separate commit and mention it in the PR body.
Ask before changing behaviour. For larger items let the owner choose whether to fix now,
file an issue or drop. File only what the owner selects.

**Someone else's PR** (`/pr-review`) has no implementer: every finding, `pre-existing` included, goes on the user's
list, which `/pr-review` keeps as a numbered list, one entry per finding, and a `pre-existing` finding's comment asks the contributor
whether they fix it in their PR.
