# PROGRESS

Newest on top. Keep each entry short. Trim entries older than ~5 sessions to one line.

## Next
- Owner tries arrows, sticky notes and the Database view on the real repo and reports what feels off.
- Ideas not built yet: drag views between side bar and right panel; drop a file straight onto a canvas
  block; dark mode; "affected" view in the UI for a file path; multi-select drag on the canvas.

## Known issues
- A file dropped from Finder carries only its name: unique match → used, else the file picker opens filtered by it.
- Database view doesn't read Sequelize, Mongoose, GORM, JPA, MikroORM…; parsers are text-based, so tables built
  by code (loops, helpers) are missed.
- A hand-moved arrow goes back to automatic when its blocks move so that it must use other sides.
- Saving from the UI rewrites the flow YAML (comments in hand-written YAML are lost).
- Two editor groups showing the same flow share one selection.

## Log
### 2026-12-19 — Snap while dragging
- A dragged block/group snaps when one of its arrows is nearly straight (`snapEnd` in `ui/src/arrows.ts`), and steps
  under 4 px (rounded positions, odd widths) are drawn straight (`alignEnds`, `simplifyBends`).
- Gotcha: React Flow's drag-stop event carries the raw mouse position; read `boxesRef` for what is shown.

### 2026-12-19 — dbdiagram-style arrows, sticky notes, hover card, Database view
- Arrows: every segment is draggable (`ui/src/arrows.ts`, pure). Layout file stores
  `route: { from, to, at[] }` (one coordinate per inner segment); old `dx/dy` still read.
- Fixed: group box lagged behind the cursor while resizing (size was only applied on release); blocks lagged by
  the first mouse move (`nodeDragThreshold` is now 0, a plain click saves nothing); a reload that started before
  an edit could overwrite it (`writes` counter in `App.tsx`).
- `kind: note` = sticky note: multi-line label, no note/group (old `note` is folded into the label on load).
- Hover card (note + code + open in editor); taller multi-line fields; table rows are clickable (✎ removed);
  Find → table opens in the right panel.
- Database view: `src/core/dbschema.ts` (parsers) + `dbscan.ts` (finds files, mtime cache), `GET /api/schema`,
  SSE event `schema`, config `schema: [paths]`. Read live, never stored.
- Gotcha: `useEffect(() => el.scrollIntoView())` crashes in new Chrome (returns a promise) → use braces.
- No new dependencies.

### 2026-12-17 — Workbench UI, folders, table notes/code, "you draw, agent describes"
- VS Code-style UI (activity bar, tabs/splits, panels), flows in folders, `affects.tables[]` with note/code, code
  link Browse/drop, arrow sides chosen automatically; agents describe flows and don't re-wire them.

### 2026-12-17 — M1–M6 built
- Core/server/CLI/UI/skill/tests built (35 vitest + 7 e2e). Skill uses `flowtrack`, never `npx flowtrack` (npm name unclaimed).
- Gotchas: xyflow v13 passes a `NodeChangeset` (`.toArray()`); theme via `forceColorMode`; don't name a node
  type `group`; canvas remounted per flow (`key`); selected edges get z-index 1001 → edge label layer raised
  in CSS; use window pointer listeners (not setPointerCapture) for custom drags.

### 2026-12-17 — M0 scaffold
- Repo scaffolded: package.json, TS/Vite/Tailwind/ESLint/Vitest configs, AGENTS.md, CLAUDE.md, docs/SPEC.md.
- Decisions: data in target repo `.flowtrack/` (YAML); skill + CLI for agents (no MCP); English UI.
