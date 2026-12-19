import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { main } from '../src/cli/index.js';
import { demoCopy } from './helpers.js';

async function run(args: string[], cwd: string) {
  let out = '';
  let err = '';
  const code = await main(['node', 'flowtrack', ...args, '-C', cwd], { stdout: (s) => (out += s), stderr: (s) => (err += s) });
  return { code, out, err, json: () => JSON.parse(out) };
}

describe('cli', () => {
  it('init creates .flowtrack and installs the skill (project and --global)', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'ft-init-'));
    const r = await run(['init', '--name', 'demo'], dir);
    expect(r.code).toBe(0);
    expect(existsSync(join(dir, '.flowtrack', 'config.yaml'))).toBe(true);
    const skill = readFileSync(join(dir, '.claude', 'skills', 'flowtrack', 'SKILL.md'), 'utf8');
    expect(skill).toMatch(/^---\nname: flowtrack\ndescription: /);
    expect(existsSync(join(dir, '.claude', 'skills', 'flowtrack', 'reference.md'))).toBe(true);
    expect(r.out).toContain('Flow tracker');
  });

  it('errors clearly when there is no .flowtrack', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'ft-none-'));
    const r = await run(['list'], dir);
    expect(r.code).toBe(2);
    expect(r.err).toContain('flowtrack init');
    const j = await run(['list', '--json'], dir);
    expect(j.json().error).toContain('no .flowtrack');
  });

  it('list / show / tables', async () => {
    const s = demoCopy();
    const list = (await run(['list', '--json'], s.root)).json();
    expect(list.flows.map((f: { id: string }) => f.id)).toEqual(['create-project', 'issue-receipt']);
    const show = await run(['show', 'issue-receipt'], s.root);
    expect(show.out).toContain('[decision] check-expired: Project expired?');
    expect(show.out).toContain('check-expired → reject  "yes"');
    const file = join(s.root, '.flowtrack/flows/create-project.yaml');
    writeFileSync(file, readFileSync(file, 'utf8').replace('label: "Tables: see src/db/schema.sql"', 'label: "line one\\nline two"'));
    expect((await run(['show', 'create-project'], s.root)).out).toContain('[note] schema: line one / line two\n');
    const tables = (await run(['tables', '--json'], s.root)).json();
    expect(tables.tables.find((t: { table: string }) => t.table === 'receipt').flows).toEqual(['issue-receipt']);
    expect((await run(['show', 'nope'], s.root)).code).toBe(2);
  });

  it('affected by table, flow and file', async () => {
    const s = demoCopy();
    const j = (await run(['affected', '--table', 'project', '--flow', 'create-project', '--file', 'src/receipt', '--json'], s.root)).json();
    expect(j.byTable[0].flows.map((f: { id: string }) => f.id)).toEqual(['create-project', 'issue-receipt']);
    expect(j.byFlow[0].declared).toEqual(['issue-receipt']);
    expect(j.byFile[0].hits.map((h: { node: string }) => h.node)).toEqual(['load-project', 'check-expired', 'insert-receipt']);
    expect(j.flows).toEqual(['create-project', 'issue-receipt']);
    expect((await run(['affected'], s.root)).code).toBe(2);
  });

  it('agent dry run: code edit → check fails → relink/attach → check passes', async () => {
    const s = demoCopy();
    expect((await run(['check'], s.root)).code).toBe(0);

    const file = join(s.root, 'src/receipt/issueReceipt.ts');
    const src = readFileSync(file, 'utf8');
    // Insert two lines above everything (moves all links) and change the expiry check (changes one link).
    writeFileSync(file, '// header\n// header\n' + src.replace("'project has expired'", "'project expired'"));

    const before = await run(['check', '--json'], s.root);
    expect(before.code).toBe(1);
    const refs = before.json().flows.find((f: { flow: string }) => f.flow === 'issue-receipt').refs;
    expect(refs.map((r: { node: string; status: string }) => `${r.node}:${r.status}`)).toEqual([
      'load-project:moved',
      'check-expired:changed',
      'insert-receipt:moved',
    ]);

    const relink = (await run(['relink', '--json'], s.root)).json();
    expect(relink.remainingOutdated).toBe(1);

    // Agent reviews the changed block and re-attaches it.
    const att = await run(['attach', 'issue-receipt', 'check-expired', 'src/receipt/issueReceipt.ts:18-20', '--replace'], s.root);
    expect(att.code).toBe(0);
    expect((await run(['check'], s.root)).code).toBe(0);
    expect((await run(['validate'], s.root)).code).toBe(0);
  });

  it('attach to an affected table, and affected --file finds it', async () => {
    const s = demoCopy();
    const att = await run(['attach', 'create-project', 'table:project', 'src/db/schema.sql:1-3'], s.root);
    expect(att.code).toBe(0);
    expect(s.loadFlow('create-project').affects.tables[0]).toMatchObject({ name: 'project', code: [{ file: 'src/db/schema.sql', lines: [1, 3] }] });
    const aff = (await run(['affected', '--file', 'src/db/schema.sql', '--json'], s.root)).json();
    expect(aff.byFile[0].hits.some((h: { table?: string }) => h.table === 'project')).toBe(true);
    expect((await run(['show', 'create-project'], s.root)).out).toContain('project code: src/db/schema.sql:1-3  [ok]');
    expect((await run(['attach', 'create-project', 'table:nope', 'src/db/schema.sql:1-3'], s.root)).code).toBe(2);
    expect((await run(['check'], s.root)).code).toBe(0);
  });

  it('attach validates its input', async () => {
    const s = demoCopy();
    expect((await run(['attach', 'issue-receipt', 'nope', 'src/db/schema.sql:1-2'], s.root)).code).toBe(2);
    expect((await run(['attach', 'issue-receipt', 'reject', 'src/db/schema.sql:999-1000'], s.root)).code).toBe(2);
    expect((await run(['attach', 'issue-receipt', 'reject', 'bad-spec'], s.root)).code).toBe(2);
  });

  it('validate reports invalid files and warnings', async () => {
    const s = demoCopy();
    writeFileSync(join(s.flowsDir, 'broken.yaml'), 'id: broken\ntitle: B\nedges: [{ from: a, to: b }]\n');
    const f = s.loadFlow('create-project');
    s.saveFlow({ ...f, affects: { ...f.affects, flows: ['ghost'] } });
    const r = (await run(['validate', '--json'], s.root));
    expect(r.code).toBe(1);
    const j = r.json();
    expect(j.errors[0].file).toBe('.flowtrack/flows/broken.yaml');
    expect(j.warnings[0].message).toContain('unknown flow "ghost"');
  });
});
