#!/usr/bin/env bash
# Tests for bash/.local/bin/forgejo-api, which calls the Forgejo API with the
# token fj saved and prints the response. Each case runs the script in a clean
# environment (env -i) whose HOME is a directory of the test, with fj's login
# file at ~/.local/share/forgejo-cli/keys.json, mode 0400 in a directory of
# mode 0500, and whose PATH holds only bash and stand-ins:
#   curl  writes the URL to $ROOT/curl.url, SSLKEYLOGFILE (or "unset") to
#     $ROOT/curl.sslkeylog, the -X method to
#     $ROOT/curl.method, every -H header, those it reads from an @file too,
#     to $ROOT/curl.headers, the --data-binary body to $ROOT/curl.data and
#     the --proto value to $ROOT/curl.proto, --connect-timeout and
#     --max-time with their values to $ROOT/curl.limits;
#     prints $ROOT/response.body, then a newline and $ROOT/response.status
#     for -w '\n%{http_code}', which it requires; with $ROOT/curl.fail
#     present it prints that file on stderr and exits 7; an option the script
#     is not known to pass makes it exit 2
#   fj  logs its working directory and arguments to $ROOT/fj.log, prints a
#     line on stdout and stderr each, then by $ROOT/fj.mode: refresh writes
#     $ROOT/fj.keys over keys.json, as fj's refresh does, fail exits 1, noop
#     does nothing
#   jq, git, env  the real tools behind a wrapper
# Every stand-in and wrapper logs its arguments to $ROOT/argv.log. After every
# run, whatever the case, no token ("tok-dummy-...") is in that log, on stdout
# or on stderr, and keys.json is byte for byte what the case or the fj
# stand-in last wrote.
#   r1  an Application login for git.example.org and -H git.example.org: the
#       request goes to https://git.example.org/api/v1/<route> with
#       "Authorization: token <token>", the body is printed, exit 0; GET
#       without -X; curl's first argument -q and --globoff among them; a
#       route without its leading / and with {}, [] and a query reaches curl
#       as given; -X POST -d <json> sends that body with
#       "Content-Type: application/json", and so do --host --method --data
#       and their = forms; -d @- sends stdin; -d without -X leaves the method
#       to curl; a 204 with no body prints nothing, exit 0; no -L or
#       --location among curl's arguments, --connect-timeout 10 and
#       --max-time 30 among them
#   r2  the host from the current repo's remote, from a subdirectory of the
#       repo: https with a user and upper case, scp-like, ssh:// with a port
#       (the port kept, https), an instance below a path, http with a port,
#       https with :443; with two remotes the current branch's upstream
#       remote; -H wins over the remote; -H as an http URL
#   r3  fj's aliases: a host aliased to another uses the other's login and
#       sends the request there, by -H and by the remote
#   r4  no host: outside a repo, and in a repo with two remotes and no
#       upstream: exit 1, the message names -H, no curl call
#   l1  no login: no keys.json, a keys.json without the host, a login without
#       a token: exit 1, the message names `fj -H <host> auth add-key` (for an
#       http instance the URL as -H), after `fj -H <host> auth logout <key>`
#       only for the login without a token, <key> being the login's key in
#       keys.json (localhost:3000 for http://localhost:3000), no curl call
#   l2  a keys.json that is no JSON, a login of an unknown type, an OAuth
#       login whose expires_at is no 9-number array, a token holding a \n or
#       a \r: exit 1, the message names the file, no curl or fj call
#   e1  an HTTP error: 404 with Forgejo's JSON message, 422 with a body that
#       is no JSON, 500 with no body, a 302: exit 1, "HTTP <status>" and the
#       message (or the body) on stderr, nothing on stdout; behind it, on the
#       same line, a 401 names `fj -H <host> auth logout <key>`, then `fj -H
#       <host> auth add-key`, and a 403 and a 404 say that the login for the
#       host may lack access, the other statuses neither; a body and a
#       message with line breaks, tabs, an escape and runs of spaces come out
#       on one line, without the escape, the spaces collapsed and trimmed;
#       a 300-character body is cut to 200
#   e2  curl fails: exit 1, curl's message and its exit code on stderr,
#       nothing on stdout
#   t1  the token reaches curl in a header file only: it is in the headers
#       the stand-in read, and in no argument of curl, fj, jq, git or env
#       (every command on PATH but bash) and in no output, through a
#       success, an HTTP error, a refresh and a failed refresh, and under
#       bash -x through a success and a refresh; an SSLKEYLOGFILE set for
#       the script does not reach curl
#   o1  an OAuth login that has not expired: its token is used, fj is not
#       called
#   o2  an expired OAuth login: fj called once, as `fj -H git.example.org
#       whoami` from /, then the token fj saved is used; fj's output is not
#       shown; keys.json is what fj wrote and its mtime is fj's; for an http
#       instance fj gets the URL as -H
#   o3  an expired OAuth login fj cannot refresh: fj failing (its message
#       shown), fj leaving it expired, fj not installed: exit 1, the message
#       names `fj -H git.example.org auth logout git.example.org`, then
#       `fj -H git.example.org auth add-key` (fj missing: fj), fj called at
#       most once, no curl call; fj dropping the login: exit 1, the message
#       names `fj -H git.example.org auth add-key` and no logout, fj called
#       once, no curl call
#   o4  expires_at with an offset: an instant 30 minutes ago written at
#       +02:00 is expired, one 30 minutes ahead written at -02:00 is not
#   x1  XDG_DATA_HOME: an absolute one holds the login that is used, a
#       relative one is ignored for ~/.local/share
#   s1  the token over https only: -H with http to another host (also with
#       its default port, upper case or another port), to a host that only
#       starts like a loopback one, to 127.300.0.1 or 127.256.0.1, to a
#       loopback host aliased to another host; ws, wss and ftp, ws to a
#       loopback host too; an http remote: exit 2 with the usage line, no
#       curl or fj call, even for an expired OAuth login; http to localhost,
#       127.0.0.0/8 (127.0.0.2 and 127.255.255.255) and [::1] works, with
#       curl's --proto =http,https (=https otherwise, r1)
#   u1  usage: no route, two routes, an unknown option, -X or -H without a
#       value, a lowercase method: exit 2 with the usage line, no curl call
# usage: forgejo-api.sh [forgejo-api] [case ...]
#        forgejo-api.sh --list
#   The script defaults to the repo's bash/.local/bin/forgejo-api, the cases
#   to all of them. The script argument needs a / in its path.
# Prints "PASS <case>" or "FAIL <case>: <check>" per case; exits 1 when any
# case failed. HOME points into a temporary directory for the whole run,
# which is removed at the end. Needs git, jq, date, stat and timeout.
set -uo pipefail

