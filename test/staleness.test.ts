import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { checkFlow, fillHashes, relinkFlow } from '../src/core/staleness.js';
import type { Flow } from '../src/core/schema.js';
import { tmpRepo } from './helpers.js';

const CODE = ['// header', 'export function issue() {', '  return 1;', '}', ''].join('\n');

function setup() {
  const s = tmpRepo({ 'src/a.ts': CODE });
  const flow: Flow = fillHashes(s, {
    id: 'f',
    title: 'F',
    affects: { tables: [], flows: [] },
    nodes: [{ id: 'n', kind: 'step', label: 'N', code: [{ file: 'src/a.ts', lines: [2, 4], symbol: 'issue' }] }],
    edges: [],
  });
  return { s, flow };
}

describe('staleness', () => {
  it('ok when unchanged; trailing whitespace ignored', () => {
    const { s, flow } = setup();
    expect(flow.nodes[0]!.code![0]!.hash).toMatch(/^[0-9a-f]{12}$/);
    writeFileSync(join(s.root, 'src/a.ts'), CODE.replace('{', '{   '));
    expect(checkFlow(s, flow).refs[0]!.status).toBe('ok');
  });

  it('moved when the block shifts, and relink fixes it', () => {
    const { s, flow } = setup();
    writeFileSync(join(s.root, 'src/a.ts'), '// new\n// lines\n' + CODE);
    const c = checkFlow(s, flow);
    expect(c.refs[0]!.status).toBe('moved');
    expect(c.refs[0]!.newLines).toEqual([4, 6]);
    expect(c.outdated).toBe(1);
    const { flow: fixed, changes } = relinkFlow(s, flow);
    expect(changes).toHaveLength(1);
    expect(checkFlow(s, fixed).outdated).toBe(0);
  });

  it('changed when content differs (symbol located)', () => {
    const { s, flow } = setup();
    writeFileSync(join(s.root, 'src/a.ts'), CODE.replace('return 1', 'return 2'));
    const r = checkFlow(s, flow).refs[0]!;
    expect(r.status).toBe('changed');
    expect(r.newLines).toEqual([2, 4]);
    expect(relinkFlow(s, flow).changes).toHaveLength(0);
  });

  it('missing when file is gone; unhashed when no hash', () => {
    const { s, flow } = setup();
    const gone: Flow = { ...flow, nodes: [{ ...flow.nodes[0]!, code: [{ file: 'src/nope.ts', lines: [1, 1], hash: 'abc' }] }] };
    expect(checkFlow(s, gone).refs[0]!.status).toBe('missing');
    const unhashed: Flow = { ...flow, nodes: [{ ...flow.nodes[0]!, code: [{ file: 'src/a.ts', lines: [1, 1] }] }] };
    const c = checkFlow(s, unhashed);
    expect(c.refs[0]!.status).toBe('unhashed');
    expect(c.outdated).toBe(0);
    expect(checkFlow(s, relinkFlow(s, unhashed).flow).refs[0]!.status).toBe('ok');
  });
});
