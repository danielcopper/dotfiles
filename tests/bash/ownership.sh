#!/usr/bin/env bash
# Tests for agents/dot-agents/skills/setup-repo/ownership.sh, which decides
# whether a repository is the owner's or foreign. Each case but k1 runs the
# script in a clean environment (env -i) on scratch repositories, with a HOME of
# the test whose own-remotes file lists git.example.org/me/ and
# other.example.org/me/, and a PATH that holds only the tools the script needs
# and stand-ins:
#   forgejo-api  logs its arguments to $ROOT/api.log, prints $ROOT/api.out on
#     stdout and $ROOT/api.err on stderr and exits with $ROOT/api.rc
#   gh  the same with gh.log, gh.out, gh.err and gh.rc, but prints what its
#     last argument, the --jq filter, makes of gh.out
# "No verdict" below is exit 2, nothing on stdout, and a stderr that starts
# with "undecided: ".
#   v1  a Forgejo repository that is neither a fork nor a mirror: "own:", exit
#       0, one forgejo-api call with -H and the route, no gh call; -H is the
#       host for https, http, ssh:// with a port and scp-like origins, and
#       host:port for an https origin with a port
#   v2  a fork, a mirror, and both: "foreign:", exit 0, the reason named
#   v3  run from inside another repository on another listed host, on a
#       checkout with a second remote there: forgejo-api gets the host and
#       repository of the checkout's origin
#   v4  an owner or a host the own-remotes file does not list, and no
#       own-remotes file: "foreign:", exit 0, no forgejo-api call
#   n1  the real forgejo-api without a fj login: no verdict, stderr holds its
#       message with `fj -H <host> auth add-key`
#   n2  forgejo-api not on PATH: no verdict, stderr says so
#   n3  forgejo-api failing on an HTTP error: no verdict, its message on stderr
#   n4  the real forgejo-api with an expired OAuth login and a fj that hangs in
#       the refresh: no verdict once the limit is over, stderr names it; a
#       wrapper around timeout logs the limit asked for, 45 s, and sets 1 s
#   n5  an answer that is no JSON, empty, a list, without one of the flags or
#       without the owner, and one with another owner: no verdict
#   n6  an http origin with a port: no verdict, no forgejo-api call
#   g1  a GitHub repository under the owner: "own:"; a fork, a mirror:
#       "foreign:"; gh failing: no verdict, its message on stderr; gh called
#       with the repository, no forgejo-api call. Under another owner:
#       "foreign:" without a gh call
#   u1  origins of a listed forge and of the owner's GitHub account whose URL
#       holds another host that git contacts instead, or none git can contact,
#       or that end in no plain repository name: no verdict, a message without
#       anything from the URL but the listed host, no forgejo-api or gh call;
#       under an unlisted owner: "foreign:"
#   u2  the ordinary forms of URL: "own:", for the forge and for GitHub
#   k1  no tracked file of the repo names FORGEJO_TOKEN on a line that does not
#       start with "#"
# usage: ownership.sh [ownership.sh] [case ...]
#        ownership.sh --list
#   The script defaults to the repo's, the cases to all of them. The script
#   argument needs a / in its path.
# Prints "PASS <case>" or "FAIL <case>: <check>" per case; exits 1 when any
# case failed. HOME points into a temporary directory for the whole run,
# which is removed at the end. Needs git, jq and timeout.
set -uo pipefail

CASES=(v1_own_forgejo v2_foreign_forgejo v3_other_cwd v4_not_listed n1_without_login n2_without_forgejo_api
  n3_api_error n4_api_hangs n5_bad_answer n6_http_port g1_github u1_other_host
  u2_plain_forms k1_no_forgejo_token)
if [ "${1:-}" = --list ]; then
  printf '%s\n' "${CASES[@]}"
  exit 0
fi

