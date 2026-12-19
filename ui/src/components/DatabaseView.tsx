import { useEffect, useMemo, useRef, useState } from 'react';
import type { DbColumn, DbSchema } from '../api';
import { FORMAT_LABEL, type TableInfo } from '../db';
import { HelpTip, Icon } from './ui';

interface Props {
  tables: TableInfo[];
  schema: DbSchema;
  loading: boolean;
  /** Table shown in the right panel. */
  selected: string | null;
  onSelect: (table: string) => void;
  onRefresh: () => void;
  onOpenFile: (file: string) => void;
}

const norm = (s: string) => s.trim().toLowerCase();

/** PK / FK marker of a column. */
export function KeyTag({ c }: { c: DbColumn }) {
  if (!c.pk && !c.references) return null;
  return <span className={`shrink-0 rounded px-1 text-[9px] font-bold ${c.pk ? 'bg-amber-100 text-amber-800' : 'bg-sky-100 text-sky-800'}`}>{c.pk ? 'PK' : 'FK'}</span>;
}

/** The "Database" view: every table found in the repo's schema files, plus tables only flows mention. */
export function DatabaseView({ tables, schema, loading, selected, onSelect, onRefresh, onOpenFile }: Props) {
  const [q, setQ] = useState('');
  const [open, setOpen] = useState<Set<string>>(new Set());
  const selectedRow = useRef<HTMLLIElement>(null);
  useEffect(() => {
    // Braces matter: newer browsers return a promise here, which React would take for a cleanup function.
    selectedRow.current?.scrollIntoView({ block: 'nearest' });
  }, [selected]);

  const k = norm(q);
  const shown = useMemo(
    () => (k ? tables.filter((t) => norm(t.name).includes(k) || norm(t.table?.model ?? '').includes(k) || t.table?.columns.some((c) => norm(c.name).includes(k))) : tables),
    [tables, k],
  );
  const imported = shown.filter((t) => t.table);
  const manual = shown.filter((t) => !t.table);
  const toggle = (name: string) =>
    setOpen((cur) => {
      const next = new Set(cur);
      if (!next.delete(name)) next.add(name);
      return next;
    });

  const row = (t: TableInfo) => {
    const on = selected !== null && norm(selected) === norm(t.name);
    const cols = t.table?.columns ?? [];
    const expanded = open.has(t.name) && cols.length > 0;
    return (
      <li key={t.name} ref={on ? selectedRow : undefined}>
        <div className={`flex items-center pl-2 pr-4 text-[13px] ${on ? 'bg-blue-100' : 'hover:bg-zinc-200/60'}`}>
          <button
            className={`grid h-6 w-6 shrink-0 place-items-center text-zinc-500 ${cols.length ? '' : 'invisible'}`}
            onClick={() => toggle(t.name)}
            aria-label={expanded ? 'Hide columns' : 'Show columns'}
            data-testid={`db-expand-${t.name}`}
          >
            <Icon name="chevron" className={`h-3.5 w-3.5 ${expanded ? 'rotate-90' : ''}`} />
          </button>
          <button className="flex min-w-0 flex-1 items-center gap-1.5 py-1 text-left" onClick={() => onSelect(t.name)} data-testid={`db-table-${t.name}`}>
            <Icon name="table" className="h-4 w-4 shrink-0 text-zinc-500" />
            <span className="min-w-0 flex-1 truncate font-mono text-xs">{t.name}</span>
            {t.flows.length > 0 && (
              <span className="rounded-full bg-zinc-200 px-1.5 text-[10px] text-zinc-600" title={`${t.flows.length} flow(s) list this table`}>
                {t.flows.length}
              </span>
            )}
          </button>
        </div>
        {expanded && (
          <ul className="pb-1 pl-10 pr-4" data-testid={`db-columns-${t.name}`}>
            {cols.map((c) => (
              <li key={c.name} className={`flex items-center gap-1.5 py-px font-mono text-[11px] ${k && norm(c.name).includes(k) ? 'bg-yellow-100' : ''}`}>
                <span className="truncate text-zinc-800">{c.name}</span>
                <KeyTag c={c} />
                <span className="ml-auto max-w-[45%] shrink-0 truncate text-zinc-400">{c.type}</span>
              </li>
            ))}
          </ul>
        )}
      </li>
    );
  };

  return (
    <div className="flex h-full flex-col" data-testid="database-view">
      <div className="px-4 py-2">
        <div className="mb-2 flex items-center justify-between">
          <h3 className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-zinc-500">
            Database
            <HelpTip text={`Tables are read automatically from the schema files in your repo: ${Object.values(FORMAT_LABEL).join(', ')}. Nothing is copied, so they always match the code. To read only some files, list them under "schema:" in .flowtrack/config.yaml.`} />
          </h3>
          <button className="rounded p-0.5 text-zinc-500 hover:bg-zinc-200 hover:text-zinc-800" title="Look for schema files again" aria-label="Refresh tables" onClick={onRefresh} data-testid="db-refresh">
            <Icon name="refresh" className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />
          </button>
        </div>
        <div className="relative">
          <Icon name="search" className="pointer-events-none absolute left-2 top-1.5 h-4 w-4 text-zinc-400" />
          <input
            className="w-full rounded border border-zinc-300 bg-white py-1 pl-7 pr-2 text-sm outline-none focus:border-blue-500"
            placeholder="Search tables and columns"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            data-testid="db-search"
          />
        </div>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto pb-3">
        {!schema.tables.length && !loading && (
          <p className="px-4 pb-2 text-xs text-zinc-500" data-testid="db-empty">
            No schema files found in this repo. Supported: {Object.values(FORMAT_LABEL).join(', ')}.
          </p>
        )}
        {k && !shown.length && <p className="px-4 text-xs text-zinc-500">No results.</p>}
        <ul data-testid="db-tables">{imported.map(row)}</ul>
        {manual.length > 0 && (
          <>
            <h3 className="flex items-center gap-1.5 px-4 pb-1 pt-3 text-[11px] font-semibold uppercase tracking-wider text-zinc-500">
              Only in flows <HelpTip text="Tables a flow lists by hand that are not in any schema file — perhaps renamed, dropped, or in another database." />
            </h3>
            <ul data-testid="db-manual">{manual.map(row)}</ul>
          </>
        )}
        {schema.sources.length > 0 && (
          <div className="px-4 pt-4" data-testid="db-sources">
            <h3 className="mb-1 text-[11px] font-semibold uppercase tracking-wider text-zinc-500">Imported from</h3>
            <ul className="space-y-0.5">
              {schema.sources.map((s) => (
                <li key={s.file} className="flex items-center gap-1.5 text-[11px]">
                  <span className="shrink-0 rounded bg-zinc-200 px-1 text-[10px] text-zinc-600">{FORMAT_LABEL[s.format]}</span>
                  <button className="min-w-0 flex-1 truncate text-left font-mono text-zinc-600 hover:text-blue-700 hover:underline" onClick={() => onOpenFile(s.file)} title={`Open ${s.file} in your editor`}>
                    {s.file}
                  </button>
                  <span className="text-zinc-400">{s.tables}</span>
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>
    </div>
  );
}
