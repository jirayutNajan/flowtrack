import { join } from 'node:path';
import { serve, type ServerType } from '@hono/node-server';
import { watch } from 'chokidar';
import type { Store } from '../core/store.js';
import { packagePath } from '../core/paths.js';
import { createApp } from './app.js';
import { allRefs } from '../core/staleness.js';

export interface Running {
  url: string;
  server: ServerType;
  close: () => Promise<void>;
}

export async function startServer(store: Store, port: number): Promise<Running> {
  const uiDir = packagePath('dist', 'ui') ?? undefined;
  const schemaFiles = new Set<string>();
  const { app, notify } = createApp({
    store,
    uiDir,
    onSchemaFiles: (files) => {
      for (const f of files) {
        const abs = store.resolveInRepo(f);
        schemaFiles.add(abs);
        if (!watched.has(abs)) {
          watched.add(abs);
          watcher.add(abs);
        }
      }
    },
  });

  // Watch .flowtrack/ (flows edited by the UI or an agent) and every source file a code link points to
  // (so "outdated" badges update while an agent edits code).
  let timer: NodeJS.Timeout | undefined;
  const watched = new Set<string>();
  const watcher = watch(store.dir, { ignoreInitial: true });
  const syncCodeFiles = () => {
    for (const flow of store.loadFlows().flows)
      for (const ref of allRefs(flow)) {
          try {
            const abs = store.resolveInRepo(ref.file);
            if (!watched.has(abs)) {
              watched.add(abs);
              watcher.add(abs);
            }
          } catch {
            /* path outside repo: reported by check/validate */
          }
      }
  };
  syncCodeFiles();
  let schemaChanged = false;
  watcher.on('all', (_event, path) => {
    // config.yaml can change which schema files are read.
    if (schemaFiles.has(path) || path === join(store.dir, 'config.yaml')) schemaChanged = true;
    clearTimeout(timer);
    timer = setTimeout(() => {
      if (path.startsWith(store.dir)) syncCodeFiles();
      notify('change');
      if (schemaChanged) notify('schema');
      schemaChanged = false;
    }, 120);
  });

  const server = await new Promise<ServerType>((resolve, reject) => {
    const s = serve({ fetch: app.fetch, port, hostname: '127.0.0.1' }, () => resolve(s));
    s.on('error', reject);
  });

  return {
    url: `http://localhost:${port}`,
    server,
    close: async () => {
      await watcher.close();
      const closing = new Promise<void>((r) => server.close(() => r()));
      (server as { closeAllConnections?: () => void }).closeAllConnections?.();
      await closing;
    },
  };
}
