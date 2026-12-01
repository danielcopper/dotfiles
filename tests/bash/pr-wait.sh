#!/usr/bin/env bash
# Tests for mise/.config/mise/tasks/pr-wait, which waits until a pull request
# is merged or closed, and mise/.config/mise/tasks/worktree-done, which closes
# out a merged PR's branch; both read the PR's state through the hidden task
# pr-state, and worktree-done archives through the hidden task memory-archive.
# Each case runs in a clean environment (env -i, TZ=UTC) whose HOME is a
# directory of the test, on a scratch repository "repo" with one commit whose
# origin is git@github.com:o/repo.git. Stand-ins for gh and az on PATH log
# their working directory and arguments to $ROOT/gh.log and $ROOT/az.log and
# answer call n from line n of $ROOT/gh.states or $ROOT/az.states (the last
# line once past the end): "<state> [<merge date>|-] [<head commit>]", FAIL,
# which exits 1 with "HTTP 502: Bad Gateway" on stderr, or EMPTY, which gives
# az's list no PR. The head commit defaults to the local branch asked about,
# else a fixed one. gh prints its --jq expression evaluated on the PR; az
# prints the PR as JSON, as az does with -o json and without --query (any
# other output option exits 2): `pr show` the PR, `pr list` it between two
# older abandoned PRs of the branch.
#   p1  states open, open, merged, run from a subdirectory: exit 0, the one
#       stdout line "pr-wait: PR 12 merged", three gh calls from that
#       directory on PR 12 of o/repo
#   p2  states open, closed: exit 2, the line "closed without a merge"
#   p3  always open, --interval 0.2 --timeout 1: exit 3, the line "still open
#       after 1 second", more than one gh call
#   p4  open, then FAIL from the second call on: exit 1 after seven calls,
#       one line naming six failures in a row and gh's message
#   p5  open, five FAILs, open, FAIL, merged: exit 0 after nine calls
#   p6  FAIL on the first call: exit 1 after that call, the line naming it
#   p7  no options, a stand-in clock that sleep moves forward: each sleep is
#       300 seconds; with 302400 per sleep the third check is at 7 days and
#       ends with "still open after 7 days", with 302399 a fourth one runs
#   p8  an Azure DevOps origin: active then completed is exit 0, abandoned is
#       exit 2, az is asked for PR 12; a visualstudio.com origin is Azure
#       DevOps too; no gh call
#   p9  no PR: exit 1 with the usage line; an origin on neither platform:
#       exit 1 with the line naming it, no gh or az call
#   p10 a first check that ends in pr-state's error, each exit 1 with one
#       line naming it: gh's unknown state, merged without a merge date, an
#       unreadable merge date, az failing, az's unknown status
#   p11 bad arguments, each exit 1 with one line naming it and no gh call:
#       --interval 0, --interval x, --timeout 1.5, --timeout without a value,
#       an unknown option, two PRs
#   d1  worktree-done on the merged branch feat/12-x, which holds a commit
#       main lacks (a squash merge), from the main checkout: the worktree,
#       the branch and .worktrees/feat are gone, .worktrees/.miserc.toml
#       stays; brief-12.md, pr-body-12.md and review-12-1-reviewer.md move to
#       ~/Memory/repo/archive/12-x/ with the "Historical" line (merged
#       2026-11-30) after the front matter, or first without one;
#       report-123.md, plan-2026-12.md, repo-profile.md and notes-12.txt stay
#   d2  the PR open, then closed: exit 1, one stderr line naming the state,
#       worktree, branch and files untouched
#   d3  a changed tracked file, then an untracked file in the worktree:
#       exit 1, one stderr line naming the worktree, everything untouched
#   d4  the worktree's absolute path, from inside another worktree of the same
#       type: that worktree and its branch go, the type directory stays
#   d5  worktrees at the sibling repo.worktrees/fix/7-y and fix/8-z: removing
#       7-y keeps fix/ and repo.worktrees/, removing 8-z then removes both;
#       7-y's files go to archive/7-y/
#   d6  the merged branch feat/x, without an issue number: the worktree goes,
#       no archive directory, no archive line
#   d7  the branch main, checked out in the main checkout: exit 1, no gh call
#   d8  an archive file of the same name already there: exit 1, memory-archive's
#       line and the refusal on stderr, everything untouched
#   d9  an Azure DevOps origin: no PR with the source branch is exit 1,
#       pr-state's cause and the refusal on stderr, everything untouched; a
#       completed newest PR closes out as in d1
#   d10 a local commit on the branch after the PR's head: exit 1, one stderr
#       line naming both commits, everything untouched
#   d11 the branch with no worktree checked out on it: the line saying none
#       was removed, the branch deleted, the files archived
#   d12 the archive cannot be written: exit 1, one stderr line naming what
#       failed, what is done and what is left, and the call to run again;
#       that call, once the archive is writable, archives the files
#   d13 absolute paths that are refused, each exit 1 with one stderr line, no
#       gh call, everything untouched: a directory outside any repo, the main
#       checkout of another repo, a worktree with a detached HEAD
# usage: pr-wait.sh [case ...]
#        pr-wait.sh --list
# Prints "PASS <case>" or "FAIL <case>: <check>" per case; exits 1 when any
# case failed. Needs git, jq and timeout.
set -uo pipefail

