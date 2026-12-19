import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ReactFlowProvider, type Viewport } from '@xyflow/react';
import { api, ApiError, type AppState, type DbSchema, type EdgeLayout, type Flow, type FlowNode, type Layout, type NodeKind } from './api';
import { DatabaseView } from './components/DatabaseView';
import { DbTablePanel } from './components/DbTablePanel';
import { EditorGroupView } from './components/EditorGroup';
import { Explorer } from './components/Explorer';
import { FindView } from './components/FindView';
import { FlowCanvas, type Selection } from './components/FlowCanvas';
import { FlowDetails } from './components/FlowDetails';
import { Inspector } from './components/Inspector';
import { QuickOpen } from './components/QuickOpen';
import { SettingsView } from './components/SettingsView';
import { Icon, Sash, type MenuItem } from './components/ui';
import { findTable as lookupTable, listTables } from './db';
import { edgeKey, normalizeLayout, reparentLayout } from './layout';
import {
  DEFAULT_WORKBENCH,
  activeFlow,
  closeTab,
  loadWorkbench,
  moveTab,
  openTab,
  saveWorkbench,
  splitTo,
  syncTabs,
  type ViewId,
  type Workbench,
} from './workbench';

const DEFAULT_LABEL: Record<NodeKind, string> = {
  start: 'Start',
  step: 'New step',
  decision: 'Condition?',
  end: 'End',
  note: '',
  group: 'Group',
};