HERE=$(dirname "$(readlink -f "$0")")
REPO=$(readlink -f "$HERE/../..")
SUT=$REPO/agents/dot-agents/skills/setup-repo/ownership.sh
FORGEJO_API=$REPO/bash/.local/bin/forgejo-api
if [ $# -gt 0 ] && [[ $1 == */* ]] && [ -f "$1" ]; then
  SUT=$(readlink -f "$1")
  shift
fi
ROOT=$(readlink -f "$(mktemp -d "${TMPDIR:-/tmp}/ownership-test.XXXXXX")")
trap 'rm -rf "${ROOT:?}"' EXIT
export HOME=${ROOT:?}/home
BASH_BIN=$(command -v bash)
OWN_REMOTES=$HOME/.config/setup-repo/own-remotes
mkdir -p "$ROOT/tools" "$ROOT/stand-in"
for tool in bash env git grep jq mktemp rm sed timeout tr; do
  ln -s "$(command -v "$tool")" "$ROOT/tools/$tool"
done

cat >"$ROOT/stand-in/forgejo-api" <<END
#!$BASH_BIN
printf '%s\n' "\$*" >>"$ROOT/api.log"
printf '%s\n' "\$(<"$ROOT/api.err")" >&2
printf '%s\n' "\$(<"$ROOT/api.out")"
exit "\$(<"$ROOT/api.rc")"
END
cat >"$ROOT/stand-in/gh" <<END
#!$BASH_BIN
printf '%s\n' "\$*" >>"$ROOT/gh.log"
printf '%s\n' "\$(<"$ROOT/gh.err")" >&2
jq -r "\${@: -1}" "$ROOT/gh.out" || exit
exit "\$(<"$ROOT/gh.rc")"
END
chmod +x "$ROOT/stand-in/forgejo-api" "$ROOT/stand-in/gh"

FAILED=0
fail() { echo "FAIL $CASE: $*"; FAILED=1; }
check() { # check <description> <command...>
  local what=$1
  shift
  "$@" || fail "$what"
}
eq() { [ "$1" = "$2" ]; }
contains() { [[ $1 == *"$2"* ]]; }
starts() { [[ $1 == "$2"* ]]; }
file() { cat "$1" 2>/dev/null; }
api_calls() { file "$ROOT/api.log"; }
gh_calls() { file "$ROOT/gh.log"; }

answer() { # answer <api|gh> <exit code> <stdout> [stderr]
  printf '%s' "$2" >"$ROOT/$1.rc"
  printf '%s' "$3" >"$ROOT/$1.out"
  printf '%s' "${4-}" >"$ROOT/$1.err"
}
repo_json() { # repo_json <fork> <mirror> [owner]
  printf '{"id":1,"fork":%s,"mirror":%s,"owner":{"login":"%s"}}' "$1" "$2" "${3-me}"
}
gh_json() { # gh_json <isFork> <isMirror>
  printf '{"isFork":%s,"isMirror":%s,"owner":{"id":"1","login":"danielcopper"}}' "$1" "$2"
}
repo() { # repo <name> <origin url>: a scratch repository at $ROOT/repos/<name>
  git init -q "$ROOT/repos/$1"
  git -C "$ROOT/repos/$1" remote add origin "$2"
}

# run [-C <dir>] <repo name>: the script on that repository, from <dir>
# (default $ROOT); stdout in $OUT, stderr in $ERR, exit code in $RC. The logs
# of the previous run are removed first.
run() {
  local dir=$ROOT
  if [ "$1" = -C ]; then
    dir=$2
    shift 2
  fi
  rm -f "$ROOT/api.log" "$ROOT/gh.log"
  RC=0
  OUT=$(cd "$dir" && timeout -k 2 15 env -i PATH="$ROOT/bin:$ROOT/tools" HOME="$HOME" \
    "$SUT" "$ROOT/repos/$1" 2>"$ROOT/stderr") || RC=$?
  ERR=$(file "$ROOT/stderr")
}
verdict() { # verdict <what> <own|foreign>
  check "$1: exit 0 (got $RC, $ERR)" eq "$RC" 0
  check "$1: $2 (got $OUT)" starts "$OUT" "$2: "
}
no_verdict() { # no_verdict <what>
  check "$1: exit 2 (got $RC)" eq "$RC" 2
  check "$1: nothing on stdout (got $OUT)" eq "$OUT" ""
  check "$1: undecided (got $ERR)" starts "$ERR" "undecided: "
}

v1_own_forgejo() {
  local n=0 url host
  answer api 0 "$(repo_json false false)"
  while read -r url host; do
    n=$((n + 1))
    repo "app$n" "$url"
    run "app$n"
    verdict "$url" own
    check "$url: forgejo-api call (got $(api_calls))" eq "$(api_calls)" "-H $host /repos/me/app"
    check "$url: no gh call" eq "$(gh_calls)" ""
  done <<'END'
https://git.example.org/me/app.git git.example.org
https://git.example.org/me/app git.example.org
https://user@git.example.org:3000/me/app.git git.example.org:3000
http://git.example.org/me/app.git git.example.org
ssh://git@git.example.org/me/app.git git.example.org
ssh://git@git.example.org:2222/me/app.git git.example.org
git@git.example.org:me/app.git git.example.org
END
  check "all origins read (got $n)" eq "$n" 7
}

v2_foreign_forgejo() {
  local fork mirror reason
  repo app https://git.example.org/me/app.git
  while read -r fork mirror reason; do
    answer api 0 "$(repo_json "$fork" "$mirror")"
    run app
    verdict "fork $fork, mirror $mirror" foreign
    check "fork $fork, mirror $mirror: the reason (got $OUT)" contains "$OUT" "$reason"
  done <<'END'
true false is a fork
false true is a mirror
true true is a fork
END
}

v3_other_cwd() {
  repo app https://git.example.org/me/app.git
  git -C "$ROOT/repos/app" remote add upstream https://other.example.org/me/upstream.git
  repo elsewhere https://other.example.org/me/elsewhere.git
  answer api 0 "$(repo_json false false)"
  run -C "$ROOT/repos/elsewhere" app
  verdict "from another repository" own
  check "the checkout's origin asked for (got $(api_calls))" \
    eq "$(api_calls)" "-H git.example.org /repos/me/app"
}

v4_not_listed() {
  answer api 0 "$(repo_json false false)"
  repo owner https://git.example.org/them/app.git
  repo host https://unlisted.example.org/me/app.git
  run owner
  verdict "another owner" foreign
  check "another owner: no forgejo-api call (got $(api_calls))" eq "$(api_calls)" ""
  run host
  verdict "another host" foreign
  check "another host: no forgejo-api call (got $(api_calls))" eq "$(api_calls)" ""
  rm "${OWN_REMOTES:?}"
  repo app https://git.example.org/me/app.git
  run app
  verdict "no own-remotes file" foreign
  check "no own-remotes file: no forgejo-api call (got $(api_calls))" eq "$(api_calls)" ""
}

n1_without_login() {
  ln -sf "$FORGEJO_API" "$ROOT/bin/forgejo-api"
  repo app https://git.example.org:3000/me/app.git
  run app
  no_verdict "no login"
  check "forgejo-api's message (got $ERR)" contains "$ERR" \
    "forgejo-api: no fj login for git.example.org:3000: run fj -H git.example.org:3000 auth add-key"
}

n2_without_forgejo_api() {
  rm "${ROOT:?}/bin/forgejo-api"
  repo app https://git.example.org/me/app.git
  run app
  no_verdict "forgejo-api missing"
  check "it says so (got $ERR)" contains "$ERR" "forgejo-api, which asks it, is not on PATH"
}

n3_api_error() {
  repo app https://git.example.org/me/app.git
  answer api 1 "" "forgejo-api: HTTP 404: The target couldn't be found."
  run app
  no_verdict "HTTP 404"
  check "forgejo-api's message (got $ERR)" contains "$ERR" \
    "forgejo-api: HTTP 404: The target couldn't be found."
}

n4_api_hangs() {
  ln -sf "$FORGEJO_API" "$ROOT/bin/forgejo-api"
  mkdir -p "$HOME/.local/share/forgejo-cli"
  printf '%s' '{"hosts":{"git.example.org":{"type":"OAuth","token":"dummy","refresh_token":"dummy",' \
    '"expires_at":[2020,1,0,0,0,0,0,0,0]}}}' >"$HOME/.local/share/forgejo-cli/keys.json"
  cat >"$ROOT/bin/fj" <<END
#!$BASH_BIN
printf '%s\n' "\$\$" >"$ROOT/fj.pid"
exec $(command -v sleep) 60
END
  cat >"$ROOT/bin/timeout" <<END
#!$BASH_BIN
printf '%s\n' "\$*" >"$ROOT/timeout.log"
exec "$ROOT/tools/timeout" "\$1" 1 "\${@:3}"
END
  chmod +x "$ROOT/bin/fj" "$ROOT/bin/timeout"
  repo app https://git.example.org/me/app.git
  run app
  check "fj was asked to refresh" test -s "$ROOT/fj.pid"
  [ ! -s "$ROOT/fj.pid" ] || kill "$(<"$ROOT/fj.pid")" 2>/dev/null
  no_verdict "fj hangs"
  check "the limit named (got $ERR)" contains "$ERR" "forgejo-api did not answer within 45 s"
  check "the limit set (got $(file "$ROOT/timeout.log"))" \
    eq "$(file "$ROOT/timeout.log")" "--foreground 45 forgejo-api -H git.example.org /repos/me/app"
}

n5_bad_answer() {
  local body
  repo app https://git.example.org/me/app.git
  while read -r body; do
    answer api 0 "$body"
    run app
    no_verdict "answer '$body'"
    check "answer '$body': forgejo-api asked" eq "$(api_calls)" "-H git.example.org /repos/me/app"
  done <<END
<html>sign in</html>

[]
{}
{"mirror":false,"owner":{"login":"me"}}
{"fork":false,"owner":{"login":"me"}}
{"fork":false,"mirror":false}
$(repo_json false false them)
$(repo_json true false them)
END
}

n6_http_port() {
  repo app http://git.example.org:3000/me/app.git
  answer api 0 "$(repo_json false false)"
  run app
  no_verdict "http with a port"
  check "no forgejo-api call (got $(api_calls))" eq "$(api_calls)" ""
}

g1_github() {
  local url
  repo https https://github.com/danielcopper/app.git
  repo scp git@github.com:danielcopper/app.git
  for url in https scp; do
    answer gh 0 "$(gh_json false false)"
    run "$url"
    verdict "$url" own
    check "$url: gh call (got $(gh_calls))" starts "$(gh_calls)" \
      "repo view github.com/danielcopper/app --json isFork,isMirror,owner "
    check "$url: no forgejo-api call" eq "$(api_calls)" ""
  done
  answer gh 0 "$(gh_json true false)"
  run https
  verdict "fork" foreign
  check "fork: the reason (got $OUT)" contains "$OUT" "is a fork"
  answer gh 0 "$(gh_json false true)"
  run https
  verdict "mirror" foreign
  check "mirror: the reason (got $OUT)" contains "$OUT" "is a mirror"
  answer gh 1 "" "gh stand-in: not logged in"
  run https
  no_verdict "gh failing"
  check "gh failing: its message (got $ERR)" contains "$ERR" "gh stand-in: not logged in"
  repo them https://github.com/them/app.git
  run them
  verdict "another owner" foreign
  check "another owner: no gh call" eq "$(gh_calls)" ""
}

refused() { # refused <url> <listed host>: no verdict, and nobody asked
  no_verdict "$1"
  check "$1: the message (got $ERR)" eq "$ERR" "undecided: the origin's URL is not a plain host/owner/repository URL, so git may contact another host than $2: look at it with git remote -v"
  check "$1: no forgejo-api call (got $(api_calls))" eq "$(api_calls)" ""
  check "$1: no gh call (got $(gh_calls))" eq "$(gh_calls)" ""
}

u1_other_host() {
  local n=0 form url account
  answer api 0 "$(repo_json false false)"
  answer gh 0 "$(gh_json false false)"
  while read -r form; do
    for account in git.example.org/me github.com/danielcopper; do
      n=$((n + 1))
      url=${form//ACCOUNT/$account}
      repo "other$n" "$url"
      run "other$n"
      refused "$url" "${account%/*}"
    done
  done <<'END'
https://evil.example.net?@ACCOUNT/app
https://evil.example.net#@ACCOUNT/app
https://evil.example.net\?@ACCOUNT/app
evil.example.net:x@ACCOUNT/app
ssh://evil.example.net%2F@ACCOUNT/app
ssh://[evil.example.net]@ACCOUNT/app
ssh://%5Bevil.example.net%5D@ACCOUNT/app
ssh://user%40%5bevil.example.net%5d@ACCOUNT/app
git://evil.example.net%2F@ACCOUNT/app
git://evil.example.net@ACCOUNT/app
foo://ACCOUNT/app
https://user:password@ACCOUNT/a+b
END
  for url in '[evil.example.net]@git.example.org:me/app' evil.example.net:x@git.example.org:me/app \
    file://git.example.org/me/app git@git.example.org:2222/me/app 'https://git.example.org/me/app?x=y' \
    'https://git.example.org/me/app#x' https://git.example.org/me/app%2Fx; do
    n=$((n + 1))
    repo "other$n" "$url"
    run "other$n"
    refused "$url" git.example.org
  done
  check "all origins read (got $n)" eq "$n" 31
  repo them 'https://evil.example.net?@git.example.org/them/app'
  run them
  verdict "another owner" foreign
  check "another owner: no forgejo-api call" eq "$(api_calls)" ""
}

u2_plain_forms() {
  local n=0 form url account
  answer api 0 "$(repo_json false false)"
  answer gh 0 "$(gh_json false false)"
  while read -r form; do
    for account in git.example.org/me github.com/danielcopper; do
      n=$((n + 1))
      url=${form/HOST/${account%/*}}
      url=${url/OWNER/${account#*/}}
      repo "plain$n" "$url"
      run "plain$n"
      verdict "$url" own
    done
  done <<'END'
https://HOST/OWNER/app.name_x-1.git
https://HOST:3000/OWNER/app
https://user@HOST/OWNER/app
https://user:p!$&'()*+,;=~|^`"<>{}[]\%2F%3f%5B@HOST:3000/OWNER/app.git
http://HOST/OWNER/app
http://user:password@HOST/OWNER/app.git
ssh://HOST/OWNER/app
ssh://git@HOST/OWNER/app.git
ssh://me.x_y+z-1@HOST:2222/OWNER/app
git://HOST/OWNER/app
git://HOST:9419/OWNER/app.git
HOST:OWNER/app.git
git@HOST:OWNER/app
me.x_y+z-1@HOST:OWNER/app
END
  check "all origins read (got $n)" eq "$n" 28
}

k1_no_forgejo_token() {
  local name=FORGEJO_ found rc=0
  name+=TOKEN
  found=$(git -C "$REPO" grep -nI -e "$name" --and --not -e '^[[:space:]]*#') || rc=$?
  check "git grep: no match, exit 1 (got $rc: $found)" eq "$rc" 1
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

failures=0
all=("${CASES[@]}")
[ $# -gt 0 ] && all=("$@")
for CASE in "${all[@]}"; do
  FAILED=0
  rm -rf "${ROOT:?}/home" "${ROOT:?}/repos" "${ROOT:?}/bin"
  mkdir -p "$HOME/.config/setup-repo" "$ROOT/repos" "$ROOT/bin"
  ln -s "$ROOT/stand-in/forgejo-api" "$ROOT/stand-in/gh" "$ROOT/bin/"
  printf '%s\n' '# the forges of the test' git.example.org/me/ other.example.org/me/ >"$OWN_REMOTES"
  answer api 9 "" "forgejo-api stand-in: no answer set"
  answer gh 9 "" "gh stand-in: no answer set"
  if in_cases "$CASE"; then
    "$CASE"
  else
    fail "no such case"
  fi
  if [ "$FAILED" = 0 ]; then echo "PASS $CASE"; else failures=$((failures + 1)); fi
done
[ "$failures" = 0 ]
