import { useMemo, useState } from 'react';
import type { AppState } from '../api';
import { fuzzyScore } from '../paths';

/** ⌘/Ctrl+P: jump to a flow by title. */
export function QuickOpen({ state, onOpen, onClose }: { state: AppState; onOpen: (id: string) => void; onClose: () => void }) {
  const [q, setQ] = useState('');
  const [cursor, setCursor] = useState(0);
  const items = useMemo(
    () =>
      state.flows
        .map((e) => ({ e, s: fuzzyScore(q, `${e.folder ? `${e.folder}/` : ''}${e.flow.title}`) }))
        .filter((x) => x.s >= 0)
        .sort((a, b) => b.s - a.s)
        .map((x) => x.e),
    [q, state.flows],
  );
  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center bg-black/10 pt-[10vh]" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="w-[min(560px,92vw)] overflow-hidden rounded-lg border border-zinc-300 bg-white shadow-2xl" data-testid="quick-open">
        <input
          autoFocus
          className="w-full border-b border-zinc-200 px-3 py-2 text-sm outline-none"
          placeholder="Go to flow…"
          value={q}
          onChange={(e) => {
            setQ(e.target.value);
            setCursor(0);
          }}
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown') {
              e.preventDefault();
              setCursor((c) => Math.min(c + 1, items.length - 1));
            } else if (e.key === 'ArrowUp') {
              e.preventDefault();
              setCursor((c) => Math.max(c - 1, 0));
            }
            else if (e.key === 'Enter' && items[cursor]) onOpen(items[cursor].flow.id);
            else if (e.key === 'Escape') onClose();
          }}
        />
        <ul className="max-h-[50vh] overflow-y-auto py-1 text-sm">
          {items.map((e, i) => (
            <li key={e.flow.id}>
              <button
                className={`flex w-full items-baseline gap-2 px-3 py-1 text-left ${i === cursor ? 'bg-blue-600 text-white' : 'hover:bg-zinc-100'}`}
                onMouseEnter={() => setCursor(i)}
                onClick={() => onOpen(e.flow.id)}
              >
                <span className="truncate">{e.flow.title}</span>
                <span className={`truncate text-xs ${i === cursor ? 'text-blue-100' : 'text-zinc-400'}`}>{e.folder}</span>
              </button>
            </li>
          ))}
          {!items.length && <li className="px-3 py-2 text-zinc-500">No flows match.</li>}
        </ul>
      </div>
    </div>
  );
}
