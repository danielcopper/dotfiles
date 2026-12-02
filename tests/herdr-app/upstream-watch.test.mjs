// Tests for upstreams.json, the list of what the herdr-app package took from
// elsewhere, and for the upstream-watch mod that watches it; README, "herdr
// app", says what they cover and how to run them.

import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import process from "node:process";
import { setImmediate } from "node:timers";
import { fileURLToPath, pathToFileURL } from "node:url";
import { element, installHerdr, markedCopy } from "./herdr-stub.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const appDir = resolve(here, "../../herdr-app/.config/herdr-app");
const modsDir = join(appDir, "mods");
const readmePath = resolve(here, "../../README.md");
const watchMain = join(modsDir, "upstream-watch/main.js");
const upstreamsText = readFileSync(join(appDir, "upstreams.json"), "utf8");
const upstreams = JSON.parse(upstreamsText).upstreams;
const realHome = process.env.HOME;
const memory = installHerdr("__watchHost");

const underTask = Boolean(process.env.UPSTREAM_WATCH_TEST_PERMISSION);
test("under mise run herdr-upstream-watch-test reads stay in the repo and nothing is written", { skip: !underTask && !process.permission && "node runs without --permission" }, () => {
  assert.ok(process.permission, "UPSTREAM_WATCH_TEST_PERMISSION is set but node runs without --permission");
  assert.equal(process.permission.has("fs.read", join(realHome, ".bashrc")), false);
  assert.equal(process.permission.has("fs.write", realHome), false);
  assert.equal(process.permission.has("fs.write", appDir), false);
  assert.equal(process.permission.has("fs.read", join(appDir, "upstreams.json")), true);
});

// ---- upstreams.json ----

const KINDS = ["herdr-shipped", "github-release"];
const TAG = /^[\w.+-]+$/;
const isPath = (p) => typeof p === "string" && p !== "" && !p.startsWith("/") && !p.split("/").includes("..");
const sha256 = (path) => createHash("sha256").update(readFileSync(path)).digest("hex");
const releases = upstreams.filter((u) => u.kind === "github-release");
const shipped = upstreams.filter((u) => u.kind === "herdr-shipped");

test("upstreams.json lists each original once, by name and kind, with its source and our files, and every file it names is in the package", () => {
  assert.ok(Array.isArray(upstreams) && upstreams.length > 0, "an upstreams list");
  assert.equal(new Set(upstreams.map((u) => u.name)).size, upstreams.length, "names are unique");
  for (const u of upstreams) {
    const at = JSON.stringify(u.name);
    assert.ok(typeof u.name === "string" && u.name !== "", `${at}: a name`);
    assert.ok(KINDS.includes(u.kind), `${at}: kind ${u.kind}`);
    const keys = u.kind === "herdr-shipped" ? ["name", "kind", "source", "base", "files", "compared_by"] : ["name", "kind", "source", "files"];
    assert.deepEqual(Object.keys(u).filter((k) => !keys.includes(k)), [], `${at}: no other keys`);
    assert.ok(Array.isArray(u.files) && u.files.length > 0, `${at}: files`);
    if (u.kind === "herdr-shipped") {
      assert.deepEqual(Object.keys(u.source), ["path"], `${at}: source is herdr's path`);
      assert.ok(isPath(u.source.path), `${at}: source.path`);
      assert.ok(isPath(u.base), `${at}: base`);
      assert.ok(u.compared_by === undefined || (typeof u.compared_by === "string" && existsSync(join(modsDir, u.compared_by, "main.js"))), `${at}: compared_by`);
      for (const f of [u.base, ...u.files]) assert.ok(isPath(f) && existsSync(join(appDir, f)), `${at}: ${f}`);
    } else {
      assert.deepEqual(Object.keys(u.source), ["repo", "tag"], `${at}: source is a repo and a tag`);
      assert.match(u.source.repo, /^[\w.-]+\/[\w.-]+$/, `${at}: repo`);
      assert.match(u.source.tag, TAG, `${at}: tag`);
      for (const f of u.files) {
        assert.deepEqual(Object.keys(f), ["path", "from", "sha256"], `${at}: ${JSON.stringify(f)}`);
        assert.ok(isPath(f.path) && existsSync(join(appDir, f.path)), `${at}: ${f.path}`);
        assert.ok(isPath(f.from), `${at}: from ${f.from}`);
        assert.match(f.sha256, /^[0-9a-f]{64}$/, `${at}: sha256 of ${f.path}`);
      }
    }
  }
});

test("each unchanged copy of a release holds the file of its pinned tag: its sha256 is the one upstreams.json records", () => {
  assert.ok(releases.length > 0, "github-release entries");
  for (const u of releases) for (const f of u.files) assert.equal(sha256(join(appDir, f.path)), f.sha256, `${u.name}: ${f.path}`);
});

