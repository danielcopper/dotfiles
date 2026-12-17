#!/usr/bin/env bash
# Tests for mise/.config/mise/tasks/worktree-new and
# claude/dot-claude/hooks/worktree_create.sh, which create a worktree at
# <repo>/.worktrees/<name>, and for mise/.config/mise/tasks/worktree-ceiling,
# which both run first to write <repo>/.worktrees/.miserc.toml, whose
# ceiling_paths keeps mise from reading the main checkout's config inside it.
# Each case runs in a clean environment (env -i) whose HOME is a directory of
# the test, on a scratch repository "repo" with one commit. A stand-in mise on
# PATH logs its working directory and arguments to $ROOT/mise.log; it fails
# `trust` when $ROOT/mise.trust-fails exists, fails `tasks ls --local --json`
# when $ROOT/mise.tasks-fail exists and prints $ROOT/mise.tasks.json for it
# otherwise (default: one local task "setup") and, on
# `run setup`, logs the content of the ceiling file two levels up as seen at
# that moment.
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
#   w5  a repo with mise.toml: mise trusts, lists the local tasks and runs
#       the setup task from inside the worktree; the ceiling file is in place
#       by then
#   w6  mise trust fails: exit 1, a stderr line naming the worktree and the
#       steps to finish by hand, no ready line, no setup run
#   w7  the local tasks hold none named exactly "setup", only names and
#       descriptions with the word in them: no setup run, the ready line
#   w8  listing the local tasks fails: the same as w6, with the line saying
#       mise could not list the tasks
#   w9  local main has origin/main as upstream, first level with it, then
#       behind it: the task fetches, the worktree starts at origin's tip, the
#       ready line names base origin/main, local main stays where it was, the
#       new branch has no upstream, no warning
#   w10 local main ahead of origin/main, then diverged from it: base main;
#       diverged adds one stderr line saying so, ahead none
#   w11 the remote is gone, then an ssh remote whose ssh fails with a
#       CR-terminated cause before git's own error: each time one stderr line
#       saying the fetch failed and why (ssh's cause, without the CR), base
#       main
#   w12 the fetch prunes origin/main: one stderr line saying the comparison
#       failed, base main
#   c1  the ceiling task by hand, without an argument from a subdirectory of
#       the main checkout, and with a sibling worktree as argument: the ceiling
#       file in the main checkout's .worktrees/, nothing on stdout
#   h1  the WorktreeCreate hook with name feat/y: its last stdout line is
#       <repo>/.worktrees/feat/y, the worktree is there on branch feat/y, the
#       ceiling file is written
#   h2  the hook with a name without "/", agent-1: <repo>/.worktrees/agent-1
#       on branch agent-1, the ceiling file is written
#   r1  <repo>/.worktrees is a symlink to a directory outside the repo: the
#       ceiling task, the task and the hook (names feat/z and agent-1) each
#       exit 1 with one stderr line naming it and the next step, write nothing
#       through it and add no worktree
#   r2  the same where <repo>/.worktrees/.miserc.toml is a symlink to a file
#       outside the repo: that file is left as it was
#   r3  the same where git tracks <repo>/.worktrees/.miserc.toml: the file
#       keeps its committed content
#   r4  the same where git tracks another path under <repo>/.worktrees, a
#       symlink feat to a directory outside: no ceiling file, nothing outside
# usage: worktree-new.sh [case ...]
#        worktree-new.sh --list
# Prints "PASS <case>" or "FAIL <case>: <check>" per case; exits 1 when any
# case failed. Needs git, jq, timeout and python3 (3.11 or later).
set -uo pipefail

CASES=(w1_main_checkout w2_ceiling_rewritten w3_from_other_worktrees w4_toml_escaping w5_ceiling_before_setup
  w6_trust_failure_visible w7_setup_only_local_exact w8_task_listing_failure_visible
  w9_behind_starts_from_upstream w10_ahead_or_diverged_stays_local w11_fetch_failure_visible
  w12_comparison_failure_visible c1_ceiling_by_hand h1_hook_type_slug h2_hook_flat_name
  r1_symlinked_dir_refused r2_symlinked_file_refused r3_tracked_file_refused r4_tracked_dir_refused)
