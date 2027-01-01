# Repo config — the global defaults, the repo's `AGENTS.md` or `CLAUDE.md`, and `repo-profile.md`

The facts the pipeline needs about a repository have three homes, by kind:

| Kind | Home | Holds |
|---|---|---|
| Policies that hold everywhere | this file, "Global defaults" | `merge_policy`, `green_definition`, `public_text_drafts` |
| Facts about the repository | the repo's own `AGENTS.md` (else `CLAUDE.md`), section `## Pipeline` | gate, review checks, worktree task, agent rules |
| The owner's own facts per repo | `~/Knowledge/workspace/<repo>/repo-profile.md` | ownership, board, user gate, departures from a global default — and, for a foreign repo, the repository facts too |

In the owner's repos that have moved, and in an own repo that had neither file, the root `CLAUDE.md` is only
`@AGENTS.md`, since Claude Code reads no `AGENTS.md` beside a `CLAUDE.md`; the facts live in `AGENTS.md`.

`<repo>` is the basename of the main checkout's root
(`basename "$(dirname "$(git rev-parse --path-format=absolute --git-common-dir)")"`), the name the workspace uses.
`/setup-repo` writes the profile and drafts `## Pipeline`; a skill that needs the profile and finds none asks the owner
to run it.

## Own or foreign

The profile's `ownership` is `/setup-repo`'s verdict. Without a profile, a skill that needs only the verdict runs
`~/.agents/skills/setup-repo/ownership.sh <root>` and reads it as `setup-repo`, step 2, says; no verdict → ask the
owner. Before a skill writes about a repo, it states **"own repo"** or **"foreign repo, writing only to
~/Knowledge/workspace/<repo>/"**.

## Global defaults

Each holds in every repo unless its profile departs from it under `defaults`.

- **`merge_policy: user`** — the owner merges every PR, and this policy has no departure. A session leaves its PR
  open, reports its state and what is left, and stops; after a refusal it does not look for another way to merge,
  complete or auto-complete the PR. `hooks/block_pr_merge.py` refuses the explicit forms; what it refuses and what it
  cannot see: `~/.claude/README.md`, "Merge hook" under "Guard hooks". The settings `deny` list matches merge
  commands as plain text, so a Bash call that only mentions one is denied too: write such text with an edit tool,
  never in a commit message.
- **`green_definition`** — every required CI check passes; where the repo runs SonarCloud, its quality gate passes with
  0 unresolved issues the PR introduced.
- **`public_text_drafts: always`** — every public text is drafted for the owner's approval before posting. Two
  exceptions are written directly:
  - An issue edit that records a decision the owner made — in their own issue or the maintainer section of someone
    else's — is written in the format below and named to the owner in one line; ask first only when the wording would
    add something undecided.
  - The lead's pull request and later edits to its body, as `implement`, steps 8 and 9, say.

  The other value, `waived`, posts directly.

## Questions and decisions in an issue

In a repo whose `AGENTS.md` (else `CLAUDE.md`) has `## Where decisions live`, the issue's `## Decisions` is the home of each change's decisions, and an ADR in the repo is linked from that issue.

- **In an issue someone else opened, their text stays as they wrote it.** The questions and decisions go into a section appended below it: a `---` line, then `> [!NOTE]` / `> Added by the maintainer.`, then the sections. Checking off their own `## To decide` items is the only change to their text.
- **`## To decide` is a checkbox list, one question each.** An answered question is checked off and points to its decision (`- [x] … → D1`); the question stays.
- **An open question is an unchecked item or any other text.** Checked items with their indented continuation lines, blank lines and `_No response_` are not open.
- **Decisions are numbered and appended** (`- D1: …`). A decision that changes is struck through, and the new one follows with its date (`- ~~D2: …~~`, then `- D2 (changed YYYY-MM-DD): …`).

## Blocking edges

