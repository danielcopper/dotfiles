// Claude resume: brings Claude Code sessions back after WSL, the PC or herdr-core restart.
// Works on Linux (including WSL2) and macOS.
//
// Herdr-core recovers a lost terminal as a bare shell in its last folder and never reruns
// what it ran. This mod, sitting invisible in the layout, does two things:
//
// 1. Remember. Every few seconds, for each terminal whose foreground program is Claude, it
//    reads ~/.claude/sessions/<claude pid>.json (written by Claude Code itself) and stores
//    {session, cwd, shell pid, boot id} as the terminal's `claude-resume` label in hc.
//    Labels live with the terminal and survive its recovery.
// 2. Resume. A labelled terminal whose shell is a different process (or from another boot)
//    lost its Claude: if it sits idle at its shell, the mod types
//    `cd '<cwd>' && claude --resume <session>` into it. Same shell and no Claude means you
//    quit Claude yourself: the label is dropped and nothing happens.
// 3. Warn. A Claude that runs for 30 s without ever reporting its status to Herdr (OSC 7501)
//    is missing from the Agents list. That has been seen after a reboot. The mod posts a
//    warning toast naming those terminals, once per Claude process. /exit and relaunch fixes it.
//
// It checks every 2 s while restored terminals are still coming up, else every 15 s.
// No hooks, no background processes, nothing in the shell's rc files. It runs only while
// the Herdr window is open. https://github.com/aolmosj/herdr-claude-resume
import { View, div } from "gpui-kit";
import { terminals, hc, exec, home, readTextFile, notify } from "herdr";

