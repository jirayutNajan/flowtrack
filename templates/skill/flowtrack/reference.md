# flowtrack YAML reference

```
.flowtrack/
  config.yaml            # name, editor (code | cursor | webstorm | zed | … ; empty = auto), port
  flows/<id>.yaml        # one flow per file — you edit these
  layout/<id>.json       # block positions — written by the UI only, never by agents
```

## Flow file

```yaml
id: issue-receipt                 # required, = file name, lowercase a-z 0-9 - _
title: Issue receipt              # required, shown on the tab
description: Optional text.
affects:                          # hand-filled "might affect if this flow changes"
  tables: [ project, receipt ]    # DB tables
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
    parent: backend               # must be the id of a group block
    code:                         # optional, any number of links
      - file: src/receipt/issueReceipt.ts   # repo-relative path
        lines: [ 16, 18 ]                   # inclusive, 1-based
        symbol: issueReceipt                # optional: helps locate code after big edits
        hash: 1a2b3c4d5e6f                  # written by flowtrack; omit it and run `relink`
edges:
  - { from: start, to: check-expired }
  - { from: check-expired, to: reject, label: "yes" }
```

Validation (`flowtrack validate`) checks: required fields, id format, unique node ids, arrows
point at existing nodes, `parent` is a group, a flow doesn't list itself in `affects.flows`, and
warns about unknown flows in `affects.flows` and missing linked files.

## Link status (`flowtrack check`)
| status | meaning | fix |
|---|---|---|
| ok | code at those lines is unchanged | — |
| unhashed | no hash yet | `relink` |
| moved | same code now at other lines (`newLines`) | `relink` |
| changed | code at those lines differs (`newLines` = where `symbol` is, if set) | update lines/label, drop `hash`, `relink` |
| missing | file not found | point at the new file or remove the link |

Hashes ignore trailing whitespace only. Changing any character inside the range → `changed`.
