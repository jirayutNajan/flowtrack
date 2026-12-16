import { cpSync, mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { Store } from '../src/core/store.js';

export function tmpRepo(files: Record<string, string> = {}): Store {
  const root = mkdtempSync(join(tmpdir(), 'flowtrack-test-'));
  for (const [p, content] of Object.entries(files)) {
    mkdirSync(dirname(join(root, p)), { recursive: true });
    writeFileSync(join(root, p), content);
  }
  const store = new Store(root);
  store.init('test');
  return store;
}

export const DEMO_DIR = join(import.meta.dirname, '..', 'examples', 'receipt-demo');

/** Copy the demo repo into a temp dir so tests can mutate it. */
export function demoCopy(): Store {
  const root = mkdtempSync(join(tmpdir(), 'flowtrack-demo-'));
  cpSync(DEMO_DIR, root, { recursive: true });
  return new Store(root);
}
