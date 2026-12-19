import { useState } from 'react';
import type { CodeRef, Flow, FlowEntry, RefCheck, TableRef } from '../api';
import { FORMAT_LABEL, referencedBy, type TableInfo } from '../db';
import { CodePreview } from './CodePreview';
import { KeyTag } from './DatabaseView';
import type { Selection } from './FlowCanvas';
import { Button, CommitInput, STATUS_CHIP, Section } from './ui';

interface Props {
  info: TableInfo;
  tables: TableInfo[];
  /** The open flow, to add this table to. */
  entry?: FlowEntry;
  updateFlow: (flowId: string, fn: (f: Flow) => Flow) => void;
  onOpenFlow: (id: string, sel: Selection) => void;
  onTable: (name: string) => void;
  onError: (m: string) => void;
}

/** Right panel for a table picked in Find or Database: flows that use it, columns, definition. */
export function DbTablePanel({ info, tables, entry, updateFlow, onOpenFlow, onTable, onError }: Props) {
  const { table, flows } = info;
  const refs = referencedBy(tables, info.name);
  const known = new Set(tables.map((t) => t.name));
  const canAdd = entry && !flows.some((f) => f.entry.flow.id === entry.flow.id);

  return (
    <div className="h-full overflow-y-auto" data-testid="db-panel">
      <Section
        title="Database table"
        right={
          canAdd ? (
            <Button
              onClick={() => updateFlow(entry.flow.id, (f) => ({ ...f, affects: { ...f.affects, tables: [...f.affects.tables, { name: info.name }] } }))}
              title="List this table under Affected Database Tables of the open flow"
              testId="db-add-to-flow"
            >
              + Add to “{entry.flow.title}”
            </Button>
          ) : undefined
        }
      >
        <div className="flex flex-wrap items-baseline gap-2">
          <span className="break-all font-mono text-sm font-semibold">{info.name}</span>
          {table?.model && <span className="font-mono text-xs text-zinc-500">{table.model}</span>}
          {table && <span className="rounded bg-zinc-100 px-1 text-[10px] text-zinc-600">{FORMAT_LABEL[table.format]}</span>}
        </div>
        {!table && <p className="mt-1 text-xs text-zinc-500">Not found in the repo's schema files; only listed by flows.</p>}
      </Section>

      <Section title={`Flows (${flows.length})`} testId="db-flows" help="Flows that list this table as affected, with their note and code links for it.">
        {!flows.length && <p className="text-sm text-zinc-500">No flow lists this table yet.</p>}
        <div className="space-y-4">
          {flows.map(({ entry: e, ref }) => (
            <FlowUse
              key={e.flow.id}
              entry={e}
              tableRef={ref}
              onOpen={() => onOpenFlow(e.flow.id, { type: 'table', name: ref.name })}
              onNote={(note) => updateFlow(e.flow.id, (f) => ({ ...f, affects: { ...f.affects, tables: f.affects.tables.map((t) => (t.name === ref.name ? { ...t, note: note || undefined } : t)) } }))}
              onError={onError}
            />
          ))}
        </div>
      </Section>

      {table && (
        <Section title={`Columns (${table.columns.length})`} testId="db-columns">
          <table className="w-full table-fixed text-left font-mono text-xs">
            <tbody>
              {table.columns.map((c) => (
                <tr key={c.name} className="border-b border-zinc-100 align-top last:border-0">
                  <td className="w-[55%] break-words py-1 pr-2">
                    {c.name} <KeyTag c={c} />
                    {c.references && (
                      <div className="text-[11px] text-zinc-500">
                        →{' '}
                        {known.has(c.references.table) ? (
                          <button className="text-blue-700 hover:underline" onClick={() => onTable(c.references!.table)}>
                            {c.references.table}
                          </button>
                        ) : (
                          c.references.table
                        )}
                        {c.references.column && `.${c.references.column}`}
                      </div>
                    )}
                  </td>
                  <td className="break-words py-1 text-zinc-500">
                    {c.type}
                    {(c.notNull || c.unique) && <div className="font-sans text-[10px] text-zinc-400">{[c.notNull && 'not null', c.unique && 'unique'].filter(Boolean).join(' · ')}</div>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </Section>
      )}

      {refs.length > 0 && (
        <Section title="Referenced by" testId="db-referenced-by">
          <ul className="space-y-0.5 font-mono text-xs">
            {refs.map((r) => (
              <li key={`${r.table}.${r.column}`}>
                <button className="text-blue-700 hover:underline" onClick={() => onTable(r.table)}>
                  {r.table}
                </button>
                <span className="text-zinc-500">.{r.column}</span>
              </li>
            ))}
          </ul>
        </Section>
      )}

      {table && (
        <div className="p-3" data-testid="db-definition">
          <CodePreview codeRef={{ file: table.file, lines: table.lines }} onError={onError} />
        </div>
      )}
    </div>
  );
}

function FlowUse({ entry, tableRef, onOpen, onNote, onError }: { entry: FlowEntry; tableRef: TableRef; onOpen: () => void; onNote: (n: string) => void; onError: (m: string) => void }) {
  const refs: CodeRef[] = tableRef.code ?? [];
  const [active, setActive] = useState(0);
  const shown = refs[active];
  const checkOf = (i: number): RefCheck | undefined => entry.check.refs.find((r) => r.table === tableRef.name && r.index === i);
  return (
    <div data-testid={`db-flow-${entry.flow.id}`}>
      <button className="mb-1 text-left text-sm font-medium text-blue-700 hover:underline" onClick={onOpen} title="Open the flow on this table">
        {entry.flow.title}
      </button>
      <CommitInput multiline value={tableRef.note ?? ''} onCommit={onNote} placeholder="What this flow does to the table…" testId={`db-note-${entry.flow.id}`} />
      {refs.length > 0 && (
        <ul className="mt-1.5 space-y-0.5">
          {refs.map((r, i) => {
            const status = checkOf(i)?.status;
            return (
              <li key={i}>
                <button
                  className={`flex w-full items-center gap-1.5 rounded border px-2 py-0.5 text-left font-mono text-xs ${i === active ? 'border-blue-300 bg-blue-50' : 'border-transparent hover:bg-zinc-50'}`}
                  onClick={() => setActive(i === active ? -1 : i)}
                >
                  <span className="min-w-0 flex-1 truncate">
                    {r.file}:{r.lines.join('-')}
                  </span>
                  {status && status !== 'ok' && <span className={`rounded px-1 text-[10px] font-semibold ${STATUS_CHIP[status]}`}>{status}</span>}
                </button>
              </li>
            );
          })}
        </ul>
      )}
      {shown && (
        <div className="mt-1.5">
          <CodePreview codeRef={shown} onError={onError} maxHeight={220} />
        </div>
      )}
    </div>
  );
}
