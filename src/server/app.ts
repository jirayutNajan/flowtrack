import { existsSync, readFileSync, statSync } from 'node:fs';
import { extname } from 'node:path';
import { Hono, type Context } from 'hono';
import { streamSSE } from 'hono/streaming';
import { serveStatic } from '@hono/node-server/serve-static';
import { FlowSchema, LayoutSchema, formatIssues, slugify, type Flow, type Layout } from '../core/schema.js';
import { FlowtrackError, type Store } from '../core/store.js';
import { checkFlow, fillHashes, relinkFlow, splitLines, type FlowCheck } from '../core/staleness.js';
import { allTables, uniqueId, type TableUsage } from '../core/query.js';

export interface FlowEntry {
  flow: Flow;
  layout: Layout;
  check: FlowCheck;
}

export interface AppState {
  project: { name: string; root: string; editor: string };
  flows: FlowEntry[];
  errors: { file: string; messages: string[] }[];
  tables: TableUsage[];
}

export interface AppOptions {
  store: Store;
  /** Folder with the built UI (index.html). Omit to serve API only. */
  uiDir?: string;
  /** Open a file in the editor. Defaults to launch-editor. */
  openInEditor?: (absFile: string, line: number, editor: string | undefined) => Promise<void> | void;
}

const LANGS: Record<string, string> = {
  '.ts': 'typescript', '.tsx': 'tsx', '.js': 'javascript', '.jsx': 'jsx', '.mjs': 'javascript', '.cjs': 'javascript',
  '.go': 'go', '.py': 'python', '.rb': 'ruby', '.rs': 'rust', '.java': 'java', '.kt': 'kotlin', '.swift': 'swift',
  '.php': 'php', '.cs': 'csharp', '.c': 'c', '.h': 'c', '.cpp': 'cpp', '.sql': 'sql', '.json': 'json', '.yaml': 'yaml',
  '.yml': 'yaml', '.md': 'markdown', '.html': 'html', '.css': 'css', '.scss': 'scss', '.vue': 'vue', '.svelte': 'svelte',
  '.sh': 'bash', '.prisma': 'prisma', '.dart': 'dart', '.ex': 'elixir', '.exs': 'elixir', '.toml': 'toml',
};

export function langOf(file: string): string {
  return LANGS[extname(file).toLowerCase()] ?? 'text';
}

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]', '::1']);