CASES=(r1_request r2_host_from_remote r3_alias r4_no_host l1_no_login l2_unreadable_login e1_http_error
  e2_curl_fails t1_token_hidden o1_oauth_valid o2_oauth_refreshed o3_refresh_fails o4_expiry_offset x1_data_home
  s1_https_only u1_arguments_refused)
if [ "${1:-}" = --list ]; then
  printf '%s\n' "${CASES[@]}"
  exit 0
fi

HERE=$(dirname "$(readlink -f "$0")")
REPO=$(readlink -f "$HERE/../..")
SUT=$REPO/bash/.local/bin/forgejo-api
if [ $# -gt 0 ] && [[ $1 == */* ]] && [ -f "$1" ]; then
  SUT=$(readlink -f "$1")
  shift
fi
ROOT=$(readlink -f "$(mktemp -d "${TMPDIR:-/tmp}/forgejo-api-test.XXXXXX")")
trap 'chmod -R u+w "$ROOT"; rm -rf "$ROOT"' EXIT
export HOME=$ROOT/home
KEYS_DIR=$HOME/.local/share/forgejo-cli
KEYS=$KEYS_DIR/keys.json
BASH_BIN=$(command -v bash)
mkdir -p "$ROOT/bin" "$ROOT/fjbin" "$ROOT/repos"
ln -s "$BASH_BIN" "$ROOT/bin/bash"

for tool in jq git env; do
  cat >"$ROOT/bin/$tool" <<EOF
#!$BASH_BIN
printf '%q ' "\${0##*/}" "\$@" >>"$ROOT/argv.log"
echo >>"$ROOT/argv.log"
exec $(printf '%q' "$(command -v "$tool")") "\$@"
EOF
  chmod +x "$ROOT/bin/$tool"
done

cat >"$ROOT/bin/curl" <<EOF
#!$BASH_BIN
ROOT=$(printf '%q' "$ROOT")
EOF
cat >>"$ROOT/bin/curl" <<'EOF'
printf '%q ' curl "$@" >>"$ROOT/argv.log"
echo >>"$ROOT/argv.log"
printf '%s\n' "${SSLKEYLOGFILE-unset}" >"$ROOT/curl.sslkeylog"
fmt=''
: >"$ROOT/curl.headers"
while [ $# -gt 0 ]; do
  case $1 in
    -w) fmt=$2; shift 2 ;;
    -X) printf '%s\n' "$2" >"$ROOT/curl.method"; shift 2 ;;
    -H)
      if [[ $2 == @* ]]; then
        printf '%s\n' "$(<"${2#@}")" >>"$ROOT/curl.headers"
      else
        printf '%s\n' "$2" >>"$ROOT/curl.headers"
      fi
      shift 2
      ;;
    --data-binary)
      case $2 in
        @-) printf '%s' "$(</dev/stdin)" >"$ROOT/curl.data" ;;
        @*) printf '%s' "$(<"${2#@}")" >"$ROOT/curl.data" ;;
        *) printf '%s' "$2" >"$ROOT/curl.data" ;;
      esac
      shift 2
      ;;
    --proto) printf '%s\n' "$2" >"$ROOT/curl.proto"; shift 2 ;;
    --connect-timeout | --max-time) printf '%s %s\n' "$1" "$2" >>"$ROOT/curl.limits"; shift 2 ;;
    -q | -sS | --globoff) shift ;;
    -*) echo "curl stand-in: unknown option $1" >&2; exit 2 ;;
    *) printf '%s\n' "$1" >"$ROOT/curl.url"; shift ;;
  esac
done
if [ -f "$ROOT/curl.fail" ]; then
  printf '%s\n' "$(<"$ROOT/curl.fail")" >&2
  exit 7
fi
[ "$fmt" = '\n%{http_code}' ] || { echo "curl stand-in: -w '\\n%{http_code}' only" >&2; exit 2; }
printf '%s\n%s' "$(<"$ROOT/response.body")" "$(<"$ROOT/response.status")"
EOF
chmod +x "$ROOT/bin/curl"

