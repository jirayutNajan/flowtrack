import { useState } from 'react';
import type { AppState, Flow, FlowEntry } from '../api';
import type { Selection } from './FlowCanvas';
import { CommitInput, ContextMenu, Icon, Section, type MenuItem } from './ui';

interface Props {
  state: AppState;
  entry: FlowEntry;
  selection: Selection;
  updateFlow: (fn: (f: Flow) => Flow) => void;
  onOpenFlow: (flowId: string) => void;
  onSelect: (s: Selection) => void;
  onFindTable: (table: string) => void;
  /** Flow actions (rename id, move, delete) — same as the Flows view's right-click menu. */
  flowMenu: (flowId: string) => (MenuItem | 'sep')[];
}

const norm = (s: string) => s.trim().toLowerCase();

/** The "Flow" view of the side bar: what the open flow is, and what it might affect. */
export function FlowDetails({ state, entry, selection, updateFlow, onOpenFlow, onSelect, onFindTable, flowMenu }: Props) {
  const { flow } = entry;
  const titleOf = (id: string) => state.flows.find((f) => f.flow.id === id)?.flow.title ?? id;
  const [newTable, setNewTable] = useState('');
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);

  const addTable = () => {
    const t = newTable.trim();
    if (!t) return;
    if (!flow.affects.tables.some((x) => norm(x.name) === norm(t)))
      updateFlow((f) => ({ ...f, affects: { ...f.affects, tables: [...f.affects.tables, { name: t }] } }));
    setNewTable('');
  };

  const otherFlows = state.flows.map((e) => e.flow).filter((f) => f.id !== flow.id && !flow.affects.flows.includes(f.id));
  const mine = new Set(flow.affects.tables.map((t) => norm(t.name)));
  const related = state.flows
    .map((e) => e.flow)
    .filter((f) => f.id !== flow.id)
    .map((f) => ({ flow: f, shared: f.affects.tables.map((t) => t.name).filter((t) => mine.has(norm(t))) }))
    .filter((r) => r.shared.length);
  const listedBy = state.flows.map((e) => e.flow).filter((f) => f.affects.flows.includes(flow.id));
  const tableSelected = (name: string) => selection?.type === 'table' && norm(selection.name) === norm(name);

  return (
    <div data-testid="sidebar">
      <Section
        title="Flow"
        right={
          <button
            className="rounded p-0.5 text-zinc-500 hover:bg-zinc-200 hover:text-zinc-800"
            title="Flow actions (rename id, move, delete)"
            onClick={(e) => setMenu({ x: e.clientX, y: e.clientY })}
            data-testid="flow-actions"
          >
            <Icon name="more" className="h-4 w-4" />
          </button>
        }
      >
        <CommitInput value={flow.title} onCommit={(title) => title.trim() && updateFlow((f) => ({ ...f, title: title.trim() }))} className="font-semibold" testId="flow-title" />
        <div className="mt-2">
          <CommitInput multiline rows={2} value={flow.description ?? ''} onCommit={(d) => updateFlow((f) => ({ ...f, description: d || undefined }))} placeholder="What is this flow about?" />
        </div>
        <div className="mt-1 truncate font-mono text-[10px] text-zinc-400" title="File in your repo">
          .flowtrack/flows/{entry.folder ? `${entry.folder}/` : ''}
          {flow.id}.yaml
        </div>
      </Section>
      {menu && <ContextMenu x={menu.x} y={menu.y} items={flowMenu(flow.id)} onClose={() => setMenu(null)} />}

      <Section
        title="Affected Database Tables"
        testId="affected-tables"
        help="Tables that might be affected if this flow changes. Click a table to see every flow that uses it; use ✎ to add a note and code links (query, migration…)."
      >
        <ul className="space-y-1">
          {flow.affects.tables.map((t) => (
            <li
              key={t.name}
              className={`group rounded border px-2 py-1 ${tableSelected(t.name) ? 'border-blue-400 bg-blue-50' : 'border-zinc-200 bg-white'}`}
              data-testid={`table-${t.name}`}
            >
              <div className="flex items-center gap-1.5">
                <button className="min-w-0 truncate text-left font-mono text-xs text-zinc-800 hover:text-blue-700 hover:underline" onClick={() => onFindTable(t.name)} title="Find every flow that uses this table">
                  {t.name}
                </button>
                {(t.code?.length ?? 0) > 0 && (
                  <span className="rounded bg-zinc-900/5 px-1 font-mono text-[10px] text-zinc-500" title={`${t.code!.length} code link(s)`}>
                    {'</>'} {t.code!.length}
                  </span>
                )}
                <span className="flex-1" />
                <button
                  className={`rounded p-0.5 text-zinc-400 hover:bg-zinc-100 hover:text-blue-700 ${tableSelected(t.name) ? 'text-blue-700' : ''}`}
                  title="Note and code links for this table"
                  onClick={() => onSelect({ type: 'table', name: t.name })}
                  data-testid="edit-table"
                >
                  <Icon name="edit" className="h-3.5 w-3.5" />
                </button>
                <button
                  className="px-0.5 text-zinc-400 hover:text-red-600"
                  onClick={() => updateFlow((f) => ({ ...f, affects: { ...f.affects, tables: f.affects.tables.filter((x) => x.name !== t.name) } }))}
                  title="Remove"
                  aria-label="Remove"
                >
                  ×
                </button>
              </div>
              {t.note && (
                <button className="line-clamp-2 w-full text-left text-[11px] text-zinc-500" onClick={() => onSelect({ type: 'table', name: t.name })} title={t.note}>
                  {t.note}
                </button>
              )}
            </li>
          ))}
        </ul>
        <form
          className="mt-2"
          onSubmit={(e) => {
            e.preventDefault();
            addTable();
          }}
        >
          <input
            list="all-tables"
            className="w-full rounded border border-zinc-300 bg-white px-2 py-1 text-xs outline-none focus:border-blue-500"
            placeholder="+ add table (Enter)"
            value={newTable}
            onChange={(e) => setNewTable(e.target.value)}
            data-testid="add-table"
          />
          <datalist id="all-tables">
            {state.tables.map((t) => (
              <option key={t.table} value={t.table} />
            ))}
          </datalist>
        </form>
      </Section>

      <Section title="Affected Flows" testId="affected-flows" help="Other flows that might be affected if this flow changes. Picked by hand.">
        <ul className="space-y-1">
          {flow.affects.flows.map((id) => (
            <li key={id} className="flex items-center justify-between rounded border border-zinc-200 bg-white px-2 py-1 text-sm">
              <button className="truncate text-left hover:underline" onClick={() => onOpenFlow(id)}>
                {titleOf(id)}
              </button>
              <button
                className="text-zinc-400 hover:text-red-600"
                onClick={() => updateFlow((f) => ({ ...f, affects: { ...f.affects, flows: f.affects.flows.filter((x) => x !== id) } }))}
                aria-label="Remove"
              >
                ×
              </button>
            </li>
          ))}
        </ul>
        {otherFlows.length > 0 && (
          <select
            className="mt-2 w-full rounded border border-zinc-300 bg-white px-2 py-1 text-xs"
            value=""
            onChange={(e) => e.target.value && updateFlow((f) => ({ ...f, affects: { ...f.affects, flows: [...f.affects.flows, e.target.value] } }))}
            data-testid="add-affected-flow"
          >
            <option value="">+ add flow…</option>
            {otherFlows.map((f) => (
              <option key={f.id} value={f.id}>
                {f.title}
              </option>
            ))}
          </select>
        )}
      </Section>

      {(related.length > 0 || listedBy.length > 0) && (
        <Section title="Related" testId="related" help="Found automatically: flows that list this one as affected, and flows sharing a table with it.">
          {listedBy.length > 0 && (
            <div className="mb-2 text-xs">
              <div className="mb-1 text-zinc-500">Lists this flow as affected:</div>
              {listedBy.map((f) => (
                <button key={f.id} className="mr-1 text-blue-700 hover:underline" onClick={() => onOpenFlow(f.id)}>
                  {f.title}
                </button>
              ))}
            </div>
          )}
          {related.map((r) => (
            <div key={r.flow.id} className="text-xs">
              <button className="text-blue-700 hover:underline" onClick={() => onOpenFlow(r.flow.id)}>
                {r.flow.title}
              </button>{' '}
              <span className="text-zinc-500">shares {r.shared.join(', ')}</span>
            </div>
          ))}
        </Section>
      )}
    </div>
  );
}