CASES=(p1_merged p2_closed p3_timeout p4_persistent_error p5_errors_recover p6_first_check_fails p7_defaults
  p8_azure p9_bad_input p10_state_errors p11_argument_errors d1_merged_closed_out d2_unmerged_refused
  d3_dirty_refused d4_by_path_type_dir_kept d5_sibling_worktree d6_no_issue_number d7_main_checkout_refused
  d8_archive_clash_refused d9_azure_branch d10_unpushed_commit_refused d11_no_worktree d12_partial_failure_rerun
  d13_path_refusals)
if [ "${1:-}" = --list ]; then
  printf '%s\n' "${CASES[@]}"
  exit 0
fi

HERE=$(dirname "$(readlink -f "$0")")
REPO_DIR=$(readlink -f "$HERE/../..")
TASKS=$REPO_DIR/mise/.config/mise/tasks
ROOT=$(readlink -f "$(mktemp -d "${TMPDIR:-/tmp}/pr-wait-test.XXXXXX")")
trap 'rm -rf "$ROOT"' EXIT
HOME=$ROOT/home
BASH_BIN=$(command -v bash)
DATE_BIN=$(command -v date)
mkdir -p "$ROOT/bin" "$ROOT/clockbin"
for tool in git jq; do ln -s "$(command -v "$tool")" "$ROOT/bin/$tool"; done
printf '#!%s\n' "$BASH_BIN" >"$ROOT/bin/gh"
cat >>"$ROOT/bin/gh" <<'EOF'
tool=${0##*/}
ROOT=$(dirname "$(dirname "$0")")
printf '%s: %s\n' "$PWD" "$*" >>"$ROOT/$tool.log"
n=$(grep -c '' "$ROOT/$tool.log")
line=$(sed -n "${n}p" "$ROOT/$tool.states")
[ -n "$line" ] || line=$(tail -n 1 "$ROOT/$tool.states")
read -r state at head <<<"$line"
[ "$state" != FAIL ] || { echo "HTTP 502: Bad Gateway" >&2; exit 1; }
[ "${at:-}" != - ] || at=""
if [ "$tool" = gh ]; then
  asked=$3
else
  asked=$(printf '%s\n' "$@" | sed -n '/^--source-branch$/{n;p}')
fi
[ -n "${head:-}" ] || head=$(git rev-parse --verify -q "refs/heads/$asked") ||
  head=1111111111111111111111111111111111111111
if [ "$tool" = gh ]; then
  jq -n --arg s "$state" --arg at "$at" --arg h "$head" \
    '{state: $s, mergedAt: (if $at == "" then null else $at end), headRefOid: $h}' |
    jq -r "$(printf '%s\n' "$@" | sed -n '/^--jq$/{n;p}')"
  exit
fi
case " $* " in
  *" --query "* | *" -o tsv "* | *" --output "*) echo "az stand-in: only -o json without --query" >&2; exit 2 ;;
esac
pr=$(jq -n --arg s "$state" --arg at "$at" --arg h "$head" '{status: $s,
  closedDate: (if $at == "" then null else $at end), creationDate: "2026-11-20T00:00:00Z",
  lastMergeSourceCommit: {commitId: $h}}')
case "$2 $3" in
  "pr show") echo "$pr" ;;
  "pr list")
    if [ "$state" = EMPTY ]; then echo '[]'; exit; fi
    jq -n --argjson pr "$pr" '[
      {status: "abandoned", closedDate: "2026-11-11T00:00:00Z", creationDate: "2026-11-10T00:00:00Z",
        lastMergeSourceCommit: {commitId: "2222222222222222222222222222222222222222"}},
      $pr,
      {status: "abandoned", closedDate: "2026-11-02T00:00:00Z", creationDate: "2026-11-01T00:00:00Z",
        lastMergeSourceCommit: {commitId: "3333333333333333333333333333333333333333"}}]' ;;
