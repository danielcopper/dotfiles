// What herdr gives a mod, for the tests of the mods here: its globals, the
// modules "gpui-kit", "gpui-base" and "herdr", which only herdr provides,
// a stand-in for the elements a mod draws and a check of their scroll areas.

import { readFileSync } from "node:fs";
import { registerHooks } from "node:module";
import { fileURLToPath } from "node:url";

const STUBBED = new Set(["gpui-kit", "gpui-base", "herdr"]);

// herdr 0.1.18's globals (engine/quickjs: mod.rs install_globals, standard/mod.rs install, sandbox.rs), without its throwing stubs.
const HERDR_GLOBALS = new Set([
  "AggregateError", "Array", "ArrayBuffer", "AsyncDisposableStack", "Atomics", "BigInt", "BigInt64Array", "BigUint64Array",
  "Boolean", "DOMException", "DataView", "Date", "DisposableStack", "Error", "EvalError", "FinalizationRegistry",
  "Float16Array", "Float32Array", "Float64Array", "Function", "Infinity", "Int16Array", "Int32Array", "Int8Array",
  "Iterator", "JSON", "Map", "Math", "NaN", "Number", "Object", "Promise", "Proxy", "RangeError", "ReferenceError",
  "Reflect", "RegExp", "Set", "SharedArrayBuffer", "String", "SuppressedError", "Symbol", "SyntaxError", "TypeError",
  "URIError", "Uint16Array", "Uint32Array", "Uint8Array", "Uint8ClampedArray", "WeakMap", "WeakRef", "WeakSet", "atob",
  "btoa", "decodeURI", "decodeURIComponent", "encodeURI", "encodeURIComponent", "escape", "globalThis", "isFinite",
  "isNaN", "parseFloat", "parseInt", "performance", "queueMicrotask", "undefined", "unescape",
  "Blob", "Buffer", "File", "URL", "URLSearchParams", "Crypto", "CryptoKey", "SubtleCrypto", "crypto",
  "console", "process", "fetch", "window", "localStorage", "sessionStorage",
]);

// Leaves only herdr's globals, `process` cut down to what herdr grants and
// a localStorage over `memory`, and stubs the three modules for `host`.
export function installHerdr(host) {
  for (const name of Object.getOwnPropertyNames(globalThis)) if (!HERDR_GLOBALS.has(name)) delete globalThis[name];
  const real = globalThis.process;
  const notGranted = (name) => () => { throw new TypeError(`process.${name}() is not granted`); };
  globalThis.process = { run: notGranted("run"), nextTick: real.nextTick, exit: notGranted("exit"), platform: real.platform, arch: real.arch };
  const memory = new Map();
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: {
      getItem: (k) => memory.get(k) ?? null, setItem: (k, v) => memory.set(k, String(v)), removeItem: (k) => memory.delete(k),
      key: (i) => [...memory.keys()][i] ?? null, get length() {
        return memory.size;
      },
    },
  });
  stubModules(host);
  return memory;
}

// Resolves the three modules to calls of `globalThis[host]`'s function of
// the same name ("ScrollHandle.new" for ScrollHandle.new()).
export function stubModules(host) {
  registerHooks({
    resolve(specifier, context, next) {
      if (!STUBBED.has(specifier)) return next(specifier, context);
      const parent = context.parentURL ? readFileSync(fileURLToPath(context.parentURL), "utf8") : "";
      const clause = parent.match(new RegExp(`import\\s*\\{([^}]*)\\}\\s*from\\s*["']${specifier}["']`))?.[1] ?? "";
      const names = clause.split(",").map((n) => n.trim().split(/\s+as\s+/)[0]).filter(Boolean);
      return { url: `stub:${specifier}?${names.join(",")}`, shortCircuit: true };
    },
    load(url, context, next) {
      if (!url.startsWith("stub:")) return next(url, context);
      const [specifier, list] = url.slice(5).split("?");
      const source = [
        `const call = (name) => (...a) => {
          const h = globalThis[${JSON.stringify(host)}]?.[name];
          if (!h) throw new Error(\`${specifier} \${name} is not available under node\`);
          return h(...a);
        };`,
        ...list
          .split(",")
          .filter(Boolean)
          .map((n) =>
            n === "View"
              ? "export class View {}"
              : `export const ${n} = new Proxy(call("${n}"), { get: (t, p) => (typeof p === "string" ? call("${n}." + p) : t[p]) });`,
          ),
      ].join("\n");
      return { format: "module", source, shortCircuit: true };
    },
  });
}

// `when` and `map` run their function at once, as herdr's do.
export function element(kind) {
  const el = { kind, with: {}, calls: [], kids: [] };
  const proxy = new Proxy(el, {
    get(target, p) {
      if (p in target) return target[p];
      return (...args) => {
        if (p === "child") target.kids.push(args[0]);
        else if (p === "children") target.kids.push(...args[0]);
        else if (p === "when") return args[0] ? args[1](proxy) : proxy;
        else if (p === "map") return args[0](proxy);
        else {
          target.with[p] = args;
          target.calls.push([p, ...args]);
        }
        return proxy;
      };
    },
  });
  return proxy;
}

