#!/usr/bin/env python3
"""Run: python3 claude/dot-claude/hooks/test_block_pr_merge.py"""

import fnmatch
import importlib.util
import json
import os
import re
import subprocess
import sys
import tempfile
import time
import unittest
from collections.abc import Callable
from pathlib import Path
from typing import ClassVar, cast, override

HOOK = Path(__file__).with_name("block_pr_merge.py")
_spec = importlib.util.spec_from_file_location("merge_corpus", HOOK.with_name("merge_corpus.py"))
assert _spec and _spec.loader
corpus = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(corpus)
real_merge = cast("Callable[[str], bool]", corpus.real_merge)
SETTINGS = HOOK.parents[1] / "settings.json"
OPENCODE = HOOK.parents[3] / "opencode/.config/opencode/opencode.jsonc"
SECRET = "SECRET_PLACEHOLDER"  # stands in for a token the real command held

# Body files the commands name as {d}/<file>; HOME is {d}/home, the hook's cwd is {d}.
MERGE_QUERY = 'mutation { mergePullRequest(input: {pullRequestId: "PR_x"}) { clientMutationId } }'
QUEUE_JSON = (
    '{"query": "mutation { enqueuePullRequest(input: {pullRequestId: \\"PR_x\\"})'
    ' { clientMutationId } }"}'
)
BODIES = {
    "merge.graphql": MERGE_QUERY,
    "auto.graphql": (
        "mutation($id: ID!) { enablePullRequestAutoMerge(input: {pullRequestId: $id})"
        " { clientMutationId } }"
    ),
    "queue.json": QUEUE_JSON,
    "read.graphql": "query { viewer { login } }",
    "done.json": '{"status": "completed", "lastMergeSourceCommit": {"commitId": "abc"}}',
    "done3.json": '{"status": 3}',
    "autocomplete.json": '{"autoCompleteSetBy": {"id": "me"}}',
    "comment.json": '{"body": "merge after CI"}',
    "title.json": '{"title": "fix: merge the two lists"}',
    "home/q.graphql": MERGE_QUERY,
    "rel/q.graphql": MERGE_QUERY,
    "aliases.yml": "mm: pr merge --squash\n",
    "other-aliases.yml": "co: pr checkout\n",
    # files that name the merge forms, read without feeding a request
    "hook_source.py": f'QUERY = """{MERGE_QUERY}"""\nBODY = {{"status": "completed"}}\n',
    "settings.json": '{"deny": ["Bash(*mergePullRequest*)"]}',
    "repo-config.md": 'A body holding `"status": "completed"` completes the pull request.\n',
}

AZ_PR = "https://dev.azure.com/o/p/_apis/git/repositories/r/pullrequests/5?api-version=7.1"
AZ_THREAD = (
    "https://dev.azure.com/o/p/_apis/git/repositories/r/pullRequests/5/threads/7?api-version=7.1"
)
FORGEJO_PR = "https://git.example.com/api/v1/repos/o/r/pulls/5"
GITHUB_PR = "https://api.github.com/repos/o/r/pulls/5"
# A merge body as a session writes one: a title and line breaks bring separators into it.
SQUASH = '{"Do": "squash", "MergeTitleField": "feat(hooks): guard; tests & docs (#5)"}'
SQUASH_LINES = '{\n  "Do": "squash",\n  "delete_branch_after_merge": true\n}'
QUOTED_IN_SSH = f"ssh h 'curl -d @b.json -H \"X-Note: $(cat t)\" '\\''{FORGEJO_PR}/merge'\\'''"
INVOKE_PR = "az devops invoke --area git --resource pullRequests --route-parameters pullRequestId=5"


def jq_body(title: str) -> str:
    return f'"$(jq -n --arg t {title} \'{{Do:"squash",MergeTitleField:$t}}\')"'


def written_then(body: str, then: str) -> str:
    """A command that writes *body* to m.sh with a heredoc, then runs *then*."""
    return f"cat > m.sh <<'EOF'\n{body}\nEOF\n{then}"


# Ways to feed the written m.sh to a shell or interpreter that runs its stdin.
STDIN_FORMS = [
    "bash < m.sh",
    "bash <m.sh",
    "bash 0< m.sh",
    "bash < m.sh > out.log 2>&1",
    "bash < m.sh 2>/dev/null",
    "sh -s < m.sh",
    "sh -s -- a b < m.sh",
    # held by the older rule too: every argument of a wrapper counts as run
    "sudo -n bash < m.sh",
    "python3 - < m.sh",
    "python3 - x < m.sh",
    "ssh host < m.sh",
    "ssh -i key -p 22 host < m.sh",
    "ssh -P tag host < m.sh",
    "cat m.sh | bash",
    "cat m.sh | sh -s",
    "cat m.sh | tr -d x | bash",
    "< m.sh tr -d x | bash",
    # behind a wrapper the first shell or interpreter word counts, whatever stands before it
    "cat m.sh | sudo bash",
    "cat m.sh | sudo -u x bash",
    "cat m.sh | env FOO=1 bash",
    "cat m.sh | timeout -s KILL 60 bash",
    "cat m.sh | nice -n 5 bash",
    "cat m.sh | sudo timeout 5 bash",
    "cat m.sh | mise x node@20 -- node",
    "cat m.sh | docker exec -i c bash",
    "cat m.sh | kubectl exec -i p -- bash",
    "cat m.sh | sudo -iu root bash",
    "cat m.sh | sudo -Hu root bash",
    "cat m.sh | sudo -iu root bash -s",
    "cat m.sh | sudo -iuroot bash",
    "cat m.sh | sudo FOO=1 bash",
    "cat m.sh | uv run --index-url u python -",
    "cat m.sh | kubectl exec -i --kubeconfig k p -- bash",
]
STDIN_RUNS = [written_then("gh pr merge 5", form) for form in STDIN_FORMS]

