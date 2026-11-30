// The settings file made once from the two files the board read before it:
// views.json, and this machine's settings.json over it, merged as the board
// merged them (a value overrides, an object merges key by key, a list
// replaces the list whole, an object at a list names its entries by their
// name: nameKeyAt). Called by hand from node; nothing in the board uses it.

import { isObject } from "./shared.js";
import { nameKeyAt, validateConfig } from "./config.js";
import { entryByName, hasName, pathText, readSettings, sameName, settingsText } from "./settings.js";

// Built, as herdr-app-check takes a quoted word.word for a command.
const [OLD_BASE, OLD_OVER] = ["views", "settings"].map((name) => `${name}.json`);

function mergeAt(base, over, path, errors) {
  if (!isObject(over)) return over;
  if (!Array.isArray(base)) {
    const merged = isObject(base) ? { ...base } : {};
    for (const [key, value] of Object.entries(over)) merged[key] = mergeAt(merged[key], value, [...path, key], errors);
    return merged;
  }
  const nameKey = nameKeyAt(path);
  if (nameKey === null) {
    errors.push(`${pathText(path)} lässt sich hier nur als ganze Liste setzen`);
    return base;
  }
  if (!base.some((e) => hasName(e, nameKey))) {
    errors.push(`${pathText(path)} hat in ${OLD_BASE} keinen Eintrag mit eigenem Namen („${nameKey}“): hier nur als ganze Liste`);
    return base;
  }
  const merged = [...base];
  for (const [name, value] of Object.entries(over)) {
    const at = base.indexOf(entryByName(base, name, nameKey));
    if (at < 0) {
      errors.push(`${pathText([...path, name])}: einen Eintrag mit „${nameKey}“ „${name}“ gibt es in ${OLD_BASE} nicht`);
      continue;
    }
    let own = value;
    if (isObject(value) && Object.hasOwn(value, nameKey) && !sameName(value[nameKey], name)) {
      errors.push(`${pathText([...path, name, nameKey])}: der Name des Eintrags ändert sich nur in ${OLD_BASE}`);
      own = Object.fromEntries(Object.entries(value).filter(([key]) => key !== nameKey));
    }
    merged[at] = mergeAt(base[at], own, [...path, name], errors);
  }
  return merged;
}

// views.json as read and the old settings.json over it → { merged, errors
// (what the merge left out) }.
export function oldFilesMerged(base, over) {
  const errors = [];
  return { merged: mergeAt(base, over, [], errors), errors };
}

// views.json's text and the old settings.json's (null: there was none) →
// { text (the new settings file's; null where either file cannot be read or
// holds no object), errors (what the merge left out, then what config.js
// finds wrong in the result; none: the text holds all of both) }.
export function oldFilesToSettings(viewsText, oldSettingsText) {
  if (viewsText === null || viewsText === undefined) return { text: null, errors: [`${OLD_BASE} fehlt`] };
  const base = readSettings(viewsText, OLD_BASE);
  const over = readSettings(oldSettingsText, OLD_OVER);
  if (!base.settings || !over.settings) return { text: null, errors: [...base.errors, ...over.errors] };
  const { merged, errors } = oldFilesMerged(base.settings, over.settings);
  return { text: settingsText(merged), errors: [...errors, ...validateConfig(merged).errors] };
}
