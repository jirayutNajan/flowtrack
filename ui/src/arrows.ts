// Arrow geometry: orthogonal paths whose every segment can be dragged (like dbdiagram). Pure functions.
//
// A path is a list of alternating horizontal/vertical segments. The first one leaves the source in the
// direction of its side, the last one enters the target; each segment in between ("bend") is fully
// described by one number: y for a horizontal one, x for a vertical one.
import type { EdgeLayout, EdgeRoute, Side } from './api';

export interface Pt {
  x: number;
  y: number;
}
export interface End extends Pt {
  side: Side;
}
type Axis = 'x' | 'y';

/** Straight bit an automatic arrow keeps before it turns next to a block. */
const STUB = 24;
/** Shortest straight bit next to a block (leaves room for the arrow head). */
const MIN_STUB = 14;
/** Blocks facing each other this close still get a simple bend between them. */
const MIN_ROOM = 12;
/** Sideways steps smaller than this are noise (rounded positions, odd block widths), never drawn. */
const JOG = 4;

const vertical = (s: Side) => s === 'top' || s === 'bottom';
/** Axis a segment leaving this side runs along. */
const along = (s: Side): Axis => (vertical(s) ? 'y' : 'x');
const dir = (s: Side) => (s === 'bottom' || s === 'right' ? 1 : -1);
const other = (a: Axis): Axis => (a === 'x' ? 'y' : 'x');

/** Path used until the user drags a segment. */
export function autoBends(s: End, t: End): number[] {
  const a = along(s.side);
  const b = along(t.side);
  const sd = dir(s.side);
  const td = dir(t.side);
  const sOut = s[a] + sd * STUB;
  const tOut = t[b] + td * STUB;
  if (a !== b) {
    // One corner, if that leaves and enters the blocks from the right direction; else go around.
    return sd * (t[a] - s[a]) >= MIN_STUB && td * (s[b] - t[b]) >= MIN_STUB ? [] : [sOut, tOut];
  }
  if (sd === td) return [sd > 0 ? Math.max(sOut, tOut) : Math.min(sOut, tOut)];
  if (sd * (t[a] - s[a]) >= MIN_ROOM) return [(s[a] + t[a]) / 2];
  const c = other(a);
  return [sOut, (s[c] + t[c]) / 2, tOut];
}

/** Keep a dragged path attached properly after its blocks moved; null when it no longer makes sense. */
export function fitBends(s: End, t: End, bends: number[]): number[] | null {
  const sameAxis = along(s.side) === along(t.side);
  if (!bends.length || bends.length % 2 !== (sameAxis ? 1 : 0)) return null;
  const out = [...bends];
  const sd = dir(s.side);
  const td = dir(t.side);
  // Between two close blocks a single bend may sit nearer to them.
  const room = sd * (t[along(s.side)] - s[along(s.side)]);
  const stub = sameAxis && sd !== td && bends.length === 1 && room >= MIN_ROOM ? Math.min(MIN_STUB, room / 2) : MIN_STUB;
  const sMin = s[along(s.side)] + sd * stub;
  const tMin = t[along(t.side)] + td * stub;
  const last = out.length - 1;
  if (sd * (out[0]! - sMin) < 0) out[0] = sMin;
  if (td * (out[last]! - tMin) < 0) out[last] = tMin;
  // A single bend has to satisfy both blocks.
  return sd * (out[0]! - sMin) < -1e-6 ? null : out;
}

/** Older layout files stored "middle dragged by dx/dy". */
function legacyBends(s: End, t: End, dx: number, dy: number): number[] | null {
  const a = along(s.side);
  if (a !== along(t.side)) return null;
  const c = other(a);
  const shift = { x: dx, y: dy };
  if (shift[c]) return [s[a] + dir(s.side) * STUB, (s[c] + t[c]) / 2 + shift[c], t[a] + dir(t.side) * STUB];
  return shift[a] ? [(s[a] + t[a]) / 2 + shift[a]] : null;
}

/** The bends to draw: the user's path while it fits the sides in use, else the automatic one. */
export function bendsOf(s: End, t: End, l: EdgeLayout = {}): number[] {
  const r = l.route;
  const own = r ? (r.from === s.side && r.to === t.side ? r.at : null) : l.dx || l.dy ? legacyBends(s, t, l.dx ?? 0, l.dy ?? 0) : null;
  return (own && fitBends(s, t, own)) ?? autoBends(s, t);
}

/** Coordinate of every segment, first and last included (those are fixed by the blocks). */
const coords = (s: End, t: End, bends: number[]) => [s[other(along(s.side))], ...bends, t[other(along(t.side))]];