cat >"$ROOT/fjbin/fj" <<EOF
#!$BASH_BIN
ROOT=$(printf '%q' "$ROOT")
STAT=$(printf '%q' "$(command -v stat)")
CHMOD=$(printf '%q' "$(command -v chmod)")
EOF
cat >>"$ROOT/fjbin/fj" <<'EOF'
printf '%q ' fj "$@" >>"$ROOT/argv.log"
echo >>"$ROOT/argv.log"
printf '%s|%s\n' "$PWD" "$*" >>"$ROOT/fj.log"
echo "currently signed in to the stand-in"
echo "fj stand-in on stderr" >&2
case $(<"$ROOT/fj.mode") in
  refresh)
    keys=$HOME/.local/share/forgejo-cli/keys.json
    "$CHMOD" u+w "$keys"
    printf '%s' "$(<"$ROOT/fj.keys")" >"$keys"
    "$CHMOD" 400 "$keys"
    printf '%s' "$(<"$ROOT/fj.keys")" >"$ROOT/keys.expected"
    "$STAT" -c %y "$keys" >"$ROOT/fj.mtime"
    ;;
  fail)
    echo "Error: invalid refresh token" >&2
    exit 1
    ;;
esac
EOF
chmod +x "$ROOT/fjbin/fj"

FUTURE='[2100,1,0,0,0,0,0,0,0]'
PAST='[2020,1,0,0,0,0,0,0,0]'

FAILED=0
fail() { echo "FAIL $CASE: $*"; FAILED=1; }
check() { # check <description> <command...>
  local what=$1
  shift
  "$@" || fail "$what"
}
eq() { [ "$1" = "$2" ]; }
not() { ! "$@"; }
contains() { [[ $1 == *"$2"* ]]; }
err() { cat "$ROOT/stderr" 2>/dev/null; }
file() { cat "$1" 2>/dev/null; }
count() { # count <pattern> <file>: the lines that match, 0 without the file
  local n
  n=$(grep -c -- "$1" "$2" 2>/dev/null)
  echo "${n:-0}"
}
calls() { count "^$1 " "$ROOT/argv.log"; }
no_curl() { [ "$(calls curl)" = 0 ]; }

# keys <json>: keys.json, read-only in a read-only directory, as the expected
# content.
keys() {
  chmod -R u+w "$KEYS_DIR" 2>/dev/null
  mkdir -p "$KEYS_DIR"
  printf '%s' "$1" >"$KEYS"
  printf '%s' "$1" >"$ROOT/keys.expected"
  chmod 400 "$KEYS"
  chmod 500 "$KEYS_DIR"
}
app_keys() { # app_keys <host> <token>
  keys "{\"hosts\":{\"$1\":{\"type\":\"Application\",\"token\":\"$2\"}}}"
}
oauth_json() { # oauth_json <token> <expires_at>
  printf '{"type":"OAuth","token":"%s","refresh_token":"tok-dummy-refresh","expires_at":%s}' "$1" "$2"
}
respond() { # respond <status> [body]
  printf '%s' "$1" >"$ROOT/response.status"
  printf '%s' "${2-}" >"$ROOT/response.body"
}
fj_installed() { ln -sf "$ROOT/fjbin/fj" "$ROOT/bin/fj"; }

# run [-C <dir>] [-i <stdin file>] [-e <name>=<value>]... [-x] <arg>...:
# forgejo-api in the clean environment, with these variables added, from <dir>
# (default $ROOT), under bash -x with -x; stdout in $OUT, stderr in
# $ROOT/stderr, exit code in $RC.
run() {
  local dir=$ROOT input=/dev/null
  local -a extra=() cmd=("$SUT")
  while [ $# -gt 0 ]; do
    case $1 in
      -C) dir=$2; shift 2 ;;
      -i) input=$2; shift 2 ;;
      -e) extra+=("$2"); shift 2 ;;
      -x) cmd=("$BASH_BIN" -x "$SUT"); shift ;;
      *) break ;;
    esac
  done
  rm -f "$ROOT/argv.log" "$ROOT/fj.log" "$ROOT/curl."{url,method,headers,data,proto,limits,sslkeylog}
  RC=0
  OUT=$(cd "$dir" && timeout -k 2 10 env -i PATH="$ROOT/bin" HOME="$HOME" "${extra[@]}" \
    "${cmd[@]}" "$@" <"$input" 2>"$ROOT/stderr") || RC=$?
  printf '%s\n' "$OUT" >"$ROOT/stdout"
  check "run $*: a token in an argument: $(grep -h tok-dummy "$ROOT/argv.log" 2>/dev/null)" \
    eq "$(count tok-dummy "$ROOT/argv.log")" 0
  check "run $*: a token on stdout" eq "$(count tok-dummy "$ROOT/stdout")" 0
  check "run $*: a token on stderr" eq "$(count tok-dummy "$ROOT/stderr")" 0
  if [ -e "$KEYS" ]; then
    check "run $*: keys.json changed" cmp -s "$KEYS" "$ROOT/keys.expected"
  fi
}

# repo <name> <remote>=<url>...: a scratch repo with these remotes, a
# subdirectory sub and one commit on main.
repo() {
  local dir=$ROOT/repos/$1 spec
  shift
  git -c init.defaultBranch=main init -q "$dir"
  mkdir -p "$dir/sub"
  git -C "$dir" -c user.name=t -c user.email=t@t commit -q --allow-empty -m init
  for spec in "$@"; do git -C "$dir" remote add "${spec%%=*}" "${spec#*=}"; done
}

