// The only module that talks to the flowtrack server.
import type { AppState } from '../../src/server/app';
import type { Flow, Layout } from '../../src/core/schema';
import type { FlowCheck } from '../../src/core/staleness';
import type { DbSchema } from '../../src/core/dbschema';

export type { AppState, Flow, Layout, FlowCheck };
export type { FlowEntry } from '../../src/server/app';
export type { FlowNode, FlowEdge, CodeRef, NodeKind, TableRef, EdgeLayout, EdgeRoute, Side } from '../../src/core/schema';
export type { DbSchema, DbTable, DbColumn } from '../../src/core/dbschema';
export type { RefCheck, RefStatus } from '../../src/core/staleness';

export class ApiError extends Error {
  constructor(
    message: string,
    public details: string[] = [],
  ) {
    super(message);
  }
}

async function call<T>(method: string, url: string, body?: unknown): Promise<T> {
  const res = await fetch(url, {
    method,
    headers: body === undefined ? undefined : { 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = (await res.json().catch(() => ({}))) as T & { error?: string; details?: string[] };
  if (!res.ok) throw new ApiError(data.error ?? `${res.status} ${res.statusText}`, data.details ?? []);
  return data;
}

export interface FileSlice {
  path: string;
  lang: string;
  total: number;
  from: number;
  to: number;
  text: string;
}

const enc = encodeURIComponent;

export const api = {
  state: () => call<AppState>('GET', '/api/state'),
  createFlow: (title: string, folder = '') => call<{ id: string }>('POST', '/api/flows', { title, folder }),
  saveFlow: (id: string, flow: Flow) => call<{ flow: Flow; check: FlowCheck }>('PUT', `/api/flows/${enc(id)}`, { flow }),
  deleteFlow: (id: string) => call<{ ok: true }>('DELETE', `/api/flows/${enc(id)}`),
  moveFlow: (id: string, folder: string) => call<{ ok: true }>('POST', `/api/flows/${enc(id)}/move`, { folder }),
  createFolder: (path: string) => call<{ path: string }>('POST', '/api/folders', { path }),
  renameFolder: (from: string, to: string) => call<{ path: string }>('POST', '/api/folders/rename', { from, to }),
  deleteFolder: (path: string) => call<{ ok: true }>('DELETE', `/api/folders?${new URLSearchParams({ path })}`),
  saveConfig: (cfg: { name?: string; editor?: string }) => call<unknown>('PUT', '/api/config', cfg),
  saveLayout: (id: string, layout: Layout) => call<Layout>('PUT', `/api/flows/${enc(id)}/layout`, layout),
  clearLayout: (id: string) => call<{ ok: true }>('DELETE', `/api/flows/${enc(id)}/layout`),
  relink: (id: string) => call<{ changes: string[] }>('POST', `/api/flows/${enc(id)}/relink`),
  /** DB tables read from the repo's schema files (Prisma, SQL, …). */
  schema: () => call<DbSchema>('GET', '/api/schema'),
  files: () => call<{ files: string[] }>('GET', '/api/files'),
  file: (path: string, start: number, end: number) =>
    call<FileSlice>('GET', `/api/file?${new URLSearchParams({ path, start: String(start), end: String(end) })}`),
  fullFile: (path: string) => call<FileSlice>('GET', `/api/file?${new URLSearchParams({ path, full: '1' })}`),
  open: (file: string, line: number) => call<{ ok: true }>('POST', '/api/open', { file, line }),
};
