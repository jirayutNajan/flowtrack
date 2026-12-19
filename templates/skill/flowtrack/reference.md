# flowtrack YAML reference

```
.flowtrack/
  config.yaml              # name, editor (code | cursor | webstorm | zed | … ; empty = auto), port,
                           # schema (optional list of files/folders with the DB schema; empty = find it)
  flows/<id>.yaml          # one flow per file — you edit these
  flows/<folder>/<id>.yaml # flows can live in folders (any depth); ids stay unique across folders
  layout/<id>.json         # block positions + arrow shapes — written by the UI only, never by agents
```

## Flow file

```yaml
id: issue-receipt                 # required, = file name, lowercase a-z 0-9 - _
title: Issue receipt              # required, shown on the tab
description: Optional text.
affects:                          # hand-filled "might affect if this flow changes"
  tables:                         # DB tables: a plain name, or { name, note?, code? }
    - project
    - name: receipt_book
      note: Bumps next_number while holding a row lock.
      code:                       # same shape as a block's code links
        - file: src/db/schema.sql
          lines: [ 9, 13 ]
          hash: 1a2b3c4d5e6f
  flows: [ create-project ]       # other flow ids
nodes:
  - id: start                     # unique within the flow
    kind: start                   # start | step | decision | end | note | group   (default: step)
    label: User clicks "Issue receipt"
  - id: backend
    kind: group                   # a box containing other blocks
    label: Backend
  - id: check-expired
    kind: decision
    label: Project expired?
    note: Free text / markdown — business rule, why, gotchas.
    parent: backend               # must be the id of a group block (not for `note` blocks)
    code:                         # optional, any number of links
      - file: src/receipt/issueReceipt.ts   # repo-relative path
        lines: [ 16, 18 ]                   # inclusive, 1-based
        symbol: issueReceipt                # optional: helps locate code after big edits
        hash: 1a2b3c4d5e6f                  # written by flowtrack; omit it and run `relink`
  - id: remember
    kind: note                    # a sticky note: only a label (any number of lines), optionally code
    label: |-
      Numbers are never reused.
      Ask accounting about refunds.
edges:                            # write them in reading order; a decision's main/"yes" arrow first
  - { from: start, to: check-expired }
  - { from: check-expired, to: reject, label: "yes" }
```

A `note` block has no `note` and no `parent`: write everything in `label`. (Older files that have both still
load: the `note` text is added under the label.)

When all tables are plain names they are written inline: `tables: [ project, receipt ]`.

Use the table names of the real database schema: the UI's Database view joins a flow's tables with the
tables it reads from the repo (Prisma, Drizzle, TypeORM, Django, SQLAlchemy, Rails, Laravel, DBML, SQL).

Validation (`flowtrack validate`) checks: required fields, id format, unique node ids, arrows
point at existing nodes, `parent` is a group, a table is listed once, a flow doesn't list itself in
`affects.flows`, and warns about unknown flows in `affects.flows` and missing linked files.

## Link status (`flowtrack check`)
Block links and table links are checked the same way (a table link shows as `table <name>`).

| status | meaning | fix |
|---|---|---|
| ok | code at those lines is unchanged | — |
| unhashed | no hash yet | `relink` |
| moved | same code now at other lines (`newLines`) | `relink` |
| changed | code at those lines differs (`newLines` = where `symbol` is, if set) | update lines/note, drop `hash`, `relink` |
| missing | file not found | point at the new file or remove the link |

Hashes ignore trailing whitespace only. Changing any character inside the range → `changed`.
