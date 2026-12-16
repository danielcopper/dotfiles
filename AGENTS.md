# dotfiles — GNU Stow config repo

Personal dotfiles, managed with [GNU Stow](https://www.gnu.org/software/stow/).

## Layout

- Regular git repo at `~/dotfiles/`. Remote: `origin` (`git remote get-url origin` to check).
- **Worktree workflow** — work happens in a worktree (`mise run worktree-new`), fast-forwarded into the local `main` and pushed from there; no pull requests. Once origin's `main` holds the branch, `mise run worktree-done <branch>` closes it out; with no pull request to ask for, that needs `git config worktree-done.landing fast-forward` in the clone. Per-host differences live in `host-<class>/` packages.
- Top-level dirs are stow packages, one per app: `bash/`, `git/`, `tmux/`, `claude/`, `nvim/`, `starship/`, … .
- `host-<class>/` packages carry per-host addenda (`.bashrc.local`, `.gitconfig.local`) and class-specific overrides where merge isn't possible. Claude `settings.json` is not one of them: it is seeded once from a reference copy and then drifts per machine ("Claude config lives here" below).
- Files in `$HOME` are symlinks into the repo — edit anywhere; `cd ~/dotfiles && git diff` surfaces the change. Exception `herdr-app`: the running app only reloads after `touch -h` on the link (README, "herdr app").
- Re-link after structural changes: `mise run dotfiles-relink <pkg>`.
- Bootstrap a fresh machine: `cd ~/dotfiles && ./bootstrap.sh <arch|debian|steamdeck|wsl-arch>` (installs OS packages from the class's lists in `packages/`, then stows the right set; `debian` is the headless one, without the GUI packages: README, "Debian server").

## Secrets

- Secrets (API keys, `SQLCMDPASSWORD`) live in untracked `~/.bashrc.secrets`, sourced by shared `.bashrc` before its prompt setup — **never commit them**.
- Agent harnesses (`claude`, `opencode`, `pi`, `codex`) start through `agent-env`, which reads the file afresh at each start and passes on only the names `bash/.config/agent-env/<harness>` lists; a harness that needs another secret gets the name added there (README, "Secrets").

## Claude config lives here

The `claude/` package stows `~/.claude/` (`CLAUDE.md`, `skills/`, `hooks/`) from `claude/dot-claude/` (README, `.stowrc`): `~/.claude` is a real directory holding links into it. The skills every harness shares, and the global rules Claude Code, Codex and OpenCode share, live in the `agents/` package: `agents/dot-agents/AGENTS.md`, which `claude/dot-claude/CLAUDE.md` imports and `codex/dot-codex/AGENTS.md` and `opencode/.config/opencode/AGENTS.md` link to, and `agents/dot-agents/skills`, which `claude/dot-claude/skills` links to, since Claude Code does not read `~/.agents/skills`. Claude Code writes the claude.ai account skills (`synced/`, `.trash/`) through that link into `agents/dot-agents/skills`, ignored there. Claude Code would load a `.claude/skills` below the repo as nested project skills once a session reads a file there; `claude/dot-claude/CLAUDE.md` is still found as a nested CLAUDE.md, and the `claudeMdExcludes` entry in the live settings drops it; the reference carries it, so copy it over where the live file predates it ("Carrying something over" below). So editing `~/.claude/…` edits this repo; commit those changes here.

- **`memory/` is not stowed and does not live here.** The private store is `~/Memory/global`, which holds personal notes; on the Steam Deck and the Debian server `~/Memory` is a link into the `memex` git clone, synced by `memex-sync` in the `memex` package (see README, "memex sync"). Nothing reads `~/.claude/memory`; a machine set up earlier may still have it as a link to `~/Memory/global`. It is excluded from stow in `claude/.stow-local-ignore`. The `memory/**/*.md` rule in `claude/dot-claude/.gitignore` stays as a safety net: should the directory ever be recreated here, its contents must not reach this public repo.
- **`settings.json` is the exception: it is not stowed.** `claude/dot-claude/settings.json` is a *reference copy* — "this is roughly how it should look" — excluded from stow in `claude/.stow-local-ignore`. The file Claude Code actually reads is `~/.claude/settings.json`, an ordinary local file outside this repo and outside git.
- **Why.** Claude Code writes into the live file by itself: `/model`, `/effort`, and the auto-mode environment description that `/auto-mode-setup` generates. That description names internal hosts and addresses, and this repo is public — it was published once that way. The classifier reads `autoMode` only from `~/.claude/settings.json`, never from a project settings file, so keeping the live file out of the repo is the only arrangement where the description both works and stays private.
- **Carrying something over.** The two drift on purpose. `diff ~/.claude/settings.json claude/dot-claude/settings.json` shows what each has; copy across in either direction by hand and commit the reference when you want to keep a change. On a fresh machine `stow-packages.sh`, which `install-dotfiles.sh` and `dotfiles-relink` stow through, seeds the live file from the reference if none exists. Codex's `config.toml` works the same way (`codex/dot-codex/config.toml`); Codex writes the live file on its first start (the project it trusts, its TUI state), so where it predates the reference, carry the reference's keys over by hand: `diff ~/.codex/config.toml codex/dot-codex/config.toml`.
- **Pull with `mise run dotfiles-pull`, never a bare `git pull`.** It pulls and runs `dotfiles-relink` in the same command. A new hook script has no symlink yet while the live `settings.json` may already wire it, and a deleted one may still be wired there; either breaks the next Bash call, a deleted one Edit and Write too. The relink stows and then removes, with a backup and a printout, every live hook entry whose script the repo has deleted from `claude/dot-claude/hooks/`, or from `claude/.claude/hooks/` where the package lived before; any other missing path in a hook command, such as a script another tool installed into `~/.claude/hooks/` (sonar-secrets) or an argument, is only reported, and the task fails. A `claude/.claude` left beside `claude/dot-claude`, holding what git does not track, stops `stow-packages.sh` before it changes anything; its message lists what is there and what to do. The pull has already removed the hook scripts by then, so their links dangle and the next tool call fails: clear what is left and relink in the same command as the pull, or from a terminal. When the local branch has diverged, the `--ff-only` pull stops; rebase by hand and run `mise run dotfiles-relink` in the same command. Pass package names to relink others: `mise run dotfiles-pull nvim tmux`.

Context-specific guidance is kept out of the always-loaded `agents/dot-agents/AGENTS.md` and `claude/dot-claude/CLAUDE.md` and lives in skills instead (`worktree`, `azure-devops-boards`, `local-sql-server`, …).

## Pipeline

- **Gate**: the test task of every area the change touches — `mise run shell-test` (shell scripts, mise tasks), `mise run claude-hooks-test` (the Claude Code hooks with a `test_*.py` beside them), `mise run herdr-<mod>-test` (a herdr mod; plus `mise run herdr-app-check` when mods or `keys.json` change), `mise run install-dotfiles-test`, `mise run memex-sync-test`; `mise run skill-trigger-test` only when a skill description changes (README, "Tests"). No CI.
- **Review checks**: none configured.
- **Worktree task**: `mise run worktree-new`
- **Agent rules**:
  - Before pushing, list `git log --oneline origin/main..main`. Get the owner's approval before including another session's commits.
  - Tests run under `env -u TMUX -u TMUX_PANE -u HC_TERMINAL_ID`.
  - One heavy run at a time, under `flock /var/tmp/claude-1000/herdr-tests.lock`.
  - Never start herdr-app, never run `hc` or `herdr-app do` against the owner's session, never open a window on the owner's display.
  - The real HOME is read-only; tests isolate HOME.
