// The settings file: where it lies, how a path names a value in it and how
// it is written: README, "herdr app". A path names keys from the top, an
// entry of a list by its name: the value of the key `nameKeyAt(path of the
// list)` names (config.js; null: the list changes only as a whole), which
// each function that walks a path takes.

import { BoardError, MOD, isObject, isText } from "./shared.js";

export const SETTINGS_FILE = `${MOD}/settings.json`;
export const settingsFileIn = (appHome) => `${appHome}/${SETTINGS_FILE}`;
// herdr loads the built main.js; src/ is not stowed.
export const FORM_HEADER_FILE = `~/.config/herdr-app/mods/${MOD}/main.js`;

export const pathText = (path) => `„${path.join(".")}“`;
// A name is a text, or a number (a project's), which a path names as its
// digits.
export const hasName = (entry, key) => isObject(entry) && (isText(entry[key]) || Number.isInteger(entry[key]));
export const sameName = (own, name) => String(own) === String(name);

export const entryByName = (list, name, key) => list.find((e) => hasName(e, key) && sameName(e[key], name));

function child(node, key, path, nameKeyAt) {
  if (Array.isArray(node)) {
    const nameKey = nameKeyAt(path);
    return nameKey === null ? undefined : entryByName(node, key, nameKey);
  }
  return isObject(node) ? node[key] : undefined;
}

export function valueAt(node, keys, nameKeyAt) {
  for (const [i, key] of keys.entries()) {
    if (node === undefined) return undefined;
    node = child(node, key, keys.slice(0, i), nameKeyAt);
  }
  return node;
}

export function readSettings(text, name) {
  if (text === null || text === undefined) return { settings: {}, errors: [] };
  let raw;
  try {
    raw = JSON.parse(text);
  } catch (e) {
    return { settings: null, errors: [`${name} ist kein gültiges JSON: ${e.message}`] };
  }
  return isObject(raw) ? { settings: raw, errors: [] } : { settings: null, errors: [`${name}: Oben muss ein Objekt stehen`] };
}

const copied = (value) =>
  Array.isArray(value) ? value.map(copied) : isObject(value) ? Object.fromEntries(Object.entries(value).map(([k, v]) => [k, copied(v)])) : value;

// An undefined `value` resets: it takes the value out, and the objects that
// leaves empty. `where`: the file as an error names it after „in“.
export function withSetting(settings, path, value, where, nameKeyAt) {
  const top = copied(settings);
  const parents = [top];
  for (const [i, key] of path.slice(0, -1).entries()) {
    const node = parents.at(-1);
    let next = child(node, key, path.slice(0, i), nameKeyAt);
    if (next === undefined || (!isObject(next) && !Array.isArray(next))) {
      if (value === undefined) return top;
      if (next !== undefined) throw new BoardError(`${pathText(path)}: ${pathText(path.slice(0, i + 1))} ist in ${where} ein Wert, kein Objekt`);
      if (Array.isArray(node)) throw new BoardError(`${pathText(path)}: die Liste in ${where} hat keinen Eintrag „${key}“`);
      next = node[key] = {};
    }
    parents.push(next);
  }
  const node = parents.at(-1);
  const last = path.at(-1);
  if (Array.isArray(node)) throw new BoardError(`${pathText(path)}: ein Eintrag einer Liste ändert sich nur in seinen Werten oder mit der ganzen Liste`);
  if (value !== undefined) {
    node[last] = value;
    return top;
  }
  delete node[last];
  for (let i = parents.length - 1; i > 0; i--) {
    if (!isObject(parents[i]) || Object.keys(parents[i]).length) break;
    const parent = parents[i - 1];
    if (Array.isArray(parent)) break;
    delete parent[path[i - 1]];
  }
  return top;
}

// herdr's refusals of a write whose expected text is stale (mod_files.rs).
export const staleRefusal = (e) => /^The file changed (outside Herdr|while saving)\./.test(String(e?.message ?? e));
export const CHANGED_SINCE = "die Datei hat sich inzwischen geändert";
export const CHANGED_MEANWHILE = `${CHANGED_SINCE}; bitte die Änderung noch einmal machen`;
export const FILE_GONE = "die Datei gibt es nicht mehr";

export const settingsText = (settings) => `${JSON.stringify(settings, null, 2)}\n`;

// The file's text (null: there is none) after `changes`, [path, value] each:
// { text } (as it was where its values stay the same) or { error }, which
// names the file `name`, or `where` after „in“.
export function settingsAfter(text, changes, name, nameKeyAt, where = name) {
  const { settings, errors } = readSettings(text, name);
  if (!settings) return { error: errors[0] };
  try {
    const next = changes.reduce((s, [path, value]) => withSetting(s, path, value, where, nameKeyAt), settings);
    if (JSON.stringify(next) === JSON.stringify(settings)) return { text };
    return { text: settingsText(next) };
  } catch (e) {
    if (!(e instanceof BoardError)) throw e;
    return { error: e.message };
  }
}

export function sameAtPaths(then, now, changes, name, nameKeyAt) {
  const before = readSettings(then, name).settings;
  const after = readSettings(now, name).settings;
  if (!before || !after) return false;
  return changes.every(([path]) => JSON.stringify(valueAt(before, path, nameKeyAt)) === JSON.stringify(valueAt(after, path, nameKeyAt)));
}