if [ "${1:-}" = --list ]; then
  printf '%s\n' "${CASES[@]}"
  exit 0
fi

HERE=$(dirname "$(readlink -f "$0")")
REPO_DIR=$(readlink -f "$HERE/../..")
TASK=$REPO_DIR/mise/.config/mise/tasks/worktree-new
CEILING_TASK=$REPO_DIR/mise/.config/mise/tasks/worktree-ceiling
HOOK=$REPO_DIR/claude/dot-claude/hooks/worktree_create.sh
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
  trust) [ ! -e "$ROOT/mise.trust-fails" ] || { echo "mise ERROR trust refused" >&2; exit 1; } ;;
  "tasks ls --local --json")
    [ ! -e "$ROOT/mise.tasks-fail" ] || { echo "mise ERROR could not load the tasks" >&2; exit 1; }
    cat "$ROOT/mise.tasks.json" 2>/dev/null || echo '[{"name": "setup"}]' ;;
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

# commit_in <repo> <message> [commit option...]: a commit with the test's identity.
commit_in() { git_clean -C "$1" -c user.name=t -c user.email=t@example.invalid commit -q "${@:3}" -m "$2"; }

# new_repo <dir>: a repository on main with one commit.
new_repo() {
  mkdir -p "$1"
  git_clean -C "$1" init -q -b main && commit_in "$1" init --allow-empty
}

# run_script <script> <cwd> [arg...]: a task script as mise runs it, from HOME
# with the caller's directory in MISE_ORIGINAL_CWD; stdout in $OUT, stderr in
# $ROOT/stderr, exit code in $RC.
run_script() {
  local script=$1 cwd=$2
  shift 2
  RC=0
  OUT=$(cd "$HOME" && in_env MISE_ORIGINAL_CWD="$cwd" -- "$BASH_BIN" "$script" "$@" 2>"$ROOT/stderr") || RC=$?
}
task() { run_script "$TASK" "$@"; }                 # task <cwd> <args...>
ceiling_task() { run_script "$CEILING_TASK" "$@"; } # ceiling_task <cwd> [arg]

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

# with_mise_toml: the repo has a committed mise.toml.
with_mise_toml() {
  printf '[env]\nFROM_PARENT = "1"\n' >"$ROOT/repo/mise.toml"
  git_clean -C "$ROOT/repo" add mise.toml
  commit_in "$ROOT/repo" mise
}

w5_ceiling_before_setup() {
  local repo=$ROOT/repo
  with_mise_toml
  task "$repo" feat x
  check "exit 0 (got $RC; stderr: $(err))" eq "$RC" 0
  local wt=$repo/.worktrees/feat/x
  check "trust, tasks, setup from the worktree (log: $(mise_log))" eq "$(grep -v '^ceiling' "$ROOT/mise.log")" \
    "$(printf '%s\n' "$wt: trust" "$wt: tasks ls --local --json" "$wt: run setup")"
  check "ceiling in place at setup (log: $(mise_log))" grep -qxF -- "ceiling at setup: $(expected_ceiling "$repo")" \
    "$ROOT/mise.log"
}

w6_trust_failure_visible() {
  local wt=$ROOT/repo/.worktrees/feat/x
  with_mise_toml
  : >"$ROOT/mise.trust-fails"
  task "$ROOT/repo" feat x
  check "exit 1 (got $RC)" eq "$RC" 1
  check "the worktree is there" test -f "$wt/.git"
  check "says what failed and how to finish (got: $(err))" grep -qxF \
    "worktree-new: mise trust failed in $wt, which is created; finish by hand: env -C $wt mise trust, then env -C $wt mise run setup where the repo has that task" "$ROOT/stderr"
  check "no ready line (got: $OUT)" eq "$(grep -c 'worktree ready' <<<"$OUT")" 0
  check "no setup run (log: $(mise_log))" eq "$(grep -c 'run setup' "$ROOT/mise.log")" 0
}