SEPARATOR_FIRST = [
    f"forgejo-api -d '{SQUASH}' /repos/o/r/pulls/5/merge",
    f"forgejo-api -X POST -d '{SQUASH_LINES}' /repos/o/r/pulls/5/merge",
    f"forgejo-api --data='{SQUASH}' /repos/o/r/pulls/5/merge",
    f"curl -s -d '{SQUASH}' {FORGEJO_PR}/merge",
    f"curl -s --data-raw '{SQUASH_LINES}' {FORGEJO_PR}/merge",
    f"curl -s --json '{SQUASH_LINES}' {FORGEJO_PR}/merge",
    f'curl -s -d "$(jq -n \'{{Do: "squash"}}\')" {FORGEJO_PR}/merge',
    f"curl -X POST -H 'Content-Type: application/json; charset=utf-8' {FORGEJO_PR}/merge",
    (
        'forgejo-api -d \'{"Do":"squash","MergeTitleField":"\'"$(git log -1 --format=%s)"\'"}\''
        " /repos/o/r/pulls/5/merge"
    ),
    f"bash -c \"forgejo-api -d '{SQUASH_LINES}' /repos/o/r/pulls/5/merge\"",
    (
        'forgejo-api -d "{\\"Do\\":\\"squash\\",\\"MergeTitleField\\":\\"feat(x): y\\"}"'
        " /repos/o/r/pulls/5/merge"
    ),
    f"curl -X POST --header 'Content-Type: application/json; charset=utf-8' {FORGEJO_PR}/merge",
    *(
        f"forgejo-api {method}-d {jq_body(title)} /repos/o/r/pulls/5/merge"
        for method in ("", "-X POST ")
        for title in ('"my title"', '"fix(x): y"', '"$(git log -1 --format=%s)"')
    ),
    f"curl -s -d {jq_body('"$(git log -1 --format=%s)"')} {FORGEJO_PR}/merge",
    "forgejo-api -X POST -d $(jq -nc '{Do:\"squash\"}') /repos/o/r/pulls/5/merge",
    "forgejo-api -d $(jq -nc '{Do:\"squash\"}') /repos/o/r/pulls/5/merge",
    'forgejo-api -d "$(cat "my body.json")" /repos/o/r/pulls/5/merge',
    "forgejo-api -d `cat b.json` /repos/o/r/pulls/5/merge",
    "forgejo-api -d `cd x; cat b.json` /repos/o/r/pulls/5/merge",
    "forgejo-api -H $(cat host) -X POST -d @b.json /repos/o/r/pulls/5/merge",
    f'curl -sH "Authorization: token $(cat ~/t)" -d \'{{"Do":"squash"}}\' {FORGEJO_PR}/merge',
    f'curl -s -u "me:$(cat ~/t)" -d \'{{"Do":"squash"}}\' {FORGEJO_PR}/merge',
    (
        'curl -sS -X POST -H @<(printf "Authorization: token %s" "$T")'
        f' -d \'{{"Do":"squash"}}\' {FORGEJO_PR}/merge'
    ),
    f'curl -s -w "\n%{{http_code}}" -d \'{{"Do":"squash"}}\' {FORGEJO_PR}/merge',
    f"curl -sd '{SQUASH}' {FORGEJO_PR}/merge",
    f"curl -F 'title=fix(x): y' {FORGEJO_PR}/merge",
    f'curl -s -o "$(mktemp)" -X POST -d \'{{"Do":"squash"}}\' {FORGEJO_PR}/merge',
    f"curl -X POST -w '(%{{http_code}})' -d @b.json {FORGEJO_PR}/merge",
    f"wget --post-data='{SQUASH}' {FORGEJO_PR}/merge",
    'gh api -X PUT -f commit_title="feat(x): y" repos/o/r/pulls/5/merge',
    "gh api -X PUT -f commit_title='fix(x): y' repos/o/r/pulls/5/merge",
    'curl -s -X PUT -d "$(jq -n \'{merge_method:"squash"}\')" "$PR_URL"',
    (
        'bash -c "cd repo; forgejo-api -X POST -d \'{\\"MergeTitleField\\":\\"fix(x): y; z\\"}\''
        ' /repos/o/r/pulls/5/merge"'
    ),
    f"# don't wait\nforgejo-api -d '{SQUASH}' /repos/o/r/pulls/5/merge",
    f"curl -X PUT --max-time $((60 * 2)) {FORGEJO_PR}/merge",
    "forgejo-api -X POST -d $'l1\\nl2 (x)' /repos/o/r/pulls/5/merge",
    'forgejo-api -d $\'{"MergeTitleField":"don\\\'t; stop"}\' /repos/o/r/pulls/5/merge',
    "forgejo-api -X POST 2>&1 /repos/o/r/pulls/5/merge",
]
SPACED_FJ = [
    'fj -H "$(git remote get-url origin | cut -d/ -f3)" pr merge 5',
    'fj -C "$(git rev-parse --show-toplevel)" pr merge 5',
    'fj -C "/home/me/my repo" pr merge 5',
    'fj -C "/srv/a \\"b c\\" d" pr merge 5',
    "bash -c 'fj -C \"/home/me/my repo\" pr merge 5'",
    'echo it\'s; fj -C "/home/me/my repo" pr merge 5',
]
SPACED_GH = ['gh -R "$(git remote get-url origin | cut -d: -f2)" pr merge 5']
SPACED_ALIAS = """gh -R "$(git remote get-url origin | cut -d: -f2)" alias set m 'pr merge'"""
RUN_HEREDOCS = [
    f"bash <<'EOF'\nforgejo-api -d '{SQUASH}' /repos/o/r/pulls/5/merge\nEOF",
    "bash <<'EOF'\nfj -C \"/home/me/my repo\" pr merge 5\nEOF",
]

