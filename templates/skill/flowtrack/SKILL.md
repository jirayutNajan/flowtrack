---
name: flowtrack
description: Use when the repo has a .flowtrack/ folder and the user asks to describe, document or fill in a flow they drew ("describe the issue-receipt flow", "add notes and code links to this flow"); when they ask to change, fix or refactor logic, a feature or a DB schema, or ask "what does this affect / which flows use this"; and when they explicitly ask you to draw or create a flow. Shows which tracked flows might be affected and keeps those flows in sync after code changes.
---

# flowtrack — flow tracker for this codebase

`.flowtrack/` holds **flows** of this codebase (YAML, one file per flow, optionally in folders). Each
flow has blocks (some linked to code line ranges), arrows, and hand-filled "might affect" lists
(`affects.tables` — each table can carry a note and code links — and `affects.flows`). The user views
and edits them with `flowtrack serve`.

**Who does what.** The developer **draws** the flows (blocks + arrows) — they know the business.
You **describe** them: notes, code links, affected tables, and keep them in sync when code changes.
Only create or restructure a flow when the user explicitly asks.

**Flows are a map, not the truth.** Always do your normal work (search, read, edit, test). Never skip
reading the real code because a flow "says" something.

Run the CLI as `flowtrack <cmd>` (add `--json` for structured output). If the command is not found,
tell the user flowtrack isn't installed (they run `npm link` in the flowtrack repo) — do **not** try
`npx flowtrack` (that would download an unrelated package from npm). Exit code 1 from
`check`/`validate` means "needs attention", not a crash.

## Commands
| Command | Use |
|---|---|
| `list` | flows (with folder), tables, link counts, outdated counts |
| `show <flow>` | blocks, code links (+status), arrows, table notes/links |
| `tables` | every table → flows that list it |
| `affected --file <path>` | flows with code links into a file/folder (repeatable) |
| `affected --table <name>` | flows that list the table (repeatable) |
| `affected --flow <id>` | declared affects, who lists it, flows sharing tables |
| `check [flow]` | link status: ok / moved / changed / missing / unhashed |
| `relink [flow]` | fix `moved` links + hash `unhashed` ones (writes) |
| `attach <flow> <node> <file>:<a>-<b> [--symbol S] [--replace]` | link code to a block (writes, records hash) |
| `attach <flow> table:<name> <file>:<a>-<b>` | link code (query, migration, model) to an affected table |
| `validate` | schema check after editing YAML by hand |

## 1. Describe a flow the user drew (main job)
Triggered by e.g. "describe the approve-book flow", "fill in the details of this flow", "link the code".
1. `flowtrack show <flow> --json` — read the blocks and arrows **as the user drew them**.
2. Find the code for each block (routes, handlers, services, queries). Read it.
3. For each block (leave the user's sticky notes, `kind: note`, as they are):
   - `note`: 1–4 short lines — the business rule, what the code checks, gotchas (any language the user writes in).
   - code: `flowtrack attach <flow> <block> <file>:<a>-<b> [--symbol fn]` — the smallest range that *is* the step.
4. `affects.tables`: add every table the flow reads/writes; give each a `note` (what it does to the table)
   and, when clear, `attach <flow> table:<name> …` the query/migration. `affects.flows`: only clear dependencies.
5. Keep the user's drawing: **don't rename, remove, re-order or re-wire blocks/arrows**. If the drawing
   looks wrong or a step is missing, say so in your reply (one line each) instead of changing it —
   unless the user asked you to fix it.
6. `flowtrack validate && flowtrack check`, then report in 2–4 lines what you added and anything that looked off.

## 2. Before changing existing logic
After your normal exploration, once you know which files/tables you will touch:
1. `flowtrack affected --file <each file> --table <each table you'll alter> --json`
2. `flowtrack check --json` (only if step 1 found flows)
3. Tell the user in **≤ 5 lines**: flows that might be affected (and why: file / table / declared),
   anything outdated in them. Example:
   > flowtrack: this touches **Issue receipt** (check-expired → src/receipt/issueReceipt.ts:16-18)
   > and **Create project** (both use table `project`). Issue receipt has 1 outdated link.
4. Continue with the task. Don't stop to ask unless the impact changes what the user asked for.

Skip all of this silently if `affected` finds nothing.

## 3. After changing logic
1. `flowtrack check --json`
2. `flowtrack relink` — accepts `moved` links automatically.
3. For each `changed`/`missing` link in a flow you touched: open the YAML, then
   - point `lines` at the new range (delete the `hash` key so it is re-recorded), or re-run
     `flowtrack attach <flow> <node> <file>:<a>-<b> --replace`;
   - update the block's / table's `note` if the behavior changed;
   - add new tables to `affects.tables` when you obviously introduced them.
   - If the *steps* changed (a block is now wrong or missing), tell the user rather than redrawing —
     unless they asked you to keep flows fully in sync.
4. `flowtrack validate` then `flowtrack check` → should exit 0.
5. Report in one or two lines which flows you updated. If a flow is now wrong and you can't fix it
   confidently, say so instead of guessing.

Do **not** create new flows during a normal edit task. At most suggest one ("want me to add a flow for X?").

## 4. Draw a new flow (only when asked)
"Create/draw a flow for X", "init this project in flowtrack":
1. If `.flowtrack/` is missing: `flowtrack init`.
2. For "init": explore entry points, routes, DB schema; propose **3–8 main flows** (title + one line
   each) and wait for confirmation. Suggest the user draws the important ones themselves.
3. Write `.flowtrack/flows/[<folder>/]<id>.yaml` (format in `reference.md`). To keep the picture readable
   (arrows are laid out automatically — a messy file gives tangled arrows):
   - **≤ 15 blocks per flow.** Bigger → split into several flows and connect them with `affects.flows`.
   - List `nodes` **in reading order** (start → … → end), and `edges` in the same order. For a decision,
     write the main/"yes" arrow first. Loops back to an earlier block are fine but keep them few.
   - One `start`; `end` blocks only where the flow really ends.
   - Use `group` blocks only for real areas (Frontend / Backend / Admin) and keep each group's blocks
     consecutive in the path; avoid arrows that jump in and out of the same group repeatedly.
   - `note` blocks are sticky notes: text goes in a (multi-line) `label`, no `note`, no `parent`, no arrows.
   - Other blocks: short labels (≤ 8 words), details in `note`; label decision arrows (`yes`/`no`).
4. Then describe it (section 1), `validate`, `check`, and tell the user to open `flowtrack serve`
   (they can drag blocks/arrows and press "auto layout").

## Rules
- Code wins over flows. Confirm everything against the code.
- Ids: lowercase kebab-case; a flow's `id` must equal its file name and be unique across folders.
- Never write `.flowtrack/layout/` (the UI owns positions and arrow shapes; flows without positions are auto-arranged).
- Keep the YAML style (inline lists, `{ from, to }` arrows) so diffs stay small.

See `reference.md` for the full YAML format and an example.
