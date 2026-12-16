import { useState } from 'react';
import type { AppState, Flow, FlowEntry } from '../api';
import { Button, Chip, CommitInput, Section } from './ui';

interface Props {
  state: AppState;
  entry: FlowEntry;
  updateFlow: (fn: (f: Flow) => Flow) => void;
  onNavigate: (flowId: string) => void;
  onDelete: () => void;
  onRename: (newId: string) => void;
}

const norm = (s: string) => s.trim().toLowerCase();

export function Sidebar({ state, entry, updateFlow, onNavigate, onDelete, onRename }: Props) {
  const { flow } = entry;
  const titleOf = (id: string) => state.flows.find((f) => f.flow.id === id)?.flow.title ?? id;
  const [newTable, setNewTable] = useState('');
  const [findTable, setFindTable] = useState('');

  const addTable = () => {
    const t = newTable.trim();
    if (!t) return;
    if (!flow.affects.tables.some((x) => norm(x) === norm(t))) updateFlow((f) => ({ ...f, affects: { ...f.affects, tables: [...f.affects.tables, t] } }));
    setNewTable('');
  };

  const otherFlows = state.flows.map((e) => e.flow).filter((f) => f.id !== flow.id && !flow.affects.flows.includes(f.id));
  const mine = new Set(flow.affects.tables.map(norm));
  const related = state.flows
    .map((e) => e.flow)
    .filter((f) => f.id !== flow.id)
    .map((f) => ({ flow: f, shared: f.affects.tables.filter((t) => mine.has(norm(t))) }))
    .filter((r) => r.shared.length);
  const listedBy = state.flows.map((e) => e.flow).filter((f) => f.affects.flows.includes(flow.id));
  const found = findTable ? state.tables.find((t) => norm(t.table) === norm(findTable)) : undefined;

  return (
    <aside className="flex h-full w-[280px] shrink-0 flex-col overflow-y-auto border-r border-zinc-200 bg-zinc-50" data-testid="sidebar">
      <Section title="Flow">
        <CommitInput value={flow.title} onCommit={(title) => title.trim() && updateFlow((f) => ({ ...f, title: title.trim() }))} className="font-semibold" testId="flow-title" />
        <div className="mt-2">
          <CommitInput multiline rows={2} value={flow.description ?? ''} onCommit={(d) => updateFlow((f) => ({ ...f, description: d || undefined }))} placeholder="What is this flow about?" />
        </div>
      </Section>

      <Section title="Affected Database Tables" testId="affected-tables">
        <p className="mb-2 text-[11px] text-zinc-500">Tables that might be affected if this flow changes.</p>
        <div className="flex flex-wrap gap-1">
          {flow.affects.tables.map((t) => (
            <Chip
              key={t}
              active={norm(t) === norm(findTable)}
              onClick={() => setFindTable(t)}
              onRemove={() => updateFlow((f) => ({ ...f, affects: { ...f.affects, tables: f.affects.tables.filter((x) => x !== t) } }))}
            >
              {t}
            </Chip>
          ))}
        </div>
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

      <Section title="Affected Flows" testId="affected-flows">
        <p className="mb-2 text-[11px] text-zinc-500">Other flows that might be affected if this flow changes.</p>
        <ul className="space-y-1">
          {flow.affects.flows.map((id) => (
            <li key={id} className="flex items-center justify-between rounded border border-zinc-200 bg-white px-2 py-1 text-sm">
              <button className="truncate text-left hover:underline" onClick={() => onNavigate(id)}>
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
        <Section title="Related" testId="related">
          {listedBy.length > 0 && (
            <div className="mb-2 text-xs">
              <div className="mb-1 text-zinc-500">Lists this flow as affected:</div>
              {listedBy.map((f) => (
                <button key={f.id} className="mr-1 text-blue-700 hover:underline" onClick={() => onNavigate(f.id)}>
                  {f.title}
                </button>
              ))}
            </div>
          )}
          {related.map((r) => (
            <div key={r.flow.id} className="text-xs">
              <button className="text-blue-700 hover:underline" onClick={() => onNavigate(r.flow.id)}>
                {r.flow.title}
              </button>{' '}
              <span className="text-zinc-500">shares {r.shared.join(', ')}</span>
            </div>
          ))}
        </Section>
      )}

      <Section title="Find flows by table" testId="find-by-table">
        <select className="w-full rounded border border-zinc-300 bg-white px-2 py-1 text-xs" value={found?.table ?? ''} onChange={(e) => setFindTable(e.target.value)} data-testid="find-table">
          <option value="">Pick a table…</option>
          {state.tables.map((t) => (
            <option key={t.table} value={t.table}>
              {t.table} ({t.flows.length})
            </option>
          ))}
        </select>
        {found && (
          <ul className="mt-2 space-y-0.5" data-testid="find-results">
            {found.flows.map((id) => (
              <li key={id}>
                <button className={`text-sm hover:underline ${id === flow.id ? 'font-semibold' : 'text-blue-700'}`} onClick={() => onNavigate(id)}>
                  {titleOf(id)}
                </button>
              </li>
            ))}
          </ul>
        )}
      </Section>

      <Section title="Settings">
        <label className="block text-xs text-zinc-500">
          Flow id (file name)
          <CommitInput value={flow.id} onCommit={(v) => v.trim() && v.trim() !== flow.id && onRename(v.trim())} className="font-mono text-xs" />
        </label>
        <div className="mt-3">
          <Button variant="danger" onClick={onDelete} testId="delete-flow">
            Delete flow
          </Button>
        </div>
      </Section>
    </aside>
  );
}