An issue's **edges** are the issues it is blocked by, in the two places `/to-issues` writes them: the native
dependencies (`gh api 'repos/{owner}/{repo}/issues/<n>/dependencies/blocked_by' --jq 'map(.number)'`; on a `forgejo`
board as "Forgejo commands" reads them) and, where the endpoint was unavailable, the `Blocked by #<n>` lines in its
body; both are read. An edge to an open issue blocks it.

## The `## Pipeline` section of the repo's `AGENTS.md` (else `CLAUDE.md`)

In the owner's repos the repository facts live there; the lead copies the gate and the agent rules into every brief
([`skills/implement/dispatch.md`](skills/implement/dispatch.md)). Where another section of that file already
states a fact, the entry points there.

```markdown
## Pipeline

- **Gate**: `mise run test`, `mise run gate`
- **Review checks**: `ruff check <files>`, `basedpyright <files>`
- **Worktree task**: `mise run worktree-new`
- **Agent rules**:
  - Scratch files go in the agent's scratchpad, never inside the worktree.
  - Run the gate once; never start a second run while one is still going.
```

- **Gate** — the battery, run from the worktree root before a PR; it covers at least what CI enforces. Prefer the repo's
  task runner over naming tools directly.
- **Review checks** — the lint and type commands the reviewer runs on changed files only.
- **Worktree task** — optional: creates a worktree at the convention path (type, slug, base); without it,
  `~/.config/mise/tasks/worktree-ceiling <repo>`, then `git worktree add` at the path the `worktree` skill gives.
- **Agent rules** — rules for the implementer beyond its definition (gate duration, staging, rule files to read);
  left out when there are none.

## `repo-profile.md`

`~/Knowledge/workspace/<repo>/repo-profile.md` contains front matter, a heading, and one fenced yaml block.

```markdown
---
name: repo-profile
type: project
description: The owner's pipeline facts for <repo> — ownership, board, user gate, departures from the global defaults
---

# Repo profile — <repo>
```

```yaml
# /setup-repo's verdict ("Own or foreign" above). A foreign repo keeps its
# repository facts here, since nothing may be written into its tree.
ownership: own            # own | foreign

# Optional: left out when the repo has no board. Kinds under "Board" below.
board:
  kind: github
  project_owner: <owner>
  project_number: <n>
  project_id: <PVT_...>
  status_field_id: <PVTSSF_...>
  in_progress_option_id: <hex>
  ready_option_id: <hex>
# board:
#   kind: azure-devops
#   organization: <organization>
#   project: <project>
#   ready_state: <the state name for "ready", e.g. To Do>
#   in_progress_state: <the state name for "in progress", e.g. In Progress>
# board:
#   kind: forgejo
#   host: <host[:port], e.g. git.example.org>
#   repository: <owner>/<repo>

# What only the owner can verify before a change counts as done (target
# hardware, an environment they control); empty if none. In a convention
# repo, an issue's user-gate items are its `## Done when` criteria marked
# "(device)".
user_gate: <when and how the owner verifies, or empty>

# Optional: departures from the global defaults, each with its reason.
defaults:
  green_definition: <this repo's bar>   # <reason>

# Foreign repo only: the repository facts the `## Pipeline` section holds
# in the owner's repos, under these names.
gate:
  - <command>
review_checks:
  - <command> <files>
worktree_task: <command>       # optional
agent_rules: |                 # optional
  <free text>
