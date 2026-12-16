import { useState } from 'react';
import type { CodeRef, Flow, FlowEntry, FlowNode, NodeKind, RefCheck } from '../api';
import { CodePreview } from './CodePreview';
import { Button, CommitInput, STATUS_CHIP, Section } from './ui';
import type { Selection } from './FlowCanvas';

const KINDS: NodeKind[] = ['start', 'step', 'decision', 'end', 'note', 'group'];

interface Props {
  entry: FlowEntry;
  selection: Selection;
  onSelect: (s: Selection) => void;
  updateFlow: (fn: (f: Flow) => Flow) => void;
  onRelink: () => void;
  onError: (msg: string) => void;
}

export function Inspector(props: Props) {
  const { entry, selection } = props;
  const node = selection?.type === 'node' ? entry.flow.nodes.find((n) => n.id === selection.id) : undefined;
  const edgeIndex = selection?.type === 'edge' ? selection.index : -1;
  const edge = edgeIndex >= 0 ? entry.flow.edges[edgeIndex] : undefined;

  return (
    <aside className="flex h-full w-[400px] shrink-0 flex-col overflow-y-auto border-l border-zinc-200 bg-white" data-testid="inspector">
      {node ? <NodePanel key={node.id} node={node} {...props} /> : edge ? <EdgePanel index={edgeIndex} {...props} /> : <Overview {...props} />}
    </aside>
  );
}

function Overview({ entry, onSelect, onRelink }: Props) {
  const bad = entry.check.refs.filter((r) => r.status !== 'ok');
  const moved = bad.some((r) => r.status === 'moved' || r.status === 'unhashed');
  return (
    <>
      <Section title="Code Preview">
        <p className="text-sm text-zinc-500">Click a block to see its details and attached code.</p>
      </Section>
      <Section
        title={`Code links (${entry.check.refs.length})`}
        right={moved ? <Button onClick={onRelink} testId="relink-flow" title="Update moved links and record missing hashes">Relink</Button> : undefined}
        testId="link-status"
      >
        {entry.check.refs.length === 0 && <p className="text-sm text-zinc-500">No code attached in this flow yet.</p>}
        {entry.check.refs.length > 0 && bad.length === 0 && <p className="text-sm text-emerald-700">✓ All code links are up to date.</p>}
        <ul className="space-y-1">
          {bad.map((r) => (
            <li key={`${r.nodeId}-${r.index}`}>
              <button className="w-full rounded px-1 py-1 text-left text-xs hover:bg-zinc-50" onClick={() => onSelect({ type: 'node', id: r.nodeId })}>
                <span className={`mr-1 rounded px-1 py-px text-[10px] font-semibold ${STATUS_CHIP[r.status]}`}>{r.status}</span>
                <span className="font-medium">{r.nodeId}</span> <span className="font-mono text-zinc-500">{r.ref.file}:{r.ref.lines.join('-')}</span>
                <div className="pl-1 text-zinc-500">{r.message}</div>
              </button>
            </li>
          ))}
        </ul>
      </Section>
      <Section title="Tips">
        <ul className="list-disc space-y-1 pl-4 text-xs text-zinc-500">
          <li>Drag from a block's bottom dot to another block to connect.</li>
          <li>Select a block or arrow and press Delete to remove it.</li>
          <li>Changes are saved to <code>.flowtrack/</code> in your repo.</li>
        </ul>
      </Section>
    </>
  );
}