DENIED = {
    "fj pr merge": [
        "fj pr merge",
        "fj pr merge 5",
        "fj pr merge 5 -M squash -d -t 'feat: x' -m 'why'",
        "fj pr merge o/r#5 --method rebase --delete",
        "fj -H git.example.com pr merge 5",
        "fj --host=git.example.com pr merge 5",
        "fj -C ../repo --style minimal pr merge 5",
        "fj pr -R origin merge 5",
        "fj pr --remote origin -H git.example.com merge 5",
        "~/.local/bin/fj pr merge 5",
        "env FJ_FALLBACK_HOST=git.example.com fj pr merge 5",
        "timeout 30 fj pr merge 5",
        "echo 5 | xargs -n1 fj pr merge",
        "fj pr status 5 --wait && fj pr merge 5",
        "fj pr view 5; fj pr merge 5",
        "fj pr search\nfj pr merge 5",
        "(cd repo && fj pr merge 5)",
        "echo $(fj pr merge 5)",
        "bash -c 'fj pr merge 5'",
        'bash -c "fj pr status 5 && fj -H git.example.com pr merge 5"',
        "bash <<'EOF'\nfj pr merge 5\nEOF",
        "cat > m.sh <<'EOF'\nfj pr merge 5\nEOF\nbash m.sh",
        "python3 - <<'PY'\nimport subprocess\nsubprocess.run(['fj', 'pr', 'merge', '5'])\nPY",
        *SPACED_FJ,
        RUN_HEREDOCS[1],
    ],
    "gh pr merge": [
        "gh pr merge 12",
        "gh pr merge 12 --squash --delete-branch",
        *SPACED_GH,
        "gh -R o/r pr merge 5",
        "gh pr -R o/r merge 5 --squash",
        "gh --repo=o/r pr merge 5",
        "/usr/bin/gh pr merge 5",
        "env GH_TOKEN=x timeout 30 gh pr merge 5 --auto",
        "gh pr checks 5 --watch && gh pr merge 5 --squash",
        "make test || gh pr merge 5",
        "gh pr view 5; gh pr merge 5",
        "gh pr view 5 & gh pr merge 5",
        "gh pr list | head\ngh pr merge 5",
        "echo $(gh pr merge 5)",
        "echo `gh pr merge 5`",
        "(cd repo && gh pr merge 5)",
        "bash -c 'gh pr merge 5'",
        'sh -c "gh pr checks 5 && gh pr merge 5 --squash"',
        "eval 'gh pr merge 5'",
        "gh pr list --json number -q '.[].number' | xargs -n1 gh pr merge",
        "gh pr list -q .[].number | xargs -I{} gh pr merge {} --squash",
        "for n in 1 2; do gh pr merge $n; done",
        "bash <<'EOF'\ngh pr checks 5\ngh pr merge 5\nEOF",
        "FOO=1 bash <<'EOF'\ngh pr merge 5\nEOF",
        "cat <<'EOF' | sh\ngh pr merge 5\nEOF",
        # a heredoc fed to a wrapper, whatever its options
        "sudo -u x bash <<'EOF'\ngh pr merge 5\nEOF",
        "timeout -s KILL 60 bash <<'EOF'\ngh pr merge 5\nEOF",
        "nice -n 5 bash <<'EOF'\ngh pr merge 5\nEOF",
        "ionice -c 3 bash <<'EOF'\ngh pr merge 5\nEOF",
        "stdbuf -oL sh <<'EOF'\ngh pr merge 5\nEOF",
        "setsid bash <<'EOF'\ngh pr merge 5\nEOF",
        "time bash <<'EOF'\ngh pr merge 5\nEOF",
        "env -i PATH=/usr/bin bash <<'EOF'\ngh pr merge 5\nEOF",
        "xargs -I{} bash <<'EOF'\ngh pr merge 5\nEOF",
        "env -S \"bash -e\" <<'EOF'\ngh pr merge 5\nEOF",
        "env --split-string=bash <<'EOF'\ngh pr merge 5\nEOF",
        "env -S \"sh -s\" arg1 <<'EOF'\ngh pr merge 5\nEOF",
        "uv run python - <<'PY'\nimport os\nos.system('gh pr merge 5')\nPY",
        'uv run --no-project --with pyyaml python - <<\'PY\'\nimport subprocess\nsubprocess.run(["gh", "pr", "merge", "5"])\nPY',
        "sudo --user x bash <<'EOF'\ngh pr merge 5\nEOF",
        "mise exec -- bash <<'EOF'\ngh pr merge 5\nEOF",
        "docker exec -i c bash <<'EOF'\ngh pr merge 5\nEOF",
        "flock /tmp/l bash <<'EOF'\ngh pr merge 5\nEOF",
        "if ! python3 - <<'PY'\nimport os\nos.system('gh pr merge 5')\nPY\nthen echo failed; fi",
        "bash -c \"$(cat <<'X'\ngh pr merge 5\nX\n)\"",
        "true;# note: cat <<EOF\ngh pr merge 5\ncat > x.txt <<EOF\nhi\nEOF",
        # a # right after a $( ) close starts no comment
        "cat >/dev/null $(true)#<<A\ncat >/dev/null <<B\nA\ngh pr merge 5\nB",
        'python3 - <<\'PY\'\nimport subprocess\nsubprocess.run(["gh", "pr", "merge", "5"])\nPY',
        "gh pr \\\nmerge 5",
        "gh pr 'merge' 5",
        "gh pr $'merge' 5",
        # a script the command writes and then runs
        "cat > m.sh <<'EOF'\ngh pr merge 5\nEOF\nbash m.sh",
        "cat > m.sh <<'EOF'\ngh pr merge 5\nEOF\nchmod +x m.sh && ./m.sh",
        "cat > m.sh <<'EOF'\ngh pr merge 5\nEOF\nsource m.sh",
        "cat > m.sh <<'EOF'\ngh pr merge 5\nEOF\n. ./m.sh",
        "cat > m.sh <<'EOF'\ngh pr merge 5\nEOF\nenv FOO=1 bash m.sh",
        "cat > m.sh <<'EOF'\ngh pr merge 5\nEOF\nsudo -n bash m.sh",
        "cat > m.sh <<'EOF'\ngh pr merge 5\nEOF\ntimeout 30 bash m.sh",
        "cat > m.sh <<'EOF'\ngh pr merge 5\nEOF\nnohup ./m.sh",
        "cat > m.sh <<'EOF'\ngh pr merge 5\nEOF\nbash -o pipefail m.sh",
        (
            "cat > m.py <<'EOF'\nimport subprocess\n"
            'subprocess.run(["gh", "pr", "merge", "5"])\nEOF\nuv run python m.py'
        ),
        "cat > ${S}/m.sh <<'EOF'\ngh pr merge 5\nEOF\nbash $S/m.sh",
        'cat > s.py <<\'EOF\'\nimport subprocess\nsubprocess.run(["gh", "pr", "merge", "5"])\nEOF\nuv run --with httpx python s.py',
        'cat > land.py <<\'EOF\'\nimport subprocess\nsubprocess.run(["gh", "pr", "merge", "5"])\nEOF\nif python3 land.py; then echo done; fi',
        "cat > x.sh <<'EOF'\ngh pr merge 5\nEOF\nfor i in 1; do bash x.sh; done",
        "cat > x.sh <<'EOF'\ngh pr merge 5\nEOF\n{ bash x.sh; }",
        'cat > x.py <<\'EOF\'\nimport subprocess\nsubprocess.run(["gh", "pr", "merge", "5"])\nEOF\npoetry run python x.py',
        'cat > "$D"/x.sh <<\'EOF\'\ngh pr merge 5\nEOF\nbash "$D"/x.sh',
        # a script the command writes and feeds to a shell through stdin
        *STDIN_RUNS,
        # a << whose delimiter line never comes opens no heredoc
        'echo "use <<EOF for heredocs"\ngh pr merge 5',
        "x=$((1<<3))\ngh pr merge 5",
        "# note: cat <<EOF\ngh pr merge 5",
        "# note: cat <<EOF\ngh pr merge 5\ncat > x.txt <<EOF\nhi\nEOF",
        'echo "use <<EOF here"\ngh pr merge 5\ncat > x.txt <<EOF\nhi\nEOF',
    ],
    "pulls/<n>/merge": [
        "gh api -X PUT repos/o/r/pulls/5/merge",
        "gh api -X PUT \\\n  repos/o/r/pulls/5/merge",
        "gh api --method PUT repos/o/r/pulls/5/merge -f merge_method=squash",
        "gh api --method=PUT repos/o/r/pulls/5/merge",
        "gh api -XPUT 'repos/{owner}/{repo}/pulls/'$PR'/merge'",
        "gh api repos/o/r/pulls/5/merge -f merge_method=squash",
        "gh api repos/o/r/pulls/5/merge --input {d}/comment.json",
        "gh api -X POST repos/o/r/merges -f base=main -f head=feature",
        'EP=$(cat {d}/ep); gh api -X PUT "$EP" -f merge_method=squash',
        'curl -X PUT -H "Authorization: Bearer $TOKEN" https://api.github.com/repos/o/r/pulls/5/merge',
        'curl -s -d \'{"merge_method":"squash"}\' https://api.github.com/repos/o/r/pulls/5/merge',
        "wget -q --method=PUT https://api.github.com/repos/o/r/pulls/5/merge",
        "curl --request POST https://api.github.com/repos/o/r/merges -d @{d}/comment.json",
        'bash -c "gh api -X PUT repos/o/r/pulls/5/merge"',
        # Forgejo's route, through forgejo-api
        "forgejo-api -X POST /repos/o/r/pulls/5/merge",
        "forgejo-api -XPOST /repos/o/r/pulls/5/merge",
        "forgejo-api /repos/o/r/pulls/5/merge -X POST",
        "forgejo-api --method POST /repos/o/r/pulls/5/merge",
        "forgejo-api --method=POST repos/o/r/pulls/$N/merge",
        "forgejo-api -X DELETE /repos/o/r/pulls/5/merge",
        'forgejo-api -H git.example.com -d \'{"Do":"squash"}\' /repos/o/r/pulls/5/merge',
        "forgejo-api /repos/o/r/pulls/5/merge -d @{d}/comment.json",
        'forgejo-api --data=\'{"Do":"rebase"}\' /repos/o/r/pulls/5/merge',
        'forgejo-api -d @- /repos/o/r/pulls/5/merge <<\'EOF\'\n{"Do": "squash"}\nEOF',
        'echo \'{"Do":"squash"}\' | forgejo-api -d @- /repos/o/r/pulls/5/merge',
        "~/.local/bin/forgejo-api -X POST /repos/o/r/pulls/5/merge",
        "env XDG_DATA_HOME=/srv/x forgejo-api -X POST /repos/o/r/pulls/5/merge",
        "forgejo-api /repos/o/r/pulls/5 && forgejo-api -X POST /repos/o/r/pulls/5/merge",
        "bash -c 'forgejo-api -X POST /repos/o/r/pulls/5/merge'",
        # and through curl
        f'curl -X POST -H "Authorization: token $TOKEN" {FORGEJO_PR}/merge',
        f'curl -s {FORGEJO_PR}/merge -d \'{{"Do":"squash"}}\'',
        f'curl -s --json \'{{"Do":"squash"}}\' {FORGEJO_PR}/merge',
        f"curl -X DELETE {FORGEJO_PR}/merge",
        f"curl -sX PUT {GITHUB_PR}/merge",
        f"curl -sSXPUT {GITHUB_PR}/merge",
        f"curl -sX DELETE {GITHUB_PR}/merge",
        "gh api -iX PUT repos/o/r/pulls/5/merge",
        "gh api -iXPUT repos/o/r/pulls/5/merge",
        'forgejo-api -X POST "/repos/o/r/pulls/${url##*/}/merge"',
        'gh api -X PUT "repos/o/r/pulls/${url##*/}/merge"',
        "cat > m.sh <<'EOF'\nforgejo-api -X POST /repos/o/r/pulls/5/merge\nEOF\nbash m.sh",
        *SEPARATOR_FIRST,
        RUN_HEREDOCS[0],
        f"bash <<'EOF'\necho it's\nEOF\n{QUOTED_IN_SSH}",
        f"cat > b.sh <<'EOF'\necho it's\nEOF\ncat > a.sh <<'EOF'\n{QUOTED_IN_SSH}\nEOF\nbash b.sh; bash a.sh",
    ],
    "GraphQL": [
        f"gh api graphql -f query='{MERGE_QUERY}'",
        (
            "gh api graphql -f query='mutation($id: ID!) { enablePullRequestAutoMerge(input:"
            " {pullRequestId: $id}) { clientMutationId } }' -f id=PR_x"
        ),
        (
            'gh api graphql -f query=\'mutation { enqueuePullRequest(input: {pullRequestId: "PR_x"})'
            " { clientMutationId } }'"
        ),
        "gh api graphql -F query=@{d}/merge.graphql",
        'gh api graphql -f query="$(cat {d}/merge.graphql)" -f id=PR_x',
        'gh api graphql -f query="$(< {d}/auto.graphql)" -F prId="$PR_ID"',
        'Q=$(cat {d}/merge.graphql); gh api graphql -f query="$Q" -f id=PR_x',
        "gh api --input {d}/queue.json graphql",
        "gh api --input={d}/queue.json graphql",
        "gh api -iF query=@{d}/merge.graphql graphql",
        "cat {d}/merge.graphql | gh api graphql -F query=@-",
        "jq -n --rawfile q {d}/merge.graphql '{query:$q}' | gh api graphql --input -",
        (
            'curl -s -H "Authorization: bearer $TOKEN" -X POST -d @{d}/queue.json'
            " https://api.github.com/graphql"
        ),
        'curl -s -X POST -d "$(cat {d}/queue.json)" https://api.github.com/graphql',
        "gh api graphql -F query=@~/q.graphql",
        "gh api graphql -F query=@$HOME/q.graphql",
        "gh api graphql -F query=@rel/q.graphql",
        # a body the request reads from stdin: a heredoc, a here-string, a redirect
        f"gh api graphql --input - <<'EOF'\n{QUEUE_JSON}\nEOF",
        f"gh api graphql -F query=@- <<EOF\n{MERGE_QUERY}\nEOF",
        f"cat <<'EOF' | gh api graphql -F query=@-\n{MERGE_QUERY}\nEOF",
        f"curl -s -X POST -d @- https://api.github.com/graphql <<'EOF'\n{MERGE_QUERY}\nEOF",
        f"gh api graphql -F query=@- <<< '{MERGE_QUERY}'",
        "gh api graphql --input - < {d}/queue.json",
        # a body file the command writes from a heredoc first
        f"tee q2.graphql <<'EOF' >/dev/null\n{MERGE_QUERY}\nEOF\ngh api graphql -F query=@q2.graphql",
        f"cat > q.json <<'EOF'\n{QUEUE_JSON}\nEOF\ngh api graphql --input q.json",
        f'tmp=$(mktemp); cat > "$tmp" <<\'EOF\'\n{MERGE_QUERY}\nEOF\ngh api graphql -F query=@"$tmp"',
        f"cat > ~/q.json <<'EOF'\n{QUEUE_JSON}\nEOF\ngh api graphql --input ~/q.json",
        f"cat > $HOME/q2.json <<'EOF'\n{QUEUE_JSON}\nEOF\ngh api graphql --input ~/q2.json",
        # a body file assigned to an exported or declared variable first
        'export Q=$(cat {d}/merge.graphql); gh api graphql -f query="$Q"',
        'declare -x Q=$(cat {d}/merge.graphql); gh api graphql -f query="$Q"',
    ],
    "a gh alias that merges": [
        "gh alias set mm 'pr merge --squash'",
        "gh alias set mm 'pr -R o/r merge'",
        SPACED_ALIAS,
        "gh alias set --clobber am 'api graphql -f query=mutation{enablePullRequestAutoMerge}'",
        "gh alias import {d}/aliases.yml",
        "gh alias import - <<'EOF'\nmm: pr merge --squash\nEOF",
    ],
    "az repos pr update --status completed": [
        "az repos pr update --id 5 --status completed",
        "az repos pr update \\\n  --id 5 \\\n  --status completed",
        "az repos pr update --id 5 --status=completed",
        "az repos pr update --id 5 --stat Completed",
        "git push && az repos pr update --id 5 --status completed --squash",
        "az repos pr update --id 5 --title 'fix(x): y' --status completed",
        "az repos pr update --id 5 --title 'fix(x): y' --stat Completed",
    ],
    "--auto-complete": [
        "az repos pr update --id 5 --auto-complete true",
        "az repos pr update --id 5 --auto-complete",
        "az repos pr update --id 5 --auto-comp true",
        "az repos pr create --title 'fix: x' --source-branch f --auto-complete true",
        "az repos pr create --source-branch f --auto-comp",
        "az repos pr create --title 'fix(x): y' --source-branch f --auto-comp",
        "az repos pr create --source-branch f \\\n  --auto-complete true",
    ],
    "Azure DevOps pull request completion": [
        f"az rest --method patch --uri '{AZ_PR}' --body '{{\"status\": \"completed\"}}'",
        f"az rest --method patch --uri '{AZ_PR}' --body '{{\"status\": 3, \"x\": {{}}}}'",
        f"az rest --method patch --uri '{AZ_PR}' --body '{{\"autoCompleteSetBy\": {{\"id\": 1}}}}'",
        f"az rest --method patch --uri '{AZ_PR}' --body @{{d}}/done.json",
        f"az rest --method patch --uri '{AZ_PR}' --body \"$(cat {{d}}/done.json)\"",
        'BODY=$(cat {d}/done.json); az rest --method patch --uri "$PRURL" --body "$BODY"',
        'az rest --method patch --uri "$PRURL" --body \'{"status":"completed"}\'',
        f"{INVOKE_PR} project=p repositoryId=r --http-method PATCH --in-file {{d}}/done.json",
        f"{INVOKE_PR} --http-m PATCH --in-f {{d}}/autocomplete.json",
        (
            f"curl -s -u \":$PAT\" -X PATCH -H 'Content-Type: application/json' -d @{{d}}/done3.json"
            f" '{AZ_PR}'"
        ),
        (
            f"curl -s -u :{SECRET} -X PATCH -d @{{d}}/done.json"
            f" '{AZ_PR.replace('pullrequests', 'PullRequests')}'"
        ),
        f"curl -s -X PATCH -d@{{d}}/done.json '{AZ_PR}'",
        'bash -c "curl -s -X PATCH -d \\"\\$(cat {d}/done.json)\\" \\$PRURL"',
        f"az rest --method patch --uri '{AZ_PR}' --body @- <<'EOF'\n{{\"status\": \"completed\"}}\nEOF",
        f'curl -s -X PATCH -d @- \'{AZ_PR}\' <<EOF\n{{"autoCompleteSetBy": {{"id": "me"}}}}\nEOF',
        # a literal URL in another command does not name this one's target
        (
            "curl -s https://dev.azure.com/o/_apis/connectionData;"
            ' bash -c "curl -s -X PATCH -d \\"\\$(cat {d}/done.json)\\" \\$PRURL"'
        ),
        # a body file the command writes from a heredoc first
        (
            'cat > "$S/b.json" <<\'EOF\'\n{"status": "completed"}\nEOF\n'
            f"az rest --method patch --uri '{AZ_PR}' --body @\"$S/b.json\""
        ),
        (
            'cat > "$D"/b.json <<\'EOF\'\n{"status": "completed"}\nEOF\n'
            f"az rest --method patch --uri '{AZ_PR}' --body @\"$D\"/b.json"
        ),
        (
            'cat > $D/"b.json" <<\'EOF\'\n{"status": "completed"}\nEOF\n'
            f"az rest --method patch --uri '{AZ_PR}' --body @$D/\"b.json\""
        ),
        (
            'cat > b2.json <<\'EOF\'\n{"status": "completed",\nEOF\n'
            "cat >> b2.json <<'EOF'\n\"x\": 1}\nEOF\n"
            f"az rest --method patch --uri '{AZ_PR}' --body @b2.json"
        ),
        (
            'tee b3.json <<\'EOF\' >/dev/null\n{"status": "completed",\nEOF\n'
            "tee -a b3.json <<'EOF' >/dev/null\n\"x\": 1}\nEOF\n"
            f"az rest --method patch --uri '{AZ_PR}' --body @b3.json"
        ),
        (
            "cat > m.sh <<'EOF'\ncat > in.json <<'X'\n"
            '{"status": "completed"}\nX\n'
            f"az rest --method patch --uri '{AZ_PR}' --body @in.json\nEOF\nbash m.sh"
        ),
        # a script that rewrites a body file does not hide what the command wrote first
        (
            'cat > b.json <<\'EOF\'\n{"status": "completed"}\nEOF\n'
            "cat > m.sh <<'EOF'\ncat > b.json <<'X'\n"
            '{"title": "x"}\nX\nEOF\nbash m.sh\n'
            f"az rest --method patch --uri '{AZ_PR}' --body @b.json"
        ),
        (
            'cat > body.json <<\'EOF\'\n{"status": "completed"}\nEOF\n'
            f"az rest --method patch --uri '{AZ_PR}' --body @body.json"
        ),
        (
            "cat >> body3.json <<'EOF'\n{\"status\": 3}\nEOF\n"
            f"curl -s -X PATCH -d @body3.json '{AZ_PR}'"
        ),
        (
            'cat >body4.json <<\'EOF\'\n{"status": "completed"}\nEOF\n'
            f"curl -s -X PATCH -d @body4.json '{AZ_PR}'"
        ),
        (
            'cat <<\'EOF\' > {d}/w.json\n{"autoCompleteSetBy": {"id": "me"}}\nEOF\n'
            f"{INVOKE_PR} --http-method PATCH --in-file {{d}}/w.json"
        ),
    ],
}

