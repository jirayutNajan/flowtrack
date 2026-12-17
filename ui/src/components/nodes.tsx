import { useRef, type PointerEvent as ReactPointerEvent } from 'react';
import {
  BaseEdge,
  EdgeLabelRenderer,
  Handle,
  NodeResizer,
  Position,
  getSmoothStepPath,
  useViewport,
  type Edge,
  type EdgeProps,
  type Node,
  type NodeProps,
} from '@xyflow/react';
import type { FlowNode, RefStatus, Side } from '../api';
import { detourPath } from '../layout';

export type BlockData = {
  node: FlowNode;
  /** Worst status among this node's code links. */
  status?: RefStatus;
  links: number;
  onResized?: (id: string, box: { x: number; y: number; width: number; height: number }) => void;
};
export type BlockNode = Node<BlockData, 'block'>;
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
  note: 'rounded-sm bg-yellow-50 border-yellow-300 border-dashed text-yellow-950 italic',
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

export function BlockNodeView({ data, id }: NodeProps<BlockNode>) {
  const { node } = data;
  const kind = KIND_STYLE[node.kind] ?? KIND_STYLE.step;
  return (
    <div
      className={`ft-node flex h-full min-h-[40px] w-full flex-col justify-center border-[1.5px] px-3 py-2 text-center text-[13px] leading-snug shadow-sm ${kind}`}
      data-testid={`node-${id}`}
    >
      <SideHandles />
      <div className="flex items-center justify-center gap-1.5">
        {node.kind === 'decision' && <span className="text-amber-500">◆</span>}
        <span className="break-words font-medium">{node.label || <em className="text-zinc-400">untitled</em>}</span>
      </div>
      {(data.links > 0 || node.note) && (
        <div className="mt-1 flex items-center justify-center gap-1.5">
          <CodeBadge links={data.links} status={data.status} />
          {node.note && (
            <span className="text-[10px] text-zinc-400" title={node.note}>
              ✎ note
            </span>
          )}
        </div>
      )}
    </div>
  );
}

export function GroupNodeView({ data, id, selected }: NodeProps<GroupNode>) {
  return (
    <div className="ft-node h-full w-full rounded-lg border-[1.5px] border-dashed border-blue-300 bg-blue-50/40" data-testid={`node-${id}`}>
      <NodeResizer
        isVisible={selected}
        minWidth={160}
        minHeight={100}
        lineClassName="!border-blue-400"
        handleClassName="!bg-blue-500 !border-white"
        onResizeEnd={(_, p) => data.onResized?.(id, { x: p.x, y: p.y, width: p.width, height: p.height })}
      />
      <SideHandles />
      <div className="flex items-center gap-2 px-3 pt-2 text-[13px] font-semibold text-blue-900">
        {data.node.label || 'Group'}
        <CodeBadge links={data.links} status={data.status} />
      </div>
    </div>
  );
}

export const nodeTypes = { block: BlockNodeView, ftgroup: GroupNodeView };

export type ArrowData = {
  label?: string;
  index: number;
  dx: number;
  dy: number;
  /** Drag the middle of the arrow; `done` on release. */
  onBend: (index: number, dx: number, dy: number, done: boolean) => void;
  onSelect: (index: number) => void;
};
export type ArrowEdge = Edge<ArrowData, 'arrow'>;

/** Stepped arrow whose middle segment can be dragged (stored as dx/dy in the layout file). */
export function ArrowEdgeView(props: EdgeProps<ArrowEdge>) {
  const { sourceX, sourceY, targetX, targetY, sourcePosition, targetPosition, data, selected, markerEnd, style, id } = props;
  const { zoom } = useViewport();
  const dx = data?.dx ?? 0;
  const dy = data?.dy ?? 0;
  const detour = detourPath(
    { x: sourceX, y: sourceY, side: sourcePosition as Side },
    { x: targetX, y: targetY, side: targetPosition as Side },
    dx,
    dy,
  );
  const [stepPath, stepX, stepY] = getSmoothStepPath({
    sourceX,
    sourceY,
    sourcePosition,
    targetX,
    targetY,
    targetPosition,
    borderRadius: 8,
    offset: 20,
    centerX: (sourceX + targetX) / 2 + dx,
    centerY: (sourceY + targetY) / 2 + dy,
  });
  const path = detour?.path ?? stepPath;
  const labelX = detour?.labelX ?? stepX;
  const labelY = detour?.labelY ?? stepY;
  const dataRef = useRef(data);
  dataRef.current = data;

  // Drag the middle: listen on the window so the drag survives leaving the small handle.
  const onPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!data || e.button !== 0) return;
    e.stopPropagation();
    e.preventDefault();
    if (!selected) return data.onSelect(data.index);
    const start = { x: e.clientX, y: e.clientY, dx, dy };
    const at = (ev: PointerEvent): [number, number] => [start.dx + (ev.clientX - start.x) / zoom, start.dy + (ev.clientY - start.y) / zoom];
    const move = (ev: PointerEvent) => dataRef.current && dataRef.current.onBend(dataRef.current.index, ...at(ev), false);
    const up = (ev: PointerEvent) => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      if (ev.clientX !== start.x || ev.clientY !== start.y) dataRef.current?.onBend(dataRef.current.index, ...at(ev), true);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };

  return (
    <>
      <BaseEdge id={id} path={path} markerEnd={markerEnd} style={style} interactionWidth={16} />
      {(data?.label || selected) && (
        <EdgeLabelRenderer>
          <div
            className={`nodrag nopan absolute flex items-center justify-center ${selected ? 'cursor-move' : 'cursor-pointer'}`}
            style={{ transform: `translate(-50%, -50%) translate(${labelX}px, ${labelY}px)`, pointerEvents: 'all' }}
            onPointerDown={onPointerDown}
            onDoubleClick={() => data?.onBend(data.index, 0, 0, true)}
            title={selected ? 'Drag to move this arrow · double-click to reset' : undefined}
            data-testid={`edge-handle-${data?.index}`}
          >
            {data?.label ? (
              <span className={`rounded px-1 py-px text-[11px] font-semibold ${selected ? 'bg-blue-600 text-white' : 'bg-zinc-100 text-zinc-700'}`}>{data.label}</span>
            ) : (
              <span className="block h-3 w-3 rounded-full border-2 border-white bg-blue-600 shadow" />
            )}
          </div>
        </EdgeLabelRenderer>
      )}
    </>
  );
}

export const edgeTypes = { arrow: ArrowEdgeView };