function NodePanel({ node, entry, updateFlow, onSelect, onError }: Props & { node: FlowNode }) {
  const [active, setActive] = useState(0);
  const refs = node.code ?? [];
  const checks = entry.check.refs.filter((r) => r.nodeId === node.id);
  const groups = entry.flow.nodes.filter((n) => n.kind === 'group' && n.id !== node.id);
  const activeRef = refs[Math.min(active, refs.length - 1)];

  const patch = (p: Partial<FlowNode>) => updateFlow((f) => ({ ...f, nodes: f.nodes.map((n) => (n.id === node.id ? { ...n, ...p } : n)) }));
  const setCode = (code: CodeRef[]) => patch({ code });

  const rename = (newId: string) => {
    const id = newId.trim();
    if (!id || id === node.id) return;
    if (entry.flow.nodes.some((n) => n.id === id)) return onError(`id "${id}" is already used`);
    updateFlow((f) => ({
      ...f,
      nodes: f.nodes.map((n) => ({ ...n, id: n.id === node.id ? id : n.id, parent: n.parent === node.id ? id : n.parent })),
      edges: f.edges.map((e) => ({ ...e, from: e.from === node.id ? id : e.from, to: e.to === node.id ? id : e.to })),
    }));
    onSelect({ type: 'node', id });
  };

  return (
    <>
      <Section title="Block" testId="node-panel">
        <div className="space-y-2">
          <label className="block text-xs text-zinc-500">
            Label
            <CommitInput value={node.label} onCommit={(label) => patch({ label })} testId="node-label" />
          </label>
          <div className="flex gap-2">
            <label className="block flex-1 text-xs text-zinc-500">
              Kind
              <select
                className="w-full rounded border border-zinc-300 bg-white px-2 py-1 text-sm"
                value={node.kind}
                onChange={(e) => patch({ kind: e.target.value as NodeKind })}
                data-testid="node-kind"
                disabled={node.kind === 'group' && entry.flow.nodes.some((n) => n.parent === node.id)}
              >
                {KINDS.map((k) => (
                  <option key={k}>{k}</option>
                ))}
              </select>
            </label>
            <label className="block flex-1 text-xs text-zinc-500">
              In group
              <select
                className="w-full rounded border border-zinc-300 bg-white px-2 py-1 text-sm"
                value={node.parent ?? ''}
                onChange={(e) => patch({ parent: e.target.value || undefined })}
                disabled={node.kind === 'group'}
              >
                <option value="">— none —</option>
                {groups.map((g) => (
                  <option key={g.id} value={g.id}>
                    {g.label || g.id}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <label className="block text-xs text-zinc-500">
            Note
            <CommitInput multiline value={node.note ?? ''} onCommit={(note) => patch({ note: note || undefined })} placeholder="Explain this step (business rule, why, gotchas)…" testId="node-note" />
          </label>
          <label className="block text-xs text-zinc-500">
            Id
            <CommitInput value={node.id} onCommit={rename} className="font-mono text-xs" />
          </label>
        </div>
      </Section>

      <Section title={`Code links (${refs.length})`} testId="code-links">
        <ul className="space-y-1">
          {refs.map((r, i) => {
            const c = checks.find((x) => x.index === i);
            return (
              <CodeRefRow
                key={`${r.file}:${r.lines.join('-')}:${i}`}
                codeRef={r}
                check={c}
                active={activeRef === r}
                onClick={() => setActive(i)}
                onRemove={() => setCode(refs.filter((_, j) => j !== i))}
                onAccept={(lines) => setCode(refs.map((x, j) => (j === i ? { ...x, lines, hash: undefined } : x)))}
              />
            );
          })}
        </ul>
        <AddCodeRef onAdd={(ref) => (setCode([...refs, ref]), setActive(refs.length))} onError={onError} />
      </Section>

      {activeRef && (
        <div className="p-3">
          <CodePreview codeRef={activeRef} onError={onError} />
        </div>
      )}
    </>
  );
}

function CodeRefRow(props: {
  codeRef: CodeRef;
  check?: RefCheck;
  active: boolean;
  onClick: () => void;
  onRemove: () => void;
  onAccept: (lines: [number, number]) => void;
}) {
  const { codeRef: r, check } = props;
  return (
    <li className={`rounded border px-2 py-1 ${props.active ? 'border-blue-300 bg-blue-50' : 'border-transparent hover:bg-zinc-50'}`} data-testid="code-ref">
      <div className="flex items-center gap-1">
        <button className="min-w-0 flex-1 truncate text-left font-mono text-xs" onClick={props.onClick} title={r.file}>
          {r.file}:{r.lines[0]}-{r.lines[1]}
        </button>
        {check && <span className={`rounded px-1 py-px text-[10px] font-semibold ${STATUS_CHIP[check.status]}`} data-testid="ref-status">{check.status}</span>}
        <button className="px-1 text-zinc-400 hover:text-red-600" onClick={props.onRemove} title="Remove link" aria-label="Remove link">
          ×
        </button>
      </div>
      {check && check.status !== 'ok' && (
        <div className="mt-0.5 flex items-center gap-2 text-[11px] text-zinc-500">
          <span className="flex-1">{check.message}</span>
          {check.newLines && (
            <Button onClick={() => props.onAccept(check.newLines!)} title="Point the link at these lines and re-record the hash">
              Use {check.newLines.join('-')}
            </Button>
          )}
          {check.status === 'changed' && !check.newLines && (
            <Button onClick={() => props.onAccept(r.lines)} title="I reviewed it — record the current code as the new baseline">
              Mark reviewed
            </Button>
          )}
        </div>
      )}
    </li>
  );
}

function AddCodeRef({ onAdd, onError }: { onAdd: (r: CodeRef) => void; onError: (m: string) => void }) {
  const [spec, setSpec] = useState('');
  const [symbol, setSymbol] = useState('');
  const submit = () => {
    const m = /^(.+?):(\d+)(?:-(\d+))?$/.exec(spec.trim());
    if (!m) return onError('Use file:start-end, e.g. src/receipt/issue.ts:10-24');
    const a = Number(m[2]);
    const b = m[3] ? Number(m[3]) : a;
    if (b < a) return onError('End line must be ≥ start line');
    onAdd({ file: m[1]!.replace(/^\.\//, ''), lines: [a, b], ...(symbol.trim() ? { symbol: symbol.trim() } : {}) });
    setSpec('');
    setSymbol('');
  };
  return (
    <form
      className="mt-2 flex gap-1"
      onSubmit={(e) => {
        e.preventDefault();
        submit();
      }}
    >
      <input
        className="min-w-0 flex-[3] rounded border border-zinc-300 px-2 py-1 font-mono text-xs outline-none focus:border-blue-500"
        placeholder="src/file.ts:10-24"
        value={spec}
        onChange={(e) => setSpec(e.target.value)}
        data-testid="add-code-spec"
      />
      <input
        className="min-w-0 flex-[2] rounded border border-zinc-300 px-2 py-1 font-mono text-xs outline-none focus:border-blue-500"
        placeholder="symbol (opt.)"
        value={symbol}
        onChange={(e) => setSymbol(e.target.value)}
      />
      <Button variant="primary" testId="add-code-submit">
        Attach
      </Button>
    </form>
  );
}

function EdgePanel({ index, entry, updateFlow, onSelect }: Props & { index: number }) {
  const edge = entry.flow.edges[index]!;
  const label = (id: string) => entry.flow.nodes.find((n) => n.id === id)?.label || id;
  return (
    <Section title="Arrow" testId="edge-panel">
      <p className="mb-2 text-sm">
        <span className="font-medium">{label(edge.from)}</span> <span className="text-zinc-400">→</span> <span className="font-medium">{label(edge.to)}</span>
      </p>
      <label className="block text-xs text-zinc-500">
        Label (e.g. yes / no)
        <CommitInput
          value={edge.label ?? ''}
          onCommit={(v) => updateFlow((f) => ({ ...f, edges: f.edges.map((e, i) => (i === index ? { ...e, label: v || undefined } : e)) }))}
          testId="edge-label"
        />
      </label>
      <div className="mt-3">
        <Button
          variant="danger"
          onClick={() => {
            updateFlow((f) => ({ ...f, edges: f.edges.filter((_, i) => i !== index) }));
            onSelect(null);
          }}
        >
          Delete arrow
        </Button>
      </div>
    </Section>
  );
}
