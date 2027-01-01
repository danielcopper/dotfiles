# Claude Code Configuration

Custom configuration for Claude Code: the issue/epic workflow system (skills + agents + guard hooks), TTS hooks, and settings.

## Quick Start

```bash
# New machine setup — installs Python deps + downloads TTS models
~/.claude/setup.sh
```

Works on **Arch** and **Ubuntu/Debian** (auto-detects package manager).

Requirements:

- Python 3.12+
- `curl` for model downloads

### WSL2 Audio Prerequisites

TTS uses PulseAudio via WSLg. This works out of the box on Windows 11 if:

- WSLg is enabled (`guiApplications` is not set to `false` in `~/.wslconfig`)
- WSL is up to date (`wsl --update`)

`setup.sh` auto-installs `libpulse` (Arch) or `pulseaudio-utils` (Ubuntu).
If audio doesn't work, try `wsl --shutdown` and restart.

On native Linux, any PulseAudio or ALSA setup works — `paplay` or `aplay`.

## TTS (Text-to-Speech)

`stop.py`, `subagent_stop.py`, `notification.py` and `post_tool_use.py` announce task completions, questions and tool errors via TTS. They are not wired in `settings.json`; to use TTS, set `[tts] enabled` to `true` and wire each with `--notify` under its event (Stop, SubagentStop, Notification, PostToolUse).

### Providers (configured in `hooks/config.toml`)

| Provider             | Quality   | Latency | Setup      | Languages                  |
| -------------------- | --------- | ------- | ---------- | -------------------------- |
| **Kokoro** (default) | Excellent | ~2s     | `setup.sh` | EN, JP, KR, CN, FR, ES, IT |
| **Piper**            | Good      | ~1s     | `setup.sh` | EN, DE, FR, ES, + 30 more  |
| **Windows**          | Robotic   | ~3s     | None (WSL) | EN                         |

### Audio Playback

Playback method is auto-detected:

1. **paplay** — native PulseAudio via WSLg (fastest, ~0ms overhead)
2. **PowerShell** — fallback for WSL without WSLg (~2s overhead)

### Configuration

Edit `hooks/config.toml`:

```toml
[tts]
provider = "kokoro"          # kokoro, piper, windows
voice = "am_michael"         # see config.toml for full voice list
kokoro_model = "kokoro-v1.0.int8"  # int8 (88MB) or fp16 (170MB)
```

### Models

Models live in `hooks/utils/tts/models/` (gitignored, downloaded by `setup.sh`):

| Model                    | Size   | Provider         |
| ------------------------ | ------ | ---------------- |
| `kokoro-v1.0.int8.onnx`  | 88 MB  | Kokoro (default) |
| `voices-v1.0.bin`        | 27 MB  | Kokoro voices    |
| `en_US-lessac-high.onnx` | 109 MB | Piper fallback   |

## Hooks

Configured in `settings.json`.

