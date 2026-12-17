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

  it('keeps flows in folders: create, move, rename folder, delete folder moves flows up', () => {
    const s = tmpRepo();
    s.saveFlow({ id: 'a', title: 'A' });
    s.createFolder('admin');
    expect(s.loadFlows().folders).toEqual(['admin']);
    s.moveFlow('a', 'admin/books');
    let loaded = s.loadFlows();
    expect(loaded.folderOf.a).toBe('admin/books');
    expect(loaded.folders).toEqual(['admin', 'admin/books']);
    expect(existsSync(join(s.flowsDir, 'admin', 'books', 'a.yaml'))).toBe(true);

    // Saving keeps the file where it is; new flows can be created in a folder.
    s.saveFlow({ ...s.loadFlow('a'), title: 'A2' });
    s.saveFlow({ id: 'b', title: 'B' }, 'admin');
    loaded = s.loadFlows();
    expect(loaded.folderOf).toEqual({ a: 'admin/books', b: 'admin' });

    s.renameFolder('admin', 'back office');
    expect(s.loadFlows().folderOf).toEqual({ a: 'back office/books', b: 'back office' });

    s.deleteFolder('back office');
    loaded = s.loadFlows();
    expect(loaded.folderOf).toEqual({ a: 'books', b: '' });
    expect(loaded.flows.map((f) => f.title).sort()).toEqual(['A2', 'B']);

    s.renameFlow('a', 'a2');
    expect(s.loadFlows().folderOf.a2).toBe('books');
    expect(() => s.createFolder('../x')).toThrow(FlowtrackError);
    expect(() => s.moveFlow('a2', '.hidden')).toThrow(FlowtrackError);
  });

  it('reports the same flow id in two folders', () => {
    const s = tmpRepo();
    s.saveFlow({ id: 'a', title: 'A' });
    s.createFolder('x');
    writeFileSync(join(s.flowsDir, 'x', 'a.yaml'), 'id: a\ntitle: Other A\n');
    const { flows, errors } = s.loadFlows();
    expect(flows).toHaveLength(1);
    expect(errors[0]!.messages[0]).toContain('already used');
  });

  it('writes tables as plain names unless they have a note or code', () => {
    const s = tmpRepo();
    s.saveFlow({
      id: 't',
      title: 'T',
      affects: { tables: ['project', { name: 'receipt_book', note: 'locks the row', code: [{ file: 'src/x.ts', lines: [2, 4] }] }] },
    });
    const text = readFileSync(s.flowPath('t'), 'utf8');
    expect(text).toContain('- project');
    expect(text).toContain('name: receipt_book');
    expect(text).toContain('note: locks the row');
    expect(text).toContain('lines: [ 2, 4 ]');
    expect(s.loadFlow('t').affects.tables).toEqual([
      { name: 'project' },
      { name: 'receipt_book', note: 'locks the row', code: [{ file: 'src/x.ts', lines: [2, 4] }] },
    ]);
    // Only names → compact inline list.
    s.saveFlow({ id: 'u', title: 'U', affects: { tables: ['a', 'b'] } });
    expect(readFileSync(s.flowPath('u'), 'utf8')).toContain('tables: [ a, b ]');
  });

  it('saves arrow layout (sides + bend) and drops empty entries', () => {
    const s = tmpRepo();
    s.saveFlow({ id: 'a', title: 'A' });
    s.saveLayout('a', { nodes: { n: { x: 1.4, y: 2 } }, edges: { 'n->m': { from: 'right', to: 'left', dx: 10.6 }, 'x->y': {} } });
    expect(s.loadLayout('a')).toEqual({ nodes: { n: { x: 1, y: 2 } }, edges: { 'n->m': { from: 'right', to: 'left', dx: 11 } } });
  });

  it('updates config keeping comments, lists repo files', () => {
    const s = tmpRepo({ 'src/a.ts': 'x', 'node_modules/p/i.js': 'x', 'README.md': 'x' });
    s.saveConfig({ editor: 'cursor' });
    expect(s.loadConfig().editor).toBe('cursor');
    expect(readFileSync(join(s.dir, 'config.yaml'), 'utf8')).toContain('# editor for');
    expect(s.listRepoFiles()).toEqual(['README.md', 'src/a.ts']);
  });

  it('confines paths to the repo', () => {
    const s = tmpRepo();
    expect(() => s.resolveInRepo('../etc/passwd')).toThrow(FlowtrackError);
    expect(s.toRepoPath(join(s.root, 'src', 'x.ts'))).toBe('src/x.ts');
  });
});
