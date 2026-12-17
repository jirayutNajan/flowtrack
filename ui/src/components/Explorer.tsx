import { useRef, useState, type DragEvent, type ReactNode } from 'react';
import type { AppState, FlowEntry } from '../api';
import { MIME_FOLDER, MIME_TAB, hasType, readTabDrag } from '../dnd';
import { ContextMenu, Icon, type MenuItem } from './ui';

interface Props {
  state: AppState;
  activeId: string | null;
  /** Start with a "new flow" input at the top level (from "+ New flow" elsewhere). */
  startNewFlow?: boolean;
  collapsed: string[];
  onToggle: (folder: string) => void;
  onCollapseAll: () => void;
  onOpen: (id: string, side?: boolean) => void;
  onCreateFlow: (title: string, folder: string) => void;
  onCreateFolder: (path: string) => void;
  onRenameFolder: (from: string, to: string) => void;
  onDeleteFolder: (path: string) => void;
  onMoveFlow: (id: string, folder: string) => void;
  onRenameTitle: (id: string, title: string) => void;
  flowMenu: (id: string) => (MenuItem | 'sep')[];
}

type Editing = { kind: 'new-flow' | 'new-folder'; parent: string } | { kind: 'rename-folder'; path: string } | { kind: 'rename-flow'; id: string } | null;

const parentOf = (p: string) => (p.includes('/') ? p.slice(0, p.lastIndexOf('/')) : '');
const baseName = (p: string) => p.slice(p.lastIndexOf('/') + 1);
const join = (a: string, b: string) => (a ? `${a}/${b}` : b);

