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
  type EdgeChangeset,
  type Node,
  type NodeChangeset,
  type Viewport,
} from '@xyflow/react';
import type { EdgeLayout, FlowCheck, FlowEntry, Layout, NodeKind, RefStatus, Side } from '../api';
import { autoLayout, autoSides, computeLayout, edgeKey, estimateSize, normalizeLayout, type Box, type Rect } from '../layout';
import { edgeTypes, nodeTypes, type ArrowData, type ArrowEdge, type BlockData } from './nodes';

export type Selection = { type: 'node'; id: string } | { type: 'edge'; index: number } | { type: 'table'; name: string } | null;

const RANK: Record<RefStatus, number> = { ok: 0, unhashed: 1, moved: 2, changed: 3, missing: 4 };

function worstStatus(check: FlowCheck, nodeId: string): RefStatus | undefined {
  let worst: RefStatus | undefined;
  for (const r of check.refs) if (r.nodeId === nodeId && !r.table && (!worst || RANK[r.status] > RANK[worst])) worst = r.status;
  return worst;
}

interface Props {
  entry: FlowEntry;
  selection: Selection;
  /** Only the focused editor group reacts to the Delete key. */
  focused: boolean;
  onSelect: (s: Selection) => void;
  onConnect: (from: string, to: string) => void;
  /** An arrow end was dragged to another block/side. */
  onReconnect: (index: number, from: string, to: string, layout: Layout) => void;
  onDelete: (nodeIds: string[], edgeIndexes: number[]) => void;
  onLayoutChange: (layout: Layout) => void;
  /** A block was dropped into / out of a group. */
  onReparent: (nodeId: string, parent: string | undefined, layout: Layout) => void;
  onAdd: (kind: NodeKind, position: { x: number; y: number }, layout: Layout, parent?: string) => void;
  viewport?: Viewport;
  onViewport: (v: Viewport) => void;
}

