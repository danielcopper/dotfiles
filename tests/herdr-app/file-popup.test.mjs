// Tests for the git the file popup (mods/file-popup/) runs; README, "herdr
// app", says what they cover and how to run them.

import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import process from "node:process";
import { setImmediate } from "node:timers";
import { fileURLToPath, pathToFileURL } from "node:url";
import { element, installHerdr, scrollCallsIn } from "./herdr-stub.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const popupDir = resolve(here, "../../herdr-app/.config/herdr-app/mods/file-popup");
const realHome = process.env.HOME;
installHerdr("__popupHost");

// mise run herdr-file-popup-test sets FILE_POPUP_TEST_PERMISSION; then node
// must run under its permission model, and this test fails rather than skips.
const underTask = Boolean(process.env.FILE_POPUP_TEST_PERMISSION);
test("under mise run herdr-file-popup-test the file popup's reads stay in the repo and nothing is written", { skip: !underTask && !process.permission && "node runs without --permission" }, () => {
  assert.ok(process.permission, "FILE_POPUP_TEST_PERMISSION is set but node runs without --permission");
  assert.equal(process.permission.has("fs.read", join(realHome, ".bashrc")), false);
  assert.equal(process.permission.has("fs.write", realHome), false);
  assert.equal(process.permission.has("fs.read", join(popupDir, "main.js")), true);
});

test("the file popup asks for no scroll area, by scrollCallsIn in herdr-stub.mjs: the tests here draw no tree the scroll height check could read. It sees only a scroll call or lazy list written out by its name in its source, none reached another way", () => {
  assert.deepEqual(scrollCallsIn(readFileSync(join(popupDir, "main.js"), "utf8")), []);
});

const HARDENED = ["--no-optional-locks", "--no-lazy-fetch", "-c", "core.fsmonitor=false", "-c", "core.untrackedCache=false", "-c", "safe.bareRepository=explicit"];
const FILTERS = ["config", "--show-scope", "--includes", "--get-regexp", "^filter\\..*\\.(clean|smudge|process)$"];
const ROOT = "/home/u/dotfiles";

function fakeHost(mode, config, revParse) {
  const host = {
    execs: [],
    spaces: () => [{ id: "s1", active: true, machine: null, folder: ROOT }],
    panes: () => [{ pane: "p1", cwd: `${ROOT}/nvim` }],
    focused: () => ({ space: "s1", pane: "p1", terminal: "t1", cwd: `${ROOT}/nvim` }),
    props: () => ({ mode, overlay: "o1" }),
    checking: () => false,
    theme: () => ({}),
    notify: () => {},
    exec: async (cmd, args, opts) => {
      host.execs.push([cmd, args, opts]);
      const sub = cmd === "env" ? args[1 + 1 + HARDENED.length] : cmd === "sh" ? "ls-files" : args[HARDENED.length];
      return {
        "rev-parse": revParse,
        config,
        status: { code: 0, stdout: " M a.txt\0?? b.txt\0", stderr: "" },
        "ls-files": { code: 0, stdout: "a.txt\0b.txt\0", stderr: "" },
      }[sub];
    },
    "InputState.new": () => ({ on() {}, focus() {}, value: () => "" }),
    div: () => element("div"),
    h_flex: () => element("h_flex"),
    v_flex: () => element("v_flex"),
  };
  return host;
}

async function openPopup(mode, config = { code: 1, stdout: "", stderr: "" }, revParse = { code: 0, stdout: `${ROOT}\n`, stderr: "" }) {
  const host = fakeHost(mode, config, revParse);
  globalThis.__popupHost = host;
  const mod = await import(pathToFileURL(join(popupDir, "main.js")).href);
  const view = new mod.default();
  const cx = { focus_handle: () => ({}), spawn: (fn) => Promise.resolve().then(() => fn(cx)), notify() {}, timer: { after() {} } };
  view.init({}, cx);
  for (let i = 0; i < 30; i++) await new Promise((r) => setImmediate(r));
  return { host, view };
}

