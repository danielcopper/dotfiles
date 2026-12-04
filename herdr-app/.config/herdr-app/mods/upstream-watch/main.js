// README, "herdr app".

import { View, div } from "gpui-kit";
import { appHome, checking, exec, home, notify, readTextFile, window } from "herdr";

// ---- compare: the same in tab-bar/main.js, side-bar/main.js, status-bar/main.js and upstream-watch/main.js ----
// herdr's file as it was when copied (its base) beside what was made from
// it: says when herdr's file is no longer that base; README, "herdr app",
// says how to port.

// Module code runs once per source version, shared by every copy.
const compared = new Set();

function compareAtStart(cx, what) {
  if (compared.has(what.base) || checking()) return;
  compared.add(what.base);
  cx.spawn(() => compareWithHerdr(what));
}

// FNV-1a: herdr's file has no version of its own, so its text stands for one.
function digest(text) {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193) >>> 0;
  return h.toString(16).padStart(8, "0");
}

// `shipped`: herdr's file, `base`: the base kept of it, both relative to
// appHome(); `name` calls herdr's file in the notices, `ours` what was made
// from it, `by` the mod in the log. Paths shown are relative to herdr's top
// folder (mods/, layouts/), a base inside `ours` to `ours`. `say` gets each
// notice with what it is about ("herdr" or "base") and that one's version.
// It returns whether both files were read.
async function compareWithHerdr({ by, name, shipped, base, ours, say = (notice) => notify(notice) }) {
  const top = `${shipped.split("/")[0]}/`;
  const shown = (path) => (path.startsWith(top) ? path.slice(top.length) : path);
  const read = async (path) => {
    try {
      return await readTextFile(`${appHome()}/${path}`);
    } catch (e) {
      console.warn(`${by}: cannot compare with herdr's ${name}: ${shown(path)}: ${e?.message ?? e}`);
      return undefined;
    }
  };
  const [now, kept] = await Promise.all([read(shipped), read(base)]);
  const where = `${top}${shown(shipped).split("/")[0]}`;
  const without = base.startsWith(`${ours}/`) ? base.slice(ours.length + 1) : shown(base);
  if (now === null) say({ title: `herdr has no ${name} at ${where} any more`, body: `Check the copy (${ours}): README, "herdr app".`, level: "warning" }, "herdr", "gone");
  if (kept === null) say({ title: `The copy of herdr's ${name} (${ours}) has lost its base`, body: `Without ${without} it cannot compare itself with herdr's ${name}: README, "herdr app".`, level: "warning" }, "base", "missing");
  if (typeof now === "string" && typeof kept === "string" && now !== kept) {
    say({ title: `herdr changed its ${name}`, body: `Port the change to the copy (${ours}): README, "herdr app".`, level: "warning" }, "herdr", digest(now));
  }
  return typeof now === "string" && typeof kept === "string";
}
// ---- end compare ----

const CHECK_EVERY = 24 * 60 * 60 * 1000;
// Timers keep running while the window is not seen: a check due then waits for the next tick it is seen.
const TICK = 15 * 60 * 1000;
const RETRY_AFTER = 60 * 60 * 1000;
const FAILS_SAID = 3;
// herdr's default, named here because LOST_AFTER counts from it.
const GH_TIMEOUT = 30 * 1000;
const LOST_AFTER = GH_TIMEOUT + 5 * 1000;
const SAID = "said";
const LAST = "last";
const FAILING = "failing";
const TAG = /^[\w.+-]+$/;

// One check at a time: every window's copy shares the module and its localStorage.
// A check whose `at`, when it last asked gh, is LOST_AFTER old is taken for lost.
let running = null;

const firstLine = (e) => String(e?.message ?? e).trim().split("\n")[0];
const isMap = (v) => v !== null && typeof v === "object" && !Array.isArray(v);

function load(key, valid, fallback) {
  try {
    const value = JSON.parse(localStorage.getItem(key));
    return valid(value) ? value : fallback;
  } catch {
    return fallback;
  }
}

