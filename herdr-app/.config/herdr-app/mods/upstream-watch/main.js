// Says when an original listed in upstreams.json changes; README, "herdr
// app". A copy runs only where something shows it, so the personal layout
// carries an empty block that keeps it running.

import { View, div } from "gpui-kit";
import { appHome, checking, exec, home, notify, readTextFile, window } from "herdr";

const CHECK_EVERY = 24 * 60 * 60 * 1000;
// Timers keep running while the window is not seen: a check due then waits for the next tick it is seen.
const TICK = 15 * 60 * 1000;
const SAID = "said";
const TAG = /^[\w.+-]+$/;

const firstLine = (e) => String(e?.message ?? e).trim().split("\n")[0];

// FNV-1a: herdr's file has no version of its own, so its text stands for one.
function digest(text) {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193) >>> 0;
  return h.toString(16).padStart(8, "0");
}

function sayOnce(name, version, notice) {
  let said;
  try { said = JSON.parse(localStorage.getItem(SAID) ?? "{}"); } catch { said = {}; }
  if (!said || typeof said !== "object" || Array.isArray(said)) said = {};
  if (said[name] === version) return;
  said[name] = version;
  localStorage.setItem(SAID, JSON.stringify(said));
  notify(notice);
}

async function upstreams() {
  const path = `${appHome()}/upstreams.json`;
  let text, list;
  try {
    text = await readTextFile(path);
    list = text === null ? null : JSON.parse(text).upstreams;
  } catch (e) {
    return { problem: `${path}: ${firstLine(e)}` };
  }
  if (text === null) return { problem: `${path} is missing` };
  if (!Array.isArray(list)) return { problem: `${path} has no "upstreams" list` };
  return { list };
}

async function latestRelease(repo) {
  const r = await exec("gh", ["api", `repos/${repo}/releases/latest`, "--jq", ".tag_name"], { cwd: home() });
  if (r.code !== 0) throw new Error(firstLine(r.stderr) || `gh exited ${r.code}`);
  const tag = r.stdout.trim();
  if (!TAG.test(tag)) throw new Error(`gh's answer is no tag: ${firstLine(tag)}`);
  return tag;
}

async function compareRelease(entry, failed) {
  const { repo, tag } = entry.source;
  let latest;
  try {
    latest = await latestRelease(repo);
  } catch (e) {
    failed.push(`${entry.name}: ${firstLine(e)}`);
    return;
  }
  if (latest !== tag) sayOnce(entry.name, latest, { title: `${entry.name} has ${latest} (we have ${tag})`, body: 'README, "herdr app", says how to take it over.', level: "info" });
}

async function compareShipped(entry) {
  const read = async (path) => {
    try {
      return await readTextFile(`${appHome()}/${path}`);
    } catch (e) {
      console.warn(`upstream-watch: cannot compare with herdr's ${entry.name}: ${path}: ${firstLine(e)}`);
      return undefined;
    }
  };
  const [now, base] = await Promise.all([read(entry.source.path), read(entry.base)]);
  const ours = entry.files.join(", ");
  if (base === null) notify({ title: `The base of ${ours} is missing`, body: `Without ${entry.base} it cannot be compared with herdr's ${entry.name}: README, "herdr app".`, level: "warning" });
  if (now === null) sayOnce(entry.name, "missing", { title: `herdr has no ${entry.name} at ${entry.source.path} any more`, body: `Check ${ours}: README, "herdr app".`, level: "warning" });
  else if (typeof now === "string" && typeof base === "string" && now !== base) {
    sayOnce(entry.name, digest(now), { title: `herdr changed its ${entry.name}`, body: `Port the change to ${ours}: README, "herdr app".`, level: "warning" });
  }
}

async function watch() {
  const { list, problem } = await upstreams();
  if (problem) {
    notify({ title: "Upstream watch: upstreams.json unusable", body: `${problem}. Nothing is watched until it is fixed: README, "herdr app".`, level: "warning" });
    return;
  }
  const failed = [];
  for (const entry of list) {
    try {
      if (entry.kind === "github-release") await compareRelease(entry, failed);
      else if (entry.kind === "herdr-shipped" && !entry.compared_by) await compareShipped(entry);
    } catch (e) {
      console.warn(`upstream-watch: cannot check ${JSON.stringify(entry?.name ?? entry)}: ${firstLine(e)}`);
    }
  }
  if (failed.length) console.warn(`upstream-watch: cannot ask GitHub for the latest releases (${failed.join("; ")})`);
}

export default class UpstreamWatch extends View {
  init(_props, cx) {
    if (checking()) return;
    this.last = null;
    this.check(cx);
    cx.timer.every(TICK, (cx) => this.check(cx));
  }

  check(cx) {
    if (!window()?.visible || (this.last !== null && Date.now() - this.last < CHECK_EVERY)) return;
    this.last = Date.now();
    cx.spawn(() => watch());
  }

  render() {
    return div();
  }
}