// The git arguments after the overrides, which every call must carry.
const gitArgs = (cmd, args) => {
  const argv = cmd === "git" ? ["git", ...args] : args;
  const at = argv.indexOf("git");
  assert.ok(at >= 0, `${cmd} runs git: ${args.join(" ")}`);
  assert.deepEqual(argv.slice(at + 1, at + 1 + HARDENED.length), HARDENED, "every git call: no fsmonitor, no untracked cache, no optional locks, no lazy fetch, no bare repo it was not pointed at");
  return argv.slice(at + 1 + HARDENED.length);
};
const asGit = (host) => host.execs.map(([cmd, args, opts]) => [gitArgs(cmd, args), opts.cwd]);

test("changes: git config is asked in the repo's top folder before git status, every git call with the overrides; the system's and the user's filters list the changes", async () => {
  for (const config of [{ code: 1, stdout: "", stderr: "" }, { code: 0, stdout: "global\tfilter.lfs.clean git-lfs clean -- %f\nsystem\tfilter.lfs.process git-lfs filter-process\n", stderr: "" }]) {
    const { host, view } = await openPopup("changes", config);
    assert.deepEqual(asGit(host), [
      [["rev-parse", "--show-toplevel"], `${ROOT}/nvim`],
      [FILTERS, ROOT],
      [["status", "--porcelain=v1", "-z", "--no-renames", "--untracked-files=all", "--ignore-submodules=dirty"], ROOT],
    ]);
    assert.deepEqual([view.error, view.files.map((f) => f.path)], [null, ["a.txt", "b.txt"]], config.stdout);
    assert.deepEqual([host.execs[0][0], ...host.execs[0][1].slice(0, 2)], ["env", "LC_ALL=C", "git"], "rev-parse in the C locale");
  }
});

test("changes: a repo whose own config names a filter command, or whose filter check fails, runs no git status and says why", async () => {
  const FILTER = "Not listed: this repo's git config names a filter command, which git status would run";
  for (const [config, said] of [
    [{ code: 0, stdout: "local\tfilter.x.clean sh -c 'touch PWNED; cat'\n", stderr: "" }, FILTER],
    [{ code: 0, stdout: "global\tfilter.lfs.clean git-lfs clean -- %f\nworktree\tfilter.x.smudge sh -c 'touch PWNED'\n", stderr: "" }, FILTER],
    [{ code: 128, stdout: "", stderr: "fatal: bad config line 1\nmore" }, "Not listed: git's filter check failed: fatal: bad config line 1"],
    [{ code: 3, stdout: "", stderr: "" }, "Not listed: git's filter check failed: git config failed with 3"],
  ]) {
    const { host, view } = await openPopup("changes", config);
    assert.deepEqual(asGit(host).map(([args]) => args[0]), ["rev-parse", "config"], config.stdout || config.stderr);
    assert.equal(view.error, said);
    assert.deepEqual(view.files, []);
  }
});

test("changes and files: a config git cannot read stops rev-parse first, as real git does: git's own line, and neither git config nor a list is run", async () => {
  const BAD = { code: 128, stdout: "", stderr: "fatal: bad config line 6 in file .git/config\nmore" };
  for (const mode of ["changes", "files"]) {
    const { host, view } = await openPopup(mode, BAD, BAD);
    assert.deepEqual(asGit(host).map(([args]) => args[0]), ["rev-parse"], mode);
    assert.deepEqual([view.error, view.files], ["fatal: bad config line 6 in file .git/config", []], mode);
  }
});

test("without git on the machine (env's 127) files lists the folder and changes says what env said", async () => {
  const NO_GIT = { code: 127, stdout: "", stderr: "env: 'git': No such file or directory" };
  const files = await openPopup("files", undefined, NO_GIT);
  assert.deepEqual([files.view.error, files.view.repo, files.view.files.map((f) => f.path)], [null, false, ["a.txt", "b.txt"]]);
  assert.equal(files.host.execs.at(-1)[1][4], "find", "the folder's files from find");
  const changes = await openPopup("changes", undefined, NO_GIT);
  assert.deepEqual([changes.view.error, changes.view.files], ["env: 'git': No such file or directory", []]);
});

test("files: rev-parse and ls-files run with the overrides, and no git config is asked", async () => {
  const { host, view } = await openPopup("files");
  assert.deepEqual(asGit(host).map(([args, cwd]) => [args.slice(0, 2), cwd]), [[["rev-parse", "--show-toplevel"], `${ROOT}/nvim`], [["ls-files", "-z"], ROOT]]);
  assert.deepEqual(view.files.map((f) => f.path), ["a.txt", "b.txt"]);
});
