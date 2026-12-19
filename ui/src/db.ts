// Tables from the repo's schema files joined with the tables flows list by hand.
import type { AppState, DbSchema, DbTable, FlowEntry, TableRef } from './api';

export interface TableInfo {
  name: string;
  /** From a schema file; undefined when only flows mention it. */
  table?: DbTable;
  flows: { entry: FlowEntry; ref: TableRef }[];
}

const key = (s: string) =>
  s
    .trim()
    .toLowerCase()
    .replace(/^(public|dbo)\./, '');

/** Every known table. A flow may list one by its table name or by its model/class name. */
export function listTables(state: Pick<AppState, 'flows'>, schema: DbSchema): TableInfo[] {
  const byKey = new Map<string, TableInfo>();
  const infos: TableInfo[] = schema.tables.map((table) => ({ name: table.name, table, flows: [] }));
  for (const i of infos) if (i.table!.model) byKey.set(key(i.table!.model), i);
  for (const i of infos) byKey.set(key(i.name), i);
  for (const entry of state.flows) {
    for (const ref of entry.flow.affects.tables) {
      let info = byKey.get(key(ref.name));
      if (!info) {
        info = { name: ref.name, flows: [] };
        byKey.set(key(ref.name), info);
        infos.push(info);
      }
      info.flows.push({ entry, ref });
    }
  }
  return infos.sort((a, b) => a.name.localeCompare(b.name));
}

export function findTable(tables: TableInfo[], name: string): TableInfo | undefined {
  const k = key(name);
  return tables.find((t) => key(t.name) === k) ?? tables.find((t) => t.table?.model && key(t.table.model) === k) ?? tables.find((t) => t.flows.some((f) => key(f.ref.name) === k));
}

/** Columns in other tables that point at this one. */
export function referencedBy(tables: TableInfo[], name: string): { table: string; column: string }[] {
  const k = key(name);
  return tables.flatMap((t) => (t.table?.columns ?? []).filter((c) => c.references && key(c.references.table) === k).map((c) => ({ table: t.name, column: c.name })));
}

export const FORMAT_LABEL: Record<DbTable['format'], string> = {
  prisma: 'Prisma',
  drizzle: 'Drizzle',
  typeorm: 'TypeORM',
  django: 'Django',
  sqlalchemy: 'SQLAlchemy',
  rails: 'Rails',
  laravel: 'Laravel',
  dbml: 'DBML',
  sql: 'SQL',
};