w8_task_listing_failure_visible() {
  local wt=$ROOT/repo/.worktrees/feat/x
  with_mise_toml
  : >"$ROOT/mise.tasks-fail"
  task "$ROOT/repo" feat x
  check "exit 1 (got $RC)" eq "$RC" 1
  check "the worktree is there" test -f "$wt/.git"
  check "says what failed and how to finish (got: $(err))" grep -qxF \
    "worktree-new: mise could not list the tasks in $wt, which is created; finish by hand: env -C $wt mise trust, then env -C $wt mise run setup where the repo has that task" "$ROOT/stderr"
  check "no ready line (got: $OUT)" eq "$(grep -c 'worktree ready' <<<"$OUT")" 0
  check "no setup run (log: $(mise_log))" eq "$(grep -c 'run setup' "$ROOT/mise.log")" 0
}

w7_setup_only_local_exact() {
  with_mise_toml
  printf '%s\n' '[{"name": "setup-deps", "description": "setup"}, {"name": "lint", "description": "run setup checks"}]' \
    >"$ROOT/mise.tasks.json"
  task "$ROOT/repo" feat x
  check "exit 0 (got $RC; stderr: $(err))" eq "$RC" 0
  check "no setup run (log: $(mise_log))" eq "$(grep -c 'run setup' "$ROOT/mise.log")" 0
  check "ready line (got: $OUT)" grep -qF "✓ worktree ready: $ROOT/repo/.worktrees/feat/x" <<<"$OUT"
}

with_origin() {
  git_clean init -q --bare -b main "$ROOT/origin.git"
  git_clean -C "$ROOT/repo" remote add origin "$ROOT/origin.git"
  git_clean -C "$ROOT/repo" push -q -u origin main 2>/dev/null
  git_clean clone -q "$ROOT/origin.git" "$ROOT/other"
}

# push_from_other <message>: one more commit on origin's main.
push_from_other() {
  commit_in "$ROOT/other" "$1" --allow-empty
  git_clean -C "$ROOT/other" push -q origin main 2>/dev/null
}

w9_behind_starts_from_upstream() {
  local repo=$ROOT/repo
  with_origin
  task "$repo" feat level
  check "level: exit 0 (got $RC; stderr: $(err))" eq "$RC" 0
  check "level: base origin/main (got: $OUT)" grep -qF "(branch feat/level, base origin/main)" <<<"$OUT"
  push_from_other ahead
  local tip local_main
  tip=$(git_clean -C "$ROOT/other" rev-parse HEAD)
  local_main=$(git_clean -C "$repo" rev-parse main)
  task "$repo" feat x
  check "exit 0 (got $RC; stderr: $(err))" eq "$RC" 0
  check "starts at origin's tip" eq "$(git_clean -C "$repo/.worktrees/feat/x" rev-parse HEAD)" "$tip"
  check "ready line names the base (got: $OUT)" grep -qF "(branch feat/x, base origin/main)" <<<"$OUT"
  check "local main unchanged" eq "$(git_clean -C "$repo" rev-parse main)" "$local_main"
  check "no upstream on the new branch" eq "$(git_clean -C "$repo" config branch.feat/x.merge)" ""
  check "no warning (got: $(err))" eq "$(grep -c '^worktree-new:' "$ROOT/stderr")" 0
}

