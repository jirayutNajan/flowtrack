import { z } from 'zod';

/** Ids: kebab/snake-ish, safe for file names. */
export const ID_PATTERN = /^[a-z0-9][a-z0-9_-]*$/;
const id = z.string().regex(ID_PATTERN, 'use lowercase letters, digits, "-" or "_" (e.g. "check-expired")');

export const NODE_KINDS = ['start', 'step', 'decision', 'end', 'note', 'group'] as const;
export type NodeKind = (typeof NODE_KINDS)[number];

export const CodeRefSchema = z
  .object({
    file: z.string().min(1),
    lines: z.tuple([z.number().int().positive(), z.number().int().positive()]),
    symbol: z.string().min(1).optional(),
    hash: z.string().min(1).optional(),
  })
  .refine((r) => r.lines[1] >= r.lines[0], { message: 'end line must be >= start line', path: ['lines'] });
export type CodeRef = z.infer<typeof CodeRefSchema>;

export const FlowNodeSchema = z
  .object({
    id,
    kind: z.enum(NODE_KINDS).default('step'),
    /** Shown on the block. For kind "note" (a sticky note) this is the whole text; it may have many lines. */
    label: z.string().default(''),
    note: z.string().optional(),
    parent: id.optional(),
    code: z.array(CodeRefSchema).optional(),
  })
  // A sticky note has only its text: fold a separate `note` into it so nothing is hidden.
  .transform((n) => (n.kind === 'note' && n.note !== undefined ? { ...n, label: [n.label, n.note].filter((t) => t.trim()).join('\n'), note: undefined } : n));
export type FlowNode = z.infer<typeof FlowNodeSchema>;

export const FlowEdgeSchema = z.object({
  from: id,
  to: id,
  label: z.string().optional(),
});
export type FlowEdge = z.infer<typeof FlowEdgeSchema>;

/** A table this flow might affect, with an optional note and code links (e.g. the migration or query). */
export const TableRefObjectSchema = z.object({
  name: z.string().min(1),
  note: z.string().optional(),
  code: z.array(CodeRefSchema).optional(),
});
/** In YAML a table is either a plain name (`project`) or `{ name, note?, code? }`. */
export const TableRefSchema = z
  .union([z.string().min(1), TableRefObjectSchema])
  .transform((t) => (typeof t === 'string' ? { name: t } : t));
export type TableRef = z.infer<typeof TableRefObjectSchema>;

export const AffectsSchema = z.object({
  tables: z.array(TableRefSchema).default([]),
  flows: z.array(id).default([]),
});

export const FlowSchema = z
  .object({
    id,
    title: z.string().min(1),
    description: z.string().optional(),
    affects: AffectsSchema.default({ tables: [], flows: [] }),
    nodes: z.array(FlowNodeSchema).default([]),
    edges: z.array(FlowEdgeSchema).default([]),
  })
  .superRefine((flow, ctx) => {
    const kinds = new Map<string, NodeKind>();
    flow.nodes.forEach((n, i) => {
      if (kinds.has(n.id)) ctx.addIssue({ code: 'custom', message: `duplicate node id "${n.id}"`, path: ['nodes', i, 'id'] });
      kinds.set(n.id, n.kind);
    });
    flow.nodes.forEach((n, i) => {
      if (n.parent === undefined) return;
      if (n.parent === n.id) ctx.addIssue({ code: 'custom', message: 'node cannot be its own parent', path: ['nodes', i, 'parent'] });
      else if (kinds.get(n.parent) !== 'group')
        ctx.addIssue({ code: 'custom', message: `parent "${n.parent}" must be an existing group node`, path: ['nodes', i, 'parent'] });
    });
    flow.edges.forEach((e, i) => {
      for (const end of ['from', 'to'] as const) {
        if (!kinds.has(e[end])) ctx.addIssue({ code: 'custom', message: `edge ${end} "${e[end]}" is not a node id`, path: ['edges', i, end] });
      }
    });
    const tableNames = new Set<string>();
    flow.affects.tables.forEach((t, i) => {
      const k = t.name.trim().toLowerCase();
      if (tableNames.has(k)) ctx.addIssue({ code: 'custom', message: `table "${t.name}" is listed twice`, path: ['affects', 'tables', i] });
      tableNames.add(k);
    });
    if (flow.affects.flows.includes(flow.id))
      ctx.addIssue({ code: 'custom', message: 'a flow cannot list itself in affects.flows', path: ['affects', 'flows'] });
  });
export type Flow = z.infer<typeof FlowSchema>;
/** Input shape (defaults optional) — what a hand-written YAML file may contain. */
export type FlowInput = z.input<typeof FlowSchema>;

export const ConfigSchema = z.object({
  name: z.string().optional(),
  /** Editor for "Open in editor": e.g. "code", "cursor", "webstorm". Empty/auto = detect. */
  editor: z.string().optional(),
  port: z.number().int().positive().optional(),
  /** Files/folders to read DB tables from (repo-relative). Omit = look through the whole repo. */
  schema: z.array(z.string().min(1)).optional(),
});
export type Config = z.infer<typeof ConfigSchema>;

export const NodeBoxSchema = z.object({
  x: z.number(),
  y: z.number(),
  width: z.number().positive().optional(),
  height: z.number().positive().optional(),
});
export const SIDES = ['top', 'right', 'bottom', 'left'] as const;
export type Side = (typeof SIDES)[number];
/**
 * The path of an arrow whose segments were dragged. Arrows are made of horizontal/vertical segments that
 * alternate, starting in the direction of side `from` and ending into side `to`. `at` has one canvas
 * coordinate per segment between the first and the last (y for a horizontal one, x for a vertical one).
 */
export const EdgeRouteSchema = z.object({ from: z.enum(SIDES), to: z.enum(SIDES), at: z.array(z.number()).min(1).max(40) });
export type EdgeRoute = z.infer<typeof EdgeRouteSchema>;
/** How one arrow is drawn: the side of each block it is fixed to (else automatic), and its dragged path. */
export const EdgeLayoutSchema = z.object({
  from: z.enum(SIDES).optional(),
  to: z.enum(SIDES).optional(),
  route: EdgeRouteSchema.optional(),
  /** Older layout files: how far the arrow's middle was dragged. Read, but replaced by `route` on the next drag. */
  dx: z.number().optional(),
  dy: z.number().optional(),
});
export type EdgeLayout = z.infer<typeof EdgeLayoutSchema>;
/** Key of an arrow in the layout file. */
export const edgeKey = (e: { from: string; to: string }) => `${e.from}->${e.to}`;

export const LayoutSchema = z.object({
  nodes: z.record(z.string(), NodeBoxSchema).default({}),
  edges: z.record(z.string(), EdgeLayoutSchema).default({}),
});
export type Layout = z.infer<typeof LayoutSchema>;
export type LayoutInput = z.input<typeof LayoutSchema>;

/** Format zod issues as short "path: message" lines. */
export function formatIssues(error: z.ZodError): string[] {
  return error.issues.map((i) => (i.path.length ? `${i.path.join('.')}: ${i.message}` : i.message));
}

export function slugify(text: string): string {
  const s = text
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return s || 'flow';
}