/** Corner points of the path, ends included. */
export function pathPoints(s: End, t: End, bends: number[]): Pt[] {
  const c = coords(s, t, bends);
  const first = along(s.side);
  const pts: Pt[] = [{ x: s.x, y: s.y }];
  for (let i = 0; i < c.length - 1; i++) {
    // Segment i runs along `run`, so c[i] is its position on the other axis; c[i+1] is where it ends.
    const run = i % 2 === 0 ? first : other(first);
    pts.push(run === 'y' ? { x: c[i]!, y: c[i + 1]! } : { x: c[i + 1]!, y: c[i]! });
  }
  pts.push({ x: t.x, y: t.y });
  return pts;
}

const facing = (s: End, t: End) => along(s.side) === along(t.side) && dir(s.side) !== dir(t.side);

/** The ends to draw between: when two facing ends are almost in line, both meet halfway so the arrow is straight. */
export function alignEnds(s: End, t: End, eps = JOG): [End, End] {
  const c = other(along(s.side));
  if (!facing(s, t) || Math.abs(s[c] - t[c]) > eps) return [s, t];
  const mid = (s[c] + t[c]) / 2;
  return [{ ...s, [c]: mid }, { ...t, [c]: mid }];
}

/**
 * How far to nudge a block being dragged so this arrow loses a small step: the moving end lines up with
 * the other block, or with the nearest part of a path the user shaped. Null when nothing is near.
 */
export function snapEnd(s: End, t: End, l: EdgeLayout | undefined, moving: 'source' | 'target', max: number): { axis: Axis; delta: number } | null {
  const bends = bendsOf(s, t, l);
  const own = !!l?.route && l.route.from === s.side && l.route.to === t.side;
  // An automatic path with more bends goes around a block; its parts move along, so there's nothing to line up with.
  if (bends.length === 1 ? !facing(s, t) : !own || bends.length < 2) return null;
  const c = coords(s, t, bends);
  const e = moving === 'source' ? s : t;
  const axis = other(along(e.side));
  const delta = (moving === 'source' ? c[2]! : c[c.length - 3]!) - e[axis];
  if (Math.abs(delta) > max) return null;
  const at = { ...e, [axis]: e[axis] + delta };
  const [s2, t2] = moving === 'source' ? [at, t] : [s, at];
  return isStraight(s2, t2, bends) || simplifyBends(s2, t2, bends).length < bends.length ? { axis, delta } : null;
}

/** Drop jogs shorter than `eps`, so nearly-aligned segments become one. */
export function simplifyBends(s: End, t: End, bends: number[], eps = JOG): number[] {
  const out = [...bends];
  for (let i = 0; i < out.length; ) {
    const c = coords(s, t, out);
    // out[i] is segment i+1; its length is the distance between its neighbours.
    if (Math.abs(c[i]! - c[i + 2]!) >= eps) i++;
    else if (i > 0) {
      out.splice(i - 1, 2);
      i = Math.max(0, i - 2);
    } else if (i + 1 < out.length) out.splice(i, 2);
    else i++;
  }
  if (out.length === bends.length) return out;
  // Keep the jogs when removing them would pull the arrow through a block.
  const fitted = fitBends(s, t, out);
  const ok = out.length ? fitted?.every((v, i) => v === out[i]) : !autoBends(s, t).length;
  return ok ? out : [...bends];
}

export interface Segment {
  /** Index into `pathPoints`: the segment goes from points[index] to points[index + 1]. */
  index: number;
  a: Pt;
  b: Pt;
  /** Axis it can be dragged along. */
  moves: Axis;
}

/** The segments a user sees and can grab. A perfectly straight arrow has just one. */
export function segmentsOf(s: End, t: End, bends: number[]): Segment[] {
  const pts = pathPoints(s, t, bends);
  const first = along(s.side);
  if (isStraight(s, t, bends)) return [{ index: 0, a: pts[0]!, b: pts[pts.length - 1]!, moves: other(first) }];
  return pts
    .slice(0, -1)
    .map((a, i): Segment => ({ index: i, a, b: pts[i + 1]!, moves: i % 2 === 0 ? other(first) : first }))
    .filter((g) => Math.hypot(g.a.x - g.b.x, g.a.y - g.b.y) > 0.5);
}

function isStraight(s: End, t: End, bends: number[]) {
  const c = other(along(s.side));
  return bends.length === 1 && facing(s, t) && Math.abs(s[c] - t[c]) <= 0.5;
}

export interface SegmentDrag {
  bends: number[];
  /** Which entry of `bends` follows the cursor. */
  i: number;
}

/**
 * Start dragging a segment. One in the middle simply moves; one attached to a block (or a straight
 * arrow) first gets a short stub at the block, so the block end stays where it is.
 */
