import ELK, { type ElkNode } from 'elkjs/lib/elk.bundled.js';
import type { EdgeLayout, Flow, FlowNode, Layout, Side } from './api';

/** Key of an arrow in the layout file (same as the server's `edgeKey`). */
export const edgeKey = (e: { from: string; to: string }) => `${e.from}->${e.to}`;

/** The layout exactly as the server will store it (rounded, no empty entries), so echoes compare equal. */
export function normalizeLayout(l: Layout): Layout {
  const r = Math.round;
  const nodes: Layout['nodes'] = {};
  for (const [k, b] of Object.entries(l.nodes)) {
    nodes[k] = { x: r(b.x), y: r(b.y), ...(b.width ? { width: r(b.width) } : {}), ...(b.height ? { height: r(b.height) } : {}) };
  }
  const edges: Record<string, EdgeLayout> = {};
  for (const [k, e] of Object.entries(l.edges ?? {})) {
    const out: EdgeLayout = {
      ...(e.from ? { from: e.from } : {}),
      ...(e.to ? { to: e.to } : {}),
      ...(e.route ? { route: { from: e.route.from, to: e.route.to, at: e.route.at.map(r) } } : {}),
      ...(e.dx && r(e.dx) ? { dx: r(e.dx) } : {}),
      ...(e.dy && r(e.dy) ? { dy: r(e.dy) } : {}),
    };
    if (Object.keys(out).length) edges[k] = out;
  }
  return { nodes, edges };
}

const elk = new ELK();

export interface Box {
  x: number;
  y: number;
  width?: number;
  height?: number;
}

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** Rough size of a block so the auto-layout leaves enough room. */
export function estimateSize(node: FlowNode): { width: number; height: number } {
  const text = node.label || ' ';
  if (node.kind === 'group') return { width: 280, height: 160 };
  const charW = 7.4;
  if (node.kind === 'note') return estimateNote(text);
  const min = node.kind === 'start' || node.kind === 'end' ? 120 : 160;
  const width = Math.round(Math.min(260, Math.max(min, text.length * charW + 48)));
  const perLine = Math.max(8, Math.floor((width - 40) / charW));
  const lines = Math.max(1, Math.ceil(text.length / perLine));
  const extra = node.code?.length || node.note ? 18 : 0;
  return { width, height: 26 + lines * 20 + extra };
}

/** A sticky note grows with its text: as wide as its longest line (within limits), as tall as it needs. */
function estimateNote(text: string): { width: number; height: number } {
  const charW = 7;
  const lines = text.split('\n');
  const width = Math.round(Math.min(280, Math.max(160, Math.max(...lines.map((l) => l.length)) * charW + 28)));
  const perLine = Math.floor((width - 24) / charW);
  const rows = lines.reduce((n, l) => n + Math.max(1, Math.ceil(l.length / perLine)), 0);
  return { width, height: Math.max(72, 28 + rows * 19) };
}

/** Child ids per group, in flow order. Nodes whose parent is missing go to the root. */
function childrenOf(flow: Flow): Map<string | undefined, FlowNode[]> {
  const ids = new Set(flow.nodes.filter((n) => n.kind === 'group').map((n) => n.id));
  const map = new Map<string | undefined, FlowNode[]>();
  for (const n of flow.nodes) {
    const p = n.parent && ids.has(n.parent) ? n.parent : undefined;
    map.set(p, [...(map.get(p) ?? []), n]);
  }
  return map;
}

