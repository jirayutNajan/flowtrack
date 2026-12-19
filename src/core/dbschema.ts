/**
 * Reads DB tables from schema files (Prisma, SQL, Drizzle, …). Pure text → tables, no file access.
 * These are light parsers for showing tables next to flows: they pick up names, columns, keys and
 * references, and skip what they don't understand. They never run the project's code.
 */

export interface DbColumn {
  name: string;
  type: string;
  pk?: boolean;
  notNull?: boolean;
  unique?: boolean;
  references?: { table: string; column?: string };
}

export interface DbTable {
  name: string;
  /** Name in code when it differs from the table (Prisma model, ORM class, Drizzle variable). */
  model?: string;
  format: DbFormat;
  file: string;
  lines: [number, number];
  columns: DbColumn[];
}

export interface DbSource {
  file: string;
  format: DbFormat;
  tables: number;
}

export interface DbSchema {
  tables: DbTable[];
  sources: DbSource[];
}

export interface SourceFile {
  file: string;
  text: string;
}

/** In order of trust: when two sources define a table, the first one wins (an ORM schema over old migrations). */
export const DB_FORMATS = ['prisma', 'drizzle', 'typeorm', 'django', 'sqlalchemy', 'rails', 'laravel', 'dbml', 'sql'] as const;
export type DbFormat = (typeof DB_FORMATS)[number];

export const norm = (s: string) => s.trim().toLowerCase();

// ---------------------------------------------------------------- text helpers

interface CommentStyle {
  line: string[];
  block?: boolean;
  /** Strings may span lines (SQL, DBML); elsewhere a quote ends at the line's end at the latest. */
  multiline?: boolean;
  triple?: boolean;
}
const JS: CommentStyle = { line: ['//'], block: true };
const PHP: CommentStyle = { line: ['//', '#'], block: true };
const HASH: CommentStyle = { line: ['#'], triple: true };
const SQL: CommentStyle = { line: ['--'], block: true, multiline: true };
const DBML: CommentStyle = { line: ['//'], block: true, triple: true };

/** Index just after the string starting at `i` (`text[i]` is a quote). */
function skipString(text: string, i: number, multiline = true): number {
  const q = text[i]!;
  for (let j = i + 1; j < text.length; j++) {
    if (text[j] === '\\') j++;
    else if (text[j] === q) return j + 1;
    else if (text[j] === '\n' && !multiline && q !== '`') return j;
  }
  return text.length;
}

/** Replace comments with spaces, keeping every position and line number. */
function blankComments(text: string, style: CommentStyle): string {
  let out = '';
  const blank = (s: string) => s.replace(/[^\n]/g, ' ');
  for (let i = 0; i < text.length; ) {
    const c = text[i]!;
    let end = i + 1;
    let comment = false;
    if (style.triple && (text.startsWith('"""', i) || text.startsWith("'''", i))) {
      const close = text.indexOf(text.slice(i, i + 3), i + 3);
      end = close < 0 ? text.length : close + 3;
      comment = true;
    } else if (c === '"' || c === "'" || c === '`') end = skipString(text, i, style.multiline);
    else if (style.line.some((l) => text.startsWith(l, i))) {
      const nl = text.indexOf('\n', i);
      end = nl < 0 ? text.length : nl;
      comment = true;
    } else if (style.block && text.startsWith('/*', i)) {
      const close = text.indexOf('*/', i + 2);
      end = close < 0 ? text.length : close + 2;
      comment = true;
    }
    out += comment ? blank(text.slice(i, end)) : text.slice(i, end);
    i = end;
  }
  return out;
}

const OPEN = '([{';
const CLOSE = ')]}';

/** Index of the bracket closing the one at `i` (-1 if never closed). Ignores brackets in strings. */
function closing(text: string, i: number): number {
  let depth = 0;
  for (let j = i; j < text.length; j++) {
    const c = text[j]!;
    if (c === '"' || c === "'" || c === '`') j = skipString(text, j) - 1;
    else if (OPEN.includes(c)) depth++;
    else if (CLOSE.includes(c) && --depth === 0) return j;
  }
  return -1;
}

/** Split at `sep` outside brackets and strings. */
function splitTop(text: string, sep = ','): string[] {
  const out: string[] = [];
  let depth = 0;
  let from = 0;
  for (let j = 0; j < text.length; j++) {
    const c = text[j]!;
    if (c === '"' || c === "'" || c === '`') j = skipString(text, j) - 1;
    else if (OPEN.includes(c)) depth++;
    else if (CLOSE.includes(c)) depth--;
    else if (c === sep && depth === 0) {
      out.push(text.slice(from, j));
      from = j + 1;
    }
  }
  out.push(text.slice(from));
  return out.map((s) => s.trim()).filter(Boolean);
}

function lineOf(text: string, index: number): number {
  let n = 1;
  for (let i = text.indexOf('\n'); i >= 0 && i < index; i = text.indexOf('\n', i + 1)) n++;
  return n;
}
const lineSpan = (text: string, from: number, to: number): [number, number] => [lineOf(text, from), lineOf(text, Math.max(from, to))];

const snake = (s: string) =>
  s
    .replace(/([a-z\d])([A-Z])/g, '$1_$2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1_$2')
    .toLowerCase();

