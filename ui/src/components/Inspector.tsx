import { useRef, useState, type DragEvent } from 'react';
import type { AppState, CodeRef, EdgeLayout, Flow, FlowEntry, FlowNode, NodeKind, RefCheck, Side, TableRef } from '../api';
import { edgeKey } from '../layout';
import { matchByName, readDrop, toRepoPath } from '../paths';
import { CodePreview } from './CodePreview';
import { FilePicker, repoFiles } from './FilePicker';
import type { Selection } from './FlowCanvas';
import { Button, CommitInput, STATUS_CHIP, Section } from './ui';

const KINDS: NodeKind[] = ['start', 'step', 'decision', 'end', 'note', 'group'];
const norm = (s: string) => s.trim().toLowerCase();

interface Props {
  state: AppState;
  entry: FlowEntry;
  selection: Selection;
  onSelect: (s: Selection) => void;
  updateFlow: (fn: (f: Flow) => Flow) => void;
  /** Change a block; also keeps its place on the canvas when its group changes. */
  onPatchNode: (nodeId: string, patch: Partial<FlowNode>) => void;
  onRenameNode: (oldId: string, newId: string) => void;
  onEdgeLayout: (index: number, patch: EdgeLayout | null) => void;
  onRelink: () => void;
  onError: (msg: string) => void;
  onOpenFlow: (id: string, sel?: Selection) => void;
  onFindTable: (table: string) => void;
}

export function Inspector(props: Props) {
  const { entry, selection } = props;
  const node = selection?.type === 'node' ? entry.flow.nodes.find((n) => n.id === selection.id) : undefined;
  const edgeIndex = selection?.type === 'edge' ? selection.index : -1;
  const edge = edgeIndex >= 0 ? entry.flow.edges[edgeIndex] : undefined;
  const table = selection?.type === 'table' ? entry.flow.affects.tables.find((t) => norm(t.name) === norm(selection.name)) : undefined;

  return (
    <div className="h-full overflow-y-auto" data-testid="inspector">
      {node ? (
        <NodePanel key={node.id} node={node} {...props} />
      ) : edge ? (
        <EdgePanel index={edgeIndex} {...props} />
      ) : table ? (
        <TablePanel key={table.name} table={table} {...props} />
      ) : (
        <Overview {...props} />
      )}
    </div>
  );
}

function Overview({ entry, onSelect, onRelink }: Props) {
  const bad = entry.check.refs.filter((r) => r.status !== 'ok');
  const moved = bad.some((r) => r.status === 'moved' || r.status === 'unhashed');
  return (
    <>
      <Section title="Code Preview">
        <p className="text-sm text-zinc-500">Click a block, arrow or table to see its details and attached code.</p>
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
            <li key={`${r.table ?? r.nodeId}-${r.index}`}>
              <button
                className="w-full rounded px-1 py-1 text-left text-xs hover:bg-zinc-50"
                onClick={() => onSelect(r.table ? { type: 'table', name: r.table } : { type: 'node', id: r.nodeId })}
              >
                <span className={`mr-1 rounded px-1 py-px text-[10px] font-semibold ${STATUS_CHIP[r.status]}`}>{r.status}</span>
                <span className="font-medium">{r.table ? `table ${r.table}` : r.nodeId}</span>{' '}
                <span className="font-mono text-zinc-500">
                  {r.ref.file}:{r.ref.lines.join('-')}
                </span>
                <div className="pl-1 text-zinc-500">{r.message}</div>
              </button>
            </li>
          ))}
        </ul>
      </Section>
      <Section title="Tips">
        <ul className="list-disc space-y-1 pl-4 text-xs text-zinc-500">
          <li>Drag from a block's dot to another block to connect. Arrows pick their sides automatically.</li>
          <li>Drag any part of an arrow to move that part. Select it to drag an end onto another dot.</li>
          <li>Hover a block to see its note and code. Double-click a sticky note to write on it.</li>
          <li>Drop a block on a group to put it in the group; drag it out to take it out.</li>
          <li>Select a block or arrow and press Delete to remove it.</li>
          <li>Changes are saved to <code>.flowtrack/</code> in your repo.</li>
        </ul>
      </Section>
    </>
  );
}

