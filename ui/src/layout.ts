import ELK, { type ElkNode } from 'elkjs/lib/elk.bundled.js';
import type { Flow, FlowNode, Layout } from './api';

const elk = new ELK();

export interface Box {
  x: number;
  y: number;
  width?: number;
  height?: number;
}

/** Rough size of a block so the auto-layout leaves enough room. */
export function estimateSize(node: FlowNode): { width: number; height: number } {
  const text = node.label || ' ';
  if (node.kind === 'group') return { width: 280, height: 160 };
  const charW = 7.4;
  const min = node.kind === 'start' || node.kind === 'end' ? 120 : 160;
  const width = Math.round(Math.min(260, Math.max(min, text.length * charW + 48)));
  const perLine = Math.max(8, Math.floor((width - 40) / charW));
  const lines = Math.max(1, Math.ceil(text.length / perLine));
  const extra = node.code?.length || node.note ? 18 : 0;
  return { width, height: 26 + lines * 20 + extra };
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

/**
 * Positions for every node (relative to its parent group, like React Flow).
 * Saved layout wins; nodes without a saved box are placed by ELK.
 */
export async function computeLayout(flow: Flow, saved: Layout): Promise<Record<string, Box>> {
  const missing = flow.nodes.some((n) => !saved.nodes[n.id]);
  if (!missing) return { ...saved.nodes };

  const kids = childrenOf(flow);
  const toElk = (n: FlowNode): ElkNode => {
    const size = estimateSize(n);
    const children = n.kind === 'group' ? (kids.get(n.id) ?? []) : [];
    if (n.kind === 'group' && children.length) {
      return {
        id: n.id,
        layoutOptions: { 'elk.padding': '[top=44,left=24,bottom=24,right=24]' },
        children: children.map(toElk),
      };
    }
    return { id: n.id, ...size };
  };

  const graph: ElkNode = {
    id: '__root',
    layoutOptions: {
      'elk.algorithm': 'layered',
      'elk.direction': 'DOWN',
      'elk.hierarchyHandling': 'INCLUDE_CHILDREN',
      'elk.spacing.nodeNode': '36',
      'elk.layered.spacing.nodeNodeBetweenLayers': '48',
      'elk.layered.nodePlacement.strategy': 'BRANDES_KOEPF',
      'elk.edgeRouting': 'ORTHOGONAL',
    },
    children: (kids.get(undefined) ?? []).map(toElk),
    edges: flow.edges
      .filter((e) => e.from !== e.to)
      .map((e, i) => ({ id: `e${i}`, sources: [e.from], targets: [e.to] })),
  };

  const out: Record<string, Box> = {};
  try {
    const res = await elk.layout(graph);
    const walk = (nodes: ElkNode[] | undefined) => {
      for (const n of nodes ?? []) {
        const isGroup = flow.nodes.find((f) => f.id === n.id)?.kind === 'group';
        out[n.id] = { x: n.x ?? 0, y: n.y ?? 0, ...(isGroup ? { width: n.width, height: n.height } : {}) };
        walk(n.children);
      }
    };
    walk(res.children);
  } catch (e) {
    console.warn('auto-layout failed, using a simple column', e);
    flow.nodes.forEach((n, i) => (out[n.id] = { x: 0, y: i * 90 }));
  }
  // Saved boxes override computed ones.
  return { ...out, ...saved.nodes };
}