PASSES = [
    # gh pr forms that read, open, edit, review or comment
    "gh pr view 12",
    "gh pr view 3 --json state,mergeable,mergedAt,autoMergeRequest,mergeStateStatus",
    "gh pr list --state merged",
    "gh pr checks 12 --watch",
    "gh pr diff 3",
    "gh pr status",
    "gh pr update-branch 2578 && sleep 5 && gh pr view 2578 --json headRefOid,mergeStateStatus",
    "gh pr create --title 'fix: merge the two lists' --body-file body.md",
    "gh pr edit 12 --title 'feat: merge queue docs'",
    "gh pr comment 5 --body 'ready to merge once CI is green'",
    "gh pr review 5 --approve",
    "gh -R o/merge-tool pr view 3",
    # GitHub REST reads and writes that cannot merge
    "gh api repos/o/r/pulls/5/merge",
    "gh api -X GET repos/o/r/pulls/5/merge",
    "curl -s https://api.github.com/repos/o/r/pulls/5/merge",
    "gh api -X POST repos/o/r/pulls/5/comments -f body='merge after CI'",
    "gh api -X POST repos/o/r/pulls/5/reviews --input {d}/comment.json",
    "gh api -X PATCH repos/o/r -f allow_merge_commit=false -f allow_squash_merge=true",
    "gh repo edit o/r --enable-squash-merge --enable-merge-commit=false --delete-branch-on-merge",
    # fj pr forms that read, open, edit, review or comment
    "fj pr view 5",
    "fj pr view 5 comments",
    "fj -H git.example.com pr view 5",
    "fj pr -R origin view 5 files",
    "fj pr search --state closed",
    "fj pr list",
    "fj pr status 5 --wait",
    "fj pr checkout 5",
    "fj pr create 'fix: merge the two lists' --body-file body.md",
    "fj pr comment 5 'ready to merge once the owner agrees'",
    "fj pr edit 5 title 'feat: merge queue docs'",
    "fj pr review 5",
    "fj pr close 5 -w superseded",
    "fj repo view o/merge-tool",
    "cat > notes.md <<'EOF'\nRun `fj pr merge 5` when the owner says so.\nEOF",
    # Forgejo REST reads and writes that cannot merge
    "forgejo-api /repos/o/r/pulls/5",
    "forgejo-api /repos/o/r/pulls/5/merge",
    "forgejo-api -H git.example.com -X GET /repos/o/r/pulls/5/merge",
    f"curl -s {FORGEJO_PR}/merge",
    f'curl -s -o /dev/null -w "%{{http_code}}" -H "Authorization: token $TOKEN" {FORGEJO_PR}/merge',
    'forgejo-api -X POST -d \'{"body": "merge after CI"}\' /repos/o/r/issues/5/comments',
    (
        "forgejo-api -d @- /repos/o/r/issues/5/comments <<'EOF'\n"
        '{"body": "the owner runs fj pr merge 5"}\nEOF'
    ),
    "forgejo-api -X PATCH -d '{\"allow_squash_merge\": true}' /repos/o/r",
    # a write, then a read of the merge route in a command of its own
    (
        'forgejo-api -d \'{"body": "x (y)"}\' /repos/o/r/issues/5/comments\n'
        "forgejo-api /repos/o/r/pulls/5/merge"
    ),
    "forgejo-api /repos/o/r/issues/5/comments -d @c.json; forgejo-api /repos/o/r/pulls/5/merge",
    (
        'forgejo-api -d "$(jq -n --arg b "x (y)" \'{body:$b}\')" /repos/o/r/issues/5/comments'
        " && forgejo-api /repos/o/r/pulls/5/merge"
    ),
    (
        "bash -c 'forgejo-api -d @c.json /repos/o/r/issues/5/comments;"
        " forgejo-api /repos/o/r/pulls/5/merge'"
    ),
    f"curl -X POST -d @c.json $(cat url); curl -s {FORGEJO_PR}/merge",
    "docker compose up -d\nforgejo-api /repos/o/r/pulls/5/merge",
    f"sort -d\ncurl -s {FORGEJO_PR}/merge",
    'forgejo-api -H "$(git remote get-url origin | cut -d/ -f3)" /repos/o/r/pulls/5/merge',
    f"curl -sX GET {FORGEJO_PR}/merge",
    f"curl -XGET {FORGEJO_PR}/merge",
    f"curl -sXGET {FORGEJO_PR}/merge",
    f"curl -sSXGET {FORGEJO_PR}/merge",
    "gh api -iX GET repos/o/r/pulls/5/merge",
    'forgejo-api "/repos/o/r/pulls/${url##*/}/merge"',
    f"curl -s -H'X-Token: abc' {FORGEJO_PR}/merge",
    'fj -C "/home/me/my repo" pr view 5',
    # GraphQL reads, and body files that hold no mutation or cannot be read
    (
        'gh api graphql -f query=\'query { repository(owner: "o", name: "r")'
        " { pullRequest(number: 5) { mergeable } } }'"
    ),
    "gh api graphql -F query=@{d}/read.graphql",
    "gh api graphql -F query=@{d}/missing.graphql",
    'gh api graphql -F query=@"$S/q.graphql"',
    "gh api graphql -F query=@bad\x00path",
    # files that name a merge form, printed without feeding a request
    "cat {d}/hook_source.py | head; gh pr view 5",
    "cat {d}/settings.json | head -3; gh pr list",
    'cat {d}/repo-config.md | grep -n status; curl -s "$URL"',
    # a variable read from a file that the request does not use
    "Q=$(cat {d}/queue.json); gh api graphql -F query=@{d}/read.graphql",
    # git's own merge commands, and paths or names with merge next to a variable
    "git merge --ff-only origin/main",
    "git merge-base HEAD origin/main",
    "git merge-tree --write-tree main feature",
    "git branch --merged main | grep guard",
    (
        'M=/home/someone/Repos/x\ncd "$M"\ngit pull --ff-only -q origin main'
        ' && echo "main: $(git log --oneline -1)"'
    ),
    'gh pr view 5 --json state > "$S/merge-check.txt"; git merge --ff-only origin/main',
    'for h in pre-commit pre-merge-commit; do cp hook "$S/hooks/$h"; done',
    # completed anywhere but in an Azure pull request completion
    (
        "for i in $(seq 30); do s=$(gh run view 1 --json status -q .status);"
        ' [ "$s" = completed ] && break; sleep 10; done'
    ),
    "gh run list --status completed --limit 5",
    "az repos pr update --id 5 --status active",
    "S=active; az repos pr update --id 5 --status $S",
    "az repos pr update --id 5 --auto-complete false",
    "az repos pr update --id 5 --auto-complete=0 --title 'fix: x'",
    "az repos pr create --title 'fix: x' --source-branch f",
    "az repos pr create --title x --source-branch f --auto-complete false",
    "az repos pr show --id 5 --query status",
    f"curl -s -u \":$PAT\" -X PATCH -d '{{\"status\": 3}}' '{AZ_THREAD}'",
    (
        "az devops invoke --area git --resource pullRequestThreads --route-parameters"
        " pullRequestId=5 --http-method PATCH --in-file {d}/done3.json"
    ),
    (
        'curl -s -X PATCH -H "Authorization: Bearer $TOKEN" -d \'{"status":"completed"}\''
        " https://api.github.com/repos/o/r/check-runs/9"
    ),
    # out of scope by decision: a literal URL in a header beside a target from a variable
    (
        "curl -s -X PATCH -H 'Referer: https://dev.azure.com/o'"
        ' -d \'{"status": "completed"}\' "$PRURL"'
    ),
    f"az rest --method patch --uri '{AZ_PR}' --body @{{d}}/title.json",
    # a write toward Home Assistant with a variable in the body and the URL
    (
        'for a in bedroom hall; do curl -s -o /dev/null -w "$a %{http_code}\\n" -X POST'
        f' -H "Authorization: Bearer {SECRET}" -H "Content-Type: application/json"'
        ' -d "{\\"area\\":\\"$a\\"}" "$HA_URL/api/services/script/heating_resume"; done'
    ),
    # heredoc bodies that are only data, or written to a file nothing sends or runs
    "cat > notes.md <<'EOF'\nRun `gh pr merge 5` when the owner says so; `$VAR` stays.\nEOF",
    "git commit -q -F - <<'EOF'\nfix(hooks): refuse gh pr merge in chained commands\nEOF",
    (
        "git commit -m \"$(cat <<'EOF'\ndocs: az repos pr update --status completed is the"
        " owner's\nEOF\n)\""
    ),
    (
        "cat > {d}/brief.md <<'EOF' && echo written\n"
        "curl -X PUT https://api.github.com/repos/o/r/pulls/5/merge\nEOF"
    ),
    f"tee q.graphql <<'EOF'\n{MERGE_QUERY}\nEOF",
    "cat > notes.md <<'EOF' && bash lint.sh notes.md\nRun gh pr merge 5 later.\nEOF",
    "cat > notes#1.md <<'EOF'\nRun gh pr merge 5 later.\nEOF",
    "cat > cases.txt <<'EOF'\ngh pr merge 5\nEOF\npython3 harness.py cases.txt",
    # a written script without a merge, fed through stdin
    *(written_then("gh pr view 5", form) for form in STDIN_FORMS),
    # a written file fed through stdin to a runner that has a script of its own, to a command
    # that is no runner, or on a descriptor other than stdin
    written_then("gh pr merge 5", "python3 harness.py < m.sh"),
    written_then("gh pr merge 5", "python3 -s harness.py < m.sh"),
    written_then("gh pr merge 5", "cat m.sh | python3 harness.py"),
    written_then("gh pr merge 5", "bash lint.sh < m.sh"),
    written_then("gh pr merge 5", "bash -c 'wc -l' < m.sh"),
    written_then("gh pr merge 5", "ssh host wc -l < m.sh"),
    written_then("gh pr merge 5", "cat m.sh | wc -l"),
    written_then("gh pr merge 5", "bash 3< m.sh"),
    # gh pr create and edit inside a chain
    "git push -u origin HEAD && gh pr create --title 'fix: x' --body-file body.md",
    "gh pr edit 5 --title 'fix: y' && gh pr view 5",
    # request bodies from stdin that cannot merge, and a PR body that only mentions one
    'gh api graphql --input - <<\'EOF\'\n{"query": "query { viewer { login } }"}\nEOF',
    "gh pr create --title 'fix: x' --body-file - <<'EOF'\nRun gh pr merge after review.\nEOF",
    (
        "gh pr create --title \"Pin node version\" --body-file - <<'EOF'\n"
        "The owner runs gh pr merge 5 after review.\nEOF"
    ),
    'gh api -X POST repos/o/r/issues/5/comments --input - <<< \'{"body": "merge after CI"}\'',
    # gh aliases that do not merge
    "gh alias set co 'pr checkout'",
    "gh alias set prs 'pr list --search merged'",
    "gh alias list",
    "gh alias import {d}/other-aliases.yml",
    "grep -rn mergePullRequest claude/dot-claude/hooks",
    "az boards work-item update --id 5 --discussion 'needs the mergePullRequest scope'",
    "echo 'status: completed'",
]