| Hook                    | Event            | Purpose                                             |
| ----------------------- | ---------------- | --------------------------------------------------- |
| `block_pr_merge.py`     | PreToolUse (Bash) | Denies the explicit forms of merging or completing a pull request — see [Merge hook](#merge-hook) |
| `block_disk_wipe.py`    | PreToolUse (Bash) | Denies mkfs, wipefs, dd onto a device node and redirects onto a block device — the one destruction the auto-mode classifier does not name. Every other deletion (`rm`, `git reset --hard`, `checkout -- path`, `branch -D`, force push) is the classifier's call |
| `remote_settings_watch.py` | SessionStart  | Show what changed in `~/.claude/remote-settings.json` since the last session start. Redacted: every value at or below a key that names a secret (token, auth, secret, password, key, header, credential), and every value holding a token-shaped string: a known token prefix (`sk-`, `gh?_`, `github_pat_`, `xox?-`, a JWT) or a run of 32 or more token characters that mixes letters and digits |
| `block_ai_attribution.py` | PreToolUse (Bash) | Block commits, PR/issue/release text, `gh api` writes and `az repos pr` text carrying AI attribution markers |
| `lint_published_markdown.py` | PreToolUse (Bash) | Block PR/issue/comment/release text and `gh api` writes whose markdown GitHub would render differently than intended — so far an issue reference (`#N`, `owner/repo#N`, `GH-N`, an issue, PR or discussion URL) inside a list item, which renders as a large title card. Reads the text through `hooks/utils/published_text.py` |
| `block_commit_on_main.py` | PreToolUse (Bash) | Refuses writes to a protected branch — see [Guard hooks](#guard-hooks) |
| `when_mentioned.sh`     | PreToolUse (Bash) | In front of five of the guards: starts the guard only for a command that mentions what it guards against — see [Guard hooks](#guard-hooks) |
| `worktree_create.sh`    | WorktreeCreate   | Creates worktrees at `<repo>/.worktrees/<name>` instead of `.claude/worktrees/`, with the mise ceiling in `.worktrees/.miserc.toml`; a `<type>/<slug>` name runs the `worktree-new` task script (branch + setup) |

### Debounce

TTS calls are debounced (2s) to prevent overlapping announcements when multiple hooks fire simultaneously. First hook wins.

## Workflow system

Issue work runs through skills (user-invoked, except where the table says otherwise) backed by custom agents, per-repo config, and guard hooks. Everything global lives in this package (stowed), except the global rules and the skills, which live in the `agents` package (`~/.agents/AGENTS.md`, `~/.agents/skills`); the per-repo facts live where "Per-repo config" below says.

### Skills (`skills/`)

| Skill                    | Invocation                     | Does                                                                                                                                              |
| ------------------------ | ------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| **implement**            | `/implement <issue#> [--go]`, or offered when issue work starts in a chat (`~/.agents/AGENTS.md`) | One issue end-to-end: read (and its handoff, if any) → align (every question asked here; `--go` skips the go when nothing is unclear, a typed `/implement` on a fully specified issue too) → worktree + board → implementer → review agents loop → gate evidence → PR (prose-reviewed body) → watch CI to green → user gate → hand-over to the owner → a background `pr-wait` until the merge (on a `forgejo` board the owner's word; in a repo without pull requests: user gate → the owner's go → landing) → close-out through `worktree-done` |
| **epic**                 | `/epic <epic#>` or `/epic <topic>` | Guidance, never code: orders an epic's child issues, or the open issues on a topic, with the owner (what waits on what, what runs in parallel, why), keeps the order in `~/Knowledge/workspace/<repo>/epic-<slug>.md`, and on a later call shows what is done, next and unblocked; the owner starts each `/implement` |
| **wayfinder**            | `/wayfinder [map]`, or offered when a chat turns into planning (`~/.agents/AGENTS.md`) | Planning only, never code, for an effort larger than one session: a private map under `~/Knowledge/workspace/<repo>/` of open questions resolved one per call, handed to `/to-prd` → `/to-issues` once clear |
| **writing-for-agents**   | model-invoked                  | Vendored from [mattpocock/skills](https://github.com/mattpocock/skills): how to write documents agents consume (skills, CLAUDE.md)                 |
| **toolbox**              | `/toolbox`                     | Router: names the skills to reach for and when — the entry point when unsure which skill fits                                                  |
| **setup-repo**           | `/setup-repo`                  | Decides own or foreign repo, detects gate, worktree task and board, asks the rest; in an own repo creates a Forgejo board's missing status labels and drafts the `## Pipeline` section of its `AGENTS.md` (else `CLAUDE.md`); writes `~/Knowledge/workspace/<repo>/repo-profile.md` for either; safe to run again |
| **next**                 | `/next [hint]`                 | Board picker: reads Ready + In Progress, open PRs, and recent commits, then commits to one recommendation for what to work on next                 |
| **deps-triage**          | `/deps-triage`                 | Classify open dependency/chore PRs (SAFE / LOOK / STUCK) with reasoning; hands the safe bucket the user ruled to the owner to merge                |
| **find-session**         | `/find-session <term>`         | Find Claude Code and Codex sessions by issue or topic in the current repo and worktrees, with resume commands                                        |

### Agents (`agents/`)

| Agent           | Model | Role                                                                                                                                     |
| --------------- | ----- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| **implementer** | Opus  | Builds exactly the brief, asks before guessing, escalates via `DONE / DONE_WITH_CONCERNS / BLOCKED / NEEDS_CONTEXT`, commits in its worktree, never pushes |
| **reviewer**    | Opus  | Fresh-context, read-only. Spec compliance first, then quality; confidence-scored findings, hard `Approved / Needs fixes` verdict |
| **architecture-reviewer** | Opus | Read-only fit review against the tree at head: existing helpers to reuse, logic or facts duplicated elsewhere in code, sites still doing the behaviour a decision replaced, sibling patterns, written architecture rules and established design practice, the same behaviour with less code |
| **prose-reviewer** | Opus | Read-only prose review: every sentence the diff writes, and in a change's first review the comments already in the units it touches, judged for whether it is true at head and whether it needs to stand there at all; corrects, moves or removes prose, never asks for more |
| **test-reviewer** | Opus | Test review: would each new test go red if its behaviour broke? Reads for tautology, coupling and weak assertions, and runs at most one mutation probe per new "Done when" test in a scratch export of the head, never the checkout |
| **failure-reviewer** | Opus | Read-only error-handling review: every handler, fallback, default, retry and discarded exit code the diff adds, judged for whether the failure stays visible to whoever must act on it |
| **security-reviewer** | Opus | Read-only trust-boundary review: untrusted sources traced to sinks, each candidate refuted with an attacker-versus-victim model; reports only what is exploitable |

Which of them run on a change is decided by one table in `review-agents.md`, together with how a fix round is reviewed and where each finding goes. `/implement`, `/pr-review` and a plain session all use it.

Standing rules encoded in the skills, the agents and `review-agents.md` (not in CLAUDE.md): the gate battery runs **once per code state** (green reports are trusted, nothing is ritually re-run); public text is drafted as `public_text_drafts` in `repo-config.md` says; review findings are routed as `review-agents.md` says; the issue **and** its parent epic go to In Progress on the board; the issue's `## To decide` and `## Decisions` format is in `repo-config.md`, the ADR format in `skills/grill-with-docs/ADR-FORMAT.md`. Tool names (linter, type checker) never live in the global agents — they come from the repo's `## Pipeline` section, or a foreign repo's profile, via the dispatch.

### Per-repo config

Three homes, laid out in `repo-config.md`: the global defaults (`merge_policy`, `green_definition`, `public_text_drafts`) in that file; the repository facts (gate, review checks, worktree task, agent rules) in the repo's own `AGENTS.md` (else `CLAUDE.md`) under `## Pipeline`; the owner's facts per repo (ownership, an optional `github`, `azure-devops` or `forgejo` board, the user gate, departures from a global default, and a foreign repo's repository facts) in `~/Knowledge/workspace/<repo>/repo-profile.md`. `/setup-repo` writes the profile and drafts the section; `/implement`, `/epic`, `/next`, `/to-prd` and `/to-issues` stop and ask for `/setup-repo` when the profile is missing. Where `/grill-with-docs` and `/improve-codebase-architecture` write glossary terms and ADRs follows the repo's own-or-foreign verdict, as `skills/grill-with-docs/SKILL.md`, "Where they are written", says.

### Guard hooks

Codex runs the same guards: `codex/dot-codex/hooks.json` in the dotfiles repo carries a copy of the reference `settings.json`'s PreToolUse block, and `test_codex_hooks.py` fails when the two differ, so a change to a guard's entry goes into both. Codex runs a changed entry only after it is trusted again in `/hooks`.

| Hook                      | Scope                                             | Blocks                                                            |
| ------------------------- | ------------------------------------------------- | ----------------------------------------------------------------- |
| `block_ai_attribution.py` | global (`settings.json`)                          | `git commit`, `gh pr`/`issue`/`release`, `gh api` and `az repos pr` commands whose message or published text carries AI attribution markers |
| `block_commit_on_main.py` | global (`settings.json`)                          | `git commit`, `rebase`, `cherry-pick` and `revert` while a protected branch (main/master, develop, release/*) is checked out, unless the repo is listed in `~/.githooks/commit-on-main-allowed` — denied; a line that only names one in quoted text it hands `echo`, `cat`, a `gh pr`/`issue`/`release` publishing verb or `az repos pr create`/`update`, runs nothing else but `cd` or a bare assignment, and carries no backtick, `${`, `$$` or `$'` outside single quotes passes |
| `block_pr_merge.py`       | global (`settings.json`)                          | Merging or completing a pull request from a session — see [Merge hook](#merge-hook) below |
| `block_dictation_trigger.py` | global (`settings.json`)                       | `copper-dictate toggle` or `retry` (any path, behind wrappers, or `cargo run -- …`) as a command: they record from the owner's microphone or paste into their window; the owner triggers dictations, a session reads logs. Heredoc bodies and quoted mentions pass |

Every guard but `block_disk_wipe.py` starts through `hooks/when_mentioned.sh`, which starts the Python hook only for a command that meets one of the word groups its `settings.json` entry lists. How it reads a command, and when it starts the hook regardless, is in the script's header. A call that meets no group costs a bash and a jq start instead of a Python start.

A command that meets no group never reaches its guard, so the groups have to name every command the guard acts on. `test_when_mentioned.py` holds them to that: no guard may say anything about a string from the guards' own test files that meets none of its groups, and a few commands that only a single group catches (a merge that lies in a file, each write to a protected branch) must be refused. `mention_corpus.py` runs the first check over the Bash commands of the local transcripts. Lost on the way is the note a guard prints about a command it could not check, when that command meets none of its groups. `block_disk_wipe.py` starts for every Bash call, since a miss of that guard cannot be undone. `fj` is listed for the Forgejo CLI: `block_pr_merge.py` reads it, the other guards that list it do not yet.

#### Merge hook

The owner merges every PR, as `merge_policy` in `repo-config.md` says. Two layers stop a session that merges by mistake; against a command built to get past them they promise nothing.

The hook `hooks/block_pr_merge.py` reads the whole Bash command text — backslash-newlines joined, quotes and backslashes removed — so a form counts wherever it stands: chained with `&&`, `||`, `;`, `|`, `&` or a newline, inside `$( )`, backticks or a subshell, in `bash -c`, `sh -c` or `eval`, after `xargs`. It cuts that text into simple commands at every separator, quoted or not, and for the forms with `gh`, `fj` or `az` and the REST writes reads it a second time the way bash does: a separator inside quotes, `$( )`, `<( )` or backticks does not end the command around it, a quoted value is one word, and the commands inside a substitution or a quoted word (`bash -c '…'`) are read on their own, and so is the body of a heredoc or a written file that is run. So a title such as `fix(x): y`, a line break in a body or a `$(jq …)` before the route hides nothing, and a write followed by a separate GET on the merge route passes. A request tool below is one of gh, az, curl and wget. The hook refuses:

- `gh … pr … merge` and `fj … pr … merge`, `merge` as the `pr` subcommand (options such as `-R o/r`, `-H <host>` or `-C "$(git rev-parse --show-toplevel)"` may stand between);
- `gh alias set` or `gh alias import` whose expansion — the text, the imported file or the heredoc it receives — holds `pr` followed by `merge`, or a GraphQL merge mutation (a later `gh <alias>` would not show the merge);
- a write by gh, curl, wget or `forgejo-api` — a method other than GET or HEAD (for curl and gh also at the end of a cluster of short options, `-sX PUT`, `-iX PUT`), or a body (gh's `-f`, `-F`, `--input`; curl's `-d`, `--data…`, `--json`, `-F`, `-T`; wget's `--post-…`, `--body-…`; `forgejo-api`'s `-d`, `--data`) — toward a `pulls/<n>/merge` endpoint, which GitHub and Forgejo both have, or a `repos/<o>/<r>/merges` endpoint, whatever the host, or with a `merge_method` field; a GET on `pulls/<n>/merge` passes, a DELETE, which cancels a merge scheduled on Forgejo, does not. The route or the field counts anywhere in the command, also in a body or in a `$( )` in it, so posting an issue comment that names `pulls/<n>/merge` with one of these options is refused;
- the GraphQL mutation `mergePullRequest`, `enablePullRequestAutoMerge` or `enqueuePullRequest`, in the text or in a body, in a command in which gh, curl or wget stands as a word;
- `az repos pr update` with `--status completed` (an option prefix such as `--stat` too), and `az repos pr update` or `create` with `--auto-complete` set to anything but `false` or `0`;
- a body holding `"status": "completed"` (or `3`) or `autoCompleteSetBy`, sent by `az rest`, `az devops invoke`, curl or wget toward an Azure DevOps pull request itself (`pullrequests/<id>`, any case, or devops invoke's `--resource pullRequests`) or by a simple command that spells no target (a URL in a variable).

A body is the request's own text, the files after `@`, `key=@`, `--input`, `--in-file`, `--body-file`, `--post-file`, `--upload-file` and jq's `--rawfile`/`--slurpfile`, and the files `cat` or `<` feeds a request tool: in a `$( )` within its pipeline or assigned to a variable it uses (also after `export`, `local`, `readonly` or `declare`), through a pipe into it, or as its stdin. A heredoc whose receiving command or a pipeline stage after it runs a request tool is a body too, and so is a `<<<` here-string. A heredoc that `cat >` or `tee` writes to a file stands in for that file (`cat >>` and `tee -a` add to it), found by the word that names it, quotes deleted (`$S/b.json`, `"$tmp"`, `"$D"/b.json`, `$HOME/x` as `~/x`): sent, it is a body; run, it is read as commands, and the files it writes in turn count as bodies, beside what the command wrote to them before. A written file counts as run when it is the command word, the file `source` or `.` reads, any argument of a wrapper, or the script argument of a shell or interpreter word — the first word past its options, past the host for ssh; only a shell's `-o`, `-O`, `+o` and `+O` and ssh's options are known to take a value. It counts as run too when it reaches through stdin a shell or interpreter that reads its script from there: fed with `<` or `0<` (`bash < m.sh`), or by `cat` or `<` in an earlier stage of the pipeline (`cat m.sh | bash`). That runner is the command word, or behind a wrapper the first shell or interpreter word after it, whatever stands before that word (`sudo -iu root bash`). It takes its script from stdin when it has no script argument, when it is given `-`, as a shell given `-s`, or as ssh with nothing past the host. One with a script of its own (`python3 check.py < cases.txt`, `bash -c '…' < f`, `ssh host cmd < f`) only reads the file as data, and so does a command that is no runner (`cat m.sh | wc -l`). Behind a wrapper, a runner's name among the arguments counts as well, so a written file piped to a command that is no runner is read as a script when a wrapper stands before it (`cat m.sh | timeout 5 grep bash`, `cat notes.md | xargs grep -l python`): refused only when the same command writes that file with a merge in it, an accepted false refusal. The command word is found past `VAR=` assignments and the reserved words `!`, `{`, `if`, `then`, `elif`, `else`, `do`, `while` and `until`. The wrappers are known by name, without their options: `env`, `sudo`, `nohup`, `exec`, `command`, `time`, `timeout`, `nice`, `ionice`, `stdbuf`, `setsid`, `xargs`, `flock`, `watch`, `uv run`, `poetry run`, `mise exec`, `mise x`, `docker exec` and `kubectl exec`; a heredoc fed to any of them is read as commands. So is a `cat` heredoc in the `$( )` that is a shell's `-c` string. Any other file is read from disk as a regular file up to 1 MB, with `~` and `$HOME` expanded and a relative path taken from the session's working directory only, not from a `cd` earlier in the command; a path the hook cannot resolve or read adds nothing. A `<<` marker opens a heredoc only outside quotes and before a comment (a `#` at the start of a word or after `;`, `&`, `|` or `(`), and only when its delimiter line comes.

It lets through `git merge`, `merge-base` and `merge-tree`, paths and names with "merge", "completed" outside an Azure DevOps completion, `gh pr view`, `list`, `checks`, `create`, `edit` and `update-branch`, `fj pr view`, `search`, `status`, `checkout`, `create` and `edit`, comments and reviews, and a heredoc body fed to a command that only reads it (`cat`, `tee`, `git commit -F -`). A heredoc whose receiving command, or a pipeline stage after it, has a shell or an interpreter (`bash`, `sh`, `python`, `node`, `ruby`, `perl`, `ssh`) as its command word is read as commands — only the command word decides, so a PR title with "node" in it does not; one a request tool receives is checked only as a body, so a PR body from `--body-file -` that names `gh pr merge` passes, while one that names a GraphQL merge mutation is refused. A command form spelled as text — a `grep` pattern, a string in a Python heredoc, a commit message with `-m` — is refused like a call; a GraphQL mutation name or a completion body counts only where a request tool stands as a word in the command. Each refusal names the form it found.

An error inside the hook, and a command over 1,000,000 characters, refuse the call only when the command holds `merge`, `complet` or `enqueue`, naming the error (for input that is no UTF-8, its type and the byte where decoding stopped); otherwise the call goes through, and the hook says so in a `systemMessage` and on stderr. That is by design: the hook guards against a session's accident, not against an attacker who provokes an error.

The `deny` list in `~/.claude/settings.json` matches the plain spellings of the merge commands as text — not `curl` or `wget`, not a GraphQL query from a file, not a `gh` or `fj` flag before `pr`, and `forgejo-api` on the merge route only beside `-X POST` or `-d` — so a Bash call that only mentions one (a `grep`, a heredoc, a commit message) is denied too, as `merge_policy` says.

Out of both layers' sight, and ruled out by `merge_policy` alone: a verb or endpoint the shell builds at run time (`gh pr $(printf mer)ge`), a shell variable as the verb, the endpoint or the status (`gh pr "$V"`, `gh api -X PUT "$EP"`, `--status $S`), a script run from a file whose text is not in the command, Python or Node HTTP clients, a gh alias defined before or elsewhere, gh extensions, and a remote workflow that merges when started (`gh workflow run …`). Spellings only a deliberate trick would choose are out of scope too: a percent-encoded endpoint (`pulls/5/%6Derge`), a backslash for the slash in an Azure DevOps URL, a second request after curl's `--next`, a literal URL in a header next to a target from a variable, a `#` right after a subshell's `)` (`(true)#<<A`), a `cat` heredoc in the `$( )` that is an interpreter's `-c` or `-e` string (`python -c "$(cat <<X …)"`), and a script that a written-and-run script runs in turn. A bypass that a command written without intent to evade could hit is a finding against the hook; one that only a command built to get past it reaches is an accepted gap. `claude/dot-claude/hooks/merge_corpus.py` in the dotfiles repo (not stowed) is the local acceptance run over the transcripts; its docstring says what it counts.

## Directory Structure

```
~/.claude/
├── CLAUDE.md                     # Imports ~/.agents/AGENTS.md, plus Claude-only rules (always loaded)
├── README.md                     # This file
├── setup.sh                      # New machine setup script
├── requirements.txt              # Python dependencies
├── settings.json                 # Permissions, hooks, env vars
├── settings.local.json           # Machine-local overrides
├── review-agents.md              # Which review agents run, fix rounds, finding routing
├── repo-config.md                # Global defaults, ## Pipeline shape, repo-profile schema, board commands
├── agents/                       # Custom subagents (Workflow system → Agents)
├── skills/                       # Link to ~/.agents/skills (implement, epic, wayfinder, …)
└── hooks/
    ├── config.toml               # Hook toggles, TTS config
    ├── block_ai_attribution.py   # Commit guard: no AI attribution
    ├── lint_published_markdown.py  # Publish guard: no issue reference in a list item
    ├── block_commit_on_main.py   # Commit guard: worktree branches only
    ├── block_pr_merge.py         # Merge guard: the owner merges every PR
    ├── merge_corpus.py           # Merge guard's acceptance run over the transcripts (repo only, not stowed)
    ├── when_mentioned.sh         # Starts a guard only for a command that mentions what it guards against
    ├── mention_corpus.py         # Its word groups against the transcripts' Bash commands (repo only, not stowed)
    ├── post_tool_use.py          # Error TTS
    ├── stop.py                   # Completion TTS
    ├── notification.py           # Input-needed TTS
    ├── subagent_stop.py          # Subagent TTS
    ├── remote_settings_watch.py  # Remote settings diff at session start
    └── utils/
        ├── common.py             # Shared: TTS messages, logging, announce()
        ├── config.py             # TOML/JSON config loader
        ├── published_text.py     # Shared: the text a gh/az command publishes, and the shell reader
        └── tts/
            ├── speak.py          # Provider dispatcher + fallback chain
            ├── playback.py       # Audio playback (paplay / PowerShell)
            ├── kokoro_tts.py     # Kokoro ONNX provider
            ├── piper_tts.py      # Piper provider
            ├── windows_tts.py    # Windows Speech Synthesis (legacy)
            └── models/           # TTS models (gitignored, via setup.sh)
```
