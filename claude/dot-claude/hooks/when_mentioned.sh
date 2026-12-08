#!/usr/bin/env bash
# PreToolUse(Bash) wrapper: starts a guard hook only for a command that mentions
# what the hook guards against, so a Bash call that has nothing to do with it
# costs no Python start.
#
# Usage: when_mentioned.sh <path to hook.py> <group>...
#
# A group is one or more words. The command meets it when it holds every word,
# anywhere and in any case, once quotes, backslashes and dollar signs are
# deleted and a backslash-newline is joined: a reading loose enough that every
# spelling a guard matches still meets its group. When one group is met the
# hook runs with the hook input; otherwise it is not started and the call goes
# on. The hook decides by itself, as if this script were not there, when jq
# finds no command string in the input, when the input is larger than 64 KiB,
# and when no group is given.
#
# The groups must name every command the hook acts on: ~/.claude/README.md,
# "Guard hooks".
set -uf
LC_ALL=C

hook=$1
shift
IFS= read -r -d '' input || true

if (($# > 0 && ${#input} <= 65536)) &&
  command=$(jq -er '.tool_input.command | strings | gsub("\u0000"; "")' <<<"$input" 2>/dev/null); then
  text=${command//\\$'\n'/}
  text=${text//[\"\'\\\$]/}
  text=${text,,}
  met=
  for group in "${@,,}"; do
    for word in $group; do
      [[ $text == *"$word"* ]] || continue 2
    done
    met=1
    break
  done
  [[ -n $met ]] || exit 0
fi
exec python3 "$hook" <<<"$input"