export function createApp(opts: AppOptions) {
  const { store } = opts;
  const app = new Hono();
  const listeners = new Set<(event: string) => void>();
  const notify = (event = 'change') => listeners.forEach((l) => l(event));

  // Guard against DNS rebinding: only accept requests addressed to localhost.
  app.use('*', async (c, next) => {
    const host = (c.req.header('host') ?? '').replace(/:\d+$/, '');
    if (host && !LOCAL_HOSTS.has(host)) return c.text('Forbidden host', 403);
    await next();
  });

  app.onError((err, c) => {
    if (err instanceof FlowtrackError) return c.json({ error: err.message, details: err.details }, 400);
    console.error(err);
    return c.json({ error: (err as Error).message }, 500);
  });

  const state = (): AppState => {
    const { flows, errors } = store.loadFlows();
    const cfg = store.loadConfig();
    return {
      project: { name: cfg.name ?? store.root.split(/[\\/]/).pop() ?? '', root: store.root, editor: cfg.editor ?? '' },
      flows: flows.map((flow) => ({ flow, layout: store.loadLayout(flow.id), check: checkFlow(store, flow) })),
      errors,
      tables: allTables(flows),
    };
  };

  const body = async <T>(c: Context): Promise<T> => {
    try {
      return (await c.req.json()) as T;
    } catch {
      throw new FlowtrackError('request body must be JSON');
    }
  };

  app.get('/api/state', (c) => c.json(state()));

  app.post('/api/flows', async (c) => {
    const { title, id } = await body<{ title?: string; id?: string }>(c);
    if (!title?.trim()) throw new FlowtrackError('title is required');
    const taken = store.loadFlows().flows.map((f) => f.id);
    const newId = id ? id : uniqueId(slugify(title), taken);
    if (store.hasFlow(newId)) throw new FlowtrackError(`flow "${newId}" already exists`);
    store.saveFlow({ id: newId, title: title.trim(), nodes: [{ id: 'start', kind: 'start', label: 'Start' }] });
    notify();
    return c.json({ id: newId });
  });

  app.put('/api/flows/:id', async (c) => {
    const id = c.req.param('id');
    const { flow } = await body<{ flow: unknown }>(c);
    const parsed = FlowSchema.safeParse(flow);
    if (!parsed.success) throw new FlowtrackError('invalid flow', formatIssues(parsed.error));
    if (!store.hasFlow(id)) throw new FlowtrackError(`flow "${id}" not found`);
    if (parsed.data.id !== id) store.renameFlow(id, parsed.data.id);
    const saved = store.saveFlow(fillHashes(store, parsed.data));
    notify();
    return c.json({ flow: saved, check: checkFlow(store, saved) });
  });

  app.delete('/api/flows/:id', (c) => {
    store.deleteFlow(c.req.param('id'));
    notify();
    return c.json({ ok: true });
  });

  app.put('/api/flows/:id/layout', async (c) => {
    const id = c.req.param('id');
    if (!store.hasFlow(id)) throw new FlowtrackError(`flow "${id}" not found`);
    const parsed = LayoutSchema.safeParse(await body(c));
    if (!parsed.success) throw new FlowtrackError('invalid layout', formatIssues(parsed.error));
    return c.json(store.saveLayout(id, parsed.data));
  });

  app.delete('/api/flows/:id/layout', (c) => {
    store.clearLayout(c.req.param('id'));
    notify();
    return c.json({ ok: true });
  });

  app.post('/api/flows/:id/relink', (c) => {
    const { flow, changes } = relinkFlow(store, store.loadFlow(c.req.param('id')));
    if (changes.length) store.saveFlow(flow);
    notify();
    return c.json({ changes });
  });

  /** A slice of a repo file around [start, end] for the code preview. */
  app.get('/api/file', (c) => {
    const path = c.req.query('path') ?? '';
    const abs = store.resolveInRepo(path);
    if (!existsSync(abs) || !statSync(abs).isFile()) return c.json({ error: `file ${path} not found` }, 404);
    if (statSync(abs).size > 5_000_000) return c.json({ error: 'file too large to preview' }, 413);
    const lines = splitLines(readFileSync(abs, 'utf8'));
    const ctx = Number(c.req.query('context') ?? 12);
    const start = Math.max(1, Number(c.req.query('start') ?? 1));
    const end = Math.max(start, Number(c.req.query('end') ?? start));
    const from = Math.max(1, start - ctx);
    const to = Math.min(lines.length, end + ctx);
    return c.json({ path, lang: langOf(path), total: lines.length, from, to, text: lines.slice(from - 1, to).join('\n') });
  });

  app.post('/api/open', async (c) => {
    const { file, line } = await body<{ file: string; line?: number }>(c);
    const abs = store.resolveInRepo(file);
    if (!existsSync(abs)) throw new FlowtrackError(`file ${file} not found`);
    const editor = store.loadConfig().editor || undefined;
    const open = opts.openInEditor ?? defaultOpen;
    await open(abs, line ?? 1, editor);
    return c.json({ ok: true });
  });

  app.get('/api/events', (c) =>
    streamSSE(c, async (stream) => {
      let alive = true;
      const send = (event: string) => void stream.writeSSE({ event, data: String(Date.now()) }).catch(() => (alive = false));
      listeners.add(send);
      stream.onAbort(() => {
        alive = false;
      });
      await stream.writeSSE({ event: 'hello', data: 'ok' });
      while (alive) {
        await stream.sleep(15000);
        if (alive) await stream.writeSSE({ event: 'ping', data: '' }).catch(() => (alive = false));
      }
      listeners.delete(send);
    }),
  );

  app.all('/api/*', (c) => c.json({ error: 'not found' }, 404));

  if (opts.uiDir && existsSync(opts.uiDir)) {
    const uiDir = opts.uiDir;
    // Hashed assets can be cached; index.html must not be, or upgrades show a stale UI.
    app.use('/*', async (c, next) => {
      await next();
      if (!c.req.path.startsWith('/assets/')) c.header('Cache-Control', 'no-cache');
    });
    app.use('/*', serveStatic({ root: uiDir }));
    app.get('*', (c) => c.html(readFileSync(`${uiDir}/index.html`, 'utf8')));
  } else {
    app.get('/', (c) => c.text('flowtrack API is running. UI not built: run `npm run build` (or `npm run dev`).'));
  }

  return { app, notify };
}

async function defaultOpen(abs: string, line: number, editor: string | undefined) {
  const { default: launch } = await import('launch-editor');
  await new Promise<void>((resolve, reject) => {
    let failed = false;
    const onError = (_f: string, msg: string | null) => {
      failed = true;
      reject(new FlowtrackError(`could not open editor${msg ? `: ${msg}` : ''}. Set "editor" in .flowtrack/config.yaml (e.g. code, cursor).`));
    };
    if (editor) launch(`${abs}:${line}`, editor, onError);
    else launch(`${abs}:${line}`, onError);
    // launch-editor reports errors synchronously or shortly after spawn.
    setTimeout(() => !failed && resolve(), 300);
  });
}