const ELK_OPTIONS: Record<string, string> = {
  'elk.algorithm': 'layered',
  'elk.direction': 'DOWN',
  'elk.hierarchyHandling': 'INCLUDE_CHILDREN',
  'elk.spacing.nodeNode': '40',
  'elk.layered.spacing.nodeNodeBetweenLayers': '56',
  'elk.spacing.edgeNode': '24',
  'elk.layered.spacing.edgeNodeBetweenLayers': '24',
  'elk.layered.nodePlacement.strategy': 'BRANDES_KOEPF',
  // Follow the order blocks/arrows are written in: the first branch stays left, loops go back up.
  'elk.layered.considerModelOrder.strategy': 'NODES_AND_EDGES',
  'elk.layered.cycleBreaking.strategy': 'MODEL_ORDER',
  'elk.layered.crossingMinimization.strategy': 'LAYER_SWEEP',
  'elk.edgeRouting': 'ORTHOGONAL',
};

/** Full auto layout with ELK (positions relative to the parent group, like React Flow). */
export async function autoLayout(flow: Flow): Promise<Record<string, Box>> {
  const kids = childrenOf(flow);
  const toElk = (n: FlowNode): ElkNode => {
    const size = estimateSize(n);
    const children = n.kind === 'group' ? (kids.get(n.id) ?? []) : [];
    if (n.kind === 'group' && children.length) {
      return { id: n.id, layoutOptions: { 'elk.padding': '[top=48,left=24,bottom=24,right=24]' }, children: children.map(toElk) };
    }
    return { id: n.id, ...size };
  };
  const graph: ElkNode = {
    id: '__root',
    layoutOptions: ELK_OPTIONS,
    children: (kids.get(undefined) ?? []).map(toElk),
    edges: flow.edges.filter((e) => e.from !== e.to).map((e, i) => ({ id: `e${i}`, sources: [e.from], targets: [e.to] })),
  };
  const out: Record<string, Box> = {};
  try {
    const res = await elk.layout(graph);
    const walk = (nodes: ElkNode[] | undefined) => {
      for (const n of nodes ?? []) {
        const isGroup = flow.nodes.find((f) => f.id === n.id)?.kind === 'group';
        out[n.id] = { x: Math.round(n.x ?? 0), y: Math.round(n.y ?? 0), ...(isGroup ? { width: n.width, height: n.height } : {}) };
        walk(n.children);
      }
    };
    walk(res.children);
  } catch (e) {
    console.warn('auto-layout failed, using a simple column', e);
    flow.nodes.forEach((n, i) => (out[n.id] = { x: 0, y: i * 90 }));
  }
  return out;
}

/**
 * Positions for every node. Saved boxes win. If nothing is saved yet, ELK arranges everything;
 * otherwise new blocks (e.g. added by an agent) are placed next to a connected block so the
 * user's arrangement is kept.
 */
export async function computeLayout(flow: Flow, saved: Layout): Promise<Record<string, Box>> {
  const missing = flow.nodes.filter((n) => !saved.nodes[n.id]);
  if (!missing.length) return { ...saved.nodes };
  if (missing.length === flow.nodes.length) return autoLayout(flow);
  return placeNew(flow, { ...saved.nodes }, missing);
}

function placeNew(flow: Flow, boxes: Record<string, Box>, missing: FlowNode[]): Record<string, Box> {
  const byId = new Map(flow.nodes.map((n) => [n.id, n]));
  const parentOf = (id: string) => byId.get(id)?.parent;
  const size = (id: string) => {
    const n = byId.get(id)!;
    const s = estimateSize(n);
    return { w: boxes[id]?.width ?? s.width, h: boxes[id]?.height ?? s.height };
  };
  const overlaps = (id: string, b: Box) => {
    const s = size(id);
    return Object.entries(boxes).some(([other, o]) => {
      if (other === id || parentOf(other) !== parentOf(id) || byId.get(other)?.kind === 'group') return false;
      const os = size(other);
      return b.x < o.x + os.w + 16 && b.x + s.w + 16 > o.x && b.y < o.y + os.h + 16 && b.y + s.h + 16 > o.y;
    });
  };
  for (const n of missing) {
    const siblingsPlaced = Object.keys(boxes).filter((id) => parentOf(id) === n.parent && byId.has(id));
    const pred = flow.edges.find((e) => e.to === n.id && boxes[e.from] && parentOf(e.from) === n.parent)?.from;
    const succ = flow.edges.find((e) => e.from === n.id && boxes[e.to] && parentOf(e.to) === n.parent)?.to;
    let pos: Box;
    if (pred) pos = { x: boxes[pred]!.x, y: boxes[pred]!.y + size(pred).h + 56 };
    else if (succ) pos = { x: boxes[succ]!.x, y: boxes[succ]!.y - size(n.id).h - 56 };
    else if (siblingsPlaced.length) {
      const bottom = Math.max(...siblingsPlaced.map((id) => boxes[id]!.y + size(id).h));
      const left = Math.min(...siblingsPlaced.map((id) => boxes[id]!.x));
      pos = { x: left, y: bottom + 56 };
    } else pos = n.parent ? { x: 24, y: 48 } : { x: 0, y: 0 };
    for (let i = 0; i < 30 && overlaps(n.id, pos); i++) pos = { ...pos, x: pos.x + size(n.id).w + 40 };
    boxes[n.id] = n.kind === 'group' ? { ...pos, width: 280, height: 160 } : pos;
  }
  return boxes;
}

