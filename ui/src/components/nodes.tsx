import { useRef, useState, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent } from 'react';
import { BaseEdge, EdgeLabelRenderer, Handle, NodeResizer, Position, useReactFlow, type Edge, type EdgeProps, type Node, type NodeProps } from '@xyflow/react';
import type { EdgeLayout, EdgeRoute, FlowNode, RefStatus, Side } from '../api';
import { bendsOf, dragSegment, grabSegment, midpoint, pathPoints, roundedPath, segmentsOf, simplifyBends, toRoute, type End, type Segment } from '../arrows';

export type BlockData = {
  node: FlowNode;
  /** Worst status among this node's code links. */
  status?: RefStatus;
  links: number;
  /** Sticky note edited in place. */
  onLabel: (id: string, label: string) => void;
  /** Pointer entered/left the block (or a group's title): `el` is what to show the hover card next to. */
  onHover: (id: string, el: HTMLElement | null) => void;
};
export type BlockNode = Node<BlockData, 'block'>;
export type NoteNode = Node<BlockData, 'ftnote'>;
export type GroupNode = Node<BlockData, 'ftgroup'>;

const STATUS_STYLE: Record<RefStatus, { dot: string; title: string }> = {
  ok: { dot: 'bg-emerald-500', title: 'code links up to date' },
  unhashed: { dot: 'bg-zinc-400', title: 'code links not hashed yet' },
  moved: { dot: 'bg-amber-500', title: 'code moved — relink' },
  changed: { dot: 'bg-red-500', title: 'code changed — review' },
  missing: { dot: 'bg-red-600', title: 'file missing' },
};

const KIND_STYLE: Record<string, string> = {
  start: 'rounded-full bg-emerald-50 border-emerald-400 text-emerald-900 px-5',
  end: 'rounded-full bg-zinc-800 border-zinc-800 text-white px-5',
  step: 'rounded-md bg-white border-zinc-300',
  decision: 'rounded-md bg-amber-50 border-amber-400 text-amber-950',
};

export function CodeBadge({ links, status }: { links: number; status?: RefStatus }) {
  if (!links) return null;
  const s = status ? STATUS_STYLE[status] : undefined;
  return (
    <span
      className="inline-flex items-center gap-1 rounded bg-zinc-900/5 px-1 py-px font-mono text-[10px] text-zinc-600"
      title={s?.title}
      data-testid="code-badge"
      data-status={status}
    >
      {'</>'} {links}
      {s && <span className={`inline-block h-1.5 w-1.5 rounded-full ${s.dot}`} />}
    </span>
  );
}

/** One connection dot per side; arrows can start/end on any of them (ConnectionMode.Loose). */
function SideHandles() {
  return (
    <>
      <Handle type="source" id="top" position={Position.Top} />
      <Handle type="source" id="right" position={Position.Right} />
      <Handle type="source" id="bottom" position={Position.Bottom} />
      <Handle type="source" id="left" position={Position.Left} />
    </>
  );
}

const hoverProps = (data: BlockData, id: string) => ({
  onMouseEnter: (e: ReactMouseEvent<HTMLElement>) => !e.buttons && data.onHover(id, e.currentTarget),
  onMouseLeave: () => data.onHover(id, null),
});

export function BlockNodeView({ data, id }: NodeProps<BlockNode>) {
  const { node } = data;
  const kind = KIND_STYLE[node.kind] ?? KIND_STYLE.step;
  return (
    <div
      className={`ft-node flex h-full min-h-[40px] w-full flex-col justify-center border-[1.5px] px-3 py-2 text-center text-[13px] leading-snug shadow-sm ${kind}`}
      data-testid={`node-${id}`}
      {...hoverProps(data, id)}
    >
      <SideHandles />
      <div className="flex items-center justify-center gap-1.5">
        {node.kind === 'decision' && <span className="text-amber-500">◆</span>}
        <span className="whitespace-pre-line break-words font-medium">{node.label || <em className="text-zinc-400">untitled</em>}</span>
      </div>
      {(data.links > 0 || node.note) && (
        <div className="mt-1 flex items-center justify-center gap-1.5">
          <CodeBadge links={data.links} status={data.status} />
          {node.note && <span className="text-[10px] text-zinc-400">✎ note</span>}
        </div>
      )}
    </div>
  );
}