r1_request() {
  local argv
  app_keys git.example.org tok-dummy-app
  respond 200 '{"id":1}'
  run -H git.example.org /repos/o/r/pulls/3/reviews
  check "exit 0 (got $RC, $(err))" eq "$RC" 0
  check "body printed (got $OUT)" eq "$OUT" '{"id":1}'
  check "nothing on stderr (got $(err))" eq "$(err)" ""
  check "url (got $(file "$ROOT/curl.url"))" \
    eq "$(file "$ROOT/curl.url")" https://git.example.org/api/v1/repos/o/r/pulls/3/reviews
  check "token header (got $(file "$ROOT/curl.headers"))" \
    grep -qxF "Authorization: token tok-dummy-app" "$ROOT/curl.headers"
  check "GET: no -X" not grep -q -- '^curl .* -X ' "$ROOT/argv.log"
  check "no body" eq "$(file "$ROOT/curl.data")" ""
  check "curl's first argument -q" grep -q '^curl -q ' "$ROOT/argv.log"
  check "--globoff" grep -q -- ' --globoff ' "$ROOT/argv.log"
  check "https only (got $(file "$ROOT/curl.proto"))" eq "$(file "$ROOT/curl.proto")" =https
  check "time limits (got $(file "$ROOT/curl.limits"))" \
    eq "$(file "$ROOT/curl.limits")" $'--connect-timeout 10\n--max-time 30'
  check "no redirect followed" not grep -qE -- ' (-L|--location[a-z-]*) ' "$ROOT/argv.log"

  run -H git.example.org 'repos/o/r/pulls?state=open&q={x}[1]'
  check "route without / and with {} (got $(file "$ROOT/curl.url"))" \
    eq "$(file "$ROOT/curl.url")" 'https://git.example.org/api/v1/repos/o/r/pulls?state=open&q={x}[1]'

  run -H git.example.org -X POST -d '{"body":"x"}' /repos/o/r/issues/1/comments
  check "POST: exit 0 (got $RC, $(err))" eq "$RC" 0
  check "POST: method" eq "$(file "$ROOT/curl.method")" POST
  check "POST: body" eq "$(file "$ROOT/curl.data")" '{"body":"x"}'
  check "POST: content type" grep -qxF "Content-Type: application/json" "$ROOT/curl.headers"
  check "POST: token header" grep -qxF "Authorization: token tok-dummy-app" "$ROOT/curl.headers"

  local form
  for form in "--host git.example.org --method POST --data {\"a\":1}" \
    "--host=git.example.org --method=POST --data={\"a\":1}"; do
    read -ra argv <<<"$form"
    run "${argv[@]}" /repos/o/r/issues
    check "$form: exit 0 (got $RC, $(err))" eq "$RC" 0
    check "$form: url (got $(file "$ROOT/curl.url"))" \
      eq "$(file "$ROOT/curl.url")" https://git.example.org/api/v1/repos/o/r/issues
    check "$form: method" eq "$(file "$ROOT/curl.method")" POST
    check "$form: body" eq "$(file "$ROOT/curl.data")" '{"a":1}'
    check "$form: content type" grep -qxF "Content-Type: application/json" "$ROOT/curl.headers"
  done

  printf '{"from":"stdin"}' >"$ROOT/stdin.json"
  run -i "$ROOT/stdin.json" -H git.example.org -d @- /repos/o/r/issues
  check "stdin: body (got $(file "$ROOT/curl.data"))" eq "$(file "$ROOT/curl.data")" '{"from":"stdin"}'
  check "stdin: no -X" not grep -q -- '^curl .* -X ' "$ROOT/argv.log"

  respond 204
  run -H git.example.org -X DELETE /repos/o/r/issues/comments/9
  check "204: exit 0 (got $RC, $(err))" eq "$RC" 0
  check "204: nothing printed (got $OUT)" eq "$OUT" ""
}

r2_host_from_remote() {
  keys "{\"hosts\":{
    \"git.example.org\":{\"type\":\"Application\",\"token\":\"tok-dummy-1\"},
    \"git.example.org:2222\":{\"type\":\"Application\",\"token\":\"tok-dummy-2\"},
    \"git.example.org/forgejo\":{\"type\":\"Application\",\"token\":\"tok-dummy-3\"},
    \"localhost:3000\":{\"type\":\"Application\",\"token\":\"tok-dummy-4\"},
    \"other.example.org\":{\"type\":\"Application\",\"token\":\"tok-dummy-5\"}}}"
  respond 200 '[]'
  local spec name url want token
  for spec in \
    "https|https://daniel@Git.Example.org/o/r.git|https://git.example.org/api/v1/x|tok-dummy-1" \
    "scp|git@git.example.org:o/r.git|https://git.example.org/api/v1/x|tok-dummy-1" \
    "ssh|ssh://git@git.example.org:2222/o/r.git|https://git.example.org:2222/api/v1/x|tok-dummy-2" \
    "path|https://git.example.org/forgejo/o/r|https://git.example.org/forgejo/api/v1/x|tok-dummy-3" \
    "http|http://localhost:3000/o/r.git|http://localhost:3000/api/v1/x|tok-dummy-4" \
    "port443|https://git.example.org:443/o/r|https://git.example.org/api/v1/x|tok-dummy-1"; do
    IFS='|' read -r name url want token <<<"$spec"
    repo "$name" "origin=$url"
    run -C "$ROOT/repos/$name/sub" /x
    check "$name: exit 0 (got $RC, $(err))" eq "$RC" 0
    check "$name: url (got $(file "$ROOT/curl.url"))" eq "$(file "$ROOT/curl.url")" "$want"
    check "$name: token" grep -qxF "Authorization: token $token" "$ROOT/curl.headers"
  done

  repo upstream origin=https://other.example.org/o/r up=https://git.example.org/o/r
  git -C "$ROOT/repos/upstream" config branch.main.remote up
  git -C "$ROOT/repos/upstream" config branch.main.merge refs/heads/main
  run -C "$ROOT/repos/upstream" /x
  check "upstream: url (got $(file "$ROOT/curl.url"), $(err))" \
    eq "$(file "$ROOT/curl.url")" https://git.example.org/api/v1/x

  run -C "$ROOT/repos/https" -H other.example.org /x
  check "-H over remote: url (got $(file "$ROOT/curl.url"))" \
    eq "$(file "$ROOT/curl.url")" https://other.example.org/api/v1/x
  check "-H over remote: token" grep -qxF "Authorization: token tok-dummy-5" "$ROOT/curl.headers"

  run -H http://localhost:3000/ /x
  check "-H URL: url (got $(file "$ROOT/curl.url"))" eq "$(file "$ROOT/curl.url")" http://localhost:3000/api/v1/x

  run -H git.example.org/forgejo/ /x
  check "-H with a path: url (got $(file "$ROOT/curl.url"))" \
    eq "$(file "$ROOT/curl.url")" https://git.example.org/forgejo/api/v1/x
}

