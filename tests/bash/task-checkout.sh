#!/usr/bin/env bash
# Tests which dotfiles checkout the global mise tasks that read the repo use:
# the git checkout they are called from (mise's MISE_ORIGINAL_CWD, else the
# working directory) when it holds stow-packages.sh, else ~/dotfiles;
# DOTFILES_DIR wins over both. claude-hooks-test stands in for all of them: it
# runs claude/dot-claude/hooks/test_mark.py of the checkout it picked, which
# prints that checkout's name. Each case runs in a clean environment (env -i)
# whose HOME is a directory of the test, holding ~/dotfiles ("home") and two
# scratch repositories, "wt" with stow-packages.sh and "other" without.
#   t1  MISE_ORIGINAL_CWD a subdirectory of wt, run from HOME: wt
#   t2  no MISE_ORIGINAL_CWD, run from a subdirectory of wt: wt
#   t3  called from other: home
#   t4  called from a directory outside any repository: home
#   t5  DOTFILES_DIR names home, called from wt: home
#   t6  every task that reads DOTFILES_DIR follows the checkout, except
#       dotfiles-relink and dotfiles-pull, which act on ~/dotfiles
set -uo pipefail

REPO=$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)
TASKS=$REPO/mise/.config/mise/tasks
CASES=(t1 t2 t3 t4 t5 t6)

if [ "${1:-}" = --list ]; then
  printf '%s\n' "${CASES[@]}"
  exit 0
fi

ROOT=$(mktemp -d "${TMPDIR:-/tmp}/task-checkout.XXXXXX")
trap 'rm -rf "$ROOT"' EXIT
HOME=$ROOT/home-dir

fail() {
  echo "FAIL $CASE: $*"
  FAILED=1
}

checkout() {
  mkdir -p "$1/claude/dot-claude/hooks" "$1/sub" &&
    printf 'print("%s")\n' "$2" >"$1/claude/dot-claude/hooks/test_mark.py" &&
    git -C "$1" init -q
}

# run_task <dir> [VAR=value...]: claude-hooks-test from <dir>; prints what it picked.
run_task() {
  local dir=$1
  shift
  (cd "$dir" && env -i PATH="$PATH" HOME="$HOME" "$@" "$TASKS/claude-hooks-test" 2>&1) | sed -n 's/^\(home\|wt\|other\)$/\1/p'
}

expect() {
  local got
  got=$(run_task "$@")
  [ "$got" = "$WANT" ] || fail "want $WANT, got '${got}'"
}

t1() { WANT=wt expect "$HOME" MISE_ORIGINAL_CWD="$ROOT/wt/sub"; }
t2() { WANT=wt expect "$ROOT/wt/sub"; }
t3() { WANT=home expect "$ROOT/other/sub"; }
t4() { WANT=home expect "$ROOT/plain"; }
t5() { WANT=home expect "$ROOT/wt" DOTFILES_DIR="$HOME/dotfiles"; }

t6() {
  local task name
  for task in "$TASKS"/*; do
    name=${task##*/}
    grep -q DOTFILES_DIR "$task" || continue
    case $name in
      dotfiles-relink | dotfiles-pull)
        grep -qF "dotfiles=\"\${DOTFILES_DIR:-\$HOME/dotfiles}\"" "$task" || fail "$name no longer acts on ~/dotfiles" ;;
      *)
        grep -qF "dotfiles=\"\${DOTFILES_DIR:-\$top}\"" "$task" || fail "$name does not follow the checkout" ;;
    esac
  done
}

failures=0
all=("${CASES[@]}")
[ $# -gt 0 ] && all=("$@")
for CASE in "${all[@]}"; do
  FAILED=0
  find "$ROOT" -mindepth 1 -maxdepth 1 -exec rm -rf {} +
  mkdir -p "$ROOT/plain"
  if ! declare -F "$CASE" >/dev/null; then
    fail "no such case"
  elif ! { checkout "$HOME/dotfiles" home && touch "$HOME/dotfiles/stow-packages.sh" &&
    checkout "$ROOT/wt" wt && touch "$ROOT/wt/stow-packages.sh" && checkout "$ROOT/other" other; }; then
    fail "could not create the scratch checkouts"
  else
    "$CASE"
  fi
  if [ "$FAILED" = 0 ]; then echo "PASS $CASE"; else failures=$((failures + 1)); fi
done
[ "$failures" = 0 ]
