---
name: grill-with-docs
description: Grilling session that challenges your plan against the existing domain model, sharpens terminology, and updates documentation (the glossary, ADRs) inline as decisions crystallise. Use when user wants to stress-test a plan against their project's language and documented decisions.
---

<what-to-do>

Interview me relentlessly about every aspect of this plan until we reach a shared understanding. Walk down each branch of the design tree, resolving dependencies between decisions one-by-one. For each question, provide your recommended answer, and word the question so that "yes" accepts your recommendation.

Ask the questions one at a time, waiting for my feedback before continuing. Asking multiple questions at once is bewildering.

If a _fact_ can be found by exploring the environment — the codebase, the filesystem, the tools — look it up rather than asking me. The _decisions_, though, are mine — put each one to me and wait for my answer.

When my answer sounds like a buzzword or a "should", ask what I would want if I did not have to justify it to anyone.

We have reached a shared understanding when you can predict my answer to each of the next three questions you would ask. If after many questions you still cannot, stop: tell me something foundational is missing and offer to step back to it.

Do not act on the plan until I confirm we have reached a shared understanding.

</what-to-do>

<supporting-info>

## Domain awareness

Take the repo's verdict first, own or foreign, as `~/.claude/repo-config.md`, "Own or foreign", says, and state it before the first write: by it, "Where they are written" below says where glossary terms and ADRs are read and written.

During codebase exploration, also look for existing documentation:

### File structure

Most repos have a single context:

```
/
├── GLOSSARY.md
├── docs/
│   └── adr/
│       ├── 0001-event-sourced-orders.md
│       └── 0002-postgres-for-write-model.md
└── src/
```

If a `GLOSSARY-MAP.md` exists at the root, the repo has multiple contexts. The map points to where each one lives:

```
/
├── GLOSSARY-MAP.md
├── docs/
│   └── adr/                          ← system-wide decisions
├── src/
│   ├── ordering/
│   │   ├── GLOSSARY.md
│   │   └── docs/adr/                 ← context-specific decisions
│   └── billing/
│       ├── GLOSSARY.md
│       └── docs/adr/
```

Create files lazily, where the verdict puts them — only when you have something to write: the glossary when the first term is resolved, the ADR directory when the first ADR is needed.

### Where they are written

The repo's own glossary and ADRs are read in every repo and written only in an own repo, by the verdict `~/.claude/repo-config.md`, "Own or foreign", sets out. In a foreign repo a term goes to `~/Knowledge/workspace/<repo>/GLOSSARY.md` and an ADR to `~/Knowledge/workspace/<repo>/adr/`, in the same formats (an ADR there numbered as `~/.agents/skills/grill-with-docs/ADR-FORMAT.md` says), and both places are read: the repo's and these. An ADR under `~/Knowledge/workspace/` is linked from no issue, since the issue's readers cannot reach private notes; where the issue has `## Decisions`, the decision stands there.

## During the session

### Challenge against the glossary

When the user uses a term that conflicts with the existing language in the glossary, call it out immediately. "Your glossary defines 'cancellation' as X, but you seem to mean Y — which is it?"

### Sharpen fuzzy language

When the user uses vague or overloaded terms, propose a precise canonical term. "You're saying 'account' — do you mean the Customer or the User? Those are different things."

### Discuss concrete scenarios

When domain relationships are being discussed, stress-test them with specific scenarios. Invent scenarios that probe edge cases and force the user to be precise about the boundaries between concepts.

### Cross-reference with code

When the user states how something works, check whether the code agrees. If you find a contradiction, surface it: "Your code cancels entire Orders, but you just said partial cancellation is possible — which is right?"

### Update the glossary inline

When a term is resolved, update the glossary right there. Don't batch these up — capture them as they happen. Use the format in [GLOSSARY-FORMAT.md](./GLOSSARY-FORMAT.md).

`GLOSSARY.md` should be totally devoid of implementation details. Do not treat `GLOSSARY.md` as a spec, a scratch pad, or a repository for implementation decisions. It is a glossary and nothing else.

### Record decisions in the issue

In a repo whose `AGENTS.md` (else `CLAUDE.md`) has the section `## Where decisions live`, and when the plan belongs to an issue, that issue's `## Decisions` is where each resolved decision goes. Write the edit as each decision lands, directly, as `public_text_drafts` in `~/.claude/repo-config.md` says (`gh issue edit <N> --body-file <file>`; on a `forgejo` board "Checking `origin`", then "Changing an issue's body", in `repo-config.md`, "Forgejo commands").

### Offer ADRs sparingly

Only offer to create an ADR for a decision meeting the three ADR criteria in the global `AGENTS.md`. If any of the three is missing, skip the ADR: if a decision shapes only its own issue, that issue's `## Decisions` holds it. If it's not surprising, nobody will wonder why. If there was no real alternative, there's nothing to record beyond "we did the obvious thing." Use the format in [ADR-FORMAT.md](./ADR-FORMAT.md). When the decision belongs to an issue, its line under `## Decisions` links the ADR where "Where they are written" above allows it.

</supporting-info>
