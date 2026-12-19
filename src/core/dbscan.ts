import { readFileSync, statSync } from 'node:fs';
import { maybeSchemaFile, parseSchema, type DbSchema, type SourceFile } from './dbschema.js';
import type { Store } from './store.js';

const MAX_SIZE = 2_000_000;
const cache = new Map<string, { mtime: number; size: number; text: string | null }>();
/** Only files that mention one of these are worth keeping in memory. */
const HINT = /\bmodel\s+\w+|\btable\b|Table\s*\(|@Entity|__tablename__|\bmodels\.|create_table|Schema::/i;

function read(abs: string): string | null {
  const st = statSync(abs);
  const hit = cache.get(abs);
  if (hit && hit.mtime === st.mtimeMs && hit.size === st.size) return hit.text;
  const raw = st.size <= MAX_SIZE ? readFileSync(abs, 'utf8') : null;
  const text = raw !== null && HINT.test(raw) ? raw : null;
  cache.set(abs, { mtime: st.mtimeMs, size: st.size, text });
  return text;
}

/** Find schema files in the repo (or only in config.yaml's `schema:` paths) and read their tables. */
export function scanSchema(store: Store): DbSchema {
  const only = store.loadConfig().schema?.map((p) => p.replace(/\\/g, '/').replace(/^\.\//, '').replace(/\/+$/, ''));
  const wanted = (f: string) => !only || only.some((p) => p === '' || p === '.' || f === p || f.startsWith(`${p}/`));
  const files: SourceFile[] = [];
  for (const file of store.listRepoFiles()) {
    if (!wanted(file) || !(maybeSchemaFile(file) || only?.includes(file))) continue;
    try {
      const text = read(store.resolveInRepo(file));
      if (text) files.push({ file, text });
    } catch {
      /* deleted or unreadable meanwhile */
    }
  }
  return parseSchema(files);
}
