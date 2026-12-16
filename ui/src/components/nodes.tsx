import { Handle, NodeResizer, Position, type Node, type NodeProps } from '@xyflow/react';
import type { FlowNode, RefStatus } from '../api';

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

export function BlockNodeView({ data, id }: NodeProps<BlockNode>) {
  const { node } = data;
  const kind = KIND_STYLE[node.kind] ?? KIND_STYLE.step;
  return (
    <div
      className={`ft-node flex h-full min-h-[40px] w-full flex-col justify-center border-[1.5px] px-3 py-2 text-center text-[13px] leading-snug shadow-sm ${kind}`}
      data-testid={`node-${id}`}
    >
      <Handle type="target" position={Position.Top} />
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
      <Handle type="source" position={Position.Bottom} />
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
      <Handle type="target" position={Position.Top} />
      <div className="flex items-center gap-2 px-3 pt-2 text-[13px] font-semibold text-blue-900">
        {data.node.label || 'Group'}
        <CodeBadge links={data.links} status={data.status} />
      </div>
      <Handle type="source" position={Position.Bottom} />
    </div>
  );
}

export const nodeTypes = { block: BlockNodeView, ftgroup: GroupNodeView };
