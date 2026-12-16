# AGENTS.md — flowtrack

This repo is built entirely by AI agents. The owner does not read the code; they judge it by
behavior (the UI, the CLI output, tests). Keep it that way: small steps, green checks, clear notes.

## Start of every session
1. Read `PROGRESS.md` (what was done, what's next, known issues).
2. Read `docs/SPEC.md` if the task touches product behavior. SPEC is the source of truth for *what*;
   if a request contradicts SPEC, update SPEC in the same change and say so.
3. Run `git status` / `git log --oneline -5` to see where things are.

## What this is
`flowtrack` — a local web tool (`flowtrack serve` → http://localhost:4321) to draw free-form flows of a
codebase, attach code ranges to blocks, and record which DB tables / other flows a flow might affect.
Data lives in the *target* repo under `.flowtrack/` as YAML. AI agents use it through a Claude Code skill
(`templates/skill/flowtrack/`) + the CLI. It is a side tool, never the source of truth.

## Stack
- TypeScript (ESM), Node ≥ 20. Single npm package.
- CLI: commander. Server: hono + @hono/node-server, chokidar (file watch → SSE).
- Data: yaml + zod. Editor launch: launch-editor.
- UI (`ui/`): React 19, Vite, Tailwind v4, @xyflow/react v13 (note: `onNodesChange` gets a
  `NodeChangeset` → use `changes.applyTo(nodes)`), elkjs auto-layout, shiki code preview.
- Tests: vitest (`test/`), Playwright (`e2e/`).

## Layout
- `src/core/` — schema (zod), store (read/write `.flowtrack/`), staleness (code-ref hashing), query (affected lookups). Pure, no HTTP.
- `src/server/app.ts` — Hono app (REST + SSE + static UI). `src/server/serve.ts` starts it.
- `src/cli/` — `index.ts` (commander wiring), `commands.ts` (each command = function returning `{ code, out }`, testable).
- `ui/src/` — React app. `api.ts` is the only place that calls the server.
- `templates/skill/flowtrack/` — the Claude Code skill shipped to target repos by `flowtrack init`.
- `examples/receipt-demo/` — demo target repo (fixture for tests + manual try-out).

## Commands
- `npm run check` — typecheck + lint + unit tests. **Must be green before every commit.**
- `npm run e2e` — builds then runs Playwright against a copy of `examples/receipt-demo`.
- `npm run dev` — API on :4321 (demo repo) + Vite UI on :5173 with hot reload.
- `npm run build` — UI to `dist/ui`, CLI to `dist/cli.js`.
- `npm run flowtrack -- <cmd>` — run CLI from source (e.g. `npm run flowtrack -- check -C examples/receipt-demo`).

## Conventions
- Keep `src/core` free of UI/HTTP concerns; the CLI and server both call it.
- Every CLI command supports `--json`. Exit code 1 means "something needs attention" (outdated, invalid).
- Validate all YAML through zod (`src/core/schema.ts`). Change the format → update `reference.md` in the skill, SPEC, and the demo.
- Server binds 127.0.0.1 and rejects non-localhost Host headers; file access is confined to the target repo root.
- UI text is English. Flow content may be any language.
- No new dependency without a reason noted in PROGRESS.md.

## Definition of done (every task)
1. `npm run check` green; `npm run e2e` green if UI or server changed.
2. If behavior changed: tests added/updated; SPEC updated.
3. `PROGRESS.md` updated (newest entry on top, keep it short; trim old entries to one line).
4. One git commit with a clear message.

## Reporting to the owner
Describe results as behavior ("clicking a block now shows…"), list anything not verified, and
mention any decision they may want to revisit.