/** The "Flows" view: every flow as a file tree with folders, like an editor's explorer. */
export function Explorer(props: Props) {
  const { state, collapsed } = props;
  const [editing, setEditing] = useState<Editing>(props.startNewFlow ? { kind: 'new-flow', parent: '' } : null);
  const [selFolder, setSelFolder] = useState('');
  const [menu, setMenu] = useState<{ x: number; y: number; items: (MenuItem | 'sep')[] } | null>(null);
  const [dropTarget, setDropTarget] = useState<string | null>(null);

  const subfolders = (parent: string) => state.folders.filter((f) => parentOf(f) === parent);
  const flowsIn = (folder: string) => state.flows.filter((e) => e.folder === folder).sort((a, b) => a.flow.title.localeCompare(b.flow.title));
  const isOpen = (folder: string) => !collapsed.includes(folder);
  const newIn = (kind: 'new-flow' | 'new-folder', parent: string) => {
    if (parent && !isOpen(parent)) props.onToggle(parent);
    setEditing({ kind, parent });
  };

  // ---- drag & drop: flows and folders into folders (or the top level)
  const canDrop = (e: DragEvent) => hasType(e.dataTransfer, MIME_TAB) || hasType(e.dataTransfer, MIME_FOLDER);
  const dropOn = (folder: string) => ({
    onDragOver: (e: DragEvent) => {
      if (!canDrop(e)) return;
      e.preventDefault();
      e.stopPropagation();
      e.dataTransfer.dropEffect = 'move';
      setDropTarget(folder);
    },
    onDragLeave: (e: DragEvent) => {
      if (!(e.currentTarget as HTMLElement).contains(e.relatedTarget as Node)) setDropTarget((t) => (t === folder ? null : t));
    },
    onDrop: (e: DragEvent) => {
      e.preventDefault();
      e.stopPropagation();
      setDropTarget(null);
      const src = e.dataTransfer.getData(MIME_FOLDER);
      if (src) {
        if (folder === src || folder.startsWith(`${src}/`) || parentOf(src) === folder) return;
        props.onRenameFolder(src, join(folder, baseName(src)));
        return;
      }
      const tab = readTabDrag(e.dataTransfer);
      const entry = tab && state.flows.find((f) => f.flow.id === tab.id);
      if (entry && entry.folder !== folder) props.onMoveFlow(entry.flow.id, folder);
    },
  });

  const folderMenu = (path: string): (MenuItem | 'sep')[] => [
    { label: 'New flow here…', onClick: () => newIn('new-flow', path), testId: 'menu-new-flow' },
    { label: 'New folder here…', onClick: () => newIn('new-folder', path) },
    'sep',
    { label: 'Rename folder', onClick: () => setEditing({ kind: 'rename-folder', path }), testId: 'menu-rename-folder' },
    { label: 'Delete folder (flows move up)', danger: true, onClick: () => props.onDeleteFolder(path), testId: 'menu-delete-folder' },
  ];

  const inlineInput = (depth: number, initial: string, placeholder: string, onDone: (v: string) => void, icon: 'flow' | 'folder') => (
    <InlineInput depth={depth} initial={initial} placeholder={placeholder} icon={icon} onDone={(v) => (setEditing(null), v && v !== initial && onDone(v))} />
  );

  const renderNew = (parent: string, depth: number): ReactNode => {
    if (!editing || !('parent' in editing) || editing.parent !== parent) return null;
    return editing.kind === 'new-folder'
      ? inlineInput(depth, '', 'Folder name', (v) => props.onCreateFolder(join(parent, v)), 'folder')
      : inlineInput(depth, '', 'Flow title, e.g. Issue receipt', (v) => props.onCreateFlow(v, parent), 'flow');
  };

  const flowRow = (e: FlowEntry, depth: number) => {
    const active = e.flow.id === props.activeId;
    if (editing?.kind === 'rename-flow' && editing.id === e.flow.id)
      return <div key={e.flow.id}>{inlineInput(depth, e.flow.title, 'Flow title', (v) => props.onRenameTitle(e.flow.id, v), 'flow')}</div>;
    return (
      <div
        key={e.flow.id}
        role="treeitem"
        aria-selected={active}
        draggable
        onDragStart={(ev) => {
          ev.dataTransfer.setData(MIME_TAB, JSON.stringify({ id: e.flow.id, group: -1 }));
          ev.dataTransfer.effectAllowed = 'copyMove';
        }}
        onClick={() => {
          setSelFolder(e.folder);
          props.onOpen(e.flow.id);
        }}
        onContextMenu={(ev) => {
          ev.preventDefault();
          setMenu({
            x: ev.clientX,
            y: ev.clientY,
            items: [
              { label: 'Open', onClick: () => props.onOpen(e.flow.id) },
              { label: 'Open to the side', onClick: () => props.onOpen(e.flow.id, true), testId: 'menu-open-side' },
              'sep',
              { label: 'Rename title', onClick: () => setEditing({ kind: 'rename-flow', id: e.flow.id }), testId: 'menu-rename-flow' },
              ...props.flowMenu(e.flow.id),
            ],
          });
        }}
        className={`flex cursor-pointer items-center gap-1.5 py-[3px] pr-2 text-[13px] ${active ? 'bg-blue-100 text-zinc-900' : 'text-zinc-700 hover:bg-zinc-200/60'}`}
        style={{ paddingLeft: 8 + depth * 12 + 14 }}
        title={`${e.flow.title}\n.flowtrack/flows/${e.folder ? `${e.folder}/` : ''}${e.flow.id}.yaml`}
        data-testid={`tree-flow-${e.flow.id}`}
      >
        <Icon name="flow" className="h-4 w-4 shrink-0 text-blue-600" />
        <span className="min-w-0 flex-1 truncate">{e.flow.title}</span>
        {e.check.outdated > 0 && (
          <span className="rounded-full bg-red-100 px-1.5 text-[10px] font-bold text-red-700" title={`${e.check.outdated} outdated code link(s)`}>
            {e.check.outdated}
          </span>
        )}
      </div>
    );
  };

  const folderRow = (path: string, depth: number): ReactNode => {
    const open = isOpen(path);
    const renaming = editing?.kind === 'rename-folder' && editing.path === path;
    return (
      <div key={path} role="group" {...dropOn(path)} className={dropTarget === path ? 'bg-blue-50 outline outline-1 -outline-offset-1 outline-blue-400' : ''}>
        {renaming ? (
          inlineInput(depth, baseName(path), 'Folder name', (v) => props.onRenameFolder(path, join(parentOf(path), v)), 'folder')
        ) : (
          <div
            role="treeitem"
            aria-expanded={open}
            draggable
            onDragStart={(ev) => {
              ev.dataTransfer.setData(MIME_FOLDER, path);
              ev.dataTransfer.effectAllowed = 'move';
            }}
            onClick={() => {
              setSelFolder(path);
              props.onToggle(path);
            }}
            onContextMenu={(ev) => {
              ev.preventDefault();
              setSelFolder(path);
              setMenu({ x: ev.clientX, y: ev.clientY, items: folderMenu(path) });
            }}
            className={`flex cursor-pointer items-center gap-1 py-[3px] pr-2 text-[13px] text-zinc-800 hover:bg-zinc-200/60 ${selFolder === path ? 'font-medium' : ''}`}
            style={{ paddingLeft: 8 + depth * 12 }}
            data-testid={`tree-folder-${path}`}
          >
            <Icon name="chevron" className={`h-3.5 w-3.5 shrink-0 text-zinc-500 transition-transform ${open ? 'rotate-90' : ''}`} />
            <Icon name="folder" className="h-4 w-4 shrink-0 text-amber-500" />
            <span className="truncate">{baseName(path)}</span>
          </div>
        )}
        {open && (
          <>
            {renderNew(path, depth + 1)}
            {subfolders(path).map((f) => folderRow(f, depth + 1))}
            {flowsIn(path).map((e) => flowRow(e, depth + 1))}
          </>
        )}
      </div>
    );
  };

  const target = selFolder && state.folders.includes(selFolder) ? selFolder : '';

  return (
    <div className="flex h-full flex-col" data-testid="explorer">
      <div className="flex items-center justify-between px-4 py-2">
        <h3 className="text-[11px] font-semibold uppercase tracking-wider text-zinc-500">Flows</h3>
        <div className="flex gap-0.5 text-zinc-500">
          <IconButton icon="newFile" title={`New flow${target ? ` in ${target}` : ''}`} onClick={() => newIn('new-flow', target)} testId="explorer-new-flow" />
          <IconButton icon="newFolder" title={`New folder${target ? ` in ${target}` : ''}`} onClick={() => newIn('new-folder', target)} testId="explorer-new-folder" />
          <IconButton icon="collapse" title="Collapse all folders" onClick={props.onCollapseAll} />
        </div>
      </div>
      <div
        role="tree"
        className={`min-h-0 flex-1 overflow-y-auto pb-6 ${dropTarget === '' ? 'bg-blue-50' : ''}`}
        {...dropOn('')}
        onClick={(e) => e.target === e.currentTarget && setSelFolder('')}
        onContextMenu={(e) => {
          if (e.target !== e.currentTarget) return;
          e.preventDefault();
          setSelFolder('');
          setMenu({
            x: e.clientX,
            y: e.clientY,
            items: [
              { label: 'New flow…', onClick: () => newIn('new-flow', '') },
              { label: 'New folder…', onClick: () => newIn('new-folder', '') },
            ],
          });
        }}
      >
        {renderNew('', 0)}
        {subfolders('').map((f) => folderRow(f, 0))}
        {flowsIn('').map((e) => flowRow(e, 0))}
        {!state.flows.length && !state.folders.length && !editing && (
          <p className="px-4 py-2 text-xs text-zinc-500">
            No flows yet.{' '}
            <button className="text-blue-700 hover:underline" onClick={() => newIn('new-flow', '')}>
              Create one
            </button>
            .
          </p>
        )}
      </div>
      {menu && <ContextMenu x={menu.x} y={menu.y} items={menu.items} onClose={() => setMenu(null)} />}
    </div>
  );
}

