# flowtrack(Temporary name)

A local web tool to **draw and track flows of your codebase** — business steps, real code steps,
decisions, notes — with blocks linked to code, and hand-filled "might affect" lists
(DB tables, other flows). Built to sit beside an AI coding agent (Claude Code), not in its way.

**How it's meant to be used: you draw, your agent describes.** You know the business, so you draw
the flows (blocks + arrows). Then you ask your AI agent to *describe* a flow: it adds notes, links each
block to the code, and lists the tables it touches. Later, when the agent changes code, it tells you which
flows might be affected and keeps their code links in sync.

- Data lives in **your repo** under `.flowtrack/` (YAML, reviewable in git), flows can be put in folders.
- Editor-like UI: activity bar, Flows tree with folders, tabs you can drag, split view, resizable panels.
- Click a block → code preview → **Open in editor** (VS Code, Cursor, …). Attach code by typing
  `file:10-24`, browsing the repo and clicking lines, or dropping a file from your editor / file manager.
- Hover a block to read its note and code without leaving the canvas. Sticky notes for loose remarks.
- Affected tables can carry a note and code links (the query, the migration…).
- **Database view**: the tables and columns of your project, read from its schema files — Prisma, Drizzle,
  TypeORM, Django, SQLAlchemy, Rails, Laravel, DBML or plain SQL — with the flows that use each table.
- Code links remember a hash: when code moves or changes, blocks and tabs show **outdated** badges.
- Your agent uses it through a **Claude Code skill** + CLI (`flowtrack affected`, `check`, `relink`, …).

## Install (from this repo)

```bash
npm install
npm run build
npm link          # makes the `flowtrack` command available everywhere
```

## Use it in a project

```bash
cd ~/code/my-app
flowtrack init    # creates .flowtrack/ and installs the skill to .claude/skills/flowtrack/
flowtrack serve   # → http://localhost:4321
```

Then:

1. **Draw your main flows** in the UI (Flows view → New flow; add blocks from the toolbar, drag from a
   block's dot to connect). Put them in folders if you have many.
2. **Ask your agent to describe them**: *"describe the issue-receipt flow in flowtrack"*. It fills in
   notes, code links and affected tables without redrawing your blocks.

(You can also ask *"init this project in flowtrack"* — the agent proposes main flows and drafts them —
but flows you draw yourself are usually clearer.)

Optional `.flowtrack/config.yaml`:

```yaml
name: my-app
editor: cursor   # code | cursor | webstorm | zed | … (empty = auto-detect)
port: 4321
schema: [ prisma/schema.prisma ]   # files/folders with the DB schema (empty = search the repo)
```

## With an AI agent

`flowtrack init` installs `.claude/skills/flowtrack/SKILL.md`. With it, Claude Code will:

- **on "describe the X flow"** — read your drawing, add notes + code links to each block and notes/links to
  the affected tables, and point out anything that looks wrong instead of redrawing it;
- **before changing logic** — run `flowtrack affected --file … --table …` and tell you in a few lines
  which flows might be affected and which are outdated, then carry on;
- **after changing logic** — `check`, `relink` moved links, update changed blocks, `validate`;
- **on "draw a flow for X" / "init this project"** — only when asked: propose, wait for your OK, then write
  them (kept small and in reading order so the auto-layout stays untangled).

Use `flowtrack init --global` to install the skill for all repos (`~/.claude/skills/`).

## CLI

All commands accept `--json` and `-C <dir>`.

| Command | What it does |
|---|---|
| `init [--name] [--global] [--no-skill]` | create `.flowtrack/`, install the skill |
| `serve [--port] [--open]` | web UI on localhost |
| `list` / `show <flow>` / `tables` | inspect flows |
| `affected --table T --flow F --file P` | flows that might be affected (repeatable options) |
| `check [flow]` | code link status; exit 1 if outdated |
| `relink [flow]` | accept moved links, hash new ones |
| `attach <flow> <node> <file>:<a>-<b> [--symbol] [--replace]` | link code to a block (`table:<name>` for a table) |
| `validate` | schema check; exit 1 if invalid |

File format: [templates/skill/flowtrack/reference.md](templates/skill/flowtrack/reference.md).

## UI cheatsheet

| | |
|---|---|
| Activity bar (far left) | **Flow** (details of the open flow) · **Flows** (tree with folders) · **Find** (search, flows by table) · **Database** (tables and columns from your schema files) · Settings (bottom) |
| Flows view | New flow / folder buttons, right-click for rename / change id / delete, drag flows onto folders |
| Tabs | Open flows. Drag to reorder, drop on the left/right half of an editor to split, middle-click closes |
| Canvas | Drag blocks (drop on a group to put them in it); drag any part of an arrow to move that part, double-click it to reset; select it to drag an end to another dot; double-click a sticky note to write |
| Panels | Drag the edges to resize; ⌘/Ctrl+B side bar, ⌘/Ctrl+Alt+B details panel, ⌘/Ctrl+P go to flow, ⌘/Ctrl+\\ split |

## Try the demo

```bash
npm run build && node dist/cli.js serve -C examples/receipt-demo
```

## Develop

See [AGENTS.md](AGENTS.md) (this project is developed by AI agents) and [docs/SPEC.md](docs/SPEC.md).

```bash
npm run dev     # API (demo repo) on :4321 + Vite UI with hot reload on :5173
npm run check   # typecheck + lint + unit tests
npm run e2e     # build + Playwright tests
```
