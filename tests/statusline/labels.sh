#!/usr/bin/env bash
# Tests for the labels claude/.claude/statusline.sh writes in a herdr terminal
# ($HC_TERMINAL_ID set) in place of its line: README, "herdr app", holds the
# label contract. A stand-in hc on PATH answers `hc get` with the labels the
# case gives it and logs every call; no herdr is asked.
#   l1  in herdr: no line, `hc get` then one `hc label` that sets every label
#       the input carries, usage.at last; no value holds the session id
#   l2  nothing changed since the labels hc reports: no `hc label`
#   l3  some values changed: only those are written, a worktree and a limit
#       that are gone are removed with an empty value
#   l4  a worktree the session made, no rate limits yet and no current_usage:
#       the worktree's branch, no limit labels, tokens from the percentage
#   l5  outside herdr: a line, as before, and hc is never asked
#   l6  hc get failing or hanging: every label is written, within 2 s
# Every case also checks that nothing reaches stderr, which would land in the
# status line. The script runs as a copy whose git cache sits in the
# temporary directory instead of /tmp.
# usage: labels.sh [statusline] [case ...]
#        labels.sh --list
#   The script defaults to the repo's claude/.claude/statusline.sh, the cases
#   to all of them. The script argument needs a / in its path.
# Prints "PASS <case>" or "FAIL <case>: <check>" per case; exits 1 when any
# case failed. HOME points into a temporary directory for the whole run, which
# is removed at the end. Needs jq, git and timeout.
set -uo pipefail

CASES=(l1_herdr_labels l2_unchanged_not_written l3_changed_only l4_worktree_no_limits l5_outside_herdr
  l6_hc_unusable)
if [ "${1:-}" = --list ]; then
  printf '%s\n' "${CASES[@]}"
  exit 0
fi

HERE=$(dirname "$(readlink -f "$0")")
REPO=$(readlink -f "$HERE/../..")
SUT=$REPO/claude/.claude/statusline.sh
if [ $# -gt 0 ] && [[ $1 == */* ]] && [ -f "$1" ]; then
  SUT=$(readlink -f "$1")
  shift
fi
ROOT=$(mktemp -d "${TMPDIR:-/tmp}/statusline-labels-test.XXXXXX")
trap 'rm -rf "$ROOT"' EXIT
export HOME=$ROOT/home
mkdir -p "$HOME" "$ROOT/bin" "$ROOT/dir" "$ROOT/run"
BASH_BIN=$(command -v bash)

script=$(cat "$SUT")
printf '%s\n' "${script//\/tmp\/statusline-cache/$ROOT\/cache}" >"$ROOT/statusline.sh"

# The stand-in hc: logs each call as one line, its arguments joined by "|";
# `hc get` prints a record with $HC_LABELS as its labels, or fails or hangs
# as HC_MODE says; `hc label` hangs when LABEL_MODE is hang.
cat >"$ROOT/bin/hc" <<EOF
#!/usr/bin/env bash
(IFS='|'; echo "\$*") >>"$ROOT/calls"
case "\$1:\${HC_MODE:-ok}:\${LABEL_MODE:-ok}" in
  get:ok:*) printf '{"address":"%s","cols":218,"labels":%s}\n' "\$2" "\${HC_LABELS:-\{\}}" ;;
  get:fail:*) echo "hc: no such terminal" >&2; exit 1 ;;
  get:hang:*) exec sleep 10 ;;
  label:*:hang) exec sleep 10 ;;
esac
EOF
cat >"$ROOT/bin/tmux" <<EOF
#!/bin/sh
echo "tmux \$*" >>"$ROOT/calls"
echo 120
EOF
chmod +x "$ROOT/bin/hc" "$ROOT/bin/tmux"

failures=0
fail() { echo "FAIL $CASE: $*"; FAILED=1; }
check() { # check <description> <command...>
  local what=$1
  shift
  "$@" || fail "$what"
}
eq() { [ "$1" = "$2" ]; }
calls() { cat "$ROOT/calls" 2>/dev/null; }

SESSION=sess-3f9a
FULL='{"model":{"display_name":"Opus 5.5 (1M context)"},"workspace":{"current_dir":"'$ROOT/dir'"},
  "session_id":"'$SESSION'","context_window":{"used_percentage":61.4,"context_window_size":200000,
  "current_usage":{"input_tokens":2000,"output_tokens":900,"cache_creation_input_tokens":20000,"cache_read_input_tokens":100000}},
  "rate_limits":{"five_hour":{"used_percentage":42.7,"resets_at":1900000000},"seven_day":{"used_percentage":68,"resets_at":1900200000}}}'
# What FULL sets, in the order the script writes it.
FULL_LABELS=(usage.provider=claude "usage.model=Opus 5.5" usage.context.percent=61 usage.context.tokens=122000
  usage.context.size=200000 "usage.limits=five_hour,seven_day" usage.limit.five_hour.name=5h
  usage.limit.five_hour.kind=percent usage.limit.five_hour.percent=42 usage.limit.five_hour.resets_at=1900000000
  usage.limit.seven_day.name=7d usage.limit.seven_day.kind=percent usage.limit.seven_day.percent=68
  usage.limit.seven_day.resets_at=1900200000)