/** First quoted string in `s`, if it is the first argument. */
const firstString = (s: string) => /^\s*(?:\w+\s*=\s*)?(['"`])(.*?)\1/.exec(s)?.[2];
const option = (args: string, name: string) => new RegExp(`\\b${name}\\s*[:=]\\s*(['"\`])(.*?)\\1`).exec(args)?.[2];

/** Drop undefined/false flags so the result stays small. */
function column(c: DbColumn): DbColumn {
  return {
    name: c.name,
    type: c.type.replace(/\s+/g, ' ').trim(),
    ...(c.pk ? { pk: true } : {}),
    ...(c.notNull && !c.pk ? { notNull: true } : {}),
    ...(c.unique && !c.pk ? { unique: true } : {}),
    ...(c.references ? { references: c.references } : {}),
  };
}

// ---------------------------------------------------------------- SQL

const IDENT = '(?:"[^"]+"|`[^`]+`|\\[[^\\]]+\\]|[\\p{L}_$][\\p{L}\\p{N}_$]*)';
const QNAME = `${IDENT}(?:\\s*\\.\\s*${IDENT})*`;
const sqlRe = (src: string, flags = 'iu') => new RegExp(src, flags);

/** `"public"."User"` → `User`; other schemas stay: `auth.users`. */
function sqlName(raw: string): string {
  const parts = [...raw.matchAll(new RegExp(IDENT, 'giu'))].map((m) => m[0].replace(/^["`[]|["`\]]$/g, ''));
  if (parts.length > 1 && /^(public|dbo)$/i.test(parts[0]!)) parts.shift();
  return parts.join('.');
}
const sqlNames = (list: string) => splitTop(list).map((s) => sqlName(s));

const TYPE_END = /\s+(?:NOT\s+NULL|NULL|DEFAULT|PRIMARY|UNIQUE|REFERENCES|CHECK|CONSTRAINT|GENERATED|COLLATE|AUTO_INCREMENT|AUTOINCREMENT|IDENTITY|COMMENT|ON\s+UPDATE|CHARACTER\s+SET|ENCODE|AS\s*\()/i;
const TABLE_RULE = /^(?:CONSTRAINT\b|PRIMARY\s+KEY|FOREIGN\s+KEY|UNIQUE\s*(?:\(|KEY|INDEX)|CHECK\s*\(|EXCLUDE\b|LIKE\s|PERIOD\s+FOR|(?:(?:FULLTEXT|SPATIAL)\s+)?(?:KEY|INDEX)\s+[`"\w]*\s*\(\s*[`"a-z_])/i;

function sqlColumn(def: string): DbColumn | null {
  const m = sqlRe(`^(${IDENT})\\s*([\\s\\S]*)$`).exec(def);
  if (!m) return null;
  const rest = ` ${m[2]!}`;
  const end = TYPE_END.exec(rest);
  const ref = sqlRe(`\\bREFERENCES\\s+(${QNAME})\\s*(?:\\(([^)]*)\\))?`).exec(rest);
  return column({
    name: sqlName(m[1]!),
    type: (end ? rest.slice(0, end.index) : rest).trim(),
    pk: /\bPRIMARY\s+KEY\b/i.test(rest),
    notNull: /\bNOT\s+NULL\b/i.test(rest),
    unique: /\bUNIQUE\b/i.test(rest),
    references: ref ? { table: sqlName(ref[1]!), ...(ref[2] ? { column: sqlNames(ref[2])[0] } : {}) } : undefined,
  });
}

function sqlRule(t: DbTable, def: string): void {
  const patch = (name: string, p: Partial<DbColumn>) => (t.columns = t.columns.map((c) => (norm(c.name) === norm(name) ? column({ ...c, ...p }) : c)));
  const pk = /PRIMARY\s+KEY[^(]*\(([^)]*)\)/i.exec(def);
  if (pk) sqlNames(pk[1]!).forEach((c) => patch(c, { pk: true }));
  const fk = sqlRe(`FOREIGN\\s+KEY[^(]*\\(([^)]*)\\)\\s*REFERENCES\\s+(${QNAME})\\s*(?:\\(([^)]*)\\))?`).exec(def);
  if (fk) {
    const to = fk[3] ? sqlNames(fk[3]) : [];
    sqlNames(fk[1]!).forEach((c, i) => patch(c, { references: { table: sqlName(fk[2]!), ...(to[i] ? { column: to[i] } : {}) } }));
    return;
  }
  const uq = /\bUNIQUE[^(]*\(([^)]*)\)/i.exec(def);
  const cols = uq ? sqlNames(uq[1]!) : [];
  if (cols.length === 1) patch(cols[0]!, { unique: true });
}

/** Files are applied in order (migrations), so later ALTER/DROP statements count. */
export function parseSql(files: SourceFile[]): DbTable[] {
  const tables = new Map<string, DbTable>();
  const get = (raw: string) => tables.get(norm(sqlName(raw)));
  for (const f of files) {
    // Leave out the "down" half of goose / dbmate migrations.
    const raw = f.text.replace(/^--\s*(?:\+goose\s+down|migrate:down)[\s\S]*?(?=^--\s*(?:\+goose\s+up|migrate:up)|(?![\s\S]))/gim, (m) => m.replace(/[^\n]/g, ' '));
    const text = blankComments(raw, SQL);
    const statement = sqlRe(
      `\\bCREATE\\s+(?:(?:GLOBAL|LOCAL|TEMP|TEMPORARY|UNLOGGED)\\s+)*TABLE\\s+(?:IF\\s+NOT\\s+EXISTS\\s+)?(${QNAME})\\s*\\(` +
        `|\\bALTER\\s+TABLE\\s+(?:IF\\s+EXISTS\\s+)?(?:ONLY\\s+)?(${QNAME})\\s+([^;]*)` +
        `|\\bDROP\\s+TABLE\\s+(?:IF\\s+EXISTS\\s+)?(${QNAME}(?:\\s*,\\s*${QNAME})*)`,
      'giu',
    );
    for (let m = statement.exec(text); m; m = statement.exec(text)) {
      if (m[1]) {
        const open = m.index + m[0].length - 1;
        const close = closing(text, open);
        if (close < 0) continue;
        statement.lastIndex = close;
        const name = sqlName(m[1]);
        const t: DbTable = { name, format: 'sql', file: f.file, lines: lineSpan(text, m.index, close), columns: [] };
        const rules: string[] = [];
        for (const def of splitTop(text.slice(open + 1, close))) {
          if (TABLE_RULE.test(def)) rules.push(def);
          else {
            const c = sqlColumn(def);
            if (c) t.columns.push(c);
          }
        }
        rules.forEach((r) => sqlRule(t, r));
        if (!(tables.has(norm(name)) && /IF\s+NOT\s+EXISTS/i.test(m[0]))) tables.set(norm(name), t);
      } else if (m[2]) {
        const t = get(m[2]);
        if (t) sqlAlter(tables, t, m[3]!);
      } else if (m[4]) sqlNames(m[4]).forEach((n) => tables.delete(norm(n)));
    }
  }
  return [...tables.values()];
}

function sqlAlter(tables: Map<string, DbTable>, t: DbTable, actions: string): void {
  const without = (name: string) => t.columns.filter((c) => norm(c.name) !== norm(name));
  for (const a of splitTop(actions)) {
    let m: RegExpExecArray | null;
    if ((m = sqlRe(`^RENAME\\s+(?:TO|AS)\\s+(${QNAME})`).exec(a))) {
      tables.delete(norm(t.name));
      t.name = sqlName(m[1]!);
      tables.set(norm(t.name), t);
    } else if ((m = sqlRe(`^RENAME\\s+(?:COLUMN\\s+)?(${IDENT})\\s+TO\\s+(${IDENT})`).exec(a))) {
      const [from, to] = [sqlName(m[1]!), sqlName(m[2]!)];
      t.columns = t.columns.map((c) => (norm(c.name) === norm(from) ? { ...c, name: to } : c));
    } else if ((m = /^ADD\s+([\s\S]*)$/i.exec(a))) {
      const def = m[1]!.replace(/^COLUMN\s+/i, '').replace(/^IF\s+NOT\s+EXISTS\s+/i, '');
      if (TABLE_RULE.test(def)) sqlRule(t, def);
      else {
        // MySQL / SQL Server also allow ADD (a int, b int).
        for (const d of def.startsWith('(') ? splitTop(def.slice(1, closing(def, 0))) : [def]) {
          const c = sqlColumn(d);
          if (c) t.columns = [...without(c.name), c];
        }
      }
    } else if ((m = sqlRe(`^DROP\\s+(?!CONSTRAINT\\b|PRIMARY\\b|FOREIGN\\b|INDEX\\b|KEY\\b|CHECK\\b)(?:COLUMN\\s+)?(?:IF\\s+EXISTS\\s+)?(${IDENT})`).exec(a))) t.columns = without(sqlName(m[1]!));
    else if ((m = sqlRe(`^(?:ALTER|MODIFY)\\s+(?:COLUMN\\s+)?(${IDENT})\\s+([\\s\\S]*)$`).exec(a))) {
      const name = sqlName(m[1]!);
      const what = m[2]!;
      const type = /^(?:SET\s+DATA\s+)?TYPE\s+([\s\S]*?)(?:\s+(?:USING|COLLATE)\b[\s\S]*)?$/i.exec(what)?.[1];
      t.columns = t.columns.map((c) => {
        if (norm(c.name) !== norm(name)) return c;
        if (type) return { ...c, type };
        if (/^SET\s+NOT\s+NULL/i.test(what)) return column({ ...c, notNull: true });
        if (/^DROP\s+NOT\s+NULL/i.test(what)) return column({ ...c, notNull: false });
        if (/^(?:SET|DROP|ADD|RESTART)\b/i.test(what)) return c;
        const next = sqlColumn(`${m![1]} ${what}`);
        return next ? { ...c, type: next.type, notNull: next.notNull } : c;
      });
    }
  }
}

// ---------------------------------------------------------------- Prisma

export function parsePrisma(files: SourceFile[]): DbTable[] {
  const SCALAR = /^(?:String|Boolean|Int|BigInt|Float|Decimal|DateTime|Json|Bytes|Unsupported)\b/;
  const clean = files.map((f) => ({ ...f, text: blankComments(f.text, { line: ['//'] }) }));
  // Models can refer to each other across files (a `schema/` folder).
  const models = new Set(clean.flatMap((f) => [...f.text.matchAll(/^\s*(?:model|view|type)\s+(\w+)\s*\{/gm)].map((m) => m[1]!)));
  const out: DbTable[] = [];
  for (const f of clean) {
    for (const m of f.text.matchAll(/^[ \t]*model\s+(\w+)\s*\{([\s\S]*?)^[ \t]*\}/gm)) {
      const start = m.index + m[0].search(/\S/);
      const columns: DbColumn[] = [];
      const dbName = new Map<string, string>();
      const relations: { fields: string[]; refs: string[]; model: string }[] = [];
      let ids: string[] = [];
      let table = m[1]!;
      const list = (s: string | undefined) => (s ?? '').split(',').map((x) => x.trim().replace(/\(.*/, '')).filter(Boolean);
      for (const line of m[2]!.split('\n').map((l) => l.trim())) {
        if (line.startsWith('@@')) {
          if (line.startsWith('@@map(')) table = /["']([^"']+)["']/.exec(line)?.[1] ?? table;
          if (line.startsWith('@@id(')) ids = list(/\[([^\]]*)\]/.exec(line)?.[1]);
          continue;
        }
        const field = /^(\w+)\s+(\w+(?:\([^)]*\))?)(\[\])?(\?)?\s*(.*)$/.exec(line);
        if (!field) continue;
        const [, name, type, many, optional, attrs] = field as unknown as [string, string, string, string?, string?, string?];
        if (models.has(type) && !SCALAR.test(type)) {
          const fields = list(/\bfields\s*:\s*\[([^\]]*)\]/.exec(attrs ?? '')?.[1]);
          if (fields.length) relations.push({ fields, refs: list(/\breferences\s*:\s*\[([^\]]*)\]/.exec(attrs ?? '')?.[1]), model: type });
          continue;
        }
        const mapped = /(?:^|\s)@map\(\s*(?:name\s*:\s*)?["']([^"']+)["']/.exec(attrs ?? '')?.[1] ?? name;
        dbName.set(name, mapped);
        columns.push(column({ name: mapped, type: type + (many ?? ''), pk: /(?:^|\s)@id\b/.test(attrs ?? ''), notNull: !optional, unique: /(?:^|\s)@unique\b/.test(attrs ?? '') }));
      }
      const patch = (name: string, p: Partial<DbColumn>) => {
        const i = columns.findIndex((c) => c.name === (dbName.get(name) ?? name));
        if (i >= 0) columns[i] = column({ ...columns[i]!, ...p });
      };
      ids.forEach((c) => patch(c, { pk: true }));
      for (const r of relations) r.fields.forEach((c, i) => patch(c, { references: { table: r.model, ...(r.refs[i] ? { column: r.refs[i] } : {}) } }));
      out.push({ name: table, model: m[1], format: 'prisma', file: f.file, lines: lineSpan(f.text, start, m.index + m[0].length - 1), columns });
    }
  }
  return out;
}

// ---------------------------------------------------------------- DBML (dbdiagram)

export function parseDbml(files: SourceFile[]): DbTable[] {
  const out: DbTable[] = [];
  const Q = `(?:"[^"]+"|\\w+)(?:\\.(?:"[^"]+"|\\w+))*`;
  const refs: [string, string, string][] = [];
  const split = (path: string) => {
    const at = path.replace(/"/g, '').lastIndexOf('.');
    const p = path.replace(/"/g, '');
    return { table: p.slice(0, at).replace(/^public\./, ''), column: p.slice(at + 1) };
  };
  for (const f of files) {
    const text = blankComments(f.text, DBML);
    for (const m of text.matchAll(new RegExp(`^[ \\t]*Table\\s+(${Q})(?:\\s+as\\s+("[^"]+"|\\w+))?\\s*(?:\\[[^\\]]*\\])?\\s*\\{`, 'gim'))) {
      const open = m.index + m[0].length - 1;
      const close = closing(text, open);
      if (close < 0) continue;
      const name = m[1]!.replace(/"/g, '').replace(/^public\./, '');
      const columns: DbColumn[] = [];
      // Nested blocks (indexes, Note {…}) are not columns.
      const body = text.slice(open + 1, close).replace(/^[ \t]*\w+\s*\{[\s\S]*?^[ \t]*\}/gm, '');
      for (const line of body.split('\n')) {
        const c = /^\s*("[^"]+"|\w+)\s+((?:"[^"]+"|[\w.]+)(?:\([^)]*\))?(?:\[\])?)\s*(?:\[(.*)\])?\s*$/.exec(line);
        if (!c || /^(note|indexes)$/i.test(c[1]!)) continue;
        const col = c[1]!.replace(/"/g, '');
        const set = splitTop(c[3] ?? '').map(norm);
        const ref = new RegExp(`\\bref\\s*:\\s*(<>|[<>-])\\s*(${Q})`, 'i').exec(c[3] ?? '');
        if (ref) refs.push([`${name}.${col}`, ref[1]!, ref[2]!]);
        columns.push(column({ name: col, type: c[2]!.replace(/"/g, ''), pk: set.includes('pk') || set.includes('primary key'), notNull: set.includes('not null'), unique: set.includes('unique') }));
      }
      out.push({ name, ...(m[2] ? { model: m[2].replace(/"/g, '') } : {}), format: 'dbml', file: f.file, lines: lineSpan(text, m.index + m[0].search(/\S/), close), columns });
    }
    for (const r of text.matchAll(new RegExp(`(${Q})\\s*(<>|[<>-])\\s*(${Q})`, 'g'))) {
      const before = text.slice(text.lastIndexOf('\n', r.index) + 1, r.index);
      const inBlock = /^\s*$/.test(before) && r[1]!.includes('.');
      if (/^\s*Ref\b[^[]*:\s*$/i.test(before) || inBlock) refs.push([r[1]!, r[2]!, r[3]!]);
    }
  }
  const find = (t: string) => out.find((x) => norm(x.name) === norm(t) || norm(x.model ?? '') === norm(t));
  for (const [a, op, b] of refs) {
    if (op === '<>') continue;
    const [from, to] = op === '<' ? [split(b), split(a)] : [split(a), split(b)];
    const t = find(from.table);
    const target = find(to.table)?.name ?? to.table;
    if (t) t.columns = t.columns.map((c) => (norm(c.name) === norm(from.column) ? { ...c, references: { table: target, column: to.column } } : c));
  }
  return out;
}

// ---------------------------------------------------------------- Drizzle

export function parseDrizzle(files: SourceFile[]): DbTable[] {
  const out: DbTable[] = [];
  for (const f of files) {
    const text = blankComments(f.text, JS);
    for (const m of text.matchAll(/\b(?:const|let|var)\s+(\w+)\s*=\s*(?:\w+\.)?(?:pgTable|mysqlTable|sqliteTable|singlestoreTable|createTable|table)\s*\(\s*(['"`])([^'"`]+)\2\s*,/g)) {
      const open = text.indexOf('{', m.index + m[0].length);
      const close = open < 0 ? -1 : closing(text, open);
      if (close < 0) continue;
      const columns: DbColumn[] = [];
      for (const def of splitTop(text.slice(open + 1, close))) {
        const c = /^(['"]?)([\w$]+)\1\s*:\s*(?:\w+\.)?(\w+)\s*(?:<[^(]*>)?\(([\s\S]*)$/.exec(def);
        if (!c) continue;
        const ref = /\.references\(\s*\(\s*\)[^=]*=>\s*(\w+)\.(\w+)/.exec(def);
        columns.push(
          column({
            name: firstString(c[4]!) ?? c[2]!,
            type: c[3]!,
            pk: /\.primaryKey\(/.test(def),
            notNull: /\.notNull\(/.test(def),
            unique: /\.unique\(/.test(def),
            references: ref ? { table: ref[1]!, column: ref[2] } : undefined,
          }),
        );
      }
      out.push({ name: m[3]!, model: m[1], format: 'drizzle', file: f.file, lines: lineSpan(text, m.index, close), columns });
    }
  }
  return out;
}

// ---------------------------------------------------------------- TypeORM

export function parseTypeorm(files: SourceFile[]): DbTable[] {
  const out: DbTable[] = [];
  for (const f of files) {
    const text = blankComments(f.text, JS);
    for (const m of text.matchAll(/@Entity\s*\(/g)) {
      const argsEnd = closing(text, m.index + m[0].length - 1);
      const cls = /\bclass\s+(\w+)[^{]*\{/g;
      cls.lastIndex = Math.max(argsEnd, 0);
      const c = argsEnd < 0 ? null : cls.exec(text);
      if (!c) continue;
      const open = c.index + c[0].length - 1;
      const close = closing(text, open);
      if (close < 0) continue;
      const args = text.slice(m.index + m[0].length, argsEnd);
      out.push({
        name: firstString(args) ?? option(args, 'name') ?? snake(c[1]!),
        model: c[1],
        format: 'typeorm',
        file: f.file,
        lines: lineSpan(text, m.index, close),
        columns: typeormColumns(text.slice(open + 1, close)),
      });
    }
  }
  return out;
}

function typeormColumns(body: string): DbColumn[] {
  const columns: DbColumn[] = [];
  let decorators: { name: string; args: string }[] = [];
  for (let i = 0; i < body.length; ) {
    const rest = body.slice(i);
    const dec = /^\s*@(\w+)\s*/.exec(rest);
    if (dec) {
      i += dec[0].length;
      let args = '';
      if (body[i] === '(') {
        const end = closing(body, i);
        if (end < 0) break;
        args = body.slice(i + 1, end);
        i = end + 1;
      }
      decorators.push({ name: dec[1]!, args });
      continue;
    }
    const prop = /^\s*(?:(?:public|private|protected|readonly|declare)\s+)*(\w+)\s*([!?])?\s*(?::\s*([^;=\n]+))?/.exec(rest);
    if (prop && decorators.length) {
      const c = typeormColumn(prop[1]!, prop[3]?.trim(), decorators);
      if (c) columns.push(c);
    }
    decorators = [];
    // Skip to the next member: past a method body, else past the line.
    const next = /[{;\n]/.exec(rest.slice(prop ? prop[0].length : 0));
    if (!next) break;
    i += (prop ? prop[0].length : 0) + next.index;
    if (body[i] === '{') {
      const end = closing(body, i);
      if (end < 0) break;
      i = end;
    }
    i++;
  }
  return columns;
}

function typeormColumn(prop: string, tsType: string | undefined, decorators: { name: string; args: string }[]): DbColumn | null {
  const get = (n: RegExp) => decorators.find((d) => n.test(d.name));
  const rel = get(/^(ManyToOne|OneToOne)$/);
  const join = get(/^JoinColumn$/);
  if (rel && (rel.name === 'ManyToOne' || join)) {
    const model = /=>\s*(\w+)/.exec(rel.args)?.[1] ?? firstString(rel.args) ?? tsType ?? prop;
    const column_ = option(join?.args ?? '', 'referencedColumnName') ?? 'id';
    return column({ name: option(join?.args ?? '', 'name') ?? `${prop}${column_[0]!.toUpperCase()}${column_.slice(1)}`, type: 'fk', notNull: /\bnullable\s*:\s*false/.test(rel.args), unique: rel.name === 'OneToOne', references: { table: model, column: column_ } });
  }
  const c = get(/^(Column|PrimaryColumn|PrimaryGeneratedColumn|CreateDateColumn|UpdateDateColumn|DeleteDateColumn|VersionColumn|ObjectIdColumn)$/);
  if (!c) return null;
  const generated = c.name === 'PrimaryGeneratedColumn';
  return column({
    name: option(c.args, 'name') ?? prop,
    type: (generated ? (firstString(c.args) === 'uuid' ? 'uuid' : undefined) : (firstString(c.args) ?? option(c.args, 'type'))) ?? tsType ?? (/DateColumn$/.test(c.name) ? 'timestamp' : 'unknown'),
    pk: /^(Primary|ObjectId)/.test(c.name) || /\bprimary\s*:\s*true/.test(c.args),
    notNull: !/\bnullable\s*:\s*true/.test(c.args) && c.name !== 'DeleteDateColumn',
    unique: /\bunique\s*:\s*true/.test(c.args),
  });
}

// ---------------------------------------------------------------- Python (Django, SQLAlchemy)

interface PyClass {
  name: string;
  bases: string;
  body: string;
  start: number;
  end: number;
}

function pyClasses(text: string): PyClass[] {
  return [...text.matchAll(/^class\s+(\w+)\s*(?:\(([^)]*)\))?\s*:/gm)].map((m) => {
    const from = m.index + m[0].length;
    const next = /^\S/gm;
    next.lastIndex = from + 1;
    const end = next.exec(text)?.index ?? text.length;
    const body = text.slice(from, end);
    return { name: m[1]!, bases: m[2] ?? '', body, start: m.index, end: from + body.trimEnd().length };
  });
}

/** `name = Something(args)` / `name: Type = something(args)` at the class's own indentation. */
function pyFields(body: string): { name: string; annotation?: string; call?: string; args: string }[] {
  const indent = /\n([ \t]+)\S/.exec(body)?.[1] ?? '    ';
  const out: { name: string; annotation?: string; call?: string; args: string }[] = [];
  for (const m of body.matchAll(new RegExp(`^${indent}(\\w+)[ \\t]*(?::[ \\t]*([^=\\n]+?))?[ \\t]*(?:=[ \\t]*([\\w.]+)[ \\t]*(\\()?|$)`, 'gm'))) {
    const open = m.index + m[0].length - 1;
    const end = m[4] ? closing(body, open) : -1;
    if (m[2] || m[4]) out.push({ name: m[1]!, annotation: m[2]?.trim(), call: m[4] ? m[3] : undefined, args: end > 0 ? body.slice(open + 1, end) : '' });
  }
  return out;
}

export function parseDjango(files: SourceFile[]): DbTable[] {
  const out: DbTable[] = [];
  const parsed = files.map((f) => {
    const text = blankComments(f.text, HASH);
    return { f, text, classes: pyClasses(text) };
  });
  // Models may extend another model (often an abstract one), possibly from another file.
  const isModel = new Set<string>();
  const extendsModel = (c: PyClass) => /\b\w*Model\b/.test(c.bases) || c.bases.split(',').some((b) => isModel.has(b.trim().split('.').pop()!));
  for (let size = -1; size !== isModel.size; ) {
    size = isModel.size;
    for (const { classes } of parsed) for (const c of classes) if (extendsModel(c)) isModel.add(c.name);
  }
  for (const { f, text, classes } of parsed) {
    const app = f.file.replace(/(?:^|\/)models(?:\.py|\/.*)$/, '').split('/').pop();
    for (const c of classes) {
      if (!isModel.has(c.name) || /\babstract\s*=\s*True/.test(c.body)) continue;
      const columns: DbColumn[] = [];
      for (const p of pyFields(c.body)) {
        const type = /(?:^|\.)(\w+(?:Field|ForeignKey)|ForeignKey)$/.exec(p.call ?? '')?.[1];
        if (!type || type === 'ManyToManyField') continue;
        const fk = /^(ForeignKey|OneToOneField)$/.test(type);
        const to = fk ? (splitTop(p.args)[0] ?? '').replace(/^to\s*=\s*/, '').replace(/['"]/g, '').split('.').pop()! : '';
        columns.push(
          column({
            name: option(p.args, 'db_column') ?? (fk ? `${p.name}_id` : p.name),
            type,
            pk: /\bprimary_key\s*=\s*True/.test(p.args),
            notNull: !/\bnull\s*=\s*True/.test(p.args),
            unique: type === 'OneToOneField' || /\bunique\s*=\s*True/.test(p.args),
            references: fk ? { table: to === 'self' ? c.name : to } : undefined,
          }),
        );
      }
      if (!columns.length && !/models\.Model/.test(c.bases)) continue;
      if (!columns.some((x) => x.pk)) columns.unshift({ name: 'id', type: 'AutoField', pk: true });
      out.push({ name: option(c.body, 'db_table') ?? (app ? `${app}_${c.name.toLowerCase()}` : c.name.toLowerCase()), model: c.name, format: 'django', file: f.file, lines: lineSpan(text, c.start, c.end), columns });
    }
  }
  return out;
}

export function parseSqlalchemy(files: SourceFile[]): DbTable[] {
  const out: DbTable[] = [];
  for (const f of files) {
    const text = blankComments(f.text, HASH);
    for (const c of pyClasses(text)) {
      const name = /\b__tablename__\s*(?::[^=\n]+)?=\s*(['"])(.+?)\1/.exec(c.body)?.[2];
      if (!name) continue;
      const columns: DbColumn[] = [];
      for (const p of pyFields(c.body)) {
        const isColumn = /(?:^|\.)(Column|mapped_column)$/.test(p.call ?? '');
        const mapped = /^Mapped\[([\s\S]+)\]$/.exec(p.annotation ?? '')?.[1];
        if (!isColumn && (!mapped || p.call)) continue;
        const args = splitTop(p.args);
        const fk = /\bForeignKey\(\s*['"]([^'"]+)['"]/.exec(p.args)?.[1]?.split('.');
        const type = args.find((a) => !/^['"]/.test(a) && !/^\w+\s*=/.test(a) && !/ForeignKey/.test(a));
        const optional = mapped ? /\bOptional\[|\|\s*None|None\s*\|/.test(mapped) : true;
        const nullable = /\bnullable\s*=\s*(True|False)/.exec(p.args)?.[1];
        columns.push(
          column({
            name: (isColumn && firstString(p.args)) || p.name,
            type: type ?? mapped ?? (fk ? 'fk' : 'unknown'),
            pk: /\bprimary_key\s*=\s*True/.test(p.args),
            notNull: nullable ? nullable === 'False' : !optional,
            unique: /\bunique\s*=\s*True/.test(p.args),
            references: fk ? { table: fk.slice(0, -1).join('.') || fk[0]!, ...(fk.length > 1 ? { column: fk[fk.length - 1] } : {}) } : undefined,
          }),
        );
      }
      out.push({ name, model: c.name, format: 'sqlalchemy', file: f.file, lines: lineSpan(text, c.start, c.end), columns });
    }
  }
  return out;
}

// ---------------------------------------------------------------- Rails schema.rb, Laravel migrations

export function parseRails(files: SourceFile[]): DbTable[] {
  const out: DbTable[] = [];
  const singular = (s: string) => s.replace(/ies$/, 'y').replace(/(ss|x|ch|sh)es$/, '$1').replace(/([^s])s$/, '$1');
  for (const f of files) {
    const text = blankComments(f.text, { line: ['#'] });
    for (const m of text.matchAll(/^([ \t]*)create_table\s+[":]([\w.]+)"?([^\n]*)\bdo\s*\|(\w+)\|([\s\S]*?)^\1end\b/gm)) {
      const opts = m[3]!;
      const columns: DbColumn[] = [];
      if (!/\bid:\s*false/.test(opts)) columns.push({ name: option(opts, 'primary_key') ?? 'id', type: /\bid:\s*:(\w+)/.exec(opts)?.[1] ?? 'bigint', pk: true });
      for (const c of m[5]!.matchAll(new RegExp(`^\\s*${m[4]}\\.(\\w+)\\s+[":](\\w+)"?([^\\n]*)`, 'gm'))) {
        const [, type, name, rest] = c as unknown as [string, string, string, string];
        if (/^(index|check_constraint|unique_constraint|foreign_key)$/.test(type)) continue;
        const ref = /^(references|belongs_to)$/.test(type);
        columns.push(column({ name: ref ? `${name}_id` : name, type: ref ? 'bigint' : type, notNull: /\bnull:\s*false/.test(rest) }));
      }
      out.push({ name: m[2]!, format: 'rails', file: f.file, lines: lineSpan(text, m.index, m.index + m[0].length - 1), columns });
    }
    for (const k of text.matchAll(/^\s*add_foreign_key\s+[":](\w+)"?\s*,\s*[":](\w+)"?([^\n]*)/gm)) {
      const t = out.find((x) => x.name === k[1]);
      const col = option(k[3]!, 'column') ?? `${singular(k[2]!)}_id`;
      if (t) t.columns = t.columns.map((c) => (c.name === col ? { ...c, references: { table: k[2]! } } : c));
    }
  }
  return out;
}

export function parseLaravel(files: SourceFile[]): DbTable[] {
  const tables = new Map<string, DbTable>();
  for (const f of files) {
    const all = blankComments(f.text, PHP);
    const down = all.search(/function\s+down\s*\(/);
    const text = down < 0 ? all : all.slice(0, down);
    for (const m of text.matchAll(/Schema::(?:connection\([^)]*\)->)?(create|table|dropIfExists|drop|rename)\s*\(\s*(['"])([^'"]+)\2/g)) {
      const close = closing(text, text.indexOf('(', m.index + m[0].lastIndexOf(m[1]!)));
      if (close < 0) continue;
      const name = m[3]!;
      if (m[1] === 'rename') {
        const to = /,\s*['"]([^'"]+)['"]/.exec(text.slice(m.index + m[0].length, close))?.[1];
        const t = tables.get(name);
        if (t && to) {
          tables.delete(name);
          tables.set(to, { ...t, name: to });
        }
        continue;
      }
      if (m[1]!.startsWith('drop')) {
        tables.delete(name);
        continue;
      }
      const t: DbTable = m[1] === 'create' ? { name, format: 'laravel', file: f.file, lines: lineSpan(text, m.index, close), columns: [] } : (tables.get(name) ?? { name, format: 'laravel', file: f.file, lines: lineSpan(text, m.index, close), columns: [] });
      const body = text.slice(m.index + m[0].length, close);
      for (const s of splitTop(body.slice(body.indexOf('{') + 1, body.lastIndexOf('}')), ';')) laravelStatement(t, s);
      tables.set(name, t);
    }
  }
  return [...tables.values()];
}

function laravelStatement(t: DbTable, s: string): void {
  const m = /^\$\w+->(\w+)\(([\s\S]*)$/.exec(s);
  if (!m) return;
  const method = m[1]!;
  const name = firstString(m[2]!);
  const strings = [...m[2]!.slice(0, closing(`(${m[2]!}`, 0) - 1).matchAll(/(['"])([^'"]+)\1/g)].map((x) => x[2]!);
  const put = (...cols: DbColumn[]) => cols.forEach((c) => (t.columns = [...t.columns.filter((x) => x.name !== c.name), column(c)]));
  const chained = (n: string) => new RegExp(`->${n}\\(\\s*(?:['"]([^'"]+)['"])?`).exec(s);
  if (/^(id|increments|bigIncrements)$/.test(method)) return put({ name: name ?? 'id', type: 'bigint', pk: true });
  if (/^timestamps(Tz)?$/.test(method)) return put({ name: 'created_at', type: 'timestamp' }, { name: 'updated_at', type: 'timestamp' });
  if (/^softDeletes(Tz)?$/.test(method)) return put({ name: name ?? 'deleted_at', type: 'timestamp' });
  if (method === 'rememberToken') return put({ name: 'remember_token', type: 'string' });
  if (method === 'dropColumn') return void (t.columns = t.columns.filter((c) => !strings.includes(c.name)));
  if (method === 'renameColumn') return void (t.columns = t.columns.map((c) => (c.name === strings[0] && strings[1] ? { ...c, name: strings[1] } : c)));
  if (method === 'primary') return void (t.columns = t.columns.map((c) => (strings.includes(c.name) ? column({ ...c, pk: true }) : c)));
  if (method === 'foreign') {
    const table = chained('on')?.[1];
    if (table) t.columns = t.columns.map((c) => (c.name === name ? { ...c, references: { table, column: chained('references')?.[1] ?? 'id' } } : c));
    return;
  }
  if (!name || /^(index|unique|fullText|spatialIndex|drop\w*|rename\w*|comment|engine|charset|collation)$/.test(method)) return;
  if (/^(nullable)?[mM]orphs$|^(nullable)?(Uuid|Ulid|uuid|ulid)Morphs$/.test(method)) return put({ name: `${name}_type`, type: 'string' }, { name: `${name}_id`, type: 'bigint' });
  const constrained = chained('constrained');
  const guess = name.replace(/_id$/, '').replace(/y$/, 'ie') + 's';
  put({
    name,
    type: method === 'foreignId' ? 'bigint' : method,
    pk: !!chained('primary'),
    notNull: !chained('nullable'),
    unique: !!chained('unique'),
    references: constrained ? { table: constrained[1] ?? guess, column: 'id' } : undefined,
  });
}

// ---------------------------------------------------------------- pick a format, merge

const CODE_EXT = /\.(?:[cm]?[jt]sx?)$/;
const TEST_FILE = /(?:^|\/)(?:tests?|__tests__|spec|e2e|fixtures?)\/|\.(?:test|spec)\.\w+$|(?:^|\/)test_\w+\.py$/;

/** Could this file hold tables, judging by its name? (Contents are checked by `detectFormat`.) */
export function maybeSchemaFile(file: string): boolean {
  if (/\.(?:prisma|dbml)$/i.test(file)) return true;
  if (TEST_FILE.test(file)) return false;
  // Skip "down" migrations; they undo the "up" ones.
  if (/\.sql$/i.test(file)) return !/(?:[._-]|\/)down\.sql$|\/down\//i.test(file);
  if ( /\.d\.ts$|\.min\.js$/.test(file)) return false;
  return CODE_EXT.test(file) || /\.py$/.test(file) || /(?:^|\/)\w*schema\.rb$/.test(file) || /migrations\/.*\.php$/.test(file);
}

export function detectFormat({ file, text }: SourceFile): DbFormat | null {
  if (/\.prisma$/i.test(file)) return /^\s*model\s+\w+/m.test(text) ? 'prisma' : null;
  if (/\.dbml$/i.test(file)) return 'dbml';
  if (/\.sql$/i.test(file)) return /\b(?:create|alter|drop)\s+(?:\w+\s+)*table\b/i.test(text) ? 'sql' : null;
  if (CODE_EXT.test(file)) {
    if (/['"]drizzle-orm/.test(text) && /\b(?:pgTable|mysqlTable|sqliteTable|singlestoreTable|createTable|table)\s*\(/.test(text)) return 'drizzle';
    return /['"]typeorm['"]/.test(text) && /@Entity\s*\(/.test(text) ? 'typeorm' : null;
  }
  if (/\.py$/.test(file)) {
    if (/\b__tablename__\b/.test(text)) return 'sqlalchemy';
    return /\bfrom\s+django\b|\bimport\s+django\b/.test(text) && /\bmodels\.\w+Field\(|\bmodels\.Model\b|\bmodels\.ForeignKey\(/.test(text) && !/\/migrations\//.test(file) ? 'django' : null;
  }
  if (/\.rb$/.test(file)) return /\bcreate_table\b/.test(text) ? 'rails' : null;
  if (/\.php$/.test(file)) return /\bSchema::/.test(text) ? 'laravel' : null;
  return null;
}

/** Tables migration tools keep for themselves. */
const BOOKKEEPING = /^(?:_prisma_migrations|__drizzle_migrations|schema_migrations|ar_internal_metadata|flyway_schema_history|goose_db_version|knex_migrations(?:_lock)?|alembic_version|django_migrations)$/;

const PARSERS: Record<DbFormat, (files: SourceFile[]) => DbTable[]> = {
  prisma: parsePrisma,
  drizzle: parseDrizzle,
  typeorm: parseTypeorm,
  django: parseDjango,
  sqlalchemy: parseSqlalchemy,
  rails: parseRails,
  laravel: parseLaravel,
  dbml: parseDbml,
  sql: parseSql,
};

/** Tables from all files: references resolved to table names, one entry per table, sorted by name. */
export function parseSchema(files: SourceFile[]): DbSchema {
  const byFormat = new Map<DbFormat, SourceFile[]>();
  for (const f of [...files].sort((a, b) => a.file.localeCompare(b.file))) {
    const format = detectFormat(f);
    if (format) byFormat.set(format, [...(byFormat.get(format) ?? []), f]);
  }
  // Migrations generated by Prisma / Drizzle repeat what their schema file already says.
  const hasOrm = byFormat.has('prisma') || byFormat.has('drizzle');
  const sql = byFormat.get('sql');
  if (hasOrm && sql) {
    const own = sql.filter((f) => !(byFormat.has('prisma') && /\/migrations\/[^/]+\/migration\.sql$/.test(`/${f.file}`)) && !(byFormat.has('drizzle') && /(?:^|\/)(?:drizzle|migrations)\/(?:.*\/)?\d{4,}_\w+\.sql$/.test(f.file)));
    if (own.length) byFormat.set('sql', own);
    else byFormat.delete('sql');
  }

  const tables = new Map<string, DbTable>();
  const sources: DbSource[] = [];
  for (const format of DB_FORMATS) {
    const group = byFormat.get(format);
    if (!group) continue;
    const found = PARSERS[format](group);
    // Code refers to a model/class/variable; show the table it stands for.
    const tableOf = new Map(found.filter((t) => t.model).map((t) => [t.model!, t.name]));
    for (const t of found) {
      for (const c of t.columns) if (c.references) c.references.table = tableOf.get(c.references.table) ?? c.references.table;
      if (t.model === t.name) delete t.model;
      if (!tables.has(norm(t.name))) tables.set(norm(t.name), t);
    }
    for (const f of group) {
      const n = found.filter((t) => t.file === f.file).length;
      if (n) sources.push({ file: f.file, format, tables: n });
    }
  }
  for (const k of tables.keys()) if (BOOKKEEPING.test(k)) tables.delete(k);
  return { tables: [...tables.values()].sort((a, b) => a.name.localeCompare(b.name)), sources };
}
