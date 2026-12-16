import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Background,
  ConnectionMode,
  Controls,
  MarkerType,
  MiniMap,
  Panel,
  ReactFlow,
  useNodesInitialized,
  useReactFlow,
  type Connection,
  type Edge,
  type Node,
  type NodeChangeset,
  type EdgeChangeset,
} from '@xyflow/react';
import type { FlowCheck, FlowEntry, Layout, NodeKind, RefStatus } from '../api';
import { computeLayout, estimateSize, type Box } from '../layout';
import { nodeTypes, type BlockData } from './nodes';

export type Selection = { type: 'node'; id: string } | { type: 'edge'; index: number } | null;

const RANK: Record<RefStatus, number> = { ok: 0, unhashed: 1, moved: 2, changed: 3, missing: 4 };

function worstStatus(check: FlowCheck, nodeId: string): RefStatus | undefined {
  let worst: RefStatus | undefined;
  for (const r of check.refs) if (r.nodeId === nodeId && (!worst || RANK[r.status] > RANK[worst])) worst = r.status;
  return worst;
}

/** Serialize React Flow node positions (relative to parent) into a layout file. */
export function toLayout(current: Node[]): Layout {
  const out: Layout = { nodes: {} };
  for (const n of current) {
    const isGroup = n.type === 'ftgroup';
    out.nodes[n.id] = {
      x: n.position.x,
      y: n.position.y,
      ...(isGroup ? { width: n.width ?? n.measured?.width, height: n.height ?? n.measured?.height } : {}),
    };
  }
  return out;
}

interface Props {
  entry: FlowEntry;
  selection: Selection;
  onSelect: (s: Selection) => void;
  onConnect: (from: string, to: string) => void;
  onDelete: (nodeIds: string[], edgeIndexes: number[]) => void;
  onLayoutChange: (layout: Layout) => void;
  onAdd: (kind: NodeKind, position: { x: number; y: number }, current: Layout) => void;
  onAutoLayout: () => void;
}