r3_alias() {
  keys '{"hosts":{"forge.example.org":{"type":"Application","token":"tok-dummy-forge"}},
    "aliases":{"git.example.org":"forge.example.org"}}'
  respond 200 '{}'
  run -H git.example.org /x
  check "-H: exit 0 (got $RC, $(err))" eq "$RC" 0
  check "-H: url (got $(file "$ROOT/curl.url"))" eq "$(file "$ROOT/curl.url")" https://forge.example.org/api/v1/x
  check "-H: token" grep -qxF "Authorization: token tok-dummy-forge" "$ROOT/curl.headers"
  repo aliased origin=https://git.example.org/o/r.git
  run -C "$ROOT/repos/aliased" /x
  check "remote: url (got $(file "$ROOT/curl.url"))" eq "$(file "$ROOT/curl.url")" https://forge.example.org/api/v1/x
  check "remote: token" grep -qxF "Authorization: token tok-dummy-forge" "$ROOT/curl.headers"
}

r4_no_host() {
  app_keys git.example.org tok-dummy-app
  respond 200 '{}'
  mkdir -p "$ROOT/norepo"
  run -C "$ROOT/norepo" /x
  check "outside a repo: exit 1 (got $RC)" eq "$RC" 1
  check "outside a repo: names -H (got $(err))" contains "$(err)" "-H <host>"
  check "outside a repo: no curl" no_curl
  repo two origin=https://git.example.org/o/r up=https://git.example.org/u/r
  run -C "$ROOT/repos/two" /x
  check "two remotes: exit 1 (got $RC)" eq "$RC" 1
  check "two remotes: names -H (got $(err))" contains "$(err)" "-H <host>"
  check "two remotes: no curl" no_curl
}

l1_no_login() {
  respond 200 '{}'
  run -H git.example.org /x
  check "no file: exit 1 (got $RC)" eq "$RC" 1
  check "no file: names auth add-key (got $(err))" contains "$(err)" "fj -H git.example.org auth add-key"
  check "no file: no logout (got $(err))" not contains "$(err)" "auth logout"
  check "no file: no curl" no_curl
  app_keys other.example.org tok-dummy-other
  run -H git.example.org /x
  check "other host: exit 1 (got $RC)" eq "$RC" 1
  check "other host: names auth add-key (got $(err))" contains "$(err)" "fj -H git.example.org auth add-key"
  check "other host: no logout (got $(err))" not contains "$(err)" "auth logout"
  check "other host: no curl" no_curl
  run -H http://localhost:3000 /x
  check "http: names auth add-key (got $(err))" contains "$(err)" "fj -H http://localhost:3000/ auth add-key"
  keys '{"hosts":{"localhost:3000":{"type":"Application","token":""}}}'
  run -H http://localhost:3000 /x
  check "http, empty token: exit 1 (got $RC)" eq "$RC" 1
  check "http, empty token: logout names the login's key (got $(err))" contains "$(err)" \
    "fj -H http://localhost:3000/ auth logout localhost:3000, then fj -H http://localhost:3000/ auth add-key"
  check "http, empty token: no curl" no_curl
  keys '{"hosts":{"git.example.org":{"type":"Application","token":""}}}'
  run -H git.example.org /x
  check "empty token: exit 1 (got $RC)" eq "$RC" 1
  check "empty token: names auth logout, then auth add-key (got $(err))" contains "$(err)" \
    "fj -H git.example.org auth logout git.example.org, then fj -H git.example.org auth add-key"
  check "empty token: no curl" no_curl
}

l2_unreadable_login() {
  fj_installed
  printf 'noop' >"$ROOT/fj.mode"
  respond 200 '{}'
  local spec name json want
  for spec in \
    "nojson|{\"hosts\": {|$KEYS" \
    "type|{\"hosts\":{\"git.example.org\":{\"type\":\"Pat\",\"token\":\"tok-dummy-x\"}}}|unknown type" \
    "expiry|{\"hosts\":{\"git.example.org\":$(oauth_json tok-dummy-x '"2100-01-01 00:00:00.0 +00:00:00"')}}|expiry" \
    "lf|{\"hosts\":{\"git.example.org\":{\"type\":\"Application\",\"token\":\"tok-dummy-x\\nX-Injected: yes\"}}}|line break" \
    "cr|{\"hosts\":{\"git.example.org\":{\"type\":\"Application\",\"token\":\"tok-dummy-x\\r\"}}}|line break"; do
    IFS='|' read -r name json want <<<"$spec"
    keys "$json"
    run -H git.example.org /x
    check "$name: exit 1 (got $RC)" eq "$RC" 1
    check "$name: names the file (got $(err))" contains "$(err)" "$KEYS"
    check "$name: says what (got $(err))" contains "$(err)" "$want"
    check "$name: no curl" no_curl
    check "$name: no fj" eq "$(calls fj)" 0
  done
}

