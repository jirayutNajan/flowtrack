---
name: flowtrack
description: Use when the repo has a .flowtrack/ folder and the user asks to change, fix or refactor logic, a feature or a DB schema, or asks "what does this affect / which flows use this"; also when asked to init, track or document the project's flows ("init this project in flowtrack"). Shows which tracked flows might be affected and keeps those flows in sync after code changes.
---

# flowtrack — flow tracker for this codebase

`.flowtrack/` holds hand-drawn **flows** of this codebase (YAML, one file per flow). Each flow has
blocks (some linked to code line ranges), arrows, and hand-filled "might affect" lists
(`affects.tables`, `affects.flows`). The user views them with `flowtrack serve`.

**Flows are a map, not the truth.** Always do your normal work (search, read, edit, test). Use
flowtrack to (1) tell the user what might be affected, (2) keep flows in sync after you change code.
Never skip reading the real code because a flow "says" something.

Run the CLI as `flowtrack <cmd>` (add `--json` for structured output). If the command is not found,
tell the user flowtrack isn't installed (they run `npm link` in the flowtrack repo) — do **not** try
`npx flowtrack` (that would download an unrelated package from npm). Exit code 1 from
`check`/`validate` means "needs attention", not a crash.

## Commands
| Command | Use |
|---|---|
| `list` | flows with tables, link counts, outdated counts |
| `show <flow>` | blocks, code links (+status), arrows |
| `tables` | every table → flows that list it |
| `affected --file <path>` | flows with code links into a file/folder (repeatable) |
| `affected --table <name>` | flows that list the table (repeatable) |
| `affected --flow <id>` | declared affects, who lists it, flows sharing tables |
| `check [flow]` | link status: ok / moved / changed / missing / unhashed |
| `relink [flow]` | fix `moved` links + hash `unhashed` ones (writes) |
| `attach <flow> <node> <file>:<a>-<b> [--symbol S] [--replace]` | link code to a block (writes, records hash) |
| `validate` | schema check after editing YAML by hand |

## 1. Before changing existing logic
After your normal exploration, once you know which files/tables you will touch:
1. `flowtrack affected --file <each file> --table <each table you'll alter> --json`
2. `flowtrack check --json` (only if step 1 found flows)
3. Tell the user in **≤ 5 lines**: flows that might be affected (and why: file / table / declared),
   anything outdated in them. Example:
   > flowtrack: this touches **Issue receipt** (check-expired → src/receipt/issueReceipt.ts:16-18)
   > and **Create project** (both use table `project`). Issue receipt has 1 outdated link.
4. Continue with the task. Don't stop to ask unless the impact changes what the user asked for.

Skip all of this silently if `affected` finds nothing.

## 2. After changing logic
1. `flowtrack check --json`
2. `flowtrack relink` — accepts `moved` links automatically.
3. For each `changed`/`missing` link in a flow you touched: open the YAML, then
   - point `lines` at the new range (delete the `hash` key so it is re-recorded), or re-run
     `flowtrack attach <flow> <node> <file>:<a>-<b> --replace`;
   - update the block's `label`/`note` if the behavior changed;
   - add/remove blocks or arrows if the steps changed;
   - add new tables to `affects.tables` when you obviously introduced them.
4. `flowtrack validate` then `flowtrack check` → should exit 0.
5. Report in one or two lines which flows you updated. If a flow is now wrong and you can't fix it
   confidently, say so instead of guessing.

Do **not** create new flows during a normal edit task. At most suggest one ("want me to add a flow for X?").

## 3. Init / document the project ("init this project in flowtrack")
1. If `.flowtrack/` is missing: `flowtrack init` (installs this skill too).
2. Explore the codebase: entry points, routes/handlers, DB schema/migrations.
3. Propose **3–8 main flows** to the user (title + one line each) and wait for confirmation.
4. For each confirmed flow write `.flowtrack/flows/<id>.yaml` (format in `reference.md`):
   start → steps/decisions → end; use `group` blocks for areas like Frontend/Backend;
   short labels, details in `note`; label decision arrows (`yes`/`no`).
5. Link code with `flowtrack attach …` (or write `code:` without `hash`, then `flowtrack relink`).
6. Fill `affects.tables` from the schema; fill `affects.flows` only when there is a clear dependency.
7. `flowtrack validate && flowtrack check`, then tell the user to run `flowtrack serve`.

## Rules
- Code wins over flows. Confirm everything against the code.
- Keep labels ≤ 8 words; put explanations in `note`.
- Ids: lowercase kebab-case; a flow's `id` must equal its file name.
- Never write `.flowtrack/layout/` (the UI owns positions; flows without positions are auto-arranged).
- Keep the YAML style (inline lists, `{ from, to }` arrows) so diffs stay small.

See `reference.md` for the full YAML format and an example.
