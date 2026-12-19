import { describe, expect, it } from 'vitest';
import { parseSchema } from '../src/core/dbschema.js';
import { findTable, listTables, referencedBy } from '../ui/src/db.js';
import type { AppState } from '../src/server/app.js';

describe('tables joined with flows', () => {
  const schema = parseSchema([
    { file: 'a.prisma', text: 'model User {\n id Int @id\n @@map("users")\n}\nmodel Post {\n id Int @id\n userId Int\n user User @relation(fields: [userId], references: [id])\n}' },
  ]);
  const entry = (id: string, tables: string[]) => ({ flow: { id, title: id, affects: { tables: tables.map((name) => ({ name })), flows: [] } } });
  const state = { flows: [entry('f1', ['user', 'legacy']), entry('f2', ['public.users'])] } as unknown as AppState;

  it('matches table and model names, and keeps tables only flows know', () => {
    const list = listTables(state, schema);
    expect(list.map((t) => [t.name, !!t.table, t.flows.map((f) => f.entry.flow.id)])).toEqual([
      ['legacy', false, ['f1']],
      ['Post', true, []],
      ['users', true, ['f1', 'f2']],
    ]);
    expect(findTable(list, 'User')?.name).toBe('users');
    expect(findTable(list, 'nope')).toBeUndefined();
    expect(referencedBy(list, 'users')).toEqual([{ table: 'Post', column: 'userId' }]);
  });
});