const SCROLL_CALLS = ["overflow_scroll", "overflow_x_scroll", "overflow_y_scroll", "overflow_scrollbar", "overflow_x_scrollbar", "overflow_y_scrollbar"];
const LIST_KINDS = new Set(["list", "uniform_list", "v_virtual_list", "h_virtual_list"]);

// herdr's AGENTS.md: a scroll area or lazy list without a definite height lays
// out at 0 px. The root's parent is its block, which has one. flex_1() grows
// along its parent's main axis, so it is a height only in a column.
export function unsizedScrolls(root) {
  const found = [];
  const walk = (el, path, parentHas, parentColumn) => {
    if (!el || typeof el !== "object") return;
    const w = el.with;
    const fixed = (p) => w[p] !== undefined && !String(w[p][0]).endsWith("%");
    const grows = ["size_full", "h_full"].some((p) => w[p]) || (parentColumn && Boolean(w.flex_1)) || ["h", "size"].some((p) => w[p] && String(w[p][0]).endsWith("%"));
    const has = fixed("h") || fixed("size") || (grows && parentHas);
    const here = [...path, w.id?.[0] ?? el.kind];
    if (!has && (LIST_KINDS.has(el.kind) || SCROLL_CALLS.some((p) => w[p]))) found.push(here.join(" > "));
    for (const kid of el.kids) walk(kid, here, has, el.kind === "v_flex");
  };
  walk(root, [], true, false);
  return found;
}

// For a render helper: `tree`, failing when a scroll area in it lacks a definite height.
export function sized(tree) {
  const unsized = unsizedScrolls(tree);
  if (unsized.length) throw new Error(`a scroll area without a definite height: ${unsized.join("; ")}`);
  return tree;
}

// The scroll areas a mod's source asks for, for mods whose tests draw no tree.
export const scrollCallsIn = (source) => source.match(new RegExp(`\\.(?:${SCROLL_CALLS.join("|")})\\(|(?<![.\\w])(?:${[...LIST_KINDS].join("|")})\\(`, "g")) ?? [];

// A marked block of `file`: from its "// ---- <block>:" line up to its end line.
export const markedCopy = (file, block) => {
  const src = readFileSync(file, "utf8");
  const at = src.indexOf(`// ---- ${block}:`);
  return at < 0 ? null : src.slice(at, src.indexOf(`// ---- end ${block} ----`, at));
};

// What of `copy`, a marked block of lines taken from `source`, is not found
// there. Lines compared trimmed, comments left out. Each run of the copy's
// lines between blank lines and the heads and ends of its own functions
// (`own`, their head lines) is a run of the original's; in its own
// function, a line that returns what the original computes in a longer
// line is found there as that expression.
export function runsNotIn(copy, source, own) {
  const original = `\n${source.split("\n").map((l) => l.trim()).filter((l) => l && !l.startsWith("//")).join("\n")}\n`;
  const missing = [];
  let run = [];
  let inOwn = false;
  const end = () => {
    if (run.length && !original.includes(`\n${run.join("\n")}\n`)) missing.push(run.join(" / "));
    run = [];
  };
  for (const line of copy.split("\n").map((l) => l.trim()).filter((l) => !l.startsWith("//"))) {
    const returned = inOwn && line.match(/^return (.*);$/)?.[1];
    if (!line) end();
    else if (own.includes(line) || (inOwn && line === "}")) {
      end();
      inOwn = line !== "}";
    } else if (returned && !original.includes(`\n${line}\n`)) {
      end();
      if (!source.includes(returned)) missing.push(line);
    } else run.push(line);
  }
  end();
  if (inOwn) missing.push("an own function without its end");
  return missing;
}

// The lines of `a` and `b` that differ, in order, as ["-", line of a] and
// ["+", line of b], from their longest common subsequence of lines.
export function lineDiff(a, b) {
  const common = Array.from({ length: a.length + 1 }, () => new Array(b.length + 1).fill(0));
  for (let i = a.length - 1; i >= 0; i--) {
    for (let j = b.length - 1; j >= 0; j--) common[i][j] = a[i] === b[j] ? common[i + 1][j + 1] + 1 : Math.max(common[i + 1][j], common[i][j + 1]);
  }
  const out = [];
  let i = 0, j = 0;
  while (i < a.length || j < b.length) {
    if (i < a.length && j < b.length && a[i] === b[j]) i++, j++;
    else if (i < a.length && (j === b.length || common[i + 1][j] >= common[i][j + 1])) out.push(["-", a[i++]]);
    else out.push(["+", b[j++]]);
  }
  return out;
}