export function grabSegment(s: End, t: End, bends: number[], index: number): SegmentDrag {
  const a = along(s.side);
  const c = other(a);
  const len = Math.abs(t[a] - s[a]);
  const sOut = s[a] + dir(s.side) * STUB;
  const b = along(t.side);
  const tOut = t[b] + dir(t.side) * STUB;
  if (isStraight(s, t, bends)) {
    const stub = Math.min(STUB, len / 3);
    return { bends: [s[a] + dir(s.side) * stub, s[c], t[a] + dir(t.side) * stub], i: 1 };
  }
  if (index === 0) {
    // Don't put the new corner past the next one.
    const next = bends.length ? bends[0]! : t[a];
    const stub = dir(s.side) * (next - sOut) > 0 ? sOut : (s[a] + next) / 2;
    return { bends: [stub, s[c], ...bends], i: 1 };
  }
  if (index === bends.length + 1) {
    const prev = bends.length ? bends[bends.length - 1]! : s[b];
    const stub = dir(t.side) * (prev - tOut) > 0 ? tOut : (t[b] + prev) / 2;
    return { bends: [...bends, t[other(b)], stub], i: bends.length };
  }
  return { bends: [...bends], i: index - 1 };
}

/** Move the grabbed segment to `to`, snapping in line with the segments around it. */
export function dragSegment(s: End, t: End, drag: SegmentDrag, to: number, snap = 6): number[] {
  const c = coords(s, t, drag.bends);
  const k = drag.i + 1;
  let v = to;
  let best = snap;
  for (const near of [c[k - 2], c[k + 2]]) {
    if (near !== undefined && Math.abs(near - to) < best) {
      best = Math.abs(near - to);
      v = near;
    }
  }
  const next = drag.bends.map((b, i) => (i === drag.i ? v : b));
  return fitBends(s, t, next) ?? drag.bends;
}

/** What to store after a drag: undefined when the arrow is back on its automatic path. */
export function toRoute(s: End, t: End, bends: number[]): EdgeRoute | undefined {
  const at = simplifyBends(s, t, bends);
  const auto = autoBends(s, t);
  if (!at.length || isStraight(s, t, at) || (at.length === auto.length && at.every((v, i) => Math.abs(v - auto[i]!) < 1))) return undefined;
  return { from: s.side, to: t.side, at };
}

/** Move a whole path along with its blocks (both ends inside a group that is being dragged). */
export function shiftRoute(r: EdgeRoute, dx: number, dy: number): EdgeRoute {
  const first = along(r.from);
  // Entry 0 is the second segment: it sits at a coordinate on the axis the arrow leaves along.
  return { ...r, at: r.at.map((v, i) => v + ((i % 2 === 0 ? first : other(first)) === 'x' ? dx : dy)) };
}

/** Point halfway along the path (for the label) and the segment it lies on. */
export function midpoint(segments: Segment[]): { x: number; y: number; segment: Segment } {
  const len = (g: Segment) => Math.hypot(g.b.x - g.a.x, g.b.y - g.a.y);
  let left = segments.reduce((n, g) => n + len(g), 0) / 2;
  for (const g of segments) {
    const l = len(g);
    if (left <= l && l > 0) return { x: g.a.x + ((g.b.x - g.a.x) * left) / l, y: g.a.y + ((g.b.y - g.a.y) * left) / l, segment: g };
    left -= l;
  }
  const g = segments[segments.length - 1]!;
  return { x: g.b.x, y: g.b.y, segment: g };
}

/** SVG path through the points with rounded corners. */
export function roundedPath(points: Pt[], radius = 8): string {
  const pts = points.filter((p, i) => i === 0 || Math.hypot(p.x - points[i - 1]!.x, p.y - points[i - 1]!.y) > 0.01);
  let d = `M ${pts[0]!.x} ${pts[0]!.y}`;
  for (let i = 1; i < pts.length - 1; i++) {
    const p = pts[i - 1]!;
    const c = pts[i]!;
    const n = pts[i + 1]!;
    const r = Math.min(radius, Math.hypot(c.x - p.x, c.y - p.y) / 2, Math.hypot(n.x - c.x, n.y - c.y) / 2);
    d += ` L ${c.x - Math.sign(c.x - p.x) * r} ${c.y - Math.sign(c.y - p.y) * r} Q ${c.x} ${c.y} ${c.x + Math.sign(n.x - c.x) * r} ${c.y + Math.sign(n.y - c.y) * r}`;
  }
  const last = pts[pts.length - 1]!;
  return `${d} L ${last.x} ${last.y}`;
}