e1_http_error() {
  app_keys git.example.org tok-dummy-app
  local spec status body want
  for spec in \
    "404|{\"message\":\"The target couldn't be found.\",\"url\":\"https://git.example.org/api/swagger\"}|forgejo-api: HTTP 404: The target couldn't be found. (the fj login for git.example.org may lack access)" \
    "403|{\"message\":\"token does not have scope\"}|forgejo-api: HTTP 403: token does not have scope (the fj login for git.example.org may lack access)" \
    "404||forgejo-api: HTTP 404 (the fj login for git.example.org may lack access)" \
    "401|{\"message\":\"invalid token\"}|forgejo-api: HTTP 401: invalid token (for a new login, run fj -H git.example.org auth logout git.example.org, then fj -H git.example.org auth add-key)" \
    "422|bad input|forgejo-api: HTTP 422: bad input" \
    "500||forgejo-api: HTTP 500" \
    "302||forgejo-api: HTTP 302"; do
    IFS='|' read -r status body want <<<"$spec"
    respond "$status" "$body"
    run -H git.example.org /x
    check "$status: exit 1 (got $RC)" eq "$RC" 1
    check "$status: message (got $(err))" eq "$(err)" "$want"
    check "$status: nothing on stdout (got $OUT)" eq "$OUT" ""
  done

  app_keys localhost:3000 tok-dummy-app
  respond 401
  run -H http://localhost:3000 /x
  check "401 over http: the URL as -H, the login's key for logout (got $(err))" eq "$(err)" \
    "forgejo-api: HTTP 401 (for a new login, run fj -H http://localhost:3000/ auth logout localhost:3000, then fj -H http://localhost:3000/ auth add-key)"
  app_keys git.example.org tok-dummy-app

  local long
  long=$(printf 'x%.0s' {1..300})
  e1_cleaned 502 $'<html>\n\t<b>Bad\e[31m gateway</b>\r\n</html>' "<html> <b>Bad[31m gateway</b> </html>"
  e1_cleaned 400 '{"message":"  line one\nline\u001b two  "}' "line one line two"
  e1_cleaned 503 "$long" "${long:0:200}"
}

e1_cleaned() { # e1_cleaned <status> <body> <message>
  respond "$1" "$2"
  run -H git.example.org /x
  check "$1: exit 1 (got $RC)" eq "$RC" 1
  check "$1: message (got $(err))" eq "$(err)" "forgejo-api: HTTP $1: $3"
}

e2_curl_fails() {
  app_keys git.example.org tok-dummy-app
  respond 200 '{}'
  echo "curl: (7) Failed to connect to git.example.org port 443" >"$ROOT/curl.fail"
  run -H git.example.org /x
  rm -f "$ROOT/curl.fail"
  check "exit 1 (got $RC)" eq "$RC" 1
  check "curl's message (got $(err))" contains "$(err)" "curl: (7) Failed to connect"
  check "exit code named (got $(err))" contains "$(err)" "exit code 7"
  check "nothing on stdout" eq "$OUT" ""
}

t1_token_hidden() {
  fj_installed
  app_keys git.example.org tok-dummy-app
  respond 200 '{"ok":true}'
  run -H git.example.org /x
  check "success: the header file held the token" grep -qxF "Authorization: token tok-dummy-app" "$ROOT/curl.headers"
  check "success: curl read it from a file" grep -q "^curl .* -H @" "$ROOT/argv.log"
  run -x -H git.example.org /x
  check "bash -x: exit 0 (got $RC, $(err))" eq "$RC" 0
  run -e SSLKEYLOGFILE="$ROOT/keylog" -H git.example.org /x
  check "SSLKEYLOGFILE: exit 0 (got $RC, $(err))" eq "$RC" 0
  check "SSLKEYLOGFILE: not passed to curl (got $(file "$ROOT/curl.sslkeylog"))" \
    eq "$(file "$ROOT/curl.sslkeylog")" unset
  respond 404 '{"message":"not found"}'
  run -H git.example.org /x
  check "error: the header file held the token" grep -qxF "Authorization: token tok-dummy-app" "$ROOT/curl.headers"
  keys "{\"hosts\":{\"git.example.org\":$(oauth_json tok-dummy-old "$PAST")}}"
  printf '%s' "{\"hosts\":{\"git.example.org\":$(oauth_json tok-dummy-new "$FUTURE")}}" >"$ROOT/fj.keys"
  printf 'refresh' >"$ROOT/fj.mode"
  respond 200 '{}'
  run -H git.example.org /x
  check "refresh: the header file held the new token" grep -qxF "Authorization: token tok-dummy-new" "$ROOT/curl.headers"
  keys "{\"hosts\":{\"git.example.org\":$(oauth_json tok-dummy-old "$PAST")}}"
  run -x -H git.example.org /x
  check "refresh under bash -x: exit 0 (got $RC, $(err))" eq "$RC" 0
  keys "{\"hosts\":{\"git.example.org\":$(oauth_json tok-dummy-old "$PAST")}}"
  printf 'fail' >"$ROOT/fj.mode"
  run -H git.example.org /x
  check "failed refresh: exit 1 (got $RC)" eq "$RC" 1
}

o1_oauth_valid() {
  fj_installed
  printf 'noop' >"$ROOT/fj.mode"
  keys "{\"hosts\":{\"git.example.org\":$(oauth_json tok-dummy-valid "$FUTURE")}}"
  respond 200 '{}'
  run -H git.example.org /x
  check "exit 0 (got $RC, $(err))" eq "$RC" 0
  check "token used" grep -qxF "Authorization: token tok-dummy-valid" "$ROOT/curl.headers"
  check "fj not called" eq "$(calls fj)" 0
}

