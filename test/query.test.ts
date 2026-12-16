import { describe, expect, it } from 'vitest';
import { FlowSchema, type Flow } from '../src/core/schema.js';
import { allTables, flowsByFile, flowsByTable, impactOfFlow, uniqueId } from '../src/core/query.js';

const flows: Flow[] = [
  FlowSchema.parse({ id: 'create-project', title: 'Create project', affects: { tables: ['project', 'receipt_book'], flows: ['issue-receipt'] } }),
  FlowSchema.parse({
    id: 'issue-receipt',
    title: 'Issue receipt',
    affects: { tables: ['Project', 'receipt'] },
    nodes: [{ id: 'check', label: 'Check', code: [{ file: 'src/receipt/issue.ts', lines: [1, 5] }] }],
  }),
  FlowSchema.parse({ id: 'login', title: 'Login', affects: { tables: ['user'] } }),
];

describe('query', () => {
  it('lists tables case-insensitively', () => {
    expect(allTables(flows).find((t) => t.table === 'project')?.flows).toEqual(['create-project', 'issue-receipt']);
  });
  it('finds flows by table', () => {
    expect(flowsByTable(flows, 'PROJECT').map((f) => f.id)).toEqual(['create-project', 'issue-receipt']);
  });
  it('computes flow impact', () => {
    const i = impactOfFlow(flows, 'issue-receipt')!;
    expect(i.declaredBy).toEqual(['create-project']);
    expect(i.sharedTables).toEqual([{ flow: 'create-project', tables: ['project'] }]);
    expect(impactOfFlow(flows, 'nope')).toBeNull();
  });
  it('finds flows by file or folder', () => {
    expect(flowsByFile(flows, 'src/receipt/issue.ts')).toHaveLength(1);
    expect(flowsByFile(flows, './src/receipt/')).toHaveLength(1);
    expect(flowsByFile(flows, 'src/rec')).toHaveLength(0);
  });
  it('makes unique ids', () => {
    expect(uniqueId('flow', ['flow', 'flow-2'])).toBe('flow-3');
  });
});
