import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { FlowtrackError, findRoot } from '../src/core/store.js';
import { tmpRepo } from './helpers.js';

describe('Store', () => {
  it('init creates config and folders, findRoot walks up', () => {
    const s = tmpRepo({ 'src/a/b.ts': 'x' });
    expect(existsSync(join(s.dir, 'config.yaml'))).toBe(true);
    expect(s.loadConfig().name).toBe('test');
    expect(findRoot(join(s.root, 'src', 'a'))).toBe(s.root);
  });

  it('saves readable YAML and loads it back', () => {
    const s = tmpRepo();
    s.saveFlow({
      id: 'issue-receipt',
      title: 'Issue receipt',
      affects: { tables: ['receipt'], flows: [] },
      nodes: [
        { id: 'start', kind: 'start', label: 'Click issue' },
        { id: 'check', label: 'Check expired', code: [{ file: 'src/x.ts', lines: [1, 3] }] },
      ],
      edges: [{ from: 'start', to: 'check' }],
    });
    const text = readFileSync(s.flowPath('issue-receipt'), 'utf8');
    expect(text).toContain('tables: [ receipt ]');
    expect(text).toContain('lines: [ 1, 3 ]');
    expect(text).toContain('{ from: start, to: check }');
    expect(text).not.toContain('note:');
    const f = s.loadFlow('issue-receipt');
    expect(f.nodes[1]!.code![0]!.lines).toEqual([1, 3]);
  });

  it('reports invalid files without throwing', () => {
    const s = tmpRepo();
    writeFileSync(join(s.flowsDir, 'bad.yaml'), 'id: bad\n');
    writeFileSync(join(s.flowsDir, 'wrong-name.yaml'), 'id: other\ntitle: X\n');
    writeFileSync(join(s.flowsDir, 'broken.yaml'), 'id: [\n');
    const { flows, errors } = s.loadFlows();
    expect(flows).toEqual([]);
    expect(errors.map((e) => e.file).sort()).toEqual([
      '.flowtrack/flows/bad.yaml',
      '.flowtrack/flows/broken.yaml',
      '.flowtrack/flows/wrong-name.yaml',
    ]);
  });

  it('rejects invalid saves', () => {
    const s = tmpRepo();
    expect(() => s.saveFlow({ id: 'x', title: '' })).toThrow(FlowtrackError);
  });

  it('renames a flow and rewrites references', () => {
    const s = tmpRepo();
    s.saveFlow({ id: 'a', title: 'A' });
    s.saveFlow({ id: 'b', title: 'B', affects: { tables: [], flows: ['a'] } });
    s.saveLayout('a', { nodes: { n: { x: 1, y: 2 } } });
    s.renameFlow('a', 'a2');
    expect(s.hasFlow('a')).toBe(false);
    expect(s.loadFlow('b').affects.flows).toEqual(['a2']);
    expect(s.loadLayout('a2').nodes.n).toEqual({ x: 1, y: 2 });
  });

  it('confines paths to the repo', () => {
    const s = tmpRepo();
    expect(() => s.resolveInRepo('../etc/passwd')).toThrow(FlowtrackError);
    expect(s.toRepoPath(join(s.root, 'src', 'x.ts'))).toBe('src/x.ts');
  });
});
