import { describe, expect, it } from 'vitest';
import { FlowSchema, formatIssues, slugify } from '../src/core/schema.js';

describe('FlowSchema', () => {
  it('applies defaults', () => {
    const f = FlowSchema.parse({ id: 'a', title: 'A' });
    expect(f.nodes).toEqual([]);
    expect(f.affects).toEqual({ tables: [], flows: [] });
  });

  it('defaults node kind to step', () => {
    const f = FlowSchema.parse({ id: 'a', title: 'A', nodes: [{ id: 'x', label: 'X' }] });
    expect(f.nodes[0]!.kind).toBe('step');
  });

  it('rejects duplicate node ids, bad edges, bad parents, self-affects', () => {
    const r = FlowSchema.safeParse({
      id: 'a',
      title: 'A',
      affects: { flows: ['a'] },
      nodes: [
        { id: 'x', label: 'X' },
        { id: 'x', label: 'X2' },
        { id: 'y', label: 'Y', parent: 'x' },
      ],
      edges: [{ from: 'x', to: 'nope' }],
    });
    expect(r.success).toBe(false);
    const msgs = formatIssues(r.error!).join('\n');
    expect(msgs).toContain('duplicate node id');
    expect(msgs).toContain('must be an existing group');
    expect(msgs).toContain('edge to "nope"');
    expect(msgs).toContain('cannot list itself');
  });

  it('folds the note of a sticky note into its text', () => {
    const f = FlowSchema.parse({ id: 'a', title: 'A', nodes: [{ id: 'n', kind: 'note', label: 'One', note: 'Two\nThree' }, { id: 's', label: 'S', note: 'kept' }] });
    expect(f.nodes[0]).toMatchObject({ label: 'One\nTwo\nThree', note: undefined });
    expect(f.nodes[1]).toMatchObject({ label: 'S', note: 'kept' });
  });

  it('rejects bad ids and reversed line ranges', () => {
    expect(FlowSchema.safeParse({ id: 'Bad Id', title: 'A' }).success).toBe(false);
    const r = FlowSchema.safeParse({ id: 'a', title: 'A', nodes: [{ id: 'n', code: [{ file: 'f', lines: [5, 2] }] }] });
    expect(r.success).toBe(false);
  });
});

describe('slugify', () => {
  it('makes kebab ids and falls back for non-latin', () => {
    expect(slugify('Create Project Flow')).toBe('create-project-flow');
    expect(slugify('ออกใบเสร็จ')).toBe('flow');
  });
});
