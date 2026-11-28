// GitHub's search syntax for issues and pull requests, as docs.github.com
// writes it ("Searching issues and pull requests", "Sorting search
// results"): its terms, and which of its qualifiers the board's filter takes.

export const TAKEN_QUALIFIERS = new Set(["author", "assignee", "label", "repo", "is"]);
export const TAKEN_IS = new Set(["open", "closed"]);
export const PERSON_QUALIFIERS = new Set(["author", "assignee"]);

export const OTHER_QUALIFIERS = new Set([
  "archived", "base", "category", "closed", "commenter", "comments", "created", "draft", "has", "head", "in", "interactions", "involves", "language",
  "linked", "merged", "mentions", "milestone", "no", "org", "project", "reactions", "reason", "review", "review-involves", "review-requested",
  "reviewed-by", "sort", "state", "status", "team", "team-review-requested", "team-review-requested-user", "type", "updated", "user",
  "user-review-requested",
]);

// GitHub takes a comma list in these as any of its values.
const LIST_QUALIFIERS = new Set(["label"]);

// An unclosed quote runs to the end of the text, as in GitHub's own field.
const SEARCH_TERM = /(-?)([a-z][a-z-]*):((?:"[^"]*"?|[^\s"])*)|\S+/gi;
const LIST_VALUE = /"([^"]*)"?|[^,"]+/g;

export function searchTerms(text) {
  return [...String(text).matchAll(SEARCH_TERM)].map(([typed, minus, name, raw = ""]) => {
    const value = raw.replace(/^"|"$/g, "");
    const values = LIST_QUALIFIERS.has(name?.toLowerCase()) ? [...raw.matchAll(LIST_VALUE)].map(([typedValue, quoted]) => quoted ?? typedValue) : [value];
    return { text: typed, not: minus === "-", name: name ?? null, values: values.filter(Boolean), unclosed: (raw.match(/"/g) ?? []).length % 2 === 1 };
  });
}
