import { describe, expect, it } from 'vitest';
import { alignEnds, autoBends, bendsOf, dragSegment, fitBends, grabSegment, midpoint, pathPoints, segmentsOf, shiftRoute, simplifyBends, snapEnd, toRoute, type End } from '../ui/src/arrows.js';

const end = (x: number, y: number, side: End['side']): End => ({ x, y, side });
const pts = (s: End, t: End, bends: number[]) => pathPoints(s, t, bends).map((p) => [p.x, p.y]);
/** Every piece of the path is horizontal or vertical. */
const orthogonal = (s: End, t: End, bends: number[]) => {
  const p = pathPoints(s, t, bends);
  return p.slice(1).every((q, i) => q.x === p[i]!.x || q.y === p[i]!.y);
};
/** Grab segment `index` and move it to `to`. */
const drag = (s: End, t: End, bends: number[], index: number, to: number) => dragSegment(s, t, grabSegment(s, t, bends, index), to);

describe('arrow paths', () => {
  const s = end(0, 0, 'bottom');
  const t = end(100, 200, 'top');

  it('automatic paths turn halfway, take one corner, or go around', () => {
    expect(pts(s, t, autoBends(s, t))).toEqual([[0, 0], [0, 100], [100, 100], [100, 200]]);
    expect(autoBends(s, end(100, 200, 'left'))).toEqual([]);
    expect(autoBends(end(0, 200, 'right'), end(0, 0, 'right'))).toEqual([24]);
    for (const a of ['top', 'right', 'bottom', 'left'] as const)
      for (const b of ['top', 'right', 'bottom', 'left'] as const)
        for (const [x, y] of [[100, 200], [-100, -200], [5, 10], [0, 0]] as const) {
          const [p, q] = [end(0, 0, a), end(x, y, b)];
          expect(orthogonal(p, q, autoBends(p, q))).toBe(true);
          // An automatic path is always acceptable as a starting point for a drag.
          const bends = autoBends(p, q);
          if (bends.length) expect(fitBends(p, q, bends)).toEqual(bends);
        }
  });

  it('a middle segment moves, its neighbours stretch', () => {
    expect(segmentsOf(s, t, [100]).map((g) => g.moves)).toEqual(['x', 'y', 'x']);
    expect(pts(s, t, drag(s, t, [100], 1, 60))).toEqual([[0, 0], [0, 60], [100, 60], [100, 200]]);
    // It cannot be pushed into the blocks.
    expect(drag(s, t, [100], 1, -50)).toEqual([14]);
    expect(drag(s, t, [100], 1, 500)).toEqual([186]);
  });

  it('a segment attached to a block leaves a stub there', () => {
    expect(pts(s, t, drag(s, t, [100], 0, -40))).toEqual([[0, 0], [0, 24], [-40, 24], [-40, 100], [100, 100], [100, 200]]);
    expect(pts(s, t, drag(s, t, [100], 2, 160))).toEqual([[0, 0], [0, 100], [160, 100], [160, 176], [100, 176], [100, 200]]);
    const l = end(100, 200, 'left');
    expect(pts(s, l, drag(s, l, [], 0, -40))).toEqual([[0, 0], [0, 24], [-40, 24], [-40, 200], [100, 200]]);
    expect(pts(s, l, drag(s, l, [], 1, 150))).toEqual([[0, 0], [0, 150], [76, 150], [76, 200], [100, 200]]);
  });

  it('a straight arrow can be pulled sideways and snaps back', () => {
    const b = end(0, 90, 'top');
    expect(segmentsOf(s, b, [45])).toHaveLength(1);
    expect(pts(s, b, drag(s, b, [45], 0, 70))).toEqual([[0, 0], [0, 24], [70, 24], [70, 66], [0, 66], [0, 90]]);
    const back = drag(s, b, [45], 0, 4);
    expect(toRoute(s, b, back)).toBeUndefined();
  });

  it('merges segments dragged in line with each other', () => {
    expect(simplifyBends(s, t, [24, 0, 100])).toEqual([100]);
    expect(toRoute(s, t, [60])).toEqual({ from: 'bottom', to: 'top', at: [60] });
  });

  it('keeps a dragged path while it fits, else falls back to automatic', () => {
    const l = { route: { from: 'bottom' as const, to: 'top' as const, at: [60] } };
    expect(bendsOf(s, t, l)).toEqual([60]);
    // The source moved down past the bend: it stays attached from the right side.
    expect(bendsOf(end(0, 80, 'bottom'), t, l)).toEqual([94]);
    // Other sides now, or no room left.
    expect(bendsOf(s, end(100, 200, 'left'), l)).toEqual([]);
    expect(bendsOf(end(0, 180, 'bottom'), t, l)).toEqual([190]);
    expect(bendsOf(end(0, 195, 'bottom'), t, l)).toEqual(autoBends(end(0, 195, 'bottom'), t));
    // Layout files from before routes existed.
    expect(bendsOf(s, t, { dy: -30 })).toEqual([70]);
    expect(bendsOf(s, t, { dx: 60 })).toEqual([24, 110, 176]);
  });

  it('draws an almost straight arrow straight', () => {
    const [a, b] = alignEnds(s, end(1.5, 90, 'top'));
    expect([a.x, b.x]).toEqual([0.75, 0.75]);
    expect(segmentsOf(a, b, autoBends(a, b))).toHaveLength(1);
    expect(alignEnds(s, end(9, 90, 'top'))[1].x).toBe(9);
    expect(alignEnds(s, end(1, 90, 'left'))[1].x).toBe(1);
    // Same for a small step inside a path shaped by hand.
    expect(simplifyBends(s, t, [24, 2, 100])).toEqual([100]);
  });

  it('a dragged block snaps when its arrow is almost straight', () => {
    const near = end(5, 90, 'top');
    expect(snapEnd(s, near, undefined, 'target', 8)).toEqual({ axis: 'x', delta: -5 });
    expect(snapEnd(s, near, undefined, 'source', 8)).toEqual({ axis: 'x', delta: 5 });
    expect(snapEnd(s, end(20, 90, 'top'), undefined, 'target', 8)).toBeNull();
    expect(snapEnd(end(0, 0, 'right'), end(200, -6, 'left'), undefined, 'target', 8)).toEqual({ axis: 'y', delta: 6 });
    // U-turns and corners have nothing to line up.
    expect(snapEnd(end(0, 0, 'right'), end(0, 5, 'right'), undefined, 'target', 8)).toBeNull();
    expect(snapEnd(s, end(5, 90, 'left'), undefined, 'target', 8)).toBeNull();
    // A path shaped by hand: the block lines up with the part next to it.
    const l = { route: { from: 'bottom' as const, to: 'top' as const, at: [40, 95, 160] } };
    expect(snapEnd(s, t, l, 'target', 8)).toEqual({ axis: 'x', delta: -5 });
    expect(snapEnd(s, t, l, 'source', 8)).toBeNull();
  });

  it('moves with its group, and labels sit halfway', () => {
    expect(shiftRoute({ from: 'bottom', to: 'top', at: [24, 110, 176] }, 10, 5).at).toEqual([29, 120, 181]);
    expect(shiftRoute({ from: 'right', to: 'top', at: [24, 110] }, 10, 5).at).toEqual([34, 115]);
    expect(midpoint(segmentsOf(s, t, [100]))).toMatchObject({ x: 50, y: 100 });
  });
});
