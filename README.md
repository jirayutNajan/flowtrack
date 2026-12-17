# flowtrack(Temporary name)

A local web tool to **draw and track flows of your codebase** — business steps, real code steps,
decisions, notes — with blocks linked to code, and hand-filled "might affect" lists
(DB tables, other flows). Built to sit beside an AI coding agent (Claude Code), not in its way.

- Data lives in **your repo** under `.flowtrack/` (YAML, reviewable in git).
- Click a block → code preview → **Open in editor** (VS Code, Cursor, …).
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

Then either draw flows in the UI, or ask Claude Code: *"init this project in flowtrack"*.

Optional `.flowtrack/config.yaml`:

```yaml
name: my-app
editor: cursor   # code | cursor | webstorm | zed | … (empty = auto-detect)
port: 4321
```

## With an AI agent

`flowtrack init` installs `.claude/skills/flowtrack/SKILL.md`. With it, Claude Code will:

- **before changing logic** — run `flowtrack affected --file … --table …` and tell you in a few lines
  which flows might be affected and which are outdated, then carry on;
- **after changing logic** — `check`, `relink` moved links, update changed blocks, `validate`;
- **on "init this project"** — propose the main flows, wait for your OK, then write them.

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
| `attach <flow> <node> <file>:<a>-<b> [--symbol] [--replace]` | link code to a block |
| `validate` | schema check; exit 1 if invalid |

File format: [templates/skill/flowtrack/reference.md](templates/skill/flowtrack/reference.md).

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
