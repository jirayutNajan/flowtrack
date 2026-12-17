import { describe, expect, it } from 'vitest';
import { autoSides, detourPath, normalizeLayout } from '../ui/src/layout.js';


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

  it('detours straight arrows through the dragged point', () => {
    expect(detourPath({ x: 0, y: 0, side: 'bottom' }, { x: 0, y: 100, side: 'top' }, 0, 30)).toBeNull();
    const d = detourPath({ x: 0, y: 0, side: 'bottom' }, { x: 0, y: 100, side: 'top' }, 60, 0)!;
    expect([d.labelX, d.labelY]).toEqual([60, 50]);
    expect(d.path.startsWith('M 0 0')).toBe(true);
    expect(d.path.endsWith('L 0 100')).toBe(true);
    expect(detourPath({ x: 0, y: 0, side: 'right' }, { x: 200, y: 0, side: 'left' }, 0, -40)!.labelY).toBe(-40);
    expect(detourPath({ x: 0, y: 0, side: 'bottom' }, { x: 200, y: 0, side: 'left' }, 10, 10)).toBeNull();
  });

  it('normalizes layout like the server stores it', () => {
    expect(normalizeLayout({ nodes: { a: { x: 1.6, y: 2 } }, edges: { 'a->b': { dx: 0.2 }, 'b->c': { from: 'top', dy: 10.4 } } })).toEqual({
      nodes: { a: { x: 2, y: 2 } },
      edges: { 'b->c': { from: 'top', dy: 10 } },
    });
  });
});