w10_ahead_or_diverged_stays_local() {
  local repo=$ROOT/repo
  with_origin
  commit_in "$repo" local --allow-empty
  task "$repo" feat ahead
  check "ahead: exit 0 (got $RC; stderr: $(err))" eq "$RC" 0
  check "ahead: at local main" eq "$(git_clean -C "$repo/.worktrees/feat/ahead" rev-parse HEAD)" \
    "$(git_clean -C "$repo" rev-parse main)"
  check "ahead: base main (got: $OUT)" grep -qF "(branch feat/ahead, base main)" <<<"$OUT"
  check "ahead: no warning (got: $(err))" eq "$(grep -c '^worktree-new:' "$ROOT/stderr")" 0
  push_from_other remote
  task "$repo" feat diverged
  check "diverged: exit 0 (got $RC; stderr: $(err))" eq "$RC" 0
  check "diverged: at local main" eq "$(git_clean -C "$repo/.worktrees/feat/diverged" rev-parse HEAD)" \
    "$(git_clean -C "$repo" rev-parse main)"
  check "diverged: base main (got: $OUT)" grep -qF "(branch feat/diverged, base main)" <<<"$OUT"
  check "diverged: one line saying so (got: $(err))" eq "$(grep -c '^worktree-new:' "$ROOT/stderr")/$(grep -cxF \
    "worktree-new: main and origin/main have diverged; starting from the local main" "$ROOT/stderr")" 1/1
}

w11_fetch_failure_visible() {
  local repo=$ROOT/repo
  with_origin
  rm -rf "$ROOT/origin.git"
  task "$repo" feat x
  check "exit 0 (got $RC; stderr: $(err))" eq "$RC" 0
  check "base main (got: $OUT)" grep -qF "(branch feat/x, base main)" <<<"$OUT"
  check "one line saying so and why (got: $(err))" eq "$(grep -c '^worktree-new:' "$ROOT/stderr")/$(grep -cE \
    "^worktree-new: could not fetch origin \(.*origin\.git.*\); starting from the local main, which may be behind origin/main$" \
    "$ROOT/stderr")" 1/1
  printf '#!%s\nprintf "ssh: Could not resolve hostname nowhere\\r\\n" >&2\nexit 255\n' "$BASH_BIN" >"$ROOT/bin/ssh"
  chmod +x "$ROOT/bin/ssh"
  git_clean -C "$repo" remote set-url origin nowhere:repo.git
  task "$repo" feat ssh
  rm -f "$ROOT/bin/ssh"
  check "ssh: exit 0 (got $RC; stderr: $(err))" eq "$RC" 0
  check "ssh: one line with ssh's cause (got: $(err | cat -A))" eq "$(grep -c '^worktree-new:' "$ROOT/stderr")/$(grep -cxF \
    "worktree-new: could not fetch origin (ssh: Could not resolve hostname nowhere); starting from the local main, which may be behind origin/main" \
    "$ROOT/stderr")" 1/1
}

w12_comparison_failure_visible() {
  local repo=$ROOT/repo
  with_origin
  git_clean -C "$repo" config fetch.prune true
  git_clean -C "$ROOT/origin.git" update-ref -d refs/heads/main
  task "$repo" feat x
  check "exit 0 (got $RC; stderr: $(err))" eq "$RC" 0
  check "base main (got: $OUT)" grep -qF "(branch feat/x, base main)" <<<"$OUT"
  check "one line saying so (got: $(err))" eq "$(grep -c '^worktree-new:' "$ROOT/stderr")/$(grep -cE \
    "^worktree-new: could not compare main with origin/main \(.+\); starting from the local main$" "$ROOT/stderr")" 1/1
}