```

## Board

The profile's `board` kind decides every board step: `github` and `forgejo` use the commands below; `azure-devops` goes
through the `azure-devops-boards` skill, under the profile's `ready_state` and `in_progress_state`; no board skips every
board step and says so in one line. Only GitHub's automation moves an item to Done; on `forgejo` Done is the closed
issue; on `azure-devops` the owner confirms first, and no skill moves one to Done on its own.

`/next` and `/implement` work on GitHub, on Azure DevOps, and on Forgejo with a `forgejo` board, which `/setup-repo`
sets up; `/epic` works on GitHub and on such a Forgejo. When `origin` is on anything else, they stop and say this in one
line.

### GitHub commands

Resolving the IDs (`/setup-repo`): the project from `gh project list --owner <owner>`; then `project_id` from `gh project view <n> --owner <owner> --format json --jq .id`; `status_field_id` and the option ids from `gh project field-list <n> --owner <owner> --format json` — the field named `Status` and its options for in progress and ready. On a board without such a field or options, ask the owner which ones stand for them.

Reading the items in In Progress and Ready (`/next`): `gh project item-list <n> --owner <owner> --format json --limit <total>`, filtered by status, with `<total>` from `gh project item-list <n> --owner <owner> --format json --limit 1 --jq .totalCount` — without `--limit`, gh returns the first 30 items only. A `<total>` of 0 means an empty board: skip the `--limit <total>` call.

Moving an existing issue to In Progress resolves the item id via the issue's `projectItems` connection, then sets Status:

```bash
item_id=$(gh api graphql -f query='{ repository(owner: "<owner>", name: "<repo>") { issue(number: <N>) { projectItems(first: 5) { nodes { id project { number } } } } } }' --jq '.data.repository.issue.projectItems.nodes[] | select(.project.number == <n>) | .id')

gh api graphql -f query="mutation { updateProjectV2ItemFieldValue(input: { projectId: \"<project_id>\", itemId: \"$item_id\", fieldId: \"<status_field_id>\", value: { singleSelectOptionId: \"<in_progress_option_id>\" } }) { projectV2Item { id } } }"
```

Run it for the issue and for its parent epic (the epic move is idempotent — once per epic is enough).

Putting a new issue on the board in Ready (`/to-prd`, `/to-issues`) adds it to the project, then sets Status:

```bash
item_id=$(gh project item-add <n> --owner <owner> --url <issue-url> --format json --jq .id)

gh project item-edit --id "$item_id" --project-id <project_id> --field-id <status_field_id> --single-select-option-id <ready_option_id>
```

Priority (`/to-prd`, `/to-issues`): the board's single-select field named `Priority`, read when the skill
reads the board; its option names are what the plan proposes from:

```bash
gh project field-list <n> --owner <owner> --format json --jq '.fields[] | select(.name == "Priority")'
```

Once the item is in Ready, set the approved option:

```bash
gh project item-edit --id "$item_id" --project-id <project_id> --field-id <priority_field_id> --single-select-option-id <option_id>
```

A board without that field has no priority step, and Publish says so in one line.

### Forgejo commands

Forgejo's API cannot move a project item, so two labels stand in for the columns: `status/ready` and `status/in-progress`. Both are exclusive, so setting one removes the other. `<host>` and `<repository>` are the profile's `host` and `repository`.

Checking `origin` (`/to-prd`, `/to-issues`, `/implement`, `/epic`, `/grill-with-docs`), so that nothing is written into another repository: `git remote get-url origin` must name the profile's `host`, an ssh remote's port aside, and its `repository`. Otherwise stop, name both, and ask the user to run `/setup-repo`.

Creating the labels (`/setup-repo`): read which of the two exist, then create only what is missing, since Forgejo accepts a second label of the same name. The last command repairs one that is not exclusive or is archived:

```bash
labels=$(forgejo-api -H <host> /repos/<repository>/labels) && jq -c '.[] | select(.name == ("status/ready", "status/in-progress")) | {id, name, exclusive, is_archived}' <<<"$labels"

fj -H <host> repo labels <repository> create status/ready 0e8a16 --exclusive -d "Ready to be picked up"
fj -H <host> repo labels <repository> create status/in-progress fbca04 --exclusive -d "Being worked on"

fj -H <host> repo labels <repository> edit <id> --exclusive true --archived false
```

Reading the open issues in progress and ready (`/next`), page by page until an empty one. The labels are matched here because the API's own `labels` filter ignores a name it does not know and then returns every issue:

```bash
page=1
while issues=$(forgejo-api -H <host> "/repos/<repository>/issues?type=issues&state=open&limit=50&page=$page") || exit 1; [ "$issues" != '[]' ]; do
  jq -c '.[] | {number, title, labels: [.labels[].name]} | select(any(.labels[]; . == ("status/ready", "status/in-progress")))' <<<"$issues"
  page=$((page + 1))
