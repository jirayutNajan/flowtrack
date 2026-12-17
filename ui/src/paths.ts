// Turning dropped files (from VS Code, Finder, a terminal…) into repo-relative paths. Pure functions.

export interface DroppedFile {
  /** Absolute path when the source gave one (VS Code, terminal); else null. */
  abs: string | null;
  /** File name (always present). */
  name: string;
  /** Line range when the source carried one (e.g. `#L10-L20`). */
  lines?: [number, number];
}

function fromUri(raw: string): DroppedFile | null {
  const s = raw.trim();
  if (!s) return null;
  let path = s;
  let frag = '';
  if (/^file:\/\//i.test(s)) {
    try {
      const u = new URL(s);
      path = decodeURIComponent(u.pathname);
      frag = u.hash;
      // file:///C:/x → C:/x
      if (/^\/[A-Za-z]:\//.test(path)) path = path.slice(1);
    } catch {
      return null;
    }
  } else if (!/^(\/|[A-Za-z]:[\\/])/.test(s)) {
    return null;
  } else {
    // "/abs/path.ts:10-20" or "/abs/path.ts#L10"
    const m = /^(.*?)(?::(\d+)(?:[-:](\d+))?|#.*)$/.exec(s);
    if (m && (m[2] || s.includes('#'))) {
      path = m[1]!;
      frag = m[2] ? `#L${m[2]}${m[3] ? `-L${m[3]}` : ''}` : s.slice(s.indexOf('#'));
    }
  }
  const lm = /^#L?(\d+)(?:(?:-L?|,)(\d+))?/.exec(frag);
  const lines: [number, number] | undefined = lm ? [Number(lm[1]), Number(lm[2] ?? lm[1])] : undefined;
  const name = path.split(/[\\/]/).pop() ?? path;
  return { abs: path.replace(/\\/g, '/'), name, ...(lines && lines[1] >= lines[0] ? { lines } : {}) };
}

/** Read what was dropped. Handles VS Code (resourceurls / codefiles / uri-list), Finder (File objects) and plain paths. */
export function readDrop(dt: Pick<DataTransfer, 'getData' | 'types'> & { files?: ArrayLike<{ name: string }> }): DroppedFile[] {
  const out: DroppedFile[] = [];
  const push = (f: DroppedFile | null) => f && !out.some((o) => o.abs === f.abs && o.name === f.name) && out.push(f);
  const json = (type: string): string[] => {
    try {
      const v = JSON.parse(dt.getData(type) || '[]') as unknown;
      return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];
    } catch {
      return [];
    }
  };
  for (const u of json('resourceurls')) push(fromUri(u));
  for (const p of json('codefiles')) push(fromUri(p));
  for (const line of (dt.getData('text/uri-list') || '').split(/\r?\n/)) if (!line.startsWith('#')) push(fromUri(line));
  if (!out.length) for (const line of (dt.getData('text/plain') || '').split(/\r?\n/)) push(fromUri(line));
  if (!out.length && dt.files) for (let i = 0; i < dt.files.length; i++) push({ abs: null, name: dt.files[i]!.name });
  return out;
}

/** Absolute path → repo-relative posix path, or null when it is outside the repo. */
export function toRepoPath(abs: string, root: string): string | null {
  const norm = (p: string) => p.replace(/\\/g, '/').replace(/\/+$/, '');
  const a = norm(abs);
  const r = norm(root);
  const strip = (x: string) => x.replace(/^\/private(?=\/(?:tmp|var)\/)/, '');
  for (const [p, q] of [
    [a, r],
    [strip(a), strip(r)],
  ] as const) {
    if (p.toLowerCase().startsWith(`${q.toLowerCase()}/`)) return p.slice(q.length + 1);
  }
  return null;
}

/** Repo files whose name matches (for Finder drops, which give only a name). */
export function matchByName(name: string, files: string[]): string[] {
  return files.filter((f) => f === name || f.endsWith(`/${name}`));
}

/** Fuzzy score for the file picker: substring beats subsequence; shorter paths and name hits rank higher. -1 = no match. */
export function fuzzyScore(query: string, path: string): number {
  const q = query.trim().toLowerCase();
  if (!q) return 1;
  const p = path.toLowerCase();
  const name = p.slice(p.lastIndexOf('/') + 1);
  if (name.startsWith(q)) return 1000 - p.length;
  if (name.includes(q)) return 800 - p.length;
  if (p.includes(q)) return 600 - p.length;
  let i = 0;
  let gaps = 0;
  for (const ch of p) {
    if (ch === q[i]) i++;
    else if (i > 0) gaps++;
    if (i === q.length) return 300 - gaps - p.length / 10;
  }
  return -1;
}