export function FlowCanvas(props: Props) {
  const { entry, selection, onSelect } = props;
  const { flow, layout, check } = entry;
  const rf = useReactFlow();
  const [boxes, setBoxes] = useState<Record<string, Box> | null>(null);
  const [edgeLayout, setEdgeLayout] = useState<Record<string, EdgeLayout>>(layout.edges ?? {});
  const [measured, setMeasured] = useState<Record<string, { width: number; height: number }>>({});
  const [dragging, setDragging] = useState<Set<string>>(new Set());
  const boxesRef = useRef(boxes);
  boxesRef.current = boxes;
  const edgeLayoutRef = useRef(edgeLayout);
  edgeLayoutRef.current = edgeLayout;
  /** JSON of the layout this canvas saved last: when the server echoes it back we keep our local state. */
  const lastSaved = useRef<string | null>(null);

  const currentLayout = useCallback(
    (b = boxesRef.current, e = edgeLayoutRef.current): Layout => {
      const nodes: Layout['nodes'] = {};
      for (const n of flow.nodes) {
        const box = b?.[n.id];
        if (!box) continue;
        nodes[n.id] = n.kind === 'group' ? { x: box.x, y: box.y, width: box.width, height: box.height } : { x: box.x, y: box.y };
      }
      const keys = new Set(flow.edges.map(edgeKey));
      const edges = Object.fromEntries(Object.entries(e).filter(([k]) => keys.has(k)));
      return normalizeLayout({ nodes, edges });
    },
    [flow.nodes, flow.edges],
  );

  const save = useCallback(
    (l: Layout) => {
      lastSaved.current = JSON.stringify(l);
      props.onLayoutChange(l);
    },
    [props],
  );

  // Recompute positions when the structure changes or someone else changed the layout file.
  const layoutJson = JSON.stringify(layout);
  const external = layoutJson !== lastSaved.current;
  const structureKey = JSON.stringify([flow.id, flow.nodes.map((n) => [n.id, n.parent, n.kind]), flow.edges.map((e) => [e.from, e.to])]);
  const recomputeKey = `${structureKey}|${external ? layoutJson : 'local'}`;
  useEffect(() => {
    let cancelled = false;
    const base: Layout = external ? layout : currentLayout();
    computeLayout(flow, base).then((b) => {
      if (cancelled) return;
      setBoxes(b);
      if (external) {
        setEdgeLayout(layout.edges ?? {});
        lastSaved.current = layoutJson;
      }
    });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [recomputeKey]);

  const onResized = useCallback(
    (id: string, box: { x: number; y: number; width: number; height: number }) => {
      const next = { ...boxesRef.current, [id]: box };
      setBoxes(next);
      save(currentLayout(next));
    },
    [save, currentLayout],
  );

  const byId = useMemo(() => new Map(flow.nodes.map((n) => [n.id, n])), [flow.nodes]);
  const groupIds = useMemo(() => new Set(flow.nodes.filter((n) => n.kind === 'group').map((n) => n.id)), [flow.nodes]);

  /** Absolute rectangle of a node (adds parent offsets). */
  const rectOf = useCallback(
    (id: string): Rect | null => {
      const b = boxes?.[id];
      const n = byId.get(id);
      if (!b || !n) return null;
      const est = estimateSize(n);
      const m = measured[id];
      let x = b.x;
      let y = b.y;
      let p = n.parent && groupIds.has(n.parent) ? n.parent : undefined;
      for (let guard = 0; p && guard < 20; guard++) {
        const pb = boxes?.[p];
        if (!pb) break;
        x += pb.x;
        y += pb.y;
        const pn = byId.get(p);
        p = pn?.parent && groupIds.has(pn.parent) ? pn.parent : undefined;
      }
      return { x, y, w: m?.width ?? b.width ?? est.width, h: m?.height ?? b.height ?? est.height };
    },
    [boxes, byId, groupIds, measured],
  );

  const depth = useCallback(
    (id: string) => {
      let d = 0;
      for (let p = byId.get(id)?.parent; p && groupIds.has(p) && d < 20; p = byId.get(p)?.parent) d++;
      return d;
    },
    [byId, groupIds],
  );

  const nodes: Node<BlockData>[] = useMemo(() => {
    if (!boxes) return [];
    // Parents must come before children in React Flow.
    const ordered = [...flow.nodes].sort((a, b) => depth(a.id) - depth(b.id) || Number(b.kind === 'group') - Number(a.kind === 'group'));
    return ordered.map((n) => {
      const box = boxes[n.id] ?? { x: 0, y: 0 };
      const isGroup = n.kind === 'group';
      const size = estimateSize(n);
      const parentId = n.parent && groupIds.has(n.parent) ? n.parent : undefined;
      return {
        id: n.id,
        type: isGroup ? 'ftgroup' : 'block',
        position: { x: box.x, y: box.y },
        ...(parentId ? { parentId } : {}),
        width: isGroup ? (box.width ?? size.width) : size.width,
        ...(isGroup ? { height: box.height ?? size.height, zIndex: -1 } : {}),
        selected: selection?.type === 'node' && selection.id === n.id,
        dragging: dragging.has(n.id),
        ...(measured[n.id] ? { measured: measured[n.id] } : {}),
        data: { node: n, links: n.code?.length ?? 0, status: worstStatus(check, n.id), onResized },
      } satisfies Node<BlockData>;
    });
  }, [boxes, flow.nodes, groupIds, selection, dragging, measured, check, onResized, depth]);

  const onBend = useCallback(
    (index: number, dx: number, dy: number, done: boolean) => {
      const e = flow.edges[index];
      if (!e) return;
      const k = edgeKey(e);
      const next = { ...edgeLayoutRef.current, [k]: { ...edgeLayoutRef.current[k], dx, dy } };
      setEdgeLayout(next);
      if (done) save(currentLayout(boxesRef.current, next));
    },
    [flow.edges, save, currentLayout],
  );
  const selectEdge = useCallback((index: number) => onSelect({ type: 'edge', index }), [onSelect]);

  const edges: ArrowEdge[] = useMemo(() => {
    if (!boxes) return [];
    return flow.edges.map((e, i) => {
      const l = edgeLayout[edgeKey(e)] ?? {};
      const a = rectOf(e.from);
      const b = rectOf(e.to);
      const [autoFrom, autoTo]: [Side, Side] = a && b ? autoSides(a, b) : ['bottom', 'top'];
      const selected = selection?.type === 'edge' && selection.index === i;
      const color = selected ? '#2563eb' : '#52525b';
      return {
        id: `e${i}`,
        type: 'arrow',
        source: e.from,
        target: e.to,
        sourceHandle: l.from ?? autoFrom,
        targetHandle: l.to ?? autoTo,
        selected,
        markerEnd: { type: MarkerType.ArrowClosed, width: 18, height: 18, color },
        style: { stroke: color, strokeWidth: selected ? 2.5 : 1.5 },
        zIndex: 1,
        data: { label: e.label, index: i, dx: l.dx ?? 0, dy: l.dy ?? 0, onBend, onSelect: selectEdge } satisfies ArrowData,
      };
    });
  }, [boxes, flow.edges, edgeLayout, rectOf, selection, onBend, selectEdge]);

  // Restore the last viewport of this flow, else fit it once nodes are measured.
  const initialized = useNodesInitialized();
  const placed = useRef(false);
  useEffect(() => {
    if (placed.current || !boxes) return;
    if (props.viewport) {
      placed.current = true;
      void rf.setViewport(props.viewport);
    } else if (initialized || !flow.nodes.length) {
      placed.current = true;
      requestAnimationFrame(() => void rf.fitView({ padding: 0.15, maxZoom: 1.1 }));
    }
  }, [initialized, boxes, rf, props.viewport, flow.nodes.length]);

  const onNodesChange = useCallback((changes: NodeChangeset<Node<BlockData>>) => {
    // Selection is controlled by the app; removals go through onDelete.
    let nextBoxes: Record<string, Box> | null = null;
    let nextMeasured: Record<string, { width: number; height: number }> | null = null;
    const drag = new Map<string, boolean>();
    for (const c of changes.toArray()) {
      if (c.type === 'position' && c.position) {
        nextBoxes ??= { ...boxesRef.current };
        nextBoxes[c.id] = { ...nextBoxes[c.id], x: c.position.x, y: c.position.y };
        if (c.dragging !== undefined) drag.set(c.id, c.dragging);
      } else if (c.type === 'dimensions' && c.dimensions) {
        nextMeasured ??= {};
        nextMeasured[c.id] = c.dimensions;
      }
    }
    if (nextBoxes) setBoxes(nextBoxes);
    if (nextMeasured) {
      const m = nextMeasured;
      setMeasured((cur) => ({ ...cur, ...m }));
    }
    if (drag.size)
      setDragging((cur) => {
        const s = new Set(cur);
        drag.forEach((on, id) => (on ? s.add(id) : s.delete(id)));
        return s;
      });
  }, []);

  const onEdgesChange = useCallback((_changes: EdgeChangeset<Edge>) => {
    /* edges are derived from the flow; selection/removal handled elsewhere */
  }, []);

  /** After a drag: if a block's centre landed in a group, put it in that group (or take it out). */
  const onDragStop = (moved: Node[]) => {
    const cur = { ...boxesRef.current };
    for (const m of moved) cur[m.id] = { ...cur[m.id], x: m.position.x, y: m.position.y };
    setDragging(new Set());
    if (moved.length === 1) {
      const m = moved[0]!;
      const n = byId.get(m.id);
      const internal = rf.getInternalNode(m.id);
      if (n && n.kind !== 'group' && internal) {
        const abs = internal.internals.positionAbsolute;
        const w = internal.measured.width ?? 160;
        const h = internal.measured.height ?? 44;
        const cx = abs.x + w / 2;
        const cy = abs.y + h / 2;
        let best: { id: string; area: number; x: number; y: number } | null = null;
        for (const g of flow.nodes) {
          if (g.kind !== 'group') continue;
          const gi = rf.getInternalNode(g.id);
          if (!gi) continue;
          const gp = gi.internals.positionAbsolute;
          const gw = gi.measured.width ?? 0;
          const gh = gi.measured.height ?? 0;
          if (cx >= gp.x && cx <= gp.x + gw && cy >= gp.y && cy <= gp.y + gh && (!best || gw * gh < best.area)) best = { id: g.id, area: gw * gh, x: gp.x, y: gp.y };
        }
        const newParent = best?.id;
        const oldParent = n.parent && groupIds.has(n.parent) ? n.parent : undefined;
        if (newParent !== oldParent) {
          cur[m.id] = { ...cur[m.id], x: Math.round(abs.x - (best?.x ?? 0)), y: Math.round(abs.y - (best?.y ?? 0)) };
          setBoxes(cur);
          const l = currentLayout(cur);
          lastSaved.current = JSON.stringify(l);
          props.onReparent(m.id, newParent, l);
          return;
        }
      }
    }
    setBoxes(cur);
    save(currentLayout(cur));
  };

  const onReconnect = (old: Edge, c: Connection) => {
    const index = Number(old.id.slice(1));
    const e = flow.edges[index];
    if (!e || !c.source || !c.target || c.source === c.target) return;
    const from = c.source;
    const to = c.target;
    const next = { ...edgeLayoutRef.current };
    const prev = next[edgeKey(e)] ?? {};
    delete next[edgeKey(e)];
    next[edgeKey({ from, to })] = { ...prev, from: (c.sourceHandle as Side) ?? undefined, to: (c.targetHandle as Side) ?? undefined, dx: 0, dy: 0 };
    setEdgeLayout(next);
    const base = currentLayout(boxesRef.current, next);
    const l = normalizeLayout({ ...base, edges: { ...base.edges, [edgeKey({ from, to })]: next[edgeKey({ from, to })]! } });
    lastSaved.current = JSON.stringify(l);
    props.onReconnect(index, from, to, l);
  };

  const addAtCenter = (kind: NodeKind) => {
    const pane = wrapper.current?.getBoundingClientRect();
    const center = pane ? rf.screenToFlowPosition({ x: pane.left + pane.width / 2, y: pane.top + pane.height / 2 }) : { x: 0, y: 0 };
    const selectedGroup = selection?.type === 'node' && byId.get(selection.id)?.kind === 'group' && kind !== 'group' ? selection.id : undefined;
    if (selectedGroup) {
      const kids = flow.nodes.filter((n) => n.parent === selectedGroup).map((n) => boxes?.[n.id]);
      const bottom = Math.max(48, ...kids.map((b) => (b ? b.y + 70 : 0)));
      props.onAdd(kind, { x: 24, y: bottom }, currentLayout(), selectedGroup);
      return;
    }
    const pos = { x: Math.round(center.x - 80), y: Math.round(center.y - 22) };
    const rects = flow.nodes.filter((n) => n.kind !== 'group').map((n) => rectOf(n.id)).filter((r): r is Rect => !!r);
    const hits = () => rects.some((b) => pos.x < b.x + b.w + 10 && pos.x + 170 > b.x - 10 && pos.y < b.y + b.h + 10 && pos.y + 50 > b.y - 10);
    for (let i = 0; i < 40 && hits(); i++) pos.y += 30;
    props.onAdd(kind, pos, currentLayout());
  };

  const runAutoLayout = async () => {
    const b = await autoLayout(flow);
    setBoxes(b);
    setEdgeLayout({});
    save(currentLayout(b, {}));
    requestAnimationFrame(() => void rf.fitView({ padding: 0.15, maxZoom: 1.1, duration: 200 }));
  };

  const wrapper = useRef<HTMLDivElement>(null);

  return (
    <div ref={wrapper} className="relative h-full w-full" data-testid="canvas">
      <ReactFlow
        nodes={nodes}
        edges={edges}
        nodeTypes={nodeTypes}
        edgeTypes={edgeTypes}
        onNodesChange={onNodesChange}
        onEdgesChange={onEdgesChange}
        onNodeClick={(_, n) => onSelect({ type: 'node', id: n.id })}
        onNodeDragStart={(_, n) => onSelect({ type: 'node', id: n.id })}
        onEdgeClick={(_, e) => onSelect({ type: 'edge', index: Number(e.id.slice(1)) })}
        onPaneClick={(e) => (e.target as Element).closest?.('.react-flow__pane') && onSelect(null)}
        onNodeDragStop={(_, __, dragged) => onDragStop(dragged)}
        onConnect={(c: Connection) => c.source && c.target && c.source !== c.target && props.onConnect(c.source, c.target)}
        onReconnect={onReconnect}
        edgesReconnectable
        reconnectRadius={10}
        onDelete={({ nodes: ns, edges: es }) =>
          props.onDelete(
            ns.map((n) => n.id),
            es.map((e) => Number(e.id.slice(1))),
          )
        }
        onMoveEnd={(_, v) => props.onViewport(v)}
        deleteKeyCode={props.focused ? ['Backspace', 'Delete'] : null}
        connectionMode={ConnectionMode.Loose}
        connectionRadius={28}
        forceColorMode="light"
        minZoom={0.2}
        nodeDragThreshold={2}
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
          <button
            className="rounded px-2 py-1 text-xs text-zinc-700 hover:bg-zinc-100"
            onClick={() => void runAutoLayout()}
            title="Re-arrange every block and reset arrow shapes"
            data-testid="auto-layout"
          >
            ⟳ auto layout
          </button>
        </Panel>
        <MiniMap pannable zoomable className="!bg-white" nodeColor={(n) => (n.type === 'ftgroup' ? '#dbeafe' : '#a1a1aa')} style={{ width: 160, height: 110 }} />
      </ReactFlow>
    </div>
  );
}
