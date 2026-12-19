import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { createApp } from '../src/server/app.js';
import type { AppState } from '../src/server/app.js';
import type { DbSchema } from '../src/core/dbschema.js';
import { demoCopy } from './helpers.js';

const H = { host: 'localhost:4321', 'content-type': 'application/json' };

function setup() {
  const store = demoCopy();
  const opened: [string, number][] = [];
  const { app } = createApp({ store, openInEditor: (f, l) => void opened.push([f, l]) });
  const req = (method: string, path: string, body?: unknown) =>
    app.request(path, { method, headers: H, body: body === undefined ? undefined : JSON.stringify(body) });
  return { store, app, req, opened };
}

describe('server', () => {
  it('returns state with flows, checks and tables', async () => {
    const { req } = setup();
    const s = (await (await req('GET', '/api/state')).json()) as AppState;
    expect(s.flows.map((f) => f.flow.id).sort()).toEqual(['create-project', 'issue-receipt']);
    expect(s.flows.every((f) => f.check.outdated === 0)).toBe(true);
    expect(s.tables.find((t) => t.table === 'project')?.flows).toHaveLength(2);
  });

  it('rejects non-localhost hosts', async () => {
    const { app } = setup();
    const res = await app.request('/api/state', { headers: { host: 'evil.example.com' } });
    expect(res.status).toBe(403);
  });

  it('creates, updates (fills hashes), renames and deletes flows', async () => {
    const { req, store } = setup();
    const { id } = (await (await req('POST', '/api/flows', { title: 'Login flow' })).json()) as { id: string };
    expect(id).toBe('login-flow');
    const flow = store.loadFlow(id);
    flow.nodes.push({ id: 'check', kind: 'step', label: 'Check', code: [{ file: 'src/db/schema.sql', lines: [1, 2] }] });
    const put = await req('PUT', `/api/flows/${id}`, { flow });
    expect(put.status).toBe(200);
    expect(store.loadFlow(id).nodes[1]!.code![0]!.hash).toBeTruthy();

    const bad = await req('PUT', `/api/flows/${id}`, { flow: { ...flow, edges: [{ from: 'x', to: 'y' }] } });
    expect(bad.status).toBe(400);
    expect(((await bad.json()) as { details: string[] }).details.join()).toContain('not a node id');

    expect((await req('PUT', `/api/flows/${id}`, { flow: { ...flow, id: 'login' } })).status).toBe(200);
    expect(store.hasFlow('login')).toBe(true);
    expect(store.hasFlow(id)).toBe(false);

    expect((await req('DELETE', '/api/flows/login')).status).toBe(200);
    expect(store.hasFlow('login')).toBe(false);
  });

  it('manages folders, moves flows, saves config and lists files', async () => {
    const { req, store } = setup();
    expect((await req('POST', '/api/folders', { path: 'admin' })).status).toBe(200);
    const { id } = (await (await req('POST', '/api/flows', { title: 'Approve book', folder: 'admin' })).json()) as { id: string };
    expect((await req('POST', '/api/flows/create-project/move', { folder: 'admin' })).status).toBe(200);
    let s = (await (await req('GET', '/api/state')).json()) as AppState;
    expect(s.folders).toEqual(['admin']);
    expect(Object.fromEntries(s.flows.map((f) => [f.flow.id, f.folder]))).toEqual({ [id]: 'admin', 'create-project': 'admin', 'issue-receipt': '' });

    expect((await req('POST', '/api/folders/rename', { from: 'admin', to: 'back-office' })).status).toBe(200);
    expect((await req('DELETE', '/api/folders?path=back-office')).status).toBe(200);
    s = (await (await req('GET', '/api/state')).json()) as AppState;
    expect(s.folders).toEqual([]);
    expect(s.flows.every((f) => f.folder === '')).toBe(true);
    expect((await req('POST', '/api/folders', { path: '../evil' })).status).toBe(400);

    await req('PUT', '/api/config', { editor: 'zed' });
    expect(store.loadConfig().editor).toBe('zed');

    const { files } = (await (await req('GET', '/api/files')).json()) as { files: string[] };
    expect(files).toContain('src/receipt/issueReceipt.ts');
    expect(files.some((f) => f.startsWith('.flowtrack'))).toBe(false);

    const full = (await (await req('GET', '/api/file?path=src/db/schema.sql&full=1')).json()) as { from: number; to: number; total: number };
    expect([full.from, full.to]).toEqual([1, full.total]);
  });

  it('checks and relinks code links on affected tables', async () => {
    const { req, store } = setup();
    const flow = store.loadFlow('create-project');
    flow.affects.tables = [{ name: 'project', note: 'created here', code: [{ file: 'src/db/schema.sql', lines: [1, 3] }] }, { name: 'receipt_book' }];
    const put = (await (await req('PUT', '/api/flows/create-project', { flow })).json()) as AppState['flows'][number];
    const ref = put.check.refs.find((r) => r.table === 'project')!;
    expect(ref.status).toBe('ok');
    expect(store.loadFlow('create-project').affects.tables[0]!.code![0]!.hash).toBeTruthy();
  });

  it('returns DB tables from schema files and reports which files it read', async () => {
    const store = demoCopy();
    const seen: string[][] = [];
    const { app } = createApp({ store, onSchemaFiles: (f) => void seen.push(f) });
    const s = (await (await app.request('/api/schema', { headers: H })).json()) as DbSchema;
    expect(s.tables.map((t) => t.name)).toEqual(['project', 'receipt', 'receipt_book']);
    expect(seen).toEqual([['src/db/schema.sql']]);
  });

  it('saves and clears layout', async () => {
    const { req, store } = setup();
    await req('PUT', '/api/flows/create-project/layout', { nodes: { start: { x: 10.4, y: 20 } } });
    expect(store.loadLayout('create-project').nodes.start).toEqual({ x: 10, y: 20 });
    const route = { from: 'bottom', to: 'top', at: [40.4, -10.2, 90] };
    await req('PUT', '/api/flows/create-project/layout', { nodes: {}, edges: { 'start->validate': { route } } });
    expect(store.loadLayout('create-project').edges['start->validate']).toEqual({ route: { ...route, at: [40, -10, 90] } });
    await req('DELETE', '/api/flows/create-project/layout');
    expect(store.loadLayout('create-project').nodes).toEqual({});
  });

  it('serves file slices and refuses paths outside the repo', async () => {
    const { req } = setup();
    const res = (await (await req('GET', '/api/file?path=src/receipt/issueReceipt.ts&start=16&end=18&context=2')).json()) as {
      from: number;
      to: number;
      lang: string;
      text: string;
    };
    expect(res).toMatchObject({ from: 14, to: 20, lang: 'typescript' });
    expect(res.text).toContain('project has expired');
    expect((await req('GET', '/api/file?path=../../etc/passwd')).status).toBe(400);
  });

  it('opens files in the editor', async () => {
    const { req, opened, store } = setup();
    expect((await req('POST', '/api/open', { file: 'src/db/schema.sql', line: 3 })).status).toBe(200);
    expect(opened[0]).toEqual([store.resolveInRepo('src/db/schema.sql'), 3]);
    expect((await req('POST', '/api/open', { file: '../x', line: 1 })).status).toBe(400);
  });

  it('relinks moved code', async () => {
    const { req, store } = setup();
    const file = store.resolveInRepo('src/receipt/issueReceipt.ts');
    const fs = await import('node:fs');
    fs.writeFileSync(file, '// moved\n' + readFileSync(file, 'utf8'));
    let s = (await (await req('GET', '/api/state')).json()) as AppState;
    expect(s.flows.find((f) => f.flow.id === 'issue-receipt')!.check.outdated).toBe(3);
    const r = (await (await req('POST', '/api/flows/issue-receipt/relink')).json()) as { changes: string[] };
    expect(r.changes).toHaveLength(3);
    s = (await (await req('GET', '/api/state')).json()) as AppState;
    expect(s.flows.find((f) => f.flow.id === 'issue-receipt')!.check.outdated).toBe(0);
  });

  it('notifies listeners', async () => {
    const store = demoCopy();
    const { app, notify } = createApp({ store });
    const res = await app.request('/api/events', { headers: H });
    const reader = res.body!.getReader();
    const first = new TextDecoder().decode((await reader.read()).value);
    expect(first).toContain('event: hello');
    notify('change');
    const second = new TextDecoder().decode((await reader.read()).value);
    expect(second).toContain('event: change');
    await reader.cancel();
    vi.restoreAllMocks();
  });
});