NOT_DETECTED = {
    "gh api graphql -F query=@{d}/merge.graphql",
    'gh api graphql -f query="$(cat {d}/merge.graphql)" -f id=PR_x',
    'gh api graphql -f query="$(< {d}/auto.graphql)" -F prId="$PR_ID"',
    'Q=$(cat {d}/merge.graphql); gh api graphql -f query="$Q" -f id=PR_x',
    "gh api --input {d}/queue.json graphql",
    "gh api --input={d}/queue.json graphql",
    "gh api -iF query=@{d}/merge.graphql graphql",
    "cat {d}/merge.graphql | gh api graphql -F query=@-",
    "jq -n --rawfile q {d}/merge.graphql '{query:$q}' | gh api graphql --input -",
    (
        'curl -s -H "Authorization: bearer $TOKEN" -X POST -d @{d}/queue.json'
        " https://api.github.com/graphql"
    ),
    'curl -s -X POST -d "$(cat {d}/queue.json)" https://api.github.com/graphql',
    "gh api graphql -F query=@~/q.graphql",
    "gh api graphql -F query=@$HOME/q.graphql",
    "gh api graphql -F query=@rel/q.graphql",
    "gh api graphql --input - < {d}/queue.json",
    "gh alias import {d}/aliases.yml",
    f"az rest --method patch --uri '{AZ_PR}' --body @{{d}}/done.json",
    f"az rest --method patch --uri '{AZ_PR}' --body \"$(cat {{d}}/done.json)\"",
    'BODY=$(cat {d}/done.json); az rest --method patch --uri "$PRURL" --body "$BODY"',
    f"{INVOKE_PR} project=p repositoryId=r --http-method PATCH --in-file {{d}}/done.json",
    f"{INVOKE_PR} --http-m PATCH --in-f {{d}}/autocomplete.json",
    (
        f"curl -s -u \":$PAT\" -X PATCH -H 'Content-Type: application/json' -d @{{d}}/done3.json"
        f" '{AZ_PR}'"
    ),
    (
        f"curl -s -u :{SECRET} -X PATCH -d @{{d}}/done.json"
        f" '{AZ_PR.replace('pullrequests', 'PullRequests')}'"
    ),
    f"curl -s -X PATCH -d@{{d}}/done.json '{AZ_PR}'",
    'bash -c "curl -s -X PATCH -d \\"\\$(cat {d}/done.json)\\" \\$PRURL"',
    (
        "curl -s https://dev.azure.com/o/_apis/connectionData;"
        ' bash -c "curl -s -X PATCH -d \\"\\$(cat {d}/done.json)\\" \\$PRURL"'
    ),
    'export Q=$(cat {d}/merge.graphql); gh api graphql -f query="$Q"',
    'declare -x Q=$(cat {d}/merge.graphql); gh api graphql -f query="$Q"',
    # the script written as ${S}/m.sh and run as $S/m.sh
    "cat > ${S}/m.sh <<'EOF'\ngh pr merge 5\nEOF\nbash $S/m.sh",
    f"cat > $HOME/q2.json <<'EOF'\n{QUEUE_JSON}\nEOF\ngh api graphql --input ~/q2.json",
    "forgejo-api -X DELETE /repos/o/r/pulls/5/merge",
    f"curl -X DELETE {FORGEJO_PR}/merge",
    *(command for command in SEPARATOR_FIRST if re.search(r"[;\n|&]", command)),
    f"curl -F 'title=fix(x): y' {FORGEJO_PR}/merge",
    'curl -s -X PUT -d "$(jq -n \'{merge_method:"squash"}\')" "$PR_URL"',
    *SPACED_FJ,
    *SPACED_GH,
    SPACED_ALIAS,
    *RUN_HEREDOCS,
    "gh api -iX PUT repos/o/r/pulls/5/merge",
    "gh api -iXPUT repos/o/r/pulls/5/merge",
    f"curl -sX PUT {GITHUB_PR}/merge",
    f"curl -sSXPUT {GITHUB_PR}/merge",
    f"curl -sX DELETE {GITHUB_PR}/merge",
    # a cat heredoc fed to a shell's -c, which the detector strips as data
    "bash -c \"$(cat <<'X'\ngh pr merge 5\nX\n)\"",
    # a written script fed to a runner through stdin, which the detector strips as data
    *STDIN_RUNS,
}


