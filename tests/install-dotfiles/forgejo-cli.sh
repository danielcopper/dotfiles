#!/usr/bin/env bash
# Tests for fj's setup (README, "fj"): the link the removed forgejo-cli
# package leaves and fj's entry in debian's mise config, each case in a
# throwaway home; f1, f5 and f6 run the installer once.
#   f1  a home holding ~/.config/forgejo-cli as stow folded it, one relative
#       link to the package's former directory, loses that link on
#       install-dotfiles.sh debian
#   f2  such a home loses it on dotfiles-relink with its default packages,
#       the relink dotfiles-pull runs after the pull
#   f5  debian gets fj from mise: the stowed ~/.config/mise/conf.d/debian.toml
#       lists forgejo-cli as a download, and mise install runs
#   f6  the stowed debian.toml names no forgejo backend, in either quoting, and
#       sets min_version 2026.8.9 or later above its first table
#   f7  f6's check rejects a debian.toml with a single-quoted forgejo key
#   f8  f6's check rejects a debian.toml whose min_version sits in [tools]
#   a1  run again from a directory holding a file named
#       f1_folded_forgejo_cli_link_pruned, the suite takes that name for the
#       case f1, not for the installer
# usage: forgejo-cli.sh [installer] [case ...]
#        forgejo-cli.sh --list
#   The installer defaults to the repo's install-dotfiles.sh, the cases to all
#   of them. --list prints the case names; every name in CASES must be a
#   function of this file. The installer argument needs a / in its path
#   (./install-dotfiles.sh for one here), so a case name is never taken for
#   it.
# Prints "PASS <case>" or "FAIL <case>: <check>" per case; exits 1 when any
# case failed. VERBOSE=1 prints every run's output. HOME points into a
# temporary directory for the whole run, and systemctl, mise and gsettings are
# stand-ins that only log their calls, so neither the user manager, mise nor
# the desktop settings are reached. The directory is removed at the end. Needs
# stow and git.
set -uo pipefail

CASES=(f1_folded_forgejo_cli_link_pruned f2_folded_forgejo_cli_link_pruned_on_relink
  f5_fj_from_mise_on_debian f6_no_forgejo_token_to_codeberg_on_debian
  f7_single_quoted_forgejo_key_rejected f8_min_version_in_tools_rejected
  a1_forgejo_cli_case_beside_file)
if [ "${1:-}" = --list ]; then
  printf '%s\n' "${CASES[@]}"
  exit 0
fi

