import type { Flow } from './schema.js';

const norm = (s: string) => s.trim().toLowerCase();

export interface TableUsage {
  table: string;
  flows: string[];
}

/** Every table mentioned in any flow's `affects.tables`, with the flows that list it. */
export function allTables(flows: Flow[]): TableUsage[] {
  const map = new Map<string, { table: string; flows: Set<string> }>();
  for (const f of flows) {
    for (const { name: t } of f.affects.tables) {
      const k = norm(t);
      const entry = map.get(k) ?? { table: t, flows: new Set<string>() };
      entry.flows.add(f.id);
      map.set(k, entry);
    }
  }
  return [...map.values()]
    .map((e) => ({ table: e.table, flows: [...e.flows].sort() }))
    .sort((a, b) => a.table.localeCompare(b.table));
}

/** Flows that list `table` (case-insensitive) in `affects.tables`. */
export function flowsByTable(flows: Flow[], table: string): Flow[] {
  const k = norm(table);
  return flows.filter((f) => f.affects.tables.some((t) => norm(t.name) === k));
}

export interface FlowImpact {
  flow: string;
  /** Flows this flow declares it might affect (`affects.flows`). */
  declared: string[];
  /** Flows that list this flow in their own `affects.flows` (changing them may affect this one). */
  declaredBy: string[];
  /** Flows sharing at least one table, with the shared tables. */
  sharedTables: { flow: string; tables: string[] }[];
}

export function impactOfFlow(flows: Flow[], flowId: string): FlowImpact | null {
  const me = flows.find((f) => f.id === flowId);
  if (!me) return null;
  const mine = new Set(me.affects.tables.map((t) => norm(t.name)));
  const sharedTables = flows
    .filter((f) => f.id !== flowId)
    .map((f) => ({ flow: f.id, tables: f.affects.tables.map((t) => t.name).filter((t) => mine.has(norm(t))) }))
    .filter((s) => s.tables.length > 0);
  return {
    flow: flowId,
    declared: [...me.affects.flows],
    declaredBy: flows.filter((f) => f.affects.flows.includes(flowId)).map((f) => f.id),
    sharedTables,
  };
}

export interface FileHit {
  flow: string;
  /** Block id, or "" when the link belongs to a table (see `table`). */
  node: string;
  table?: string;
  label: string;
  file: string;
  lines: [number, number];
}

/** Code links pointing into `file` (repo-relative). A folder path matches every file under it. */
export function flowsByFile(flows: Flow[], file: string): FileHit[] {
  const target = file.replace(/\\/g, '/').replace(/^\.\//, '').replace(/\/$/, '');
  const hits: FileHit[] = [];
  const matches = (file: string) => {
    const p = file.replace(/\\/g, '/').replace(/^\.\//, '');
    return p === target || p.startsWith(target + '/') || target === '' ? p : null;
  };
  for (const f of flows) {
    for (const n of f.nodes) {
      for (const c of n.code ?? []) {
        const p = matches(c.file);
        if (p) hits.push({ flow: f.id, node: n.id, label: n.label, file: p, lines: c.lines });
      }
    }
    for (const t of f.affects.tables) {
      for (const c of t.code ?? []) {
        const p = matches(c.file);
        if (p) hits.push({ flow: f.id, node: '', table: t.name, label: `table ${t.name}`, file: p, lines: c.lines });
      }
    }
  }
  return hits;
}

/** Unique, non-clashing flow id from a title. */
export function uniqueId(base: string, taken: Iterable<string>): string {
  const set = new Set(taken);
  if (!set.has(base)) return base;
  for (let i = 2; ; i++) if (!set.has(`${base}-${i}`)) return `${base}-${i}`;
}