# FULL_LABELS as hc get reports them, beside herdr's own labels and an old usage.at.
HAVE=$(printf '%s\n' "${FULL_LABELS[@]}" herdr.space=s1 usage.at=1700000000 |
  jq -R -s -c 'split("\n") | map(select(. != "") | capture("^(?<key>[^=]*)=(?<value>.*)$")) | from_entries')

# status <input> [VAR=value ...]: runs the script with <input> on stdin, in a
# herdr terminal unless OUTSIDE is set; its stdout in $OUT, stderr in $ERR,
# the milliseconds it took in $MS.
status() {
  local input=$1 start end
  shift
  : >"$ROOT/calls"
  local where=(HC_TERMINAL_ID=t7)
  [ -n "${OUTSIDE:-}" ] && where=("TMUX=/tmp/tmux-1000/default,1,0" TMUX_PANE=%5)
  start=$(date +%s%N)
  OUT=$(printf '%s' "$input" | env -i PATH="$ROOT/bin:$PATH" HOME="$HOME" XDG_RUNTIME_DIR="$ROOT/run" "${where[@]}" "$@" \
    "$BASH_BIN" "$ROOT/statusline.sh" 2>"$ROOT/stderr")
  end=$(date +%s%N)
  MS=$(((end - start) / 1000000))
  ERR=$(cat "$ROOT/stderr")
}
quiet() { check "nothing on stderr (got: $ERR)" eq "$ERR" ""; }
# written <label...>: the one `hc label` call set these labels, then usage.at,
# the time of the write.
written() {
  local line at want
  line=$(grep '^label|' "$ROOT/calls")
  at=${line##*|usage.at=}
  check "usage.at last, the time of the write (got: $line)" test "$at" -gt 1700000000 -a "$at" -le "$(date +%s)"
  want=$(IFS='|'; echo "label|t7|$*")
  check "labels written (got: ${line%|usage.at=*})" eq "${line%|usage.at=*}" "$want"
}

l1_herdr_labels() {
  status "$FULL"
  check "no line (got: $OUT)" eq "$OUT" ""
  check "hc get first, then one hc label (calls: $(calls))" eq "$(cut -d'|' -f1,2 "$ROOT/calls" | tr '\n' ' ')" "get|t7 label|t7 "
  written "${FULL_LABELS[@]}"
  check "no value holds the session id" eq "$(grep -c "$SESSION" "$ROOT/calls")" 0
  quiet
}

l2_unchanged_not_written() {
  status "$FULL" HC_LABELS="$HAVE"
  check "no line (got: $OUT)" eq "$OUT" ""
  check "only hc get (calls: $(calls))" eq "$(calls)" "get|t7"
  quiet
}

l3_changed_only() {
  local have
  have=$(jq -c '. + {"usage.worktree": "feature/gone", "usage.limits": "five_hour,seven_day,daily",
    "usage.limit.daily.name": "day", "usage.limit.daily.percent": "3"}' <<<"$HAVE")
  status "${FULL/61.4/63.2}" HC_LABELS="$have"
  check "no line (got: $OUT)" eq "$OUT" ""
  written usage.context.percent=63 usage.worktree= usage.limits=five_hour,seven_day \
    usage.limit.daily.name= usage.limit.daily.percent=
  quiet
}

l4_worktree_no_limits() {
  mkdir -p "$ROOT/run/statusline-session-wt" "$ROOT/wt"
  printf '%s\n%s\n' "$ROOT/wt" feature/side-bar >"$ROOT/run/statusline-session-wt/$SESSION"
  local input
  input=$(jq -c 'del(.rate_limits) | .context_window.current_usage = null' <<<"$FULL")
  status "$input"
  written usage.provider=claude "usage.model=Opus 5.5" usage.context.percent=61 usage.context.tokens=122800 \
    usage.context.size=200000 usage.worktree=feature/side-bar
  quiet
  rm -r "$ROOT/run/statusline-session-wt"
}

l5_outside_herdr() {
  OUTSIDE=1 status "$FULL"
  check "a line with the limits (got: $OUT)" grep -q '5h · .* 7d · ' <<<"$OUT"
  check "hc not asked (calls: $(calls))" eq "$(grep -c -v '^tmux ' "$ROOT/calls")" 0
  quiet
}

l6_hc_unusable() {
  local mode
  for mode in HC_MODE=fail HC_MODE=hang LABEL_MODE=hang; do
    status "$FULL" "$mode"
    check "$mode: no line (got: $OUT)" eq "$OUT" ""
    check "$mode: within 2 s (took ${MS} ms)" test "$MS" -lt 2000
    [ "$mode" = LABEL_MODE=hang ] || written "${FULL_LABELS[@]}"
    quiet
  done
}

# in_cases <name>: the name is in CASES.
in_cases() {
  local name
  for name in "${CASES[@]}"; do
    [ "$name" = "$1" ] && return 0
  done
  return 1
}

for CASE in "${CASES[@]}"; do
  declare -F "$CASE" >/dev/null || { echo "FAIL $CASE: listed in CASES, but no such function"; exit 1; }
done

all=("${CASES[@]}")
[ $# -gt 0 ] && all=("$@")
for CASE in "${all[@]}"; do
  FAILED=0
  if in_cases "$CASE"; then
    "$CASE"
  else
    fail "no such case"
  fi
  if [ "$FAILED" = 0 ]; then echo "PASS $CASE"; else failures=$((failures + 1)); fi
done
[ "$failures" = 0 ]