c1_ceiling_by_hand() {
  local repo=$ROOT/repo
  mkdir "$repo/sub"
  ceiling_task "$repo/sub"
  check "from a subdirectory: exit 0 (got $RC; stderr: $(err))" eq "$RC" 0
  check "from a subdirectory: nothing on stdout (got: $OUT)" eq "$OUT" ""
  check "from a subdirectory: ceiling file (got: $(ceiling "$repo"))" eq "$(ceiling "$repo")" "$(expected_ceiling "$repo")"
  rm -f "$repo/.worktrees/.miserc.toml"
  git_clean -C "$repo" worktree add -q -b fix/old "$ROOT/repo.worktrees/fix/old"
  ceiling_task "$HOME" "$ROOT/repo.worktrees/fix/old"
  check "from a sibling: exit 0 (got $RC; stderr: $(err))" eq "$RC" 0
  check "from a sibling: nothing on stdout (got: $OUT)" eq "$OUT" ""
  check "from a sibling: ceiling file (got: $(ceiling "$repo"))" eq "$(ceiling "$repo")" "$(expected_ceiling "$repo")"
  check "from a sibling: none beside it" test ! -e "$ROOT/repo.worktrees/fix/old/.worktrees"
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

# expect_refused <text>: the ceiling task, the task (feat x) and the hook
# (feat/z, agent-1) each exit 1 with one stderr line that holds <text>, and
# add no worktree.
expect_refused() {
  local repo=$ROOT/repo who
  for who in ceiling task hook-type-slug hook-flat; do
    case $who in
      ceiling) ceiling_task "$repo" ;;
      task) task "$repo" feat x ;;
      hook-type-slug) hook feat/z "$repo" ;;
      hook-flat) hook agent-1 "$repo" ;;
    esac
    check "$who: exit 1 (got $RC; stdout: $OUT)" eq "$RC" 1
    check "$who: one stderr line naming it (got: $(err))" eq "$(grep -c '' "$ROOT/stderr")/$(grep -cF -- "$1" "$ROOT/stderr")" 1/1
    check "$who: no worktree added" eq "$(git_clean -C "$repo" worktree list --porcelain | grep -c '^worktree ')" 1
  done
}

r1_symlinked_dir_refused() {
  mkdir "$ROOT/outside"
  ln -s "$ROOT/outside" "$ROOT/repo/.worktrees"
  expect_refused "worktree-ceiling: no worktree created: $ROOT/repo/.worktrees is a symlink; remove the link"
  check "nothing written outside (got: $(entries "$ROOT/outside"))" eq "$(entries "$ROOT/outside")" ""
}

r2_symlinked_file_refused() {
  mkdir "$ROOT/repo/.worktrees"
  printf 'outside\n' >"$ROOT/outside.toml"
  ln -s "$ROOT/outside.toml" "$ROOT/repo/.worktrees/.miserc.toml"
  expect_refused "worktree-ceiling: no worktree created: $ROOT/repo/.worktrees/.miserc.toml is a symlink; remove the link"
  check "the file outside unchanged" eq "$(cat "$ROOT/outside.toml")" outside
  check "still the link" test -L "$ROOT/repo/.worktrees/.miserc.toml"
}

r3_tracked_file_refused() {
  local repo=$ROOT/repo
  mkdir "$repo/.worktrees"
  printf 'committed = true\n' >"$repo/.worktrees/.miserc.toml"
  git_clean -C "$repo" add -f .worktrees/.miserc.toml
  commit_in "$repo" tracked
  expect_refused "worktree-ceiling: no worktree created: $repo/.worktrees/.miserc.toml is tracked by git; take it out"
  check "the file keeps its content" eq "$(cat "$repo/.worktrees/.miserc.toml")" "committed = true"
}

r4_tracked_dir_refused() {
  local repo=$ROOT/repo
  mkdir "$ROOT/outside" "$repo/.worktrees"
  ln -s "$ROOT/outside" "$repo/.worktrees/feat"
  git_clean -C "$repo" add -f .worktrees/feat
  commit_in "$repo" tracked
  expect_refused "worktree-ceiling: no worktree created: $repo/.worktrees is tracked by git; take it out"
  check "no ceiling file" test ! -e "$repo/.worktrees/.miserc.toml"
  check "nothing written outside (got: $(entries "$ROOT/outside"))" eq "$(entries "$ROOT/outside")" ""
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
  ln -s "$CEILING_TASK" "$HOME/.config/mise/tasks/worktree-ceiling"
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
