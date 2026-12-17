import { resolve } from 'node:path';
import { spawn } from 'node:child_process';
import { Command, CommanderError } from 'commander';
import { FlowtrackError } from '../core/store.js';
import { startServer } from '../server/serve.js';
import {
  cmdAffected,
  cmdAttach,
  cmdCheck,
  cmdInit,
  cmdList,
  cmdRelink,
  cmdShow,
  cmdTables,
  cmdValidate,
  openStore,
  type Ctx,
  type Result,
} from './commands.js';

const collect = (v: string, prev: string[] = []) => [...prev, v];

export interface IO {
  stdout: (s: string) => void;
  stderr: (s: string) => void;
}

/** Run the CLI. Returns the exit code (the `serve` command keeps running and returns 0). */
export async function main(argv: string[], io: IO = { stdout: (s) => process.stdout.write(s), stderr: (s) => process.stderr.write(s) }): Promise<number> {
  let exitCode = 0;
  const program = new Command();
  program
    .name('flowtrack')
    .description('Draw and track flows of your codebase. Data lives in .flowtrack/ of your repo.')
    .version('0.1.0')
    .option('-C, --cwd <dir>', 'run as if started in <dir>')
    .option('--json', 'machine-readable output (for AI agents)')
    .exitOverride()
    .configureOutput({ writeOut: io.stdout, writeErr: io.stderr });

  const ctxOf = (cmd: Command): Ctx => {
    const g = cmd.optsWithGlobals<{ cwd?: string; json?: boolean }>();
    return { cwd: resolve(g.cwd ?? process.cwd()), json: !!g.json };
  };
  const run = (fn: (ctx: Ctx, ...args: never[]) => Result) =>
    function (this: Command, ...args: unknown[]) {
      const ctx = ctxOf(this);
      const res = (fn as (ctx: Ctx, ...a: unknown[]) => Result)(ctx, ...args.slice(0, -2));
      if (res.out) io.stdout(res.out + '\n');
      exitCode = res.code;
    };

  program
    .command('init')
    .description('create .flowtrack/ here and install the Claude Code skill')
    .option('--name <name>', 'project name')
    .option('--global', 'only install the skill to ~/.claude/skills (all repos)')
    .option('--no-skill', 'do not install the Claude Code skill')
    .action(function (this: Command, opts: { name?: string; global?: boolean; skill?: boolean }) {
      const res = cmdInit(ctxOf(this), opts);
      io.stdout(res.out + '\n');
      exitCode = res.code;
    });

  program
    .command('serve')
    .description('start the web UI on localhost')
    .option('-p, --port <port>', 'port (default: config.yaml port or 4321)')
    .option('--open', 'open the browser')
    .action(async function (this: Command, opts: { port?: string; open?: boolean }) {
      const store = openStore(ctxOf(this).cwd);
      const port = Number(opts.port ?? store.loadConfig().port ?? 4321);
      const running = await startServer(store, port);
      io.stdout(`flowtrack serving ${store.root}\n→ ${running.url}\n`);
      if (opts.open) {
        const cmd = process.platform === 'darwin' ? 'open' : process.platform === 'win32' ? 'start' : 'xdg-open';
        spawn(cmd, [running.url], { stdio: 'ignore', detached: true, shell: process.platform === 'win32' }).unref();
      }
      const stop = () => void running.close().then(() => process.exit(0));
      process.once('SIGINT', stop);
      process.once('SIGTERM', stop);
    });

  program.command('list').description('list flows with tables and outdated counts').action(run(cmdList));
  program.command('show').argument('<flow>', 'flow id').description('print a flow: nodes, code links, edges').action(run(cmdShow));
  program.command('tables').description('list every table and the flows that mention it').action(run(cmdTables));

  program
    .command('affected')
    .description('which flows might be affected by changing a table, flow or file')
    .option('-t, --table <name>', 'table name (repeatable)', collect)
    .option('-f, --flow <id>', 'flow id (repeatable)', collect)
    .option('--file <path>', 'file or folder path (repeatable)', collect)
    .action(function (this: Command, opts: { table?: string[]; flow?: string[]; file?: string[] }) {
      const res = cmdAffected(ctxOf(this), opts);
      io.stdout(res.out + '\n');
      exitCode = res.code;
    });

  program
    .command('check')
    .argument('[flow]', 'flow id (default: all)')
    .description('check code links: ok | moved | changed | missing | unhashed. Exit 1 if outdated')
    .action(run(cmdCheck));

  program
    .command('relink')
    .argument('[flow]', 'flow id (default: all)')
    .description('update moved code links and record missing hashes')
    .action(run(cmdRelink));

  program
    .command('attach')
    .argument('<flow>', 'flow id')
    .argument('<node>', 'node id, or table:<name> for an affected table')
    .argument('<code>', 'file:start-end, e.g. src/a.ts:10-24')
    .option('--symbol <name>', 'function/class name to help relocate later')
    .option('--replace', 'replace existing code links of the node')
    .description('attach a code range to a node or affected table (records its hash)')
    .action(function (this: Command, flow: string, node: string, code: string, opts: { symbol?: string; replace?: boolean }) {
      const res = cmdAttach(ctxOf(this), flow, node, code, opts);
      io.stdout(res.out + '\n');
      exitCode = res.code;
    });

  program.command('validate').description('validate all flow files (exit 1 if invalid)').action(run(cmdValidate));

  try {
    await program.parseAsync(argv);
  } catch (e) {
    if (e instanceof CommanderError) return e.exitCode;
    if (e instanceof FlowtrackError) {
      const json = argv.includes('--json');
      if (json) io.stdout(JSON.stringify({ error: e.message, details: e.details }, null, 2) + '\n');
      else io.stderr(`error: ${e.message}\n${e.details.map((d) => `  - ${d}\n`).join('')}`);
      return 2;
    }
    throw e;
  }
  return exitCode;
}

const isEntry = process.argv[1] && /(?:cli|index)\.(?:js|ts)$|flowtrack$/.test(process.argv[1]);
if (isEntry && !process.env.VITEST) {
  main(process.argv).then((code) => {
    if (code) process.exitCode = code;
  });
}