test("the personal layout's base, herdr's main layout as cloned, is in the package and parses, and personal.json is cloned from main", () => {
  const layout = shipped.find((u) => u.source.path === "layouts/main.json");
  assert.deepEqual([layout?.base, layout?.files], ["layouts/upstream/main.json", ["layouts/personal.json"]]);
  const base = JSON.parse(readFileSync(join(appDir, layout.base), "utf8"));
  assert.equal(base.id, "root");
  assert.ok(Array.isArray(base.children) && base.children.length > 0, "a layout tree");
  assert.equal(JSON.parse(readFileSync(join(appDir, "layouts/personal.json"), "utf8")).cloned_from?.name, "main");
});

test("the copies that compare themselves with herdr's mods compare exactly the files upstreams.json lists for them", () => {
  const calls = (mod) => [...readFileSync(join(modsDir, mod, "main.js"), "utf8").matchAll(/compareWithHerdr\(cx, "([^"]+)", "([^"]+)"\)/g)].map((m) => [m[1], m[2]]);
  const copies = [...new Set(shipped.map((u) => u.compared_by).filter(Boolean))].sort();
  assert.deepEqual(copies, ["side-bar", "status-bar", "tab-bar"]);
  for (const mod of copies) {
    const listed = shipped.filter((u) => u.compared_by === mod).map((u) => [u.source.path, u.base].map((p) => p.replace(/^mods\//, "")));
    assert.deepEqual(calls(mod).sort(), listed.sort(), mod);
  }
  assert.ok(markedCopy(join(modsDir, "tab-bar/main.js"), "compare"), "the compare block these calls use");
});

test("the README names upstreams.json for the releases taken and states none of their tags", () => {
  const readme = readFileSync(readmePath, "utf8");
  const section = readme.slice(readme.indexOf("\n## herdr app\n"), readme.indexOf("\n## ", readme.indexOf("\n## herdr app\n") + 1));
  assert.ok(section.includes("`upstreams.json`"), "the herdr app section names upstreams.json");
  for (const u of releases) assert.ok(!readme.includes(u.source.tag), `${u.name}'s ${u.source.tag}`);
});

test("the personal layout keeps upstream-watch running in an empty block, as it keeps claude-resume", () => {
  const blocks = [];
  const walk = (n) => {
    if (n?.content?.mod) blocks.push(n);
    for (const c of n?.children ?? []) walk(c);
  };
  walk(JSON.parse(readFileSync(join(appDir, "layouts/personal.json"), "utf8")));
  const block = (mod) => blocks.filter((b) => b.content.mod === mod).map(({ id, ...rest }) => rest);
  assert.deepEqual(block("upstream-watch"), [{ type: "block", content: { mod: "upstream-watch" }, size: { px: 0 } }]);
  assert.deepEqual(block("upstream-watch"), block("claude-resume").map((b) => ({ ...b, content: { mod: "upstream-watch" } })));
  assert.deepEqual(JSON.parse(readFileSync(join(modsDir, "upstream-watch/mod.json"), "utf8")).place, "none");
});

// ---- The upstream-watch mod (mods/upstream-watch/) ----

const HOME = "/home/u";
const APP = "/fake-home";
const DAY = 24 * 60 * 60 * 1000;
const ASK = (repo) => ["gh", ["api", `repos/${repo}/releases/latest`, "--jq", ".tag_name"], { cwd: HOME }];
const ASKS = releases.map((u) => ASK(u.source.repo));

let starts = 0;
const layoutBase = () => readFileSync(join(appDir, "layouts/upstream/main.json"), "utf8");
const watchModule = async () => (await import(`${pathToFileURL(watchMain).href}?start=${++starts}`)).default;

async function settle() {
  for (let i = 0; i < 30; i++) await new Promise((r) => setImmediate(r));
}

// `latest`: repo -> its latest tag, or an exec result, or an Error to reject with.
function fakeHost({ latest = {}, files } = {}) {
  const base = layoutBase();
  const host = {
    now: 1_000_000_000_000,
    visible: true,
    checkingNow: false,
    notes: [],
    execs: [],
    reads: [],
    files: files ?? { [`${APP}/upstreams.json`]: upstreamsText, [`${APP}/layouts/main.json`]: base, [`${APP}/layouts/upstream/main.json`]: base },
    latest: { ...Object.fromEntries(releases.map((u) => [u.source.repo, u.source.tag])), ...latest },
    appHome: () => APP,
    home: () => HOME,
    checking: () => host.checkingNow,
    window: () => (host.checkingNow ? null : { visible: host.visible }),
    notify: (n) => host.notes.push([n.title, n.body, n.level]),
    readTextFile: async (path) => {
      host.reads.push(path);
      const now = host.files[path];
      if (now instanceof Error) throw now;
      return now ?? null;
    },
    exec: async (command, args, opts) => {
      host.execs.push([command, args, opts]);
      const answer = host.latest[args[1].replace(/^repos\/|\/releases\/latest$/g, "")];
      if (answer instanceof Error) throw answer;
      return typeof answer === "string" ? { code: 0, stdout: `${answer}\n`, stderr: "" } : answer;
    },
    div: () => element("div"),
  };
  return host;
}

// One start of the mod: its view's init, the timer it starts and the warnings it writes.
async function start(host, Watch) {
  Watch ??= await watchModule();
  globalThis.__watchHost = host;
  const timers = [];
  const lines = [];
  const cx = { spawn: (fn) => Promise.resolve().then(() => fn(cx)), timer: { every: (ms, fn) => timers.push({ ms, fn }) } };
  const warn = console.warn;
  const now = Date.now;
  console.warn = (...args) => lines.push(args.join(" "));
  Date.now = () => host.now;
  const view = new Watch();
  try {
    view.init({}, cx);
    await settle();
  } finally {
    console.warn = warn;
    Date.now = now;
  }
  const tick = async () => {
    console.warn = (...args) => lines.push(args.join(" "));
    Date.now = () => host.now;
    try {
      for (const t of timers) t.fn(cx);
      await settle();
    } finally {
      console.warn = warn;
      Date.now = now;
    }
  };
  return { view, timers, lines, tick };
}

const fresh = () => memory.clear();

test("UI: at start it asks gh in the home folder for each release's latest tag and says nothing while each is the pinned one and herdr's main layout its base", async () => {
  fresh();
  const host = fakeHost();
  const { lines } = await start(host);
  assert.deepEqual([host.execs, host.notes, lines], [ASKS, [], []]);
});

const released = (name, latest, pinned) => [`${name} has ${latest} (we have ${pinned})`, 'README, "herdr app", says how to take it over.', "info"];

test("UI: a newer release is said in one notice per entry and version, not again at the next start, and again for the next version", async () => {
  fresh();
  const [first, second] = releases;
  const host = fakeHost({ latest: { [first.source.repo]: "v9.0.0", [second.source.repo]: "v8.0.0" } });
  await start(host);
  assert.deepEqual(host.notes, [released(first.name, "v9.0.0", first.source.tag), released(second.name, "v8.0.0", second.source.tag)]);
  host.notes = [];
  await start(host);
  assert.deepEqual(host.notes, [], "the next start");
  host.latest[first.source.repo] = "v9.1.0";
  await start(host);
  assert.deepEqual(host.notes, [released(first.name, "v9.1.0", first.source.tag)], "the next version");
});

const layoutChanged = ["herdr changed its main layout", 'Port the change to layouts/personal.json: README, "herdr app".', "warning"];

test("UI: herdr's main layout other than its base is said once per text of herdr's, across starts; the files the copies compare themselves are not read", async () => {
  fresh();
  const host = fakeHost();
  host.files[`${APP}/layouts/main.json`] = `${layoutBase()} `;
  await start(host);
  assert.deepEqual(host.notes, [layoutChanged]);
  assert.deepEqual(host.reads.filter((p) => p.includes("/mods/")), [], "no mod file read");
  host.notes = [];
  await start(host);
  assert.deepEqual(host.notes, [], "the same text at the next start");
  host.files[`${APP}/layouts/main.json`] = `${layoutBase()}  `;
  await start(host);
  assert.deepEqual(host.notes, [layoutChanged], "herdr's next text");
  host.notes = [];
  host.files[`${APP}/layouts/main.json`] = layoutBase();
  await start(host);
  assert.deepEqual(host.notes, [], "ported");
});

test("UI: herdr's main layout gone is said once; its base gone is said at every check; neither writes to the log", async () => {
  fresh();
  const host = fakeHost();
  delete host.files[`${APP}/layouts/main.json`];
  const gone = ["herdr has no main layout at layouts/main.json any more", 'Check layouts/personal.json: README, "herdr app".', "warning"];
  let run = await start(host);
  await start(host);
  assert.deepEqual([host.notes, run.lines], [[gone], []]);
  host.notes = [];
  host.files[`${APP}/layouts/main.json`] = layoutBase();
  delete host.files[`${APP}/layouts/upstream/main.json`];
  const noBase = ["The base of layouts/personal.json is missing", 'Without layouts/upstream/main.json it cannot be compared with herdr\'s main layout: README, "herdr app".', "warning"];
  run = await start(host);
  await start(host);
  assert.deepEqual([host.notes, run.lines], [[noBase, noBase], []]);
});

test("UI: a read it cannot make is one line in herdr's log and no notice", async () => {
  fresh();
  const host = fakeHost();
  host.files[`${APP}/layouts/main.json`] = new Error("read broke");
  const { lines } = await start(host);
  assert.deepEqual([lines, host.notes], [["upstream-watch: cannot compare with herdr's main layout: layouts/main.json: read broke"], []]);
});

test("UI: a gh that cannot start, fails or answers no tag is one line in herdr's log for the whole check and no notice", async () => {
  const [first, second] = releases;
  const names = `${first.name}: %s; ${second.name}: %s`;
  for (const [what, answer, why] of [
    ["not installed", new Error("No such file or directory (os error 2)\nmore"), "No such file or directory (os error 2)"],
    ["offline", { code: 1, stdout: "", stderr: "error connecting to api.github.com\ncheck your internet connection\n" }, "error connecting to api.github.com"],
    ["a silent failure", { code: 4, stdout: "", stderr: "" }, "gh exited 4"],
    ["no tag", { code: 0, stdout: "<html>\n", stderr: "" }, "gh's answer is no tag: <html>"],
  ]) {
    fresh();
    const host = fakeHost({ latest: { [first.source.repo]: answer, [second.source.repo]: answer } });
    const { lines } = await start(host);
    assert.deepEqual([lines, host.notes], [[`upstream-watch: cannot ask GitHub for the latest releases (${names.replaceAll("%s", why)})`], []], what);
  }
});

test("UI: an upstreams.json it cannot use is said in a notice at each check, and nothing is asked or compared", async () => {
  for (const [what, text, problem] of [
    ["missing", undefined, `${APP}/upstreams.json is missing`],
    ["no JSON", "{", `${APP}/upstreams.json: `],
    ["no list", '{"upstreams": {}}', `${APP}/upstreams.json has no "upstreams" list`],
  ]) {
    fresh();
    const host = fakeHost();
    if (text === undefined) delete host.files[`${APP}/upstreams.json`];
    else host.files[`${APP}/upstreams.json`] = text;
    await start(host);
    assert.deepEqual([host.execs, host.reads], [[], [`${APP}/upstreams.json`]], what);
    assert.equal(host.notes.length, 1, what);
    const [title, body, level] = host.notes[0];
    assert.deepEqual([title, level], ["Upstream watch: upstreams.json unusable", "warning"], what);
    assert.ok(body.startsWith(problem) && body.endsWith('. Nothing is watched until it is fixed: README, "herdr app".'), `${what}: ${body}`);
  }
});

test("UI: an entry it cannot read is one line in herdr's log, and the others are still checked", async () => {
  fresh();
  const host = fakeHost({ latest: { [releases[0].source.repo]: "v9.0.0" } });
  host.files[`${APP}/upstreams.json`] = JSON.stringify({ upstreams: [null, { name: "odd", kind: "github-release" }, releases[0]] });
  const { lines } = await start(host);
  assert.equal(lines.length, 2);
  assert.match(lines[0], /^upstream-watch: cannot check null: \S/);
  assert.match(lines[1], /^upstream-watch: cannot check "odd": \S/);
  assert.deepEqual(host.notes, [released(releases[0].name, "v9.0.0", releases[0].source.tag)]);
});

test("UI: it checks again at the first tick 24 h after the last check while the window is seen, never before, and not while the window is not seen", async () => {
  fresh();
  const host = fakeHost();
  const run = await start(host);
  assert.equal(host.execs.length, ASKS.length, "at start");
  assert.deepEqual(run.timers.map((t) => t.ms), [15 * 60 * 1000], "one timer, every 15 min");
  host.now += DAY - 1;
  await run.tick();
  assert.equal(host.execs.length, ASKS.length, "a ms before 24 h");
  host.now += 1;
  host.visible = false;
  await run.tick();
  assert.equal(host.execs.length, ASKS.length, "24 h, the window not seen");
  host.visible = true;
  await run.tick();
  assert.equal(host.execs.length, 2 * ASKS.length, "24 h, the window seen");
  await run.tick();
  assert.equal(host.execs.length, 2 * ASKS.length, "the next tick");
});

test("UI: a start while the window is not seen checks at the first tick it is", async () => {
  fresh();
  const host = fakeHost();
  host.visible = false;
  const run = await start(host);
  assert.deepEqual([host.execs, host.reads], [[], []]);
  host.visible = true;
  await run.tick();
  assert.deepEqual(host.execs, ASKS);
});

test("UI: under herdr-app check it reads, asks and says nothing and starts no timer", async () => {
  fresh();
  const host = fakeHost({ latest: { [releases[0].source.repo]: "v9.0.0" } });
  host.checkingNow = true;
  const { timers, lines } = await start(host);
  assert.deepEqual([host.reads, host.execs, host.notes, timers, lines], [[], [], [], [], []]);
});

test("UI: it draws an empty element", async () => {
  fresh();
  const { view } = await start(fakeHost());
  const el = view.render();
  assert.deepEqual([el.kind, el.kids, el.calls], ["div", [], []]);
});