done
```

Moving an existing issue to In Progress:

```bash
fj -H <host> issue edit <repository>#<N> labels --add status/in-progress
```

Run it for the issue and for its parent ("Parent and slices" below). A new issue (`/to-prd`, `/to-issues`) goes to Ready the same way, with `status/ready`, once it exists. The command prints nothing on success; for a label the repo lacks it prints `'<label>' doesn't exist`, still exits 0 and sets nothing: have the owner run `/setup-repo`.

Reading an issue with its comments (`/to-issues`, `/next`, `/implement`, `/epic`):

```bash
fj -H <host> issue view <repository>#<N> && fj -H <host> issue view <repository>#<N> comments
```

Searching the issues by title, body, label and milestone (`/epic`), page by page until an empty one; `state=all` adds the closed ones. `<regex>` ignores case, as in `save|sync`. It is matched here because the API's `q` searches neither labels nor milestones, and its filters ignore an unknown name:

```bash
page=1
while issues=$(forgejo-api -H <host> "/repos/<repository>/issues?type=issues&state=open&limit=50&page=$page") || exit 1; [ "$issues" != '[]' ]; do
  jq -c --arg re '<regex>' '.[] | select(any(.title, .body, .labels[].name, (.milestone.title // ""); test($re; "i"))) | {number, state, title, labels: [.labels[].name], milestone: .milestone.title}' <<<"$issues"
  page=$((page + 1))
done
```

Changing an issue's body (`/to-issues`, `/implement`, `/epic`, `/grill-with-docs`) replaces it whole. Right before the change, write the raw body to a file, since `fj issue view` puts `> ` before each line; edit that file with a file tool, then send it. An empty text would erase the body, so it is not sent:

```bash
issue=$(forgejo-api -H <host> /repos/<repository>/issues/<N>) && jq -j .body <<<"$issue" > <bodyfile>

body=$(cat <bodyfile>) && [ -n "$body" ] && fj -H <host> issue edit <repository>#<N> body -- "$body"
```

Creating an issue (`/to-prd`, `/to-issues`, `/implement`, `/epic`), then assigning it to the logged-in user. First write the title and the body to a file each with a file tool, since in a shell command backticks and `$NAME` in them would be expanded:

```bash
fj -H <host> issue create -r <repository> --no-template "$(cat <titlefile>)" --body-file <tmpfile>

user=$(forgejo-api -H <host> /user) && fj -H <host> issue assign <repository>#<N> "$(jq -r .login <<<"$user")"
```

The first prints `created issue #<N>: <title>` on stderr; the issue's URL is `https://<host>/<repository>/issues/<N>`. `/to-prd` and `/to-issues` then move it to Ready, as above. `--no-template` is needed wherever the repo has issue templates. Where the repo has disabled blank issues, fj answers that a template is required and creates nothing: stop and tell the user.

Each issue is created once. When the create command fails in any other way, the issue may exist all the same: look for its title among the newest issues before running it again:

```bash
issues=$(forgejo-api -H <host> "/repos/<repository>/issues?type=issues&state=open&limit=10") && jq -c '.[] | {number, title}' <<<"$issues"
```

When a later step fails, name it to the user with the issue's number and repeat that step alone.

Recording a blocking edge (`/to-issues`), both given by issue number; the first waits for the second:

```bash
fj -H <host> issue depend add <repository>#<blocked> <blocker>
```

fj does not say why an add failed, and an edge that already exists fails too, so then read the blocked issue's edges.

Reading an issue's edges (`/to-issues`, `/next`, `/implement`, `/epic`), page by page until an empty one; an edge into another repository is named with it:

