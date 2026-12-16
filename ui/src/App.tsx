import { useCallback, useEffect, useRef, useState } from 'react';
import { ReactFlowProvider } from '@xyflow/react';
import { api, ApiError, type AppState, type Flow, type FlowNode, type Layout, type NodeKind } from './api';
import { FlowCanvas, type Selection } from './components/FlowCanvas';
import { Inspector } from './components/Inspector';
import { Sidebar } from './components/Sidebar';

const DEFAULT_LABEL: Record<NodeKind, string> = {
  start: 'Start',
  step: 'New step',
  decision: 'Condition?',
  end: 'End',
  note: 'Note',
  group: 'Group',
};

const currentHash = () => decodeURIComponent(location.hash.replace(/^#\/?/, ''));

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

export function App() {
  const [state, setState] = useState<AppState | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [currentId, setCurrentId] = useState(currentHash());
  const [selection, setSelection] = useState<Selection>(null);
  const [toast, setToast] = useState<{ msg: string; kind: 'error' | 'info' } | null>(null);

  const stateRef = useRef(state);
  stateRef.current = state;
  const pending = useRef(0);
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
    try {
      const s = await api.state();
      setState(s);
      setLoadError(null);
    } catch (e) {
      setLoadError((e as Error).message);
    }
  }, []);

  /** Run server writes one at a time; reload once they're all done if something changed meanwhile. */
  const enqueue = useCallback(
    (job: () => Promise<unknown>) => {
      pending.current++;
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
    const es = new EventSource('/api/events');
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
  }, [load]);

  useEffect(() => {
    const onHash = () => {
      setCurrentId(currentHash());
      setSelection(null);
    };
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);

  const navigate = useCallback((id: string) => {
    location.hash = `/${encodeURIComponent(id)}`;
  }, []);

  const entry = state?.flows.find((f) => f.flow.id === currentId) ?? state?.flows[0];
  const flowId = entry?.flow.id;

  useEffect(() => {
    // Drop a selection that no longer exists (e.g. node deleted by an agent).
    if (!entry || !selection) return;
    if (selection.type === 'node' && !entry.flow.nodes.some((n) => n.id === selection.id)) setSelection(null);
    if (selection.type === 'edge' && !entry.flow.edges[selection.index]) setSelection(null);
  }, [entry, selection]);

  const updateFlow = useCallback(
    (fn: (f: Flow) => Flow) => {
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
    [flowId, enqueue],
  );

  const saveLayout = useCallback(
    (layout: Layout) => {
      if (!flowId) return;
      setState((cur) => cur && { ...cur, flows: cur.flows.map((x) => (x.flow.id === flowId ? { ...x, layout } : x)) });
      void enqueue(() => api.saveLayout(flowId, layout));
    },
    [flowId, enqueue],
  );

  const addNode = (kind: NodeKind, position: { x: number; y: number }, current: Layout) => {
    if (!entry) return;
    const ids = new Set(entry.flow.nodes.map((n) => n.id));
    let i = 1;
    while (ids.has(`${kind}-${i}`)) i++;
    const id = `${kind}-${i}`;
    const selectedGroup = selection?.type === 'node' && entry.flow.nodes.find((n) => n.id === selection.id && n.kind === 'group');
    const node: FlowNode = { id, kind, label: DEFAULT_LABEL[kind], ...(selectedGroup && kind !== 'group' ? { parent: selectedGroup.id } : {}) };
    const pos = node.parent ? { x: 24 + Math.round(Math.random() * 40), y: 50 } : position;
    const box = kind === 'group' ? { ...pos, width: 300, height: 180 } : pos;
    updateFlow((f) => ({ ...f, nodes: [...f.nodes, node] }));
    saveLayout({ nodes: { ...current.nodes, [id]: box } });
    setSelection({ type: 'node', id });
  };

  const deleteElements = (nodeIds: string[], edgeIndexes: number[]) => {
    if (!nodeIds.length && !edgeIndexes.length) return;
    const drop = new Set(nodeIds);
    const dropEdges = new Set(edgeIndexes);
    updateFlow((f) => ({
      ...f,
      nodes: f.nodes.filter((n) => !drop.has(n.id)),
      edges: f.edges.filter((e, i) => !dropEdges.has(i) && !drop.has(e.from) && !drop.has(e.to)),
    }));
    setSelection(null);
  };

  const createFlow = async () => {
    const title = prompt('Flow title (e.g. "Issue receipt")');
    if (!title?.trim()) return;
    try {
      const { id } = await api.createFlow(title.trim());
      await load();
      navigate(id);
    } catch (e) {
      showError((e as Error).message);
    }
  };

  const deleteFlow = async () => {
    if (!entry || !confirm(`Delete flow "${entry.flow.title}"? This removes .flowtrack/flows/${entry.flow.id}.yaml`)) return;
    await enqueue(() => api.deleteFlow(entry.flow.id));
    await load();
    navigate('');
  };

  const renameFlow = (newId: string) => {
    if (!entry) return;
    const oldId = entry.flow.id;
    void enqueue(async () => {
      await api.saveFlow(oldId, { ...entry.flow, id: newId });
      navigate(newId);
    }).then(() => load());
  };

  const relink = () => {
    if (!flowId) return;
    void enqueue(async () => {
      const { changes } = await api.relink(flowId);
      showInfo(changes.length ? `Relinked ${changes.length} code link(s)` : 'Nothing to relink');
    }).then(() => load());
  };

  const autoLayout = () => {
    if (!flowId) return;
    void enqueue(() => api.clearLayout(flowId)).then(() => load());
  };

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

  return (
    <div className="flex h-full flex-col">
      <header className="flex h-11 shrink-0 items-stretch border-b border-zinc-200 bg-white">
        <div className="flex items-center gap-2 border-r border-zinc-200 px-4" title={state.project.root}>
          <span className="font-semibold text-blue-600">flowtrack</span>
          <span className="text-sm text-zinc-500">{state.project.name}</span>
        </div>
        <nav className="flex min-w-0 flex-1 items-stretch overflow-x-auto" data-testid="tabs">
          {state.flows.map((e) => {
            const active = e.flow.id === flowId;
            return (
              <button
                key={e.flow.id}
                onClick={() => navigate(e.flow.id)}
                className={`flex shrink-0 items-center gap-2 border-r border-zinc-200 px-4 text-sm ${
                  active ? 'bg-zinc-100 font-semibold text-zinc-900 shadow-[inset_0_-2px_0_#2563eb]' : 'text-zinc-600 hover:bg-zinc-50'
                }`}
                data-testid={`tab-${e.flow.id}`}
              >
                {e.flow.title}
                {e.check.outdated > 0 && (
                  <span className="rounded-full bg-red-100 px-1.5 text-[10px] font-bold text-red-700" title={`${e.check.outdated} outdated code link(s)`} data-testid="tab-outdated">
                    {e.check.outdated}
                  </span>
                )}
              </button>
            );
          })}
          <button className="shrink-0 px-4 text-sm text-zinc-500 hover:bg-zinc-50 hover:text-blue-600" onClick={createFlow} data-testid="new-flow" title="New flow">
            + New flow
          </button>
        </nav>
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

      {entry ? (
        <div className="flex min-h-0 flex-1">
          <Sidebar state={state} entry={entry} updateFlow={updateFlow} onNavigate={navigate} onDelete={deleteFlow} onRename={renameFlow} />
          <main className="min-w-0 flex-1">
            <ReactFlowProvider key={entry.flow.id}>
              <FlowCanvas
                entry={entry}
                selection={selection}
                onSelect={setSelection}
                onConnect={(from, to) =>
                  updateFlow((f) => (f.edges.some((e) => e.from === from && e.to === to) ? f : { ...f, edges: [...f.edges, { from, to }] }))
                }
                onDelete={deleteElements}
                onLayoutChange={saveLayout}
                onAdd={addNode}
                onAutoLayout={autoLayout}
              />
            </ReactFlowProvider>
          </main>
          <Inspector entry={entry} selection={selection} onSelect={setSelection} updateFlow={updateFlow} onRelink={relink} onError={showError} />
        </div>
      ) : (
        <div className="grid flex-1 place-items-center p-8 text-center">
          <div className="max-w-md">
            <h1 className="text-lg font-semibold">No flows yet</h1>
            <p className="mt-2 text-sm text-zinc-600">
              Create one here, or ask your AI agent: <em>"init this project in flowtrack"</em> (it uses the flowtrack skill).
            </p>
            <button className="mt-4 rounded bg-blue-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-blue-700" onClick={createFlow}>
              + New flow
            </button>
          </div>
        </div>
      )}

      {toast && (
        <div
          className={`fixed bottom-4 left-1/2 z-50 max-w-lg -translate-x-1/2 rounded-lg px-4 py-2 text-sm shadow-lg ${toast.kind === 'error' ? 'bg-red-600 text-white' : 'bg-zinc-800 text-white'}`}
          role="status"
          data-testid="toast"
        >
          {toast.msg}
        </div>
      )}
    </div>
  );
}
