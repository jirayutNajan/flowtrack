import { useState, type DragEvent, type ReactNode } from 'react';
import type { AppState } from '../api';
import { MIME_TAB, hasType, readTabDrag, type TabDrag } from '../dnd';
import type { EditorGroup as Group } from '../workbench';
import { Icon } from './ui';

type Zone = 'left' | 'right' | 'center';

interface Props {
  index: number;
  group: Group;
  focused: boolean;
  state: AppState;
  onFocus: () => void;
  onActivate: (id: string) => void;
  onClose: (id: string) => void;
  /** Drop on the tab strip (reorder / move here) at `at`. */
  onMoveTab: (drag: TabDrag, at?: number) => void;
  /** Drop on the left/right edge of the editor: new group beside this one. */
  onSplitDrop: (drag: TabDrag, side: 'left' | 'right') => void;
  /** Split button: open the active flow again in a new group on the right. */
  onSplit: () => void;
  onNewFlow: () => void;
  children: ReactNode;
}

/** One editor group: a tab strip of open flows + the canvas of the active one. */
export function EditorGroupView(props: Props) {
  const { group, state, index } = props;
  const [insertAt, setInsertAt] = useState<number | null>(null);
  const [zone, setZone] = useState<Zone | null>(null);
  const entryOf = (id: string) => state.flows.find((f) => f.flow.id === id);

  const tabDragOver = (e: DragEvent, i: number) => {
    if (!hasType(e.dataTransfer, MIME_TAB)) return;
    e.preventDefault();
    e.stopPropagation();
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
    setInsertAt(e.clientX < r.left + r.width / 2 ? i : i + 1);
  };
  const stripDrop = (e: DragEvent) => {
    const d = readTabDrag(e.dataTransfer);
    const at = insertAt ?? group.tabs.length;
    setInsertAt(null);
    if (!d) return;
    e.preventDefault();
    props.onMoveTab(d, at);
  };

  const bodyDragOver = (e: DragEvent) => {
    if (!hasType(e.dataTransfer, MIME_TAB)) return;
    e.preventDefault();
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
    const x = (e.clientX - r.left) / r.width;
    setZone(x < 0.25 ? 'left' : x > 0.75 ? 'right' : 'center');
  };
  const bodyDrop = (e: DragEvent) => {
    const d = readTabDrag(e.dataTransfer);
    const z = zone;
    setZone(null);
    if (!d || !z) return;
    e.preventDefault();
    if (z === 'center') props.onMoveTab(d);
    else props.onSplitDrop(d, z);
  };

  return (
    <section className="flex min-w-0 flex-1 flex-col border-l border-zinc-200 first:border-l-0" onPointerDownCapture={props.onFocus} data-testid={`group-${index}`}>
      <div
        className="flex h-9 shrink-0 items-stretch border-b border-zinc-200 bg-zinc-50"
        onDragOver={(e) => {
          if (!hasType(e.dataTransfer, MIME_TAB)) return;
          e.preventDefault();
          if (e.target === e.currentTarget || (e.target as HTMLElement).dataset.stripFill) setInsertAt(group.tabs.length);
        }}
        onDragLeave={(e) => !(e.currentTarget as HTMLElement).contains(e.relatedTarget as Node) && setInsertAt(null)}
        onDrop={stripDrop}
      >
        <nav className="flex min-w-0 flex-1 items-stretch overflow-x-auto" data-testid="tabs" role="tablist">
          {group.tabs.map((id, i) => {
            const e = entryOf(id);
            const active = id === group.active;
            return (
              <div
                key={id}
                role="tab"
                aria-selected={active}
                draggable
                onDragStart={(ev) => {
                  ev.dataTransfer.setData(MIME_TAB, JSON.stringify({ id, group: index } satisfies TabDrag));
                  ev.dataTransfer.effectAllowed = 'move';
                }}
                onDragOver={(ev) => tabDragOver(ev, i)}
                onClick={() => props.onActivate(id)}
                onAuxClick={(ev) => ev.button === 1 && props.onClose(id)}
                className={`group relative flex max-w-[220px] shrink-0 cursor-pointer items-center gap-1.5 border-r border-zinc-200 pl-3 pr-1.5 text-[13px] ${
                  active ? `bg-white text-zinc-900 ${props.focused ? 'shadow-[inset_0_2px_0_#2563eb]' : 'shadow-[inset_0_2px_0_#a1a1aa]'}` : 'text-zinc-500 hover:bg-zinc-100'
                }`}
                title={e ? `${e.flow.title}\n.flowtrack/flows/${e.folder ? `${e.folder}/` : ''}${id}.yaml` : id}
                data-testid={`tab-${id}`}
              >
                {insertAt === i && <span className="absolute inset-y-1 -left-px w-0.5 bg-blue-500" />}
                {insertAt === i + 1 && i === group.tabs.length - 1 && <span className="absolute inset-y-1 -right-px w-0.5 bg-blue-500" />}
                <Icon name="flow" className="h-3.5 w-3.5 shrink-0 text-blue-600" />
                <span className="truncate">{e?.flow.title ?? id}</span>
                {e && e.check.outdated > 0 && (
                  <span className="rounded-full bg-red-100 px-1.5 text-[10px] font-bold text-red-700" title={`${e.check.outdated} outdated code link(s)`} data-testid="tab-outdated">
                    {e.check.outdated}
                  </span>
                )}
                <button
                  className={`rounded p-0.5 hover:bg-zinc-200 ${active ? 'text-zinc-600' : 'text-transparent group-hover:text-zinc-500'}`}
                  onClick={(ev) => {
                    ev.stopPropagation();
                    props.onClose(id);
                  }}
                  title="Close"
                  aria-label={`Close ${e?.flow.title ?? id}`}
                  data-testid="tab-close"
                >
                  <Icon name="close" className="h-3 w-3" />
                </button>
              </div>
            );
          })}
          <div className="min-w-6 flex-1" data-strip-fill="1" />
        </nav>
        {group.active && (
          <button className="shrink-0 px-2 text-zinc-500 hover:bg-zinc-100 hover:text-zinc-800" title="Split editor right (⌘/Ctrl+\)" onClick={props.onSplit} data-testid="split-editor">
            <Icon name="split" className="h-4 w-4" />
          </button>
        )}
      </div>
      <div className="relative min-h-0 flex-1" onDragOver={bodyDragOver} onDragLeave={(e) => !(e.currentTarget as HTMLElement).contains(e.relatedTarget as Node) && setZone(null)} onDrop={bodyDrop}>
        {group.active ? (
          props.children
        ) : (
          <div className="grid h-full place-items-center p-8 text-center">
            <div className="max-w-sm">
              {state.flows.length ? (
                <p className="text-sm text-zinc-600">Open a flow from the Flows view, or drag one here.</p>
              ) : (
                <>
                  <h2 className="font-semibold">No flows yet</h2>
                  <p className="mt-1 text-sm text-zinc-600">
                    Draw your first flow — blocks and arrows, the way you think about it. Then ask your AI agent to{' '}
                    <em>describe</em> it: notes, code links and tables.
                  </p>
                </>
              )}
              <button className="mt-3 rounded bg-blue-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-blue-700" onClick={props.onNewFlow}>
                + New flow
              </button>
            </div>
          </div>
        )}
        {zone && (
          <div
            className="pointer-events-none absolute inset-y-0 z-40 bg-blue-500/15 outline outline-2 -outline-offset-2 outline-blue-500/50 transition-all"
            style={zone === 'left' ? { left: 0, width: '50%' } : zone === 'right' ? { right: 0, width: '50%' } : { left: 0, right: 0 }}
            data-testid="drop-zone"
          />
        )}
      </div>
    </section>
  );
}