const save = (key, value) => localStorage.setItem(key, JSON.stringify(value));

function sayOnce(slot, version, notice) {
  const said = load(SAID, isMap, {});
  if (said[slot] === version) return;
  said[slot] = version;
  save(SAID, said);
  notify(notice);
}

function forget(slot, version) {
  const said = load(SAID, isMap, {});
  if (!(slot in said) || (version !== undefined && said[slot] !== version)) return;
  delete said[slot];
  save(SAID, said);
}

function failing() {
  const all = load(FAILING, isMap, {});
  return Object.fromEntries(Object.entries(all).filter(([, f]) => Number.isFinite(f?.count) && Number.isFinite(f?.at)));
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
  if (!list.length) return { problem: `${path} has an empty "upstreams" list` };
  return { list };
}

// An answer that asking again will not change.
const lasting = (message) => Object.assign(new Error(message), { lasting: true });

async function latestRelease(repo, lock) {
  lock.at = Date.now();
  const r = await exec("gh", ["api", `repos/${repo}/releases/latest`, "--jq", ".tag_name"], { cwd: home(), timeout: GH_TIMEOUT });
  if (r.code !== 0) {
    const stderr = String(r.stderr ?? "");
    const why = firstLine(stderr) || `gh exited ${r.code}`;
    // gh's exit code 4: not logged in.
    throw r.code === 4 || stderr.includes("(HTTP 404)") ? lasting(why) : new Error(why);
  }
  const tag = String(r.stdout ?? "").trim();
  if (!TAG.test(tag)) throw lasting(`gh's answer is no tag: ${firstLine(tag)}`);
  return tag;
}

async function compareRelease(entry, before, failures, failed, lock) {
  const { repo, tag } = entry.source;
  let latest;
  try {
    latest = await latestRelease(repo, lock);
  } catch (e) {
    const why = firstLine(e);
    const said = before?.said ?? {};
    const failure = { count: (before?.count ?? 0) + 1, at: Date.now(), said };
    // Any other failure's text changes with the way the network fails.
    const [kind, version] = e?.lasting ? ["lasting", why] : ["transient", "unreachable"];
    if ((e?.lasting || failure.count >= FAILS_SAID) && said[kind] !== version) {
      failure.said = { ...said, [kind]: version };
      notify({ title: `Cannot ask GitHub for ${entry.name}'s latest release`, body: `${why}. Check gh and the entry in upstreams.json: README, "herdr app".`, level: "warning" });
    }
    failures[entry.name] = failure;
    failed.push(`${entry.name}: ${why}`);
    return;
  }
  if (latest !== tag) sayOnce(entry.name, latest, { title: `${entry.name} has ${latest} (we have ${tag})`, body: 'README, "herdr app", says how to take it over.', level: "info" });
}

