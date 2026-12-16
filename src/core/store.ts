import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import YAML from 'yaml';
import {
  ConfigSchema,
  FlowSchema,
  LayoutSchema,
  formatIssues,
  type Config,
  type Flow,
  type FlowInput,
  type Layout,
} from './schema.js';

export const DIR_NAME = '.flowtrack';

export interface FlowLoadError {
  file: string;
  messages: string[];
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

  flowPath(id: string) {
    return join(this.flowsDir, `${id}.yaml`);
  }
  layoutPath(id: string) {
    return join(this.layoutDir, `${id}.json`);
  }

  /** Load every flow; invalid files are reported in `errors`, not thrown. */
  loadFlows(): { flows: Flow[]; errors: FlowLoadError[] } {
    const flows: Flow[] = [];
    const errors: FlowLoadError[] = [];
    if (!existsSync(this.flowsDir)) return { flows, errors };
    const files = readdirSync(this.flowsDir)
      .filter((f) => /\.ya?ml$/.test(f))
      .sort();
    for (const f of files) {
      const rel = `${DIR_NAME}/flows/${f}`;
      try {
        const res = parseFlow(readFileSync(join(this.flowsDir, f), 'utf8'));
        if (!res.ok) {
          errors.push({ file: rel, messages: res.errors });
          continue;
        }
        const expected = f.replace(/\.ya?ml$/, '');
        if (res.flow.id !== expected) {
          errors.push({ file: rel, messages: [`id "${res.flow.id}" must match file name "${expected}"`] });
          continue;
        }
        flows.push(res.flow);
      } catch (e) {
        errors.push({ file: rel, messages: [(e as Error).message] });
      }
    }
    flows.sort((a, b) => a.title.localeCompare(b.title));
    return { flows, errors };
  }

  loadFlow(id: string): Flow {
    const file = this.flowPath(id);
    if (!existsSync(file)) throw new FlowtrackError(`flow "${id}" not found`);
    const res = parseFlow(readFileSync(file, 'utf8'));
    if (!res.ok) throw new FlowtrackError(`flow "${id}" is invalid`, res.errors);
    return res.flow;
  }

  hasFlow(id: string): boolean {
    return existsSync(this.flowPath(id));
  }

  /** Validate and write a flow. Throws FlowtrackError on invalid input. */
  saveFlow(input: FlowInput | Flow): Flow {
    const parsed = FlowSchema.safeParse(input);
    if (!parsed.success) throw new FlowtrackError('invalid flow', formatIssues(parsed.error));
    mkdirSync(this.flowsDir, { recursive: true });
    writeFileSync(this.flowPath(parsed.data.id), stringifyFlow(parsed.data));
    return parsed.data;
  }

  /** Rename a flow id: moves its file + layout and updates references in other flows. */
  renameFlow(oldId: string, newId: string): void {
    if (oldId === newId) return;
    if (this.hasFlow(newId)) throw new FlowtrackError(`flow "${newId}" already exists`);
    const flow = this.loadFlow(oldId);
    this.saveFlow({ ...flow, id: newId });
    rmSync(this.flowPath(oldId));
    if (existsSync(this.layoutPath(oldId))) renameSync(this.layoutPath(oldId), this.layoutPath(newId));
    for (const other of this.loadFlows().flows) {
      if (other.affects.flows.includes(oldId)) {
        this.saveFlow({ ...other, affects: { ...other.affects, flows: other.affects.flows.map((f) => (f === oldId ? newId : f)) } });
      }
    }
  }

  deleteFlow(id: string): void {
    if (!this.hasFlow(id)) throw new FlowtrackError(`flow "${id}" not found`);
    rmSync(this.flowPath(id));
    rmSync(this.layoutPath(id), { force: true });
  }

  loadLayout(id: string): Layout {
    const file = this.layoutPath(id);
    if (!existsSync(file)) return { nodes: {} };
    try {
      const parsed = LayoutSchema.safeParse(JSON.parse(readFileSync(file, 'utf8')));
      return parsed.success ? parsed.data : { nodes: {} };
    } catch {
      return { nodes: {} };
    }
  }

  saveLayout(id: string, layout: Layout): Layout {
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
    writeFileSync(this.layoutPath(id), JSON.stringify({ nodes }, null, 2) + '\n');
    return { nodes };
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

/** Stable, readable YAML: drops empty optionals, uses inline style for short lists. */
export function stringifyFlow(flow: Flow): string {
  const clean = {
    id: flow.id,
    title: flow.title,
    ...(flow.description ? { description: flow.description } : {}),
    affects: { tables: flow.affects.tables, flows: flow.affects.flows },
    nodes: flow.nodes.map((n) => ({
      id: n.id,
      kind: n.kind,
      label: n.label,
      ...(n.note ? { note: n.note } : {}),
      ...(n.parent ? { parent: n.parent } : {}),
      ...(n.code && n.code.length
        ? {
            code: n.code.map((c) => ({
              file: c.file,
              lines: c.lines,
              ...(c.symbol ? { symbol: c.symbol } : {}),
              ...(c.hash ? { hash: c.hash } : {}),
            })),
          }
        : {}),
    })),
    edges: flow.edges.map((e) => ({ from: e.from, to: e.to, ...(e.label ? { label: e.label } : {}) })),
  };
  const doc = new YAML.Document(clean);
  YAML.visit(doc, {
    Pair(_, pair) {
      const key = YAML.isScalar(pair.key) ? pair.key.value : undefined;
      if ((key === 'tables' || key === 'flows' || key === 'lines') && YAML.isSeq(pair.value)) pair.value.flow = true;
    },
  });
  const edges = doc.get('edges');
  if (YAML.isSeq(edges)) for (const item of edges.items) if (YAML.isMap(item)) item.flow = true;
  return doc.toString({ lineWidth: 0 });
}
