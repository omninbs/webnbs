# AGENTS.md

## Project

webnbs is a browser NBS (Minecraft Note Block Studio) editor, rebuilt from `miaunoteblock` as a
pure-frontend single-page application: Preact + TypeScript + Vite, hand-written CSS, no backend.

## Hard rules

- Never change `version` or `name` in `package.json` without explicit user approval.
- No backend, no network at runtime beyond fetching the app's own assets.
- Do not add a CSS framework, a state-management library or a UI kit. The point of the rewrite is
  that these are ours.
- Keep the dependency direction in `docs/architecture.md`: `core` → `engine` → `app` → `ui`, never a
  step back up the chain, and never a skip that touches `ui` from below. `ui` may import an engine
  entry only to mount a browser surface (canvas, download, draft); wiring stays in `app`.
- One owner per concern: a module that owns a value is the only writer of it.
- Do not add tests unless the user asks.

## Code style

- Doc comment shape: one-line summary, blank line, then purpose and contract as two short
  paragraphs. No implementation detail in comments.
- Order declarations abstract to concrete.
- At most three levels of nesting inside a function; two preferred.
- Prefer a cohesive routine over many tiny helpers.
- Formatting is decided by the file you are editing and by the compiler: match the surrounding
  style, then run `npx tsc --noEmit` before claiming a change works.
- Commit messages: `<type>: <description>`, at most 50 characters, English, imperative, no trailing
  period. Types: feat, fix, docs, style, refactor, test, chore, revert. Use `wip` while a task is
  still in progress.

## Working with the reference

`../miaunoteblock` is the legacy implementation and the behaviour oracle: when a detail of the NBS
format or an interaction is unclear, read it there. `docs/research/` holds the inventories taken
from it. Copy behaviour, never copy structure.
