#!/usr/bin/env bash
# Tests for mise/.config/mise/tasks/worktree-new and
# claude/.claude/hooks/worktree_create.sh, which create a worktree at
# <repo>/.worktrees/<name> and write <repo>/.worktrees/.miserc.toml, whose
# ceiling_paths keeps mise from reading the main checkout's config inside it.
# Each case runs in a clean environment (env -i) whose HOME is a directory of
# the test, on a scratch repository "repo" with one commit. A stand-in mise on
# PATH logs its working directory and arguments to $ROOT/mise.log, lists a
# setup task and, on `run setup`, logs the content of the ceiling file two
# levels up as seen at that moment.
#   w1  from the main checkout: the worktree at <repo>/.worktrees/feat/x on
#       branch feat/x, the ready line names it, the ceiling file holds
#       ceiling_paths = ["<repo>/.worktrees"]; no mise call without a
#       mise.toml
#   w2  a ceiling file with other content is rewritten to that one line, and
#       a second worktree leaves it so
#   w3  from a worktree at the sibling <repo>.worktrees/ and from one under
#       .worktrees/: the new worktree lands in the main checkout's .worktrees/
#   w4  a repo path with a blank, a double quote and a backslash: the ceiling
#       file parses as TOML to that path
#   w5  a repo with mise.toml: mise trusts, lists and runs the setup task
#       from inside the worktree, since mise reads the ceiling file from its
#       working directory and not from a -C target; the ceiling file is in
#       place by then
#   h1  the WorktreeCreate hook with name feat/y: its last stdout line is
#       <repo>/.worktrees/feat/y, the worktree is there on branch feat/y, the
#       ceiling file is written
#   h2  the hook with a name without "/", agent-1: <repo>/.worktrees/agent-1
#       on branch agent-1, the ceiling file is written
#   r1  <repo>/.worktrees is a symlink to a directory outside the repo: the
#       task and the hook (name agent-1) exit 1 with one stderr line naming
#       it, write nothing through it and add no worktree
#   r2  the same where <repo>/.worktrees/.miserc.toml is a symlink to a file
#       outside the repo: that file is left as it was
#   r3  the same where git tracks <repo>/.worktrees/.miserc.toml: the file
#       keeps its committed content
# usage: worktree-new.sh [case ...]
#        worktree-new.sh --list
# Prints "PASS <case>" or "FAIL <case>: <check>" per case; exits 1 when any
# case failed. Needs git, jq, timeout and python3 (3.11 or later).
set -uo pipefail

CASES=(w1_main_checkout w2_ceiling_rewritten w3_from_other_worktrees w4_toml_escaping w5_ceiling_before_setup
  h1_hook_type_slug h2_hook_flat_name r1_symlinked_dir_refused r2_symlinked_file_refused r3_tracked_file_refused)
if [ "${1:-}" = --list ]; then
  printf '%s\n' "${CASES[@]}"
  exit 0
fi

HERE=$(dirname "$(readlink -f "$0")")
REPO_DIR=$(readlink -f "$HERE/../..")
TASK=$REPO_DIR/mise/.config/mise/tasks/worktree-new
HOOK=$REPO_DIR/claude/.claude/hooks/worktree_create.sh
PYTHON=$(command -v python3)
ROOT=$(readlink -f "$(mktemp -d "${TMPDIR:-/tmp}/worktree-new-test.XXXXXX")")
trap 'rm -rf "$ROOT"' EXIT
HOME=$ROOT/home
BASH_BIN=$(command -v bash)
mkdir -p "$ROOT/bin"
for tool in git jq; do ln -s "$(command -v "$tool")" "$ROOT/bin/$tool"; done
cat >"$ROOT/bin/mise" <<EOF
#!$BASH_BIN
printf '%s: %s\n' "\$PWD" "\$*" >>"$ROOT/mise.log"
case "\$*" in
  tasks) echo "setup  Install the dependencies" ;;
  "run setup") printf 'ceiling at setup: %s\n' "\$(cat ../../.miserc.toml 2>/dev/null || echo missing)" >>"$ROOT/mise.log" ;;
