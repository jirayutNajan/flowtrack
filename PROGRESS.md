# PROGRESS

Newest on top. Keep each entry short. Trim entries older than ~5 sessions to one line.

## Next
- Owner tries the new workbench UI on the real repo and reports what feels off (esp. dragging, arrows).
- Ideas not built yet: drag views between side bar and right panel; drop a file straight onto a canvas
  block; dark mode; "affected" view in the UI for a file path; multi-select drag on the canvas.

## Known issues
- A file dropped from Finder carries only its name: unique match → used, else the file picker opens filtered by it.
- Arrow "middle drag" between two blocks in the same column makes a detour; between blocks whose sides
  are mixed (e.g. bottom→left) React Flow's step path may ignore part of the drag.
- Saving from the UI rewrites the flow YAML (comments in hand-written YAML are lost).
- Two editor groups showing the same flow share one selection.

## Log
### 2026-12-17 — Workbench UI, folders, table notes/code, movable arrows, "you draw, agent describes"
- Principle change (README, skill, `init` output, SPEC): the user draws flows, the agent *describes* them
  (notes, code links, tables) and doesn't re-wire the drawing; creating flows only when asked, with
  anti-tangle rules (≤15 blocks, reading order, main branch first).
- Format: `affects.tables[]` = name or `{ name, note?, code? }` (plain names still written inline); table
  links are hashed/checked/relinked like block links; `attach <flow> table:<name> …`. Flows can live in
  folders under `flows/` (ids unique across folders). Layout file gains `edges` (arrow sides + bend).
- Server: folder endpoints, move flow, `PUT /api/config`, `GET /api/files`, `/api/file?full=1`.
- UI rebuilt VS Code-style: activity bar (Flow details / Flows tree / Find / Settings), open-flow tabs with
  drag-reorder + split groups (max 4), resizable/collapsible panels, ⌘B/⌘⌥B/⌘P/⌘\, status bar, layout
  remembered per project in localStorage. "?" tooltips replace section help text. Find-by-table moved to
  Find view (clicking a table jumps there). Table panel in the inspector (note, code links, other flows).
- Code links: Browse (fuzzy file search → click/shift-click lines, or "type lines later") and drop a file
  (VS Code uri-list/resourceurls, plain paths, Finder names).
- Canvas: positions kept locally (no snap-back while the server echoes), blocks can leave/enter groups by
  dragging, 4 handles per block, arrows choose sides automatically (main cause of tangles was top→bottom
  only handles), bendable middle (custom detour path), re-attach ends, per-arrow side override.
  ELK: model-order options. New blocks in an arranged flow are placed next to a connected block.
- Tests: 54 vitest (+ folders, tables, layout, workbench tabs, drop parsing) + 11 Playwright.
- No new dependencies.

### 2026-12-17 — M1–M6 built
- Core/server/CLI/UI/skill/tests built (35 vitest + 7 e2e). Skill uses `flowtrack`, never `npx flowtrack` (npm name unclaimed).
- Gotchas: xyflow v13 passes a `NodeChangeset` (`.toArray()`); theme via `forceColorMode`; don't name a node
  type `group`; canvas remounted per flow (`key`); selected edges get z-index 1001 → edge label layer raised
  in CSS; use window pointer listeners (not setPointerCapture) for custom drags.

### 2026-12-17 — M0 scaffold
- Repo scaffolded: package.json, TS/Vite/Tailwind/ESLint/Vitest configs, AGENTS.md, CLAUDE.md, docs/SPEC.md.
- Decisions: data in target repo `.flowtrack/` (YAML); skill + CLI for agents (no MCP); English UI.