/** A sticky note: free multi-line text, edited in place with a double-click. */
export function NoteNodeView({ data, id, selected }: NodeProps<NoteNode>) {
  const { node } = data;
  const [draft, setDraft] = useState<string | null>(null);
  const commit = () => {
    if (draft !== null && draft !== node.label) data.onLabel(id, draft);
    setDraft(null);
  };
  return (
    <div
      className="ft-node ft-sticky flex h-full min-h-[72px] w-full flex-col px-3 py-2.5 text-left text-[13px] leading-[19px] text-yellow-950"
      data-testid={`node-${id}`}
      onDoubleClick={() => setDraft(node.label)}
      {...hoverProps(data, id)}
    >
      <NodeResizer isVisible={!!selected && draft === null} minWidth={100} minHeight={72} lineClassName="!border-yellow-500" handleClassName="!bg-yellow-500 !border-white" />
      <SideHandles />
      {draft === null ? (
        <div className="min-h-0 flex-1 overflow-y-auto whitespace-pre-wrap break-words">{node.label || <span className="text-yellow-800/50">Double-click to write…</span>}</div>
      ) : (
        <textarea
          autoFocus
          className="nodrag nopan nowheel min-h-0 w-full flex-1 resize-none bg-transparent outline-none"
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onFocus={(e) => e.target.setSelectionRange(e.target.value.length, e.target.value.length)}
          onBlur={commit}
          onDoubleClick={(e) => e.stopPropagation()}
          onKeyDown={(e) => {
            e.stopPropagation();
            if (e.key === 'Escape') setDraft(null);
            else if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) commit();
          }}
          data-testid={`note-editor-${id}`}
        />
      )}
      {data.links > 0 && (
        <div className="mt-1 shrink-0">
          <CodeBadge links={data.links} status={data.status} />
        </div>
      )}
    </div>
  );
}

export function GroupNodeView({ data, id, selected }: NodeProps<GroupNode>) {
  return (
    <div className="ft-node h-full w-full rounded-lg border-[1.5px] border-dashed border-blue-300 bg-blue-50/40" data-testid={`node-${id}`}>
      <NodeResizer isVisible={selected} minWidth={160} minHeight={100} lineClassName="!border-blue-400" handleClassName="!bg-blue-500 !border-white" />
      <SideHandles />
      <div className="flex w-fit max-w-full items-center gap-2 px-3 pt-2 text-[13px] font-semibold text-blue-900" {...hoverProps(data, id)}>
        {data.node.label || 'Group'}
        <CodeBadge links={data.links} status={data.status} />
        {data.node.note && <span className="text-[10px] font-normal text-blue-900/50">✎ note</span>}
      </div>
    </div>
  );
}

export const nodeTypes = { block: BlockNodeView, ftnote: NoteNodeView, ftgroup: GroupNodeView };

export type ArrowData = {
  label?: string;
  index: number;
  layout: EdgeLayout;
  /** A segment is being dragged (undefined = back to the automatic path); `done` on release. */
  onRoute: (index: number, route: EdgeRoute | undefined, done: boolean) => void;
  onSelect: (index: number) => void;
};
export type ArrowEdge = Edge<ArrowData, 'arrow'>;

/** Leave the connection dots at both ends free to grab. */
const END_GAP = 12;

/** The part of a segment that reacts to the mouse. */
function hitLine(g: Segment, first: boolean, last: boolean) {
  const len = Math.hypot(g.b.x - g.a.x, g.b.y - g.a.y) || 1;
  const gap = Math.min(END_GAP, len / 3);
  const ux = (g.b.x - g.a.x) / len;
  const uy = (g.b.y - g.a.y) / len;
  const a = first ? { x: g.a.x + ux * gap, y: g.a.y + uy * gap } : g.a;
  const b = last ? { x: g.b.x - ux * gap, y: g.b.y - uy * gap } : g.b;
  return `M ${a.x} ${a.y} L ${b.x} ${b.y}`;
}