o2_oauth_refreshed() {
  fj_installed
  printf 'refresh' >"$ROOT/fj.mode"
  keys "{\"hosts\":{\"git.example.org\":$(oauth_json tok-dummy-old "$PAST")}}"
  printf '%s' "{\"hosts\":{\"git.example.org\":$(oauth_json tok-dummy-new "$FUTURE")}}" >"$ROOT/fj.keys"
  respond 200 '{"id":7}'
  run -H git.example.org /x
  check "exit 0 (got $RC, $(err))" eq "$RC" 0
  check "body printed, not fj's output (got $OUT)" eq "$OUT" '{"id":7}'
  check "nothing on stderr (got $(err))" eq "$(err)" ""
  check "fj called once, from /, as -H git.example.org whoami (got $(file "$ROOT/fj.log"))" \
    eq "$(file "$ROOT/fj.log")" "/|-H git.example.org whoami"
  check "new token used" grep -qxF "Authorization: token tok-dummy-new" "$ROOT/curl.headers"
  check "old token not used" eq "$(count tok-dummy-old "$ROOT/curl.headers")" 0
  check "keys.json is fj's" eq "$(file "$KEYS")" "$(file "$ROOT/fj.keys")"
  check "keys.json mtime is fj's" eq "$(stat -c %y "$KEYS")" "$(file "$ROOT/fj.mtime")"

  keys "{\"hosts\":{\"localhost:3000\":$(oauth_json tok-dummy-old "$PAST")}}"
  printf '%s' "{\"hosts\":{\"localhost:3000\":$(oauth_json tok-dummy-new "$FUTURE")}}" >"$ROOT/fj.keys"
  run -H http://localhost:3000 /x
  check "http: exit 0 (got $RC, $(err))" eq "$RC" 0
  check "http: fj -H with the URL (got $(file "$ROOT/fj.log"))" \
    eq "$(file "$ROOT/fj.log")" "/|-H http://localhost:3000/ whoami"
}

o3_refresh_fails() {
  fj_installed
  respond 200 '{}'
  keys "{\"hosts\":{\"git.example.org\":$(oauth_json tok-dummy-old "$PAST")}}"
  printf 'fail' >"$ROOT/fj.mode"
  run -H git.example.org /x
  check "fj fails: exit 1 (got $RC)" eq "$RC" 1
  check "fj fails: fj's message (got $(err))" contains "$(err)" "Error: invalid refresh token"
  check "fj fails: names auth logout, then auth add-key (got $(err))" contains "$(err)" \
    "fj -H git.example.org auth logout git.example.org, then fj -H git.example.org auth add-key"
  check "fj fails: fj once" eq "$(calls fj)" 1
  check "fj fails: no curl" no_curl

  printf 'noop' >"$ROOT/fj.mode"
  run -H git.example.org /x
  check "still expired: exit 1 (got $RC)" eq "$RC" 1
  check "still expired: names auth logout, then auth add-key (got $(err))" contains "$(err)" \
    "fj -H git.example.org auth logout git.example.org, then fj -H git.example.org auth add-key"
  check "still expired: fj once" eq "$(calls fj)" 1
  check "still expired: no curl" no_curl

  rm -f "$ROOT/bin/fj"
  run -H git.example.org /x
  check "no fj: exit 1 (got $RC)" eq "$RC" 1
  check "no fj: says fj is missing (got $(err))" contains "$(err)" "fj is not installed"
  check "no fj: no curl" no_curl

  fj_installed
  keys "{\"hosts\":{\"git.example.org\":$(oauth_json tok-dummy-old "$PAST")}}"
  printf '{"hosts":{}}' >"$ROOT/fj.keys"
  printf 'refresh' >"$ROOT/fj.mode"
  run -H git.example.org /x
  check "login dropped: exit 1 (got $RC)" eq "$RC" 1
  check "login dropped: names auth add-key (got $(err))" contains "$(err)" \
    "no fj login for git.example.org after fj's refresh: run fj -H git.example.org auth add-key"
  check "login dropped: no logout (got $(err))" not contains "$(err)" "auth logout"
  check "login dropped: fj once" eq "$(calls fj)" 1
  check "login dropped: no curl" no_curl
}

# tuple <epoch> <offset seconds>: the instant as fj saves expires_at, written
# at that offset.
tuple() {
  local local_time=$(($1 + $2)) d
  d=$(date -u -d "@$local_time" '+%Y %j %H %M %S')
  read -r y j h m s <<<"$d"
  printf '[%d,%d,%d,%d,%d,0,%d,%d,0]' "$y" "$((10#$j))" "$((10#$h))" "$((10#$m))" "$((10#$s))" \
    "$(($2 / 3600))" "$(($2 % 3600 / 60))"
}

o4_expiry_offset() {
  fj_installed
  printf 'noop' >"$ROOT/fj.mode"
  respond 200 '{}'
  local now
  now=$(date +%s)
  keys "{\"hosts\":{\"git.example.org\":$(oauth_json tok-dummy-a "$(tuple $((now - 1800)) 7200)")}}"
  run -H git.example.org /x
  check "past at +02:00: fj called" eq "$(calls fj)" 1
  check "past at +02:00: exit 1, still expired (got $RC)" eq "$RC" 1
  keys "{\"hosts\":{\"git.example.org\":$(oauth_json tok-dummy-b "$(tuple $((now + 1800)) -7200)")}}"
  run -H git.example.org /x
  check "ahead at -02:00: exit 0 (got $RC, $(err))" eq "$RC" 0
  check "ahead at -02:00: fj not called" eq "$(calls fj)" 0
}