export function FlowCanvas(props: Props) {
  const { entry, selection, onSelect } = props;
  const { flow, layout, check } = entry;
  const rf = useReactFlow();
  const [boxes, setBoxes] = useState<Record<string, Box> | null>(null);
  const [nodes, setNodes] = useState<Node<BlockData>[]>([]);
  const nodesRef = useRef(nodes);
  useEffect(() => {
    nodesRef.current = nodes;
  }, [nodes]);

  // (Re)compute positions when the structure or saved layout changes.
  const structureKey = JSON.stringify([flow.id, flow.nodes.map((n) => [n.id, n.parent, n.kind]), flow.edges.map((e) => [e.from, e.to]), layout]);
  useEffect(() => {
    let cancelled = false;
    computeLayout(flow, layout).then((b) => !cancelled && setBoxes(b));
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [structureKey]);

  const saveBoxes = useCallback(
    (current: Node[]) => props.onLayoutChange(toLayout(current)),
    [props],
  );
  const onResized = useCallback(
    (id: string, box: { x: number; y: number; width: number; height: number }) => {
      const next = nodesRef.current.map((n) => (n.id === id ? { ...n, position: { x: box.x, y: box.y }, width: box.width, height: box.height } : n));
      setNodes(next);
      saveBoxes(next);
    },
    [saveBoxes],
  );

  // Build React Flow nodes from the flow + positions; keep measured sizes.
  useEffect(() => {
    if (!boxes) return;
    const groupIds = new Set(flow.nodes.filter((n) => n.kind === 'group').map((n) => n.id));
    // Parents must come before children in React Flow.
    const ordered = [...flow.nodes].sort((a, b) => Number(b.kind === 'group') - Number(a.kind === 'group'));
    setNodes((prev) => {
      const prevById = new Map(prev.map((n) => [n.id, n]));
      return ordered.map((n) => {
        const box = boxes[n.id] ?? { x: 0, y: 0 };
        const isGroup = n.kind === 'group';
        const size = estimateSize(n);
        const parentId = n.parent && groupIds.has(n.parent) ? n.parent : undefined;
        const old = prevById.get(n.id);
        return {
          id: n.id,
          type: isGroup ? 'ftgroup' : 'block',
          position: { x: box.x, y: box.y },
          ...(parentId ? { parentId, extent: 'parent' as const } : {}),
          width: isGroup ? (box.width ?? size.width) : size.width,
          ...(isGroup ? { height: box.height ?? size.height, zIndex: -1 } : {}),
          selected: selection?.type === 'node' && selection.id === n.id,
          measured: old?.measured,
          data: { node: n, links: n.code?.length ?? 0, status: worstStatus(check, n.id), onResized },
        } satisfies Node<BlockData>;
      });
    });
  }, [boxes, flow, check, selection, onResized]);

  // Fit the view on mount (App remounts per flow) and after auto layout, once nodes are measured.
  const initialized = useNodesInitialized();
  const wantFit = useRef(true);
  useEffect(() => {
    if (wantFit.current && initialized && boxes && nodes.length) {
      wantFit.current = false;
      requestAnimationFrame(() => void rf.fitView({ padding: 0.15, maxZoom: 1.1 }));
    }
  }, [initialized, boxes, nodes, rf]);

  const edges: Edge[] = useMemo(
    () =>
      flow.edges.map((e, i) => ({
        id: `e${i}`,
        source: e.from,
        target: e.to,
        label: e.label,
        type: 'smoothstep',
        selected: selection?.type === 'edge' && selection.index === i,
        markerEnd: { type: MarkerType.ArrowClosed, width: 18, height: 18, color: '#52525b' },
        style: { stroke: '#52525b', strokeWidth: 1.5 },
        labelStyle: { fontSize: 11, fontWeight: 600, fill: '#3f3f46' },
        labelBgStyle: { fill: '#f4f4f5' },
        labelBgPadding: [4, 2] as [number, number],
        zIndex: 1,
      })),
    [flow.edges, selection],
  );

  const onNodesChange = useCallback((changes: NodeChangeset<Node<BlockData>>) => {
    // Selection is controlled by the app; removals go through onDelete.
    const kept = changes.toArray().filter((c) => c.type !== 'select' && c.type !== 'remove');
    setNodes((ns) => {
      let next = ns;
      for (const c of kept) {
        if (c.type === 'position' && c.position) next = next.map((n) => (n.id === c.id ? { ...n, position: c.position!, dragging: c.dragging } : n));
        else if (c.type === 'dimensions' && c.dimensions) next = next.map((n) => (n.id === c.id ? { ...n, measured: c.dimensions } : n));
      }
      return next;
    });
  }, []);

  const onEdgesChange = useCallback((_changes: EdgeChangeset<Edge>) => {
    /* edges are derived from the flow; selection/removal handled elsewhere */
  }, []);

  const addAtCenter = (kind: NodeKind) => {
    const pane = document.querySelector('.react-flow')?.getBoundingClientRect();
    const center = pane ? rf.screenToFlowPosition({ x: pane.left + pane.width / 2, y: pane.top + pane.height / 2 }) : { x: 0, y: 0 };
    // Absolute boxes of top-level-ish nodes; nudge the new block down until it doesn't overlap.
    const boxesAbs = nodesRef.current.map((n) => {
      const parent = n.parentId ? nodesRef.current.find((p) => p.id === n.parentId) : undefined;
      return {
        x: n.position.x + (parent?.position.x ?? 0),
        y: n.position.y + (parent?.position.y ?? 0),
        w: n.measured?.width ?? n.width ?? 160,
        h: n.measured?.height ?? n.height ?? 44,
        group: n.type === 'ftgroup',
      };
    });
    const pos = { x: Math.round(center.x - 80), y: Math.round(center.y - 22) };
    const hits = () => boxesAbs.some((b) => !b.group && pos.x < b.x + b.w + 10 && pos.x + 170 > b.x - 10 && pos.y < b.y + b.h + 10 && pos.y + 50 > b.y - 10);
    for (let i = 0; i < 40 && hits(); i++) pos.y += 30;
    props.onAdd(kind, pos, toLayout(nodesRef.current));
  };

  return (
    <div className="relative h-full w-full" data-testid="canvas">
      <ReactFlow
        nodes={nodes}
        edges={edges}
        nodeTypes={nodeTypes}
        onNodesChange={onNodesChange}
        onEdgesChange={onEdgesChange}
        onNodeClick={(_, n) => onSelect({ type: 'node', id: n.id })}
        onEdgeClick={(_, e) => onSelect({ type: 'edge', index: Number(e.id.slice(1)) })}
        onPaneClick={(e) => (e.target as Element).closest?.('.react-flow__pane') && onSelect(null)}
        onNodeDragStop={(_, __, dragged) => {
          const moved = new Map(dragged.map((d) => [d.id, d.position]));
          saveBoxes(nodesRef.current.map((n) => (moved.has(n.id) ? { ...n, position: moved.get(n.id)! } : n)));
        }}
        onConnect={(c: Connection) => c.source && c.target && c.source !== c.target && props.onConnect(c.source, c.target)}
        onDelete={({ nodes: ns, edges: es }) =>
          props.onDelete(
            ns.map((n) => n.id),
            es.map((e) => Number(e.id.slice(1))),
          )
        }
        deleteKeyCode={['Backspace', 'Delete']}
        connectionMode={ConnectionMode.Loose}
        forceColorMode="light"
        minZoom={0.2}
        proOptions={{ hideAttribution: true }}
      >
        <Background gap={20} color="#d4d4d8" />
        <Controls showInteractive={false} />
        <Panel position="top-left" className="flex flex-wrap gap-1 rounded-lg border border-zinc-200 bg-white/95 p-1 shadow-sm" data-testid="toolbar">
          {(['start', 'step', 'decision', 'end', 'note', 'group'] as const).map((k) => (
            <button key={k} className="rounded px-2 py-1 text-xs text-zinc-700 hover:bg-zinc-100" onClick={() => addAtCenter(k)} title={`Add ${k} block`}>
              + {k}
            </button>
          ))}
          <span className="mx-1 w-px bg-zinc-200" />
          <button className="rounded px-2 py-1 text-xs text-zinc-700 hover:bg-zinc-100" onClick={() => ((wantFit.current = true), props.onAutoLayout())} title="Forget saved positions and auto-arrange">
            ⟳ auto layout
          </button>
        </Panel>
        <MiniMap pannable zoomable className="!bg-white" nodeColor={(n) => (n.type === 'ftgroup' ? '#dbeafe' : '#a1a1aa')} style={{ width: 160, height: 110 }} />
      </ReactFlow>

    </div>
  );
}