esac
EOF
chmod +x "$ROOT/bin/mise"

failures=0
fail() { echo "FAIL $CASE: $*"; FAILED=1; }
check() { # check <description> <command...>
  local what=$1
  shift
  "$@" || fail "$what"
}
eq() { [ "$1" = "$2" ]; }
err() { cat "$ROOT/stderr" 2>/dev/null; }
mise_log() { cat "$ROOT/mise.log" 2>/dev/null; }
branch_of() { git_clean -C "$1" symbolic-ref --short HEAD 2>/dev/null; }
entries() { find "$1" -mindepth 1 -maxdepth 1 -printf '%f\n' | LC_ALL=C sort; }
ceiling() { cat "$1/.worktrees/.miserc.toml" 2>/dev/null; }
expected_ceiling() { printf 'ceiling_paths = ["%s/.worktrees"]' "$1"; }

# in_env [VAR=value ...] -- <command...>: the clean environment of every run.
in_env() {
  local vars=()
  while [ "$1" != -- ]; do
    vars+=("$1")
    shift
  done
  shift
  timeout -k 2 20 env -i PATH="$ROOT/bin:/usr/bin:/bin" HOME="$HOME" GIT_CONFIG_NOSYSTEM=1 \
    GIT_CEILING_DIRECTORIES="$ROOT" "${vars[@]}" "$@"
}
git_clean() { in_env -- git "$@"; }

# new_repo <dir>: a repository on main with one commit.
new_repo() {
  mkdir -p "$1"
  git_clean -C "$1" init -q -b main &&
    git_clean -C "$1" -c user.name=t -c user.email=t@example.invalid commit -q --allow-empty -m init
}

# task <cwd> <args...>: the task run from <cwd>, as mise runs it from HOME
# with the caller's directory in MISE_ORIGINAL_CWD; stdout in $OUT, stderr in
# $ROOT/stderr, exit code in $RC.
task() {
  local cwd=$1
  shift
  RC=0
  OUT=$(cd "$HOME" && in_env MISE_ORIGINAL_CWD="$cwd" -- "$BASH_BIN" "$TASK" "$@" 2>"$ROOT/stderr") || RC=$?
}

# hook <name> <cwd>: the hook with its JSON on stdin; stdout in $OUT.
hook() {
  RC=0
  OUT=$(jq -cn --arg name "$1" --arg cwd "$2" '{name: $name, cwd: $cwd}' |
    in_env -- "$BASH_BIN" "$HOOK" 2>"$ROOT/stderr") || RC=$?
}

w1_main_checkout() {
  local repo=$ROOT/repo
  task "$repo" feat x
  check "exit 0 (got $RC; stderr: $(err))" eq "$RC" 0
  check "worktree at .worktrees/feat/x" test -f "$repo/.worktrees/feat/x/.git"
  check "on branch feat/x (got $(branch_of "$repo/.worktrees/feat/x"))" eq "$(branch_of "$repo/.worktrees/feat/x")" feat/x
  check "ready line names it (got: $OUT)" grep -qF "✓ worktree ready: $repo/.worktrees/feat/x  (branch feat/x, base main)" <<<"$OUT"
  check "ceiling file (got: $(ceiling "$repo"))" eq "$(ceiling "$repo")" "$(expected_ceiling "$repo")"
  check "no temp file left (got: $(entries "$repo/.worktrees" | tr '\n' ' '))" eq "$(entries "$repo/.worktrees")" \
    "$(printf '%s\n' .miserc.toml feat)"
  check "nothing at the sibling place" test ! -e "$ROOT/repo.worktrees"
  check "no mise call (got: $(mise_log))" eq "$(mise_log)" ""
}