/**
 * Pick which sides an arrow leaves/enters by where the blocks are, so arrows don't cut through
 * blocks: down → bottom→top, sideways → right→left, back up (a loop) → around the side.
 */
export function autoSides(a: Rect, b: Rect): [Side, Side] {
  const gap = 8;
  const acx = a.x + a.w / 2;
  const bcx = b.x + b.w / 2;
  if (b.y >= a.y + a.h + gap) return ['bottom', 'top'];
  if (b.y + b.h + gap <= a.y) {
    const overlapX = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x) > 0;
    if (overlapX) return bcx >= acx ? ['right', 'right'] : ['left', 'left'];
    return [bcx > acx ? 'right' : 'left', 'bottom'];
  }
  return bcx >= acx ? ['right', 'left'] : ['left', 'right'];
}

/** Where an arrow touches a block: the middle of that side. */
export function sideEnd(r: Rect, side: Side): { x: number; y: number; side: Side } {
  const x = side === 'left' ? r.x : side === 'right' ? r.x + r.w : r.x + r.w / 2;
  const y = side === 'top' ? r.y : side === 'bottom' ? r.y + r.h : r.y + r.h / 2;
  return { x, y, side };
}

/** Absolute position of a block from a saved layout (adds its groups' offsets); null if not all are saved. */
function absoluteOf(flow: Flow, layout: Layout, id: string): { x: number; y: number } | null {
  let x = 0;
  let y = 0;
  for (let cur: string | undefined = id, guard = 0; cur && guard < 20; guard++) {
    const b = layout.nodes[cur];
    if (!b) return null;
    x += b.x;
    y += b.y;
    cur = flow.nodes.find((n) => n.id === cur)?.parent;
  }
  return { x, y };
}

/**
 * Layout after a block changes group from a form (not by dragging). It stays where it is on the canvas;
 * if that would be outside its new group, its position is dropped so it gets placed inside the group.
 */
export function reparentLayout(flow: Flow, layout: Layout, id: string, parent: string | undefined): Layout {
  const abs = absoluteOf(flow, layout, id);
  const origin = parent ? absoluteOf(flow, layout, parent) : { x: 0, y: 0 };
  if (!abs || !origin) return layout;
  const pos = { x: abs.x - origin.x, y: abs.y - origin.y };
  const { [id]: box, ...rest } = layout.nodes;
  if (parent) {
    const g = layout.nodes[parent]!;
    const size = estimateSize(flow.nodes.find((n) => n.id === id)!);
    const inside = pos.x >= 0 && pos.y >= 0 && pos.x + size.width <= (g.width ?? 280) && pos.y + size.height <= (g.height ?? 160);
    if (!inside) return { ...layout, nodes: rest };
  }
  return { ...layout, nodes: { ...rest, [id]: { ...box, ...pos } } };
}
