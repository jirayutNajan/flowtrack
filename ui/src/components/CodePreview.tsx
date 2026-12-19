import { useEffect, useRef, useState } from 'react';
import { codeToHtml } from 'shiki';
import { api, type CodeRef } from '../api';
import { Button } from './ui';

export function CodePreview({ codeRef, onError, maxHeight = 420 }: { codeRef: CodeRef; onError: (msg: string) => void; maxHeight?: number }) {
  const [html, setHtml] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const [start, end] = codeRef.lines;

  useEffect(() => {
    let cancelled = false;
    setError(null);
    api
      .file(codeRef.file, start, end)
      .then(async (slice) => {
        const render = (lang: string) =>
          codeToHtml(slice.text, {
            lang,
            theme: 'github-dark-dimmed',
            transformers: [
              {
                line(node, line) {
                  const n = slice.from + line - 1;
                  node.properties['data-line'] = n;
                  if (n >= start && n <= end) this.addClassToHast(node, 'hl');
                },
              },
            ],
          });
        let out: string;
        try {
          out = await render(slice.lang);
        } catch {
          out = await render('text');
        }
        if (!cancelled) setHtml(out);
      })
      .catch((e: Error) => !cancelled && setError(e.message));
    return () => {
      cancelled = true;
    };
  }, [codeRef.file, start, end]);

  // Scroll the highlighted range into view.
  useEffect(() => {
    const el = box.current?.querySelector('.line.hl');
    if (el && box.current) box.current.scrollTop = (el as HTMLElement).offsetTop - 40;
  }, [html]);

  const open = () => api.open(codeRef.file, start).catch((e: Error) => onError(e.message));

  return (
    <div className="overflow-hidden rounded-lg border border-zinc-800 bg-[#22272e]" data-testid="code-preview">
      <div className="flex items-center justify-between gap-2 border-b border-zinc-700 px-3 py-1.5">
        <span className="truncate font-mono text-xs text-sky-300" title={codeRef.file}>
          {codeRef.file} <span className="text-zinc-400">{start === end ? start : `${start}-${end}`}</span>
          {codeRef.symbol && <span className="text-zinc-500"> · {codeRef.symbol}</span>}
        </span>
        <Button variant="primary" onClick={open} testId="open-editor" title="Open in your editor at this line">
          Open in editor ↗
        </Button>
      </div>
      <div ref={box} className="code-preview relative overflow-auto" style={{ maxHeight }}>
        {error ? <div className="p-3 text-xs text-red-300">{error}</div> : html ? <div dangerouslySetInnerHTML={{ __html: html }} /> : <div className="p-3 text-xs text-zinc-400">Loading…</div>}
      </div>
    </div>
  );
}
