# flowtrack — product spec

The owner edits this file to change *what* the tool does. Agents keep it in sync with behavior.

## Purpose
Help a developer (and their AI agent) see and track how their codebase works by drawing **flows**.
A flow is any sequence of blocks: business steps, real code steps, decisions, notes. It is a visual
aid alongside normal work, not the source of truth — the code is.

## Running
- `flowtrack init` in a repo creates `.flowtrack/` and installs the Claude Code skill.
- `flowtrack serve` in that repo opens a web UI at `http://localhost:4321` (port configurable).
- Data is stored in the repo (`.flowtrack/*.yaml`) and committed with the code.

## UI (see original mockup)
- **Tabs** across the top: one per flow (e.g. "Auth flow", "Create Project Flow"), plus "+" to add one.
  A tab shows a warning count when the flow has outdated code links.
- **Left sidebar** for the current flow:
  - *Affected Database Tables* — tables this flow might affect if changed (typed in by hand).
  - *Affected Flow* — other flows this flow might affect if changed (picked by hand).
  - *Related flows* — flows sharing a table with this one (computed).
  - *Find by table* — pick a table, see every flow that lists it.
  - Flow title/description, delete flow.
- **Canvas** (center): blocks and arrows. Block kinds: start, step, decision, end, note, group
  (a box that contains other blocks, e.g. "Backend"). Arrows can carry a label ("yes"/"no").
  Blocks are auto-arranged when they have no saved position; dragging saves positions.
  Toolbar: add block of each kind, auto-layout, delete selected. Drag from a block's handle to another to connect.
- **Right panel**: details of the selected block — kind, label, note, group, attached code links.
  Each code link = file + line range (+ optional symbol). Selecting a link shows a **Code Preview**
  (highlighted, the range marked) and an **Open in editor** button (opens the file at the line in the
  configured editor: VS Code, Cursor, etc.). Selecting an arrow lets you edit its label.
- Changes made by an agent to the YAML files appear in the open UI automatically.

## Outdated detection
Each code link stores a hash of its lines. Status: `ok`, `moved` (same code found at other lines —
can be relinked automatically), `changed` (code at those lines differs), `missing` (file gone),
`unhashed` (no hash yet). Moved/changed/missing = outdated, shown as badges on blocks and tabs.

## CLI (agent-facing; all support `--json`, `-C <dir>`)
- `init [--name] [--global] [--no-skill]`
- `serve [--port] [--open]`
- `list`, `show <flow>`, `tables`
- `affected --table <t> | --flow <f> | --file <path>`
- `check [flow]` (exit 1 if outdated)
- `attach <flow> <node> <file>:<start>-<end> [--symbol]`
- `relink [flow]` (fix moved links, add missing hashes)
- `validate` (exit 1 if invalid)

## AI agent usage (Claude Code skill)
- Before changing logic: agent checks which flows might be affected (by file / table) and which are
  outdated, tells the user briefly, then continues normally.
- After changing logic: agent relinks/updates the affected flows and reports what it changed.
- "Init this project in the tracker": agent proposes main flows, user confirms, agent writes them.
- The agent never treats flows as truth and never creates flows unasked during normal edits.

## Example (receipt app)
project 1:1 receipt_book 1:n receipt. Flow "Issue receipt": user clicks issue → check project expired →
if not expired insert receipt. Changing "Create project" so projects never expire affects the
"Issue receipt" expiry check — both flows list table `project`, so `affected --table project` finds them.
