import { useEffect, useMemo, useRef, useState } from 'react';
import type { AppState } from '../api';
import type { TableInfo } from '../db';
import type { Selection } from './FlowCanvas';
import { HelpTip, Icon } from './ui';

interface Props {
  state: AppState;
  /** Table picked elsewhere (e.g. clicked in the Flow view). */
  table: string;
  onTable: (t: string) => void;
  /** Every known table (schema files + flows), for the text search. */
  tables: TableInfo[];
  /** Show a table in the right panel. */
  onShowTable: (t: string) => void;
  onOpen: (flowId: string, sel?: Selection) => void;
}

const norm = (s: string) => s.trim().toLowerCase();

interface Hit {
  flowId: string;
  flowTitle: string;
  what: string;
  text: string;
  sel?: Selection;
}

/** The "Find" view: search text across flows, and see which flows use each table. */
export function FindView({ state, table, tables, onTable, onShowTable, onOpen }: Props) {
  const [q, setQ] = useState('');
  const tableRow = useRef<HTMLLIElement>(null);

  useEffect(() => {
    tableRow.current?.scrollIntoView({ block: 'nearest' });
  }, [table]);

  const hits = useMemo((): Hit[] => {
    const k = norm(q);
    if (!k) return [];
    const out: Hit[] = [];
    for (const { flow } of state.flows) {
      const base = { flowId: flow.id, flowTitle: flow.title };
      if (norm(flow.title).includes(k) || norm(flow.description ?? '').includes(k)) out.push({ ...base, what: 'flow', text: flow.description || flow.title });
      for (const n of flow.nodes) {
        if (norm(n.label).includes(k) || norm(n.note ?? '').includes(k) || n.code?.some((c) => norm(c.file).includes(k)))
          out.push({ ...base, what: n.kind, text: n.label || n.id, sel: { type: 'node', id: n.id } });
      }
      for (const t of flow.affects.tables) {
        if (norm(t.name).includes(k) || norm(t.note ?? '').includes(k)) out.push({ ...base, what: 'table', text: t.name, sel: { type: 'table', name: t.name } });
      }
    }
    return out.slice(0, 300);
  }, [q, state.flows]);

  const tableHits = useMemo(() => {
    const k = norm(q);
    return k ? tables.filter((t) => norm(t.name).includes(k) || norm(t.table?.model ?? '').includes(k)).slice(0, 50) : [];
  }, [q, tables]);

  const grouped = useMemo(() => {
    const m = new Map<string, Hit[]>();
    for (const h of hits) m.set(h.flowId, [...(m.get(h.flowId) ?? []), h]);
    return [...m.values()];
  }, [hits]);

  return (
    <div className="flex h-full flex-col" data-testid="find-view">
      <div className="px-4 py-2">
        <h3 className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-zinc-500">Find</h3>
        <div className="relative">
          <Icon name="search" className="pointer-events-none absolute left-2 top-1.5 h-4 w-4 text-zinc-400" />
          <input
            className="w-full rounded border border-zinc-300 bg-white py-1 pl-7 pr-2 text-sm outline-none focus:border-blue-500"
            placeholder="Search flows, blocks, notes, files"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            data-testid="find-search"
          />
        </div>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto">
        {q.trim() && (
          <div className="border-b border-zinc-200 pb-2" data-testid="search-results">
            {!hits.length && !tableHits.length && <p className="px-4 text-xs text-zinc-500">No results.</p>}
            {tableHits.length > 0 && (
              <div className="mb-1" data-testid="search-tables">
                <div className="px-4 py-0.5 text-xs font-semibold text-zinc-700">Database tables</div>
                {tableHits.map((t) => (
                  <button key={t.name} className="flex w-full items-center gap-1.5 py-0.5 pl-7 pr-3 text-left hover:bg-zinc-200/60" onClick={() => onShowTable(t.name)}>
                    <Icon name="table" className="h-3.5 w-3.5 shrink-0 text-zinc-500" />
                    <span className="truncate font-mono text-xs text-zinc-800">{t.name}</span>
                  </button>
                ))}
              </div>
            )}
            {grouped.map((g) => (
              <div key={g[0]!.flowId} className="mb-1">
                <div className="truncate px-4 py-0.5 text-xs font-semibold text-zinc-700">{g[0]!.flowTitle}</div>
                {g.map((h, i) => (
                  <button key={i} className="flex w-full items-baseline gap-2 py-0.5 pl-7 pr-3 text-left text-xs hover:bg-zinc-200/60" onClick={() => onOpen(h.flowId, h.sel)}>
                    <span className="shrink-0 text-[10px] uppercase text-zinc-400">{h.what}</span>
                    <span className="truncate text-zinc-800">{h.text}</span>
                  </button>
                ))}
              </div>
            ))}
          </div>
        )}

        <div className="px-4 pb-1 pt-3">
          <h3 className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-zinc-500">
            Flows by table <HelpTip text="Every table listed under Affected Database Tables in any flow. Pick one to see its columns, the flows that might affect it and their notes in the right panel." />
          </h3>
        </div>
        {!state.tables.length && <p className="px-4 text-xs text-zinc-500">No tables listed in any flow yet.</p>}
        <ul data-testid="find-by-table">
          {state.tables.map((t) => {
            const open = norm(t.table) === norm(table);
            return (
              <li key={t.table} ref={open ? tableRow : undefined}>
                <button
                  className={`flex w-full items-center gap-1.5 px-4 py-1 text-left text-[13px] ${open ? 'bg-blue-100' : 'hover:bg-zinc-200/60'}`}
                  onClick={() => {
                    onTable(open ? '' : t.table);
                    if (!open) onShowTable(t.table);
                  }}
                  data-testid={`find-table-${t.table}`}
                >
                  <Icon name="chevron" className={`h-3.5 w-3.5 shrink-0 text-zinc-500 ${open ? 'rotate-90' : ''}`} />
                  <Icon name="table" className="h-4 w-4 shrink-0 text-zinc-500" />
                  <span className="flex-1 truncate font-mono text-xs">{t.table}</span>
                  <span className="rounded-full bg-zinc-200 px-1.5 text-[10px] text-zinc-600">{t.flows.length}</span>
                </button>
                {open && (
                  <ul className="pb-1" data-testid="find-results">
                    {t.flows.map((id) => {
                      const e = state.flows.find((f) => f.flow.id === id);
                      const ref = e?.flow.affects.tables.find((x) => norm(x.name) === norm(t.table));
                      return (
                        <li key={id}>
                          <button
                            className="block w-full py-1 pl-10 pr-3 text-left hover:bg-zinc-200/60"
                            onClick={() => onOpen(id, ref ? { type: 'table', name: ref.name } : undefined)}
                            title="Open the flow and show its note for this table"
                          >
                            <span className="text-sm text-blue-700">{e?.flow.title ?? id}</span>
                            {(ref?.code?.length ?? 0) > 0 && <span className="ml-1.5 font-mono text-[10px] text-zinc-500">{'</>'} {ref!.code!.length}</span>}
                            {ref?.note && <span className="line-clamp-2 block text-[11px] text-zinc-500">{ref.note}</span>}
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </li>
            );
          })}
        </ul>
      </div>
    </div>
  );
}
