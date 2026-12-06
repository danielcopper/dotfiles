// Tests for upstreams.json, the list of what the herdr-app package took from
// elsewhere, and for the upstream-watch mod that watches it; README, "herdr
// app", says what they cover and how to run them.

import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync } from "node:fs";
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

const KINDS = ["herdr-shipped", "herdr-watched", "github-release"];
const TAG = /^[\w.+-]+$/;
const isPath = (p) => typeof p === "string" && p !== "" && !p.startsWith("/") && !p.split("/").includes("..");
const sha256 = (path) => createHash("sha256").update(readFileSync(path)).digest("hex");
const releases = upstreams.filter((u) => u.kind === "github-release");
const shipped = upstreams.filter((u) => u.kind === "herdr-shipped");
const watched = upstreams.filter((u) => u.kind === "herdr-watched");

test("upstreams.json lists each original once, by name and kind, with its source and our files, and every file it names is in the package", () => {
  assert.ok(Array.isArray(upstreams) && upstreams.length > 0, "an upstreams list");
  assert.equal(new Set(upstreams.map((u) => u.name)).size, upstreams.length, "names are unique");
  for (const u of upstreams) {
    const at = JSON.stringify(u.name);
    assert.ok(typeof u.name === "string" && u.name !== "", `${at}: a name`);
    assert.ok(KINDS.includes(u.kind), `${at}: kind ${u.kind}`);
    const keys = { "herdr-shipped": ["name", "kind", "source", "base", "files", "compared_by"], "herdr-watched": ["name", "kind", "source", "base", "files"] }[u.kind] ?? ["name", "kind", "source", "files"];
    assert.deepEqual(Object.keys(u).filter((k) => !keys.includes(k)), [], `${at}: no other keys`);
    if (u.kind === "herdr-watched") {
      assert.deepEqual(Object.keys(u.source), ["path", "files"], `${at}: source is herdr's mod folder and its files`);
      assert.match(u.source.path, /^mods\/[\w.-]+$/, `${at}: source.path`);
      assert.equal(u.base, u.source.path.replace(/^mods\//, "mods/upstream/"), `${at}: base`);
      assert.ok(Array.isArray(u.source.files) && u.source.files.length > 0 && u.source.files.every((f) => /^[\w.-]+$/.test(f)), `${at}: source.files`);
      for (const f of u.source.files) assert.ok(existsSync(join(appDir, u.base, f)), `${at}: ${u.base}/${f}`);
      for (const f of u.files ?? []) assert.ok(isPath(f) && existsSync(join(appDir, f)), `${at}: ${f}`);
      assert.ok(u.files === undefined || u.files.length > 0, `${at}: files, when given, lists ours that take lines of it`);
      continue;
    }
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

test("the personal layout's base, herdr's main layout as last compared, is in the package and parses, and personal.json is cloned from main", () => {
  const layout = shipped.find((u) => u.source.path === "layouts/main.json");
  assert.deepEqual([layout?.base, layout?.files], ["layouts/upstream/main.json", ["layouts/personal.json"]]);
  const base = JSON.parse(readFileSync(join(appDir, layout.base), "utf8"));
  assert.equal(base.id, "root");
  assert.ok(Array.isArray(base.children) && base.children.length > 0, "a layout tree");
  assert.equal(JSON.parse(readFileSync(join(appDir, "layouts/personal.json"), "utf8")).cloned_from?.name, "main");
});

// ---- The personal layout (layouts/personal.json) ----

const personal = () => JSON.parse(readFileSync(join(appDir, "layouts/personal.json"), "utf8"));
const nodeById = (node, id) => (node?.id === id ? node : (node?.children ?? []).map((c) => nodeById(c, id)).find(Boolean) ?? null);
const nodesOf = (node) => [node, ...(node.children ?? []).flatMap(nodesOf)];
const zeroBlock = (mod) => ({ id: mod, type: "block", content: { mod }, size: { px: 0 } });
const PANE_CORNERS = {
  kind: "choice",
  label: "Pane corners",
  description: "Round or square corners on the sheet, panes and panel.",
  default: "round",
  choices: [{ value: "round", label: "Round" }, { value: "square", label: "Square" }],
  set: { square: { sheet: { corners: null }, main: { content: { pane: { corners: null } } }, panel: { corners: null } } },
};

const SWITCH_POSITION = {
  kind: "choice",
  label: "Switch position",
  description: "Where the Chat and Terminal switch stands in a pane's header.",
  default: "left",
  choices: [{ value: "left", label: "Left" }, { value: "right", label: "Right" }],
};

const SHOW_SWITCH = {
  kind: "choice",
  label: "Show switch",
  description: "When a pane's header shows the Chat and Terminal switch: on hover it keeps its room while hidden, so its appearing moves nothing.",
  default: "hover",
  choices: [{ value: "hover", label: "On hover" }, { value: "always", label: "Always" }],
};

// What the personal layout makes of herdr's main layout: README, "herdr app".
function personalFrom(main) {
  const tree = JSON.parse(JSON.stringify(main));
  const at = (id) => nodeById(tree, id);
  const { options, ...root } = tree;
  delete root.preview;
  root.cloned_from = personal().cloned_from;
  root.options = { ...options, switch_position: SWITCH_POSITION, show_switch: SHOW_SWITCH, pane_corners: PANE_CORNERS };
  at("spaces").content = { mod: "side-bar", props: { part: "spaces" } };
  at("agents").content = { mod: "side-bar", props: { part: "agents" } };
  at("agents").min = 36;
  at("tabs").content = { mod: "tab-bar" };
  at("main").content.pane.header.content = { mod: "pane-header" };
  at("sheet").children = [
    { id: "work-stack", type: "stack", children: [at("main"), { id: "board", type: "block", content: { mod: "lasso", props: { layer: true } } }], active: "main" },
    at("panel"),
  ];
  at("work").children.push(
    { id: "status", type: "block", content: { mod: "status-bar" }, size: { px: 28 } },
    zeroBlock("focus-history"), zeroBlock("claude-resume"), zeroBlock("upstream-watch"),
  );
  return root;
}

test("the personal layout is herdr's main layout as its base holds it, with our parts alone: the side bar's spaces and agents parts in herdr's spaces and agents blocks, the agents block's min its folded header, the tab bar in the tabs block, the pane header as the panes' header, the board layer around the tab's content in the sheet, the status bar below work-bottom, the empty blocks, and after herdr's options the pane header's switch_position and show_switch options and the pane_corners option last", () => {
  const base = JSON.parse(readFileSync(join(appDir, "layouts/upstream/main.json"), "utf8"));
  assert.deepEqual(personal(), personalFrom(base));
  assert.deepEqual(Object.keys(personal().options), ["pane_gaps", "sidebar_button", "space_marks", "helpers", "switch_position", "show_switch", "pane_corners"], "herdr's options in herdr's order, pane_corners last, so its square wins");
});

test("every node an option of the personal layout sets is in it once, as herdr's layout reader asks", () => {
  const ids = nodesOf(personal()).map((n) => n.id);
  assert.equal(new Set(ids).size, ids.length, "ids are unique");
  for (const [name, option] of Object.entries(personal().options)) {
    for (const [value, nodes] of Object.entries(option.set ?? {})) {
      assert.ok(option.choices.some((c) => c.value === value), `${name}: ${value} is a choice`);
      for (const id of Object.keys(nodes)) assert.equal(ids.filter((x) => x === id).length, 1, `${name}.${value}: ${id}`);
    }
  }
});

test("no node inside the personal layout's rounded sheet, the board layer's included, has a radius, border, focus border, shadow or corners of its own, nor its panes a radius or shadow: all but corners would turn the sheet's corners off, and herdr ignores corners there", () => {
  const sheet = nodeById(personal(), "sheet");
  assert.ok(sheet.corners, "the sheet is rounded");
  for (const n of nodesOf(sheet).slice(1)) {
    assert.deepEqual(["radius", "border", "focus", "shadow", "corners"].filter((k) => n[k] !== undefined), [], n.id);
    assert.deepEqual(["radius", "shadow"].filter((k) => n.content?.pane?.[k] !== undefined), [], `${n.id}: its panes`);
  }
});

test("herdr's sheet-side and sheet-tabs mods are watched, each with every file its base holds, the side bar, the recent-spaces popup, the tab bar and the leader as what takes lines of sheet-side, the tab bar as what takes lines of sheet-tabs, and mods/upstream holds their bases alone", () => {
  assert.deepEqual(watched.map((u) => [u.name, u.source.path, u.files]).sort(), [["sheet-side mod", "mods/sheet-side", ["mods/side-bar/main.js", "mods/recent-spaces/main.js", "mods/tab-bar/main.js", "mods/leader/main.js"]], ["sheet-tabs mod", "mods/sheet-tabs", ["mods/tab-bar/main.js"]]]);
  assert.deepEqual(readdirSync(join(modsDir, "upstream")).sort(), watched.map((u) => u.base.slice("mods/upstream/".length)).sort());
  for (const u of watched) assert.deepEqual(readdirSync(join(appDir, u.base)).sort(), [...u.source.files].sort(), u.name);
});

test("the copies that compare themselves with herdr's mods compare exactly the files upstreams.json lists for them, under its names", () => {
  const KEYS = ["by", "name", "shipped", "base", "ours"];
  const calls = (mod) => [...readFileSync(join(modsDir, mod, "main.js"), "utf8").matchAll(/compareAtStart\(cx, \{([^}]*)\}\);/g)].map((m) => {
    const fields = [...m[1].matchAll(/(\w+): "([^"]*)"/g)];
    assert.deepEqual(fields.map((f) => f[1]), KEYS, `${mod}: ${m[0]}`);
    return fields.map((f) => f[2]);
  });
  const copies = [...new Set(shipped.map((u) => u.compared_by).filter(Boolean))].sort();
  assert.deepEqual(copies, ["pane-header", "side-bar", "status-bar", "tab-bar"]);
  for (const mod of copies) {
    const listed = shipped.filter((u) => u.compared_by === mod).map((u) => [mod, u.name, u.source.path, u.base, dirname(u.files[0])]);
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
const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const ASK = (repo) => ["gh", ["api", `repos/${repo}/releases/latest`, "--jq", ".tag_name"], { cwd: HOME, timeout: 30 * 1000 }];
const ASKS = releases.map((u) => ASK(u.source.repo));

let starts = 0;
const layoutBase = () => readFileSync(join(appDir, "layouts/upstream/main.json"), "utf8");
const watchedFiles = () => Object.fromEntries(watched.flatMap((u) => u.source.files.flatMap((f) => {
  const text = readFileSync(join(appDir, u.base, f), "utf8");
  return [[`${APP}/${u.source.path}/${f}`, text], [`${APP}/${u.base}/${f}`, text]];
})));
const watchModule = async () => (await import(`${pathToFileURL(watchMain).href}?start=${++starts}`)).default;

async function settle() {
  for (let i = 0; i < 30; i++) await new Promise((r) => setImmediate(r));
}

// `latest`: repo -> its latest tag, or an exec result, or an Error to reject with, or a promise of one.
function fakeHost({ latest = {}, files } = {}) {
  const base = layoutBase();
  const host = {
    now: 1_000_000_000_000,
    visible: true,
    checkingNow: false,
    notes: [],
    execs: [],
    reads: [],
    files: files ?? { [`${APP}/upstreams.json`]: upstreamsText, [`${APP}/layouts/main.json`]: base, [`${APP}/layouts/upstream/main.json`]: base, ...watchedFiles() },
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

async function start(host, Watch, windows = 1) {
  Watch ??= await watchModule();
  globalThis.__watchHost = host;
  const timers = [];
  const lines = [];
  const cx = { spawn: (fn) => Promise.resolve().then(() => fn(cx)), timer: { every: (ms, fn) => timers.push({ ms, fn }) } };
  const views = Array.from({ length: windows }, () => new Watch());
  const run = async (fn) => {
    const warn = console.warn;
    const now = Date.now;
    console.warn = (...args) => lines.push(args.join(" "));
    Date.now = () => host.now;
    try {
      fn();
      await settle();
    } finally {
      console.warn = warn;
      Date.now = now;
    }
  };
  await run(() => views.forEach((view) => view.init({}, cx)));
  const tick = () => run(() => timers.forEach((t) => t.fn(cx)));
  return { view: views[0], timers, lines, tick, run };
}

const fresh = () => memory.clear();

test("UI: at start it asks gh in the home folder, with herdr's 30 s timeout, for each release's latest tag and says nothing while each is the pinned one and herdr's main layout its base", async () => {
  fresh();
  const host = fakeHost();
  const { lines } = await start(host);
  assert.deepEqual([host.execs, host.notes, lines], [ASKS, [], []]);
});

const released = (name, latest, pinned) => [`${name} has ${latest} (we have ${pinned})`, 'README, "herdr app", says how to take it over.', "info"];

test("UI: a newer release is said in one notice per entry and version, not again at the next day's check, and again for the next version", async () => {
  fresh();
  const [first, second] = releases;
  const host = fakeHost({ latest: { [first.source.repo]: "v9.0.0", [second.source.repo]: "v8.0.0" } });
  await start(host);
  assert.deepEqual(host.notes, [released(first.name, "v9.0.0", first.source.tag), released(second.name, "v8.0.0", second.source.tag)]);
  host.notes = [];
  host.now += DAY;
  await start(host);
  assert.deepEqual([host.execs.length, host.notes], [2 * ASKS.length, []], "the next day");
  host.latest[first.source.repo] = "v9.1.0";
  host.now += DAY;
  await start(host);
  assert.deepEqual(host.notes, [released(first.name, "v9.1.0", first.source.tag)], "the next version");
});

test("UI: the same new tag on two entries is said for each", async () => {
  fresh();
  const [first, second] = releases;
  const host = fakeHost({ latest: { [first.source.repo]: "v9.0.0", [second.source.repo]: "v9.0.0" } });
  await start(host);
  assert.deepEqual(host.notes, [released(first.name, "v9.0.0", first.source.tag), released(second.name, "v9.0.0", second.source.tag)]);
});

test("UI: a start within a day of the last check, as after a reload, checks nothing; one a day after it checks", async () => {
  fresh();
  const host = fakeHost();
  await start(host);
  host.now += DAY - 1;
  await start(host);
  assert.deepEqual(host.execs, ASKS, "a ms before a day");
  host.now += 1;
  await start(host);
  assert.deepEqual(host.execs, [...ASKS, ...ASKS], "a day after");
});

const layoutChanged = ["herdr changed its main layout", 'Port the change to the copy (layouts/personal.json): README, "herdr app".', "warning"];

test("UI: herdr's main layout other than its base is said once per text of herdr's, across checks; the files the copies compare themselves are not read", async () => {
  fresh();
  const host = fakeHost();
  host.files[`${APP}/layouts/main.json`] = `${layoutBase()} `;
  await start(host);
  assert.deepEqual(host.notes, [layoutChanged]);
  const compared = shipped.filter((u) => u.compared_by).flatMap((u) => [u.source.path, u.base]).map((path) => `${APP}/${path}`);
  assert.ok(compared.length > 0);
  assert.deepEqual(host.reads.filter((p) => compared.includes(p)), [], "no file a copy compares read");
  host.notes = [];
  host.now += DAY;
  await start(host);
  assert.deepEqual(host.notes, [], "the same text at the next check");
  host.files[`${APP}/layouts/main.json`] = `${layoutBase()}  `;
  host.now += DAY;
  await start(host);
  assert.deepEqual(host.notes, [layoutChanged], "herdr's next text");
  host.notes = [];
  host.files[`${APP}/layouts/main.json`] = layoutBase();
  host.now += DAY;
  await start(host);
  assert.deepEqual(host.notes, [], "ported");
});

const layoutGone = ["herdr has no main layout at layouts/main.json any more", 'Check the copy (layouts/personal.json): README, "herdr app".', "warning"];
const noBase = ["The copy of herdr's main layout (layouts/personal.json) has lost its base", 'Without upstream/main.json it cannot compare itself with herdr\'s main layout: README, "herdr app".', "warning"];

test("UI: herdr's main layout gone and its base gone are each said once, also both at once, in the copies' words, and neither writes to the log", async () => {
  for (const [what, gone, said] of [
    ["herdr's gone", ["layouts/main.json"], [layoutGone]],
    ["the base gone", ["layouts/upstream/main.json"], [noBase]],
    ["both gone", ["layouts/main.json", "layouts/upstream/main.json"], [layoutGone, noBase]],
  ]) {
    fresh();
    const host = fakeHost();
    for (const path of gone) delete host.files[`${APP}/${path}`];
    const run = await start(host);
    host.now += DAY;
    const next = await start(host);
    assert.deepEqual([host.notes, run.lines, next.lines], [said, [], []], what);
  }
});

test("UI: once herdr's main layout and its base are both there again, a later loss of either is said again; a read that fails is not there again", async () => {
  for (const [what, path, said] of [
    ["herdr's", "layouts/main.json", layoutGone],
    ["the base", "layouts/upstream/main.json", noBase],
  ]) {
    fresh();
    const host = fakeHost();
    const file = host.files[`${APP}/${path}`];
    const day = async (now) => {
      if (now === undefined) delete host.files[`${APP}/${path}`];
      else host.files[`${APP}/${path}`] = now;
      host.now += DAY;
      await start(host);
    };
    await day(undefined);
    await day(new Error("read broke"));
    await day(undefined);
    assert.deepEqual(host.notes, [said], `${what}: a failed read in between`);
    await day(file);
    await day(undefined);
    assert.deepEqual(host.notes, [said, said], `${what}: there again in between`);
  }
});

test("UI: a read it cannot make, of herdr's main layout or of its base, is one line in herdr's log and no notice", async () => {
  for (const [path, line] of [
    ["layouts/main.json", "upstream-watch: cannot compare with herdr's main layout: main.json: read broke"],
    ["layouts/upstream/main.json", "upstream-watch: cannot compare with herdr's main layout: upstream/main.json: read broke"],
  ]) {
    fresh();
    const host = fakeHost();
    host.files[`${APP}/${path}`] = new Error("read broke");
    const { lines } = await start(host);
    assert.deepEqual([lines, host.notes], [[line], []], path);
  }
});

const sheetSide = watched.find((u) => u.name === "sheet-side mod");
const sheetTabs = watched.find((u) => u.name === "sheet-tabs mod");
const herdrsFile = (u, f) => `${APP}/${u.source.path}/${f}`;
const baseFile = (u, f) => `${APP}/${u.base}/${f}`;
const watchChanged = (u, what) => [`herdr changed its ${u.name}`, u.files
  ? `${what}. ${u.files.join(", ")} ${u.files.length === 1 ? "takes" : "take"} lines of it: port the change there (diff -r ${u.base} ${u.source.path}), then copy herdr's files over the base: README, "herdr app".`
  : `${what}. Nothing here is copied from it: see whether the change fixes something our copies need (diff -r ${u.base} ${u.source.path}), then copy herdr's files over the base: README, "herdr app".`, u.files ? "warning" : "info"];
const watchNoBase = (u, files) => [`upstream-watch has lost its base of herdr's ${u.name}`, `Without ${files} in ${u.base} it cannot compare herdr's ${u.name} with it: README, "herdr app".`, "warning"];

test("UI: it compares each file of herdr's sheet-side and sheet-tabs mods with its base and says nothing while they are the same", async () => {
  fresh();
  const host = fakeHost();
  const { lines } = await start(host);
  const files = watched.flatMap((u) => u.source.files.flatMap((f) => [herdrsFile(u, f), baseFile(u, f)]));
  assert.deepEqual([files.filter((p) => !host.reads.includes(p)), host.notes, lines], [[], [], []]);
});

test("UI: files of a watched herdr mod other than their bases are one notice for the mod that names them, once per text across checks, again for the next text and again after they were their bases once more", async () => {
  fresh();
  const host = fakeHost();
  const change = (f, text) => (host.files[herdrsFile(sheetSide, f)] = text);
  const day = async () => {
    host.notes = [];
    host.now += DAY;
    await start(host);
    return host.notes;
  };
  change("main.js", "// next\n");
  change("spaces.js", "// next\n");
  await start(host);
  const said = [watchChanged(sheetSide, "Changed: main.js, spaces.js")];
  assert.deepEqual(host.notes, said, "two files");
  assert.deepEqual(await day(), [], "the same texts at the next check");
  change("spaces.js", "// later\n");
  assert.deepEqual(await day(), said, "herdr's next text");
  for (const f of ["main.js", "spaces.js"]) change(f, host.files[baseFile(sheetSide, f)]);
  assert.deepEqual(await day(), [], "the bases again");
  change("main.js", "// next\n");
  change("spaces.js", "// later\n");
  assert.deepEqual(await day(), said, "the same change after the bases");
});

test("UI: a watched herdr mod whose lines a file of ours takes, as the tab bar takes sheet-tabs', is said changed in a warning that names that file to port the change to", async () => {
  fresh();
  const host = fakeHost();
  host.files[herdrsFile(sheetTabs, "main.js")] = "// next\n";
  delete host.files[herdrsFile(sheetTabs, "sidebar.js")];
  await start(host);
  assert.deepEqual(host.notes, [[
    "herdr changed its sheet-tabs mod",
    `Changed: main.js; gone: sidebar.js. mods/tab-bar/main.js takes lines of it: port the change there (diff -r ${sheetTabs.base} ${sheetTabs.source.path}), then copy herdr's files over the base: README, "herdr app".`,
    "warning",
  ]]);
});

test("UI: a file gone from a watched herdr mod is named in the same notice as those changed, and alone when none changed", async () => {
  fresh();
  const host = fakeHost();
  delete host.files[herdrsFile(sheetSide, "menus.js")];
  host.files[herdrsFile(sheetSide, "main.js")] = "// next\n";
  await start(host);
  assert.deepEqual(host.notes, [watchChanged(sheetSide, "Changed: main.js; gone: menus.js")]);
  fresh();
  const alone = fakeHost();
  delete alone.files[herdrsFile(sheetSide, "menus.js")];
  await start(alone);
  assert.deepEqual(alone.notes, [watchChanged(sheetSide, "Gone: menus.js")]);
});

test("UI: files gone from a watched mod's base are one warning that names them, said once until the base is whole again", async () => {
  fresh();
  const host = fakeHost();
  const kept = { ...host.files };
  const lose = () => ["agents.js", "mod.json"].forEach((f) => delete host.files[baseFile(sheetSide, f)]);
  const day = async () => {
    host.now += DAY;
    await start(host);
  };
  lose();
  await start(host);
  const said = watchNoBase(sheetSide, "agents.js, mod.json");
  assert.deepEqual(host.notes, [said], "at the first check");
  await day();
  assert.deepEqual(host.notes, [said], "not at the next");
  host.files = { ...kept };
  await day();
  lose();
  await day();
  assert.deepEqual(host.notes, [said, said], "again after the base was whole");
});

test("UI: a change of a watched mod's file that was said is not said again after the file's base was lost and is back", async () => {
  fresh();
  const host = fakeHost();
  const base = host.files[baseFile(sheetSide, "main.js")];
  const day = async () => {
    host.notes = [];
    host.now += DAY;
    await start(host);
    return host.notes;
  };
  host.files[herdrsFile(sheetSide, "main.js")] = "// next\n";
  await start(host);
  assert.deepEqual(host.notes, [watchChanged(sheetSide, "Changed: main.js")], "the change");
  delete host.files[baseFile(sheetSide, "main.js")];
  assert.deepEqual(await day(), [watchNoBase(sheetSide, "main.js")], "the base lost");
  host.files[baseFile(sheetSide, "main.js")] = base;
  assert.deepEqual(await day(), [], "the base back");
});

test("UI: a read of a watched mod's file it cannot make is one line in herdr's log and holds off that mod's notices at this check; the other mods are still checked", async () => {
  fresh();
  const host = fakeHost();
  host.files[herdrsFile(sheetSide, "main.js")] = new Error("read broke");
  host.files[baseFile(sheetSide, "spaces.js")] = new Error("read broke");
  host.files[herdrsFile(sheetSide, "agents.js")] = "// next\n";
  host.files[herdrsFile(sheetTabs, "main.js")] = "// next\n";
  const { lines } = await start(host);
  assert.deepEqual(lines, [
    "upstream-watch: cannot compare with herdr's sheet-side mod: sheet-side/main.js: read broke",
    "upstream-watch: cannot compare with herdr's sheet-side mod: upstream/sheet-side/spaces.js: read broke",
  ]);
  assert.deepEqual(host.notes, [watchChanged(sheetTabs, "Changed: main.js")]);
});

const cannotAsk = (name, why) => [`Cannot ask GitHub for ${name}'s latest release`, `${why}. Check gh and the entry in upstreams.json: README, "herdr app".`, "warning"];

test("UI: a gh that cannot start or fails on its way is one line in herdr's log for the whole check and no notice", async () => {
  const [first, second] = releases;
  const names = `${first.name}: %s; ${second.name}: %s`;
  for (const [what, answer, why] of [
    ["not installed", new Error("No such file or directory (os error 2)\nmore"), "No such file or directory (os error 2)"],
    ["offline", { code: 1, stdout: "", stderr: "error connecting to api.github.com\ncheck your internet connection\n" }, "error connecting to api.github.com"],
    ["a silent failure", { code: 1, stdout: "", stderr: "" }, "gh exited 1"],
    ["GitHub's failure", { code: 1, stdout: "", stderr: "gh: Server Error (HTTP 502)\n" }, "gh: Server Error (HTTP 502)"],
  ]) {
    fresh();
    const host = fakeHost({ latest: { [first.source.repo]: answer, [second.source.repo]: answer } });
    const { lines } = await start(host);
    assert.deepEqual([lines, host.notes], [[`upstream-watch: cannot ask GitHub for the latest releases (${names.replaceAll("%s", why)})`], []], what);
  }
});

test("UI: a failure that asking again will not change is said at once, once per entry and failure: gh not logged in, no such repo or release, an answer that is no tag", async () => {
  const [first, second] = releases;
  for (const [what, answer, why] of [
    ["not logged in", { code: 4, stdout: "", stderr: "To get started with GitHub CLI, please run:  gh auth login\n" }, "To get started with GitHub CLI, please run:  gh auth login"],
    ["no such repo or release", { code: 1, stdout: '{"message":"Not Found"}', stderr: "gh: Not Found (HTTP 404)\n" }, "gh: Not Found (HTTP 404)"],
    ["no tag", { code: 0, stdout: "<html>\n", stderr: "" }, "gh's answer is no tag: <html>"],
  ]) {
    fresh();
    const host = fakeHost({ latest: { [first.source.repo]: answer } });
    const run = await start(host);
    assert.deepEqual([host.notes, run.lines], [[cannotAsk(first.name, why)], [`upstream-watch: cannot ask GitHub for the latest releases (${first.name}: ${why})`]], what);
    host.now += HOUR;
    await run.tick();
    assert.deepEqual([host.execs.slice(ASKS.length), host.notes.length], [[ASK(first.source.repo)], 1], `${what}: asked again, not said again`);
  }
  fresh();
  const host = fakeHost({ latest: { [first.source.repo]: { code: 4, stdout: "", stderr: "" }, [second.source.repo]: { code: 4, stdout: "", stderr: "" } } });
  const run = await start(host);
  assert.deepEqual(host.notes, [cannotAsk(first.name, "gh exited 4"), cannotAsk(second.name, "gh exited 4")], "one per entry");
  host.latest[first.source.repo] = { code: 1, stdout: "", stderr: "gh: Not Found (HTTP 404)\n" };
  host.now += HOUR;
  await run.tick();
  assert.deepEqual(host.notes.slice(2), [cannotAsk(first.name, "gh: Not Found (HTTP 404)")], "another failure");
});

test("UI: any other failure is said once at the third in a row, whatever each one's text, and again after an answer", async () => {
  fresh();
  const [first] = releases;
  const offline = { code: 1, stdout: "", stderr: "error connecting to api.github.com\n" };
  const serverError = { code: 1, stdout: "", stderr: "gh: Server Error (HTTP 502)\n" };
  const host = fakeHost({ latest: { [first.source.repo]: offline } });
  const run = await start(host);
  host.latest[first.source.repo] = serverError;
  host.now += HOUR;
  await run.tick();
  assert.deepEqual(host.notes, [], "two failures");
  host.latest[first.source.repo] = new Error("No such file or directory (os error 2)");
  host.now += HOUR;
  await run.tick();
  assert.deepEqual(host.notes, [cannotAsk(first.name, "No such file or directory (os error 2)")], "the third");
  host.latest[first.source.repo] = offline;
  host.now += HOUR;
  await run.tick();
  assert.deepEqual([host.notes.length, run.lines.length], [1, 4], "the fourth, in other words: one line, no notice");
  host.latest[first.source.repo] = first.source.tag;
  host.now += HOUR;
  await run.tick();
  host.latest[first.source.repo] = serverError;
  for (let i = 0; i < 3; i++) {
    host.now += DAY;
    await run.tick();
  }
  assert.deepEqual(host.notes.slice(1), [cannotAsk(first.name, "gh: Server Error (HTTP 502)")], "after an answer");
});

test("UI: a lasting failure and any other are each said once on their own: a 404 that alternates hourly with offline is two notices, and both are said again after an answer", async () => {
  fresh();
  const [first] = releases;
  const notFound = { code: 1, stdout: "", stderr: "gh: Not Found (HTTP 404)\n" };
  const offline = { code: 1, stdout: "", stderr: "error connecting to api.github.com\n" };
  const said = [cannotAsk(first.name, "gh: Not Found (HTTP 404)"), cannotAsk(first.name, "error connecting to api.github.com")];
  const host = fakeHost({ latest: { [first.source.repo]: notFound } });
  const run = await start(host);
  const t0 = host.now;
  const at = async (now, answer) => {
    host.latest[first.source.repo] = answer;
    host.now = now;
    await run.tick();
  };
  for (let hour = 1; hour <= 10; hour++) await at(t0 + hour * HOUR, hour % 2 ? offline : notFound);
  assert.deepEqual([host.execs.length, host.notes], [ASKS.length + 10, said], "ten hours alternating");
  await at(t0 + 11 * HOUR, first.source.tag);
  await at(t0 + DAY, notFound);
  await at(t0 + DAY + HOUR, offline);
  await at(t0 + DAY + 2 * HOUR, offline);
  assert.deepEqual(host.notes.slice(2), said, "after an answer");
});

test("UI: a release entry that failed is asked again alone at the first tick an hour after, a tick or a reload within the hour waits, and the next check is due a day after the last", async () => {
  fresh();
  const [first] = releases;
  const host = fakeHost({ latest: { [first.source.repo]: new Error("No such file or directory (os error 2)") } });
  const run = await start(host);
  const t0 = host.now;
  const reads = host.reads.length;
  assert.equal(host.execs.length, ASKS.length, "at start");
  host.now = t0 + 15 * MINUTE;
  await run.tick();
  host.now = t0 + HOUR - 1;
  await run.tick();
  await start(host);
  assert.deepEqual([host.execs.length, host.reads.length], [ASKS.length, reads], "within the hour, a tick or a reload reads and asks nothing");
  host.latest[first.source.repo] = first.source.tag;
  host.now = t0 + HOUR;
  await run.tick();
  assert.deepEqual(host.execs.slice(ASKS.length), [ASK(first.source.repo)], "the failed entry alone");
  host.now = t0 + DAY - 1;
  await run.tick();
  assert.equal(host.execs.length, ASKS.length + 1, "a ms before a day after the last check");
  host.now = t0 + DAY;
  await run.tick();
  assert.deepEqual(host.execs.slice(ASKS.length + 1), ASKS, "a day after the last check");
});

test("UI: a release entry that keeps failing does not hold off the daily check: it is asked alone every hour, and a day after the last check the other release and herdr's main layout are checked", async () => {
  fresh();
  const [first, second] = releases;
  const host = fakeHost({ latest: { [first.source.repo]: { code: 1, stdout: "", stderr: "gh: Not Found (HTTP 404)\n" } } });
  const run = await start(host);
  const t0 = host.now;
  for (let hour = 1; hour < 24; hour++) {
    host.now = t0 + hour * HOUR;
    await run.tick();
  }
  assert.deepEqual(host.execs.slice(ASKS.length), Array(23).fill(ASK(first.source.repo)), "every hour, it alone");
  host.latest[second.source.repo] = "v9.0.0";
  host.files[`${APP}/layouts/main.json`] = `${layoutBase()} `;
  host.now = t0 + DAY;
  await run.tick();
  assert.deepEqual(host.execs.slice(ASKS.length + 23), ASKS, "a day after the last check");
  assert.deepEqual(host.notes, [cannotAsk(first.name, "gh: Not Found (HTTP 404)"), layoutChanged, released(second.name, "v9.0.0", second.source.tag)]);
});

// An answer of gh's that comes when `answer` is called.
function later() {
  let answer;
  const promise = new Promise((resolve) => (answer = resolve));
  return { promise, answer };
}

const SECOND = 1000;
const LOST = 35 * SECOND;
const answered = (tag) => ({ code: 0, stdout: `${tag}\n`, stderr: "" });

test("UI: a check whose gh does not answer holds every other copy off until 35 s after it asked, then the next copy to look checks", async () => {
  fresh();
  const [first] = releases;
  const host = fakeHost({ latest: { [first.source.repo]: new Promise(() => {}) } });
  const Watch = await watchModule();
  await start(host, Watch);
  const t0 = host.now;
  host.now = t0 + LOST - 1;
  await start(host, Watch);
  assert.deepEqual(host.execs, [ASK(first.source.repo)], "35 s less a ms after it asked");
  host.now = t0 + LOST;
  await start(host, Watch);
  assert.deepEqual(host.execs, [ASK(first.source.repo), ASK(first.source.repo)], "35 s after");
});

test("UI: the 35 s count from the check's latest question to gh", async () => {
  fresh();
  const [first, second] = releases;
  const one = later();
  const host = fakeHost({ latest: { [first.source.repo]: one.promise, [second.source.repo]: new Promise(() => {}) } });
  const Watch = await watchModule();
  const run = await start(host, Watch);
  const asked = host.now + 30 * SECOND;
  host.now = asked;
  await run.run(() => one.answer(answered(first.source.tag)));
  assert.deepEqual(host.execs, ASKS, "the second release asked 30 s in");
  host.now = asked + LOST - 1;
  await start(host, Watch);
  assert.equal(host.execs.length, ASKS.length, "35 s less a ms after that");
  host.now = asked + LOST;
  await start(host, Watch);
  assert.deepEqual(host.execs.slice(ASKS.length), ASKS, "35 s after that");
});

test("UI: a check taken for lost that ends after all leaves the next check's turn alone", async () => {
  fresh();
  const [first] = releases;
  const host = fakeHost({ latest: { [first.source.repo]: new Error("No such file or directory (os error 2)") } });
  const Watch = await watchModule();
  const run = await start(host, Watch);
  const t0 = host.now;
  const lost = later();
  host.latest[first.source.repo] = lost.promise;
  host.now = t0 + DAY - LOST;
  await run.tick();
  assert.equal(host.execs.length, ASKS.length + 1, "the retry, lost");
  host.latest[first.source.repo] = new Promise(() => {});
  host.now = t0 + DAY;
  await start(host, Watch);
  assert.deepEqual(host.execs.slice(ASKS.length), [ASK(first.source.repo), ASK(first.source.repo)], "the next day's check, asking");
  host.now += 1;
  await run.run(() => lost.answer(answered(first.source.tag)));
  host.now += 1;
  await start(host, Watch);
  assert.deepEqual(host.execs.slice(ASKS.length), [ASK(first.source.repo), ASK(first.source.repo)], "another copy while the next day's check asks");
});

test("UI: an upstreams.json it cannot use is said in a notice at each daily check, and nothing is asked or compared", async () => {
  for (const [what, text, problem] of [
    ["missing", undefined, `${APP}/upstreams.json is missing`],
    ["no JSON", "{", `${APP}/upstreams.json: `],
    ["no list", '{"upstreams": {}}', `${APP}/upstreams.json has no "upstreams" list`],
    ["an empty list", '{"upstreams": []}', `${APP}/upstreams.json has an empty "upstreams" list`],
  ]) {
    fresh();
    const host = fakeHost();
    if (text === undefined) delete host.files[`${APP}/upstreams.json`];
    else host.files[`${APP}/upstreams.json`] = text;
    const run = await start(host);
    assert.deepEqual([host.execs, host.reads], [[], [`${APP}/upstreams.json`]], what);
    assert.equal(host.notes.length, 1, what);
    const [title, body, level] = host.notes[0];
    assert.deepEqual([title, level], ["Upstream watch: upstreams.json unusable", "warning"], what);
    assert.ok(body.startsWith(problem) && body.endsWith('. Nothing is watched until it is fixed: README, "herdr app".'), `${what}: ${body}`);
    host.now += 15 * MINUTE;
    await run.tick();
    assert.deepEqual([host.notes.length, host.reads.length], [1, 1], `${what}: the next tick`);
    host.now += DAY;
    await start(host);
    assert.equal(host.notes.length, 2, `${what}: the next day's check`);
  }
});

test("UI: an upstreams.json that breaks while a release waits to be asked again is said once at the retry, and nothing is asked until the next day's check", async () => {
  fresh();
  const [first] = releases;
  const host = fakeHost({ latest: { [first.source.repo]: new Error("No such file or directory (os error 2)") } });
  const run = await start(host);
  const t0 = host.now;
  host.files[`${APP}/upstreams.json`] = "{";
  host.now = t0 + HOUR;
  await run.tick();
  const unusable = () => host.notes.filter((n) => n[0] === "Upstream watch: upstreams.json unusable").length;
  assert.deepEqual([host.execs.length, unusable()], [ASKS.length, 1], "the retry");
  const ticks = [];
  for (let now = t0 + HOUR + 15 * MINUTE; now < t0 + DAY; now += 15 * MINUTE) ticks.push(now);
  for (const now of [...ticks, t0 + DAY - 1]) {
    host.now = now;
    await run.tick();
    assert.deepEqual([host.execs.length, unusable()], [ASKS.length, 1], `the tick at +${(now - t0) / MINUTE} min`);
  }
  host.now = t0 + DAY;
  await run.tick();
  assert.deepEqual([host.execs.length, unusable()], [ASKS.length, 2], "the next day's check");
});

test("UI: an entry it cannot read or of a kind it does not know is one line in herdr's log, and the others are still checked", async () => {
  fresh();
  const host = fakeHost({ latest: { [releases[0].source.repo]: "v9.0.0" } });
  host.files[`${APP}/upstreams.json`] = JSON.stringify({ upstreams: [null, { name: "odd", kind: "github-release" }, { name: "lab", kind: "gitlab-release" }, releases[0]] });
  const { lines } = await start(host);
  assert.equal(lines.length, 3);
  assert.match(lines[0], /^upstream-watch: cannot check null: \S/);
  assert.match(lines[1], /^upstream-watch: cannot check "odd": \S/);
  assert.equal(lines[2], 'upstream-watch: cannot check "lab": unknown kind "gitlab-release"');
  assert.deepEqual(host.notes, [released(releases[0].name, "v9.0.0", releases[0].source.tag)]);
});

test("UI: it checks again at the first tick 24 h after the last check while the window is seen, never before, and not while the window is not seen", async () => {
  fresh();
  const host = fakeHost();
  const run = await start(host);
  assert.equal(host.execs.length, ASKS.length, "at start");
  assert.deepEqual(run.timers.map((t) => t.ms), [15 * MINUTE], "one timer, every 15 min");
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

test("UI: the copies in two windows started together check once", async () => {
  fresh();
  const host = fakeHost();
  await start(host, undefined, 2);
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