function InlineInput(props: { depth: number; initial: string; placeholder: string; icon: 'flow' | 'folder'; onDone: (v: string | null) => void }) {
  const done = useRef(false);
  const finish = (v: string | null) => {
    if (done.current) return;
    done.current = true;
    props.onDone(v);
  };
  return (
    <div className="flex items-center gap-1 py-0.5 pr-2" style={{ paddingLeft: 8 + props.depth * 12 + 14 }}>
      <Icon name={props.icon} className="h-4 w-4 shrink-0 text-zinc-400" />
      <input
        autoFocus
        defaultValue={props.initial}
        placeholder={props.placeholder}
        className="min-w-0 flex-1 rounded-sm border border-blue-500 bg-white px-1 py-px text-[13px] outline-none"
        onFocus={(e) => e.target.select()}
        onKeyDown={(e) => {
          if (e.key === 'Enter') finish(e.currentTarget.value.trim());
          else if (e.key === 'Escape') finish(null);
        }}
        onBlur={(e) => finish(e.currentTarget.value.trim())}
        data-testid="tree-input"
      />
    </div>
  );
}

function IconButton({ icon, title, onClick, testId }: { icon: 'newFile' | 'newFolder' | 'collapse'; title: string; onClick: () => void; testId?: string }) {
  return (
    <button className="rounded p-1 hover:bg-zinc-200 hover:text-zinc-800" title={title} aria-label={title} onClick={onClick} data-testid={testId}>
      <Icon name={icon} className="h-4 w-4" />
    </button>
  );
}