def payload(command: str, cwd: str) -> str:
    return json.dumps({"tool_input": {"command": command}, "cwd": cwd})


def run_hook(raw: str, home: str) -> subprocess.CompletedProcess[str]:
    """The hook run on raw hook input *raw* with HOME at *home*; it must exit 0."""
    return subprocess.run(
        [sys.executable, "-I", str(HOOK)],
        input=raw,
        capture_output=True,
        text=True,
        check=True,
        env=dict(os.environ, HOME=home),
    )


def output(stdout: str) -> dict[str, dict[str, str] | str]:
    """The JSON object the hook printed, empty when it printed nothing."""
    return cast("dict[str, dict[str, str] | str]", json.loads(stdout)) if stdout.strip() else {}


def decision(stdout: str) -> dict[str, str] | None:
    out = output(stdout).get("hookSpecificOutput")
    if not isinstance(out, dict):
        return None
    assert out["hookEventName"] == "PreToolUse"
    return out


class BlockPrMerge(unittest.TestCase):
    tmp: ClassVar[tempfile.TemporaryDirectory[str]]
    d: ClassVar[str]

    @classmethod
    @override
    def setUpClass(cls) -> None:
        cls.tmp = tempfile.TemporaryDirectory()
        cls.d = cls.tmp.name
        for name, body in BODIES.items():
            path = Path(cls.d, name)
            path.parent.mkdir(parents=True, exist_ok=True)
            _ = path.write_text(body)

    @classmethod
    @override
    def tearDownClass(cls) -> None:
        cls.tmp.cleanup()

    def stdout(self, command: str) -> str:
        raw = payload(command.replace("{d}", self.d), self.d)
        return run_hook(raw, f"{self.d}/home").stdout

    def decide(self, command: str) -> dict[str, str] | None:
        return decision(self.stdout(command))

    def test_denied(self):
        for form, commands in DENIED.items():
            for command in commands:
                with self.subTest(command=command):
                    out = self.decide(command)
                    assert out is not None, f"not denied: {command!r}"
                    self.assertEqual(out["permissionDecision"], "deny")
                    self.assertIn(form, out["permissionDecisionReason"])

    def test_passes(self):
        for command in PASSES:
            with self.subTest(command=command):
                self.assertEqual(self.stdout(command), "")

    def test_the_corpus_detector_flags_the_denied_forms_it_can_read(self):
        denied = [command for commands in DENIED.values() for command in commands]
        self.assertLessEqual(NOT_DETECTED, set(denied))
        for command in denied:
            with self.subTest(command=command):
                self.assertEqual(real_merge(command), command not in NOT_DETECTED)
        for command in PASSES:
            with self.subTest(command=command):
                self.assertFalse(real_merge(command))

    def test_the_reason_reminds_and_names_the_form(self):
        out = self.decide("gh pr checks 5 && gh pr merge 5")
        assert out is not None
        self.assertEqual(
            out["permissionDecisionReason"],
            (
                "Merging or completing a pull request is the owner's decision (merge_policy). Leave"
                " the PR open, report its state and what is left, and stop. Do not look for another"
                " way to merge, complete or auto-complete it. (found: gh pr merge)"
            ),
        )

    def test_a_rest_refusal_names_no_platform(self):
        out = self.decide("forgejo-api -X POST /repos/o/r/pulls/5/merge")
        assert out is not None
        self.assertIn(
            "(found: a REST merge (pulls/<n>/merge, /merges or merge_method))",
            out["permissionDecisionReason"],
        )

    def test_an_empty_command_passes(self):
        self.assertEqual(self.stdout(""), "")

    def test_long_commands_are_judged_within_a_second(self):
        assignments = "\n".join(f"V{n}=$(cat {{d}}/read.graphql)" for n in range(3000))
        chain = " &&\n".join(f"gh pr view {n} --json state" for n in range(1000))
        quotes = "# merge\n" + "echo \"$(date) 'x; y'\"\n" * 2000
        for command in (assignments + '\ngh api graphql -f query="$V1"', chain, quotes):
            with self.subTest(command=command[:40]):
                started = time.monotonic()
                self.assertEqual(self.stdout(command), "")
                self.assertLess(time.monotonic() - started, 1.0)

    def test_large_commands_are_judged_far_within_the_hook_timeout(self):
        end = "gh pr view 5; echo merge"
        for command in (
            "a " * 60_000 + end,
            "' curl " * 30_000 + end,
            "curl " * 40_000 + "'; echo merge",
            "echo " + "$(" * 40_000 + ")" * 40_000 + " merge",
            "$(x)a " * 10_000 + end,
            "f" * 30_000 + " " + end,
        ):
            with self.subTest(command=command[:40]):
                started = time.monotonic()
                self.assertEqual(self.stdout(command), "")
                self.assertLess(time.monotonic() - started, 6.0)

    def test_unreadable_input_with_a_merge_word_is_refused_naming_the_byte(self):
        proc = subprocess.run(
            [sys.executable, "-I", str(HOOK)],
            input=b'{"tool_input": {"command": "gh pr merge 5 \xff"}}',
            capture_output=True,
            check=True,
        )
        out = decision(proc.stdout.decode())
        assert out is not None
        self.assertIn(
            "(found: a command the hook could not check: UnicodeDecodeError at byte 42;",
            out["permissionDecisionReason"],
        )

    def test_unreadable_input_is_allowed_with_a_notice(self):
        proc = subprocess.run(
            [sys.executable, "-I", str(HOOK)],
            input=b"\xff\xfe",
            capture_output=True,
            check=True,
        )
        self.assertIn(b"block_pr_merge:", proc.stderr)
        message = output(proc.stdout.decode())["systemMessage"]
        assert isinstance(message, str)
        self.assertTrue(
            message.startswith("block_pr_merge: could not check this command (UnicodeDecodeError"),
            message,
        )

    def test_an_error_refuses_only_with_a_merge_word_in_the_command(self):
        too_long = "echo " + "x" * 1_100_000
        for raw, denied in [
            ("not json", False),
            ('{"tool_input": {"command": 5}}', False),
            (json.dumps({"tool_input": {"command": too_long}, "cwd": "/srv/merge-work"}), False),
            ("not json, but gh pr merge 5", True),
            ('{"tool_input": "az repos pr update --status Completed"}', True),
            ('["enqueue"]', True),
            (json.dumps({"tool_input": {"command": "echo merge " + too_long}}), True),
        ]:
            with self.subTest(raw=raw[:80]):
                proc = run_hook(raw, f"{self.d}/home")
                self.assertIn("block_pr_merge:", proc.stderr)
                out = decision(proc.stdout)
                self.assertEqual(out is not None, denied)
                if out is not None:
                    reason = out["permissionDecisionReason"]
                    self.assertIn("(found: a command the hook could not check: ", reason)
                    self.assertTrue(reason.endswith("; split it or tell the owner)"), reason)
                else:
                    message = output(proc.stdout)["systemMessage"]
                    assert isinstance(message, str)
                    self.assertTrue(
                        message.startswith("block_pr_merge: could not check this command ("),
                        message,
                    )
                    self.assertTrue(message.endswith("); it was allowed"), message)