async function compareWatched({ name, source, base, files = [] }) {
  const read = async (path) => {
    try {
      return await readTextFile(`${appHome()}/${path}`);
    } catch (e) {
      console.warn(`upstream-watch: cannot compare with herdr's ${name}: ${path.replace(/^mods\//, "")}: ${firstLine(e)}`);
      return undefined;
    }
  };
  const [herdrs, bases] = await Promise.all([source.path, base].map((dir) => Promise.all(source.files.map((f) => read(`${dir}/${f}`)))));
  if ([...herdrs, ...bases].includes(undefined)) return;
  const lost = source.files.filter((_, i) => bases[i] === null);
  if (lost.length) {
    sayOnce(`${name}/base`, lost.join(","), { title: `upstream-watch has lost its base of herdr's ${name}`, body: `Without ${lost.join(", ")} in ${base} it cannot compare herdr's ${name} with it: README, "herdr app".`, level: "warning" });
  } else forget(`${name}/base`);
  const changed = source.files.filter((_, i) => herdrs[i] !== null && bases[i] !== null && herdrs[i] !== bases[i]);
  const gone = source.files.filter((_, i) => herdrs[i] === null);
  if (!changed.length && !gone.length) {
    if (!lost.length) forget(`${name}/herdr`);
    return;
  }
  const what = [changed.length && `changed: ${changed.join(", ")}`, gone.length && `gone: ${gone.join(", ")}`].filter(Boolean).join("; ");
  const version = digest(JSON.stringify([changed.map((f) => [f, herdrs[source.files.indexOf(f)]]), gone]));
  const told = `${what[0].toUpperCase()}${what.slice(1)}.`;
  sayOnce(`${name}/herdr`, version, files.length ? {
    title: `herdr changed its ${name}`,
    body: `${told} ${files.join(", ")} takes lines of it: port the change there (diff -r ${base} ${source.path}), then copy herdr's files over the base: README, "herdr app".`,
    level: "warning",
  } : {
    title: `herdr changed its ${name}`,
    body: `${told} Nothing here is copied from it: see whether the change fixes something our copies need (diff -r ${base} ${source.path}), then copy herdr's files over the base: README, "herdr app".`,
    level: "info",
  });
}

// `only`: the names of the release entries to ask again, or null for all entries.
async function watch(only, lock) {
  const { list, problem } = await upstreams();
  if (problem) {
    notify({ title: "Upstream watch: upstreams.json unusable", body: `${problem}. Nothing is watched until it is fixed: README, "herdr app".`, level: "warning" });
    save(FAILING, {});
  } else {
    await watchList(list, only, lock);
  }
  if (!only) save(LAST, Date.now());
}

async function watchList(list, only, lock) {
  const before = failing();
  const failures = only ? Object.fromEntries(Object.entries(before).filter(([name]) => !only.includes(name))) : {};
  const entries = only ? list.filter((e) => only.includes(e?.name) && e.kind === "github-release") : list;
  const failed = [];
  for (const entry of entries) {
    try {
      if (entry.kind === "github-release") await compareRelease(entry, before[entry.name], failures, failed, lock);
      else if (entry.kind === "herdr-watched") await compareWatched(entry);
      else if (entry.kind !== "herdr-shipped") console.warn(`upstream-watch: cannot check ${JSON.stringify(entry.name)}: unknown kind ${JSON.stringify(entry.kind)}`);
      else if (!entry.compared_by) {
        const slot = (about) => `${entry.name}/${about}`;
        const say = (notice, about, version) => sayOnce(slot(about), version, notice);
        if (await compareWithHerdr({ by: "upstream-watch", name: entry.name, shipped: entry.source.path, base: entry.base, ours: entry.files.join(", "), say })) {
          forget(slot("herdr"), "gone");
          forget(slot("base"), "missing");
        }
      }
    } catch (e) {
      console.warn(`upstream-watch: cannot check ${JSON.stringify(entry?.name ?? entry)}: ${firstLine(e)}`);
    }
  }
  if (failed.length) console.warn(`upstream-watch: cannot ask GitHub for the latest releases (${failed.join("; ")})`);
  save(FAILING, failures);
}

export default class UpstreamWatch extends View {
  init(_props, cx) {
    if (checking()) return;
    this.check(cx);
    cx.timer.every(TICK, (cx) => this.check(cx));
  }

  check(cx) {
    const now = Date.now();
    if ((running && now - running.at < LOST_AFTER) || !window()?.visible) return;
    const failures = failing();
    const due = Object.keys(failures).filter((name) => now - failures[name].at >= RETRY_AFTER);
    const last = load(LAST, Number.isFinite, null);
    const full = last === null || now - last >= CHECK_EVERY;
    if (!full && !due.length) return;
    const lock = (running = { at: now });
    cx.spawn(async () => {
      try {
        await watch(full ? null : due, lock);
      } finally {
        if (running === lock) running = null;
      }
    });
  }

  render() {
    return div();
  }
}