const currentHash = () => decodeURIComponent(location.hash.replace(/^#\/?/, ''));
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/** Drop edges/parents that point at nodes that no longer exist. */
function tidy(flow: Flow): Flow {
  const ids = new Set(flow.nodes.map((n) => n.id));
  const groups = new Set(flow.nodes.filter((n) => n.kind === 'group').map((n) => n.id));
  return {
    ...flow,
    nodes: flow.nodes.map((n) => (n.parent && (!groups.has(n.parent) || n.parent === n.id) ? { ...n, parent: undefined } : n)),
    edges: flow.edges.filter((e) => ids.has(e.from) && ids.has(e.to)),
  };
}

const VIEWS: { id: ViewId; icon: 'details' | 'files' | 'search' | 'database'; title: string }[] = [
  { id: 'details', icon: 'details', title: 'Flow — details of the open flow' },
  { id: 'explorer', icon: 'files', title: 'Flows — all flows and folders' },
  { id: 'find', icon: 'search', title: 'Find — search, flows by table' },
  { id: 'database', icon: 'database', title: 'Database — tables read from your schema files' },
];

export function App() {
  const [state, setState] = useState<AppState | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [toast, setToast] = useState<{ msg: string; kind: 'error' | 'info' } | null>(null);
  const [wb, setWb] = useState<Workbench>(DEFAULT_WORKBENCH);
  const [wbKey, setWbKey] = useState<string | null>(null);
  const [selections, setSelections] = useState<Record<string, Selection>>({});
  const [findTable, setFindTable] = useState('');
  const [schema, setSchema] = useState<DbSchema>({ tables: [], sources: [] });
  const [schemaLoading, setSchemaLoading] = useState(true);
  /** Table shown in the right panel instead of the flow's selection (picked in Find or Database). */
  const [dbTable, setDbTable] = useState<string | null>(null);
  const [quickOpen, setQuickOpen] = useState(false);
  const [newFlowSignal, setNewFlowSignal] = useState(0);
  const viewports = useRef(new Map<string, Viewport>());

  const stateRef = useRef(state);
  stateRef.current = state;
  const wbRef = useRef(wb);
  wbRef.current = wb;
  const pending = useRef(0);
  /** Number of edits so far, to spot a reload that started before one. */
  const writes = useRef(0);
  const reloadWanted = useRef(false);
  const queue = useRef<Promise<unknown>>(Promise.resolve());

  const showError = useCallback((msg: string) => setToast({ msg, kind: 'error' }), []);
  const showInfo = useCallback((msg: string) => setToast({ msg, kind: 'info' }), []);
  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), toast.kind === 'error' ? 6000 : 3000);
    return () => clearTimeout(t);
  }, [toast]);

  const load = useCallback(async () => {
    if (pending.current > 0) {
      reloadWanted.current = true;
      return;
    }
    const before = writes.current;
    try {
      const s = await api.state();
      // Edited while this was on its way (e.g. the click that focused the window added a block): it is stale.
      if (writes.current !== before) {
        if (pending.current > 0) reloadWanted.current = true;
        else void load();
        return;
      }
      setState(s);
      setLoadError(null);
    } catch (e) {
      setLoadError((e as Error).message);
    }
  }, []);

  const loadSchema = useCallback(async (report = false) => {
    setSchemaLoading(true);
    try {
      setSchema(await api.schema());
    } catch (e) {
      // The rest of the app works without it (e.g. a server from before this feature is still running).
      if (report) showError(`Could not read the database schema: ${(e as Error).message}. Try restarting \`flowtrack serve\`.`);
    } finally {
      setSchemaLoading(false);
    }
  }, [showError]);

  /** Run server writes one at a time; reload once they're all done if something changed meanwhile. */
  const enqueue = useCallback(
    (job: () => Promise<unknown>) => {
      pending.current++;
      writes.current++;
      queue.current = queue.current
        .then(job)
        .catch((e: Error) => {
          showError(e instanceof ApiError && e.details.length ? `${e.message}: ${e.details.join('; ')}` : e.message);
          reloadWanted.current = true;
        })
        .finally(() => {
          pending.current--;
          if (pending.current === 0 && reloadWanted.current) {
            reloadWanted.current = false;
            void load();
          }
        });
      return queue.current;
    },
    [load, showError],
  );

  // Initial load, live updates (agents editing YAML), refresh on focus (code may have changed).
  useEffect(() => {
    void load();
    void loadSchema();
    const es = new EventSource('/api/events');
    es.addEventListener('schema', () => void loadSchema());
    let t: ReturnType<typeof setTimeout> | undefined;
    es.addEventListener('change', () => {
      clearTimeout(t);
      t = setTimeout(() => void load(), 150);
    });
    const onFocus = () => void load();
    window.addEventListener('focus', onFocus);
    return () => {
      es.close();
      window.removeEventListener('focus', onFocus);
    };
  }, [load, loadSchema]);

  // ---------------------------------------------------------------- workbench (tabs, panels)

  // Restore the workbench for this project once we know which project it is.
  useEffect(() => {
    if (!state || wbKey) return;
    const key = `flowtrack:workbench:${state.project.root}`;
    const exists = (id: string) => state.flows.some((f) => f.flow.id === id);
    let w = syncTabs(loadWorkbench(key), exists);
    const fromHash = currentHash();
    const showing = w.groups.findIndex((g) => g.active === fromHash);
    if (fromHash && showing >= 0) w = { ...w, focused: showing };
    else if (fromHash && exists(fromHash)) w = openTab(w, fromHash);
    else if (!w.groups.some((g) => g.tabs.length) && state.flows[0]) w = openTab(w, state.flows[0].flow.id);
    setWb(w);
    setWbKey(key);
  }, [state, wbKey]);

  useEffect(() => {
    if (wbKey) saveWorkbench(wbKey, wb);
  }, [wb, wbKey]);

  // Close tabs of flows that were deleted (by the UI or an agent).
  const flowIds = state?.flows.map((f) => f.flow.id).join('\n') ?? '';
  useEffect(() => {
    if (!wbKey) return;
    const ids = new Set(flowIds.split('\n'));
    setWb((w) => syncTabs(w, (id) => ids.has(id)));
  }, [flowIds, wbKey]);

  const active = activeFlow(wb);
  const entry = state?.flows.find((f) => f.flow.id === active);

  // Keep the URL (#/flow-id) in step with the focused tab, and open flows from the URL.
  useEffect(() => {
    if (!wbKey) return;
    const want = active ? `#/${encodeURIComponent(active)}` : '';
    if (location.hash !== want) history.replaceState(null, '', want || location.pathname);
  }, [active, wbKey]);
  useEffect(() => {
    const onHash = () => {
      const id = currentHash();
      if (id && stateRef.current?.flows.some((f) => f.flow.id === id)) setWb((w) => openTab(w, id));
    };
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);

  const patchWb = useCallback((p: Partial<Workbench>) => setWb((w) => ({ ...w, ...p })), []);

  const selectionOf = (id: string | null | undefined): Selection => (id ? (selections[id] ?? null) : null);
  const setSelection = useCallback((flowId: string, s: Selection) => {
    setDbTable(null);
    setSelections((cur) => (cur[flowId] === s ? cur : { ...cur, [flowId]: s }));
  }, []);

  // Drop a selection that no longer exists (e.g. node deleted by an agent).
  useEffect(() => {
    if (!state) return;
    setSelections((cur) => {
      let changed = false;
      const next = { ...cur };
      for (const [id, s] of Object.entries(cur)) {
        const f = state.flows.find((x) => x.flow.id === id)?.flow;
        const ok =
          !!f &&
          (!s ||
            (s.type === 'node' && f.nodes.some((n) => n.id === s.id)) ||
            (s.type === 'edge' && !!f.edges[s.index]) ||
            (s.type === 'table' && f.affects.tables.some((t) => t.name === s.name)));
        if (!ok) {
          next[id] = null;
          changed = true;
        }
      }
      return changed ? next : cur;
    });
  }, [state]);

  const openFlow = useCallback(
    (id: string, opts: { side?: boolean; sel?: Selection } = {}) => {
      setWb((w) => (opts.side ? splitTo(w, id, -1, w.focused, 'right') : openTab(w, id)));
      setDbTable(null);
      if (opts.sel !== undefined) {
        setSelection(id, opts.sel);
        if (opts.sel) patchWb({ inspectorOpen: true });
      }
    },
    [setSelection, patchWb],
  );

  // ---------------------------------------------------------------- saving

  const updateFlow = useCallback(
    (flowId: string, fn: (f: Flow) => Flow) => {
      const s = stateRef.current;
      const e = s?.flows.find((f) => f.flow.id === flowId);
      if (!s || !e) return;
      const next = tidy(fn(e.flow));
      const nextState = { ...s, flows: s.flows.map((x) => (x.flow.id === e.flow.id ? { ...x, flow: next } : x)) };
      stateRef.current = nextState;
      setState(nextState);
      void enqueue(async () => {
        const res = await api.saveFlow(e.flow.id, next);
        setState((cur) => cur && { ...cur, flows: cur.flows.map((x) => (x.flow.id === res.flow.id ? { ...x, flow: res.flow, check: res.check } : x)) });
      });
    },
    [enqueue],
  );

  const saveLayout = useCallback(
    (flowId: string, layout: Layout) => {
      const l = normalizeLayout(layout);
      const s = stateRef.current;
      if (s) {
        const nextState = { ...s, flows: s.flows.map((x) => (x.flow.id === flowId ? { ...x, layout: l } : x)) };
        stateRef.current = nextState;
        setState(nextState);
      }
      void enqueue(() => api.saveLayout(flowId, l));
    },
    [enqueue],
  );

  const relink = (flowId: string) => {
    void enqueue(async () => {
      const { changes } = await api.relink(flowId);
      showInfo(changes.length ? `Relinked ${changes.length} code link(s)` : 'Nothing to relink');
    }).then(() => load());
  };

  const createFlow = (title: string, folder = '') => {
    void enqueue(async () => {
      const { id } = await api.createFlow(title, folder);
      await load();
      openFlow(id);
    });
  };
  const newFlow = () => {
    patchWb({ view: 'explorer', sidebarOpen: true });
    setNewFlowSignal((n) => n + 1);
  };

  const deleteFlow = (id: string) => {
    const e = stateRef.current?.flows.find((f) => f.flow.id === id);
    if (!e || !confirm(`Delete flow "${e.flow.title}"? This removes .flowtrack/flows/${e.folder ? `${e.folder}/` : ''}${id}.yaml`)) return;
    void enqueue(() => api.deleteFlow(id)).then(() => load());
  };

  const changeFlowId = (oldId: string) => {
    const e = stateRef.current?.flows.find((f) => f.flow.id === oldId);
    const newId = e && prompt('New flow id (also the file name). Lowercase letters, digits, "-" or "_".', oldId)?.trim();
    if (!e || !newId || newId === oldId) return;
    void enqueue(async () => {
      await api.saveFlow(oldId, { ...e.flow, id: newId });
      setWb((w) => syncTabs(w, () => true, { [oldId]: newId }));
      setSelections((cur) => ({ ...cur, [newId]: cur[oldId] ?? null }));
    }).then(() => load());
  };

  const run = (job: () => Promise<unknown>) => void enqueue(job).then(() => load());

  const flowMenu = (id: string): (MenuItem | 'sep')[] => {
    const e = state?.flows.find((f) => f.flow.id === id);
    return [
      { label: 'Change id (file name)…', onClick: () => changeFlowId(id), testId: 'menu-change-id' },
      ...(e?.folder ? [{ label: 'Move to top level', onClick: () => run(() => api.moveFlow(id, '')) }] : []),
      'sep' as const,
      { label: 'Delete flow…', danger: true, onClick: () => deleteFlow(id), testId: 'menu-delete-flow' },
    ];
  };

  // ---------------------------------------------------------------- canvas callbacks (per flow)

  const addNode = (flowId: string, kind: NodeKind, position: { x: number; y: number }, current: Layout, parent?: string) => {
    const e = stateRef.current?.flows.find((f) => f.flow.id === flowId);
    if (!e) return;
    const ids = new Set(e.flow.nodes.map((n) => n.id));
    let i = 1;
    while (ids.has(`${kind}-${i}`)) i++;
    const id = `${kind}-${i}`;
    const node: FlowNode = { id, kind, label: DEFAULT_LABEL[kind], ...(parent ? { parent } : {}) };
    const box = kind === 'group' ? { ...position, width: 300, height: 180 } : position;
    updateFlow(flowId, (f) => ({ ...f, nodes: [...f.nodes, node] }));
    saveLayout(flowId, { ...current, nodes: { ...current.nodes, [id]: box } });
    setSelection(flowId, { type: 'node', id });
  };

  const patchNode = (flowId: string, nodeId: string, patch: Partial<FlowNode>) => {
    const e = stateRef.current?.flows.find((f) => f.flow.id === flowId);
    const node = e?.flow.nodes.find((n) => n.id === nodeId);
    if (!e || !node) return;
    let p = patch;
    // A sticky note only has text and belongs to no group: keep the block's note by adding it to the text.
    if (p.kind === 'note' && node.kind !== 'note') p = { ...p, label: [node.label, node.note].filter((t) => t?.trim()).join('\n'), note: undefined, parent: undefined };
    updateFlow(flowId, (f) => ({ ...f, nodes: f.nodes.map((n) => (n.id === nodeId ? { ...n, ...p } : n)) }));
    if ('parent' in p && p.parent !== node.parent) saveLayout(flowId, reparentLayout(e.flow, e.layout, nodeId, p.parent));
  };

  const deleteElements = (flowId: string, nodeIds: string[], edgeIndexes: number[]) => {
    if (!nodeIds.length && !edgeIndexes.length) return;
    const drop = new Set(nodeIds);
    const dropEdges = new Set(edgeIndexes);
    updateFlow(flowId, (f) => ({
      ...f,
      nodes: f.nodes.filter((n) => !drop.has(n.id)),
      edges: f.edges.filter((e, i) => !dropEdges.has(i) && !drop.has(e.from) && !drop.has(e.to)),
    }));
    setSelection(flowId, null);
  };

  const renameNode = (flowId: string, oldId: string, id: string) => {
    const e = stateRef.current?.flows.find((f) => f.flow.id === flowId);
    if (!e) return;
    const swap = (x: string) => (x === oldId ? id : x);
    const nodes = Object.fromEntries(Object.entries(e.layout.nodes).map(([k, v]) => [swap(k), v]));
    const edges = Object.fromEntries(
      Object.entries(e.layout.edges ?? {}).map(([k, v]) => {
        const [from, to] = k.split('->');
        return [edgeKey({ from: swap(from!), to: swap(to!) }), v];
      }),
    );
    updateFlow(flowId, (f) => ({
      ...f,
      nodes: f.nodes.map((n) => ({ ...n, id: swap(n.id), parent: n.parent && swap(n.parent) })),
      edges: f.edges.map((x) => ({ ...x, from: swap(x.from), to: swap(x.to) })),
    }));
    saveLayout(flowId, { nodes, edges });
    setSelection(flowId, { type: 'node', id });
  };

  const setEdgeLayout = (flowId: string, index: number, patch: EdgeLayout | null) => {
    const e = stateRef.current?.flows.find((f) => f.flow.id === flowId);
    const edge = e?.flow.edges[index];
    if (!e || !edge) return;
    const edges = { ...e.layout.edges };
    if (patch) edges[edgeKey(edge)] = patch;
    else delete edges[edgeKey(edge)];
    saveLayout(flowId, { ...e.layout, edges });
  };

  // ---------------------------------------------------------------- keyboard

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const mod = e.metaKey || e.ctrlKey;
      if (!mod) return;
      const k = e.key.toLowerCase();
      if (k === 'b' && e.altKey) {
        e.preventDefault();
        setWb((w) => ({ ...w, inspectorOpen: !w.inspectorOpen }));
      } else if (k === 'b' || e.code === 'KeyB') {
        e.preventDefault();
        setWb((w) => ({ ...w, sidebarOpen: !w.sidebarOpen }));
      } else if (k === 'p' && !e.shiftKey) {
        e.preventDefault();
        setQuickOpen(true);
      } else if (e.key === '\\') {
        e.preventDefault();
        setWb((w) => {
          const id = activeFlow(w);
          return id ? splitTo(w, id, -1, w.focused, 'right') : w;
        });
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const tables = useMemo(() => (state ? listTables(state, schema) : []), [state, schema]);
  const dbInfo = dbTable === null ? undefined : lookupTable(tables, dbTable);

  // ---------------------------------------------------------------- render

  if (loadError && !state) {
    return (
      <div className="grid h-full place-items-center p-8 text-center">
        <div>
          <h1 className="text-lg font-semibold">Can't reach the flowtrack server</h1>
          <p className="mt-2 text-sm text-zinc-600">{loadError}</p>
          <p className="mt-1 text-sm text-zinc-500">Is `flowtrack serve` still running?</p>
        </div>
      </div>
    );
  }
  if (!state) return <div className="grid h-full place-items-center text-sm text-zinc-500">Loading…</div>;

  const outdated = state.flows.reduce((n, f) => n + f.check.outdated, 0);
  const showTable = (t: string) => {
    setDbTable(t);
    patchWb({ inspectorOpen: true });
  };
  const findTableNow = (t: string) => {
    setFindTable(t);
    showTable(t);
    patchWb({ view: 'find', sidebarOpen: true });
  };
  const activity = (id: ViewId) => setWb((w) => (w.view === id && w.sidebarOpen ? { ...w, sidebarOpen: false } : { ...w, view: id, sidebarOpen: true }));
  const rev = wb.sidebarRight;

  const sidebar = (
    <aside className="flex h-full shrink-0 flex-col overflow-hidden border-zinc-200 bg-zinc-50" style={{ width: wb.sidebarWidth, [rev ? 'borderLeftWidth' : 'borderRightWidth']: 1 }} data-testid="side-bar">
      <div className="min-h-0 flex-1 overflow-y-auto">
        {wb.view === 'details' &&
          (entry ? (
            <FlowDetails
              state={state}
              entry={entry}
              selection={selectionOf(active)}
              updateFlow={(fn) => updateFlow(entry.flow.id, fn)}
              onOpenFlow={(id) => openFlow(id)}
              onSelect={(s) => {
                setSelection(entry.flow.id, s);
                patchWb({ inspectorOpen: true });
              }}
              tableNames={tables.map((t) => t.name)}
              flowMenu={flowMenu}
            />
          ) : (
            <p className="p-4 text-sm text-zinc-500">No flow open. Pick one in the Flows view.</p>
          ))}
        {wb.view === 'explorer' && (
          <Explorer
            key={newFlowSignal ? `new-${newFlowSignal}` : 'explorer'}
            state={state}
            activeId={active}
            collapsed={wb.collapsed}
            startNewFlow={newFlowSignal > 0}
            onToggle={(f) => setWb((w) => ({ ...w, collapsed: w.collapsed.includes(f) ? w.collapsed.filter((x) => x !== f) : [...w.collapsed, f] }))}
            onCollapseAll={() => patchWb({ collapsed: [...state.folders] })}
            onOpen={(id, side) => openFlow(id, { side })}
            onCreateFlow={createFlow}
            onCreateFolder={(p) => run(() => api.createFolder(p))}
            onRenameFolder={(from, to) => run(() => api.renameFolder(from, to))}
            onDeleteFolder={(p) => confirm(`Delete folder "${p}"? Its flows move to the parent folder.`) && run(() => api.deleteFolder(p))}
            onMoveFlow={(id, folder) => run(() => api.moveFlow(id, folder))}
            onRenameTitle={(id, title) => updateFlow(id, (f) => ({ ...f, title }))}
            flowMenu={flowMenu}
          />
        )}
        {wb.view === 'find' && (
          <FindView state={state} table={findTable} tables={tables} onTable={setFindTable} onShowTable={showTable} onOpen={(id, sel) => openFlow(id, { sel: sel ?? null })} />
        )}
        {wb.view === 'database' && (
          <DatabaseView
            tables={tables}
            schema={schema}
            loading={schemaLoading}
            selected={dbInfo?.name ?? null}
            onSelect={showTable}
            onRefresh={() => void loadSchema(true)}
            onOpenFile={(f) => void api.open(f, 1).catch((e: Error) => showError(e.message))}
          />
        )}
        {wb.view === 'settings' && (
          <SettingsView
            state={state}
            onSaveConfig={(cfg) => run(() => api.saveConfig(cfg))}
            sidebarRight={wb.sidebarRight}
            onSidebarRight={(r) => patchWb({ sidebarRight: r })}
            onResetLayout={() => setWb({ ...DEFAULT_WORKBENCH, groups: active ? [{ tabs: [active], active }] : DEFAULT_WORKBENCH.groups, view: 'settings' })}
          />
        )}
      </div>
    </aside>
  );

  return (
    <div className="flex h-full flex-col">
      <header className="flex h-9 shrink-0 items-center gap-2 border-b border-zinc-200 bg-white px-3 text-sm">
        <span className="font-semibold text-blue-600">flowtrack</span>
        <span className="truncate text-zinc-500" title={state.project.root}>
          {state.project.name}
        </span>
        <button
          className="mx-auto flex w-[min(420px,40vw)] items-center gap-2 rounded border border-zinc-200 bg-zinc-50 px-2 py-0.5 text-xs text-zinc-500 hover:border-zinc-300"
          onClick={() => setQuickOpen(true)}
          data-testid="quick-open-button"
        >
          <Icon name="search" className="h-3.5 w-3.5" />
          Go to flow… <span className="ml-auto font-mono text-[10px]">⌘P</span>
        </button>
        <button
          className={`rounded p-1 hover:bg-zinc-100 ${wb.sidebarOpen ? 'text-zinc-700' : 'text-zinc-400'}`}
          title="Toggle side bar (⌘/Ctrl+B)"
          onClick={() => patchWb({ sidebarOpen: !wb.sidebarOpen })}
          data-testid="toggle-sidebar"
        >
          <Icon name={rev ? 'panelRight' : 'panelLeft'} className="h-4 w-4" />
        </button>
        <button
          className={`rounded p-1 hover:bg-zinc-100 ${wb.inspectorOpen ? 'text-zinc-700' : 'text-zinc-400'}`}
          title="Toggle details panel (⌘/Ctrl+Alt+B)"
          onClick={() => patchWb({ inspectorOpen: !wb.inspectorOpen })}
          data-testid="toggle-inspector"
        >
          <Icon name={rev ? 'panelLeft' : 'panelRight'} className="h-4 w-4" />
        </button>
      </header>

      {state.errors.length > 0 && (
        <div className="border-b border-red-200 bg-red-50 px-4 py-2 text-xs text-red-800" data-testid="load-errors">
          {state.errors.map((e) => (
            <div key={e.file}>
              <span className="font-mono font-semibold">{e.file}</span>: {e.messages.join('; ')}
            </div>
          ))}
        </div>
      )}

      <div className={`flex min-h-0 flex-1 ${rev ? 'flex-row-reverse' : ''}`}>
        <nav className="flex w-12 shrink-0 flex-col items-center gap-1 bg-zinc-800 py-2 text-zinc-400" data-testid="activity-bar">
          {VIEWS.map((v) => {
            const on = wb.view === v.id && wb.sidebarOpen;
            return (
              <button
                key={v.id}
                className={`relative grid h-10 w-12 place-items-center hover:text-white ${on ? 'text-white' : ''}`}
                title={v.title}
                aria-label={v.title}
                aria-pressed={on}
                onClick={() => activity(v.id)}
                data-testid={`activity-${v.id}`}
              >
                {on && <span className={`absolute inset-y-1 w-0.5 bg-white ${rev ? 'right-0' : 'left-0'}`} />}
                <Icon name={v.icon} className="h-6 w-6" />
                {v.id === 'explorer' && outdated > 0 && (
                  <span className="absolute right-1.5 top-1 rounded-full bg-red-500 px-1 text-[9px] font-bold leading-3 text-white">{outdated}</span>
                )}
              </button>
            );
          })}
          <span className="flex-1" />
          <button
            className={`grid h-10 w-12 place-items-center hover:text-white ${wb.view === 'settings' && wb.sidebarOpen ? 'text-white' : ''}`}
            title="Settings"
            aria-label="Settings"
            onClick={() => activity('settings')}
            data-testid="activity-settings"
          >
            <Icon name="gear" className="h-6 w-6" />
          </button>
        </nav>

        {wb.sidebarOpen && sidebar}
        {wb.sidebarOpen && (
          <Sash
            onResize={(dx) => setWb((w) => ({ ...w, sidebarWidth: clamp(w.sidebarWidth + (rev ? -dx : dx), 200, 640) }))}
            onReset={() => patchWb({ sidebarWidth: DEFAULT_WORKBENCH.sidebarWidth })}
            testId="sash-sidebar"
          />
        )}

        <main className="flex min-w-0 flex-1 bg-white">
          {wb.groups.map((g, gi) => {
            const ge = g.active ? state.flows.find((f) => f.flow.id === g.active) : undefined;
            const fid = ge?.flow.id;
            return (
              <EditorGroupView
                key={gi}
                index={gi}
                group={g}
                focused={gi === wb.focused}
                state={state}
                onFocus={() => wbRef.current.focused !== gi && patchWb({ focused: gi })}
                onActivate={(id) => {
                  setDbTable(null);
                  setWb((w) => openTab(w, id, gi));
                }}
                onClose={(id) => setWb((w) => closeTab(w, gi, id))}
                onMoveTab={(d, at) => setWb((w) => moveTab(w, d.id, d.group, gi, at))}
                onSplitDrop={(d, side) => setWb((w) => splitTo(w, d.id, d.group, gi, side))}
                onSplit={() => g.active && setWb((w) => splitTo(w, g.active!, -1, gi, 'right'))}
                onNewFlow={newFlow}
              >
                {ge && fid && (
                  <ReactFlowProvider key={fid}>
                    <FlowCanvas
                      entry={ge}
                      focused={gi === wb.focused}
                      selection={selectionOf(fid)}
                      onSelect={(s) => setSelection(fid, s)}
                      onConnect={(from, to) => updateFlow(fid, (f) => (f.edges.some((e) => e.from === from && e.to === to) ? f : { ...f, edges: [...f.edges, { from, to }] }))}
                      onReconnect={(index, from, to, layout) => {
                        updateFlow(fid, (f) => ({
                          ...f,
                          edges: f.edges.flatMap((e, i) => (i !== index ? [e] : f.edges.some((x, j) => j !== i && x.from === from && x.to === to) ? [] : [{ ...e, from, to }])),
                        }));
                        saveLayout(fid, layout);
                      }}
                      onDelete={(ns, es) => deleteElements(fid, ns, es)}
                      onLayoutChange={(l) => saveLayout(fid, l)}
                      onReparent={(nodeId, parent, layout) => {
                        updateFlow(fid, (f) => ({ ...f, nodes: f.nodes.map((n) => (n.id === nodeId ? { ...n, parent } : n)) }));
                        saveLayout(fid, layout);
                      }}
                      onAdd={(kind, pos, layout, parent) => addNode(fid, kind, pos, layout, parent)}
                      onLabel={(nodeId, label) => patchNode(fid, nodeId, { label })}
                      onError={showError}
                      viewport={viewports.current.get(fid)}
                      onViewport={(v) => viewports.current.set(fid, v)}
                    />
                  </ReactFlowProvider>
                )}
              </EditorGroupView>
            );
          })}
        </main>

        {wb.inspectorOpen && (entry || dbInfo) && (
          <>
            <Sash
              onResize={(dx) => setWb((w) => ({ ...w, inspectorWidth: clamp(w.inspectorWidth + (rev ? dx : -dx), 260, 900) }))}
              onReset={() => patchWb({ inspectorWidth: DEFAULT_WORKBENCH.inspectorWidth })}
              testId="sash-inspector"
            />
            <aside className="h-full shrink-0 border-zinc-200 bg-white" style={{ width: wb.inspectorWidth, [rev ? 'borderRightWidth' : 'borderLeftWidth']: 1 }}>
              {dbInfo ? (
                <DbTablePanel
                  key={dbInfo.name}
                  info={dbInfo}
                  tables={tables}
                  entry={entry}
                  updateFlow={updateFlow}
                  onOpenFlow={(id, sel) => openFlow(id, { sel })}
                  onTable={showTable}
                  onError={showError}
                />
              ) : (
                entry && (
                  <Inspector
                    state={state}
                    entry={entry}
                    selection={selectionOf(entry.flow.id)}
                    onSelect={(s) => setSelection(entry.flow.id, s)}
                    updateFlow={(fn) => updateFlow(entry.flow.id, fn)}
                    onPatchNode={(id, p) => patchNode(entry.flow.id, id, p)}
                    onRenameNode={(o, n) => renameNode(entry.flow.id, o, n)}
                    onEdgeLayout={(i, p) => setEdgeLayout(entry.flow.id, i, p)}
                    onRelink={() => relink(entry.flow.id)}
                    onError={showError}
                    onOpenFlow={(id, sel) => openFlow(id, { sel: sel ?? null })}
                    onFindTable={findTableNow}
                  />
                )
              )}
            </aside>
          </>
        )}
      </div>

      <footer className="flex h-6 shrink-0 items-center gap-4 bg-blue-600 px-3 text-[11px] text-white" data-testid="status-bar">
        <span>
          {state.flows.length} flow{state.flows.length === 1 ? '' : 's'}
        </span>
        {outdated > 0 ? <span title="Code links whose code moved or changed">⚠ {outdated} outdated link(s)</span> : <span>✓ code links up to date</span>}
        <span className="flex-1" />
        <span title="Editor used by “Open in editor” (Settings)">editor: {state.project.editor || 'auto'}</span>
      </footer>

      {quickOpen && (
        <QuickOpen
          state={state}
          onClose={() => setQuickOpen(false)}
          onOpen={(id) => {
            setQuickOpen(false);
            openFlow(id);
          }}
        />
      )}

      {toast && (
        <div
          className={`fixed bottom-8 left-1/2 z-50 max-w-lg -translate-x-1/2 rounded-lg px-4 py-2 text-sm shadow-lg ${toast.kind === 'error' ? 'bg-red-600 text-white' : 'bg-zinc-800 text-white'}`}
          role="status"
          data-testid="toast"
        >
          {toast.msg}
        </div>
      )}
    </div>
  );
}