esac
EOF
cp "$ROOT/bin/gh" "$ROOT/bin/az"
cat >"$ROOT/clockbin/date" <<EOF
#!$BASH_BIN
if [ "\$*" = +%s ]; then cat "$ROOT/clock"; else exec "$DATE_BIN" "\$@"; fi
EOF
cat >"$ROOT/clockbin/sleep" <<EOF
#!$BASH_BIN
echo "\$*" >>"$ROOT/sleep.log"
echo \$((\$(cat "$ROOT/clock") + \$(cat "$ROOT/sleep.step"))) >"$ROOT/clock"
EOF
chmod +x "$ROOT"/bin/gh "$ROOT"/bin/az "$ROOT"/clockbin/*

failures=0
fail() { echo "FAIL $CASE: $*"; FAILED=1; }
check() { # check <description> <command...>
  local what=$1
  shift
  "$@" || fail "$what"
}
eq() { [ "$1" = "$2" ]; }
err() { cat "$ROOT/stderr" 2>/dev/null; }
calls() { if [ -f "$ROOT/$1.log" ]; then grep -c '' "$ROOT/$1.log"; else echo 0; fi; }
states() { printf '%s\n' "${@:2}" >"$ROOT/$1.states"; } # states <gh|az> <line...>
entries() { find "$1" -mindepth 1 -maxdepth 1 -printf '%f\n' | LC_ALL=C sort; }
lines() { grep -c '' <<<"$1"; }

# in_env [VAR=value ...] -- <command...>: the clean environment of every run.
in_env() {
  local vars=()
  while [ "$1" != -- ]; do
    vars+=("$1")
    shift
  done
  shift
  timeout -k 2 20 env -i PATH="$ROOT/bin:/usr/bin:/bin" HOME="$HOME" TZ=UTC GIT_CONFIG_NOSYSTEM=1 \
    GIT_CEILING_DIRECTORIES="$ROOT" "${vars[@]}" "$@"
}
git_clean() { in_env -- git "$@"; }
commit_in() { git_clean -C "$1" -c user.name=t -c user.email=t@example.invalid commit -q "${@:3}" -m "$2"; }

# run_task <task> <cwd> [arg...]: a task script as mise runs it, from HOME with
# the caller's directory in MISE_ORIGINAL_CWD; stdout in $OUT, stderr in
# $ROOT/stderr, exit code in $RC. $EXTRA_ENV adds variables.
EXTRA_ENV=()
run_task() {
  local task=$1 cwd=$2
  shift 2
  RC=0
  OUT=$(cd "$HOME" && in_env MISE_ORIGINAL_CWD="$cwd" "${EXTRA_ENV[@]}" -- "$BASH_BIN" "$TASKS/$task" "$@" \
    2>"$ROOT/stderr") || RC=$?
}
pr_wait() { run_task pr-wait "$@"; }    # pr_wait <cwd> <args...>
done_task() { run_task worktree-done "$@"; } # done_task <cwd> <args...>

MERGED_AT=2026-11-30T10:00:00Z
HEADER="Historical — working notes for #12, merged 2026-11-30. Not current. What holds now: the issue, the PR body, docs/ and ADRs."

p1_merged() {
  mkdir "$ROOT/repo/sub"
  states gh OPEN OPEN "MERGED $MERGED_AT"
  pr_wait "$ROOT/repo/sub" 12 --interval 0.05
  check "exit 0 (got $RC; stdout: $OUT)" eq "$RC" 0
  check "one line (got: $OUT)" eq "$OUT" "pr-wait: PR 12 merged"
  check "three calls (got $(calls gh))" eq "$(calls gh)" 3
  check "from the subdirectory on PR 12 of o/repo (log: $(cat "$ROOT/gh.log"))" eq \
    "$(grep -cF "$ROOT/repo/sub: pr view 12 -R o/repo --json " "$ROOT/gh.log")" 3
}

p2_closed() {
  states gh OPEN CLOSED
  pr_wait "$ROOT/repo" 12 --interval 0.05
  check "exit 2 (got $RC; stdout: $OUT)" eq "$RC" 2
  check "one line (got: $OUT)" eq "$OUT" "pr-wait: PR 12 closed without a merge"
}

p3_timeout() {
  states gh OPEN
  pr_wait "$ROOT/repo" 12 --interval 0.2 --timeout 1
  check "exit 3 (got $RC; stdout: $OUT)" eq "$RC" 3
  check "one line (got: $OUT)" eq "$OUT" "pr-wait: PR 12 still open after 1 second"
  check "more than one call (got $(calls gh))" test "$(calls gh)" -gt 1
}

p4_persistent_error() {
  states gh OPEN FAIL
  pr_wait "$ROOT/repo" 12 --interval 0.05
  check "exit 1 (got $RC; stdout: $OUT)" eq "$RC" 1
  check "one line naming the failures (got: $OUT)" eq "$(lines "$OUT")/$(grep -c "PR 12: the state check failed 6 times in a row: HTTP 502: Bad Gateway" <<<"$OUT")" 1/1
  check "seven calls (got $(calls gh))" eq "$(calls gh)" 7
}

p5_errors_recover() {
  states gh OPEN FAIL FAIL FAIL FAIL FAIL OPEN FAIL "MERGED $MERGED_AT"
  pr_wait "$ROOT/repo" 12 --interval 0.05
  check "exit 0 (got $RC; stdout: $OUT)" eq "$RC" 0
  check "one line (got: $OUT)" eq "$OUT" "pr-wait: PR 12 merged"
  check "nine calls (got $(calls gh))" eq "$(calls gh)" 9
}

p6_first_check_fails() {
  states gh FAIL
  pr_wait "$ROOT/repo" 12 --interval 0.05
  check "exit 1 (got $RC; stdout: $OUT)" eq "$RC" 1
  check "one line naming it (got: $OUT)" eq "$(lines "$OUT")/$(grep -c "PR 12: the state check failed: HTTP 502: Bad Gateway" <<<"$OUT")" 1/1
  check "one call (got $(calls gh))" eq "$(calls gh)" 1
}

p7_defaults() {
  states gh OPEN
  EXTRA_ENV=(PATH="$ROOT/clockbin:$ROOT/bin:/usr/bin:/bin")
  echo 0 >"$ROOT/clock"
  echo 302400 >"$ROOT/sleep.step"
  pr_wait "$ROOT/repo" 12
  check "at 7 days: exit 3 (got $RC; stdout: $OUT)" eq "$RC" 3
  check "at 7 days: one line (got: $OUT)" eq "$OUT" "pr-wait: PR 12 still open after 7 days"
  check "at 7 days: three calls (got $(calls gh))" eq "$(calls gh)" 3
  check "sleeps of 300 seconds (got: $(cat "$ROOT/sleep.log"))" eq "$(cat "$ROOT/sleep.log")" "$(printf '300\n300')"
  rm -f "$ROOT/gh.log"
  echo 0 >"$ROOT/clock"
  echo 302399 >"$ROOT/sleep.step"
  pr_wait "$ROOT/repo" 12
  check "a second short of it: exit 3 (got $RC)" eq "$RC" 3
  check "a second short of it: four calls (got $(calls gh))" eq "$(calls gh)" 4
  EXTRA_ENV=()
}

p8_azure() {
  git_clean -C "$ROOT/repo" remote set-url origin https://example@dev.azure.com/org/project/_git/repo
  states az active "completed 2026-11-30T10:00:00.1234567+00:00"
  pr_wait "$ROOT/repo" 12 --interval 0.05
  check "completed: exit 0 (got $RC; stdout: $OUT; stderr: $(err))" eq "$RC" 0
  check "completed: one line (got: $OUT)" eq "$OUT" "pr-wait: PR 12 merged"
  check "asks for PR 12 (log: $(cat "$ROOT/az.log"))" eq "$(sort -u "$ROOT/az.log")" \
    "$ROOT/repo: repos pr show --id 12 -o json"
  rm -f "$ROOT/az.log"
  states az abandoned
  pr_wait "$ROOT/repo" 12 --interval 0.05
  check "abandoned: exit 2 (got $RC; stdout: $OUT)" eq "$RC" 2
  check "abandoned: one line (got: $OUT)" eq "$OUT" "pr-wait: PR 12 closed without a merge"
  git_clean -C "$ROOT/repo" remote set-url origin https://org.visualstudio.com/project/_git/repo
  states az "completed 2026-11-30T10:00:00.1234567+00:00"
  pr_wait "$ROOT/repo" 12 --interval 0.05
  check "visualstudio.com: exit 0 (got $RC; stdout: $OUT; stderr: $(err))" eq "$RC" 0
  check "no gh call (got $(calls gh))" eq "$(calls gh)" 0
}

p9_bad_input() {
  states gh "MERGED $MERGED_AT"
  pr_wait "$ROOT/repo" --interval 1
  check "no PR: exit 1 (got $RC)" eq "$RC" 1
  check "no PR: the usage line (got: $OUT)" eq "$OUT" \
    "pr-wait: usage: mise run pr-wait <pr> [--interval <seconds>] [--timeout <seconds>]"
  git_clean -C "$ROOT/repo" remote set-url origin https://git.example.org/o/repo.git
  pr_wait "$ROOT/repo" 12
  check "other origin: exit 1 (got $RC)" eq "$RC" 1
  check "other origin: one line naming it (got: $OUT)" eq "$OUT" \
    "pr-wait: PR 12: the state check failed: pr-state: origin is neither GitHub nor Azure DevOps: https://git.example.org/o/repo.git"
  check "no gh or az call" eq "$(calls gh)/$(calls az)" 0/0
}

# add_worktree <path> <branch>: a worktree on a new branch from main.
add_worktree() {
  mkdir -p "$(dirname "$1")"
  git_clean -C "$ROOT/repo" worktree add -q -b "$2" "$1" main
}

# working_files: the issue's working files and others beside them in
# ~/Memory/repo.
working_files() {
  local memory=$HOME/Memory/repo
  mkdir -p "$memory"
  printf '%s\n' --- "name: brief-12" --- "" "# Brief" "" "Body." >"$memory/brief-12.md"
  printf '%s\n' "Fix the thing." "" "Closes #12" >"$memory/pr-body-12.md"
  printf '%s\n' --- "name: review" --- "# Review" >"$memory/review-12-1-reviewer.md"
  printf '%s\n' "report of 123" >"$memory/report-123.md"
  printf '%s\n' "a dated plan" >"$memory/plan-2026-12.md"
  printf '%s\n' "profile" >"$memory/repo-profile.md"
  printf '%s\n' "not markdown" >"$memory/notes-12.txt"
}

# snapshot: the state worktree-done may change, for comparing before and after.
snapshot() {
  git_clean -C "$ROOT/repo" worktree list --porcelain | grep '^worktree '
  git_clean -C "$ROOT/repo" branch --format='%(refname:short)'
  find "$ROOT/repo/.worktrees" "$HOME/Memory" -printf '%p\n' 2>/dev/null | LC_ALL=C sort
  git_clean -C "$ROOT/repo/.worktrees/feat/12-x" status --porcelain 2>/dev/null
}

# staged_feat: the worktree feat/12-x with a commit of its own and the
# ceiling file, and working files.
staged_feat() {
  local wt=$ROOT/repo/.worktrees/feat/12-x
  mkdir -p "$ROOT/repo/.worktrees"
  printf 'ceiling_paths = ["%s/.worktrees"]\n' "$ROOT/repo" >"$ROOT/repo/.worktrees/.miserc.toml"
  add_worktree "$wt" feat/12-x
  printf 'x\n' >"$wt/tracked"
  git_clean -C "$wt" add tracked
  commit_in "$wt" tracked
  working_files
}

d1_merged_closed_out() {
  local archive=$HOME/Memory/repo/archive/12-x
  staged_feat
  states gh "MERGED $MERGED_AT"
  done_task "$ROOT/repo" feat/12-x
  check "exit 0 (got $RC; stderr: $(err))" eq "$RC" 0
  check "the worktree is gone" test ! -e "$ROOT/repo/.worktrees/feat"
  check "git lists only the main checkout" eq "$(git_clean -C "$ROOT/repo" worktree list --porcelain | grep -c '^worktree ')" 1
  check "the branch is gone" eq "$(git_clean -C "$ROOT/repo" branch --format='%(refname:short)')" main
  check ".worktrees holds the ceiling file only (got: $(entries "$ROOT/repo/.worktrees"))" eq \
    "$(entries "$ROOT/repo/.worktrees")" .miserc.toml
  check "asked gh about the branch (log: $(cat "$ROOT/gh.log"))" grep -qF "$ROOT/repo: pr view feat/12-x -R o/repo --json" \
    "$ROOT/gh.log"
  check "archived the three (got: $(entries "$archive"))" eq "$(entries "$archive")" \
    "$(printf '%s\n' brief-12.md pr-body-12.md review-12-1-reviewer.md)"
  check "brief: the line after the front matter" eq "$(cat "$archive/brief-12.md")" \
    "$(printf '%s\n' --- "name: brief-12" --- "" "$HEADER" "" "# Brief" "" "Body.")"
  check "pr-body: the line first" eq "$(cat "$archive/pr-body-12.md")" \
    "$(printf '%s\n' "$HEADER" "" "Fix the thing." "" "Closes #12")"
  check "review: the line after the front matter" eq "$(cat "$archive/review-12-1-reviewer.md")" \
    "$(printf '%s\n' --- "name: review" --- "" "$HEADER" "" "# Review")"
  check "the others stay (got: $(entries "$HOME/Memory/repo"))" eq "$(entries "$HOME/Memory/repo")" \
    "$(printf '%s\n' archive notes-12.txt plan-2026-12.md repo-profile.md report-123.md)"
  check "says what it did (got: $OUT)" eq "$OUT" "$(printf '%s\n' "removed worktree $ROOT/repo/.worktrees/feat/12-x" \
    "deleted branch feat/12-x" "archived 3 files to ~/Memory/repo/archive/12-x/")"
}

# expect_untouched <stderr text> <snapshot before>: exit 1, one stderr line
# holding the text, nothing changed.
expect_untouched() {
  check "exit 1 (got $RC; stdout: $OUT)" eq "$RC" 1
  check "one stderr line naming it (got: $(err))" eq "$(grep -c '' "$ROOT/stderr")/$(grep -cF -- "$1" "$ROOT/stderr")" 1/1
  check "nothing changed" eq "$(snapshot)" "$2"
}

d2_unmerged_refused() {
  local before
  staged_feat
  before=$(snapshot)
  states gh OPEN
  done_task "$ROOT/repo" feat/12-x
  expect_untouched "worktree-done: the PR for feat/12-x is open, not merged; nothing removed" "$before"
  states gh CLOSED
  done_task "$ROOT/repo" feat/12-x
  expect_untouched "worktree-done: the PR for feat/12-x is closed, not merged; nothing removed" "$before"
}

d3_dirty_refused() {
  local wt=$ROOT/repo/.worktrees/feat/12-x before
  staged_feat
  states gh "MERGED $MERGED_AT"
  printf 'changed\n' >"$wt/tracked"
  before=$(snapshot)
  done_task "$ROOT/repo" feat/12-x
  expect_untouched "worktree-done: $wt has uncommitted or untracked files; commit or remove them" "$before"
  git_clean -C "$wt" checkout -q -- tracked
  printf 'new\n' >"$wt/untracked"
  before=$(snapshot)
  done_task "$ROOT/repo" feat/12-x
  expect_untouched "worktree-done: $wt has uncommitted or untracked files; commit or remove them" "$before"
}

d4_by_path_type_dir_kept() {
  staged_feat
  add_worktree "$ROOT/repo/.worktrees/feat/13-y" feat/13-y
  states gh "MERGED $MERGED_AT"
  done_task "$ROOT/repo/.worktrees/feat/13-y" "$ROOT/repo/.worktrees/feat/12-x"
  check "exit 0 (got $RC; stderr: $(err))" eq "$RC" 0
  check "the other worktree stays alone in feat (got: $(entries "$ROOT/repo/.worktrees/feat"))" eq \
    "$(entries "$ROOT/repo/.worktrees/feat")" 13-y
  check "only feat/12-x deleted (got: $(git_clean -C "$ROOT/repo" branch --format='%(refname:short)' | tr '\n' ' '))" eq \
    "$(git_clean -C "$ROOT/repo" branch --format='%(refname:short)')" "$(printf '%s\n' feat/13-y main)"
  check "asked gh about feat/12-x (log: $(cat "$ROOT/gh.log"))" grep -qF "pr view feat/12-x -R o/repo --json" "$ROOT/gh.log"
}

d5_sibling_worktree() {
  local memory=$HOME/Memory/repo
  add_worktree "$ROOT/repo.worktrees/fix/7-y" fix/7-y
  add_worktree "$ROOT/repo.worktrees/fix/8-z" fix/8-z
  mkdir -p "$memory"
  printf '%s\n' "# Brief 7" >"$memory/brief-7.md"
  states gh "MERGED $MERGED_AT"
  done_task "$ROOT/repo" fix/7-y
  check "7-y: exit 0 (got $RC; stderr: $(err))" eq "$RC" 0
  check "7-y: fix/ keeps 8-z (got: $(entries "$ROOT/repo.worktrees/fix"))" eq "$(entries "$ROOT/repo.worktrees/fix")" 8-z
  done_task "$ROOT/repo" fix/8-z
  check "8-z: exit 0 (got $RC; stderr: $(err))" eq "$RC" 0
  check "repo.worktrees is gone" test ! -e "$ROOT/repo.worktrees"
  check "the branches are gone" eq "$(git_clean -C "$ROOT/repo" branch --format='%(refname:short)')" main
  check "brief-7 archived" eq "$(cat "$memory/archive/7-y/brief-7.md" 2>&1)" \
    "$(printf '%s\n' "${HEADER//#12/#7}" "" "# Brief 7")"
}

d6_no_issue_number() {
  add_worktree "$ROOT/repo/.worktrees/feat/x" feat/x
  working_files
  states gh "MERGED $MERGED_AT"
  done_task "$ROOT/repo" feat/x
  check "exit 0 (got $RC; stderr: $(err))" eq "$RC" 0
  check "the worktree is gone" test ! -e "$ROOT/repo/.worktrees/feat"
  check "no archive" test ! -e "$HOME/Memory/repo/archive"
  check "no archive line (got: $OUT)" eq "$OUT" "$(printf '%s\n' "removed worktree $ROOT/repo/.worktrees/feat/x" \
    "deleted branch feat/x")"
}

d7_main_checkout_refused() {
  states gh "MERGED $MERGED_AT"
  done_task "$ROOT/repo" main
  check "exit 1 (got $RC)" eq "$RC" 1
  check "names the main checkout (got: $(err))" grep -qxF \
    "worktree-done: main is checked out in the main checkout $ROOT/repo; nothing removed" "$ROOT/stderr"
  check "no gh call" eq "$(calls gh)" 0
  check "main is still there" eq "$(git_clean -C "$ROOT/repo" branch --format='%(refname:short)')" main
}

d8_archive_clash_refused() {
  local before
  staged_feat
  mkdir -p "$HOME/Memory/repo/archive/12-x"
  printf 'older\n' >"$HOME/Memory/repo/archive/12-x/pr-body-12.md"
  before=$(snapshot)
  states gh "MERGED $MERGED_AT"
  done_task "$ROOT/repo" feat/12-x
  check "exit 1 (got $RC; stdout: $OUT)" eq "$RC" 1
  check "memory-archive's line and the refusal (got: $(err))" eq "$(err)" "$(printf '%s\n' \
    "memory-archive: $HOME/Memory/repo/archive/12-x/pr-body-12.md already exists; nothing moved" \
    "worktree-done: the archive is not free; nothing removed")"
  check "nothing changed" eq "$(snapshot)" "$before"
  check "the older file is unchanged" eq "$(cat "$HOME/Memory/repo/archive/12-x/pr-body-12.md")" older
}

d9_azure_branch() {
  local before
  git_clean -C "$ROOT/repo" remote set-url origin git@ssh.dev.azure.com:v3/org/project/repo
  staged_feat
  before=$(snapshot)
  states az EMPTY
  done_task "$ROOT/repo" feat/12-x
  check "no PR: exit 1 (got $RC; stdout: $OUT)" eq "$RC" 1
  check "no PR: the cause and the refusal (got: $(err))" eq "$(err)" "$(printf '%s\n' \
    "pr-state: no pull request with source branch feat/12-x" \
    "worktree-done: could not read the state of the PR for feat/12-x; nothing removed")"
  check "no PR: nothing changed" eq "$(snapshot)" "$before"
  rm -f "$ROOT/az.log"
  states az "completed 2026-11-30T10:00:00.1234567+00:00"
  done_task "$ROOT/repo" feat/12-x
  check "exit 0 (got $RC; stderr: $(err))" eq "$RC" 0
  check "the worktree is gone" test ! -e "$ROOT/repo/.worktrees/feat"
  check "the brief archived" grep -qxF "$HEADER" "$HOME/Memory/repo/archive/12-x/brief-12.md"
  check "asked for the branch's PRs (log: $(cat "$ROOT/az.log"))" eq "$(cat "$ROOT/az.log")" \
    "$ROOT/repo: repos pr list --source-branch feat/12-x --status all -o json"
}

p10_state_errors() {
  local expected
  while IFS='|' read -r tool line expected; do
    rm -f "$ROOT/gh.log" "$ROOT/az.log"
    case $tool in
      gh) git_clean -C "$ROOT/repo" remote set-url origin git@github.com:o/repo.git ;;
      az) git_clean -C "$ROOT/repo" remote set-url origin https://dev.azure.com/org/project/_git/repo ;;
    esac
    states "$tool" "$line"
    pr_wait "$ROOT/repo" 12 --interval 0.05
    check "$line: exit 1 (got $RC)" eq "$RC" 1
    check "$line: one line naming it (got: $OUT)" eq "$(lines "$OUT")/$(grep -cF -- "$expected" <<<"$OUT")" 1/1
  done <<'EOF'
gh|WEIRD|PR 12: the state check failed: pr-state: gh pr view 12: unknown state: WEIRD
gh|MERGED|PR 12: the state check failed: pr-state: PR 12 is merged, but without a merge date
gh|MERGED soon|; pr-state: PR 12: unreadable merge date: soon
az|FAIL|PR 12: the state check failed: HTTP 502: Bad Gateway; pr-state: az repos pr show --id 12 failed
az|weird|PR 12: the state check failed: pr-state: az: PR 12: unknown status: weird
EOF
}

p11_argument_errors() {
  local args expected
  states gh "MERGED $MERGED_AT"
  while IFS='|' read -r args expected; do
    read -ra argv <<<"$args"
    pr_wait "$ROOT/repo" "${argv[@]}"
    check "$args: exit 1 (got $RC)" eq "$RC" 1
    check "$args: the line (got: $OUT)" eq "$OUT" "pr-wait: $expected"
  done <<'EOF'
12 --interval 0|--interval wants a positive number of seconds, got 0
12 --interval x|--interval wants a positive number of seconds, got x
12 --timeout 1.5|--timeout wants whole seconds, got 1.5
12 --timeout|--timeout needs a value
12 --wait 5|unknown option: --wait
12 13|one PR only, got 12 and 13
EOF
  check "no gh call (got $(calls gh))" eq "$(calls gh)" 0
}

d10_unpushed_commit_refused() {
  local wt=$ROOT/repo/.worktrees/feat/12-x pushed before
  staged_feat
  pushed=$(git_clean -C "$wt" rev-parse HEAD)
  printf 'later\n' >"$wt/later"
  git_clean -C "$wt" add later
  commit_in "$wt" later
  before=$(snapshot)
  states gh "MERGED $MERGED_AT $pushed"
  done_task "$ROOT/repo" feat/12-x
  local expected
  expected="worktree-done: feat/12-x is at $(git_clean -C "$wt" rev-parse --short=12 HEAD), the PR's head"
  expected+=" is ${pushed:0:12}: commits not in the PR would be lost; nothing removed"
  expect_untouched "$expected" "$before"
}

d11_no_worktree() {
  git_clean -C "$ROOT/repo" branch feat/12-x
  working_files
  states gh "MERGED $MERGED_AT"
  done_task "$ROOT/repo" feat/12-x
  check "exit 0 (got $RC; stderr: $(err))" eq "$RC" 0
  check "says what it did (got: $OUT)" eq "$OUT" "$(printf '%s\n' "no worktree has feat/12-x checked out; none removed" \
    "deleted branch feat/12-x" "archived 3 files to ~/Memory/repo/archive/12-x/")"
  check "the branch is gone" eq "$(git_clean -C "$ROOT/repo" branch --format='%(refname:short)')" main
}

d12_partial_failure_rerun() {
  local wt=$ROOT/repo/.worktrees/feat/12-x
  staged_feat
  mkdir -p "$HOME/Memory/repo/archive"
  chmod 555 "$HOME/Memory/repo/archive"
  states gh "MERGED $MERGED_AT"
  done_task "$ROOT/repo" "$wt"
  chmod 755 "$HOME/Memory/repo/archive"
  check "exit 1 (got $RC; stdout: $OUT)" eq "$RC" 1
  local expected="worktree-done: could not archive 3 working files of #12; done: remove the worktree $wt,"
  expected+=" delete the branch feat/12-x; left: archive 3 working files of #12;"
  expected+=" run \`mise run worktree-done feat/12-x\` again for the rest"
  check "names done, left and the call (got: $(err))" eq \
    "$(grep -c '^worktree-done:' "$ROOT/stderr")/$(grep -cxF "$expected" "$ROOT/stderr")" 1/1
  check "the worktree is gone" test ! -e "$wt"
  check "the branch is gone" eq "$(git_clean -C "$ROOT/repo" branch --format='%(refname:short)')" main
  done_task "$ROOT/repo" feat/12-x
  check "again: exit 0 (got $RC; stderr: $(err))" eq "$RC" 0
  check "again: says what it did (got: $OUT)" eq "$OUT" "$(printf '%s\n' \
    "no worktree has feat/12-x checked out; none removed" "archived 3 files to ~/Memory/repo/archive/12-x/")"
}

d13_path_refusals() {
  local before detached=$ROOT/repo/.worktrees/review/1 path expected
  staged_feat
  mkdir "$ROOT/plain"
  mkdir "$ROOT/other" && git_clean -C "$ROOT/other" init -q -b main && commit_in "$ROOT/other" init --allow-empty
  git_clean -C "$ROOT/repo" worktree add -q --detach "$detached" main
  before=$(snapshot)
  states gh "MERGED $MERGED_AT"
  while IFS='|' read -r path expected; do
    done_task "$ROOT/repo" "$path"
    expect_untouched "$expected" "$before"
  done <<EOF
$ROOT/plain|worktree-done: not a worktree: $ROOT/plain; nothing removed
$ROOT/other|worktree-done: $ROOT/other is not a worktree of $ROOT/repo; nothing removed
$detached|worktree-done: $detached has no branch checked out; nothing removed
EOF
  check "no gh call (got $(calls gh))" eq "$(calls gh)" 0
}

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
  EXTRA_ENV=()
  find "$ROOT" -mindepth 1 -maxdepth 1 ! -name bin ! -name clockbin -exec rm -rf {} +
  mkdir -p "$HOME"
  if ! in_cases "$CASE"; then
    fail "no such case"
  elif ! { mkdir -p "$ROOT/repo" && git_clean -C "$ROOT/repo" init -q -b main && commit_in "$ROOT/repo" init --allow-empty &&
    git_clean -C "$ROOT/repo" remote add origin git@github.com:o/repo.git; }; then
    fail "could not create the scratch repository"
  else
    "$CASE"
  fi
  if [ "$FAILED" = 0 ]; then echo "PASS $CASE"; else failures=$((failures + 1)); fi
done
[ "$failures" = 0 ]
