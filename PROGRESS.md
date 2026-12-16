# PROGRESS

Newest on top. Keep each entry short. Trim entries older than ~5 sessions to one line.

## Next
- Owner tries it on a real repo (`npm link`, `flowtrack init`, `flowtrack serve`) and reports what feels off.
- Ideas not built yet: drag a block into a group to re-parent it; search box across flows; dark mode;
  "affected" view in the UI for a file path; MCP server if the skill + CLI is not enough.

## Known issues
- Dragging a block into/out of a group does not change its group — use "In group" in the right panel.
- After "auto layout", positions are not saved until you drag something; structural changes re-arrange.
- Saving from the UI rewrites the flow YAML (comments in hand-written YAML are lost).

## Log
### 2026-12-17 — M1–M6 built
- Core (`src/core`): zod schema, store, staleness (sha1 of line ranges; ok/moved/changed/missing/unhashed), queries.
- Server: Hono REST + SSE; watches `.flowtrack/` and every linked code file → live UI updates. Localhost-only Host check.
- CLI: init/serve/list/show/tables/affected/check/relink/attach/validate, all with `--json`.
- UI: tabs, left sidebar (affected tables/flows, related, find-by-table, settings), React Flow canvas
  (elk auto-layout, add/connect/delete/drag/resize groups), right inspector (block edit, code links, shiki preview, open in editor).
- Skill: `templates/skill/flowtrack/{SKILL.md,reference.md}`; uses `flowtrack` (never `npx flowtrack`: the npm name is unclaimed).
- Tests: 35 vitest + 7 Playwright e2e on `examples/receipt-demo`.
- Gotchas: xyflow v13 passes a `NodeChangeset` (use `.toArray()`/`.applyTo`); theme via `forceColorMode`;
  don't name a node type `group` (clashes with built-in styles); canvas is remounted per flow (`key`) for clean fit.

### 2026-12-17 — M0 scaffold
- Repo scaffolded: package.json, TS/Vite/Tailwind/ESLint/Vitest configs, AGENTS.md, CLAUDE.md, docs/SPEC.md.
- Decisions: data in target repo `.flowtrack/` (YAML); skill + CLI for agents (no MCP); English UI.
