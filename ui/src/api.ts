// The only module that talks to the flowtrack server.
import type { AppState } from '../../src/server/app';
import type { Flow, Layout } from '../../src/core/schema';
import type { FlowCheck } from '../../src/core/staleness';

export type { AppState, Flow, Layout, FlowCheck };
export type { FlowEntry } from '../../src/server/app';
export type { FlowNode, FlowEdge, CodeRef, NodeKind } from '../../src/core/schema';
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

export const api = {
  state: () => call<AppState>('GET', '/api/state'),
  createFlow: (title: string) => call<{ id: string }>('POST', '/api/flows', { title }),
  saveFlow: (id: string, flow: Flow) => call<{ flow: Flow; check: FlowCheck }>('PUT', `/api/flows/${encodeURIComponent(id)}`, { flow }),
  deleteFlow: (id: string) => call<{ ok: true }>('DELETE', `/api/flows/${encodeURIComponent(id)}`),
  saveLayout: (id: string, layout: Layout) => call<Layout>('PUT', `/api/flows/${encodeURIComponent(id)}/layout`, layout),
  clearLayout: (id: string) => call<{ ok: true }>('DELETE', `/api/flows/${encodeURIComponent(id)}/layout`),
  relink: (id: string) => call<{ changes: string[] }>('POST', `/api/flows/${encodeURIComponent(id)}/relink`),
  file: (path: string, start: number, end: number) =>
    call<FileSlice>('GET', `/api/file?${new URLSearchParams({ path, start: String(start), end: String(end) })}`),
  open: (file: string, line: number) => call<{ ok: true }>('POST', '/api/open', { file, line }),
};
