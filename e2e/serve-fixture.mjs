// Copies the demo repo to e2e/.fixture (tests mutate it) and serves it with the built CLI.
import { cpSync, rmSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { join } from 'node:path';

const root = join(import.meta.dirname, '..');
const fixture = join(root, 'e2e', '.fixture');
rmSync(fixture, { recursive: true, force: true });
cpSync(join(root, 'examples', 'receipt-demo'), fixture, { recursive: true });
const port = process.argv[2] ?? '4398';
const child = spawn(process.execPath, [join(root, 'dist', 'cli.js'), 'serve', '-C', fixture, '--port', port], { stdio: 'inherit' });
const stop = () => child.kill('SIGTERM');
process.on('SIGTERM', stop);
process.on('SIGINT', stop);
child.on('exit', (code) => process.exit(code ?? 0));
