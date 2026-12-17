import { useEffect, useMemo, useRef, useState } from 'react';
import { api, type FileSlice } from '../api';
import { fuzzyScore } from '../paths';
import { Button } from './ui';

let filesCache: Promise<string[]> | null = null;
/** Repo file list, fetched once per page load (Refresh in the picker refetches). */
export function repoFiles(refresh = false): Promise<string[]> {
  if (!filesCache || refresh) filesCache = api.files().then((r) => r.files);
  filesCache.catch(() => (filesCache = null));
  return filesCache;
}

interface Props {
  /** Start on the line view of this file. */
  file?: string;
  lines?: [number, number];
  query?: string;
  onPick: (file: string, lines: [number, number] | null) => void;
  onClose: () => void;
}

/** "Browse" for code links: search the repo's files, then (optionally) click/shift-click the lines. */
export function FilePicker(props: Props) {
  const [file, setFile] = useState<string | null>(props.file ?? null);
  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center bg-black/20 pt-[8vh]" onMouseDown={(e) => e.target === e.currentTarget && props.onClose()}>
      <div className="flex max-h-[80vh] w-[min(760px,92vw)] flex-col overflow-hidden rounded-lg border border-zinc-300 bg-white shadow-2xl" data-testid="file-picker">
        {file ? (
          <LinePicker file={file} initial={props.lines} onBack={() => setFile(null)} onPick={props.onPick} onClose={props.onClose} />
        ) : (
          <FileList query={props.query ?? ''} onChoose={setFile} onClose={props.onClose} />
        )}
      </div>
    </div>
  );
}

function FileList({ query: initial, onChoose, onClose }: { query: string; onChoose: (f: string) => void; onClose: () => void }) {
  const [files, setFiles] = useState<string[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [q, setQ] = useState(initial);
  const [cursor, setCursor] = useState(0);
  const list = useRef<HTMLUListElement>(null);

  useEffect(() => {
    repoFiles()
      .then(setFiles)
      .catch((e: Error) => setError(e.message));
  }, []);

  const matches = useMemo(() => {
    if (!files) return [];
    return files
      .map((f) => ({ f, s: fuzzyScore(q, f) }))
      .filter((x) => x.s >= 0)
      .sort((a, b) => b.s - a.s)
      .slice(0, 200)
      .map((x) => x.f);
  }, [files, q]);

  useEffect(() => {
    list.current?.querySelector(`[data-i="${cursor}"]`)?.scrollIntoView({ block: 'nearest' });
  }, [cursor]);

  return (
    <>
      <div className="border-b border-zinc-200 p-2">
        <input
          autoFocus
          className="w-full rounded border border-blue-500 px-3 py-1.5 text-sm outline-none ring-1 ring-blue-500"
          placeholder="Search files by name (e.g. issueReceipt)"
          value={q}
          onChange={(e) => {
            setQ(e.target.value);
            setCursor(0);
          }}
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown') {
              e.preventDefault();
              setCursor((c) => Math.min(c + 1, matches.length - 1));
            } else if (e.key === 'ArrowUp') {
              e.preventDefault();
              setCursor((c) => Math.max(c - 1, 0));
            }
            else if (e.key === 'Enter' && matches[cursor]) onChoose(matches[cursor]);
            else if (e.key === 'Escape') onClose();
          }}
          data-testid="file-search"
        />
      </div>
      <ul ref={list} className="min-h-[120px] flex-1 overflow-y-auto py-1 font-mono text-xs">
        {error && <li className="px-3 py-2 text-red-600">{error}</li>}
        {!files && !error && <li className="px-3 py-2 text-zinc-500">Loading files…</li>}
        {files && !matches.length && <li className="px-3 py-2 text-zinc-500">No matching files.</li>}
        {matches.map((f, i) => {
          const slash = f.lastIndexOf('/');
          return (
            <li key={f} data-i={i}>
              <button
                className={`flex w-full items-baseline gap-2 px-3 py-1 text-left ${i === cursor ? 'bg-blue-600 text-white' : 'hover:bg-zinc-100'}`}
                onMouseEnter={() => setCursor(i)}
                onClick={() => onChoose(f)}
                data-testid="file-option"
              >
                <span className="font-semibold">{f.slice(slash + 1)}</span>
                <span className={`truncate ${i === cursor ? 'text-blue-100' : 'text-zinc-400'}`}>{slash > 0 ? f.slice(0, slash) : ''}</span>
              </button>
            </li>
          );
        })}
      </ul>
      <div className="flex items-center justify-between border-t border-zinc-200 px-3 py-1.5 text-[11px] text-zinc-500">
        <span>↑↓ to move · Enter to open · Esc to close</span>
        <button className="hover:text-blue-600" onClick={() => repoFiles(true).then(setFiles)}>
          Refresh list
        </button>
      </div>
    </>
  );
}