x1_data_home() {
  app_keys git.example.org tok-dummy-home
  respond 200 '{}'
  local dir
  for dir in "$ROOT/xdg" "$ROOT/rel"; do
    mkdir -p "$dir/forgejo-cli"
    printf '{"hosts":{"git.example.org":{"type":"Application","token":"tok-dummy-%s"}}}' "${dir##*/}" \
      >"$dir/forgejo-cli/keys.json"
  done
  run -e XDG_DATA_HOME="$ROOT/xdg" -H git.example.org /x
  check "absolute: exit 0 (got $RC, $(err))" eq "$RC" 0
  check "absolute: its login used" grep -qxF "Authorization: token tok-dummy-xdg" "$ROOT/curl.headers"
  run -e XDG_DATA_HOME=rel -H git.example.org /x
  check "relative: exit 0 (got $RC, $(err))" eq "$RC" 0
  check "relative: ~/.local/share used" grep -qxF "Authorization: token tok-dummy-home" "$ROOT/curl.headers"
}

s1_https_only() {
  fj_installed
  printf 'noop' >"$ROOT/fj.mode"
  keys "{\"hosts\":{
    \"git.example.org\":$(oauth_json tok-dummy-1 "$PAST"),
    \"git.example.org:8080\":{\"type\":\"Application\",\"token\":\"tok-dummy-2\"},
    \"localhost:3000\":{\"type\":\"Application\",\"token\":\"tok-dummy-3\"},
    \"127.0.0.2:3000\":{\"type\":\"Application\",\"token\":\"tok-dummy-4\"},
    \"[::1]:3000\":{\"type\":\"Application\",\"token\":\"tok-dummy-5\"},
    \"localhost.example.org\":{\"type\":\"Application\",\"token\":\"tok-dummy-6\"},
    \"127.0.0.1.example.org\":{\"type\":\"Application\",\"token\":\"tok-dummy-7\"},
    \"127.300.0.1\":{\"type\":\"Application\",\"token\":\"tok-dummy-8\"},
    \"127.256.0.1\":{\"type\":\"Application\",\"token\":\"tok-dummy-10\"},
    \"127.255.255.255:3000\":{\"type\":\"Application\",\"token\":\"tok-dummy-11\"},
    \"forge.example.org\":{\"type\":\"Application\",\"token\":\"tok-dummy-9\"}},
    \"aliases\":{\"localhost:4000\":\"forge.example.org\"}}"
  respond 200 '{}'
  local host
  for host in http://git.example.org HTTP://Git.Example.org:80/ http://git.example.org:8080 ws://git.example.org \
    wss://git.example.org ftp://git.example.org ws://localhost:3000 http://localhost.example.org \
    http://127.0.0.1.example.org http://127.300.0.1 http://127.256.0.1 http://localhost:4000; do
    run -H "$host" /x
    check "$host: exit 2 (got $RC, $(err))" eq "$RC" 2
    check "$host: says https (got $(err))" contains "$(err)" https
    check "$host: usage" grep -q '^usage: forgejo-api ' "$ROOT/stderr"
    check "$host: no curl" no_curl
    check "$host: no fj" eq "$(calls fj)" 0
  done
  repo plain origin=http://git.example.org/o/r.git
  run -C "$ROOT/repos/plain" /x
  check "http remote: exit 2 (got $RC, $(err))" eq "$RC" 2
  check "http remote: names -H (got $(err))" contains "$(err)" "-H <host>"
  check "http remote: usage" grep -q '^usage: forgejo-api ' "$ROOT/stderr"
  check "http remote: no curl" no_curl
  check "http remote: no fj" eq "$(calls fj)" 0

  local spec want
  for spec in "http://localhost:3000|http://localhost:3000/api/v1/x" \
    "http://127.0.0.2:3000|http://127.0.0.2:3000/api/v1/x" \
    "http://127.255.255.255:3000|http://127.255.255.255:3000/api/v1/x" "http://[::1]:3000/|http://[::1]:3000/api/v1/x"; do
    IFS='|' read -r host want <<<"$spec"
    run -H "$host" /x
    check "$host: exit 0 (got $RC, $(err))" eq "$RC" 0
    check "$host: url (got $(file "$ROOT/curl.url"))" eq "$(file "$ROOT/curl.url")" "$want"
    check "$host: proto (got $(file "$ROOT/curl.proto"))" eq "$(file "$ROOT/curl.proto")" =http,https
  done
}

u1_arguments_refused() {
  app_keys git.example.org tok-dummy-app
  respond 200 '{}'
  local args argv
  for args in "-H git.example.org" "-H git.example.org /a /b" "-H git.example.org -v /x" \
    "-H git.example.org /x -X" "/x -H" "-H git.example.org -X get /x" "-H git.example.org /a -- /b"; do
    read -ra argv <<<"$args"
    run "${argv[@]}"
    check "$args: exit 2 (got $RC)" eq "$RC" 2
    check "$args: usage (got $(err))" grep -q '^usage: forgejo-api ' "$ROOT/stderr"
    check "$args: no curl" no_curl
  done
  run -H git.example.org -- /x
  check "-- route: exit 0 (got $RC, $(err))" eq "$RC" 0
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
  chmod -R u+w "$HOME" "$ROOT/repos" 2>/dev/null
  rm -rf "$HOME" "$ROOT/repos" "$ROOT/norepo" "$ROOT/xdg" "$ROOT/rel" "$ROOT/bin/fj" "$ROOT/curl.fail"
  mkdir -p "$HOME" "$ROOT/repos"
  if in_cases "$CASE"; then
    "$CASE"
  else
    fail "no such case"
  fi
  if [ "$FAILED" = 0 ]; then echo "PASS $CASE"; else failures=$((failures + 1)); fi
done
[ "$failures" = 0 ]
