#!/bin/bash
# Claude Code statusline.
#
# Colour strategy: truecolor bg + truecolor fg throughout, so every chip and bar
# uses exact Catppuccin Mocha tones. Truecolor backgrounds are safe since
# CC 2.1.206 (issue #35806).
#
# One rule kept from issue #6466: bg+fg are always combined into a single escape
# (\e[48;…;38;…m), never two consecutive ones — separate consecutive escapes
# were mishandled by Claude's renderer.

input=$(cat)

# Claude Code names some models with their context size, " (1M context)";
# the line and the labels leave it out.
MODEL_SUFFIX=' \([^)]*context\)'
# STATUSLINE_DEBUG=1 logs here: what the line chose (end of the script) and,
# in a herdr terminal, how the label write went.
DEBUG_LOG=/tmp/statusline-debug.log

##### Parse JSON in a single jq call ##########################################
# Use SOH (\x01) as the field separator, not tab. bash `read` treats tab as
# whitespace and *collapses* consecutive tabs into a single separator — which
# silently shifts every subsequent variable when an upstream field (like
# `workspace.git_worktree`, optional and often empty) is the empty string.
# SOH is non-whitespace, so empty fields are preserved.
data=$(printf '%s' "$input" | jq -r --arg suffix "$MODEL_SUFFIX" '
  [
    ((.model.display_name // "?") | gsub($suffix; "")),
    (.workspace.current_dir // "."),
    (.workspace.project_dir // .workspace.current_dir // "."),
    (.workspace.git_worktree // ""),
    ((.context_window.used_percentage // 0) | floor),
    (.context_window.context_window_size // 200000),
    ((.rate_limits.five_hour.used_percentage // 0) | floor),
    ((.rate_limits.seven_day.used_percentage // 0) | floor),
    (.rate_limits.five_hour.resets_at // 0),
    (.rate_limits.seven_day.resets_at // 0),
    (.session_id // "")
  ] | join("\u0001")
')
IFS=$'\1' read -r MODEL DIR PROJECT_DIR JSON_WORKTREE PCT MAX_TOKENS PCT_5H PCT_7D RESET_5H RESET_7D SESSION_ID <<< "$data"

##### Session worktree ########################################################
# The worktree this session created, for the chip after the session's own
# branch. hooks/session_worktree.py writes its path and branch per session
# after a `mise run worktree-new`, into the same per-user directory resolved
# here; it is read on every render, outside the per-cwd cache, so sessions
# sharing a checkout never see each other's. Without such a record, or once
# its worktree has been removed, there is no worktree chip.
session_worktree() {
    local file="${XDG_RUNTIME_DIR:-$HOME/.cache/claude}/statusline-session-wt/$SESSION_ID" path branch
    [ -n "$SESSION_ID" ] && [ -f "$file" ] || return 0
    { read -r path; read -r branch; } < "$file"
    [ -d "$path" ] && printf '%s' "$branch"
}

##### In a herdr terminal: labels, no line ####################################
# The terminal's usage.* labels carry what the line would show to herdr's
# mods; README, "herdr app", holds the label contract. Only the labels whose
# value changed are written, with usage.at, the time of the write: this runs
# every 10 s and on every reply, and each write is saved and sent to every
# herdr client. A field Claude Code sends in a shape jq cannot use empties
# its own label only. This runs before the git status below, whose counts no
# label carries; whether the folder is a worktree takes one rev-parse. Errors
# stay off stderr.
usage_labels() {
    local have out rc label_rc=- changes=()
    have=$(timeout 0.5 hc get "$HC_TERMINAL_ID" 2>/dev/null | jq -c '.labels // {}' 2>/dev/null)
    [ -n "$have" ] || have='{}'
    out=$(printf '%s' "$input" | jq -r --argjson have "$have" --arg wt "$WT_BRANCH" --arg suffix "$MODEL_SUFFIX" '
        def obj: if type == "object" then . else {} end;
        def number: if type == "number" then . else null end;
        def num: if type == "number" then floor | tostring else "" end;
        (.context_window | obj) as $c
        | ($c.current_usage | obj) as $u
        | ([$u.input_tokens, $u.cache_creation_input_tokens, $u.cache_read_input_tokens] | map(number // 0) | add) as $sum
        | ($c.used_percentage | number) as $pct
        | ($c.context_window_size | number) as $size
        | (.rate_limits | obj) as $r
        | ([["five_hour", "5h"], ["seven_day", "7d"]] | map(select(($r[.[0]] | obj).used_percentage != null))) as $ids
        | {
            "usage.provider": "claude",
            "usage.model": ((.model | obj).display_name | if type == "string" then gsub($suffix; "") else "" end),
            "usage.context.percent": ($pct | num),
            "usage.context.tokens": (if $sum > 0 then $sum
                elif $pct != null and $size != null then $pct * $size / 100 else null end | num),
            "usage.context.size": ($size | num),
            "usage.worktree": $wt,
            "usage.limits": ($ids | map(.[0]) | join(","))
          }
          + ([$ids[] as [$id, $name] | ($r[$id] | obj) as $l | {
              "usage.limit.\($id).name": $name,
              "usage.limit.\($id).kind": "percent",
              "usage.limit.\($id).percent": ($l.used_percentage | num),
              "usage.limit.\($id).resets_at": ($l.resets_at | num)
            }] | add // {})
        | . as $want
        | ($have | keys | map(select(startswith("usage.limit.") and ($want[.] == null)))) as $gone
        | ($want + ($gone | map({(.): ""}) | add // {}))
        | to_entries[]
        | select(.value != (($have[.key] // "") | tostring))
        | "\(.key)=\(.value)"
    ' 2>/dev/null)
    rc=$?
    [ -n "$out" ] && mapfile -t changes <<<"$out"
    if [ ${#changes[@]} -gt 0 ]; then
        timeout 1 hc label "$HC_TERMINAL_ID" "${changes[@]}" "usage.at=$(date +%s)" >/dev/null 2>&1
        label_rc=$?
    fi
    if [ -n "${STATUSLINE_DEBUG:-}" ]; then
        printf '%s | herdr jq=%s changes=%s label=%s\n' "$(date '+%H:%M:%S.%3N')" "$rc" "${#changes[@]}" "$label_rc" >> "$DEBUG_LOG"
    fi
}
if [ -n "${HC_TERMINAL_ID:-}" ]; then
    WT_BRANCH=""
    if [ -z "$JSON_WORKTREE" ] && [[ "$(git -C "$DIR" rev-parse --absolute-git-dir 2>/dev/null)" != */.git/worktrees/* ]]; then
        WT_BRANCH=$(session_worktree)
    fi
    usage_labels
    exit 0
fi

##### Terminal width (no JSON field exposes this) #############################
# The statusline JSON carries no terminal size, and this subprocess has no
# controlling tty: stdin is the JSON pipe, so `tput cols` and `stty size` (also
# with `</dev/tty`) fail or return the terminfo default of 80.
#
# So ask what draws the terminal; the first usable answer wins:
#   a tmux pane ($TMUX and $TMUX_PANE): tmux reports its width
#   $COLUMNS, rarely exported to this subprocess
#   140, a conservative default
# A herdr terminal never gets here: there the script writes labels and prints
# no line (above). The tmux probe gives up after half a second and keeps its
# errors off stderr, so a hung or missing tmux delays the line by at most half
# a second and never prints into it.
#
# term_width sets COLS and, for the debug log at the end, COLS_SRC: tmux,
# columns or default. It runs in this shell, not in $(…), so both stay set.
term_width() {
    local num='^[1-9][0-9]*$' w=""
    if [ -n "${TMUX:-}" ] && [ -n "${TMUX_PANE:-}" ]; then
        w=$(timeout 0.5 tmux display -p -t "$TMUX_PANE" '#{pane_width}' 2>/dev/null)
        COLS_SRC=tmux
    fi
    if ! [[ $w =~ $num ]]; then
        w=${COLUMNS:-}
        COLS_SRC=columns
    fi
    if ! [[ $w =~ $num ]]; then
        w=140
        COLS_SRC=default
    fi
    COLS=$w
}

# Truncation caps used by the content-aware shrink loop further below. The
# loop measures the rendered line's visible width and shrinks variants from
# most-info to least until it fits — no width thresholds to tune.
MAX_BRANCH_CHARS=24      # cap when branch is truncated
MAX_LEAF_CHARS=20        # cap when leaf segment is truncated

if [ "$MAX_TOKENS" -ge 1000000 ]; then
    TOKEN_LABEL="$((MAX_TOKENS / 1000000))m"
else
    TOKEN_LABEL="$((MAX_TOKENS / 1000))k"
fi

##### Truecolor bg + fg (Catppuccin Mocha) ###################################
# Every chip is bg 56,56,56 (surface) + a truecolor Catppuccin fg, combined
# into a single escape per segment (see the #6466 note at the top).
B_ROSE=$'\e[48;2;56;56;56;38;2;245;224;220m'
B_FG=$'\e[48;2;56;56;56;38;2;205;214;244m'
B_FG_B=$'\e[48;2;56;56;56;38;2;205;214;244;1m'
B_SAP=$'\e[48;2;56;56;56;38;2;116;199;236m'
B_GR=$'\e[48;2;56;56;56;38;2;166;227;161m'
B_GR_B=$'\e[48;2;56;56;56;38;2;166;227;161;1m'
B_ST0=$'\e[48;2;56;56;56;38;2;166;173;200m'
B_OV0=$'\e[48;2;56;56;56;38;2;108;112;134m'
B_PEACH=$'\e[48;2;56;56;56;38;2;250;179;135m'
B_RED_B=$'\e[48;2;56;56;56;38;2;243;139;168;1m'

# Per-bar gradient palettes — all share the warning ramp (peach mid, red high)
# but each starts from a distinct base colour to keep the three bars visually
# distinguishable at typical low percentages.
FILL_GR=$'\e[48;2;166;227;161;38;2;17;17;27m'     # context low — green (#a6e3a1)
FILL_PEACH=$'\e[48;2;250;179;135;38;2;17;17;27m'  # mid — peach (#fab387, shared)
FILL_RED=$'\e[48;2;243;139;168;38;2;17;17;27m'    # high — red (#f38ba8, shared)
FILL_5H_LOW=$'\e[48;2;249;226;175;38;2;17;17;27m' # 5h low — yellow (#f9e2af)
FILL_7D_LOW=$'\e[48;2;180;190;254;38;2;17;17;27m' # 7d low — lavender (#b4befe)

R=$'\e[0m'
# Foreground-only overlay0, for the bare arrow before the worktree branch chip.
FG_OV0=$'\e[38;2;108;112;134m'

##### Progress bar — BG-fill on dark with centered label ######################
# Args: width pct label [low [mid [high]]]
# Defaults to the context palette (green/peach/red). Pass a different low
# (e.g. $FILL_5H_LOW) to give a bar its own base colour while keeping the
# warning ramp shared.
#
# Sub-cell resolution: each cell is split into 8 sub-units using Unicode
# eighth-block glyphs (▏▎▍▌▋▊▉) so a width-18 bar resolves ~0.7% per step
# instead of ~5.5% — separates 1% from 8% visually.
#
# Caveat: the partial-cell glyph replaces whatever char already sits at
# the boundary cell. In the *padding* cells around the label that's
# harmless (overwrites a space). Inside the *label* range it would eat
# one label char per partial frame — so build_bar snaps to the nearest
# full cell when the boundary lands on the label, keeping sub-cell
# resolution only where it doesn't cost a character. The bar therefore
# moves smoothly in padding and steps cell-by-cell across the label.
PARTIALS=('' '▏' '▎' '▍' '▌' '▋' '▊' '▉')

# Extract the truecolor RGB triple "R;G;B" from a fill escape of the form
# \e[48;2;R;G;B;38;…m. Both bar builders derive a matching foreground from the
# fill so partial-cell / mini-bar glyphs blend with the surrounding fill colour.
# Assumes truecolor-bg form — if any FILL_* reverts to 256 (\e[48;5;…) this
# parse silently breaks and callers produce garbled escapes. Centralised here so
# the assumption lives in one place.
fill_rgb_from_fill() {
    local fill=$1
    local rest=${fill#*48;2;}   # R;G;B;38;2;…m
    local r=${rest%%;*}; rest=${rest#*;}
    local g=${rest%%;*}; rest=${rest#*;}
    local b=${rest%%;*}
    printf '%s;%s;%s' "$r" "$g" "$b"
}

build_bar() {
    local width=$1 pct=$2 label=$3
    local low=${4:-$FILL_GR} mid=${5:-$FILL_PEACH} high=${6:-$FILL_RED}
    [ "$pct" -lt 0 ] && pct=0
    [ "$pct" -gt 100 ] && pct=100
    local fill
    if [ "$pct" -ge 85 ]; then fill="$high"
    elif [ "$pct" -ge 65 ]; then fill="$mid"
    else fill="$low"; fi
    local llen=${#label}
    local pad=$((width - llen)); [ "$pad" -lt 0 ] && pad=0
    local pl=$((pad / 2)) pr=$((pad - pad / 2))
    local full
    full=$(printf '%*s%s%*s' "$pl" '' "$label" "$pr" '')
    local sub=$((pct * width * 8 / 100))
    [ "$pct" -gt 0 ] && [ "$sub" -lt 1 ] && sub=1
    local fcells=$((sub / 8)) rem=$((sub % 8))
    # Snap to nearest full cell when the partial-glyph would land on a
    # label char — see PARTIALS comment above for the geometric reason.
    # rem≥4 advances, rem<4 holds. Switch to "always round up" (more
    # conservative — shows usage slightly early, never late) by replacing
    # the inner guard with an unconditional `fcells=$((fcells + 1))`.
    if [ "$rem" -gt 0 ] && [ "$fcells" -ge "$pl" ] && [ "$fcells" -lt "$((pl + llen))" ]; then
        if [ "$rem" -ge 4 ]; then fcells=$((fcells + 1)); fi
        rem=0
    fi
    if [ "$rem" -eq 0 ]; then
        printf '%s%s%s%s%s' "$fill" "${full:0:fcells}" "$B_FG" "${full:fcells}" "$R"
    else
        local rgb; rgb=$(fill_rgb_from_fill "$fill")
        local part=$'\e[48;2;56;56;56;38;2;'"$rgb"'m'
        printf '%s%s%s%s%s%s%s' \
            "$fill" "${full:0:fcells}" \
            "$part" "${PARTIALS[rem]}" \
            "$B_FG" "${full:$((fcells+1))}" "$R"
    fi
}

##### Reset countdowns ########################################################
NOW=$(date +%s)
fmt_remain() {
    local remain=$(( $1 - NOW ))
    [ "$remain" -lt 0 ] && remain=0
    if [ "$remain" -ge 86400 ]; then
        printf '%dd %dh' "$((remain / 86400))" "$(((remain % 86400) / 3600))"
    else
        printf '%dh %dm' "$((remain / 3600))" "$(((remain % 3600) / 60))"
    fi
}
RESET_5H_FMT=$(fmt_remain "$RESET_5H")
RESET_7D_FMT=$(fmt_remain "$RESET_7D")

##### Git info — cached, single block per query ###############################
# TTL of 10s is an explicit staleness trade-off: a commit, branch switch, or
# staging change won't reflect in the statusline until the TTL expires. The
# statusline renders on every keystroke and during streaming — re-running the
# consolidated git query at that rate would dominate render time. Cache key
# is the cwd's md5, so per-repo branches and counts don't bleed across panes.
CACHE_DIR="/tmp/statusline-cache"
mkdir -p "$CACHE_DIR"
CACHE_FILE="$CACHE_DIR/$(echo "$DIR" | md5sum | cut -d' ' -f1)"
CACHE_MAX_AGE=10

cache_is_stale() {
    [ ! -f "$CACHE_FILE" ] || \
    [ $(($(date +%s) - $(stat -c %Y "$CACHE_FILE" 2>/dev/null || echo 0))) -gt $CACHE_MAX_AGE ]
}

BRANCH="" HAS_UPSTREAM=0 AHEAD=0 BEHIND=0
STAGED=0 MODIFIED=0 UNTRACKED=0 IS_WORKTREE=0 GIT_STATE=""

# Consolidated git query: one `git status --porcelain=v2 --branch` covers
# branch, upstream, ahead/behind, and all file counts. Worktree detection
# still needs rev-parse (not exposed by porcelain); in-progress state lives
# in the per-worktree git dir. The status exit code doubles as "is this a
# git repo?".
if cache_is_stale; then
    if STATUS=$(git -C "$DIR" status --porcelain=v2 --branch 2>/dev/null); then
        # Single-pass awk parse of porcelain v2. SOH-delimited (\x01) for
        # consistency with the jq output above — non-whitespace and not
        # permitted in git refnames, so safe against any branch name.
        IFS=$'\1' read -r BRANCH UPSTREAM AHEAD BEHIND STAGED MODIFIED UNTRACKED < <(awk '
            /^# branch\.head /     { if ($3 != "(detached)") branch = $3 }
            /^# branch\.upstream / { upstream = $3 }
            /^# branch\.ab /       { ahead = substr($3, 2) + 0; behind = substr($4, 2) + 0 }
            /^[12u] / {
                # $2 is XY: X = index/staged status, Y = worktree status.
                # Dot means unmodified. Unmerged (u) counts as both, matching
                # the prior wc-based logic where unmerged files appeared in
                # both `diff --cached` and `diff`.
                if (substr($2, 1, 1) != ".") staged++
                if (substr($2, 2, 1) != ".") modified++
            }
            /^\? / { untracked++ }
            END {
                printf "%s\1%s\1%d\1%d\1%d\1%d\1%d\n",
                       branch, upstream, ahead+0, behind+0,
                       staged+0, modified+0, untracked+0
            }
        ' <<< "$STATUS")
        [ -n "$UPSTREAM" ] && HAS_UPSTREAM=1

        # Worktree detection by path pattern of the absolute git-dir.
        # String-comparing --git-dir against --git-common-dir is unreliable:
        # when cwd traverses a symlink into the repo, one side comes back
        # absolute (after git's internal physical-path resolution) and the
        # other relative, producing a false-positive worktree even in a
        # plain main checkout. `*/.git/worktrees/*` is the canonical layout
        # of every git-managed worktree dir, so it's a stable marker.
        # Absolute form also makes the in-progress state file checks below
        # work regardless of where cwd lands.
        GIT_DIR=$(git -C "$DIR" rev-parse --absolute-git-dir 2>/dev/null)
        # Prefer Anthropic's official workspace.git_worktree signal when
        # present; fall back to the path-pattern check for older Claude
        # Code versions or any case where the JSON field is absent.
        if [ -n "$JSON_WORKTREE" ]; then
            IS_WORKTREE=1
        elif [[ "$GIT_DIR" == */.git/worktrees/* ]]; then
            IS_WORKTREE=1
        fi

        # In-progress operation state (merge/rebase/cherry-pick/revert/bisect).
        # State files live in the per-worktree git dir, not the common dir.
        if [ -f "$GIT_DIR/MERGE_HEAD" ]; then
            GIT_STATE="MERGING"
        elif [ -d "$GIT_DIR/rebase-merge" ] || [ -d "$GIT_DIR/rebase-apply" ]; then
            if [ -f "$GIT_DIR/rebase-merge/msgnum" ] && [ -f "$GIT_DIR/rebase-merge/end" ]; then
                GIT_STATE="REBASE $(cat "$GIT_DIR/rebase-merge/msgnum")/$(cat "$GIT_DIR/rebase-merge/end")"
            elif [ -f "$GIT_DIR/rebase-apply/next" ] && [ -f "$GIT_DIR/rebase-apply/last" ]; then
                GIT_STATE="REBASE $(cat "$GIT_DIR/rebase-apply/next")/$(cat "$GIT_DIR/rebase-apply/last")"
            else
                GIT_STATE="REBASE"
            fi
        elif [ -f "$GIT_DIR/CHERRY_PICK_HEAD" ]; then
            GIT_STATE="CHERRY-PICK"
        elif [ -f "$GIT_DIR/REVERT_HEAD" ]; then
            GIT_STATE="REVERT"
        elif [ -f "$GIT_DIR/BISECT_LOG" ]; then
            GIT_STATE="BISECT"
        fi

        printf '%s\1%s\1%s\1%s\1%s\1%s\1%s\1%s\1%s\n' \
            "$BRANCH" "$HAS_UPSTREAM" "$AHEAD" "$BEHIND" "$STAGED" "$MODIFIED" "$UNTRACKED" "$IS_WORKTREE" "$GIT_STATE" \
            > "$CACHE_FILE"
    fi
elif [ -f "$CACHE_FILE" ]; then
    # `_` takes any trailing fields, so they never append to GIT_STATE.
    IFS=$'\1' read -r BRANCH HAS_UPSTREAM AHEAD BEHIND STAGED MODIFIED UNTRACKED IS_WORKTREE GIT_STATE _ < "$CACHE_FILE"
fi

WT_BRANCH=""
[ "$IS_WORKTREE" = "0" ] && WT_BRANCH=$(session_worktree)

term_width

##### Build progress bars #####################################################
# Width is label + 2 cells of padding. Labels vary with model and reset time.
# Built up here (before the dir/branch blocks) because the content-aware
# shrink loop below needs to measure the full rendered line including bars.
CTX_LABEL="$MODEL $TOKEN_LABEL"
H_LABEL="5h · $RESET_5H_FMT"
W_LABEL="7d · $RESET_7D_FMT"
CTX_BAR=$(build_bar $((${#CTX_LABEL} + 2)) "$PCT"    "$CTX_LABEL")
H_BAR=$(build_bar   $((${#H_LABEL}   + 2)) "$PCT_5H" "$H_LABEL"   "$FILL_5H_LOW")
W_BAR=$(build_bar   $((${#W_LABEL}   + 2)) "$PCT_7D" "$W_LABEL"   "$FILL_7D_LOW")

##### Mini-bars (last-resort fallback for a very narrow terminal) #############
# When even max-truncated path + branch still overflow $COLS, replace the
# three labelled bars with one-cell vertical-block glyphs (▁ → █). Each bar
# becomes a single column whose fill height = percentage / 12.5. Loses the
# reset-time label and exact %, but keeps the tier (low/mid/high) via colour
# and a coarse fill level via glyph. Three "pillars" side by side.
MINI_GLYPHS=(' ' '▁' '▂' '▃' '▄' '▅' '▆' '▇' '█')
build_mini_bar() {
    # mid/high have defaults so callers can pass just (pct, low) and still
    # transition through the warning ramp at 65/85%.
    local pct=$1 low=$2 mid=${3:-$FILL_PEACH} high=${4:-$FILL_RED}
    local fill
    if   [ "$pct" -ge 85 ]; then fill="$high"
    elif [ "$pct" -ge 65 ]; then fill="$mid"
    else                          fill="$low"; fi
    # Reuse the fill's RGB as the FG so the eighth-block glyph appears as a
    # coloured column rising from the cell bg. Bg matches the B_* chip palette
    # (truecolor 56,56,56) so mini-bars sit visually flush with dotfiles/main/etc.
    local rgb; rgb=$(fill_rgb_from_fill "$fill")
    local style=$'\e[48;2;56;56;56;38;2;'"$rgb"'m'
    local g=$((pct * 8 / 100))
    [ "$g" -gt 8 ] && g=8
    [ "$pct" -gt 0 ] && [ "$g" -lt 1 ] && g=1
    printf '%s%s%s' "$style" "${MINI_GLYPHS[g]}" "$R"
}
# Prefix each mini-bar with a tiny label so the three pillars stay
# identifiable when the full bars are gone. ctx uses the model's context
# window size (200k / 1m) — the model NAME doesn't fit at this width and
# the capacity is the part that actually changes between sessions. The
# label sits in the same chip bg as the glyph so each (label, glyph) pair
# reads as one unit; single space separates pairs.
mini_label() { printf '%s%s' "$B_FG" "$1"; }
MINI_BARS="$(mini_label "$TOKEN_LABEL")$(build_mini_bar "$PCT"    "$FILL_GR")"
MINI_BARS+=" $(mini_label "5h")$(build_mini_bar "$PCT_5H" "$FILL_5H_LOW")"
MINI_BARS+=" $(mini_label "7d")$(build_mini_bar "$PCT_7D" "$FILL_7D_LOW")"

##### Compose LINE 1: dir + git ###############################################
# Content-aware shrinking: build every variable element at full width, measure
# the line's visible width, and shrink the dir-block (parent → …/leaf →
# truncated leaf) and the branch (full → truncated) in tiers until the line
# actually fits in $COLS. Bars and per-counter blocks are never truncated.

PROJ_BN="${PROJECT_DIR##*/}"
LEAF="${DIR##*/}"
REL=""
[[ "$DIR" == "$PROJECT_DIR"/* ]] && REL="${DIR#"$PROJECT_DIR"/}"

# Static (non-truncatable) blocks: in-progress state, ahead/behind, dirty.
# Computed once; placed after the dir+branch in every variant, before the
# worktree branch block, so they stay with the session's own checkout.
STATIC_BLK=""
if [ -n "$BRANCH" ]; then
    [ -n "$GIT_STATE" ] && STATIC_BLK+=" $B_RED_B $GIT_STATE $R"
    if [ "$HAS_UPSTREAM" = "1" ]; then
        if [ "$AHEAD" -gt 0 ] || [ "$BEHIND" -gt 0 ]; then
            STATIC_BLK+=" $B_ST0 "
            if [ "$AHEAD" -gt 0 ]; then STATIC_BLK+="$B_GR↑$AHEAD$B_ST0"
            else                        STATIC_BLK+="↑$AHEAD"; fi
            STATIC_BLK+=" "
            if [ "$BEHIND" -gt 0 ]; then STATIC_BLK+="$B_PEACH↓$BEHIND$B_ST0"
            else                         STATIC_BLK+="↓$BEHIND"; fi
            STATIC_BLK+=" $R"
        fi
    else
        STATIC_BLK+=" $B_OV0 ↑- ↓- $R"
    fi
fi
if [ "$STAGED" -gt 0 ] || [ "$MODIFIED" -gt 0 ] || [ "$UNTRACKED" -gt 0 ]; then
    STATIC_BLK+=" $B_FG "
    [ "$STAGED" -gt 0 ]    && STATIC_BLK+="$B_GR●$STAGED$B_FG "
    [ "$MODIFIED" -gt 0 ]  && STATIC_BLK+="$B_PEACH▲$MODIFIED$B_FG "
    [ "$UNTRACKED" -gt 0 ] && STATIC_BLK+="$B_OV0?$UNTRACKED$B_FG "
    STATIC_BLK+="$R"
fi

# Pick the branch icon once. Worktree gets the fork-style glyph; main
# checkout gets the regular branch glyph.
WORKTREE_GLYPH=""
if [ "$IS_WORKTREE" = "1" ]; then BR_ICON_GLYPH="$WORKTREE_GLYPH"; else BR_ICON_GLYPH=""; fi

# Build the dir block for a given variant: wide | narrow | vnarrow.
# When PROJECT_DIR == DIR there is no parent/leaf — all variants return
# the same single-basename block.
build_dir_block() {
    local v="$1"
    if [ "$PROJECT_DIR" = "$DIR" ]; then
        printf '%s 󰉋 %s%s %s' "$B_ROSE" "$B_FG_B" "$PROJ_BN" "$R"
        return
    fi
    local has_parent=0
    [ -n "$REL" ] && [[ "$REL" == */* ]] && has_parent=1
    case "$v" in
        wide)
            if [ "$has_parent" = 1 ]; then
                local p="${REL%/*}"; p="${p##*/}"
                printf '%s 󰉋 %s%s%s · %s%s/%s%s %s' \
                    "$B_ROSE" "$B_OV0" "$PROJ_BN" "$B_FG" "$B_OV0" "$p" "$B_FG_B" "$LEAF" "$R"
            else
                printf '%s 󰉋 %s%s%s · %s%s %s' \
                    "$B_ROSE" "$B_OV0" "$PROJ_BN" "$B_FG" "$B_FG_B" "$LEAF" "$R"
            fi
            ;;
        narrow)
            if [ "$has_parent" = 1 ]; then
                printf '%s 󰉋 %s%s%s · %s…/%s%s %s' \
                    "$B_ROSE" "$B_OV0" "$PROJ_BN" "$B_FG" "$B_OV0" "$B_FG_B" "$LEAF" "$R"
            else
                # one-level diverged — no parent to drop, same as wide
                printf '%s 󰉋 %s%s%s · %s%s %s' \
                    "$B_ROSE" "$B_OV0" "$PROJ_BN" "$B_FG" "$B_FG_B" "$LEAF" "$R"
            fi
            ;;
        vnarrow)
            local tl="$LEAF"
            [ "${#tl}" -gt "$MAX_LEAF_CHARS" ] && tl="${tl:0:$((MAX_LEAF_CHARS-1))}…"
            if [ "$has_parent" = 1 ]; then
                printf '%s 󰉋 %s%s%s · %s…/%s%s %s' \
                    "$B_ROSE" "$B_OV0" "$PROJ_BN" "$B_FG" "$B_OV0" "$B_FG_B" "$tl" "$R"
            else
                printf '%s 󰉋 %s%s%s · %s%s %s' \
                    "$B_ROSE" "$B_OV0" "$PROJ_BN" "$B_FG" "$B_FG_B" "$tl" "$R"
            fi
            ;;
    esac
}

# Middle-truncate $1 to at most $2 chars, replacing the middle with "…".
# Branch names tend to follow "<type>/<ticket>-<slug>" — the suffix carries
# the discriminating info, so the kept portion is biased toward the back
# (~⅓ front, ~⅔ back). End-truncation would drop the slug, which is
# usually what you actually want to recognise.
middle_truncate() {
    local s=$1 max=$2
    local len=${#s}
    [ "$len" -le "$max" ] && { printf '%s' "$s"; return; }
    local keep=$((max - 1))
    local front=$((keep / 3))
    local back=$((keep - front))
    printf '%s…%s' "${s:0:front}" "${s: -back}"
}

# Build the session's branch block. $1 is its variant (full | trunc), $2 the
# worktree variant (main = shown, wt | wttrunc = dropped for the worktree
# branch). Empty when there is no branch or it is dropped.
build_branch_block() {
    local v="$1" wv="$2"
    { [ -z "$BRANCH" ] || [ "$wv" != "main" ]; } && return
    local br="$BRANCH"
    if [ "$v" = "trunc" ] && [ "${#br}" -gt "$MAX_BRANCH_CHARS" ]; then
        br=$(middle_truncate "$br" "$MAX_BRANCH_CHARS")
    fi
    printf ' %s %s %s%s %s' "$B_SAP" "$BR_ICON_GLYPH" "$B_GR_B" "$br" "$R"
}

# Build the worktree branch block: the arrow and the worktree branch this
# session created, truncated in the wttrunc variant. Empty when there is no
# such branch, always so when the session itself sits in a worktree.
build_worktree_block() {
    local wv="$1"
    [ -z "$WT_BRANCH" ] && return
    local wt="$WT_BRANCH"
    if [ "$wv" = "wttrunc" ] && [ "${#wt}" -gt "$MAX_BRANCH_CHARS" ]; then
        wt=$(middle_truncate "$wt" "$MAX_BRANCH_CHARS")
    fi
    printf ' %s→%s %s %s %s%s %s' \
        "$FG_OV0" "$R" "$B_SAP" "$WORKTREE_GLYPH" "$B_GR_B" "$wt" "$R"
}

# Visible width of an ANSI-laden string (strip escape codes, count chars).
visible_width() {
    local s
    s=$(printf '%s' "$1" | sed $'s/\x1b\\[[0-9;]*m//g')
    printf '%d' "${#s}"
}

##### Greedy shrink + output ##################################################
# Try variants from most-info to least, pick the first that fits within the
# budget. Combo format:
# "<path-variant> <branch-variant> <bars-mode> <worktree-variant>".
#
# Tiers (info loss grows down the list):
#   1. wide   / full  / full-bars  — full path (parent/leaf), full branch
#   1a. (worktree branch shown)    — drop the session's own branch
#   1b. (worktree branch shown)    — also truncate the worktree branch; in
#                                    every later tier the session branch stays
#                                    dropped and the worktree branch truncated,
#                                    so tier 2 would equal tier 3 and is skipped
#   2. narrow / full  / full-bars  — drop parent, keep leaf
#   3. narrow / trunc / full-bars  — drop parent + truncate branch
#   4. vnarrow/ trunc / full-bars  — also truncate leaf
#   5. vnarrow/ trunc / mini-bars  — pillar-glyph bars (last resort)
#
# Budget: $COLS minus a safety margin. `visible_width` counts characters via
# `${#var}` which equals visual cells for ASCII + most glyphs, but some Nerd
# Font icons may render as 2 cells in some fonts. The margin absorbs that
# off-by-a-few uncertainty so a "fits" result actually fits in practice.
SAFETY_MARGIN=4
BUDGET=$((COLS - SAFETY_MARGIN))

COMBOS=("wide full full-bars main")
WT_TAIL="main"
if [ -n "$WT_BRANCH" ]; then
    COMBOS+=("wide full full-bars wt" "wide full full-bars wttrunc")
    WT_TAIL="wttrunc"
else
    COMBOS+=("narrow full full-bars main")
fi
COMBOS+=(
    "narrow trunc full-bars $WT_TAIL"
    "vnarrow trunc full-bars $WT_TAIL"
    "vnarrow trunc mini-bars $WT_TAIL"
)

FULL_LINE=""
for combo in "${COMBOS[@]}"; do
    read -r pv bv bm wv <<< "$combo"
    dir_blk=$(build_dir_block "$pv")
    br_blk=$(build_branch_block "$bv" "$wv")
    wt_blk=$(build_worktree_block "$wv")
    LINE1="$dir_blk$br_blk$STATIC_BLK$wt_blk"
    # 1 literal space between every chip-like block. Each chip has its own
    # bg colour, so what the eye reads as "the gap" is the terminal-bg
    # region between two coloured chip regions — equal to the literal-space
    # count, regardless of whether either side has internal padding. Mini-
    # bars now share the chip palette (truecolor 56,56,56), so they get the
    # same single-space treatment as full-bar chips.
    if [ "$bm" = "mini-bars" ]; then
        FULL_LINE=$(printf '%s %s' "$LINE1" "$MINI_BARS")
    else
        FULL_LINE=$(printf '%s %s %s %s' "$LINE1" "$CTX_BAR" "$H_BAR" "$W_BAR")
    fi
    [ "$(visible_width "$FULL_LINE")" -le "$BUDGET" ] && break
done

printf '%s\n' "$FULL_LINE"

# Temporary debug log — enable with `export STATUSLINE_DEBUG=1`. Records per
# render where the width came from ($COLS_SRC), $COLUMNS, the width, the
# budget, the tier chosen and the line's visible width, to diagnose why a
# paste-triggered rerender picks a different layout than the prior render in
# the same terminal. Remove once the rerender bug is understood.
if [ -n "${STATUSLINE_DEBUG:-}" ]; then
    printf '%s | src=%s COLUMNS=%s COLS=%s budget=%s tier=%q vw=%s\n' \
        "$(date '+%H:%M:%S.%3N')" \
        "$COLS_SRC" "${COLUMNS:-unset}" \
        "$COLS" "$BUDGET" "$combo" "$(visible_width "$FULL_LINE")" \
        >> "$DEBUG_LOG"
fi