```bash
page=1
while edges=$(forgejo-api -H <host> "/repos/<repository>/issues/<N>/dependencies?limit=50&page=$page") || exit 1; [ "$edges" != '[]' ]; do
  jq -c '.[] | {number, state, repository: .repository.full_name, slice: (.body | test("See epic #<N>\\b"))}' <<<"$edges"
  page=$((page + 1))
done
```

An HTTP 404 here, for an issue that can be read, means the repo has dependencies switched off: its edges are the `Blocked by #<n>` lines alone. `/to-issues` then puts that line under the slice's `Type:` line, as "Changing an issue's body" above says, and leaves a parent issue as it is, telling the user that the link is missing.

Parent and slices (`/next`, `/implement`, `/epic`): Forgejo has no sub-issues, so a parent issue (a PRD or an epic) has an edge to each of its slices, and the slice's body says `See epic #<parent>`; the command above prints such an edge with `slice: true`. An edge into another repository is no slice, whatever it prints. An issue's parent is the one its body names this way and whose edges list it; with dependencies switched off, the body alone names it, and "Searching the issues" with `state=all` and `See epic #<parent>\b` finds the slices. The parent's edges do not block its slices; a slice waits only for its own edges.

Opening a pull request, and changing its title or body (`/implement`), each text from a file as for an issue:

```bash
fj -H <host> pr create -r <repository> --head <branch> "$(cat <titlefile>)" --body-file <bodyfile>

fj -H <host> pr edit <repository>#<PR#> title "$(cat <titlefile>)"

body=$(cat <bodyfile>) && [ -n "$body" ] && fj -H <host> pr edit <repository>#<PR#> body -- "$body"
```

The first targets the default branch and prints `created pull request #<PR#>: <title>`. For a branch whose pull request is already open it fails and creates nothing.

Reading the open pull requests (`/next`), page by page until an empty one; an HTTP 404 here, for a repo whose issues can be read, means it has no pull requests this login can read:

```bash
page=1
while prs=$(forgejo-api -H <host> "/repos/<repository>/pulls?state=open&limit=50&page=$page") || exit 1; [ "$prs" != '[]' ]; do
  jq -c '.[] | {number, title, draft, branch: .head.ref, sha: .head.sha}' <<<"$prs"
  page=$((page + 1))
done
```

Reading the pull requests that close an issue, merged and closed ones too (`/epic`), page by page until an empty one:

```bash
page=1
while events=$(forgejo-api -H <host> "/repos/<repository>/issues/<N>/timeline?limit=50&page=$page") || exit 1; [ "$(jq length <<<"$events")" != 0 ]; do
  jq -c '.[] | select(.ref_action == "closes") | .ref_issue | {number, title, state, merged: .pull_request.merged, repository: .repository.full_name}' <<<"$events"
  page=$((page + 1))
done
```

In a repo that takes no pull requests, reading the commits on the default branch that close an issue (`/epic`):

```bash
git fetch -q origin && git log --oneline -i -E --grep '\b(close[sd]?|fix(e[sd])?|resolve[sd]?):? #<N>\b' origin/<default-branch>
```

Reading the checks of a pull request (`/next`, `/implement`) by its head commit, page by page until an empty one. The command exits 0 whatever they say, and prints nothing while none has reported:

```bash
page=1
while checks=$(forgejo-api -H <host> "/repos/<repository>/commits/<sha>/status?limit=50&page=$page") || exit 1; [ "$(jq '.statuses | length' <<<"$checks")" != 0 ]; do
  jq -c '.statuses[] | {context, status}' <<<"$checks"
  page=$((page + 1))
done
```

Closing: `Closes #<N>` in a commit message closes the issue once the commit reaches the default branch; in a repo that takes changes by pull request it stands in the PR body and closes the issue at the merge. Forgejo leaves a blocked issue open. No skill closes an issue on its own; `/epic` closes the epic on the owner's yes:

```bash
fj -H <host> issue close <repository>#<N>
```

There is no priority: Publish and `/next` say so in one line.
