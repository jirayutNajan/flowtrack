import { serve, type ServerType } from '@hono/node-server';
import { watch } from 'chokidar';
import type { Store } from '../core/store.js';
import { packagePath } from '../core/paths.js';
import { createApp } from './app.js';

export interface Running {
  url: string;
  server: ServerType;
  close: () => Promise<void>;
}

export async function startServer(store: Store, port: number): Promise<Running> {
  const uiDir = packagePath('dist', 'ui') ?? undefined;
  const { app, notify } = createApp({ store, uiDir });

  let timer: NodeJS.Timeout | undefined;
  const watcher = watch(store.dir, { ignoreInitial: true }).on('all', () => {
    clearTimeout(timer);
    timer = setTimeout(() => notify('change'), 120);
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