function NodePanel({ node, entry, onPatchNode, onRenameNode, onError, state }: Props & { node: FlowNode }) {
  const refs = node.code ?? [];
  const checks = entry.check.refs.filter((r) => r.nodeId === node.id && !r.table);
  const groups = entry.flow.nodes.filter((n) => n.kind === 'group' && n.id !== node.id);
  const patch = (p: Partial<FlowNode>) => onPatchNode(node.id, p);
  // A sticky note is just text: no separate note field and no group.
  const sticky = node.kind === 'note';

  const rename = (newId: string) => {
    const id = newId.trim();
    if (!id || id === node.id) return;
    if (entry.flow.nodes.some((n) => n.id === id)) return onError(`id "${id}" is already used`);
    onRenameNode(node.id, id);
  };

  return (
    <>
      <Section title={sticky ? 'Sticky note' : 'Block'} testId="node-panel">
        <div className="space-y-2">
          <label className="block text-xs text-zinc-500">
            {sticky ? 'Text' : 'Label'}
            <CommitInput key={String(sticky)} multiline={sticky} value={node.label} onCommit={(label) => patch({ label })} placeholder={sticky ? 'Write anything, on as many lines as you like…' : undefined} testId="node-label" />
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
            {!sticky && (
              <label className="block flex-1 text-xs text-zinc-500">
                In group
                <select
                  className="w-full rounded border border-zinc-300 bg-white px-2 py-1 text-sm"
                  value={node.parent ?? ''}
                  onChange={(e) => patch({ parent: e.target.value || undefined })}
                  disabled={node.kind === 'group'}
                  data-testid="node-group"
                >
                  <option value="">— none —</option>
                  {groups.map((g) => (
                    <option key={g.id} value={g.id}>
                      {g.label || g.id}
                    </option>
                  ))}
                </select>
              </label>
            )}
          </div>
          {!sticky && (
            <label className="block text-xs text-zinc-500">
              Note
              <CommitInput multiline value={node.note ?? ''} onCommit={(note) => patch({ note: note || undefined })} placeholder="Explain this step (business rule, why, gotchas)…" testId="node-note" />
            </label>
          )}
          <label className="block text-xs text-zinc-500">
            Id
            <CommitInput value={node.id} onCommit={rename} className="font-mono text-xs" />
          </label>
        </div>
      </Section>
      <CodeLinks refs={refs} checks={checks} onChange={(code) => patch({ code })} onError={onError} root={state.project.root} />
    </>
  );
}

function TablePanel({ table, entry, state, updateFlow, onError, onSelect, onOpenFlow, onFindTable }: Props & { table: TableRef }) {
  const checks = entry.check.refs.filter((r) => r.table === table.name);
  const patch = (p: Partial<TableRef>) =>
    updateFlow((f) => ({ ...f, affects: { ...f.affects, tables: f.affects.tables.map((t) => (t.name === table.name ? { ...t, ...p } : t)) } }));
  const rename = (v: string) => {
    const name = v.trim();
    if (!name || name === table.name) return;
    if (entry.flow.affects.tables.some((t) => t !== table && norm(t.name) === norm(name))) return onError(`table "${name}" is already listed`);
    patch({ name });
    onSelect({ type: 'table', name });
  };
  const others = state.flows.filter((e) => e.flow.id !== entry.flow.id && e.flow.affects.tables.some((t) => norm(t.name) === norm(table.name)));

  return (
    <>
      <Section
        title="Affected table"
        testId="table-panel"
        help="Why this flow might affect the table: what it reads or writes, which columns, locks… Link the query or migration below."
        right={
          <Button variant="ghost" onClick={() => onFindTable(table.name)} title="Show every flow that lists this table">
            Find in all flows
          </Button>
        }
      >
        <div className="space-y-2">
          <label className="block text-xs text-zinc-500">
            Table
            <CommitInput value={table.name} onCommit={rename} className="font-mono" testId="table-name" />
          </label>
          <label className="block text-xs text-zinc-500">
            Note
            <CommitInput
              multiline
              value={table.note ?? ''}
              onCommit={(note) => patch({ note: note || undefined })}
              placeholder="e.g. INSERT receipt_book; locks the row while issuing"
              testId="table-note"
            />
          </label>
        </div>
      </Section>
      <CodeLinks refs={table.code ?? []} checks={checks} onChange={(code) => patch({ code: code.length ? code : undefined })} onError={onError} root={state.project.root} />
      {others.length > 0 && (
        <Section title="Also listed by">
          <ul className="space-y-1">
            {others.map((o) => {
              const t = o.flow.affects.tables.find((x) => norm(x.name) === norm(table.name));
              return (
                <li key={o.flow.id}>
                  <button className="text-left text-sm text-blue-700 hover:underline" onClick={() => onOpenFlow(o.flow.id, { type: 'table', name: t?.name ?? table.name })}>
                    {o.flow.title}
                  </button>
                  {t?.note && <div className="line-clamp-2 text-xs text-zinc-500">{t.note}</div>}
                </li>
              );
            })}
          </ul>
        </Section>
      )}
    </>
  );
}

