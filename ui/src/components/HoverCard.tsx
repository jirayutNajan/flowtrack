import { useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { FlowNode } from '../api';
import { CodePreview } from './CodePreview';

const WIDTH = 460;
const GAP = 10;

export interface HoverTarget {
  id: string;
  /** Screen rectangle of the block. */
  rect: DOMRect;
}

/** What a block's hover card would show; nothing to show → no card. A sticky note's text is already visible. */
export const hasHoverInfo = (n: FlowNode | undefined) => !!n && (!!n.code?.length || (n.kind !== 'note' && !!n.note));

/** Note + code of the block under the mouse, beside it. The mouse can move into the card (to scroll or open the editor). */
export function HoverCard({ target, node, onEnter, onLeave, onError }: { target: HoverTarget; node: FlowNode; onEnter: () => void; onLeave: () => void; onError: (m: string) => void }) {
  const [active, setActive] = useState(0);
  const refs = node.code ?? [];
  const ref = refs[Math.min(active, refs.length - 1)];
  const box = useRef<HTMLDivElement>(null);
  const [height, setHeight] = useState(0);

  // The preview loads later and changes the height: keep the card on screen.
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const measure = () => setHeight(el.offsetHeight);
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const { rect } = target;
  const fitsRight = rect.right + GAP + WIDTH <= window.innerWidth - 8;
  const fitsLeft = rect.left - GAP - WIDTH >= 8;
  const beside = fitsRight || fitsLeft;
  const left = fitsRight ? rect.right + GAP : fitsLeft ? rect.left - GAP - WIDTH : Math.max(8, Math.min(rect.left, window.innerWidth - WIDTH - 8));
  const below = rect.bottom + GAP + height <= window.innerHeight - 8;
  const wanted = beside ? rect.top : below ? rect.bottom + GAP : rect.top - GAP - height;
  const top = Math.max(8, Math.min(wanted, window.innerHeight - height - 8));

  return createPortal(
    <div
      ref={box}
      className="fixed z-40 flex max-h-[min(460px,90vh)] flex-col overflow-hidden rounded-lg border border-zinc-300 bg-white shadow-xl"
      style={{ left, top, width: WIDTH, maxWidth: 'calc(100vw - 16px)' }}
      onMouseEnter={onEnter}
      onMouseLeave={onLeave}
      data-testid="hover-card"
    >
      <div className="truncate border-b border-zinc-200 px-3 py-1.5 text-xs font-semibold text-zinc-700">{node.label.split('\n')[0] || node.id}</div>
      {node.kind !== 'note' && node.note && (
        <div className="max-h-40 shrink-0 overflow-y-auto whitespace-pre-wrap px-3 py-2 text-[13px] leading-snug text-zinc-700" data-testid="hover-note">
          {node.note}
        </div>
      )}
      {ref && (
        <div className="min-h-0 p-2">
          {refs.length > 1 && (
            <div className="mb-1.5 flex flex-wrap gap-1">
              {refs.map((r, i) => (
                <button
                  key={i}
                  className={`max-w-full truncate rounded px-1.5 py-0.5 font-mono text-[10px] ${r === ref ? 'bg-blue-600 text-white' : 'bg-zinc-100 text-zinc-600 hover:bg-zinc-200'}`}
                  onClick={() => setActive(i)}
                  title={r.file}
                >
                  {r.file.split('/').pop()}:{r.lines.join('-')}
                </button>
              ))}
            </div>
          )}
          <CodePreview codeRef={ref} onError={onError} maxHeight={220} />
        </div>
      )}
    </div>,
    document.body,
  );
}