function LinePicker(props: { file: string; initial?: [number, number]; onBack: () => void; onPick: Props['onPick']; onClose: () => void }) {
  const [slice, setSlice] = useState<FileSlice | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [range, setRange] = useState<[number, number] | null>(props.initial ?? null);
  const anchor = useRef<number | null>(null);
  const selecting = useRef(false);
  const box = useRef<HTMLDivElement>(null);

  useEffect(() => {
    api
      .fullFile(props.file)
      .then(setSlice)
      .catch((e: Error) => setError(e.message));
  }, [props.file]);

  useEffect(() => {
    if (slice && props.initial) box.current?.querySelector(`[data-line="${props.initial[0]}"]`)?.scrollIntoView({ block: 'center' });
  }, [slice, props.initial]);

  useEffect(() => {
    const up = () => (selecting.current = false);
    window.addEventListener('mouseup', up);
    return () => window.removeEventListener('mouseup', up);
  }, []);

  const lines = useMemo(() => slice?.text.split('\n') ?? [], [slice]);
  const inRange = (n: number) => range && n >= range[0] && n <= range[1];

  const down = (n: number, shift: boolean) => {
    if (shift && anchor.current !== null) setRange([Math.min(anchor.current, n), Math.max(anchor.current, n)]);
    else {
      anchor.current = n;
      setRange([n, n]);
    }
    selecting.current = true;
  };
  const enter = (n: number) => {
    if (selecting.current && anchor.current !== null) setRange([Math.min(anchor.current, n), Math.max(anchor.current, n)]);
  };
  const setEdge = (i: 0 | 1, v: string) => {
    const n = Math.max(1, Math.min(Number(v) || 1, slice?.total ?? 1));
    const cur = range ?? [n, n];
    const next: [number, number] = i === 0 ? [n, Math.max(n, cur[1])] : [Math.min(cur[0], n), n];
    setRange(next);
  };

  return (
    <>
      <div className="flex items-center gap-2 border-b border-zinc-200 px-3 py-2">
        <button className="text-sm text-zinc-500 hover:text-blue-600" onClick={props.onBack} title="Pick another file">
          ←
        </button>
        <span className="min-w-0 flex-1 truncate font-mono text-xs font-semibold" title={props.file}>
          {props.file}
        </span>
        <span className="text-[11px] text-zinc-500">Click a line, shift-click (or drag) to select a range</span>
      </div>
      <div ref={box} className="flex-1 overflow-auto bg-zinc-50 py-1 font-mono text-[12px] leading-[1.55] select-none" data-testid="line-picker">
        {error && <div className="p-3 text-red-600">{error}</div>}
        {!slice && !error && <div className="p-3 text-zinc-500">Loading…</div>}
        {lines.map((text, i) => {
          const n = i + 1;
          return (
            <div
              key={n}
              data-line={n}
              className={`flex cursor-pointer whitespace-pre ${inRange(n) ? 'bg-blue-100' : 'hover:bg-zinc-200/60'}`}
              onMouseDown={(e) => down(n, e.shiftKey)}
              onMouseEnter={() => enter(n)}
              data-testid={`pick-line-${n}`}
            >
              <span className={`w-12 shrink-0 pr-3 text-right ${inRange(n) ? 'font-semibold text-blue-700' : 'text-zinc-400'}`}>{n}</span>
              <span className="pr-4">{text || ' '}</span>
            </div>
          );
        })}
      </div>
      <div className="flex flex-wrap items-center gap-2 border-t border-zinc-200 px-3 py-2 text-xs">
        <span className="text-zinc-500">Lines</span>
        <input className="w-16 rounded border border-zinc-300 px-1.5 py-0.5" type="number" min={1} value={range?.[0] ?? ''} onChange={(e) => setEdge(0, e.target.value)} data-testid="pick-start" />
        <span>–</span>
        <input className="w-16 rounded border border-zinc-300 px-1.5 py-0.5" type="number" min={1} value={range?.[1] ?? ''} onChange={(e) => setEdge(1, e.target.value)} data-testid="pick-end" />
        <span className="flex-1" />
        <Button variant="ghost" onClick={() => props.onPick(props.file, null)} title="Close and type the line numbers yourself" testId="pick-file-only">
          Type lines later
        </Button>
        <Button variant="primary" disabled={!range} onClick={() => range && props.onPick(props.file, range)} testId="pick-attach">
          Attach {range ? (range[0] === range[1] ? `line ${range[0]}` : `lines ${range[0]}–${range[1]}`) : ''}
        </Button>
      </div>
    </>
  );
}
