import { createHash } from 'node:crypto';
import { existsSync, readFileSync, statSync } from 'node:fs';
import type { CodeRef, Flow } from './schema.js';
import type { Store } from './store.js';

export type RefStatus = 'ok' | 'moved' | 'changed' | 'missing' | 'unhashed';
export const OUTDATED: ReadonlySet<RefStatus> = new Set(['moved', 'changed', 'missing']);

export interface RefCheck {
  /** Block that owns the link, or "" for a link on an affected table (see `table`). */
  nodeId: string;
  /** Set when the link belongs to `affects.tables[].code`. */
  table?: string;
  index: number;
  ref: CodeRef;
  status: RefStatus;
  /** For `moved`: where the same code is now. For `changed` with a symbol: where the symbol is now. */
  newLines?: [number, number];
  message: string;
}

export interface FlowCheck {
  flowId: string;
  refs: RefCheck[];
  outdated: number;
}

export function splitLines(text: string): string[] {
  return text.replace(/\r\n?/g, '\n').split('\n');
}

/** Hash of lines [start, end] (1-based, inclusive), ignoring trailing whitespace. */
export function hashLines(lines: string[], start: number, end: number): string | null {
  if (start < 1 || end > lines.length || end < start) return null;
  const chunk = lines
    .slice(start - 1, end)
    .map((l) => l.trimEnd())
    .join('\n');
  return createHash('sha1').update(chunk).digest('hex').slice(0, 12);
}

const fileCache = new Map<string, { mtime: number; lines: string[] }>();

function readLines(abs: string): string[] | null {
  if (!existsSync(abs)) return null;
  const st = statSync(abs);
  if (!st.isFile()) return null;
  const hit = fileCache.get(abs);
  if (hit && hit.mtime === st.mtimeMs) return hit.lines;
  const lines = splitLines(readFileSync(abs, 'utf8'));
  fileCache.set(abs, { mtime: st.mtimeMs, lines });
  return lines;
}

/** Hash the current content of a ref's lines; null if the file/lines don't exist. */
export function hashRef(store: Store, ref: Pick<CodeRef, 'file' | 'lines'>): string | null {
  const lines = readLines(store.resolveInRepo(ref.file));
  return lines ? hashLines(lines, ref.lines[0], ref.lines[1]) : null;
}

export function checkRef(store: Store, ref: CodeRef): Omit<RefCheck, 'nodeId' | 'index' | 'ref'> {
  let abs: string;
  try {
    abs = store.resolveInRepo(ref.file);
  } catch {
    return { status: 'missing', message: 'path is outside the repo' };
  }
  const lines = readLines(abs);
  if (!lines) return { status: 'missing', message: `file ${ref.file} not found` };
  const [start, end] = ref.lines;
  if (!ref.hash) return { status: 'unhashed', message: 'no hash recorded yet (run relink)' };
  if (hashLines(lines, start, end) === ref.hash) return { status: 'ok', message: 'up to date' };

  // Look for the same block elsewhere; pick the match nearest to the old position.
  const len = end - start + 1;
  let best: number | null = null;
  for (let s = 1; s + len - 1 <= lines.length; s++) {
    if (hashLines(lines, s, s + len - 1) === ref.hash && (best === null || Math.abs(s - start) < Math.abs(best - start))) best = s;
  }
  if (best !== null) {
    return { status: 'moved', newLines: [best, best + len - 1], message: `same code now at lines ${best}-${best + len - 1}` };
  }

  if (ref.symbol) {
    const re = new RegExp(`\\b${ref.symbol.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`);
    const at = lines.findIndex((l) => re.test(l));
    if (at >= 0) {
      const s = at + 1;
      const e = Math.min(lines.length, s + len - 1);
      return { status: 'changed', newLines: [s, e], message: `code changed; symbol "${ref.symbol}" found at line ${s}` };
    }
    return { status: 'changed', message: `code changed; symbol "${ref.symbol}" not found` };
  }
  return { status: 'changed', message: end > lines.length ? `file now has only ${lines.length} lines` : 'code at these lines changed' };
}

export function checkFlow(store: Store, flow: Flow): FlowCheck {
  const refs: RefCheck[] = [];
  for (const node of flow.nodes) {
    (node.code ?? []).forEach((ref, index) => {
      refs.push({ nodeId: node.id, index, ref, ...checkRef(store, ref) });
    });
  }
  for (const t of flow.affects.tables) {
    (t.code ?? []).forEach((ref, index) => {
      refs.push({ nodeId: '', table: t.name, index, ref, ...checkRef(store, ref) });
    });
  }
  return { flowId: flow.id, refs, outdated: refs.filter((r) => OUTDATED.has(r.status)).length };
}

/**
 * Accept `moved` refs (new lines + same hash) and add hashes to `unhashed` refs.
 * Returns the updated flow and a list of what changed. Does not touch `changed`/`missing`.
 */
export function relinkFlow(store: Store, flow: Flow): { flow: Flow; changes: string[] } {
  const changes: string[] = [];
  const relink = (owner: string, code: CodeRef[]) =>
    code.map((ref) => {
      const res = checkRef(store, ref);
      if (res.status === 'moved' && res.newLines) {
        changes.push(`${owner}: ${ref.file} ${ref.lines.join('-')} → ${res.newLines.join('-')}`);
        return { ...ref, lines: res.newLines };
      }
      if (res.status === 'unhashed') {
        const hash = hashRef(store, ref);
        if (hash) {
          changes.push(`${owner}: ${ref.file} ${ref.lines.join('-')} hashed`);
          return { ...ref, hash };
        }
      }
      return ref;
    });
  const nodes = flow.nodes.map((node) => (node.code?.length ? { ...node, code: relink(node.id, node.code) } : node));
  const tables = flow.affects.tables.map((t) => (t.code?.length ? { ...t, code: relink(`table ${t.name}`, t.code) } : t));
  return { flow: { ...flow, nodes, affects: { ...flow.affects, tables } }, changes };
}

/** Fill in hashes for refs that have none (e.g. attached from the UI). */
export function fillHashes(store: Store, flow: Flow): Flow {
  const fill = (code: CodeRef[]) =>
    code.map((c) => {
      if (c.hash) return c;
      try {
        return { ...c, hash: hashRef(store, c) ?? undefined };
      } catch {
        return c;
      }
    });
  return {
    ...flow,
    nodes: flow.nodes.map((n) => (n.code?.some((c) => !c.hash) ? { ...n, code: fill(n.code) } : n)),
    affects: { ...flow.affects, tables: flow.affects.tables.map((t) => (t.code?.some((c) => !c.hash) ? { ...t, code: fill(t.code) } : t)) },
  };
}

/** Every code link in a flow (blocks and affected tables). */
export function allRefs(flow: Flow): CodeRef[] {
  return [...flow.nodes.flatMap((n) => n.code ?? []), ...flow.affects.tables.flatMap((t) => t.code ?? [])];
}