/** Stepped arrow: grab any segment (no need to select it first) and it follows the cursor, the rest stretches along. */
export function ArrowEdgeView(props: EdgeProps<ArrowEdge>) {
  const { sourceX, sourceY, targetX, targetY, sourcePosition, targetPosition, data, selected, markerEnd, style, id } = props;
  const { getZoom } = useReactFlow();
  const s: End = { x: sourceX, y: sourceY, side: sourcePosition as Side };
  const t: End = { x: targetX, y: targetY, side: targetPosition as Side };
  const bends = simplifyBends(s, t, bendsOf(s, t, data?.layout));
  const segments = segmentsOf(s, t, bends);
  const mid = midpoint(segments);
  const dataRef = useRef(data);
  dataRef.current = data;

  // Listen on the window so the drag survives leaving the thin line.
  const startDrag = (e: ReactPointerEvent, g: Segment) => {
    if (!data || e.button !== 0) return;
    e.stopPropagation();
    const from = { x: e.clientX, y: e.clientY };
    const zoom = getZoom();
    const grabbed = grabSegment(s, t, bends, g.index);
    const cls = g.moves === 'x' ? 'dragging-x' : 'dragging-y';
    let moved = false;
    const emit = (ev: PointerEvent, done: boolean) => {
      const delta = (g.moves === 'x' ? ev.clientX - from.x : ev.clientY - from.y) / zoom;
      const next = dragSegment(s, t, grabbed, g.a[g.moves] + delta, 6 / zoom);
      dataRef.current?.onRoute(dataRef.current.index, toRoute(s, t, next), done);
    };
    const move = (ev: PointerEvent) => {
      if (!moved) {
        if (Math.hypot(ev.clientX - from.x, ev.clientY - from.y) < 3) return;
        moved = true;
        document.body.classList.add(cls);
        dataRef.current?.onSelect(dataRef.current.index);
      }
      emit(ev, false);
    };
    const up = (ev: PointerEvent) => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', up);
      document.body.classList.remove(cls);
      if (moved) emit(ev, true);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', up);
  };
  const reset = () => data?.onRoute(data.index, undefined, true);

  return (
    <>
      <BaseEdge id={id} path={roundedPath(pathPoints(s, t, bends))} markerEnd={markerEnd} style={style} interactionWidth={0} />
      {segments.map((g, i) => (
        <path
          key={i}
          d={hitLine(g, i === 0, i === segments.length - 1)}
          className={`ft-segment nodrag nopan ${g.moves === 'x' ? 'cursor-ew-resize' : 'cursor-ns-resize'}`}
          onPointerDown={(e) => startDrag(e, g)}
          onDoubleClick={reset}
          data-testid={`edge-${data?.index}-segment-${i}`}
        />
      ))}
      {selected &&
        segments
          .filter((g) => Math.hypot(g.b.x - g.a.x, g.b.y - g.a.y) > 36)
          .map((g) => {
            const [w, h] = g.moves === 'x' ? [5, 16] : [16, 5];
            return <rect key={g.index} className="ft-grip" x={(g.a.x + g.b.x) / 2 - w / 2} y={(g.a.y + g.b.y) / 2 - h / 2} width={w} height={h} rx={2.5} />;
          })}
      {data?.label && (
        <EdgeLabelRenderer>
          <div
            className={`nodrag nopan absolute ${mid.segment.moves === 'x' ? 'cursor-ew-resize' : 'cursor-ns-resize'}`}
            style={{ transform: `translate(-50%, -50%) translate(${mid.x}px, ${mid.y}px)`, pointerEvents: 'all' }}
            onPointerDown={(e) => startDrag(e, mid.segment)}
            onClick={() => data.onSelect(data.index)}
            onDoubleClick={reset}
            title="Drag to move this arrow · double-click to reset"
            data-testid={`edge-handle-${data.index}`}
          >
            <span className={`block rounded px-1 py-px text-[11px] font-semibold ${selected ? 'bg-blue-600 text-white' : 'bg-zinc-100 text-zinc-700'}`}>{data.label}</span>
          </div>
        </EdgeLabelRenderer>
      )}
    </>
  );
}

export const edgeTypes = { arrow: ArrowEdgeView };
