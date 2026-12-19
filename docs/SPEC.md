# flowtrack — product spec

The owner edits this file to change *what* the tool does. Agents keep it in sync with behavior.

## Purpose
Help a developer (and their AI agent) see and track how their codebase works by drawing **flows**.
A flow is any sequence of blocks: business steps, real code steps, decisions, notes. It is a visual
aid alongside normal work, not the source of truth — the code is.

**Roles:** the developer *draws* flows (they know the business); the AI agent *describes* them — notes,
code links, affected tables — and keeps them in sync after code changes. The agent creates or
restructures flows only when asked.

## Running
- `flowtrack init` in a repo creates `.flowtrack/` and installs the Claude Code skill. Its output tells
  the user to draw their main flows, then ask the agent to describe them.
- `flowtrack serve` in that repo opens a web UI at `http://localhost:4321` (port configurable).
- Data is stored in the repo (`.flowtrack/flows/**/*.yaml`, optionally in folders) and committed with the code.

## UI (editor-like, modelled on VS Code)
- **Activity bar** (far left, icons) switches the **side bar** view:
  1. *Flow* — details of the open flow: title, description, file path, "⋯" menu (change id, move, delete).
     - *Affected Database Tables* — tables this flow might affect. Each row: name, code-link count, ×.
       Clicking a row opens the table in the right panel (note + code links).
     - *Affected Flows* — other flows this flow might affect (picked by hand).
     - *Related* — flows that list this one, flows sharing a table (computed).
     - Section explanations are in a "?" tooltip next to the title.
  2. *Flows* — all flows as a tree with **folders** (real folders under `.flowtrack/flows/`). New flow /
     new folder (inline name input), drag flows and folders into folders, right-click menus
     (open to the side, rename title, change id, move to top level, delete; folders: new flow/folder here,
     rename, delete — flows inside move up, nothing is lost).
  3. *Find* — text search over flow titles, block labels/notes, file paths, table names; *Flows by table*:
     every table with the flows that list it and each flow's note for it. Clicking a table also shows it in
     the right panel at once.
  4. *Database* — looks like Find: all tables of the project with their columns, search over both, how many
     flows use each table, and which files they were imported from. Tables are read live from the schema
     files in the repo (nothing is stored) and refresh when those files change. Formats: Prisma, Drizzle,
     TypeORM, Django, SQLAlchemy, Rails `schema.rb`, Laravel migrations, DBML, SQL (CREATE/ALTER/DROP applied
     in path order). Files are found automatically; `schema: [paths]` in `config.yaml` limits the search.
     Tables that flows mention but no schema file has are listed under "Only in flows".
  5. *Settings* (gear, bottom) — project name and editor (written to `config.yaml`); side bar left/right;
     reset layout; keyboard shortcuts.
- **Tabs** across the top of each editor group = open flows (not all flows). Drag to reorder or into
  another group; drop on the left/right part of an editor to split it; split button; middle-click closes.
  A tab shows a warning count when the flow has outdated code links. Open tabs, groups, panel sizes and
  collapsed folders are remembered per project in the browser. `#/<flow-id>` in the URL opens that flow.
- Panels are resizable (drag the edge; double-click resets) and collapsible (⌘/Ctrl+B side bar,
  ⌘/Ctrl+Alt+B right panel). ⌘/Ctrl+P = go to flow. ⌘/Ctrl+\ = split. Status bar: flow count, outdated links, editor.
- **Canvas** (center): blocks and arrows. Block kinds: start, step, decision, end, note (a sticky
  note), group (a box that contains other blocks, e.g. "Backend"). Arrows can carry a label ("yes"/"no").
  - Blocks without a saved position are placed automatically: everything by ELK when nothing is saved
    yet; otherwise new blocks go next to a connected block so the user's arrangement is kept.
  - Dragging saves positions. Dropping a block on a group puts it in the group; dragging it out removes it.
  - Each block has a connection dot on every side. Arrows pick their sides automatically from where the
    blocks are (down → bottom→top, sideways → right→left, loop back up → around the side).
  - Every straight part of every arrow can be dragged directly (dbdiagram-style): vertical parts move sideways,
    horizontal ones up/down, and parts attached to a block grow a new corner. Double-click an arrow resets it.
    The shape is kept as long as the arrow uses the same sides; it moves along with its group.
  - Dragging a block or group snaps it in line when one of its arrows is almost straight (within 12 pixels on
    screen). Steps of a few pixels are never drawn: such an arrow is shown straight.
  - Select an arrow to drag either end onto another dot (fixes that side / re-attaches it to another block).
  - Groups resize from any edge or corner; the box follows the cursor and the blocks inside stay where they are.
  - Sticky notes hold only text (any number of lines; double-click to write on the canvas) and optional code
    links. They have no separate note, can't be in a group, and stay above arrows.
  - Hovering a block shows a card with its note and code (with **Open in editor**).
  - Toolbar: add block of each kind (into the selected group if one is selected), auto layout (re-arranges
    everything and resets arrow shapes).
- **Right panel**: details of the selection —
  - block: kind, label, note, group, id, code links (sticky note: text, kind, id, code links);
  - arrow: label, which side it leaves/enters (auto or fixed), reset shape, delete;
  - table of the open flow: name, note, code links, other flows listing it;
  - table picked in Find or Database: every flow using it with its note (editable) and code, columns, which
    tables refer to it, its definition in the schema file, and "add to the open flow".
  Each code link = file + line range (+ optional symbol). Add one by typing `file:10-24`, by **Browse**
  (search repo files, then click / shift-click lines, or "type lines later"), or by **dropping a file**
  from the editor/file manager (path filled in; type the lines). Selecting a link shows a **Code Preview**
  (highlighted, the range marked) and an **Open in editor** button.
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
- `attach <flow> <node> <file>:<start>-<end> [--symbol]` (`table:<name>` as node → link on an affected table)
- `relink [flow]` (fix moved links, add missing hashes)
- `validate` (exit 1 if invalid)

## AI agent usage (Claude Code skill)
- "Describe the X flow": agent reads the drawing, adds notes and code links per block, lists affected
  tables with notes/links; it does not re-wire the user's blocks, it reports what looks wrong.
- Before changing logic: agent checks which flows might be affected (by file / table) and which are
  outdated, tells the user briefly, then continues normally.
- After changing logic: agent relinks/updates the affected flows and reports what it changed.
- "Init this project" / "draw a flow for X" (only when asked): agent proposes, user confirms, agent writes
  small flows in reading order (≤ 15 blocks, main branch first) so the auto layout stays readable.
- The agent never treats flows as truth and never creates flows unasked during normal edits.

## Example (receipt app)
project 1:1 receipt_book 1:n receipt. Flow "Issue receipt": user clicks issue → check project expired →
if not expired insert receipt. Changing "Create project" so projects never expire affects the
"Issue receipt" expiry check — both flows list table `project`, so `affected --table project` finds them.
