import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import YAML from 'yaml';
import {
  ConfigSchema,
  FlowSchema,
  LayoutSchema,
  formatIssues,
  type CodeRef,
  type Config,
  type Flow,
  type FlowInput,
  type Layout,
  type LayoutInput,
} from './schema.js';

export const DIR_NAME = '.flowtrack';

export interface FlowLoadError {
  file: string;
  messages: string[];
}

export interface LoadedFlows {
  flows: Flow[];
  errors: FlowLoadError[];
  /** Folder of each flow, relative to `.flowtrack/flows/` ("" = top level). */
  folderOf: Record<string, string>;
  /** Every folder under `.flowtrack/flows/`, including empty ones, sorted. */
  folders: string[];
}

/** Folder names: any characters except path separators and characters invalid in file names. */
const FOLDER_SEGMENT = /^(?!\.)[^\\/:*?"<>|]+$/;

/** Normalize a folder path ("a/b", "" = top level); throws on "..", empty or hidden segments. */
export function normalizeFolder(folder: string | undefined): string {
  const parts = (folder ?? '')
    .replace(/\\/g, '/')
    .split('/')
    .map((s) => s.trim())
    .filter(Boolean);
  for (const p of parts) {
    if (!FOLDER_SEGMENT.test(p) || p === '..') throw new FlowtrackError(`bad folder name "${p}"`);
  }
  return parts.join('/');
}

export class FlowtrackError extends Error {
  constructor(
    message: string,
    public details: string[] = [],
  ) {
    super(message);
  }
}

/** Walk up from `start` to find the repo root that contains `.flowtrack/`. */
export function findRoot(start: string): string | null {
  let dir = resolve(start);
  for (;;) {
    if (existsSync(join(dir, DIR_NAME))) return dir;
    const parent = dirname(dir);
    if (parent === dir) return null;
    dir = parent;
  }
}

/** Reads and writes the `.flowtrack/` folder of one target repo. */
export class Store {
  readonly root: string;
  readonly dir: string;

  constructor(root: string) {
    this.root = resolve(root);
    this.dir = join(this.root, DIR_NAME);
  }

  get flowsDir() {
    return join(this.dir, 'flows');
  }
  get layoutDir() {
    return join(this.dir, 'layout');
  }

  exists(): boolean {
    return existsSync(this.dir);
  }

  /** Create `.flowtrack/` with config + folders. Safe to re-run. */
  init(name?: string): void {
    mkdirSync(this.flowsDir, { recursive: true });
    mkdirSync(this.layoutDir, { recursive: true });
    const cfg = join(this.dir, 'config.yaml');
    if (!existsSync(cfg)) {
      writeFileSync(
        cfg,
        `# flowtrack config\nname: ${JSON.stringify(name ?? this.root.split(sep).pop() ?? 'project')}\n` +
          `# editor for "Open in editor": code | cursor | webstorm | zed | ... (empty = auto-detect)\neditor: ""\nport: 4321\n`,
      );
    }
  }

  loadConfig(): Config {
    const file = join(this.dir, 'config.yaml');
    if (!existsSync(file)) return {};
    const parsed = ConfigSchema.safeParse(YAML.parse(readFileSync(file, 'utf8')) ?? {});
    return parsed.success ? parsed.data : {};
  }

  /** Path of a flow's file: where it is now (any folder), else at the top level. */
  flowPath(id: string) {
    return this.locate(id) ?? join(this.flowsDir, `${id}.yaml`);
  }

  /** All flow files and folders under flows/ (recursive). */
  private walk(): { files: { abs: string; folder: string; name: string }[]; folders: string[] } {
    const files: { abs: string; folder: string; name: string }[] = [];
    const folders: string[] = [];
    const visit = (dir: string, folder: string) => {
      let entries;
      try {
        entries = readdirSync(dir, { withFileTypes: true });
      } catch {
        return;
      }
      for (const e of entries.sort((a, b) => a.name.localeCompare(b.name))) {
        if (e.name.startsWith('.')) continue;
        if (e.isDirectory()) {
          const sub = folder ? `${folder}/${e.name}` : e.name;
          folders.push(sub);
          visit(join(dir, e.name), sub);
        } else if (/\.ya?ml$/.test(e.name)) files.push({ abs: join(dir, e.name), folder, name: e.name });
      }
    };
    visit(this.flowsDir, '');
    return { files, folders };
  }

  private locate(id: string): string | null {
    for (const ext of ['yaml', 'yml']) {
      const top = join(this.flowsDir, `${id}.${ext}`);
      if (existsSync(top)) return top;
    }
    const hit = this.walk().files.find((f) => f.name.replace(/\.ya?ml$/, '') === id);
    return hit?.abs ?? null;
  }

  folderDir(folder: string) {
    return join(this.flowsDir, ...normalizeFolder(folder).split('/').filter(Boolean));
  }

  /** Create a folder (with a .gitkeep so git keeps it while empty). */
  createFolder(folder: string): string {
    const f = normalizeFolder(folder);
    if (!f) throw new FlowtrackError('folder name is required');
    const dir = this.folderDir(f);
    mkdirSync(dir, { recursive: true });
    if (!readdirSync(dir).length) writeFileSync(join(dir, '.gitkeep'), '');
    return f;
  }

  /** Rename / move a folder (with its flows). */
  renameFolder(from: string, to: string): string {
    const a = normalizeFolder(from);
    const b = normalizeFolder(to);
    if (!a || !b) throw new FlowtrackError('folder name is required');
    if (a === b) return b;
    if (b.startsWith(`${a}/`)) throw new FlowtrackError('cannot move a folder into itself');
    if (!existsSync(this.folderDir(a))) throw new FlowtrackError(`folder "${a}" not found`);
    if (existsSync(this.folderDir(b))) throw new FlowtrackError(`folder "${b}" already exists`);
    mkdirSync(dirname(this.folderDir(b)), { recursive: true });
    renameSync(this.folderDir(a), this.folderDir(b));
    return b;
  }

  /** Delete a folder; flows inside move up to its parent folder (nothing is lost). */
  deleteFolder(folder: string): void {
    const f = normalizeFolder(folder);
    if (!f) throw new FlowtrackError('cannot delete the top level');
    const dir = this.folderDir(f);
    if (!existsSync(dir)) throw new FlowtrackError(`folder "${f}" not found`);
    const parent = f.includes('/') ? f.slice(0, f.lastIndexOf('/')) : '';
    const { files, folders } = this.walk();
    // Move flows up first (deepest folders keep their relative structure under the parent).
    for (const sub of folders.filter((x) => x === f || x.startsWith(`${f}/`))) {
      const rest = sub.slice(f.length + 1);
      const target = [parent, rest].filter(Boolean).join('/');
      if (rest) mkdirSync(this.folderDir(target), { recursive: true });
    }
    for (const file of files.filter((x) => x.folder === f || x.folder.startsWith(`${f}/`))) {
      const rest = file.folder.slice(f.length + 1);
      const target = [parent, rest].filter(Boolean).join('/');
      const dest = join(this.folderDir(target), file.name);
      if (existsSync(dest)) throw new FlowtrackError(`cannot move ${file.name} up: a file with that name already exists`);
      renameSync(file.abs, dest);
    }
    rmSync(dir, { recursive: true, force: true });
  }

  /** Move a flow file into a folder ("" = top level). */
  moveFlow(id: string, folder: string): void {
    const from = this.locate(id);
    if (!from) throw new FlowtrackError(`flow "${id}" not found`);
    const f = normalizeFolder(folder);
    const dir = this.folderDir(f);
    mkdirSync(dir, { recursive: true });
    const to = join(dir, `${id}.yaml`);
    if (resolve(from) === resolve(to)) return;
    renameSync(from, to);
    // Drop the placeholder once a folder has real content; leave it otherwise.
    const keep = join(dir, '.gitkeep');
    if (existsSync(keep)) rmSync(keep);
    const oldDir = dirname(from);
    // Keep the (now empty) old folder visible, like a folder in an editor's file tree.
    if (oldDir !== this.flowsDir && readdirSync(oldDir).length === 0) writeFileSync(join(oldDir, '.gitkeep'), '');
  }
  layoutPath(id: string) {
    return join(this.layoutDir, `${id}.json`);
  }

  /** Load every flow (in any folder); invalid files are reported in `errors`, not thrown. */
  loadFlows(): LoadedFlows {
    const flows: Flow[] = [];
    const errors: FlowLoadError[] = [];
    const folderOf: Record<string, string> = {};
    if (!existsSync(this.flowsDir)) return { flows, errors, folderOf, folders: [] };
    const { files, folders } = this.walk();
    for (const f of files) {
      const rel = `${DIR_NAME}/flows/${f.folder ? `${f.folder}/` : ''}${f.name}`;
      try {
        const res = parseFlow(readFileSync(f.abs, 'utf8'));
        if (!res.ok) {
          errors.push({ file: rel, messages: res.errors });
          continue;
        }
        const expected = f.name.replace(/\.ya?ml$/, '');
        if (res.flow.id !== expected) {
          errors.push({ file: rel, messages: [`id "${res.flow.id}" must match file name "${expected}"`] });
          continue;
        }
        if (res.flow.id in folderOf) {
          errors.push({ file: rel, messages: [`flow id "${res.flow.id}" is already used by another file (ids must be unique across folders)`] });
          continue;
        }
        folderOf[res.flow.id] = f.folder;
        flows.push(res.flow);
      } catch (e) {
        errors.push({ file: rel, messages: [(e as Error).message] });
      }
    }
    flows.sort((a, b) => a.title.localeCompare(b.title));
    return { flows, errors, folderOf, folders };
  }

  loadFlow(id: string): Flow {
    const file = this.flowPath(id);
    if (!existsSync(file)) throw new FlowtrackError(`flow "${id}" not found`);
    const res = parseFlow(readFileSync(file, 'utf8'));
    if (!res.ok) throw new FlowtrackError(`flow "${id}" is invalid`, res.errors);
    return res.flow;
  }

  hasFlow(id: string): boolean {
    return this.locate(id) !== null;
  }

  /** Validate and write a flow (in place; a new flow goes to `folder`, default top level). */
  saveFlow(input: FlowInput | Flow, folder?: string): Flow {
    const parsed = FlowSchema.safeParse(input);
    if (!parsed.success) throw new FlowtrackError('invalid flow', formatIssues(parsed.error));
    const existing = this.locate(parsed.data.id);
    const dir = this.folderDir(folder ?? '');
    mkdirSync(dir, { recursive: true });
    writeFileSync(existing ?? join(dir, `${parsed.data.id}.yaml`), stringifyFlow(parsed.data));
    if (!existing && existsSync(join(dir, '.gitkeep'))) rmSync(join(dir, '.gitkeep'));
    return parsed.data;
  }

  /** Update config.yaml keys, keeping its comments. */
  saveConfig(patch: Partial<Config>): Config {
    const file = join(this.dir, 'config.yaml');
    const doc = existsSync(file) ? YAML.parseDocument(readFileSync(file, 'utf8')) : new YAML.Document({});
    for (const [k, v] of Object.entries(patch)) if (v !== undefined) doc.set(k, v);
    const parsed = ConfigSchema.safeParse(doc.toJS() ?? {});
    if (!parsed.success) throw new FlowtrackError('invalid config', formatIssues(parsed.error));
    mkdirSync(this.dir, { recursive: true });
    writeFileSync(file, doc.toString());
    return parsed.data;
  }

  /** Repo files for the "browse" picker: git-tracked + untracked-not-ignored, else a filtered walk. */
  listRepoFiles(limit = 20000): string[] {
    const out: string[] = [];
    const SKIP = new Set(['node_modules', '.git', 'dist', 'build', '.next', 'coverage', '.turbo', '.cache', 'vendor', '.venv', '__pycache__', 'target']);
    const visit = (dir: string, rel: string) => {
      if (out.length >= limit) return;
      let entries;
      try {
        entries = readdirSync(dir, { withFileTypes: true });
      } catch {
        return;
      }
      for (const e of entries) {
        if (out.length >= limit) return;
        if (e.name === DIR_NAME || SKIP.has(e.name) || (e.name.startsWith('.') && e.isDirectory())) continue;
        const r = rel ? `${rel}/${e.name}` : e.name;
        if (e.isDirectory()) visit(join(dir, e.name), r);
        else if (e.isFile() && e.name !== '.DS_Store' && e.name !== 'Thumbs.db') out.push(r);
      }
    };
    visit(this.root, '');
    return out.sort();
  }

  /** Size check helper for previews. */
  fileSize(rel: string): number {
    return statSync(this.resolveInRepo(rel)).size;
  }

  /** Rename a flow id: moves its file + layout and updates references in other flows. */
  renameFlow(oldId: string, newId: string): void {
    if (oldId === newId) return;
    if (this.hasFlow(newId)) throw new FlowtrackError(`flow "${newId}" already exists`);
    const flow = this.loadFlow(oldId);
    const oldPath = this.flowPath(oldId);
    const folder = relative(this.flowsDir, dirname(oldPath)).split(sep).join('/');
    this.saveFlow({ ...flow, id: newId }, folder);
    rmSync(oldPath);
    if (existsSync(this.layoutPath(oldId))) renameSync(this.layoutPath(oldId), this.layoutPath(newId));
    for (const other of this.loadFlows().flows) {
      if (other.affects.flows.includes(oldId)) {
        this.saveFlow({ ...other, affects: { ...other.affects, flows: other.affects.flows.map((f) => (f === oldId ? newId : f)) } });
      }
    }
  }

  deleteFlow(id: string): void {
    if (!this.hasFlow(id)) throw new FlowtrackError(`flow "${id}" not found`);
    const file = this.flowPath(id);
    rmSync(file);
    rmSync(this.layoutPath(id), { force: true });
    const dir = dirname(file);
    if (dir !== this.flowsDir && readdirSync(dir).length === 0) writeFileSync(join(dir, '.gitkeep'), '');
  }

  loadLayout(id: string): Layout {
    const file = this.layoutPath(id);
    if (!existsSync(file)) return { nodes: {}, edges: {} };
    try {
      const parsed = LayoutSchema.safeParse(JSON.parse(readFileSync(file, 'utf8')));
      return parsed.success ? parsed.data : { nodes: {}, edges: {} };
    } catch {
      return { nodes: {}, edges: {} };
    }
  }

  saveLayout(id: string, layout: LayoutInput): Layout {
    const parsed = LayoutSchema.safeParse(layout);
    if (!parsed.success) throw new FlowtrackError('invalid layout', formatIssues(parsed.error));
    mkdirSync(this.layoutDir, { recursive: true });
    const round = (n: number) => Math.round(n);
    const nodes = Object.fromEntries(
      Object.entries(parsed.data.nodes).map(([k, b]) => [
        k,
        { x: round(b.x), y: round(b.y), ...(b.width ? { width: round(b.width) } : {}), ...(b.height ? { height: round(b.height) } : {}) },
      ]),
    );
    const edges = Object.fromEntries(
      Object.entries(parsed.data.edges)
        .map(([k, e]) => [
          k,
          {
            ...(e.from ? { from: e.from } : {}),
            ...(e.to ? { to: e.to } : {}),
            ...(e.route ? { route: { ...e.route, at: e.route.at.map(round) } } : {}),
            ...(e.dx && round(e.dx) ? { dx: round(e.dx) } : {}),
            ...(e.dy && round(e.dy) ? { dy: round(e.dy) } : {}),
          },
        ])
        .filter(([, e]) => Object.keys(e as object).length > 0),
    );
    const out: Layout = { nodes, edges };
    writeFileSync(this.layoutPath(id), JSON.stringify(Object.keys(edges).length ? out : { nodes }, null, 2) + '\n');
    return out;
  }

  clearLayout(id: string): void {
    rmSync(this.layoutPath(id), { force: true });
  }

  /** Resolve a repo-relative path; throws if it escapes the repo root. */
  resolveInRepo(file: string): string {
    const abs = resolve(this.root, file);
    const rel = relative(this.root, abs);
    if (rel.startsWith('..') || isAbsolute(rel)) throw new FlowtrackError(`path "${file}" is outside the repo`);
    return abs;
  }

  /** Normalize a user-given path (relative to cwd or absolute) to a repo-relative posix path. */
  toRepoPath(file: string, cwd: string = process.cwd()): string {
    const abs = resolve(cwd, file);
    const rel = relative(this.root, abs);
    if (rel.startsWith('..') || isAbsolute(rel)) throw new FlowtrackError(`path "${file}" is outside the repo`);
    return rel.split(sep).join('/');
  }
}

export function parseFlow(text: string): { ok: true; flow: Flow } | { ok: false; errors: string[] } {
  let raw: unknown;
  try {
    raw = YAML.parse(text);
  } catch (e) {
    return { ok: false, errors: [`YAML: ${(e as Error).message}`] };
  }
  const parsed = FlowSchema.safeParse(raw ?? {});
  return parsed.success ? { ok: true, flow: parsed.data } : { ok: false, errors: formatIssues(parsed.error) };
}

const cleanRef = (c: CodeRef) => ({
  file: c.file,
  lines: c.lines,
  ...(c.symbol ? { symbol: c.symbol } : {}),
  ...(c.hash ? { hash: c.hash } : {}),
});

/** Stable, readable YAML: drops empty optionals, uses inline style for short lists. */
export function stringifyFlow(flow: Flow): string {
  const clean = {
    id: flow.id,
    title: flow.title,
    ...(flow.description ? { description: flow.description } : {}),
    affects: {
      tables: flow.affects.tables.map((t) =>
        t.note || t.code?.length
          ? { name: t.name, ...(t.note ? { note: t.note } : {}), ...(t.code?.length ? { code: t.code.map(cleanRef) } : {}) }
          : t.name,
      ),
      flows: flow.affects.flows,
    },
    nodes: flow.nodes.map((n) => ({
      id: n.id,
      kind: n.kind,
      label: n.label,
      ...(n.note ? { note: n.note } : {}),
      ...(n.parent ? { parent: n.parent } : {}),
      ...(n.code && n.code.length ? { code: n.code.map(cleanRef) } : {}),
    })),
    edges: flow.edges.map((e) => ({ from: e.from, to: e.to, ...(e.label ? { label: e.label } : {}) })),
  };
  const doc = new YAML.Document(clean);
  YAML.visit(doc, {
    Pair(_, pair) {
      const key = YAML.isScalar(pair.key) ? pair.key.value : undefined;
      if ((key === 'tables' || key === 'flows' || key === 'lines') && YAML.isSeq(pair.value) && pair.value.items.every((i) => YAML.isScalar(i)))
        pair.value.flow = true;
    },
  });
  const edges = doc.get('edges');
  if (YAML.isSeq(edges)) for (const item of edges.items) if (YAML.isMap(item)) item.flow = true;
  return doc.toString({ lineWidth: 0 });
}