/** Code links of a block or table: list, add (type / browse / drop a file), preview. */
function CodeLinks({ refs, checks, onChange, onError, root }: { refs: CodeRef[]; checks: RefCheck[]; onChange: (r: CodeRef[]) => void; onError: (m: string) => void; root: string }) {
  const [active, setActive] = useState(0);
  const activeRef = refs[Math.min(active, refs.length - 1)];
  return (
    <>
      <Section title={`Code links (${refs.length})`} testId="code-links" help="File + line range this describes. flowtrack remembers the code and flags the link when it moves or changes.">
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
                onRemove={() => onChange(refs.filter((_, j) => j !== i))}
                onAccept={(lines) => onChange(refs.map((x, j) => (j === i ? { ...x, lines, hash: undefined } : x)))}
              />
            );
          })}
        </ul>
        <AddCodeRef root={root} onAdd={(ref) => (onChange([...refs, ref]), setActive(refs.length))} onError={onError} />
      </Section>
      {activeRef && (
        <div className="p-3">
          <CodePreview codeRef={activeRef} onError={onError} />
        </div>
      )}
    </>
  );
}

function CodeRefRow(props: { codeRef: CodeRef; check?: RefCheck; active: boolean; onClick: () => void; onRemove: () => void; onAccept: (lines: [number, number]) => void }) {
  const { codeRef: r, check } = props;
  return (
    <li className={`rounded border px-2 py-1 ${props.active ? 'border-blue-300 bg-blue-50' : 'border-transparent hover:bg-zinc-50'}`} data-testid="code-ref">
      <div className="flex items-center gap-1">
        <button className="min-w-0 flex-1 truncate text-left font-mono text-xs" onClick={props.onClick} title={r.file}>
          {r.file}:{r.lines[0]}-{r.lines[1]}
        </button>
        {check && (
          <span className={`rounded px-1 py-px text-[10px] font-semibold ${STATUS_CHIP[check.status]}`} data-testid="ref-status">
            {check.status}
          </span>
        )}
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

const SPEC = /^(.+?):(\d+)(?:-(\d+))?$/;

function AddCodeRef({ onAdd, onError, root }: { onAdd: (r: CodeRef) => void; onError: (m: string) => void; root: string }) {
  const [spec, setSpec] = useState('');
  const [symbol, setSymbol] = useState('');
  const [over, setOver] = useState(false);
  const [picker, setPicker] = useState<{ file?: string; lines?: [number, number]; query?: string } | null>(null);
  const input = useRef<HTMLInputElement>(null);

  const add = (file: string, lines: [number, number]) => {
    onAdd({ file: file.replace(/^\.\//, ''), lines, ...(symbol.trim() ? { symbol: symbol.trim() } : {}) });
    setSpec('');
    setSymbol('');
  };
  const submit = () => {
    const m = SPEC.exec(spec.trim());
    if (!m) {
      if (spec.trim() && !spec.includes(':')) return setPicker({ file: spec.trim() });
      return onError('Use file:start-end, e.g. src/receipt/issue.ts:10-24 — or Browse to pick lines');
    }
    const a = Number(m[2]);
    const b = m[3] ? Number(m[3]) : a;
    if (b < a) return onError('End line must be ≥ start line');
    add(m[1]!, [a, b]);
  };
  /** A file was chosen (browse or drop) but no lines yet: put "path:" in the box for the user to finish. */
  const fileOnly = (file: string) => {
    setSpec(`${file}:`);
    requestAnimationFrame(() => {
      input.current?.focus();
      input.current?.setSelectionRange(file.length + 1, file.length + 1);
    });
  };

  const onDrop = async (e: DragEvent) => {
    e.preventDefault();
    setOver(false);
    const [d] = readDrop(e.dataTransfer);
    if (!d) return onError('Drop a file from your editor or file manager');
    let file = d.abs ? toRepoPath(d.abs, root) : null;
    if (d.abs && !file) return onError(`${d.abs} is not inside this repo (${root})`);
    if (!file) {
      // Finder gives only the name: find it in the repo.
      const hits = matchByName(d.name, await repoFiles().catch(() => [] as string[]));
      if (hits.length === 1) file = hits[0]!;
      else return setPicker({ query: d.name });
    }
    if (d.lines) setSpec(`${file}:${d.lines[0]}-${d.lines[1]}`);
    else fileOnly(file);
  };

  return (
    <div
      className={`mt-2 rounded-md border border-dashed p-1.5 transition-colors ${over ? 'border-blue-500 bg-blue-50' : 'border-zinc-300'}`}
      onDragOver={(e) => {
        if (![...e.dataTransfer.types].some((t) => t === 'Files' || t === 'text/uri-list' || t === 'text/plain' || t === 'resourceurls' || t === 'codefiles')) return;
        e.preventDefault();
        e.dataTransfer.dropEffect = 'copy';
        setOver(true);
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => void onDrop(e)}
      data-testid="code-drop"
    >
      <form
        className="flex gap-1"
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
      >
        <input
          ref={input}
          className="min-w-0 flex-[3] rounded border border-zinc-300 bg-white px-2 py-1 font-mono text-xs outline-none focus:border-blue-500"
          placeholder="src/file.ts:10-24"
          value={spec}
          onChange={(e) => setSpec(e.target.value)}
          data-testid="add-code-spec"
        />
        <input
          className="min-w-0 flex-[2] rounded border border-zinc-300 bg-white px-2 py-1 font-mono text-xs outline-none focus:border-blue-500"
          placeholder="symbol (opt.)"
          value={symbol}
          onChange={(e) => setSymbol(e.target.value)}
        />
        <Button variant="primary" testId="add-code-submit">
          Attach
        </Button>
      </form>
      <div className="mt-1 flex items-center justify-between gap-2 px-0.5 text-[11px] text-zinc-500">
        <span>{over ? 'Drop to use this file' : 'Drop a file here, or'}</span>
        <button
          type="button"
          className="font-medium text-blue-700 hover:underline"
          onClick={() => {
            const m = SPEC.exec(spec.trim()) ?? /^(.+?):?$/.exec(spec.trim());
            setPicker(m?.[1] ? { file: m[1], ...(m[2] ? { lines: [Number(m[2]), Number(m[3] ?? m[2])] as [number, number] } : {}) } : {});
          }}
          data-testid="browse-code"
        >
          {SPEC.exec(spec.trim()) || spec.trim().endsWith(':') ? 'Pick lines…' : 'Browse files…'}
        </button>
      </div>
      {picker && (
        <FilePicker
          {...picker}
          onClose={() => setPicker(null)}
          onPick={(file, lines) => {
            setPicker(null);
            if (lines) add(file, lines);
            else fileOnly(file);
          }}
        />
      )}
    </div>
  );
}

const SIDE_OPTIONS: (Side | '')[] = ['', 'top', 'right', 'bottom', 'left'];

function EdgePanel({ index, entry, updateFlow, onSelect, onEdgeLayout }: Props & { index: number }) {
  const edge = entry.flow.edges[index]!;
  const l = entry.layout.edges?.[edgeKey(edge)] ?? {};
  const label = (id: string) => entry.flow.nodes.find((n) => n.id === id)?.label || id;
  const setSide = (end: 'from' | 'to', v: string) => onEdgeLayout(index, { ...l, [end]: (v || undefined) as Side | undefined });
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
      <div className="mt-2 flex gap-2">
        {(['from', 'to'] as const).map((end) => (
          <label key={end} className="block flex-1 text-xs text-zinc-500">
            {end === 'from' ? 'Leaves from' : 'Enters at'}
            <select className="w-full rounded border border-zinc-300 bg-white px-2 py-1 text-sm" value={l[end] ?? ''} onChange={(e) => setSide(end, e.target.value)} data-testid={`edge-side-${end}`}>
              {SIDE_OPTIONS.map((s) => (
                <option key={s} value={s}>
                  {s || 'auto'}
                </option>
              ))}
            </select>
          </label>
        ))}
      </div>
      <p className="mt-2 text-[11px] text-zinc-500">Drag any part of the arrow to move it (double-click resets); drag either end onto another dot to re-attach it.</p>
      <div className="mt-3 flex gap-2">
        <Button onClick={() => onEdgeLayout(index, null)} disabled={!l.from && !l.to && !l.route && !l.dx && !l.dy} testId="edge-reset" title="Back to automatic sides and path">
          Reset shape
        </Button>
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
