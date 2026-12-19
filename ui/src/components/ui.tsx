import { useEffect, useRef, useState, type ReactNode } from 'react';

/** Text input that keeps a local draft and commits on blur / Enter (not on every keystroke). */
export function CommitInput(props: {
  value: string;
  onCommit: (v: string) => void;
  placeholder?: string;
  multiline?: boolean;
  className?: string;
  testId?: string;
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
      className={`${common.className} ft-textarea`}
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

export function Section({ title, children, right, testId, help }: { title: string; children: ReactNode; right?: ReactNode; testId?: string; help?: string }) {
  return (
    <section className="border-b border-zinc-200 px-4 py-3" data-testid={testId}>
      <div className="mb-2 flex items-center justify-between gap-2">
        <h3 className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-zinc-500">
          {title}
          {help && <HelpTip text={help} />}
        </h3>
        {right}
      </div>
      {children}
    </section>
  );
}

/** A small "?" that explains something on hover (or focus). */
export function HelpTip({ text }: { text: string }) {
  return (
    <span className="group relative inline-flex normal-case tracking-normal" data-testid="help">
      <span
        tabIndex={0}
        aria-label={text}
        className="grid h-3.5 w-3.5 cursor-help place-items-center rounded-full border border-zinc-400 text-[9px] font-bold leading-none text-zinc-500 outline-none group-hover:border-blue-500 group-hover:text-blue-600"
      >
        ?
      </span>
      <span
        role="tooltip"
        className="pointer-events-none invisible absolute left-1/2 top-5 z-50 w-56 -translate-x-1/2 rounded-md bg-zinc-800 px-2.5 py-1.5 text-[11px] font-normal leading-snug text-white opacity-0 shadow-lg transition-opacity group-focus-within:visible group-focus-within:opacity-100 group-hover:visible group-hover:opacity-100"
      >
        {text}
      </span>
    </span>
  );
}

export interface MenuItem {
  label: string;
  onClick: () => void;
  danger?: boolean;
  disabled?: boolean;
  testId?: string;
}

/** Right-click style menu at a screen position. Closes on outside click / Escape. */
export function ContextMenu({ x, y, items, onClose }: { x: number; y: number; items: (MenuItem | 'sep')[]; onClose: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const down = (e: MouseEvent) => !ref.current?.contains(e.target as Node) && onClose();
    const key = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('mousedown', down);
    window.addEventListener('keydown', key);
    window.addEventListener('blur', onClose);
    return () => {
      window.removeEventListener('mousedown', down);
      window.removeEventListener('keydown', key);
      window.removeEventListener('blur', onClose);
    };
  }, [onClose]);
  const left = Math.min(x, window.innerWidth - 220);
  const top = Math.min(y, window.innerHeight - items.length * 30 - 16);
  return (
    <div ref={ref} className="fixed z-50 min-w-[200px] rounded-md border border-zinc-200 bg-white py-1 text-sm shadow-xl" style={{ left, top }} role="menu" data-testid="context-menu">
      {items.map((it, i) =>
        it === 'sep' ? (
          <div key={i} className="my-1 border-t border-zinc-100" />
        ) : (
          <button
            key={i}
            role="menuitem"
            disabled={it.disabled}
            className={`block w-full px-3 py-1 text-left hover:bg-blue-600 hover:text-white disabled:opacity-40 disabled:hover:bg-transparent ${it.danger ? 'text-red-600' : 'text-zinc-800'}`}
            onClick={() => {
              onClose();
              it.onClick();
            }}
            data-testid={it.testId}
          >
            {it.label}
          </button>
        ),
      )}
    </div>
  );
}

/** Vertical drag handle between panels (like VS Code's sash). Double-click resets. */
export function Sash({ onResize, onReset, testId }: { onResize: (dx: number) => void; onReset?: () => void; testId?: string }) {
  const resize = useRef(onResize);
  resize.current = onResize;
  return (
    <div
      className="group relative z-20 w-0 shrink-0 cursor-col-resize"
      onPointerDown={(e) => {
        if (e.button !== 0) return;
        e.preventDefault();
        let last = e.clientX;
        document.body.classList.add('resizing');
        const move = (ev: PointerEvent) => {
          const dx = ev.clientX - last;
          last = ev.clientX;
          if (dx) resize.current(dx);
        };
        const up = () => {
          document.body.classList.remove('resizing');
          window.removeEventListener('pointermove', move);
          window.removeEventListener('pointerup', up);
        };
        window.addEventListener('pointermove', move);
        window.addEventListener('pointerup', up);
      }}
      onDoubleClick={onReset}
      data-testid={testId}
    >
      <div className="absolute inset-y-0 -left-[3px] w-[6px] transition-colors delay-100 group-hover:bg-blue-500/60" />
    </div>
  );
}

/** Minimal inline icons (no icon dependency). */
export function Icon({ name, className = 'h-5 w-5' }: { name: keyof typeof ICONS; className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.6} strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden>
      {ICONS[name]}
    </svg>
  );
}

const ICONS = {
  details: (
    <>
      <rect x="4" y="3" width="16" height="18" rx="2" />
      <path d="M8 8h8M8 12h8M8 16h5" />
    </>
  ),
  files: (
    <>
      <path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" />
    </>
  ),
  search: (
    <>
      <circle cx="11" cy="11" r="6" />
      <path d="m20 20-4.5-4.5" />
    </>
  ),
  gear: (
    <>
      <circle cx="12" cy="12" r="3" />
      <path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z" />
    </>
  ),
  folder: <path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" />,
  flow: (
    <>
      <rect x="3" y="3" width="7" height="5" rx="1" />
      <rect x="14" y="16" width="7" height="5" rx="1" />
      <path d="M6.5 8v5a2 2 0 0 0 2 2H14" />
    </>
  ),
  chevron: <path d="m9 6 6 6-6 6" />,
  newFile: (
    <>
      <path d="M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9z" />
      <path d="M14 3v6h6M12 12v6M9 15h6" />
    </>
  ),
  newFolder: (
    <>
      <path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" />
      <path d="M12 10v6M9 13h6" />
    </>
  ),
  collapse: <path d="M7 9h10M7 15h10M4 4h16v16H4z" />,
  split: (
    <>
      <rect x="3" y="4" width="18" height="16" rx="2" />
      <path d="M12 4v16" />
    </>
  ),
  close: <path d="M6 6l12 12M18 6 6 18" />,
  more: (
    <>
      <circle cx="5" cy="12" r="1" />
      <circle cx="12" cy="12" r="1" />
      <circle cx="19" cy="12" r="1" />
    </>
  ),
  panelLeft: (
    <>
      <rect x="3" y="4" width="18" height="16" rx="2" />
      <path d="M9 4v16" />
    </>
  ),
  panelRight: (
    <>
      <rect x="3" y="4" width="18" height="16" rx="2" />
      <path d="M15 4v16" />
    </>
  ),
  database: (
    <>
      <ellipse cx="12" cy="5.5" rx="7.5" ry="2.8" />
      <path d="M4.5 5.5v13c0 1.5 3.4 2.8 7.5 2.8s7.5-1.3 7.5-2.8v-13M4.5 12c0 1.5 3.4 2.8 7.5 2.8s7.5-1.3 7.5-2.8" />
    </>
  ),
  refresh: <path d="M20 11a8 8 0 1 0-.7 4.5M20 4v7h-7" />,
  table: (
    <>
      <rect x="3" y="4" width="18" height="16" rx="2" />
      <path d="M3 10h18M9 10v10" />
    </>
  ),
};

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
