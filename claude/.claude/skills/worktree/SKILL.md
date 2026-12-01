---
name: worktree
description: Worktree-based branching workflow. Use when creating a new branch or worktree, or starting a new feature / task / fix / refactor / chore / docs change — covers the `<repo>/.worktrees/<type>/<slug>` location, `mise run worktree-new`, subagents working in the worktree by absolute path, entering it with EnterWorktree, and cleanup after the merge.
---

**Guardrail: never `git checkout -b` in place — always create a worktree.**

## Naming and location

- Branch: `<type>/<slug>`. Types: `feature`, `fix`, `refactor`, `chore`, `docs` (plus `test`, `ci` where the repo uses them), and `prototype` for the `prototype` skill's throwaway branch, which is never pushed and is cleaned up as that skill's "Capture" says, not as "Merge and cleanup" below. With a ticket number (Azure DevOps, GitHub issue), prefix the slug: `<type>/<ticket>-<slug>`.
- Worktree: `<repo>/.worktrees/<type>/<slug>` — inside the main checkout, one subfolder per type; the global git ignore keeps `.worktrees/` out of `git status` and search tools. Example: branch `feature/123-oauth` in `~/Repos/romm-tender` → `~/Repos/romm-tender/.worktrees/feature/123-oauth`.
- Mise ceiling: `<repo>/.worktrees/.miserc.toml` keeps mise running inside a worktree from loading the main checkout's `mise.toml` (its `.venv/bin`, its `[env]`); only the worktree's own and the global config load. What a mise process started in the main checkout has already set still passes down to what it starts: `mise run worktree-new` hands the main checkout's `[env]` to the worktree's `setup`. `worktree-new` and the `WorktreeCreate` hook write the file through the hidden task `worktree-ceiling` before each creation; before a `git worktree add` there by hand, run `mise run worktree-ceiling` in the repo. When it refuses (`.worktrees` or its `.miserc.toml` is a symlink or tracked by git), add no worktree there and tell the user.
- Base branch is the current branch unless specified otherwise.
- Worktrees Claude Code creates under an auto-generated name (`claude --worktree`, `isolation: "worktree"` agents) go through the same `WorktreeCreate` hook and land flat at `<repo>/.worktrees/<name>`.
- Older worktrees in the sibling directory `<repo-parent>/<repo-name>.worktrees/`, under `.claude/worktrees/` or `<repo>__worktrees/` stay where they are and keep working until removed after their merge.

## Create

```bash
mise run worktree-new <type> <slug> [base]
```

`worktree-new` does `git worktree add` at the convention path on a new branch `<type>/<slug>`, then — if the repo uses mise — `mise trust` and the repo's `setup` task, since a fresh worktree starts with an **empty** `.venv` (mise makes per-directory venvs) and its tests/linters/LSP won't run until set up. It prints the worktree's absolute path.

## Work in the worktree

The main session stays in the main checkout. It dispatches implementer and review **subagents** that work in the worktree:

- Give each subagent the worktree's **absolute** path. The rules for working there (absolute paths, scratch files outside the tree, and the rest) live in the agent definitions under `~/.claude/agents/`, so their prompts restate none of them; any other agent's prompt points to the `## Working rules` section of `reviewer.md`.
- To run a tool inside the worktree by hand: `cd <worktree> && mise exec -- <cmd>`. mise reads the ceiling from its working directory, so `mise -C <worktree>` from the main checkout loads the main checkout's config too.

Occasionally the main session works in a worktree itself. To work in a **new** worktree from the start, call `EnterWorktree` with `name: "<type>/<slug>"`: the `WorktreeCreate` hook (`hooks/worktree_create.sh`) creates it at the convention path through `worktree-new` (branch and setup included), and the session enters it without an approval prompt. To enter an **existing** worktree, call `EnterWorktree` with `path` set to its absolute path — a path outside `.claude/worktrees/` asks the user for approval on every entry; neither a permission rule nor "don't ask again" suppresses it (only `bypassPermissions` mode skips it). From inside a worktree, `EnterWorktree` only reaches `.claude/worktrees/`, so switching to another worktree goes through `ExitWorktree` first. `ExitWorktree` with `action: "keep"` returns to the main checkout and leaves the worktree in place.

Push with `git -C <worktree> push -u origin <type>/<slug>` — the new branch has no upstream yet; later pushes need only `git -C <worktree> push`.

## Merge and cleanup

- The user merges every PR, as `merge_policy` in `implement/repo-config.md` says, together with what the harness denies.
- Cleanup is the main session's job, and only after the PR is merged. The PR is merged when:
  - GitHub: `gh pr view <type>/<slug> --json state -q .state` prints `MERGED`.
  - Azure DevOps: `az repos pr list --source-branch <type>/<slug> --status completed` returns the PR.
- Then, from the main checkout:

  ```bash
  git worktree remove <worktree-path>
  git branch -D <type>/<slug>
  ```

  The repos squash-merge, so the branch never counts as merged for git and `git branch -d` refuses. Remove the `<type>` directory when nothing is left in it (`rmdir` refuses a non-empty one); `.worktrees/` stays, it holds the mise ceiling. For a worktree in the older sibling directory, remove its `<type>` and `<repo>.worktrees` directories the same way.

  Then delete, by name, each subdirectory of the session scratchpad that an agent of this change worked in.