HERE=$(dirname "$(readlink -f "$0")")
SELF=$(readlink -f "$0")
REPO=$(readlink -f "$HERE/../..")
SUT=$REPO/install-dotfiles.sh
if [ $# -gt 0 ] && [[ $1 == */* ]] && [ -f "$1" ]; then
  SUT=$(readlink -f "$1")
  shift
fi
ROOT=$(mktemp -d "${TMPDIR:-/tmp}/forgejo-cli-test.XXXXXX")
trap 'rm -rf "$ROOT"' EXIT
export HOME=$ROOT/home
unset XDG_CONFIG_HOME XDG_DATA_HOME
mkdir -p "$ROOT/bin"
for tool in systemctl mise gsettings; do
  printf '#!/bin/sh\necho "%s $*" >>"%s/calls"\n' "$tool" "$ROOT" >"$ROOT/bin/$tool"
  chmod +x "$ROOT/bin/$tool"
done
PATH=$ROOT/bin:$PATH

failures=0
fail() { echo "FAIL $CASE: $*"; FAILED=1; }
check() { # check <description> <command...>
  local what=$1
  shift
  "$@" || fail "$what"
}
eq() { [ "$1" = "$2" ]; }
nothing_at() { [ ! -e "$1" ] && [ ! -L "$1" ]; }
absent() { # absent <pattern> <file>: no line matches; a grep error fails too
  grep -q -- "$1" "$2"
  [ $? = 1 ]
}
at_least() { [ -n "$1" ] && [ "$(printf '%s\n%s\n' "$1" "$2" | sort -V | head -n1)" = "$2" ]; }

# run_install <class>: output in $OUT, exit in $RC.
run_install() {
  OUT=$("$SUT" "$1" 2>&1)
  RC=$?
  { echo "\$ install-dotfiles.sh $1 -> exit $RC"; printf '%s\n' "$OUT"; } >>"$ROOT/$CASE.transcript"
}

# fold_forgejo_cli: ~/.config/forgejo-cli as stow folded it, a relative link
# to the package's former directory, which must be gone.
fold_forgejo_cli() {
  local former
  former=$(dirname "$SUT")/forgejo-cli/.config/forgejo-cli
  check "the package's former directory is gone" nothing_at "$former"
  mkdir -p "$HOME/.config"
  ln -s "$(realpath -m --relative-to="$HOME/.config" "$former")" "$HOME/.config/forgejo-cli"
}

f1_folded_forgejo_cli_link_pruned() {
  fold_forgejo_cli
  run_install debian
  check "exit 0 (got $RC)" eq "$RC" 0
  check "nothing at ~/.config/forgejo-cli" nothing_at "$HOME/.config/forgejo-cli"
}

f2_folded_forgejo_cli_link_pruned_on_relink() {
  fold_forgejo_cli
  OUT=$(DOTFILES_DIR=$(dirname "$SUT") "$(dirname "$SUT")/mise/.config/mise/tasks/dotfiles-relink" 2>&1)
  RC=$?
  { echo "\$ dotfiles-relink -> exit $RC"; printf '%s\n' "$OUT"; } >>"$ROOT/$CASE.transcript"
  check "exit 0 (got $RC)" eq "$RC" 0
  check "nothing at ~/.config/forgejo-cli" nothing_at "$HOME/.config/forgejo-cli"
}

DEBIAN_TOML=.config/mise/conf.d/debian.toml

f5_fj_from_mise_on_debian() {
  : >"$ROOT/calls"
  run_install debian
  check "exit 0 (got $RC)" eq "$RC" 0
  check "debian.toml in place" test -f "$HOME/$DEBIAN_TOML"
  check "debian.toml linked to the host-debian package" \
    eq "$(readlink -f -- "$HOME/$DEBIAN_TOML")" "$(readlink -f -- "$(dirname "$SUT")/host-debian/$DEBIAN_TOML")"
  check "debian.toml lists forgejo-cli as a download" grep -q '^"http:forgejo-cli" = ' "$HOME/$DEBIAN_TOML"
  check "mise install was run" grep -qx "mise install" "$ROOT/calls"
}

expect_no_forgejo_token() {
  local min
  check "debian.toml names no forgejo backend" absent "[\"']forgejo:" "$1"
  min=$(awk '/^[[:space:]]*\[/ { exit } sub(/^min_version = "/, "") && sub(/"$/, "") { print }' "$1")
  check "debian.toml refuses mise before 2026.8.9 (min_version: ${min:-none})" at_least "$min" 2026.8.9
}

f6_no_forgejo_token_to_codeberg_on_debian() {
  run_install debian
  check "exit 0 (got $RC)" eq "$RC" 0
  check "debian.toml in place" test -f "$HOME/$DEBIAN_TOML"
  expect_no_forgejo_token "$HOME/$DEBIAN_TOML"
}

# expect_rejected <failure> <toml line ...>: f6's check on a file of these
# lines fails with exactly <failure>.
expect_rejected() {
  local want="FAIL $CASE: $1" toml=$ROOT/$CASE.toml out
  shift
  printf '%s\n' "$@" >"$toml"
  out=$(expect_no_forgejo_token "$toml")
  check "f6's check fails with \"$want\" (got: $out)" eq "$out" "$want"
}
f7_single_quoted_forgejo_key_rejected() {
  expect_rejected "debian.toml names no forgejo backend" \
    'min_version = "2026.8.9"' '[tools]' "'forgejo:forgejo-contrib/forgejo-cli' = \"latest\""
}
f8_min_version_in_tools_rejected() {
  expect_rejected "debian.toml refuses mise before 2026.8.9 (min_version: none)" \
    '[tools]' 'min_version = "2026.8.9"' 'neovim = "latest"'
}

# expect_case_beside_file <case> [arg ...]: this suite, run again from a
# directory that holds an empty file named <case>, with the args and then
# <case>, prints only "PASS <case>" and exits 0, so a case name is never taken
# for the file argument. A rerun that took it for the file runs every case,
# this one too: CASE_BESIDE_FILE_RERUN fails that one instead of running the
# suite once more, and the rerun gets 120 s.
expect_case_beside_file() {
  local name=$1 out rc
  shift
  if [ -n "${CASE_BESIDE_FILE_RERUN:-}" ]; then
    fail "run inside a rerun: the rerun took its case name for the file argument"
    return
  fi
  rm -rf "$ROOT/cwd"
  mkdir -p "$ROOT/cwd"
  : >"$ROOT/cwd/$name"
  out=$(cd "$ROOT/cwd" && env -u VERBOSE CASE_BESIDE_FILE_RERUN=1 timeout -k 5 120 "$SELF" "$@" "$name" 2>&1)
  rc=$?
  check "$name beside a file of its name: exit 0 (got $rc)" eq "$rc" 0
  check "$name beside a file of its name: only its PASS line (got: $out)" eq "$out" "PASS $name"
}
a1_forgejo_cli_case_beside_file() { expect_case_beside_file f1_folded_forgejo_cli_link_pruned; }

in_cases() {
  local name
  for name in "${CASES[@]}"; do
    [ "$name" = "$1" ] && return 0
  done
  return 1
}

missing=0
if [ ${#CASES[@]} -eq 0 ]; then
  echo "FAIL: CASES is empty"
  missing=1
fi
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
  rm -rf "$HOME"
  mkdir -p "$HOME"
  if in_cases "$CASE" && declare -F "$CASE" >/dev/null; then
    "$CASE"
  else
    fail "no such case"
  fi
  if [ "$FAILED" = 0 ]; then echo "PASS $CASE"; else failures=$((failures + 1)); fi
  if [ "$FAILED" != 0 ] || [ -n "${VERBOSE:-}" ]; then sed 's/^/    /' "$ROOT/$CASE.transcript" 2>/dev/null; fi
done
[ "$failures" = 0 ]