const LABEL = "claude-resume";
const EVERY_MS = 15000;     // normal pace
const FAST_MS = 2000;       // while a restored terminal is still coming up
const STARTUP_MS = 60000;   // after the window opens, the core may still be recovering
const SHELL_GRACE_MS = 60000; // a restored shell busy this long is being used: give up
const SILENT_MS = 30000;    // a Claude that never reported its status this long is missed
const SESSION_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const SAFE_PATH_RE = /^\/[^'\\\x00-\x1f\x7f]*$/; // can go between single quotes as typed
const SHELLS = new Set(["zsh", "bash", "sh", "dash", "fish", "ksh"]);

// Identifies the current boot, so a restored shell that got its old pid back after a reboot
// isn't read as "you quit Claude". Linux: /proc; macOS: kern.bootsessionuuid. "" if neither.
async function bootId() {
  const tries = [["cat", ["/proc/sys/kernel/random/boot_id"]], ["sysctl", ["-n", "kern.bootsessionuuid"]]];
  for (const [cmd, args] of tries) {
    try {
      const r = await exec(cmd, args);
      const id = r.code === 0 ? r.stdout.trim() : "";
      if (id) return id;
    } catch {}
  }
  console.log("claude-resume: no boot id on this system; comparing shell pids only");
  return "";
}

// On macOS the foreground name is Claude's version ("2.1.317"); argv[0] is still "claude".
const isClaude = (fg) => fg && (fg.name === "claude" || /(^|\/)claude$/.test(fg.argv?.[0] ?? ""));

function parseLabel(raw) {
  try {
    const v = JSON.parse(raw);
    return v && SESSION_RE.test(v.session) && typeof v.shell === "number" ? v : null;
  } catch {
    return null;
  }
}

export default class ClaudeResume extends View {
  init(_props, cx) {
    this.busy = false;
    this.started = Date.now();
    this.last = 0;
    this.pending = true;     // check fast until the first pass finds things settled
    this.busySince = new Map(); // terminal:shell pid -> when it was first seen lost but busy
    this.silentSince = new Map(); // terminal:claude pid -> when it was first seen not reporting
    this.warned = new Set();      // terminal:claude pid already warned about
    cx.timer.every(FAST_MS, (cx) => {
      if (this.pending || Date.now() - this.last >= EVERY_MS) this.pass(cx);
    });
    this.pass(cx);
  }

  pass(cx) {
    if (this.busy) return;
    this.busy = true;
    this.last = Date.now();
    cx.spawn(async (cx) => {
      try {
        await this.check(cx);
      } catch (e) {
        console.log(`claude-resume: ${e?.message ?? e}`);
      } finally {
        this.busy = false;
      }
    });
  }

  async check(cx) {
    this.boot ??= await bootId();
    const mine = terminals().filter((t) => t.state === "live" && !String(t.address).includes("/")
      && t.labels?.["herdr.space"]);
    let pending = mine.length === 0 && Date.now() - this.started < STARTUP_MS;
    const got = await Promise.all(mine.map(async (t) => {
      const r = await hc(["get", t.address, "--json"]);
      try { return r.code === 0 ? JSON.parse(r.stdout) : null; } catch { return null; }
    }));

    // Remember the sessions running now.
    const open = new Set();
    const lostOnes = [];
    const silent = [], seen = new Set();
    for (const g of got) {
      const label = parseLabel(g?.labels?.[LABEL]);
      if (!g?.pid) { if (label) pending = true; continue; } // shell not started yet
      const fg = g.foreground;
      if (isClaude(fg) && fg.pid !== g.pid) {
        if (!g.reported) {
          // Not (yet) an agent to Herdr. Claude reports within a second or two of starting.
          const key = `${g.address}:${fg.pid}`;
          seen.add(key);
          if (!this.silentSince.has(key)) this.silentSince.set(key, Date.now());
          if (Date.now() - this.silentSince.get(key) >= SILENT_MS && !this.warned.has(key)) {
            this.warned.add(key);
            silent.push(g.labels?.where ?? g.address);
          }
        }
        const raw = await readTextFile(`${home()}/.claude/sessions/${fg.pid}.json`);
        let s = null;
        try { s = raw && JSON.parse(raw); } catch {}
        if (!s || !SESSION_RE.test(s.sessionId)) continue;
        open.add(s.sessionId);
        if (label?.session !== s.sessionId || label.cwd !== s.cwd || label.shell !== g.pid
            || label.boot !== this.boot) {
          const value = { session: s.sessionId, cwd: s.cwd, shell: g.pid, boot: this.boot };
          await hc(["label", g.address, `${LABEL}=${JSON.stringify(value)}`]);
        }
        continue;
      }
      if (!label) continue;
      const sameShell = label.shell === g.pid && label.boot === this.boot;
      const atShell = fg?.pid === g.pid && SHELLS.has(fg?.name);
      if (sameShell) {
        // You quit Claude in this same shell: forget the session.
        await hc(["label", g.address, `${LABEL}=`]);
        continue;
      }
      if (!atShell) {
        // A restored shell can be busy for a moment with its rc files. Wait for it; if it
        // stays busy, you're using it: forget the session rather than resume it by surprise.
        const key = `${g.address}:${g.pid}`;
        if (!this.busySince.has(key)) this.busySince.set(key, Date.now());
        if (Date.now() - this.busySince.get(key) > SHELL_GRACE_MS) {
          await hc(["label", g.address, `${LABEL}=`]);
          this.busySince.delete(key);
        } else pending = true;
        continue;
      }
      lostOnes.push({ g, label });
    }

    this.pending = pending;
    for (const key of this.silentSince.keys()) if (!seen.has(key)) this.silentSince.delete(key);
    for (const key of this.warned) if (!seen.has(key)) this.warned.delete(key);
    if (silent.length) {
      console.log(`claude-resume: Claude not reporting status in ${silent.join(", ")}`);
      notify({
        title: `Claude not in Agents: /exit and relaunch ${silent.length === 1 ? "it" : `these ${silent.length}`}`,
        body: silent.join(" · "),
        level: "warning",
        timeout: 20000,
      });
    }

    // Resume what was lost.
    const resumed = [], skipped = [], sends = [];
    for (const { g, label } of lostOnes) {
      const where = g.labels?.where ?? g.address;
      // Look again right before typing: the terminal may have moved on during this pass.
      const r = await hc(["get", g.address, "--json"]);
      let now = null;
      try { now = r.code === 0 ? JSON.parse(r.stdout) : null; } catch {}
      const fg = now?.foreground;
      if (!now || now.pid !== g.pid || fg?.pid !== now.pid || !SHELLS.has(fg?.name)
          || now.labels?.[LABEL] !== g.labels?.[LABEL]) continue;
      cx.notify(); // a copy Herdr has replaced stops here instead of typing
      if (open.has(label.session)) { skipped.push(`${where}: open in another terminal`); }
      else if (!SAFE_PATH_RE.test(label.cwd ?? "")) { skipped.push(`${where}: folder can't be typed safely`); }
      else {
        // hc send waits ~5 s to see whether an agent turn starts (a shell never does):
        // don't hold the label, the toast or the next terminal back for it.
        sends.push(hc(["send", g.address, `cd '${label.cwd}' && claude --resume ${label.session}`]));
        // Point the label at this shell: if Claude comes up, the next pass refreshes it;
        // if it fails back to the shell, the next pass drops it instead of retrying forever.
        const value = { ...label, shell: g.pid, boot: this.boot };
        await hc(["label", g.address, `${LABEL}=${JSON.stringify(value)}`]);
        open.add(label.session);
        resumed.push(where);
      }
    }
    if (resumed.length || skipped.length) {
      notify({
        title: resumed.length ? `Claude: ${resumed.length} session${resumed.length === 1 ? "" : "s"} resumed` : "Claude: nothing resumed",
        body: [...resumed, ...skipped].join(" · "),
        level: skipped.length ? "warning" : "success",
        timeout: 6000,
      });
    }
    await Promise.all(sends);
  }

  render() {
    return div(); // invisible: Herdr hides a floating block with nothing in it
  }
}