w2_ceiling_rewritten() {
  local repo=$ROOT/repo
  mkdir -p "$repo/.worktrees"
  printf '%s\n' 'ceiling_paths = ["/elsewhere"]' 'quiet = true' >"$repo/.worktrees/.miserc.toml"
  task "$repo" feat x
  check "first: exit 0 (got $RC; stderr: $(err))" eq "$RC" 0
  check "first: rewritten (got: $(ceiling "$repo"))" eq "$(ceiling "$repo")" "$(expected_ceiling "$repo")"
  task "$repo" fix y
  check "second: exit 0 (got $RC; stderr: $(err))" eq "$RC" 0
  check "second: unchanged (got: $(ceiling "$repo"))" eq "$(ceiling "$repo")" "$(expected_ceiling "$repo")"
}

w3_from_other_worktrees() {
  local repo=$ROOT/repo
  git_clean -C "$repo" worktree add -q -b fix/old "$ROOT/repo.worktrees/fix/old"
  task "$ROOT/repo.worktrees/fix/old" feat from-sibling
  check "from sibling: exit 0 (got $RC; stderr: $(err))" eq "$RC" 0
  check "from sibling: in the main checkout's .worktrees" test -f "$repo/.worktrees/feat/from-sibling/.git"
  check "from sibling: base is its branch (got: $OUT)" grep -qF "(branch feat/from-sibling, base fix/old)" <<<"$OUT"
  task "$repo/.worktrees/feat/from-sibling" feat from-inner
  check "from inner: exit 0 (got $RC; stderr: $(err))" eq "$RC" 0
  check "from inner: beside it" test -f "$repo/.worktrees/feat/from-inner/.git"
  check "from inner: none nested in it" test ! -e "$repo/.worktrees/feat/from-sibling/.worktrees"
  check "ceiling file (got: $(ceiling "$repo"))" eq "$(ceiling "$repo")" "$(expected_ceiling "$repo")"
}

