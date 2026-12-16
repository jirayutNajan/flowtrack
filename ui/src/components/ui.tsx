import { useEffect, useRef, useState, type ReactNode } from 'react';

/** Text input that keeps a local draft and commits on blur / Enter (not on every keystroke). */
export function CommitInput(props: {
  value: string;
  onCommit: (v: string) => void;
  placeholder?: string;
  multiline?: boolean;
  className?: string;
  testId?: string;
  rows?: number;
}) {
  const [draft, setDraft] = useState(props.value);
  const focused = useRef(false);
  useEffect(() => {
    if (!focused.current) setDraft(props.value);
  }, [props.value]);
  const commit = () => {
    focused.current = false;
    if (draft !== props.value) props.onCommit(draft);
  };
  const common = {
    value: draft,
    placeholder: props.placeholder,
    'data-testid': props.testId,
    onFocus: () => (focused.current = true),
    onBlur: commit,
    className: `w-full rounded border border-zinc-300 bg-white px-2 py-1 text-sm outline-none focus:border-blue-500 focus:ring-1 focus:ring-blue-500 ${props.className ?? ''}`,
  };
  return props.multiline ? (
    <textarea
      {...common}
      rows={props.rows ?? 3}
      onChange={(e) => setDraft(e.target.value)}
      onKeyDown={(e) => {
        if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) (e.target as HTMLTextAreaElement).blur();
        if (e.key === 'Escape') {
          setDraft(props.value);
          focused.current = false;
          (e.target as HTMLTextAreaElement).blur();
        }
      }}
    />
  ) : (
    <input
      {...common}
      onChange={(e) => setDraft(e.target.value)}
      onKeyDown={(e) => {
        if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
        if (e.key === 'Escape') {
          setDraft(props.value);
          focused.current = false;
          (e.target as HTMLInputElement).blur();
        }
      }}
    />
  );
}

export function Section({ title, children, right, testId }: { title: string; children: ReactNode; right?: ReactNode; testId?: string }) {
  return (
    <section className="border-b border-zinc-200 px-4 py-3" data-testid={testId}>
      <div className="mb-2 flex items-center justify-between">
        <h3 className="text-[11px] font-semibold uppercase tracking-wider text-zinc-500">{title}</h3>
        {right}
      </div>
      {children}
    </section>
  );
}

export function Chip({ children, onRemove, onClick, active }: { children: ReactNode; onRemove?: () => void; onClick?: () => void; active?: boolean }) {
  return (
    <span
      className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-xs ${
        active ? 'border-blue-400 bg-blue-50 text-blue-800' : 'border-zinc-300 bg-white text-zinc-700'
      }`}
    >
      <button className="hover:underline" onClick={onClick} disabled={!onClick}>
        {children}
      </button>
      {onRemove && (
        <button className="text-zinc-400 hover:text-red-600" onClick={onRemove} title="Remove" aria-label="Remove">
          ×
        </button>
      )}
    </span>
  );
}

export function Button({
  children,
  onClick,
  variant = 'default',
  title,
  testId,
  disabled,
}: {
  children: ReactNode;
  onClick?: () => void;
  variant?: 'default' | 'primary' | 'danger' | 'ghost';
  title?: string;
  testId?: string;
  disabled?: boolean;
}) {
  const styles = {
    default: 'border border-zinc-300 bg-white text-zinc-700 hover:bg-zinc-50',
    primary: 'bg-blue-600 text-white hover:bg-blue-700',
    danger: 'border border-red-200 bg-white text-red-600 hover:bg-red-50',
    ghost: 'text-zinc-600 hover:bg-zinc-100',
  }[variant];
  return (
    <button className={`rounded px-2 py-1 text-xs font-medium disabled:opacity-50 ${styles}`} onClick={onClick} title={title} data-testid={testId} disabled={disabled}>
      {children}
    </button>
  );
}

export const STATUS_CHIP: Record<string, string> = {
  ok: 'bg-emerald-100 text-emerald-800',
  unhashed: 'bg-zinc-100 text-zinc-600',
  moved: 'bg-amber-100 text-amber-800',
  changed: 'bg-red-100 text-red-800',
  missing: 'bg-red-200 text-red-900',
};
