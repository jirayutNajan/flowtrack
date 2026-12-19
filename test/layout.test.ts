import { describe, expect, it } from 'vitest';
import { autoSides, computeLayout, normalizeLayout, reparentLayout } from '../ui/src/layout.js';
import { FlowSchema } from '../src/core/schema.js';


describe('arrow layout', () => {
  const box = (x: number, y: number) => ({ x, y, w: 100, h: 40 });
  it('picks sides by where the target is', () => {
    expect(autoSides(box(0, 0), box(0, 100))).toEqual(['bottom', 'top']);
    expect(autoSides(box(0, 0), box(200, 0))).toEqual(['right', 'left']);
    expect(autoSides(box(200, 0), box(0, 0))).toEqual(['left', 'right']);
    // Loop back up to a block in the same column → around the right side.
    expect(autoSides(box(0, 200), box(0, 0))).toEqual(['right', 'right']);
    expect(autoSides(box(300, 200), box(0, 0))).toEqual(['left', 'bottom']);
  });

  it('normalizes layout like the server stores it', () => {
    expect(normalizeLayout({ nodes: { a: { x: 1.6, y: 2 } }, edges: { 'a->b': { dx: 0.2 }, 'b->c': { from: 'top', dy: 10.4 }, 'c->d': { route: { from: 'bottom', to: 'top', at: [10.6] } } } })).toEqual({
      nodes: { a: { x: 2, y: 2 } },
      edges: { 'b->c': { from: 'top', dy: 10 }, 'c->d': { route: { from: 'bottom', to: 'top', at: [11] } } },
    });
  });
});

describe('changing a block\'s group from the form', () => {
  const flow = FlowSchema.parse({
    id: 'f',
    title: 'F',
    nodes: [
      { id: 'g', kind: 'group' },
      { id: 'a', label: 'A', parent: 'g' },
      { id: 'b', label: 'B' },
    ],
  });
  const layout = { nodes: { g: { x: 100, y: 50, width: 300, height: 200 }, a: { x: 20, y: 60 }, b: { x: 900, y: 900 } }, edges: {} };
  it('keeps its place when taken out of a group', () => {
    expect(reparentLayout(flow, layout, 'a', undefined).nodes.a).toEqual({ x: 120, y: 110 });
  });
  it('is placed inside the group when it was elsewhere', async () => {
    const next = reparentLayout(flow, layout, 'b', 'g');
    expect(next.nodes.b).toBeUndefined();
    const moved = { ...flow, nodes: flow.nodes.map((n) => (n.id === 'b' ? { ...n, parent: 'g' } : n)) };
    const boxes = await computeLayout(moved, next);
    expect(boxes.b!.y).toBeLessThan(400);
  });
});