w4_toml_escaping() {
  local repo=$ROOT/'my "re\po'
  new_repo "$repo"
  task "$repo" feat x
  check "exit 0 (got $RC; stderr: $(err))" eq "$RC" 0
  local parsed
  parsed=$("$PYTHON" -I -c 'import sys, tomllib
with open(sys.argv[1], "rb") as f:
    print(tomllib.load(f)["ceiling_paths"][0])' "$repo/.worktrees/.miserc.toml" 2>&1)
  check "parses to the path (got: $parsed)" eq "$parsed" "$repo/.worktrees"
}

w5_ceiling_before_setup() {
  local repo=$ROOT/repo
  printf '[env]\nFROM_PARENT = "1"\n' >"$repo/mise.toml"
  git_clean -C "$repo" add mise.toml
  git_clean -C "$repo" -c user.name=t -c user.email=t@example.invalid commit -q -m mise
  task "$repo" feat x
  check "exit 0 (got $RC; stderr: $(err))" eq "$RC" 0
  local wt=$repo/.worktrees/feat/x
  check "trust, tasks, setup from the worktree (log: $(mise_log))" eq "$(grep -v '^ceiling' "$ROOT/mise.log")" \
    "$(printf '%s\n' "$wt: trust" "$wt: tasks" "$wt: run setup")"
  check "ceiling in place at setup (log: $(mise_log))" grep -qxF -- "ceiling at setup: $(expected_ceiling "$repo")" \
    "$ROOT/mise.log"
}

h1_hook_type_slug() {
  local repo=$ROOT/repo
  hook feat/y "$repo"
  check "exit 0 (got $RC; stderr: $(err))" eq "$RC" 0
  check "last line is the path (got: $OUT)" eq "$(tail -n 1 <<<"$OUT")" "$repo/.worktrees/feat/y"
  check "worktree there" test -f "$repo/.worktrees/feat/y/.git"
  check "on branch feat/y" eq "$(branch_of "$repo/.worktrees/feat/y")" feat/y
  check "ceiling file (got: $(ceiling "$repo"))" eq "$(ceiling "$repo")" "$(expected_ceiling "$repo")"
}

h2_hook_flat_name() {
  local repo=$ROOT/repo
  hook agent-1 "$repo"
  check "exit 0 (got $RC; stderr: $(err))" eq "$RC" 0
  check "last line is the path (got: $OUT)" eq "$(tail -n 1 <<<"$OUT")" "$repo/.worktrees/agent-1"
  check "worktree there" test -f "$repo/.worktrees/agent-1/.git"
  check "on branch agent-1" eq "$(branch_of "$repo/.worktrees/agent-1")" agent-1
  check "ceiling file (got: $(ceiling "$repo"))" eq "$(ceiling "$repo")" "$(expected_ceiling "$repo")"
}

# expect_refused <text>: the task (feat x) and the hook (agent-1) each exit 1
# with one stderr line that holds <text>, and add no worktree.
expect_refused() {
  local repo=$ROOT/repo who
  for who in task hook; do
    if [ "$who" = task ]; then task "$repo" feat x; else hook agent-1 "$repo"; fi
    check "$who: exit 1 (got $RC; stdout: $OUT)" eq "$RC" 1
    check "$who: one stderr line naming it (got: $(err))" eq "$(grep -c '' "$ROOT/stderr")/$(grep -cF -- "$1" "$ROOT/stderr")" 1/1
    check "$who: no worktree added" eq "$(git_clean -C "$repo" worktree list --porcelain | grep -c '^worktree ')" 1
  done
}

r1_symlinked_dir_refused() {
  mkdir "$ROOT/outside"
  ln -s "$ROOT/outside" "$ROOT/repo/.worktrees"
  expect_refused "$ROOT/repo/.worktrees is a symlink"
  check "nothing written outside (got: $(entries "$ROOT/outside"))" eq "$(entries "$ROOT/outside")" ""
}

r2_symlinked_file_refused() {
  mkdir "$ROOT/repo/.worktrees"
  printf 'outside\n' >"$ROOT/outside.toml"
  ln -s "$ROOT/outside.toml" "$ROOT/repo/.worktrees/.miserc.toml"
  expect_refused "$ROOT/repo/.worktrees/.miserc.toml is a symlink"
  check "the file outside unchanged" eq "$(cat "$ROOT/outside.toml")" outside
  check "still the link" test -L "$ROOT/repo/.worktrees/.miserc.toml"
}

r3_tracked_file_refused() {
  local repo=$ROOT/repo
  mkdir "$repo/.worktrees"
  printf 'committed = true\n' >"$repo/.worktrees/.miserc.toml"
  git_clean -C "$repo" add -f .worktrees/.miserc.toml
  git_clean -C "$repo" -c user.name=t -c user.email=t@example.invalid commit -q -m tracked
  expect_refused "$repo/.worktrees/.miserc.toml is tracked by git"
  check "the file keeps its content" eq "$(cat "$repo/.worktrees/.miserc.toml")" "committed = true"
}

# in_cases <name>: the name is in CASES.
in_cases() {
  local name
  for name in "${CASES[@]}"; do
    [ "$name" = "$1" ] && return 0
  done
  return 1
}

missing=0
for CASE in "${CASES[@]}"; do
  if ! declare -F "$CASE" >/dev/null; then
    echo "FAIL $CASE: listed in CASES, but no such function"
    missing=1
  fi
done
[ "$missing" = 0 ] || exit 1

all=("${CASES[@]}")
[ $# -gt 0 ] && all=("$@")
for CASE in "${all[@]}"; do
  FAILED=0
  find "$ROOT" -mindepth 1 -maxdepth 1 ! -name bin -exec rm -rf {} +
  mkdir -p "$HOME/.config/mise/tasks"
  ln -s "$TASK" "$HOME/.config/mise/tasks/worktree-new"
  if ! in_cases "$CASE"; then
    fail "no such case"
  elif ! new_repo "$ROOT/repo"; then
    fail "could not create the scratch repository"
  else
    "$CASE"
  fi
  if [ "$FAILED" = 0 ]; then echo "PASS $CASE"; else failures=$((failures + 1)); fi
done
[ "$failures" = 0 ]