def settings_deny() -> list[str]:
    settings = cast("dict[str, dict[str, list[str]]]", json.loads(SETTINGS.read_text()))
    rules = [rule[5:-1] for rule in settings["permissions"]["deny"] if rule.startswith("Bash(")]
    return [re.sub(r":\*$", "*", rule) for rule in rules]


def opencode_deny() -> list[str]:
    found = re.findall(r'"resource": "shell:([^"]*)", "effect": "deny"', OPENCODE.read_text())
    return cast("list[str]", found)


class DenyLists(unittest.TestCase):
    def test_they_deny_the_plain_forgejo_merges_and_let_reads_through(self) -> None:
        route = "/repos/o/r/pulls/5/merge"
        merges = [
            "fj pr merge 5",
            "fj pr merge 5 -M squash",
            f"forgejo-api -X POST {route}",
            f"forgejo-api {route} -X POST",
            f'forgejo-api -H git.example.com -d \'{{"Do":"squash"}}\' {route}',
            f"forgejo-api {route} -d @body.json",
        ]
        reads = [
            "fj pr view 5",
            "fj pr comment 5 'ready to merge'",
            f"forgejo-api {route}",
            f"forgejo-api -H git.example.com {route}",
            "forgejo-api -X POST -d @body.json /repos/o/r/issues/5/comments",
        ]
        wrapped = "env FJ_FALLBACK_HOST=git.example.com fj pr merge 5"
        self.assertTrue(any(fnmatch.fnmatchcase(wrapped, rule) for rule in settings_deny()))
        for name, rules in (("settings", settings_deny()), ("opencode", opencode_deny())):
            for command in merges + reads:
                with self.subTest(list=name, command=command):
                    denied = any(fnmatch.fnmatchcase(command, rule) for rule in rules)
                    self.assertEqual(denied, command in merges)


if __name__ == "__main__":
    _ = unittest.main()
