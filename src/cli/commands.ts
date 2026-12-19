/**
 * CLI command implementations. Each returns `{ code, out }` so they can be tested in-process.
 * `--json` output is meant for AI agents; text output for humans.
 */
import { cpSync, existsSync, mkdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { FlowtrackError, Store, findRoot } from '../core/store.js';
import { checkFlow, hashRef, relinkFlow, OUTDATED, type FlowCheck } from '../core/staleness.js';
import { allTables, flowsByFile, flowsByTable, impactOfFlow } from '../core/query.js';
import { packagePath } from '../core/paths.js';
import type { Flow } from '../core/schema.js';

export interface Result {
  code: number;
  out: string;
}

export interface Ctx {
  /** Folder to search for .flowtrack/ (from -C, else the shell's cwd). */
  cwd: string;
  json: boolean;
  home?: string;
  /** The shell's working dir, for resolving file paths the user typed. Defaults to process.cwd(). */
  shellCwd?: string;
}

const ok = (out: string): Result => ({ code: 0, out });
const json = (data: unknown, code = 0): Result => ({ code, out: JSON.stringify(data, null, 2) });

export function openStore(cwd: string): Store {
  const root = findRoot(cwd);
  if (!root) throw new FlowtrackError(`no .flowtrack/ folder found in ${cwd} or its parents. Run \`flowtrack init\` first.`);
  return new Store(root);
}

/** Resolve a user-typed path: relative to the shell cwd if that exists in the repo, else repo-relative. */
export function userPath(store: Store, ctx: Ctx, file: string): string {
  const candidates = [ctx.shellCwd ?? process.cwd(), ctx.cwd, store.root];
  let firstValid: string | null = null;
  for (const base of candidates) {
    try {
      const rel = store.toRepoPath(file, base);
      firstValid ??= rel;
      if (existsSync(store.resolveInRepo(rel))) return rel;
    } catch {
      /* outside repo from this base */
    }
  }
  if (firstValid !== null) return firstValid;
  throw new FlowtrackError(`path "${file}" is outside the repo`);
}

function loadAll(store: Store): Flow[] {
  return store.loadFlows().flows;
}

function getFlow(store: Store, id: string): Flow {
  if (!store.hasFlow(id)) {
    const ids = loadAll(store).map((f) => f.id);
    throw new FlowtrackError(`flow "${id}" not found. Flows: ${ids.join(', ') || '(none)'}`);
  }
  return store.loadFlow(id);
}

// ---------------------------------------------------------------- init

export const AGENTS_SNIPPET = `## Flow tracker
This repo tracks main flows in \`.flowtrack/\` (view: \`flowtrack serve\`). The developer draws the flows;
use the \`flowtrack\` skill to describe them (notes, code links, tables) when asked, to see which flows
might be affected before changing logic, and to update or relink them after.
Flows are a map, not the source of truth — always confirm against the code.`;

export function cmdInit(ctx: Ctx, opts: { name?: string; global?: boolean; skill?: boolean }): Result {
  const lines: string[] = [];
  if (!opts.global) {
    const store = new Store(ctx.cwd);
    const existed = store.exists();
    store.init(opts.name);
    lines.push(existed ? `.flowtrack/ already exists in ${store.root}` : `created .flowtrack/ in ${store.root}`);
  }
  let skillDir: string | null = null;
  if (opts.skill !== false) {
    const src = packagePath('templates', 'skill', 'flowtrack');
    if (!src) throw new FlowtrackError('skill template not found in the flowtrack package');
    const base = opts.global ? join(ctx.home ?? homedir(), '.claude') : join(ctx.cwd, '.claude');
    skillDir = join(base, 'skills', 'flowtrack');
    mkdirSync(skillDir, { recursive: true });
    cpSync(src, skillDir, { recursive: true });
    lines.push(`installed Claude Code skill → ${skillDir}`);
  }
  if (ctx.json) return json({ ok: true, root: opts.global ? null : ctx.cwd, skillDir, agentsSnippet: AGENTS_SNIPPET });
  lines.push(
    '',
    'Optional: paste this into your AGENTS.md / CLAUDE.md:',
    '',
    AGENTS_SNIPPET,
    '',
    'Next:',
    '  1. `flowtrack serve` and draw your main flows (blocks + arrows) — you know the business best.',
    '  2. Ask your agent: "describe the <flow> flow in flowtrack" — it adds notes, code links and tables.',
  );
  return ok(lines.join('\n'));
}

// ---------------------------------------------------------------- list / show / tables

export function cmdList(ctx: Ctx): Result {
  const store = openStore(ctx.cwd);
  const { flows, errors, folderOf } = store.loadFlows();
  const rows = flows.map((f) => {
    const c = checkFlow(store, f);
    return { id: f.id, title: f.title, folder: folderOf[f.id] ?? '', tables: f.affects.tables.map((t) => t.name), affectsFlows: f.affects.flows, nodes: f.nodes.length, codeLinks: c.refs.length, outdated: c.outdated };
  });
  if (ctx.json) return json({ root: store.root, flows: rows, errors });
  if (!rows.length && !errors.length) return ok('No flows yet. Create one in the UI (`flowtrack serve`) or write .flowtrack/flows/<id>.yaml');
  const out = rows.map(
    (r) =>
      `${r.folder ? `${r.folder}/` : ''}${r.id}  "${r.title}"  nodes:${r.nodes} links:${r.codeLinks}${r.outdated ? `  ⚠ ${r.outdated} outdated` : ''}` +
      (r.tables.length ? `\n    tables: ${r.tables.join(', ')}` : '') +
      (r.affectsFlows.length ? `\n    affects flows: ${r.affectsFlows.join(', ')}` : ''),
  );
  for (const e of errors) out.push(`✗ ${e.file}: ${e.messages.join('; ')}`);
  return { code: errors.length ? 1 : 0, out: out.join('\n') };
}

export function cmdShow(ctx: Ctx, id: string): Result {
  const store = openStore(ctx.cwd);
  const flow = getFlow(store, id);
  const check = checkFlow(store, flow);
  if (ctx.json) return json({ flow, check });
  const statusOf = (nodeId: string, i: number, table?: string) =>
    check.refs.find((r) => r.nodeId === nodeId && r.index === i && r.table === table);
  const out = [`${flow.title}  (${flow.id})`];
  if (flow.description) out.push(flow.description);
  out.push(`tables: ${flow.affects.tables.map((t) => t.name).join(', ') || '-'}`);
  for (const t of flow.affects.tables) {
    if (t.note) out.push(`  ${t.name}: ${t.note.split('\n')[0]}`);
    (t.code ?? []).forEach((c, i) => {
      out.push(`  ${t.name} code: ${c.file}:${c.lines[0]}-${c.lines[1]}  [${statusOf('', i, t.name)?.status ?? '?'}]`);
    });
  }
  out.push(`affects flows: ${flow.affects.flows.join(', ') || '-'}`, '', 'nodes:');
  for (const n of flow.nodes) {
    out.push(`  [${n.kind}] ${n.id}: ${n.label.replace(/\s*\n\s*/g, ' / ')}${n.parent ? `  (in ${n.parent})` : ''}`);
    if (n.note) out.push(`      note: ${n.note.split('\n')[0]}`);
    (n.code ?? []).forEach((c, i) => {
      const s = statusOf(n.id, i);
      out.push(`      code: ${c.file}:${c.lines[0]}-${c.lines[1]}${c.symbol ? ` (${c.symbol})` : ''}  [${s?.status ?? '?'}]`);
    });
  }
  out.push('', 'edges:');
  for (const e of flow.edges) out.push(`  ${e.from} → ${e.to}${e.label ? `  "${e.label}"` : ''}`);
  return ok(out.join('\n'));
}

export function cmdTables(ctx: Ctx): Result {
  const store = openStore(ctx.cwd);
  const tables = allTables(loadAll(store));
  if (ctx.json) return json({ tables });
  if (!tables.length) return ok('No tables listed in any flow.');
  return ok(tables.map((t) => `${t.table}: ${t.flows.join(', ')}`).join('\n'));
}

// ---------------------------------------------------------------- affected

export function cmdAffected(ctx: Ctx, opts: { table?: string[]; flow?: string[]; file?: string[] }): Result {
  const store = openStore(ctx.cwd);
  const flows = loadAll(store);
  if (!opts.table?.length && !opts.flow?.length && !opts.file?.length) throw new FlowtrackError('give at least one of --table, --flow, --file');

  const byTable = (opts.table ?? []).map((t) => ({ table: t, flows: flowsByTable(flows, t).map((f) => ({ id: f.id, title: f.title })) }));
  const byFlow = (opts.flow ?? []).map((id) => {
    const impact = impactOfFlow(flows, id);
    if (!impact) throw new FlowtrackError(`flow "${id}" not found`);
    return impact;
  });
  const byFile = (opts.file ?? []).map((f) => {
    const path = userPath(store, ctx, f);
    return { file: path, hits: flowsByFile(flows, path) };
  });

  const ids = new Set<string>([
    ...byTable.flatMap((t) => t.flows.map((f) => f.id)),
    ...byFlow.flatMap((i) => [...i.declared, ...i.declaredBy, ...i.sharedTables.map((s) => s.flow)]),
    ...byFile.flatMap((f) => f.hits.map((h) => h.flow)),
  ]);
  const outdated = [...ids].flatMap((id) => {
    const f = flows.find((x) => x.id === id);
    if (!f) return [];
    const c = checkFlow(store, f);
    return c.outdated ? [{ flow: id, outdated: c.outdated }] : [];
  });

  if (ctx.json) return json({ byTable, byFlow, byFile, flows: [...ids].sort(), outdated });
  const out: string[] = [];
  for (const t of byTable) out.push(`table ${t.table}: ${t.flows.map((f) => f.id).join(', ') || '(no flows)'}`);
  for (const i of byFlow) {
    out.push(`flow ${i.flow}:`);
    out.push(`  declared affects: ${i.declared.join(', ') || '-'}`);
    out.push(`  listed by: ${i.declaredBy.join(', ') || '-'}`);
    out.push(`  shares tables with: ${i.sharedTables.map((s) => `${s.flow} (${s.tables.join(', ')})`).join(', ') || '-'}`);
  }
  for (const f of byFile) {
    out.push(`file ${f.file}: ${f.hits.length ? '' : '(no flows link to it)'}`);
    for (const h of f.hits) out.push(`  ${h.flow} › ${h.table ? `table ${h.table}` : `${h.node} "${h.label}"`}  ${h.file}:${h.lines[0]}-${h.lines[1]}`);
  }
  if (outdated.length) out.push('', `⚠ outdated: ${outdated.map((o) => `${o.flow} (${o.outdated})`).join(', ')} — run \`flowtrack check\``);
  return ok(out.join('\n'));
}

// ---------------------------------------------------------------- check / relink / attach / validate

export function cmdCheck(ctx: Ctx, id?: string): Result {
  const store = openStore(ctx.cwd);
  const flows = id ? [getFlow(store, id)] : loadAll(store);
  const checks: FlowCheck[] = flows.map((f) => checkFlow(store, f));
  const outdated = checks.reduce((n, c) => n + c.outdated, 0);
  const unhashed = checks.reduce((n, c) => n + c.refs.filter((r) => r.status === 'unhashed').length, 0);
  const code = outdated ? 1 : 0;
  if (ctx.json) {
    return json(
      {
        outdated,
        unhashed,
        flows: checks.map((c) => ({
          flow: c.flowId,
          outdated: c.outdated,
          refs: c.refs.filter((r) => r.status !== 'ok').map((r) => ({ node: r.nodeId, ...(r.table ? { table: r.table } : {}), file: r.ref.file, lines: r.ref.lines, status: r.status, newLines: r.newLines, message: r.message })),
        })),
      },
      code,
    );
  }
  const out: string[] = [];
  for (const c of checks) {
    const bad = c.refs.filter((r) => r.status !== 'ok');
    out.push(`${bad.some((r) => OUTDATED.has(r.status)) ? '⚠' : '✓'} ${c.flowId}  (${c.refs.length} links${c.outdated ? `, ${c.outdated} outdated` : ''})`);
    for (const r of bad) out.push(`    ${r.status.padEnd(8)} ${r.table ? `table ${r.table}` : r.nodeId}: ${r.ref.file}:${r.ref.lines.join('-')} — ${r.message}`);
  }
  if (outdated) out.push('', 'Fix: `flowtrack relink` accepts moved links; update "changed"/"missing" links in the flow YAML.');
  else if (unhashed) out.push('', 'Tip: `flowtrack relink` records hashes for unhashed links.');
  return { code, out: out.join('\n') || 'No flows.' };
}

export function cmdRelink(ctx: Ctx, id?: string): Result {
  const store = openStore(ctx.cwd);
  const flows = id ? [getFlow(store, id)] : loadAll(store);
  const all: { flow: string; changes: string[] }[] = [];
  for (const f of flows) {
    const { flow, changes } = relinkFlow(store, f);
    if (changes.length) store.saveFlow(flow);
    all.push({ flow: f.id, changes });
  }
  const remaining = flows.reduce((n, f) => n + checkFlow(store, store.loadFlow(f.id)).outdated, 0);
  if (ctx.json) return json({ relinked: all.filter((a) => a.changes.length), remainingOutdated: remaining });
  const out = all.filter((a) => a.changes.length).flatMap((a) => [a.flow, ...a.changes.map((c) => `    ${c}`)]);
  out.push(out.length ? '' : 'Nothing to relink.');
  if (remaining) out.push(`${remaining} link(s) still outdated (changed/missing) — update them by hand. See \`flowtrack check\`.`);
  return ok(out.join('\n').trim());
}

export function parseSpec(spec: string): { file: string; lines: [number, number] } {
  const m = /^(.+?):(\d+)(?:-(\d+))?$/.exec(spec);
  if (!m) throw new FlowtrackError(`bad code spec "${spec}" — use <file>:<start>-<end> (e.g. src/a.ts:10-24)`);
  const start = Number(m[2]);
  const end = m[3] ? Number(m[3]) : start;
  if (end < start) throw new FlowtrackError('end line must be >= start line');
  return { file: m[1]!, lines: [start, end] };
}

export function cmdAttach(ctx: Ctx, flowId: string, nodeId: string, spec: string, opts: { symbol?: string; replace?: boolean }): Result {
  const store = openStore(ctx.cwd);
  const flow = getFlow(store, flowId);
  const tableName = nodeId.startsWith('table:') ? nodeId.slice('table:'.length) : undefined;
  const table = tableName ? flow.affects.tables.find((t) => t.name.toLowerCase() === tableName.toLowerCase()) : undefined;
  const node = tableName ? undefined : flow.nodes.find((n) => n.id === nodeId);
  if (tableName && !table)
    throw new FlowtrackError(`table "${tableName}" is not in affects.tables of "${flowId}". Tables: ${flow.affects.tables.map((t) => t.name).join(', ') || '(none)'}`);
  if (!tableName && !node) throw new FlowtrackError(`node "${nodeId}" not in flow "${flowId}". Nodes: ${flow.nodes.map((n) => n.id).join(', ')}`);
  const { file: given, lines } = parseSpec(spec);
  const file = userPath(store, ctx, given);
  if (!existsSync(store.resolveInRepo(file))) throw new FlowtrackError(`file ${file} not found`);
  const hash = hashRef(store, { file, lines });
  if (!hash) throw new FlowtrackError(`lines ${lines.join('-')} are outside ${file}`);
  const ref = { file, lines, hash, ...(opts.symbol ? { symbol: opts.symbol } : {}) };
  const existing = (table ?? node)?.code ?? [];
  const code = opts.replace ? [ref] : [...existing.filter((c) => !(c.file === file && c.lines[0] === lines[0] && c.lines[1] === lines[1])), ref];
  if (table) store.saveFlow({ ...flow, affects: { ...flow.affects, tables: flow.affects.tables.map((t) => (t === table ? { ...t, code } : t)) } });
  else store.saveFlow({ ...flow, nodes: flow.nodes.map((n) => (n.id === nodeId ? { ...n, code } : n)) });
  if (ctx.json) return json({ ok: true, flow: flowId, node: nodeId, ref });
  return ok(`attached ${file}:${lines.join('-')} to ${flowId} › ${nodeId}`);
}

export function cmdValidate(ctx: Ctx): Result {
  const store = openStore(ctx.cwd);
  const { flows, errors } = store.loadFlows();
  const ids = new Set(flows.map((f) => f.id));
  const warnings: { flow: string; message: string }[] = [];
  for (const f of flows) {
    for (const ref of f.affects.flows) if (!ids.has(ref)) warnings.push({ flow: f.id, message: `affects.flows lists unknown flow "${ref}"` });
    const owners = [
      ...f.nodes.map((n) => ({ name: n.id, code: n.code ?? [] })),
      ...f.affects.tables.map((t) => ({ name: `table ${t.name}`, code: t.code ?? [] })),
    ];
    for (const o of owners)
      for (const c of o.code) {
        try {
          if (!existsSync(store.resolveInRepo(c.file))) warnings.push({ flow: f.id, message: `${o.name}: file ${c.file} not found` });
        } catch {
          warnings.push({ flow: f.id, message: `${o.name}: path ${c.file} is outside the repo` });
        }
      }
  }
  const code = errors.length ? 1 : 0;
  if (ctx.json) return json({ valid: !errors.length, flows: flows.length, errors, warnings }, code);
  const out = [errors.length ? `✗ ${errors.length} invalid file(s)` : `✓ ${flows.length} flow(s) valid`];
  for (const e of errors) out.push(`  ${e.file}`, ...e.messages.map((m) => `    - ${m}`));
  for (const w of warnings) out.push(`  warning ${w.flow}: ${w.message}`);
  return { code, out: out.join('\n') };
}
