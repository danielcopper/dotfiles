# dotfiles

Personal configuration files, managed with [GNU Stow](https://www.gnu.org/software/stow/).

## Install / update

```bash
git clone git@github.com:danielcopper/dotfiles.git ~/dotfiles
cd ~/dotfiles
./bootstrap.sh <class>
```

Where `<class>` is one of `arch`, `debian`, `steamdeck`, `wsl-arch`. A `debian` host clones over HTTPS and has steps of its own ("Debian server" below).

The clone has to live at `~/dotfiles`: the commit-on-main allowlist (`git/.githooks/commit-on-main-allowed`) and, on wsl-arch, the personal git identity (`includeIf "gitdir:~/dotfiles/"` in `host-wsl-arch/.gitconfig.local`) match that path, and the mise tasks `dotfiles-pull`, `dotfiles-relink`, `herdr-app-check`, `herdr-tab-bar-test`, `herdr-side-bar-test`, `herdr-pane-header-test`, `herdr-status-bar-test`, `herdr-usage-check`, `herdr-leader-test`, `herdr-file-popup-test`, `herdr-recent-spaces-test`, `herdr-upstream-watch-test`, `memex-sync-test`, `install-dotfiles-test`, `load-report`, `claude-hooks-test`, `shell-test` and `skill-trigger-test` use it unless `DOTFILES_DIR` is set; all but the first two take the checkout they are called from instead when it is one of this repo, a worktree included, though `DOTFILES_DIR` still wins. `mise run` still starts the installed task script, so to try a change to a task itself, run it by its path in the worktree (`mise/.config/mise/tasks/<task>`).

`bootstrap.sh` is the only command needed — same call on a fresh machine and after pulling changes. The whole pipeline is idempotent: pacman runs with `--needed`, apt leaves installed packages alone unless a newer version is available, brew skips already-installed packages and `upgrade`s new versions, flatpak's `--noninteractive` is a no-op on installed apps, the Ghostty AppImage is downloaded only when the installed file does not match its pinned SHA-256, and stow re-links while moving what is in the way of a package file into a timestamped backup under `~/.dotfiles-pre-stow.<ts>/`, as below.

Some directories have to be real directories in `$HOME`, never one link into this repo: each one that more than one of the stowed packages fills, such as `~/.config/environment.d` (`mise` and, on arch and debian, the class's host package), every directory of `herdr-app`, and a few more, listed with their reasons in `stow-packages.sh`. Once a second package fills a directory that an earlier run folded into one link, `stow -R` aborts; the header of `stow-packages.sh` says why. So `stow-packages.sh`, which `install-dotfiles.sh` and `mise run dotfiles-relink` stow through, makes each of them real before it stows:

- A link of one to the path in a package of this clone or one of its worktrees that stow links there becomes a real directory. What git does not track there moves into it, a reference copy such as Claude Code's `settings.json` is copied in as the live file, and the run lists both first, with the worktree they come from. All of it goes into `<directory>.unfolding` beside the link, which takes the link's place only once everything is in it.
- A stop before that swap leaves the link, says what stayed where and fails the run, and the next run picks up from the staging directory, saying what it already holds; a directory that is staged and back in the repo is merged. A file that is both staged and back in the repo is named with both paths, and the runs stop until it is merged into the staged one. A staging directory left after the link is gone is put in its place by the next run; where the directory exists again by then, the run names both for you to merge and stops. Where a file, a link to one or a dangling link stands in its place, the run leaves both alone and says to move it elsewhere; the next run then puts the staging directory in its place. A run checks the staging directories only of the directories it handles, those of the packages it is given: `mise run dotfiles-relink claude` does not see one beside `~/.config/environment.d`, while `install-dotfiles.sh` passes all packages of the class.
- What the app writes through the link while the run fills the staging directory is moved in after the swap, a directory merged with the one already moved. A file the new directory has too goes into the staging directory instead: the run stows, names both paths and fails, and the next runs stop on the staging directory until it is merged and gone. A reference copy that changed after it was copied is named.
- A top-level link to a package path in another worktree, or in another package of this one, is made real the same way when it is a directory, so what git does not track there moves along; a link to a file is dropped and linked again from here. A dangling top-level link into a worktree of this repo is removed, and any other top-level link, except stow's own into this package, is left alone, both as below. Where the package has a file, such a link that does not lead into this repo, such as one to a file outside it or one dangling outside the worktrees, goes into the backup instead with `--backup`, named in one line, unless a staging directory sits beside it, which the run names with what to do; without `--backup`, its line says to remove or move it and run again. A staging directory beside a top-level directory not listed is put in its place as above; where that directory is still the link stow folded into this package, the run says that what is moved into it lands in the repo, names what the app already wrote through it, says to move that into the staging directory and remove the link, and stops. A staging directory beside a top-level entry the package has as a file is left alone and named, again at the end, and the run fails after stow.
- A dangling link into any worktree of this repo, the main checkout, a registered worktree or one under `.worktrees/` or `<main checkout>.worktrees/`, is removed: nothing is behind it. The same goes for the live file of a reference copy.
- Anything else in such a place, a link elsewhere, a dangling link outside the worktrees or a file, is left alone with everything below it, the backup included, apart from the top-level links the bullet above sends into the backup; the run says so in one line, and stow names the conflict.
- Should stowing all packages together fail, each is stowed alone, and the run names the ones that still fail. A run that stops before stow names the directories it made real, whose package links are missing until a run gets through.

Before any of this, a package that holds both `.<name>` and `dot-<name>` at one level, such as a `claude/.claude` that a pull moving it to `claude/dot-claude` left behind with what git does not track, stops the run: it lists what the old directory holds, says what to move and to remove the directory, and changes nothing.

After stow, the live file of each reference copy that has none yet is seeded from the repo, as Claude Code's `settings.json`, Codex's `config.toml` and herdr's are. `install-dotfiles.sh` passes `--backup`, so what is in the way of a package file, a file or a link that does not lead into this repo, goes into the backup, unless it is a top-level link with a staging directory beside it; `mise run dotfiles-relink` does not, and stow's conflict stops it there, the run saying to remove or move such a top-level link.

A `mise install` that fails does not stop the steps after it: the run ends with exit 1 and names it.

## Layout

| path | purpose |
|---|---|
| `bash/`, `git/`, `nvim/`, `tmux/`, `ghostty/`, `wezterm/`, … | Stow packages — one per app. Each mirrors the target tree under `$HOME`. |
| `host-<class>/` | Per-host packages holding `.local` addenda (`.bashrc.local`, `.gitconfig.local`) and class-specific overrides where merge isn't possible (e.g. the NVIDIA wireplumber tweak on arch). Claude Code's `settings.json` is not among them: the `claude` package keeps a reference copy that `stow-packages.sh` seeds into `~/.claude/settings.json` once, and that live file then drifts per machine (`AGENTS.md`, "Claude config lives here"). |
| `agents/` | The global rules in `~/.agents/AGENTS.md` and the skills in `~/.agents/skills`, shared by the agent harnesses. `~/.claude/CLAUDE.md` imports the rules, `~/.claude/skills` is a link to the skills, and `~/.codex/AGENTS.md` and `~/.config/opencode/AGENTS.md` are links to the rules (`AGENTS.md`, "Claude config lives here"). |
| `codex/` | Codex CLI: the link to the shared rules, `hooks.json` (the same Bash guard hooks as Claude's reference `settings.json`, which `test_codex_hooks.py` keeps equal), and `config.toml` (it also turns off, by name, the claude.ai account skills Claude Code had cached in `~/.agents/skills`: written for Claude's apps, many name tools Codex lacks; a skill a later sync adds stays on until its name joins the list), a reference copy that `stow-packages.sh` seeds into `~/.codex/config.toml` once, since Codex records trusted projects and the hooks it trusts in the live file; where Codex wrote that file first, carry the reference's keys over by hand (`AGENTS.md`, "Carrying something over"). |
| `packages/common.pkglist`, `packages/arch.pkglist`, `packages/wsl-arch.pkglist` | Pacman lists: `common.pkglist` plus the class's own, for the arch and wsl-arch classes. Blank lines and `#` comments ignored. |
| `packages/debian.pkglist` | Apt list for the debian class, used instead of `common.pkglist`, whose names are Arch's. |
| `packages/steamdeck.brewlist` | Linuxbrew list — SteamOS root is read-only, so steamdeck uses brew instead of pacman. `install-packages.sh` bootstraps brew if missing. |
| `packages/steamdeck.flatpaklist` | Flatpak app list for steamdeck — for apps that ship as macOS-only Homebrew Casks (wezterm) and need a Linux install path. Installed user-scope from flathub. |
| `install-packages.sh <class>` | Install / update OS packages (pacman on arch / wsl-arch, apt on debian, brew + flatpak + the Ghostty AppImage on steamdeck); on arch and steamdeck it also takes Ctrl+Alt+T from Konsole for Ghostty. |
| `install-dotfiles.sh <class>` | Symlink the relevant stow packages into `$HOME`. Worktree-aware; backs up real conflicts. |
| `stow-packages.sh [--backup] <pkg>…` | Makes the directories real that must be ("Install / update"), stows the given packages and seeds missing live files of reference copies; with `--backup` it first moves conflicting files into the backup. `install-dotfiles.sh` and `mise run dotfiles-relink` stow through it. |
| `bootstrap.sh <class>` | Wrapper that runs both `install-packages.sh` and `install-dotfiles.sh`. |
| `samples/` | Snapshots that aren't dotfiles and aren't stow-managed (SDDM theme + login wallpapers — they live under `/usr/share/sddm/`, manual root deploy). Kept in repo as a record. |
| `tests/` | Tests for scripts in this repo (`tests/memex-sync/`, `tests/install-dotfiles/`), the bash startup (`tests/bash/startup.sh`), `preview-serve` (`tests/bash/preview-serve.sh`), `image-page` (`tests/bash/image-page.sh`) and `agent-env` (`tests/bash/agent-env.sh`), for the herdr app's command check and mods (`tests/herdr-app/`), and whether the Claude Code skills fire on the right prompts (`tests/skill-triggers/`); `tests/run-listed.sh` hands each named case to the test file that lists it. Not a stow package: `install-dotfiles.sh` stows only the packages it lists. |
| `.stowrc` | Default stow flags (`--target=~`, `--dotfiles`, ignores `install-*.sh`, `bootstrap.sh`, `packages/`, `samples/`, `host-*/`). `stow-packages.sh` passes `--dotfiles` too: a `dot-<name>` file or directory in a package is linked as `.<name>`. |

Codex starts subagents without parent history. Trust the two `agent_history.py` hooks in `/hooks` after installation.
The `PreToolUse` hook adds `fork_turns="none"` when omitted and rejects full history by default. To allow one
exception, start a message with `fork_turns=all review` on its own line, replacing `review` with the task name.
The `UserPromptSubmit` hook saves an empty file under `~/.cache/codex-agent-history/` keyed by a hash of the
session, turn and task. The first matching full-history request consumes it. Unused grants cannot apply to later
turns. Neither hook stores the prompt.

## Adding or changing a file

**Shared across all hosts:**

```bash
mv ~/.config/<app>/<file> <app>/.config/<app>/<file>
mise run dotfiles-relink <app>
```

**New stow package:**

1. Create the package directory at repo root, mirroring the target path: `<pkg>/.config/<pkg>/…` (or `<pkg>/.<file>` for `$HOME`-level dotfiles).
2. Add `<pkg>` to `install-dotfiles.sh`'s `common_pkgs` array, to `desktop_pkgs` if it configures a GUI app (every class but the headless `debian`), or to a class-specific `class_pkgs` if it should only land on certain hosts.
3. `mise run dotfiles-relink <pkg>` to symlink it immediately.

**Class-specific tweak to a mostly-shared file:**

```bash
printf '\nexport PATH="$HOME/extra:$PATH"\n' >> host-arch/.bashrc.local
mise run dotfiles-relink host-arch
```

## Secrets

API keys and passwords (`SQLCMDPASSWORD`, the SonarQube CLI's token) live in
`~/.bashrc.secrets`, which git ignores and which never goes into this repo.
It is bash, `export NAME=value` lines, and a value may come from a `$(...)`.
Every interactive shell sources it from `.bashrc`, before the prompt setup
and the harness functions.

An agent harness does not take its secrets from the shell it starts in, which
holds the values the file had when that shell started.
`~/.local/bin/agent-env` (`bash` package) reads the file afresh at each start
instead: `.bashrc` makes `claude`, `opencode`, `pi` and `codex` functions that run
`agent-env <harness> <harness> "$@"`, each only where agent-env and that
harness are installed and no function of that name exists yet: the Deck's
`claude` in `host-steamdeck/.bashrc.local` starts its slice through agent-env
itself ("Memory protection on the Steam Deck"). nvim's claudecode.nvim
(`nvim/.config/nvim/plugin/claudecode.lua`) starts Claude through agent-env
too, where it is installed.

agent-env passes on only the names the harness's list
`~/.config/agent-env/<harness>` declares, one per line with `#` comments, and
only with the values the file gives them. The names the file assigns are
every name a line assigns first (`NAME=…` / `export NAME=…`); one assignment
per line. agent-env unsets each of them the list does not declare, also
where the starting shell holds a value for it, but never `PATH`, `HOME`,
`SHELL`, `USER`, `LOGNAME` or `TERM`. It prints no value, also under
`bash -x`; an error a command in the file raises reaches stderr as bash
writes it. A missing file is named on stderr and the harness starts
without its secrets; a missing list, or a file that cannot be read or does
not parse, stops the start. The script's header has the details.

To give a harness another secret, add its `export NAME=...` line to
`~/.bashrc.secrets` and the name to `bash/.config/agent-env/<harness>`, and
commit the list. The next start of the harness passes it on; no shell needs
to be restarted. A new harness needs a list of its own and a function beside
the others at the end of `bash/.bashrc`.

## Debian server

The `debian` class is for a headless Debian 13 server: a shell, git, mise and
the terminal tools, without the GUI packages `ghostty`, `wezterm` and `herdr-app`. Its
packages come from apt (`packages/debian.pkglist`), mise from mise's own apt
repository, which `install-packages.sh` enables. Neovim and the tree-sitter
CLI come from mise, as Debian ships both too old for the nvim config, and so
does fj, which Debian does not ship at all;
`host-debian/.config/mise/conf.d/debian.toml` says which versions.

The host needs git and gh, gh logged in with HTTPS as its git protocol and
`gh auth setup-git` run; the repo is cloned over HTTPS:

```bash
gh repo clone danielcopper/dotfiles ~/dotfiles
cd ~/dotfiles
./bootstrap.sh debian
exec bash -l
```

`bootstrap.sh` asks for the sudo password once. `gh auth setup-git` has written
`~/.gitconfig` with gh's credential helper, and Debian puts its own `~/.bashrc`
into a new home; the stow run moves both into `~/.dotfiles-pre-stow.<ts>/` and
says so. `host-debian/.gitconfig.local` carries the same credential sections
for github.com and gist.github.com, so check the backed-up `.gitconfig` for
anything else and carry that over by hand.

**Commit signing.** The shared `.gitconfig` signs every commit and tag, and
`host-debian/.gitconfig.local` points it at `~/.ssh/id_ed25519_signing.pub`;
until that key exists, every commit fails. Create it without a passphrase:
the coding agents on this host commit unattended, and nobody is there to type
one.

```bash
ssh-keygen -t ed25519 -N '' -C "daniel@$(hostname) signing" -f ~/.ssh/id_ed25519_signing
cat ~/.ssh/id_ed25519_signing.pub
```

GitHub shows such commits as verified once the public key is added to the
account as a signing key, in GitHub's web settings as
[Adding a new SSH key to your GitHub account](https://docs.github.com/en/authentication/connecting-to-github-with-ssh/adding-a-new-ssh-key-to-your-github-account)
describes, with the key type for signing. Not with `gh ssh-key add`: that
needs a token with the `admin:ssh_signing_key` scope, and the gh login on the
server has no admin scopes. To commit unsigned instead, swap the two lines
`host-debian/.gitconfig.local` names.

**GitHub over SSH.** After the bootstrap, switch git to SSH for GitHub, as
on the Deck; gh keeps its token for the API. The token has no `workflow` scope,
so over HTTPS a push that touches `.github/workflows/` is refused. On the
Minisforum the homelab playbook pins GitHub's host keys in
`/etc/ssh/ssh_known_hosts`; on another server the first connection asks to
accept them (check them against GitHub's published fingerprints). The login
key, again without a passphrase, and its entry are made by hand:

```bash
ssh-keygen -t ed25519 -N '' -C "daniel@$(hostname) github" -f ~/.ssh/id_ed25519_github
printf 'Host github.com\n    IdentityFile ~/.ssh/id_ed25519_github\n    IdentitiesOnly yes\n' >> ~/.ssh/config
gh config set -h github.com git_protocol ssh
cat ~/.ssh/id_ed25519_github.pub
```

Add the public key on GitHub as an authentication key (same page as above,
key type "Authentication Key"); `ssh -T git@github.com` then greets you by
name. Clones made over HTTPS before, this one included, switch with
`git remote set-url origin git@github.com:<owner>/<repo>.git`.

**ssh-agent.** Debian's `openssh-client` ships a user `ssh-agent.socket`,
enabled for every user, that points the user manager's `SSH_AUTH_SOCK` at
`$XDG_RUNTIME_DIR/openssh_agent` and starts `ssh-agent.service` on the first
connection. The `systemd` package replaces that service with the agent every
class uses, on `$XDG_RUNTIME_DIR/ssh-agent.socket`, which never takes the
socket's connections. Before it reads a signing key file, ssh-keygen asks the
agent at `SSH_AUTH_SOCK` for the key, and a socket nobody answers makes that
question wait forever: a user service that commits waits with it.
`host-debian` masks the socket with an empty
`~/.config/systemd/user/ssh-agent.socket` and, as `host-arch` does, points
`SSH_AUTH_SOCK` at the repo's agent in `~/.config/environment.d/ssh-agent.conf`,
which the user manager reads when it starts or reloads; `.bashrc` points the shell at the
same agent. On a host where the socket already ran, stop it before the stow,
which clears the variable, and set it until the user manager's next start:

```bash
systemctl --user stop ssh-agent.socket
systemctl --user set-environment SSH_AUTH_SOCK="$XDG_RUNTIME_DIR/ssh-agent.socket"
```

**Forgejo.** git takes the credentials for `https://git.kueppermann.com` from
`~/.git-credentials`. git's store helper fills it the first time the token is
entered, or it is written directly when the token is set up; this repo does
not write it. fj has a login of its own ("fj").

**memex.** The class stows the memex sync; the clone, the `~/Knowledge` link
and the two units to enable are in "memex sync", "On the Debian server".

**Claude Code** is installed by hand, as on every host, with its native
installer into `~/.local/bin/claude`; `claude` then signs in.

```bash
curl -fsSL https://claude.ai/install.sh | bash
```

## fj

fj (forgejo-cli) is the agents' client for the Forgejo instance at
`git.kueppermann.com`, as gh is for GitHub. arch and wsl-arch get it from
pacman (`packages/common.pkglist`), the Steam Deck from Homebrew
(`packages/steamdeck.brewlist`) and the Debian server from mise, as a
download of the project's Codeberg release
(`host-debian/.config/mise/conf.d/debian.toml`).

`debian.toml` pins fj's version and refuses mise before 2026.8.9; its comment
says why. A new fj release on the server is a new `version` there and a
`mise install`. With an older mise, every mise command on the server fails,
the shell hook at each prompt included, until `apt upgrade` brings a newer
one from mise's apt repository.

Each machine logs in with an access token of its own, which does not
expire: named after the machine (`fj-steamdeck`, …), with the scopes
write:repository, write:issue and read:user, created at
`https://git.kueppermann.com/user/settings/applications`. Not OAuth: fj asks
for no scope, so Forgejo gives its OAuth token every right, and machines
sharing the instance's OAuth app sign each other out whenever one of them
refreshes its login.

A machine that has a login for the instance already, every machine logged
in through OAuth among them, logs out first:

```bash
fj -H git.kueppermann.com auth logout git.kueppermann.com
```

`auth add-key` then reads the token from stdin (at the prompt `new key:`),
and `whoami` names the account:

```bash
fj -H git.kueppermann.com auth add-key
fj -H git.kueppermann.com whoami
```

For a host that still has a login, `auth add-key` stores nothing: it prints
`key for git.kueppermann.com already exists` and exits 0, and `whoami` then
answers through the old login: it names the account either way.

The former `forgejo-cli` package left `~/.config/forgejo-cli` as one link to
its directory in the repo, which points nowhere once the pull has removed
that directory. `mise run dotfiles-pull` drops the link as it relinks, and
so does the next `./bootstrap.sh <class>` or `install-dotfiles.sh <class>`;
by hand, after the pull, `rm ~/.config/forgejo-cli` removes the link alone.

fj keeps its login in `~/.local/share/forgejo-cli/`. git does not use it: git
keeps its own credential for the instance, on the Debian server the one in
`~/.git-credentials` ("Forgejo" under "Debian server").

## forgejo-api

`~/.local/bin/forgejo-api` (`bash` package) calls the Forgejo API with the
login fj holds, for what fj 0.7 cannot do: posting a review with line
comments, and reading reviews, issues, labels or a repository's fork and
mirror flags as data (`fj` prints them only as text). It prints the
response's JSON and knows no routes itself. `/setup-repo` asks it for the
two flags to tell an own repository from a foreign one, and for the version
and the labels to set up a Forgejo board. Reading and posting reviews:

```bash
forgejo-api -H git.kueppermann.com /repos/<owner>/<repo>/pulls/3/reviews
forgejo-api -X POST -d @review.json /repos/<owner>/<repo>/pulls/3/reviews
```

The route is the path below `/api/v1`. Without `-H` the host is the current
repo's remote, the one fj would take; `-d` sends a JSON body, `@<file>` or
`@-` for stdin. It reads the token from fj's login file
(`~/.local/share/forgejo-cli/keys.json`) and nothing else: without a login
for the host it exits 1 and names `fj -H <host> auth add-key`, with `fj -H
<host> auth logout <key>` (the login's key in keys.json) before it where a
login it cannot use is in the way. It never writes the file. The token
reaches curl through a header file on a pipe, so it shows in no process's
arguments and in no output. It goes over https, over http only to a
loopback host (localhost, 127.0.0.0/8, `[::1]`); http to another host, or
`-H` with any other scheme, exits 2. A status other than 2xx exits 1 with the
status and the API's message on stderr. The script's header has the details.

## Ghostty

Ghostty is the terminal on the arch and steamdeck classes. wsl-arch keeps
WezTerm on the Windows side (`host-wsl-arch/windows/wezterm.lua`), as Ghostty
has no Windows build. The `ghostty` package holds its config; `ghostty
+validate-config` checks it, and `ghostty +show-config --default --docs`
lists every option with its documentation.

On arch it comes from pacman (`packages/arch.pkglist`). The Steam Deck has
neither a Homebrew formula (the cask is macOS-only) nor a Flathub app, so
`install-packages.sh steamdeck` installs the community AppImage that
Ghostty's install docs point to as `~/.local/bin/ghostty`, with a desktop
entry and its icon under `~/.local/share`. Version and SHA-256 are pinned in
`install_ghostty_appimage`; to update, set the new release's version and the
digest of its x86_64 asset (`gh api
repos/pkgforge-dev/ghostty-appimage/releases/tags/v<version>`) and run the
script again. A run whose download does not match the digest stops before it
replaces anything.

Ghostty's desktop entry claims Ctrl+Alt+T, and so does Konsole's, which
already held it. On arch and steamdeck `install-packages.sh` takes the shortcut
from Konsole: through the running kglobalaccel over D-Bus, else in
`~/.config/kglobalshortcutsrc` for its next start.

## herdr app

The herdr desktop app comes from its official installer script into
`~/.local/share/herdr-app`; this repo does not install it. The `herdr-app`
package carries the config that is mine: `keys.json` (the shipped defaults plus
`ctrl-space` for the leader mod, and a `mod:leader` section that hands the
leader a second `ctrl-space`, and `Esc` while the leader's own bindings are
missing: a failed bind, or `keys.json` reloaded while a leader is open; a
`tab` entry there does not beat herdr's own Tab binding after the app starts,
see below), the mods `mods/leader/` (its `f`
opens a second level for files: `f f` and `f g`, the keys of nvim's
`<leader>ff` and `<leader>fg`, open the file popup, `f e` and `f G` show the
right panel on Files or Changes; `Z` switches that panel between its normal
width and about two thirds of the space beside the sidebar, at most what
the personal layout allows it; `z` zooms the
focused pane, also while the side bar has the keyboard (below); `H`, `J`, `K`
and `L` move the focused pane's border, repeating like `h`, `j`, `k` and
`l`, and do nothing while the board shows; `o` and `i` go back and
forward through the tabs visited and `w` opens the recent spaces popup, see
below; `ctrl-space ctrl-space <key>` is for a tmux in the focused terminal,
see below),
`mods/focus-history/` (it remembers the previous pane for the leader's
`Tab` and the tabs visited for its `o` and `i` and the mouse's back and
forward buttons, never the board),
`mods/recent-spaces/` (the popup of the spaces visited last, below),
`mods/file-popup/` (a popup with the files of the focused pane's repo or
folder, or with the repo's changed files, that opens the picked one in nvim
in a new pane on the right; its git runs with the status bar's overrides,
and where the repo's own config names a filter command, or git cannot read
that config, it lists no changes and says why, below), `mods/tab-bar/` (the tab bar, a copy of
herdr's with a row of buttons after the tabs, the board's among them, see
below), `mods/side-bar/` (the sidebar's spaces with their tabs and panes
and the agents list below them, a copy of herdr's spaces mod, see below),
`mods/status-bar/` (the bar at the bottom, a copy of herdr's
workspace-status mod with git, context and limits, see below),
`mods/pane-header/` (each pane's header, a copy of herdr's sheet-pane
mod with a switch between a Claude Code session's chat and terminal,
see below),
`mods/upstream-watch/` (it says when an original we copied changes, and
when herdr's sheet-side or sheet-tabs mod, which we copy
nothing from but lines of sheet-side (side bar, recent spaces popup, tab
bar, leader) and of sheet-tabs (tab bar), changes, see below;
the bases it keeps of those mods are in
`mods/upstream/`) and `mods/claude-resume/`
(the release of
[aolmosj/herdr-claude-resume](https://github.com/aolmosj/herdr-claude-resume)
that `upstreams.json` names, Apache-2.0, unchanged: after a reboot or core
restart, herdr gives each terminal a bare shell, and this types `cd
'<folder>' && claude --resume <id>` into each local terminal that lost a
Claude session and sits idle at its shell; a Claude that never reports to
herdr's Agents list gets a warning toast), the layout
`layouts/personal.json` (herdr's `main`, cloned, with its rounded sheet,
square panes inside it, the panel beside them and its options Pane gaps,
Sidebar button, Space marks and Helpers under Settings > Look, with
herdr's defaults: Off, Fold to rail, Color and Show, and Chat switch position,
where the pane header's switch stands (below), Left by default; in its
sidebar
herdr's sheet-side top block (its "Search or run" field and its fold
button), then herdr's `sidebar-lists` column with its resizable divider
and its `spaces` and `agents` blocks, each on `side-bar` with its part
(`props.part` `"spaces"` or `"agents"`) in place of sheet-side's, the
agents block's `min` its folded header's height instead of herdr's 90,
then sheet-side's foot block (its machines menu, with Add machine,
and Settings); `tab-bar` in herdr's `tabs`
block in place of sheet-tabs; `pane-header` as the header of the panes
in place of sheet-pane; in the sheet a stack of the shown tab and
the board; below the work area's bottom margin the `status` block on
`status-bar`, which herdr's main has none of; empty blocks that keep
focus-history, claude-resume and upstream-watch running; and the option
Pane corners last: its Square makes the sheet, the panes and the panel
square at any Pane gaps, since herdr lets the later option win a field
both set)
with its base `layouts/upstream/main.json` (herdr's `main` as last
compared with it), `upstreams.json` (what the package took from elsewhere,
below) and the themes: `themes/copper-light.json` and
`themes/copper-dark.json`,
which `settings.json` picks by the system's light or dark mode, plus
`themes/catppuccin-mocha.json`. The copper pair is copied unchanged from
`ports/herdr/` of the copper-design release `upstreams.json` names;
`themes/catppuccin-mocha.json` is written by hand from Catppuccin's Mocha
palette and copies no file.
Everything else in `~/.config/herdr-app` is herdr's own, except the board's
mod and its settings (below) and the tab bar's, the side bar's and the
status bar's settings (below). `stow-packages.sh`
stows the package without folding (the reason is in its comment on
`no_folding_pkgs`), so relink it
with `mise run dotfiles-relink herdr-app` rather than a bare `stow -R
herdr-app`; a file new to the package, such as a mod's icon, is linked only
by that run. Which files of the package git tracks is set in the root
`.gitignore`.

- **`settings.json` is a reference copy, not stowed.** herdr replaces
  `~/.config/herdr-app/settings.json` whenever it saves zoom or a Settings
  page, so a stow link there would become a local file. The reference keeps
  only `telemetry` and `theme`; zoom, font sizes and sounds are per device.
  `stow-packages.sh` seeds the live file from it when none exists, and
  after that the two drift: `diff ~/.config/herdr-app/settings.json
  herdr-app/.config/herdr-app/settings.json` shows what each has; copy across
  by hand and commit the reference when you want to keep a change.
- **On WSL, Windows needs a system-wide entry.** WSLg reads the Start menu and
  taskbar icon only from desktop entries under `/usr/share` or `/usr/local/share`,
  not from the installer's `~/.local/share/applications`. `install-dotfiles.sh
  wsl-arch` installs one under `/usr/local/share` with a PNG icon rendered from
  the app's SVG; run it again after the app's installer, and once more `wsl
  --shutdown` if `/usr/local/share/applications` did not exist before.
- **On WSL, dark comes from the portal, not from Windows.** A WSLg app learns
  light or dark from xdg-desktop-portal's Settings portal and draws light
  without one, so herdr's "System" appearance showed the light half of its
  theme. `wsl-arch.pkglist` installs the portal with its gtk backend,
  `host-wsl-arch/.config/xdg-desktop-portal/portals.conf` picks that backend
  (WSL sets no `XDG_CURRENT_DESKTOP`), and `install-dotfiles.sh wsl-arch` sets
  `color-scheme` to `prefer-dark` in gsettings. It does not follow Windows'
  mode; `gsettings set org.gnome.desktop.interface color-scheme default` makes
  it light.
- **`keys.json` is edited, so it stays mine.** herdr refreshes only an
  untouched keys file on upgrade; new default shortcuts have to be added by
  hand.
- **herdr reloads only what changes in `~/.config/herdr-app` itself.** An
  edit to a linked file, in this repo or through its link there, changes the
  file in this repo, which herdr does not watch, so the running app keeps the
  old version. After such an edit, `touch -h` the link in
  `~/.config/herdr-app` (e.g. `touch -h
  ~/.config/herdr-app/mods/leader/main.js`) and herdr reloads it.
- **A fresh machine has to pick the layout once.** Which layout is shown
  lives in herdr's own `shared.json`: `herdr-app do layout.switch
  '{"name":"personal"}'`, or the palette.
- **A mod here is one `main.js`.** herdr loads a mod's `main.js` through
  stow's link, but refuses a module that `main.js` imports when that module
  is a link out of the mod folder, which every stowed file is, as it refuses
  one from another mod's folder. So `mods/file-popup/` keeps its listers in
  `main.js` rather than in a `./list.js`, and `mods/tab-bar/` keeps its
  own marked copies of the leader's board layer block and board toggle; the
  board's `src/lasso/ui/layer.js` (in herdr-mods, below) holds the layer
  block's code too, `mods/focus-history/` a copy of the layer block and of the
  leader's place block (the place the focus is in, for `Tab`), and
  `mods/recent-spaces/` one of the leader's recording block (whether the
  layout runs focus-history), of the side bar's folder block (a folder
  under the home folder with `~`) and of lines of the side bar and tab bar
  (below); the tab bar and the leader each hold a copy of the side bar's
  `sidebar` block, the sidebar toggle of herdr's sheet-side (below). An
  icon is no module: `mods/tab-bar/board.svg` draws through
  its link.
- **A scroll area needs a definite height.** Without one it lays out at
  0 px and draws nothing, as the side bar's agents list once did:
  `flex_none()` with only `max_h()`, in a part without a height. Every
  tree the side bar, tab bar and status bar tests draw is checked for it
  (`unsizedScrolls` in `tests/herdr-app/herdr-stub.mjs`): a scroll area
  or lazy list has `h()` or `size()` of its own, or `size_full()`,
  `h_full()` or, in a column, `flex_1()` under a parent that has a
  definite height. The check reads the drawn tree, not a layout: it sees
  only what the tests draw and looks at heights alone, so a live look
  stays the proof. The recent-spaces popup's list is one, and its tests
  check every popup they draw. The leader, focus-history and the file
  popup ask for no scroll area. Their tests draw no tree the check could
  read, so they look for the scroll calls and lazy lists by name in the
  source (`scrollCallsIn`, same file) and see only one written out by its
  name.
- **The tab bar (`mods/tab-bar/`) is a copy of herdr's tabs mod.**
  herdr's marks the shown tab as shown also while the board layer shows the
  board in its place, and no setting changes that; its shipped mods are
  read-only, written anew on every start. So the personal layout shows this
  copy: herdr's `main.js` with a few lines that mark no tab while the board
  shows, let a tab move only after the drag threshold (below), draw the
  line where a dragged tab would land, ignore a button's release over a tab
  and end a press wherever it is released, plus its marked blocks:
  `compare` (the comparison with herdr's file, the same in the side bar,
  the status bar, upstream-watch and the pane header),
  `layer` and `board` (the board layer's), `buttons`, `sheet` and
  `sidebar` (herdr's sidebar toggle, below). It draws
  as herdr's sheet-tabs mod, which herdr's main layout shows, and not as
  the tabs mod: no line under the row, and the shown tab merged into the
  sheet below it, on two small feet that round the sheet's edge into it,
  in the background of the program its pane paints where the tab has one
  pane or a zoomed one, with black or white text, else in the theme's
  background; while the board shows, no tab is filled. `+` follows the
  tabs, then the buttons and the window buttons sit at the right, in
  sheet-tabs' shapes, and like sheet-tabs it shows herdr's
  `sheet-left-margin` while the sidebar is hidden, so the sheet keeps a
  margin at the window's edge, and sheet-tabs' "Show sidebar" button left
  of the tabs. That button runs herdr's sidebar toggle, as the fold button
  of herdr's sheet-side top block, the side bar's `»` and the leader's `a`
  do: an open sidebar folds to the 44 px rail (76 on macOS) or, with
  Sidebar button on Hide, hides and shows `sheet-left-margin`; its width is
  kept for the layout, and the rail or the hidden sidebar comes back at it.
  In a layout without a sidebar the leader's `a` says so in a notice.
  Like sheet-tabs, the bar keeps the sidebar in step with Sidebar button at
  each render: chosen Hide, a sidebar on the rail hides and takes its kept
  width; chosen Fold to rail, a hidden one comes back on the rail; one
  dragged narrow under Hide stays as it is. The marked block `sidebar`,
  the same in the tab bar, the side bar and the leader, holds herdr's
  `sidebar.js` of sheet-side word for word but its import and `export`s,
  in a scope of its own that gives what sheet-tabs imports of it (sheet-tabs
  ships the same file); herdr's mods are Apache-2.0, so `LICENSE` in the
  leader's folder, as in the tab bar's and the side bar's, is herdr's. As
  the window narrows, the bar takes sheet-tabs' stages: the buttons
  (below) show their labels while the tabs keep 110 px beside them, else
  their icons alone, else none; the shown tab keeps its name as a tooltip;
  with fewer than 145 px its side padding narrows to 4 px and it drops its
  close button and its marks; with fewer than 90 px left for the tabs and
  the buttons beside the full margins, the window buttons, `+` and `⋮`,
  the row's margins shrink to 4 px, the window buttons to 20 and the shown
  tab loses its feet. A button labelled Files or Changes takes
  sheet-tabs' width for it, another button 38 px and 7 a letter with its
  label, 32 as an icon, 24 more with a count, each 3 more for its gap, and
  `⋮` 28 at every width. Those lines are sheet-tabs' own (Apache-2.0
  too): the `sheet` block and the lines of `syncSidebar()` and `render()`
  the test marks as sheet-tabs'. The tabs' icons are herdr's own files in herdr's mod folders
  (the feet's in sheet-tabs'); the buttons'
  own icons (`board.svg`, `mod.svg`, `pin.svg`) live in the copy's folder.
  `upstream/main.js` is the
  herdr file it is based on, `cloned_from` in its `mod.json` that file's
  herdr version; herdr's mods are Apache-2.0, and `LICENSE` in the copy's
  folder is herdr's. At every start the copy compares herdr's current
  `~/.config/herdr-app/mods/tabs/main.js` with `upstream/main.js` and, when
  they differ or one of them is missing, says so in a notice; a read that
  fails says so in herdr's log alone. To port: `diff upstream/main.js
  ~/.config/herdr-app/mods/tabs/main.js` in the copy's folder shows herdr's
  change; copy herdr's file over `upstream/main.js`, set `cloned_from`'s
  version to herdr's, make the same change in `main.js` and run `mise run
  herdr-tab-bar-test`, whose test lists the lines in which `main.js` differs
  from `upstream/main.js` beside its six marked blocks, so it fails where
  one of those lines no longer fits. The notice is gone at the next start.
  A change of herdr's sheet-tabs mod is said by upstream-watch (below);
  port it to the `sheet` block and the marked lines, copy herdr's files
  over `mods/upstream/sheet-tabs` and run the test, which checks those
  lines against that base and draws the bar beside the base's sheet-tabs,
  so it fails where the tabs, `+`, Files and Changes, the window buttons
  or "Show sidebar" no longer draw as there, in each of its stages
  (labels, icons, none, the shown tab squeezed, compact, the sidebar
  hidden), ours wider by `⋮` and the buttons' gaps.
- **The tab bar's buttons follow its tabs.** Files and Changes (as far as
  herdr's shared `workspace.panels` lists them), Lasso (below), one button
  per installed mod whose `mod.json` declares one, and last `⋮`. Each shows
  an icon, its label while there is room (above), and a count where shared
  `mod-badges` holds a number
  above 0 for its id (`{ "files": 3 }`; 99+ above 99). A mod declares its
  button as `"button": { "label": "PRs", "icon": "pr.svg", "order": 50,
  "action": … }`: `icon` a path relative to the mod's folder, `order` among
  the others (Files 10, Changes 20, Lasso 30, a mod's default 100, then by
  label), and
  `action` one of `"panel"` (shows or hides the block of the layout's
  `panel-body` stack that shows the mod; without one a notice says so),
  `"open"` (`mod.open`) or `{ "command": "tab.new", "args": { … } }`. A
  declaration the bar cannot use is named in a notice and gets no button;
  an `icon` that is empty, absolute or has a `..` part is named
  there too and ignored. A mod whose folder is named like a built-in
  button's id (`files`, `changes`, `lasso`) gets none: the built-in keeps
  the id.
  The mods are looked up at the bar's start, so a new mod's button shows
  after a restart or a layout switch; when they cannot be looked up, a
  notice says so, and until the next start a drag or a pin leaves the ids
  of the mods' buttons in `order` where they are. A click runs a button on
  its release, Lasso's with any mouse button; a left press held 400 ms
  that moves 12 px is a drag instead, as it is on the tabs, which then move
  with herdr's `tab.move`. While a tab or a button is dragged, a line
  beside the one under the pointer (on the first or last tab, on its edge)
  shows where it would land, and `⋮` is marked while a button is over it.
  A tab lands at the place of the tab it is dropped on; a button dragged
  onto another lands before or after it, by the half it is dropped on;
  dropped on `⋮` it is hidden. A click on `⋮` lists the hidden buttons,
  and every button while the bar is too narrow for their icons (above); a
  click there runs one and closes the list. A hidden one's pin brings it
  back to the front and keeps the list open: the button leaves it, and an
  empty list says "No hidden buttons"; while the bar is too narrow, the
  button stays in it without its pin.
- **The tab bar's settings are this machine's alone.** They live in
  `~/.config/herdr-app/tab-bar/settings.json`, outside the dotfiles, and
  may be edited by hand: `{ "order": ["changes", "files"], "hidden":
  ["lasso"], "buttons": { "files": { "label": "Dateien", "icon": "git" } }
  }`. Buttons are named by id: `files`, `changes`, `lasso` for Lasso, and
  a mod's folder name. `order` puts the buttons it names first, in its
  order, the others after them as above; a drag moves the ids of buttons
  the bar does not know to its end. `buttons` gives a button another
  label or icon. An icon is a path under `~/.config/herdr-app`
  (`icons/claude.svg`, `mods/files/file.svg`; an SVG is drawn in the text
  color, another picture in its own) or a bare name for one of herdr's
  program icons in `icons/` (`git`). An icon that is not there gives way to
  the one the mod declares, then to the button's default, and a notice
  names the icons not found. When the bar cannot look for the icons, a
  notice says so: a button shows the first of its icons already found,
  else its own icon (built-in) or the default one (mod), and the bar looks
  again when a button is moved, hidden or pinned, or when it starts. A missing file means the
  defaults.
  A file the bar cannot use (no JSON, an unknown key, a value of the wrong
  type, an icon with an absolute path or `..`) is named in a notice at the
  start; the defaults hold until it is fixed and the bar starts again or
  writes it, and the bar does not write it while it is unusable. A drag or
  a pin writes the file: it
  reads it again and makes its change over what it holds now, so a hand
  edit made meanwhile stays, and tries once more if the file changes under
  the write; what still fails is said in a notice. The bar writes it
  indented by two spaces; a hand edit shows, its icons looked up, at the
  bar's next start or write.
- **The side bar (`mods/side-bar/`) is a copy of herdr's spaces mod.**
  The personal layout shows it twice between herdr's sheet-side top and
  foot blocks, in herdr's `sidebar-lists` column, in place of herdr's
  spaces and agents: the `spaces` block on its spaces part, the `agents`
  block on its agents part, each copy drawing only its own list, also in
  the narrow rail; the line between them is herdr's divider, which you
  drag to give one more height, and herdr keeps the dragged size across
  restarts with its other layout clicks (`layouts/.state/`). Only the
  spaces part asks for machines and git. A copy without a part draws both
  lists, the agents below the spaces, as one block. It keeps all the spaces mod does (order, drag, `+`, worktrees
  under their repo, machine headers, the narrow rail) and marks each space
  as herdr's sheet-side does, by the layout's Space marks: Color, a 9 px
  dot in the theme's colour of the space (the rail's 12 px, dimmed to 75 %
  but on the shown space), or its leading emoji; Letter, its first letter
  or leading emoji on an 18 px square in herdr's strong colour of the space,
  in white, or in near-black on a light colour of your own. The name drops
  its leading emoji either way, muted but on the shown space; the rail
  shows the mark with the name as its tooltip. It adds, on each space's
  row, while the space is folded, how many tabs and panes it has and its
  most urgent agent (blocked, done, working, idle), and always a chevron
  that folds and unfolds it; unfolded, nothing stands in place of the
  counts and the agent's mark. A click on another space's row shows that
  space, as herdr's spaces mod does, and folds nothing; a click on the row
  of the space shown at the press folds or unfolds it as its chevron does
  and shows nothing, so the click that shows a space never folds it. A
  press dragged onto another row moves the space there and folds none; in
  the narrow rail a click shows the space, the shown one too. Unfolded,
  its tabs follow: a tab with one pane is one row, its program's icon
  and the tab's title; a tab with more is a row with its pane count and
  its panes beneath on tree lines, drawn over the rows' backgrounds. Tab
  and pane rows are 24 px
  high, and an unfolded space's row keeps 2 px below its 18 px letter
  mark, so there are 4 px between any two logos down the tree, the letter
  mark included. A pane row names its folder only where it differs from the
  space's: below it relative, else under the home folder with `~` (the
  home folder itself as `~`), and on another machine in full. A pane row
  whose terminal is an agent's shows, right before its mark, how long the
  agent has been in its state, in the same small dim mono text as the
  agents list's rows (below), right-aligned in a cell three glyphs wide
  (`<1m`, `59m`, `23h`, `99d`; a longer age widens it). While any unfolded
  space shows an agent's pane, every pane row keeps that cell, empty where
  its terminal is no agent's, so rings, percents, ages and marks stand in
  columns down the tree; with none shown, no row has the cell. While the
  agents list or any space is unfolded and the window is seen, the side
  bar draws again every 30 s, so these ages move on (the spaces part while
  a space is unfolded, the agents part while its list is). The focused
  pane's row is raised.
  A pair is one pane row: a Claude Code session's terminal and its chat from
  herdr-mods' campfire mod, where the terminal's label `campfire.chat`
  names the chat's pane. The row is the shown pane's, the one of the two
  herdr's layout document does not hide; where it hides neither (herdr
  starts no campfire copy in a tab never shown, so campfire has not made
  the pair yet), the chat's, the pane campfire shows by default, and a
  click on it shows its tab. It is drawn as the terminal's (its logo,
  name, folder, context, age and state); a click or `Enter` on it gives its
  pane the keyboard, it is raised while either of the two has it, and a
  tab's pane counts, folded or not, leave the hidden pane out, or the
  terminal where neither is hidden. A click or `Enter` on the session in
  the agents list, wide or in the rail, and the jump to the oldest waiting
  agent give the shown pane the keyboard, the terminal where neither is
  hidden, and
  its row there is raised while either of the two has it; the agents part
  goes by the spaces part's last read. `panes()` lists the
  hidden pane too and does not say which one is hidden, so while a label
  `campfire.chat` names a pane that is there the spaces part reads herdr's
  layout document (`doc.get` over `hc connect`, as campfire does): at the
  next tick when a pair or the focused pane changes (a swap gives the shown
  pane the keyboard), else once a minute, and every second while a pair
  hides neither or both of its two, and not while the window is not seen;
  after a read that failed, or a document without spaces, only 5 s later,
  whatever changed.
  Until it has read the document, where a read fails (said once on the
  console, until a read works) and where the document hides both, each
  pane has its row; there and where it hides neither, the agents list
  gives the session's own pane the keyboard. It reads nothing else of campfire. A space starts unfolded,
  and from then on which space is shown never folds or unfolds it; its
  chevron, a click on its row while it is shown, the button beside `+`, or
  `z` and `Space` under the keyboard cursor (below) do. The button folds every space
  when all are unfolded, else unfolds every one, and is lit while all
  are. Folded, a space shows a spinner while an agent in it works and
  the red `!` once one needs you. What the chevrons and the button chose
  is kept in the spaces part's localStorage. The agents list, the agents
  part, is built from herdr's agents mod (its rows, sort, pins and
  sub-agents): folded at first, one header that counts the agents that
  need you (`!`), are done and work, dim at zero; a click (or `z`, `Space`
  or `Enter` under the keyboard cursor) unfolds the
  list, with its own scroll, and nothing unfolds it by
  itself. It stays as you left it across starts. Folded, the agents part
  shrinks its block to its header with `layout.resize` (36 px, in the rail
  its header and `»`, 58 px), which is why the block's `min` is 36 px;
  unfolded, the block gets back the weight it had before, kept for the
  layout in the shared value `side-bar.agents-size`; a size dragged while
  it is folded goes back to the header. Unfolded, the list fills its block; in a copy without a
  part it is as tall as its rows, at most 240 px. An agent's helpers
  (sub-agents) start shown or folded as the layout's Helpers says; a
  click on their chevron or the agent's logo, or `z` or `Space` on the
  agent's row, folds or unfolds them, and that choice is kept for the
  agent in the agents part's localStorage, over the option, until the agent is
  gone and its age record with it. Folded, the chevron points right beside
  their count, in the colour of the most urgent of them; a helper that
  needs you keeps them shown, and the chevron then takes no click. On the
  rail, `»` below the agents ("Expand sidebar") widens the sidebar again
  with herdr's sidebar toggle (the tab bar, above). It publishes its order
  for `agent.next` and `agent.prev`, folded too. The palette's "Side bar:
  jump to the oldest waiting agent" gives the keyboard to the agent that
  has needed you longest; it works while the side bar is shown, and no key
  is bound to it. herdr sends a mod's command to every shown copy, so only
  the agents part answers it. An agent's row keeps the same age cell as a pane row,
  empty where the agent has no age; while the row is hovered its pin
  takes the cell. Its mark stands in a 14 px cell, wider only for the
  "Needs you" label, so ages and marks line up from row to row. How long
  an agent has been in its state, which its row
  and its pane row in the tree show and by which the priority sort and
  that jump go, is herdr's
  `since` for the agent; where herdr gives none (older cores for remote
  agents), it is the side bar's own age record, when the side bar saw the
  state change. herdr keeps a mod's localStorage per mod and props, so the
  two parts do not share theirs: the age record, which both go by, is the
  shared value `side-bar.changed`, and a part ages its rows by it without
  the other part shown. Both parts draw a working agent with the same
  figure. At its first start each part takes its own keys over from
  `~/.config/herdr-app/data/side-bar/store.json`, the store of the copy
  without props that drew both lists before, read only: the spaces part
  the space and machine folds, the agents part the open list, helper
  folds and pins, and both merge the age record into `side-bar.changed`,
  of a state seen since the older stamp kept. A part whose store has its own
  keys takes nothing, not the age record either. A missing store leaves
  the defaults, is said once on the console and is not looked for again;
  one it cannot read is said once too and looked for again at the next
  start. The side bar also takes the keyboard: its `mod.json` says
  `"focusable": true`, so the leader's `h` (or `alt-h`) from the leftmost
  pane goes into it, and the leader's `l` leaves it; whichever part herdr
  gives the keyboard, the cursor starts in the spaces part. The cursor
  goes on across the parts: `j` past the spaces' last row onto the agents
  header, `k` on the agents header back onto the spaces' last row, `G` to
  the agents' last row, `gg` to the spaces' first. The part that lets go
  writes the shared value `side-bar.keys` (where the cursor goes and where
  the keyboard came from, for `Esc`) and focuses the other part's key
  handle, which it finds in the module both copies share; the part that
  takes the keyboard clears the value, and the spaces part clears one left
  from an earlier run at its start. While it has the
  keyboard, a cursor stands on one row, a 1 px frame in the theme's accent
  colour like the focused pane's, drawn over the row's own background: on a
  machine's header, a space, a tab, a pane, the agents header, a group of
  agents, an agent or a sub-agent, never on a login note, a loading row or
  "New space there", nor on the fold button above the spaces, which
  herdr's sheet-side top block draws, not the side bar. Every such row keeps a clear 1 px frame without the
  cursor, so nothing moves when it comes or goes. At first it stands on the
  focused pane's row, else its tab's, its space's or its machine's. `j` and
  `↓`, `k` and `↑` move it through those rows and stop at either end; rows
  inside something folded are not shown, so they are passed. `G` moves it
  to the last row, and `g` twice within 500 ms to the first; a lone `g`
  does nothing. `z` and `Space` fold or unfold the row under it where a
  click does (a space, a machine, the agents, a group, an agent's
  sub-agents). On any other row they fold the nearest row it is drawn
  under that folds, and the cursor moves onto that row: a tab's or a
  pane's row folds its space (a tab does not fold), a sub-agent its
  agent's sub-agents, an agent without sub-agents to fold its group (in the
  narrow rail the agents), and in the narrow rail, where a space does not
  fold, a space its machine, if machine headers are shown. `Enter` does
  what a click on the row does and lets go of the keyboard: a pane's or an agent's row
  hands it to that pane, the shown tab to the pane focused in it, and
  another space or tab is only shown, herdr then giving the keyboard to
  its focused pane. On the shown space, whose click folds it, `Enter`
  hands the keyboard to the pane focused in it; when that space has no
  pane to go to, it says so and the side bar keeps the keyboard. On any
  other row whose click folds, it folds and the side bar keeps the
  keyboard. `Esc` gives the
  keyboard back to the pane or terminal block it came from (to the right
  when that is gone), `l` and `→` go right as `pane.go` does, and `h` and
  any other key, shifted or not (but `G`), do nothing; keys with `ctrl`,
  `alt` or the platform key go on to the app. A key that fails in the side
  bar's own code says so on the console and in an error toast naming the key, and the
  side bar keeps the keyboard; a command herdr refuses gets herdr's own
  toast. The cursor stays on its row while rows come and go, and takes
  the nearest one when its row goes, shown at the side bar's next 250 ms
  tick. A move, also by `G`, `gg` or a fold from a row below, brings its
  row into view: in the spaces, the list scrolls by a space's whole block,
  so a pane deep in a long one may stay below the fold; in the agents list, the row itself. While the leader is open over it
  the side bar keeps the keyboard and its cursor; when a click or another
  key took the keyboard, it lets go at its next tick, and the cursor starts
  on the focused pane again the next time. While the window is not seen
  the tick does nothing; the first tick after it is seen again does what
  waited. The git it asks for a space's
  branch and ahead/behind runs with
  the status bar's overrides (below). Where git refuses a space's folder (a
  git older than 2.44, a bare repo it was not pointed
  at, a folder of another owner), the space keeps what it showed, is asked
  again later and is said once on the console. Both mods are herdr's,
  Apache-2.0; `LICENSE` in the copy's folder is herdr's. The `agents` block
  holds herdr's agents mod nearly as it is, its class drawn by the side bar.
  The marks, the names and the helpers' folds are herdr's sheet-side mod's
  (Apache-2.0 too): the `sheet` block holds its lines word for word, and
  the lines of the spaces and agents the test marks as sheet-side's, and
  the `sidebar` block its toggle (the tab bar above).
  Like the tab bar, the copy compares herdr's
  `~/.config/herdr-app/mods/spaces/main.js` with its `upstream/main.js`,
  and herdr's `mods/agents/main.js` with its `upstream/agents.js`, at
  every start and says in a notice when they differ or one is missing; to
  port, do as for the tab bar, with `mise run herdr-side-bar-test`, whose
  tests list the lines in which `main.js` differs from `upstream/main.js`
  beside its marked blocks (`compare`, `usage`, `read`, `pair`, `tree`,
  `agents`, `figures`, `settings`, `keys`, `parts`, `sheet`, `sidebar`), and
  those in which the `agents` block differs from `upstream/agents.js`. A
  change of herdr's sheet-side mod is said by upstream-watch (below); port
  it to the `sheet` and `sidebar` blocks and the marked lines, copy
  herdr's files over `mods/upstream/sheet-side` and run the side bar's
  test, which checks those lines against that base and draws each space's
  mark and name beside its `spaces.js` in either Space marks.
- **A working agent's row shows a moving figure in place of its logo.**
  Claude Code, Codex, Pi and OpenCode have 21 figures between them, drawn
  after the agents' own looks; any other agent, and an agent that does not
  work, shows its logo. In the tree and the agents list every program's
  logo, an agent's or not, sits in the figure's cell at the figure's size,
  so a row's name does not move when its agent starts or stops working and
  all names line up. When an agent starts working the side bar draws one
  of its figures at random, and while it works it changes to another
  exactly an interval (45 s by default) after it came, each figure on its
  own clock, never the same twice in a row; while the window is not seen,
  none changes. 20 of them are still images, pixel art without seams, one
  for each picture a figure shows, that a timer swaps at each frame's own
  delay; OpenCode's O pulses natively with `loop()`. The frame comes from
  the clock, so an agent shows the same frame in the tree and the agents
  list, as do two agents with the same figure. Each copy of the side bar
  runs one timer chain for all the figures it draws: its 250 ms tick
  starts the chain when a figure is drawn, each step redraws the side bar
  once and waits for the nearest frame change of the figures drawn, and
  the chain ends when no figure was drawn since the last step or the
  window is not seen. That costs one redraw of the side bar per frame
  change of a figure shown (under 1 to about 6 a second, Codex's keys 25),
  in place of one per frame of the display while an animated GIF is drawn
  (GPUI asks for the next frame for as long as one shows in the active
  window). The stills in `mods/side-bar/figures/` and the table `STILLS`
  in `main.js` (each figure's size, whether it comes in a dark and a light
  set, the still of each frame in turn and how long it shows) come from
  `tests/herdr-app/side-bar-figures.py`: `uv run --no-project --with
  pillow python tests/herdr-app/side-bar-figures.py` writes them and
  removes any other file in that folder, `--check` compares. Frames of a
  figure that show the same picture are one still; a figure has one set,
  or a `-dark` and a `-light` set where it uses a theme colour, in the
  copper themes' colours, picked by whether the shown theme is dark; a
  figure that swings a part takes its frames from the swing herdr's
  `loop()` runs. No figure leaves its cell empty but Claude Code's waddle:
  Clawd walks out to the right, the cell stays empty for a frame, and he
  walks in from the left. The side bar's setting `figures` (below) turns
  the figures off.
- **A pane row shows its agent's context and worktree.** Where the pane's
  terminal has usage labels (below), its row shows how full the context is,
  in the colour of its level: under 50 % done's, under 80 % working's, else
  blocked's; and the session's worktree (`usage.worktree`, below), if any.
  How is the side bar's setting `context`: `"c"` (the default) draws a 12 px
  ring before the row's mark, its arc 5 % steps
  (`mods/side-bar/rings/`) on a raised track, and puts the worktree on a
  second line right under the name, `→` and its branch in 10 px mono, the
  row then 37 px high; `"a"`
  writes the percent before the mark, right-aligned in a mono cell as
  wide as `100%`, and `"b"` draws a 2 px bar under the
  label and folder, as long as the context, its numbers in the row's
  tooltip; with both the worktree, `⑂` and its branch, takes the folder's
  place. The ring and the percent stand before the agent's age, which
  stays right before the mark. Rows without usage labels and the agents list stay as they are.
- **The side bar's settings are this machine's alone.** They live in
  `~/.config/herdr-app/side-bar/settings.json`, outside the dotfiles, and
  are edited by hand: `{ "rotation": 60, "context": "a", "figures": false }`.
  `rotation` sets the seconds between two figures, 1 or more, 45 s without
  it; `context` is `"a"`, `"b"` or `"c"`, `"c"` without it; `figures` is
  `true` or `false`, `true` without it, and with `false` a working agent's
  row keeps its logo and no figure is drawn, stepped or changed. A file
  the side bar cannot use (no JSON, an unknown key) is named in one notice
  and the defaults hold; a value it cannot use is named the same way and
  only that setting's default holds. A problem is named once, and again
  when the problems change, after a usable file came between, or at the
  next start. The side bar reads the file at its start and again whenever
  it changes, is created or removed, by watching the folder
  `~/.config/herdr-app/side-bar/`, so a change takes effect without a
  restart, a new `rotation` from the next change of figure on; it never
  writes it. Where that folder is missing or removed, or herdr refuses or
  ends the watch, the file is read once more and the settings read then
  hold until the side bar starts again; a folder created later is not
  picked up before that. `mise run herdr-side-bar-test` tests the side
  bar, its settings, its keys, its two parts, its pairs, the rings, its
  comparisons with herdr's mods, its marks and helpers beside herdr's
  sheet-side, that the tab bar and the leader hold its `sidebar` block,
  that each line the recent spaces popup took from it is still there and
  the popup holds the same folder block, and the scroll height of every
  side bar it draws ("A scroll area needs a definite height" above),
  checks its figures with `side-bar-figures.py --check` and runs that
  script's tests (`tests/herdr-app/side-bar-figures-test.py`); it needs
  node and uv.
- **The pane header (`mods/pane-header/`) is a copy of herdr's sheet-pane
  mod.** The personal layout shows it as the header of every pane, in place
  of sheet-pane. Not hovered, it is herdr's header and keeps no room for
  anything of its own. Hovered, it adds a Chat and Terminal switch beside
  herdr's hover buttons, the shown side lit in the accent colour, where the
  layout's Chat switch position says, read at each draw: Left (the default, and
  for a value it does not know, as the dropped Centre) right after the
  session's name, or Right after the folder and the session's state mark,
  before the buttons. The switch appears with the buttons, so it appears
  in its final place, and on the right a change of state does not move it.
  Terminal stands on a pair's terminal (the side bar, above) and on every
  terminal whose label `campfire` is not empty (the helper of a Claude
  Code session that runs with herdr-mods' campfire-claude), Chat on a
  pair's chat. A pair's chat shows its terminal's state (the spinner,
  "Needs you" or the done dot) as the terminal's header does, so the header
  shows the session's state whichever of the two is shown; a chat outside a
  pair shows none. A click on the other side gives the header's pane the
  keyboard (`pane.focus`) and opens campfire with `mod.open`: that copy
  swaps the pair of the focused pane,
  or opens a chat for a terminal that has none, and closes; its size is
  campfire's `mod.json` alone. `Esc` closes a copy that is still open;
  without campfire, herdr says that `mod.open` failed. The header cannot
  see the copy, so it says nothing of one that stays open: campfire's copy
  bounds its own waits and says why it stopped in a toast. A zoomed pane's
  "Zoomed · N panes" counts a pair as one. The tab bar does not know the
  pairs: a tab whose only panes are a pair gets no program's colour under
  its tab, as a tab of two panes. The
  header reads nothing else of campfire. `upstream/main.js` is the herdr
  file it is based on, `cloned_from` in its `mod.json` that file's herdr
  version, and `LICENSE` is herdr's. Like the tab bar, the copy compares
  herdr's `~/.config/herdr-app/mods/sheet-pane/main.js` with its
  `upstream/main.js` at every start, once for all its copies, and says in a
  notice when they differ or one is missing; to port, do as for the tab
  bar, with `mise run herdr-pane-header-test` (without mise, `node --test
  tests/herdr-app/pane-header.test.mjs` from the repo), which tests the
  switch, that it shows only while hovered and where it stands by Switch
  position, that a change of state does not move it, that the header draws
  as herdr's sheet-pane while not hovered, and outside a pair and without
  the helper, the state a pair's chat shows, its count of a zoomed tab's
  panes, its comparison, its place and its option in the personal layout,
  that its `pair` block is the side bar's, and lists the lines in which
  `main.js` differs from `upstream/main.js` beside its marked blocks
  (`compare`, `pair`, `switch`). It needs node.
- **The status bar (`mods/status-bar/`) is a copy of herdr's
  workspace-status mod.** The personal layout shows it in the `status`
  block. It keeps what herdr's shows (machine, the space's branch, the
  agents and who needs you, the palette hint) and adds, after the branch, a
  dim `→` and the worktree where the focused pane runs an agent with one
  (`main → feat/x`, from `usage.worktree`, below), then the focused pane's
  git state, one sign each: the state of a merge, rebase (`REBASE 2/5`),
  cherry-pick, revert or bisect in blocked's colour, `±` in working's colour
  when files are staged, modified or untracked, `↑2` in done's colour for
  two commits ahead of its upstream and `↓3` in working's for three behind;
  no sign is a dot the agents' could be taken for. The pointer over the
  space's branch, the worktree or these signs, anywhere in the bar's height,
  opens the git card above them, in a repo without signs too, as the usage
  card opens: the branch (or a detached HEAD), the worktree, the merge,
  rebase, cherry-pick, revert or bisect under way, the upstream with the
  commits ahead and behind (or that there is none), and the staged, modified
  and untracked files; each but the branch's name has a dim line saying what
  it means (the worktree's: where this session's agents work). It asks `git`
  in the pane's folder, on the pane's machine, when the focus moves to
  another folder and every 10 s, and nothing while the window is not seen.
  Outside a repo it shows no git.
  Where `rev-parse` refuses the folder (as it does for a config git cannot
  read) or `git status` or `symbolic-ref` fails, it shows none either and
  says so once on the console for that folder; a failed `for-each-ref` shows
  as no upstream and a failed `rev-list` as nothing ahead or behind, and
  neither is said. That folder may be a repo you do not trust. Every git
  call runs as `git --no-optional-locks --no-lazy-fetch -c
  core.fsmonitor=false -c core.untrackedCache=false -c
  safe.bareRepository=explicit …`: it takes no optional lock, fetches no
  object a partial clone lacks (its promisor remote's config may name a
  command to run), writes no untracked cache, starts no fsmonitor command
  the repo's config names, and refuses a bare repo it was not pointed at,
  such as one planted in a folder of a checkout. A git older than 2.44 does
  not know `--no-lazy-fetch` and refuses every call; the bar then shows no
  git. A filter's `clean`, `smudge` or `process` command runs on `git
  status`; where the repo's own config (or a file it includes) names one,
  the bar runs no status and shows a dim `±?` in place of `±`, the card
  saying why, beside the git state and how far the branch is from its
  upstream (`symbolic-ref`, `for-each-ref`, `rev-list`). Should that check
  (`git config`) fail while `rev-parse` works, the repo counts as one that
  names a filter, and the failure is said once on the console. Filters in
  the system's config or yours, such as git-lfs, count as yours. A
  submodule's own config may name one too, so the status does not look at
  the files in a submodule (`--ignore-submodules=dirty`): one on another
  commit still counts as modified, one with changes of its own does not.
  After the agents, where the focused pane's terminal has usage labels: the
  provider's logo, the model, the context window's size (`1m`, with `?`
  where it is a guess), a 36 px bar filled to the context's percent in the
  colour of its level and the percent. On the right the limits of the
  focused pane's provider after its logo, the same as the context's, from
  its terminal that read them last on the focused pane's machine, else on
  the focused space's (they are the account's, and each machine logs in on
  its own); with a shell or nvim focused the provider shown last stays where
  that machine has usage labels for it, else that machine's newest. Each
  limit but one kept for a single model (those are in the card) shows its
  name, a 36 px bar filled to its percent with a tick where the share of its
  window gone by is (the pace: a fill past the tick runs ahead of it; the
  tick's tooltip says how much of the window has passed), its percent and
  the time to its reset, counted in the bar from the reset time and drawn
  anew once a minute while the window is seen; one whose reset time has
  passed shows `reset` and 0 %. Limits read longer ago than twice
  `limits_every` show their age after them, dim (`12 min ago`). `+N` follows
  when N other providers have usage labels on that machine, in blocked's
  colour when one of them is at 80 % or more. The pointer over the context
  (logo to percent) or the limits (logo to the last time to reset), anywhere
  in the bar's height, or over `+N` opens a card right above them, a window
  that leaves the keyboard where it is. A card stays open while the pointer
  is over its zone or over the card, so its tabs can be clicked, and closes
  300 ms after the pointer left both, at once when the bar no longer draws
  its zone (the focus moved to a pane without it); it has no `×`, and a
  click on the zone does nothing. herdr-app starts its overlay ids again
  with each run and keeps shared values across runs, so the bar clears its
  card's shared values at its start. Its tabs name every provider with usage
  labels on the machine whose limits the bar shows and its highest percent;
  the focused pane's provider's is open, from `+N` the first other one's.
  Under them the provider's logo, name, the machine (`This computer` for
  this one), account and how long ago its limits were read, then each limit
  with a 150 px bar and its pace tick, the percent and the time to its reset
  with the reset's clock time (the card is as wide as these rows, its reset
  column sized for the longest a week draws, `6d 23h · Wed 23:59`); under
  the 5-hour window and the week a line with how far into the window it is,
  how many points under or over the pace the use is, and the percent at the
  reset at this pace; a dim line says what the tick is (`tick = how much of
  the window has passed; a bar left of it is under pace`); then extra usage.
  Below, "This session" shows the focused pane's model, context window,
  token count and number of compactions. Where available it also shows
  what triggered the last compaction and the token counts before and
  after it. The git card names the worktree.
  The card asks each provider on the selected machine for its account
  when it opens. For Claude it shows the `email` from `claude auth status`,
  falling back to `authMethod`. For Codex it shows the email from the app
  server's `account/read`. The answer stays in the card's memory. On
  failure the card omits the account and logs the error once.
  Like the side bar, the copy
  compares herdr's
  `~/.config/herdr-app/mods/workspace-status/main.js` with its
  `upstream/main.js` at every start; to port, do as for the tab bar, with
  `mise run herdr-status-bar-test`, whose test lists the lines in which
  `main.js` differs from `upstream/main.js` beside its marked blocks
  (`compare`, `usage`, `read`, `git`, `supply`, `bar`). The `usage`
  block, which reads the labels, is the same in the side bar, the `read`
  block, git's overrides, in the side bar and `mods/file-popup/`, and the
  `git` block, the filter check, in `mods/file-popup/`; the test checks
  all three. herdr's mods are Apache-2.0; `LICENSE` in the copy's folder is
  herdr's.
- **The status bar's settings are this machine's alone.** They live in
  `~/.config/herdr-app/status-bar/settings.json`, outside the dotfiles, and
  are edited by hand: `{ "limits_every": 300 }` asks for each active provider's
  limits every 300 s, 60 or more; 180 without it. A missing file means 180 s; a
  file the bar cannot use (no JSON, an unknown key, another value) is named
  in one notice a start and 180 s holds. The bar reads it at its start and
  never writes it. `mise run herdr-status-bar-test` (without mise, `node
  --test tests/herdr-app/status-bar.test.mjs
  tests/herdr-app/usage-check.test.mjs` from the repo) tests the status bar,
  its settings, its git, its card, its supply of the usage labels from
  fixture transcripts, here and on another machine (`POLL` under `sh` and,
  where there is one, `dash`), its comparison with herdr's mod and the
  scroll height of every bar it draws, and herdr-usage-check's script. The
  tests need Node and Python 3. They use a fake Linux process tree and a
  stand-in for the Codex app server.
- **Usage labels are the contract between the agents and the bars.** A
  supplier writes them on its agent's terminal (`hc label <terminal>
  k=v`), the side bar and the status bar read them from `terminals()`; no
  file is involved. They count only while the terminal's program is an
  agent (`program.agent` in herdr's program table): the labels outlive the
  agent, and a shell left in its terminal still carries them. Every value
  is text, numbers are whole, times are Unix seconds, an empty value
  removes the label:

  - `usage.provider`: who meters it (`claude`, `codex`; later
    `antigravity`, `openrouter`). Without it the others are ignored.
  - `usage.model`: the model's name for people (`Opus 5.5`).
  - `usage.context.percent`, `usage.context.tokens`, `usage.context.size`:
    how full the context is, in percent and tokens, and its size in tokens;
    `usage.context.guessed` is `1` where the size is a guess.
  - `usage.compactions`: how often the session was compacted; the last
    time's `usage.compaction.trigger` (`auto` or `manual`) and the tokens
    before and after it, `usage.compaction.pre` and `.post`.
  - `usage.worktree`: the branch of the session's worktree, if any: the
    linked worktree the agent's last turn runs in, else the one the session
    last made with `mise run worktree-new`, while its folder is there.
  - `usage.limits`: the ids of the limits its provider reports, no other,
    comma-separated, in the order they show
    (`session,weekly_all,weekly_fable`; `weekly_all,weekly_fable` for an
    account without a 5-hour window); for each id `usage.limit.<id>.name`
    (`5h`), `.kind` (`percent` or `amount`), `.percent` (used),
    `.resets_at`, `.window` (the window's length in seconds), `.scope` (the
    model a limit is kept for alone, such as `Fable`), `.severity` (the
    provider's word for how close it is) and, for an amount, `.amount`
    (text to show, such as `$4.20 left`).
  - `usage.limits.at`: when the limits were read; `usage.extra`: extra
    usage beyond the limits, as text (`off`, `4.2 of 50 USD`).
  - `usage.at`: when the supplier last wrote them. A provider's limits
    come from its terminal on the same machine with the newest
    `usage.limits.at`, else the newest `usage.at`.

  Nothing secret goes into a label: no token, key, session id or account.
  Claude Code's supplier is the status bar. Every 5 s while the window is
  seen, one `sh -c` run (`POLL` in `main.js`) asks for the terminals on this
  computer whose program is Claude Code that are due: one whose session
  works (its status in `terminals()` is `working`) at every tick, any other
  every 60 s, one whose status changed since it was last asked, or that was
  never asked, at the next tick; a tick with none due starts no poll. It
  prints each one's `hc get` (the terminal's foreground process) and the
  session file of the process read last, each with the first line it wrote
  to stderr, the size and inode of its transcript and whether the worktree
  folder the session made is there; what changed is then read on its own.
  The session and its folder come from the process's
  `~/.claude/sessions/<pid>.json`. The session's transcript under
  `~/.claude/projects/` (its folder's name, else the one file of that
  session there) is read once from its end with `dd`, from 256 KiB up to 2
  MiB until a reply is in it, then only what was added after its last whole
  line read; it is read from its end again when it shrank, another file took
  its place (another inode) or it grew by more than 2 MiB, and not at all
  while its size stays the same. The newest reply of the session itself (not
  a sub-agent's, a synthetic one or an API error) gives the model and the
  context (its input, cache creation and cache read tokens), the newest
  record the folder and branch, which count as the worktree where that
  folder's git dir holds `commondir`. The compactions and the last line
  `mise run worktree-new` printed in a tool result of the session, a
  sub-agent's in the same transcript too (`✓ worktree ready: <path>  (branch
  <branch>, base <base>)`, at the start of a line and with an absolute path:
  a `grep` hit or a file read that quotes the line does not count), are
  found with `grep` up to the byte read first, then in the lines added as
  they are read; outside a linked worktree, or where git cannot tell, that
  branch is the worktree while its folder is there (`test -d`, then the
  poll). The window's size is the one Claude Code's model-config documents
  for the model (1M for Fable, Sonnet 5 and later, Haiku 5.5 and Opus 4.7
  and later, and a `[1m]` model; 200k for the others), 200k where
  `CLAUDE_CODE_DISABLE_1M_CONTEXT=1` is in the process's environment, and a
  guessed 200k for a model it does not know. The transcript names no window:
  a context past 200k on a 200k window counts as a guessed 1M. A poll of
  this computer that fails writes no label: the terminals keep the last ones
  until a poll works; it is said once on the console and asked again at the
  next tick a terminal is due. A Claude terminal on another machine
  (`minisforum/t9`) gets its labels the same way, read on that machine,
  while herdr has the machine connected (`machines()` says `ready`): every
  10 s one run of `POLL` there for all its Claude terminals, what changed
  then read there on its own (`exec` with `on` and a 10 s timeout, git too;
  files with `cat`, as `readTextFile` has no timeout). Paths start at the
  home `printenv HOME` names there, asked once. One poll runs at
  a time on each machine; one that fails or cannot reach the machine (no
  `hc` on the PATH there, a read there that gets no answer) stops there and
  writes no further label, is said once on the console for the machine and
  waits 30 s before the next, then 60, 120 and 300 s, until one works; the
  terminals keep the labels they have. The labels go out with `hc label
  minisforum/t9`, which herdr-core hands on to that machine. What is read
  there reaches the bar over herdr's own connection, the transcript's added
  lines too, and stays in the bar's memory. The limits come from `claude -p
  /usage --output-format stream-json --verbose --no-session-persistence
  --setting-sources user --strict-mcp-config` in the home folder with hooks
  off (your user settings alone, no MCP server), a built-in command that
  runs no model turn, on each machine with a Claude terminal and in its home
  folder: at the start (on another machine after a poll there that worked)
  and then every 180 s (`limits_every`, below) while the window is seen,
  never two at once on one machine (one still out 5 s after its 60 s timeout
  counts as gone, its late answer dropped); each machine's Claude terminals
  get that machine's, a new one the newest there. Claude's limits are the
  5-hour window (`5h`, none where the report has none: the bar, the card and
  the labels then show no `5h`), the week (`wk`) and a model's week (`wk
  Fable`). A run that fails keeps the limits the terminals have, with the
  time they were read, and is said once on the console, with the machine
  where it is another. A Claude terminal whose session cannot be read (`hc
  get` fails, said with the first line it wrote to stderr, no
  `sessions/<pid>.json` or one without a session id and folder, a `find` for
  a moved transcript that exits other than 0) gets the provider alone. That,
  a failed `hc label` and a git that cannot tell whether the folder is a
  linked worktree (the worktree is then the one the session made, if any,
  and git is asked again) are each said once on the console, and again when
  they fail after a time that worked. It writes only the labels whose value
  changed, with `usage.at`, and reads nothing else: no credential file, no
  `~/.claude.json`; nothing of a transcript leaves the bar but numbers, the
  model and the branch. The transcript's format is Claude Code's own and may
  change with any release: `mise run herdr-usage-check` (below) says whether
  the fields still are where the bar looks.

  For Codex the bar needs Linux, Python 3 and the Codex CLI on each
  machine running a Codex terminal. At the same polling intervals it
  checks the foreground process and its children for an open rollout
  under `/proc`. If the app server runs separately, the bar matches the
  terminal title against the latest names in `session_index.jsonl`.
  Duplicate names leave the session unknown. With no title match the
  bar can use an explicit `codex resume <uuid>`. It checks the rollout
  filename and metadata and never picks a session by working directory.
  Without a unique match it shows only account limits. Python reads the rollout
  on that machine and resumes after the last complete line. It skips
  records larger than 2 MiB. The model
  comes from `turn_context`, the context from `last_token_usage.total_tokens`
  and `model_context_window` in a `token_count` event. The bar counts
  compactions and recognises the worktree that `mise run worktree-new`
  reports in tool output.

  For account limits the bar starts `codex app-server --listen stdio://`
  once per refresh on each machine with a Codex terminal. It asks for
  `account/rateLimits/read` and closes the server. Each bar uses the
  window length, percent used and reset time Codex reports. A rollout
  supplies a newer reading between refreshes or when the app server
  is unavailable. The bar uses the event's timestamp for that reading.
- **`mise run herdr-usage-check` is for your machine, after a Claude Code
  update.** With a Claude Code session open it takes the newest session
  whose process still runs, its transcript and a run of `claude -p
  /usage` as the bar runs it, reads them with the status bar's own
  parsers (it imports `mods/status-bar/main.js`), and prints `pass`,
  `FAIL` or `not seen` (a field only some sessions have, such as a
  compaction's, or extra usage's amounts while it is off) for each field
  the status bar reads, and no value: no text, model, folder or number. A
  model the bar's window table does not know fails, and so does a
  compaction the bar's `grep` would miss. A `claude` that cannot start,
  times out (`--timeout`, 60 s) or exits other than 0 without a report is
  one `FAIL` line that says which: `could not start`, `timed out` or its
  exit code. The last ready line of `mise run worktree-new` at the start of
  a line in a tool result passes where the bar reads it, fails where it does
  not, and is not seen without one (a quoted one, such as a `grep` hit, is
  none). A `find` for a moved transcript that exits other than 0 fails the
  transcript, with its exit code and the first line it wrote, and one that
  cannot start fails it saying so. It exits 1 when a field fails, 2 without
  a live session; `--no-usage` leaves the `claude` run out. It needs node.
- **herdr's `run` answers ok for a command it does not know,** so a mod
  that runs a misspelt one fails without a word. `mise run herdr-app-check`
  checks the commands this package's mods and `keys.json` use against the
  ones herdr documents, and the mods they open against the ones that exist;
  run it after changing a mod or a key. It needs python3, a herdr app that
  has started once, since herdr writes the files it reads into
  `~/.config/herdr-app`, and lasso installed (below), since the tab bar's
  Lasso button and the leader open its mod, and herdr-mods' campfire,
  which the pane header opens. The header of
  `tests/herdr-app/check-commands.py` says what it checks in detail; `mise
  run herdr-app-check --test` runs the check's own tests.
- **tmux inside herdr keeps `ctrl-space` as its prefix.** `ctrl-space
  ctrl-space <key>` gives `<key>` to the tmux in the focused terminal as if
  typed after tmux's prefix, so a tmux inside herdr needs no second prefix;
  repeatable keys such as `H` keep working, and a third `ctrl-space` before
  `<key>` cancels. The tmux can run in the terminal itself, on this computer
  or in a space on another machine, or behind an ssh login in it; mosh is
  not reached. Behind ssh the leader runs its own `ssh` with the same login
  options from the terminal's machine, so the host must accept a login
  without a prompt (key or agent). It uses only a tmux client whose ssh
  session came from that ssh's connection: the same source port, and the
  connection's local address (from `ss` on the terminal's machine) or,
  through a NAT that keeps the source port, the address the host sees for
  the leader's own login; when
  more than one client matches, it sends nothing and says so. Not through a
  jump host, a ProxyCommand or another ssh's ControlMaster connection
  (there is no connection of its own to find, and the leader says so).
  Only tmux servers in the user's socket folder (`$TMUX_TMPDIR` or `/tmp`)
  count; it needs tmux 3.4 or newer and Linux (`/proc`) where tmux runs. In
  the personal layout `ctrl-space` goes through focus-history, so a fast
  second `ctrl-space` still reaches the leader; in other layouts it can
  close the leader again. An `Esc` within about 10–30 ms of the first
  `ctrl-space` after a start goes to the terminal, since the leader does not
  have the keyboard yet; a second `Esc` closes the leader.
- **The leader binds Tab, shift-Tab and Esc itself.** herdr's own bindings
  would take Tab and shift-Tab first; the comment above `BOUND_KEYS` in
  `mods/leader/main.js` says how and why. `mise run herdr-leader-test`
  (without mise, `node --test tests/herdr-app/leader.test.mjs` from the
  repo) tests what the leader binds and what Tab, shift-Tab and Esc then
  do, in the leader and on their way to tmux, what focus-history
  records for Tab, its jumplist with the leader's `o` and `i` and the
  mouse's buttons, the leader's `w` (below), `z` and `a`, and that neither
  names a scroll area. It needs node.
  `mise run herdr-file-popup-test` (without mise, `node --test
  tests/herdr-app/file-popup.test.mjs` from the repo) tests the git the
  leader's file popup runs and that the popup names no scroll area. It
  needs node.
- **The leader's `o` and `i` walk a jumplist of tabs.** focus-history
  keeps the tabs the focus was in, the last 50, each with the pane last
  focused in it, in shared `focus.jumps`. `o` goes back one tab and `i`
  forward, onto that pane, or onto the pane the tab shows when that pane is
  gone; they repeat like `h` and mix in one repeat. Going to a tab by any
  other way after going back drops the tabs ahead. A closed tab is skipped
  and dropped; a tab on another machine whose layout is not ready (loading
  or unavailable) is skipped and kept (a step saved before steps named
  their machine goes by its tab id's `<machine>/` prefix). focus-history
  goes there itself, space, tab and pane in that order. Going back or
  forward adds no step, and what a jump passes on its way (the target
  space's shown tab, and the target tab's shown pane when it goes on to
  another, for 1.5 s) is no visit, for the leader's `Tab` neither; the pane
  it lands on becomes `Tab`'s current pane. All `o` and `i` of one leader are
  one move for `Tab`: its history stays as it was while that leader is open,
  and once the leader closed the pane the focus ended on becomes its current
  pane and the one the first of them left its previous; the panes passed or
  landed on in between never enter it, a pane the focus went to otherwise
  while that leader was open (its `h`, a click) neither, and when the focus
  ends where they started the history stays as it was. `o` in each of two
  leaders is two moves. The mouse's buttons, which open no leader, are a move
  each, also while a leader is open: the `o` and `i` before them are their
  move at once. The jumplist moves onto the tab
  a jump goes to only once the focus is there within the jump's 1.5 s. herdr
  runs a mod's commands after its turn and says itself, in its own toast,
  when it refuses one; focus-history sees only that the focus did not come.
  `o` or `i` again while a jump is under way (for its 1.5 s, until it
  arrives) goes on from the tab that jump goes to, so a fast `o o` goes two
  tabs back and `o i` back to the tab they started from. Within such a run's
  1.5 s the focus on the tab of any of its jumps puts the jumplist there at
  once and adds no step; a later one of them moves it again, and when the
  last does not arrive the jumplist stays where the last tab reached put it.
  When the last jump goes to a tab an earlier one went to, the run lasts its
  whole 1.5 s, and a tab visited in that time adds no step. A jump that has
  not arrived after the 1.5 s, with none before it reached, leaves the
  jumplist where it was, the tabs ahead included, and the next visit, that
  tab's too, counts from the tab the jump started from. A pick from the
  recent spaces (below) works the same: it becomes a step only once the focus
  is there. A jump whose commands throw (`run` throws at once for arguments
  herdr's command list rejects) says so in a notice naming the tab and space
  it was going to, and leaves the jumplist as it was, a jump still under way
  from before it going on; an error in focus-history's own code before that
  gives a `Focus history: … failed` notice. Like `Tab`, the jumplist records
  neither the board nor a focused layout terminal block. From either, as
  `Tab` goes to the pane just left, `o` goes to the tab left for it and `i`
  to the tab after that, adding no step; a jump from the board shows the
  tab's content first. With no tab back or ahead a notice says so, or, when
  the only tabs that way are on a machine whose layout is not ready, that the
  tab on that machine is not ready yet; in a layout without a focus-history
  block `o`, `i` and `w` say that it is not recording there. In the personal
  layout the mouse's back and forward buttons do what `o` and `i` do,
  wherever they are released in the window (focus-history watches for them;
  `keys.json` binds no mouse button), and a throw there says so in a notice
  as one in a command does. A start of focus-history clears the shared
  `focus.current` and `focus.previous`.
- **The leader's `w` opens the recent spaces popup (`mods/recent-spaces/`).**
  It lists the open spaces, the one visited last first and those never
  visited after them in herdr's space order, with the shown space last,
  marked `current` and its mark dimmed. Each row has its digit (1–9, none
  on the shown space), the space's mark (by the layout's Space marks), its
  name without a leading emoji, muted but on the shown space, and its
  agent mark as the side bar draws them on a folded space's row,
  its folder (under the home folder with `~`, on another
  machine in full) and the tab a pick lands on: the one visited last
  there, its name as the tab bar shows it and its number, or the tab the
  space shows when that one is closed. It opens with the space visited
  last selected, so `Enter` goes back there; `↑`/`↓` or `k`/`j` move, a
  digit or a click picks its row (the shown space's takes none), `Esc`
  closes. A pick goes through focus-history (shared `focus.go`, then
  `focus-history.go`), lands on the pane last focused on that tab and
  counts as a visit. More than 12 rows scroll. The mark, the folder and
  the tab's name are drawn by lines taken word for word from the side bar
  (the marked block `spaces`, there of herdr's spaces and sheet-side mods)
  and the tab bar (`tabs`), which are herdr's,
  Apache-2.0 (`LICENSE` in the popup's folder is herdr's), and by the side
  bar's own `folder` block. `mise run herdr-recent-spaces-test` (without
  mise, `node --test tests/herdr-app/recent-spaces.test.mjs` from the
  repo) tests the popup, that it draws each space's mark, name (its
  colour too) and agent mark as the side bar does (the agent mark as on a
  folded space's row) in either Space marks,
  that the leader holds the same recording block, and its scroll height; the side bar's and tab bar's tests check that each line
  it took from them is still there. It needs node.
- **The board is the lasso mod, from its own repo.** lasso lives in
  [herdr-mods](https://github.com/danielcopper/herdr-mods), whose README
  says what it shows and how it works. It is installed from a checkout by a
  link, not by a package here: `ln -sT ~/Repos/herdr-mods/mods/lasso
  ~/.config/herdr-app/mods/lasso`. Its settings,
  `~/.config/herdr-app/lasso/settings.json`, are this machine's alone and
  outside the dotfiles. In the personal layout the board is a layer of the
  work area, not a tab: a stack in the layout with the shown tab's content
  and a board block whose props say `layer`. The tab bar's Lasso button (a
  click of any mouse button) and the leader's `b` show the board in
  place of the tab's content and send it the board's focus command
  (`lasso.focus`); a second click on the button or `b` brings the tab's
  content back, with the keyboard. The button is highlighted while the board
  shows, and the tab bar then marks no tab as the shown one
  (`mods/tab-bar/`, above). The leader's `Tab` never shows the board:
  focus-history does not record it, so showing the board and bringing the
  tab's content back leave its history as it was, and `Tab` from the board
  brings the tab's content back with the pane just left, the pane under it
  too. The board layer is found by its shape, not by ids. A switch of the
  layer herdr refuses gets herdr's own toast alone, and the command after it
  still runs: `lasso.focus` while the board stays hidden, `pane.focus` on
  the pane under it while the board stays. The notices `Could not show …`
  and `Could not give … the keyboard` come only from a `run` that throws, as
  it does for arguments herdr's command list rejects.
  Without one, the button and `b` show the board's "Board" tab or open one,
  except in the personal layout, where they say the layer is missing. What
  else brings the tab's content back (`Esc`, `Enter` to a session, a click
  outside the board, a focus elsewhere) is the board's own, in herdr-mods'
  README, "Showing the board". `mise run herdr-tab-bar-test` (without mise,
  `node --test tests/herdr-app/tab-bar.test.mjs` from the repo) tests the
  tab bar with its buttons, settings and drags, that it draws its tabs,
  `+`, Files, Changes and window buttons as the base of herdr's sheet-tabs
  does and holds that mod's lines word for word, the scroll height of every
  tab bar it draws, its place in the personal layout, that the mods'
  copies of the layer's blocks and the tab bar's, side bar's, status bar's,
  upstream-watch's and pane header's compare blocks match, and that each line the
  recent spaces popup took from it is still there;
  where a herdr-mods checkout exists (`HERDR_LASSO_DIR`, by default
  `~/Repos/herdr-mods`; a set one must exist), it compares that
  checkout's layer block's code too. It needs node.
- **`upstreams.json` lists what the package took from elsewhere.** One entry
  per original, with its `name`, `kind` and `source`; paths other than
  `from` are relative to `~/.config/herdr-app`. A `herdr-shipped` entry is a
  file herdr ships (`source.path`, such as `mods/tabs/main.js`), with the
  `base` kept of it (herdr's file as it was when copied) and the `files`
  made from it (`mods/recent-spaces/main.js` from both the spaces and the
  tabs mod, through lines of the side bar and the tab bar); `compared_by`
  names the copy that compares itself with herdr's file at its start (the
  tab bar, the side bar, the status bar and the pane header, above). The personal layout's
  base is `layouts/upstream/main.json`, herdr's `layouts/main.json` as last
  compared with it; `cloned_from` in `personal.json` names the version it
  was cloned from. A `herdr-watched` entry is a mod herdr ships that
  nothing here copies whole, watched for fixes the copies may need: its
  folder (`source.path`, such as `mods/sheet-side`) with each of its files
  (`source.files`), the `base` that holds those files as they were last
  compared, `mods/upstream/<mod>` (herdr's sheet-side and sheet-tabs
  mods, which herdr's main layout shows since herdr's redesign of it,
  as it shows sheet-pane, which the pane header copies), and `files` where ours take lines of it (`mods/tab-bar/main.js`
  of sheet-tabs; the side bar, the recent spaces popup, the tab bar and
  the leader of sheet-side). Such a file does not compare the watched mod at its
  start, as a `compared_by` copy compares its herdr file: upstream-watch
  checks the whole mod daily. A `github-release` entry is files taken
  unchanged from a GitHub release (`source.repo` and `source.tag`), each in
  `files` with its `path` here, its path `from` in the repo and the
  `sha256` of that file at the tag.
- **upstream-watch says when an original changes.** At its start and then
  once a day while the window is seen (every 15 min it looks whether a day
  has passed since its last check; the mod's localStorage keeps that time,
  so a reload after a save is no new check), it asks `gh api
  repos/<repo>/releases/latest` for each release's newest tag, under your
  `gh` login, and compares herdr's file of each `herdr-shipped` entry
  without `compared_by` with its base, with the copies' compare block and in
  their words, and each file of a `herdr-watched` entry with the one in its
  base. A newer tag is one notice (`claude-resume has <tag> (we have
  <tag>)`); herdr's file changed or gone and the base missing are warnings;
  each is said once per version: the localStorage keeps what it said, and
  herdr's file is a new version whenever its text changes. Once herdr's file
  and the base are both there again, a later loss is said again. A watched
  mod's files changed or gone are one notice for the mod (`herdr changed its
  sheet-side mod`), not a warning, as nothing here breaks, unless the
  entry's `files` take lines of it: then it is a warning that names them to
  port the change to. It names the changed files and
  the two folders to diff, and is said again when one of those texts
  changes, and for any change once the files were their bases in between;
  files missing from its base are one warning that names them, said again
  once the base was whole in between. A watched mod one of whose files
  cannot be read says nothing at that check. A read that fails is one line
  on the console. So is a `gh` that cannot start or fails,
  for the whole check; from an hour after a release was asked in vain, the
  first tick that sees the window asks it again, alone, every hour until it
  answers, and the next full check is still due a day after the last. A
  failure is also a warning, until the release answers again: at once where
  asking again will not help (`gh` not logged in, its exit code 4; HTTP 404,
  no such repo or no release; an answer that is no tag), once per such
  failure; else once at the third in a row, whatever each one's text. The
  two keep apart what they said, so a lasting failure that alternates with
  offline ones is not said again at each switch. One
  check runs at a time across the windows; `gh` gets herdr's 30 s timeout,
  and a check whose last question to `gh` is 35 s old is taken for lost, so
  the next copy to look checks. An entry of a kind it does not know is one
  line on the console; an `upstreams.json` it cannot use (missing, no JSON,
  no or an empty `upstreams` list) is a warning at every check, and nothing
  is watched then.
- **To take over an original's change,** from `herdr-app/.config/herdr-app`
  in this repo: for a release, copy each of its `files` from the new tag
  (`gh api -H 'Accept: application/vnd.github.raw'
  'repos/<repo>/contents/<from>?ref=<tag>' > <path>`), set its `tag` and
  each file's `sha256` (`sha256sum <path>`) in `upstreams.json` and run
  `mise run herdr-upstream-watch-test`. For herdr's main layout, `diff
  layouts/upstream/main.json ~/.config/herdr-app/layouts/main.json` shows
  herdr's change: make it in `layouts/personal.json`, copy herdr's file
  over `layouts/upstream/main.json`, set `cloned_from`'s version in
  `personal.json` to herdr's and run the test, which fails until
  `personal.json` is the base with our parts alone. A change the personal
  layout leaves out is copied over the base
  all the same, `cloned_from` stays, and `personalFrom()` learns to leave
  it out. A mod's copy is ported as the
  tab bar's (above). For a watched mod, `diff -r mods/upstream/<mod>
  ~/.config/herdr-app/mods/<mod>` shows herdr's change (herdr writes files
  there that it does not ship, such as `jsconfig.json`): make what the
  copies need of it in them, port it to the lines its `files` take (for
  sheet-tabs as the tab bar says, above), and copy herdr's files over the
  base. A file
  new to herdr's folder is compared only once `source.files` lists it and
  the base holds it; one herdr dropped leaves the list and the base. `mise
  run herdr-upstream-watch-test` (without mise, `node --test
  tests/herdr-app/upstream-watch.test.mjs` from the repo) tests
  that every file of ours `upstreams.json` names (each `base` and `files`
  entry) is in the package, that each release's file has its `sha256`, that
  the layout's base is there and parses, that the personal layout is that
  base with our parts alone (`personalFrom()`), that every node its options
  set is in it once, that no node inside its rounded sheet has a radius,
  border, focus border, shadow or corners of its own, nor its panes a
  radius or shadow; all but corners would turn the sheet's corners off, and
  herdr ignores corners there, that each watched mod's base holds the files
  its entry lists and `mods/upstream/` nothing else, that the
  copies compare the files the list gives them, that this README states no
  release's tag, the personal layout's block for upstream-watch, and the
  mod's checks with a stand-in for `gh`. It needs node.
- **herdr writes `layouts/personal.json` itself.** `layout.set` saves the
  whole tree, in herdr's key order, through the link into this repo, so such
  a change shows up in `git diff`; clicks (sizes, shown or hidden, the child a
  stack shows, such as the board layer) stay in herdr's `layouts/.state/`,
  so the board still shows after a restart if it showed before.

## tmux agent sidebar

The agent overview in tmux is [tmux-agent-sidebar](https://github.com/hiroppy/tmux-agent-sidebar),
and it has three parts. Stow brings none of them:

1. **The tmux plugin**, declared in `tmux.conf` and installed by TPM: `prefix + I`.
2. **Its binary**, which the plugin's install wizard fetches. The wizard pops up
   on the first tmux start after the plugin landed. Headless:
   `~/.config/tmux/plugins/tmux-agent-sidebar/install-wizard.sh download-binary`.
3. **The Claude Code plugin** `tmux-agent-sidebar@hiroppy`, whose hooks report each
   Claude pane's state to the sidebar. Without it the sidebar is up but lists no
   agents. It is declared in the reference `claude/dot-claude/settings.json`
   (`extraKnownMarketplaces.hiroppy`, `enabledPlugins`), so a fresh machine gets
   it through the seeded live file. A machine whose live `~/.claude/settings.json`
   predates it registers it once:

   ```bash
   claude plugin marketplace add hiroppy/tmux-agent-sidebar
   claude plugin install tmux-agent-sidebar@hiroppy
   ```

   Running Claude sessions pick the hooks up only after a restart. The plugin's
   `hook.sh` finds the binary only in its own cache dir (empty for a GitHub
   source), in a hard-coded `~/.tmux/plugins` or on `PATH`, so the `tmux`
   package stows a wrapper `~/.local/bin/tmux-agent-sidebar` that execs the TPM
   copy under `~/.config/tmux/plugins`.

## preview-serve

`~/.local/bin/preview-serve` (`bash` package) shows a directory of pages or
images on this machine's home-network address, so a browser on another device
opens them:

- `preview-serve <dir>` starts `python3 -m http.server` in the background on
  the address and the first free port of the host's preview range, and prints
  the link and the PID. It refuses a directory holding a `.git` or a symlink
  that leads outside it, since the server hands out everything below.
- `preview-serve --stop <pid>` ends a server it started.
- `preview-serve --addr` prints the address and port for a dev server to bind
  to, and starts nothing.

The range comes from `/etc/preview-ports` (`<first>-<last>`). On the
Minisforum the homelab playbook writes that file from the variable that opens
the range in the host firewall; without it the script falls back to the
playbook's range and says so. The script's header has the details.

`~/.local/bin/image-page <out-dir> <image>[::caption] ...` writes a page to
serve this way: it copies PNG, JPEG, GIF or WebP images into `<out-dir>` and
lays them out in an `index.html` side by side as they fit, at their real
size, each CSS pixel `--density` image pixels (2.625 for an Android render
drawn at that density). Its header lists the options and what it refuses.

## Local knowledge

`~/Knowledge/wiki/` holds reference pages, `archive/` historical material and `workspace/<repo>/`
working files such as issue briefs and repo profiles. The optional personal profile is `profile.md`.
On WSL these are local files. No server, clone or account is required. Fresh installations can start
with an empty directory.

For an existing laptop, finish running sessions and pause any old sync for `~/Memory` first.
Pulling dotfiles updates the tools and leaves notes alone.

```bash
mise run dotfiles-pull agents claude codex opencode mise
mise run knowledge-migrate
mise run knowledge-migrate --apply
```

The preview reports counts. The move keeps the original in `~/.Memory.before-knowledge`.
Check the new wiki indexes and repo profiles. `mise run knowledge-migrate --undo` restores
the original and keeps the new tree at `~/.Knowledge.after-migration`. Neither command uploads
anything. The audit skill only reports discrepancies.

Older local settings survive the pull. For a fresh start check `autoMemoryEnabled: false` in
`~/.claude/settings.json` and `memories = false` under `[features]` in `~/.codex/config.toml`.
The migration also retires a legacy `~/.claude/memory` link to `~/Memory/global`.

On synced machines wait for the central migration **before pulling these dotfiles**. Sync the
clone first, then pull and run the same preview and apply commands. They only switch links there.
A clone includes all areas and working files. Server 0.6.0 still indexes `workspace/`. Upgrade the
server before moving data. The new server excludes the workspace from all tools.

## memex sync

`~/Knowledge` is a symlink into `~/memex`, a git clone of the memex repository
that the `memex` package keeps in sync. The `steamdeck` and `debian` classes
stow it, for the Steam Deck and the Debian server: the scripts
`~/.local/bin/memex-sync` and `~/.local/bin/memex-watch` and the user units
`memex-sync.service`, `memex-sync.timer` and `memex-watch.service`. A sync run
commits whatever changed in the clone, rebases onto `origin/main` and pushes.
The timer starts one every 2 minutes, which also brings in what other devices
pushed; `memex-watch.service` watches the clone with `inotifywait` and starts
one 30 seconds after the last change, ignoring `.git/` and `.obsidian/`. What
a run does offline, in a rebase conflict, when origin refuses a fetch or a
push, when git refuses the commit, or when a git operation was left
unfinished in the clone is described at the top of the script, together
with how to resolve a conflict by hand. Its output is in `journalctl --user -u memex-sync`, the watcher's in
`journalctl --user -u memex-watch`.

The sync's commit subjects, conflict branches and notifications name the
machine (`deck: …`, `conflict/deck-<date>`, `memex-sync (Deck): …`); the
script's header says where the name comes from.

`install-dotfiles.sh` links `~/Knowledge` to `memex/daniel` for both
classes once the clone has migrated. An old `memory/` directory blocks the link.
With no clone there is only a notice. When `~/Knowledge` already exists and is not that link, a directory with
notes of its own say, the run leaves it as it is and, once everything else is
done, ends with exit 1 and says why: move what it holds into the clone,
remove it and run the script again. The script enables neither unit, because
on a fresh machine the clone does not exist yet; each host's section below
does.

Each clone pushes as `memex-bot`, the Forgejo user that every memex writer
shares, each machine with a token or key of its own, instead of the owner's
account: Forgejo credits a push to whoever pushes it, and the sync's pushes
would otherwise fill the owner's activity (the full reason is in the homelab
repo, ADR-0006, amendment "Schreiben über ein Bot-Konto"). The bot and its
write access to the repository come from the one-time recipe in the homelab
repo (README of the Forgejo role, section "memex-Bot"); where each machine
keeps its token is in its own section below. Each clone's commits get a
machine address in the clone's config only; `user.name` and commit signing
stay as they are. A missing, wrong or revoked token shows up as a fetch that
origin refuses: the run exits 1 and, with the ntfy files below in place, sends
a `memex-sync (<Machine>): fetch refused` notification.

Each of the failures that need a hand can also send an ntfy notification,
repeated daily while it lasts (see the script's header). Two files outside
this repo switch notifications on; without them the script only logs:

- `~/.config/memex/ntfy_url` — the full topic URL
- `~/.config/memex/ntfy_token` — an access token, sent as a Bearer header

The sync's push goes through the global git hooks like any other push, so the
pre-push hook scans it with gitleaks. Its commit skips them with
`--no-verify`. The message is made of file paths, which the commit-msg hook's
AI-attribution guard can take for an attribution
(`daniel/wiki/ai/what claude made.md`, say) and would then refuse on every
run; the pre-commit hook only guards `main`, which `~/memex` may commit on
anyway, being listed in `git/.githooks/commit-on-main-allowed`.

A machine with a clone writes to memex only through it. The memex MCP server
can write too, but Claude Code on such a machine does not use its write tools,
because both paths change the same files. When the server creates a note with
`create`, it adds the note's line to its topic index (`_index.md`), a file
Claude Code can also edit in the clone. The clone gets the server's commit only with
its next fetch. If Claude Code has changed the same lines in the meantime, the
sync's rebase fails and one side lands on a conflict branch. Searching and
reading through the server stay. The rule is a hand step on each machine with
a clone, the Deck and the Debian server: it goes into that machine's live
`~/.claude/settings.json`, not into the reference copy here, which every host
shares, while a machine using MCP alone writes through the server. It goes
under `permissions.deny`:

```json
"mcp__memex__create",
"mcp__memex__append",
"mcp__memex__edit",
"mcp__memex__delete"
```

The decision and its reasons are in the homelab repo, ADR-0006, amendment
"Anbindung von Open WebUI und Schreibweg mit Klon".

`systemctl --user enable` links each unit by its full path in this repo. When
a pull moves a unit file to another package, relink the package it moved to
and enable the units again, which replaces those links, here for the `memex`
package. Not `reenable`: its disable step also removes the stowed link to the
unit file.

```bash
mise run dotfiles-pull claude agents opencode memex
systemctl --user daemon-reload
systemctl --user enable memex-sync.timer memex-watch.service
```

### On the Steam Deck

The Deck's token comes from the homelab recipe, which stores it in the
keyring. Git's libsecret helper keeps one entry per host and user, as
`credential.useHttpPath` is unset, so the bot's token is a second entry next
to the owner's: a remote that names its user in the URL gets that user's
entry, one without a user may get either. Once the token is stored, switch the
clone's remote to the bot (only the user part of the URL changes), give its
commits the Deck's machine address, link `~/Knowledge` and enable both units:

```bash
git -C ~/memex remote set-url origin \
  "$(git -C ~/memex remote get-url origin \
    | sed 's#//daniel@#//memex-bot@#')"
git -C ~/memex config user.email deck@memex.invalid
cd ~/dotfiles && ./install-dotfiles.sh steamdeck
systemctl --user enable --now memex-sync.timer memex-watch.service
```

### On the Debian server

The server runs both units without a desktop and without a login, in the user
manager that lingering starts at boot. The homelab repo's Ansible playbook
enables lingering for the Minisforum; on another server:
`sudo loginctl enable-linger "$USER"`. The watcher runs there too, as Claude
Code sessions on the server write notes into the clone: it pushes them 30
seconds after the last write, not at the next timer run, which keeps the
window for a conflict with another machine's writes as short as on the Deck.

The clone fetches and pushes over HTTPS as the bot, with its token in
`~/.git-credentials`, which git's store helper reads ("Forgejo" under "Debian
server" above). Its commits are signed like every commit on the server, so
the signing key from "Commit signing" there has to exist first; without it,
git refuses every sync commit. Before ssh-keygen reads that key file, it asks
the agent at `SSH_AUTH_SOCK` for the key; `memex-sync.service` names the
repo's agent, which answers ("ssh-agent" there).

With the token in `~/.git-credentials`, the clone, its machine address (the
host name here), the link, the two units, the ntfy files and the rule against
the MCP write tools are:

```bash
git clone https://memex-bot@git.kueppermann.com/daniel/memex.git ~/memex
git -C ~/memex config user.email "$(hostname -s)@memex.invalid"
cd ~/dotfiles && ./install-dotfiles.sh debian
systemctl --user enable --now memex-sync.timer memex-watch.service
mkdir -p ~/.config/memex
nvim ~/.config/memex/ntfy_url ~/.config/memex/ntfy_token
nvim ~/.claude/settings.json    # the four mcp__memex__ entries above, under permissions.deny
```

### Tests

`tests/memex-sync/` holds the tests of both scripts. That directory is not a
stow package, so nothing of it lands in `$HOME`. `mise run memex-sync-test`
runs the scenarios against `memex/.local/bin/memex-sync` and
`memex-watch`, each on a throwaway bare origin with the script's own unit
`PATH`; the watcher's wait is cut to 3 seconds and a stand-in `systemctl`
records the starts. Name scenarios to run only those (`scenarios.sh --list`
prints their names), and set `VERBOSE=1` to see every run's output.
`mise run memex-sync-test --mutants` breaks each guard of both scripts in
turn and fails unless its scenario catches it. Both need git, python3, curl,
flock, setsid, pgrep and inotifywait, and stay on localhost: ntfy and the
refusing origins are small python servers there.
Without mise, run `tests/memex-sync/scenarios.sh` and
`python3 tests/memex-sync/mutants.py` from the repo.

## load-report

`mise run load-report [seconds]` measures for 30 seconds, or the seconds
given, what loads this machine, and prints three views of that time: how
busy the CPUs were and how long some task waited for one; the processes by
CPU time; and the processes that started meanwhile, grouped under the
already running process they descend from, with the CPU time they had used
when last seen. The last view shows what a process list hides: a cheap
command started a hundred times, such as a hook that runs on every tool
call. `--top N` sets the rows per table (10).

It reads `/proc` only, so it runs on Linux. The script's header,
`tests/load-report/load-report.py`, says what the polling misses, what a
name in brackets means and why names carry no arguments. `mise run
load-report --test` runs its tests, one of them against the real `/proc`.

## Tests

Eleven runners are described beside what they check: `mise run
memex-sync-test` under "memex sync", in its "Tests" part, `mise run
load-report --test` under "load-report", and `mise run
herdr-app-check`, `mise run herdr-tab-bar-test`, `mise run
herdr-side-bar-test`, `mise run herdr-pane-header-test`, `mise run
herdr-status-bar-test`, `mise run
herdr-leader-test`, `mise run herdr-file-popup-test`, `mise run
herdr-recent-spaces-test` and `mise run herdr-upstream-watch-test` under
"herdr app".

`mise run install-dotfiles-test` (without mise,
`tests/install-dotfiles/memory-link.sh`, `shared-dirs.sh`, `forgejo-cli.sh` and
`knowledge.py`) checks the `memex` package and the `~/Knowledge` link that
`install-dotfiles.sh` makes, the directories that must be real ("Install /
update" above), fj's mise entry on debian, and that `install-dotfiles.sh`
and `dotfiles-relink` drop the link the former `forgejo-cli` package left
("fj"), in throwaway homes. Run the migration cases alone with
`mise run install-dotfiles-test knowledge_migration`. The suite needs stow, git, tar and Python 3.9+.

`mise run shell-test` (without mise, `tests/bash/startup.sh`,
`tests/bash/preview-serve.sh`, `tests/bash/image-page.sh`,
`tests/bash/agent-env.sh`, `tests/bash/worktree-new.sh`,
`tests/bash/pr-wait.sh`, `tests/bash/task-checkout.sh`,
`tests/bash/forgejo-api.sh` and `tests/bash/ownership.sh`)
checks the startup of an interactive bash: the
greeter, the TMUX variables a herdr terminal unsets and, on wsl-arch, how a
shell finds or starts the keyring daemon, and the one line it prints on
stderr when the lock stays busy or the start fails. Stand-ins take the place
of tmux, fastfetch and gnome-keyring-daemon, and flock and mkdir run through
logging wrappers around the real tools, so no tmux server is asked and no
real keyring daemon starts. It also checks how
`preview-serve` picks its port, refuses a directory, waits for its server and
stops it, with stand-ins for ip, ss and python3, so no real port is taken,
how `image-page` reads each format's pixel size, sizes and captions the
images and refuses a directory it did not fill itself, and which secrets
`agent-env` and the harness functions of `.bashrc` hand a stand-in harness,
from a throwaway `~/.bashrc.secrets` of dummy values, and that `bash -x`
shows none of them. It checks where `worktree-new` and the `WorktreeCreate`
hook put a worktree and the mise ceiling they write in `.worktrees/`, and
that they refuse to write it through a symlink or over a file git tracks,
in a scratch repository with a stand-in mise. In such a repository, with
stand-ins for gh and az, it checks when `pr-wait` ends and with which line
and exit code, and that `worktree-done` refuses a PR not merged, a branch
with commits the PR lacks, a PR head it cannot fetch and a worktree with
changes, closes out a branch behind the PR's head, fetching that head from
a scratch origin by its SHA where the repository lacks it, and otherwise
removes the worktree, its branch and empty directories and archives the
issue's working files. In a repo that lands branches by fast-forward
(`git config worktree-done.landing fast-forward`) it checks that
`worktree-done` closes out a branch the origin's default branch holds and
refuses one it does not, on a GitHub origin too and without asking for a
pull request, that the same setting in the user's git config does not
count, and that without that config an origin on neither platform is
refused through pr-state. With a throwaway fj login file and stand-ins for
curl and fj that log their arguments, it checks that `forgejo-api` sends the
token to the host and path it should, taken from `-H` or the repo's remote,
that the token shows in no argument of the commands it runs through PATH
and in no output and goes over https only (http only to a loopback host),
that it names `fj -H <host> auth add-key` without a login, `auth logout`
before it for a login it cannot use, and the status and the API's message
on an HTTP error, and that it has fj refresh an expired OAuth login and
never writes the file itself. In scratch repositories, with stand-ins for gh
and `forgejo-api` (the real `forgejo-api` for a missing login and a
timeout), it checks which verdict `/setup-repo`'s `ownership.sh` gives an
origin on GitHub or on a Forgejo of the own-remotes file, that `forgejo-api`
gets the origin's host, and that a missing login, an error, a timeout or an
answer without the flags gives no verdict.
It checks that the mise tasks reading this repo
take the checkout they are called from, as "Install / update" says, and
that `dotfiles-pull` and `dotfiles-relink` keep `~/dotfiles`.
Each file's header lists its cases, `--list` prints their names, and naming
cases runs only those. It needs git, jq, timeout, flock, setsid, python3 and
nvim.

`mise run skill-trigger-test` (without mise, `python3 -I
tests/skill-triggers/run.py`) checks that the skills under
`agents/dot-agents/skills` that Claude may start on its own, those without
`disable-model-invocation: true`, start on the prompts in
`tests/skill-triggers/cases.toml` and stay quiet on the ones meant for
another skill; the header of `cases.toml` says what a case holds and what
the file must cover. Each case is one headless `claude -p` run, read for the
Skill tool calls it makes. The runs are model calls on your claude.ai login
or API key, so run it by hand after a skill description changes, not per
commit and never beside another heavy run; it prints each run's cost and the
total, the CLI's list-price estimate. A case whose runs did not pass only
because they ended in errors (a timeout, an API error) is listed apart and
counts as no result: with no failed case, such errors end the run with exit
2 rather than 0. Run `--check` first: it validates the cases and the
isolation without a model call. Name cases to run only those, and pass
`--runs 3` to judge a description, since a skill does not fire the same way
every time. Each run starts under bwrap with a throwaway home that
holds a copy of the skills and nothing else of yours; the header of `run.py`
says how it is isolated and authenticated and lists the options.
`mise run skill-trigger-test --test` (without mise, `python3 -I
tests/skill-triggers/run-test.py`) runs the runner's own tests, which make no
model call. It needs python3 (3.11 or later), bwrap and claude.

`mise run claude-hooks-test` (without mise, `python3` on each
`claude/dot-claude/hooks/test_*.py`) runs the tests that stand beside the
Claude Code hooks, one file after the other, and ends by naming the files
that failed. Name files to run only those, as in `mise run
claude-hooks-test test_block_pr_merge.py`. What a file checks is in its
header. The `WorktreeCreate` hook's tests are not among them: they run under
`shell-test`. It needs python3 (3.12 or later), git and, for
`test_when_mentioned.py`, jq.

## Memory protection on the Steam Deck

The Deck has 14 GB of RAM for the desktop, Steam, the browser and several
Claude sessions with their test runs. `host-steamdeck` stows three user units
that share it out:

- `claude.slice` — every session the `claude` function in `.bashrc.local`
  starts runs in it. It has half the CPU weight of the rest, and above its
  `MemoryHigh` it is throttled instead of crowding out the desktop.
- `session.slice.d/memory-low.conf` (Plasma, KWin) and
  `app.slice.d/memory-low.conf` (browser, Steam, terminal) — memory below their
  `MemoryLow` is swapped out only once nothing unprotected is left.

`stow-packages.sh` makes both `.d` directories under
`~/.config/systemd/user/` real directories before it stows `host-steamdeck`.
Stow would otherwise link the whole directory instead of the file in it, and
the systemd user manager does not read a drop-in directory that is a symlink:
the unit then shows `DropInPaths=` empty and its `MemoryLow` stays 0, with no
error. A changed `MemoryLow` reaches a running slice only through
`systemctl --user set-property --runtime <slice> MemoryLow=<value>`;
`daemon-reload` loads the new value but leaves the cgroup's `memory.low`
untouched.

The `claude` function also sets `VITEST_MAX_WORKERS` and
`PYTEST_XDIST_AUTO_NUM_WORKERS` to 4, so a test run in a session takes half the
threads, and about half the memory, it would take with one worker per thread.
That applies to sessions started from a new shell.

A `MemoryLow` protects only as far as every ancestor cgroup carries one too:
the kernel caps a cgroup's protection at its parent's. The three ancestors are
system units, so their share is set once with root rather than stowed:

```bash
sudo systemctl set-property user.slice MemoryLow=4G
sudo systemctl set-property user-1000.slice MemoryLow=4G
sudo systemctl set-property user@1000.service MemoryLow=4G
```

4G is the sum of the two user drop-ins; raise all three together when either
grows. `set-property` applies the value at once and writes it under
`/etc/systemd/system.control/`. That survives a reboot but not an OS update:
SteamOS removes what was changed in `/etc` at every update, except the paths
its keep list names (`/usr/lib/rauc/atomic-update-keep.conf`; a backup goes to
`/var/lib/steamos-atomupd/etc_backup`). A drop-in in
`/etc/atomic-update.conf.d/` adds paths to the keep list; `deck-desktop.conf`
adds the three files that hold these values, written once with root:

```bash
printf '%s\n' '/etc/systemd/system.control/*.d/50-MemoryLow.conf' \
  | sudo tee /etc/atomic-update.conf.d/deck-desktop.conf
```

To check that the protection holds, after an OS update too, read `memory.low`
of `/sys/fs/cgroup/user.slice` and of each cgroup below it down to `app.slice`.

## The VRAM booster on the Steam Deck

SteamOS 3.9 ships `dmemcg-booster` (a system and a user service) and
`plasma-foreground-booster` (a user service). Together they protect the video
memory of the program in front: `dmem.low` is set to the whole VRAM on
`user.slice` and on every cgroup down to that program's. On the desktop, with
more programs asking for video memory than the Deck's 1 GiB holds, that stalls
whatever draws: a program's render thread spends its time in the kernel,
looking for a buffer to evict and working out every cgroup's protection for
each one (`dmem_cgroup_calculate_protection`, `__ttm_bo_lru_cursor_next` and
`ttm_bo_evict_cb` in a kernel profile). A browser lags, a screenshot tool is
slow to start, and restarting the program changes nothing.

All three services are masked on this Deck, and the protection already set is
cleared once; a reboot clears it too:

```bash
systemctl --user mask --now plasma-foreground-booster.service dmemcg-booster-user.service
sudo systemctl mask --now dmemcg-booster-system.service
echo "$(cut -d' ' -f1 /sys/fs/cgroup/dmem.capacity) 0" | sudo tee /sys/fs/cgroup/user.slice/dmem.low
```

Masking `plasma-foreground-booster` alone is not enough: the system service
sets `user.slice` again, and the values written further down stay. The two
user masks are links in `~/.config/systemd/user/` and survive an OS update;
the system mask lives in `/etc`, where SteamOS's own keep list keeps it
(`/etc/systemd/system/*.service`). The price is that a game in Gaming Mode no
longer gets its video memory before the rest. To check:
`cat /sys/fs/cgroup/user.slice/dmem.low` ends in ` 0`, and
`systemctl is-enabled dmemcg-booster-system.service` says `masked`.

## Recovery

- **Pre-stow conflict backups** are created at `~/.dotfiles-pre-stow.<timestamp>/` whenever `install-dotfiles.sh` finds existing `$HOME` files that would clash with the stow run.
- **Pre-stow snapshot of the WSL machine**: branch `archive/wsl-2026-04-24` on origin.
- **Pre-yadm per-machine history**: tags `archive/pre-yadm/{main,arch,wsl,steamdeck,windows}`.
- **Retired yadm repo** (the predecessor layout, shared this same origin): archived locally at `~/.local/share/yadm.retired-2026-08-30`. It owned `~/.bashrc` and `~/.gitconfig` until 2026-08-30; its `alt` step deleted stow symlinks on every yadm invocation, so it is not to be reinstated.

Pull a single file from an archive tag:

```bash
git show archive/pre-yadm/windows:Microsoft.PowerShell_profile.ps1 \
  > ~/Documents/PowerShell/Microsoft.PowerShell_profile.ps1
```
