// Editor-like workbench state (open tabs, editor groups, panel sizes), kept in localStorage.
// Pure functions so they can be unit-tested without a browser.

export type ViewId = 'details' | 'explorer' | 'find' | 'database' | 'settings';

export interface EditorGroup {
  tabs: string[];
  active: string | null;
}

export interface Workbench {
  groups: EditorGroup[];
  /** Index of the group that has focus (its active tab drives the side bar and inspector). */
  focused: number;
  view: ViewId;
  sidebarOpen: boolean;
  sidebarWidth: number;
  inspectorOpen: boolean;
  inspectorWidth: number;
  /** Primary side bar on the right (inspector then goes left), like VS Code's "Move Primary Side Bar Right". */
  sidebarRight: boolean;
  /** Collapsed folders in the Flows view. */
  collapsed: string[];
}

export const MAX_GROUPS = 4;

export const DEFAULT_WORKBENCH: Workbench = {
  groups: [{ tabs: [], active: null }],
  focused: 0,
  view: 'details',
  sidebarOpen: true,
  sidebarWidth: 300,
  inspectorOpen: true,
  inspectorWidth: 400,
  sidebarRight: false,
  collapsed: [],
};

export function loadWorkbench(key: string): Workbench {
  try {
    const raw = JSON.parse(localStorage.getItem(key) ?? 'null') as Partial<Workbench> | null;
    if (!raw || !Array.isArray(raw.groups) || !raw.groups.length) return DEFAULT_WORKBENCH;
    const wb = { ...DEFAULT_WORKBENCH, ...raw };
    return { ...wb, focused: Math.min(Math.max(0, wb.focused), wb.groups.length - 1) };
  } catch {
    return DEFAULT_WORKBENCH;
  }
}

export function saveWorkbench(key: string, wb: Workbench): void {
  try {
    localStorage.setItem(key, JSON.stringify(wb));
  } catch {
    /* storage full or disabled: the layout just isn't remembered */
  }
}

/** The flow shown in the focused group. */
export function activeFlow(wb: Workbench): string | null {
  return wb.groups[wb.focused]?.active ?? null;
}

const clampFocus = (wb: Workbench): Workbench => ({ ...wb, focused: Math.min(Math.max(0, wb.focused), wb.groups.length - 1) });

/** Remove empty groups (keeping at least one), keeping focus on a sensible group. */
function dropEmptyGroups(wb: Workbench, prefer: number): Workbench {
  if (wb.groups.length <= 1) return clampFocus(wb);
  let focused = prefer;
  const groups: EditorGroup[] = [];
  wb.groups.forEach((g, i) => {
    if (g.tabs.length) groups.push(g);
    else if (i < prefer) focused--;
  });
  if (!groups.length) return { ...wb, groups: [{ tabs: [], active: null }], focused: 0 };
  return clampFocus({ ...wb, groups, focused });
}

/** Open a flow in a group (default: the focused one) and focus it. */
export function openTab(wb: Workbench, id: string, group = wb.focused): Workbench {
  const g = wb.groups[group] ?? wb.groups[0]!;
  const gi = wb.groups[group] ? group : 0;
  let tabs = g.tabs;
  if (!tabs.includes(id)) {
    const at = g.active ? tabs.indexOf(g.active) + 1 : tabs.length;
    tabs = [...tabs.slice(0, at), id, ...tabs.slice(at)];
  }
  const groups = wb.groups.map((x, i) => (i === gi ? { tabs, active: id } : x));
  return { ...wb, groups, focused: gi };
}

export function closeTab(wb: Workbench, group: number, id: string): Workbench {
  const g = wb.groups[group];
  if (!g || !g.tabs.includes(id)) return wb;
  const idx = g.tabs.indexOf(id);
  const tabs = g.tabs.filter((t) => t !== id);
  const active = g.active === id ? (tabs[Math.min(idx, tabs.length - 1)] ?? null) : g.active;
  const groups = wb.groups.map((x, i) => (i === group ? { tabs, active } : x));
  return dropEmptyGroups({ ...wb, groups }, wb.focused);
}

/**
 * Move a tab to another group (or within its group) at `index` (default: after the target's active tab).
 * `from` = -1 means "not from a tab" (e.g. dragged from the Flows view): just open it there.
 */
export function moveTab(wb: Workbench, id: string, from: number, to: number, index?: number): Workbench {
  if (!wb.groups[to]) return wb;
  let groups = wb.groups.map((g) => ({ ...g, tabs: [...g.tabs] }));
  if (from >= 0 && groups[from]) {
    const src = groups[from]!;
    const old = src.tabs.indexOf(id);
    if (old >= 0) {
      src.tabs.splice(old, 1);
      if (from === to && index !== undefined && old < index) index--;
      if (src.active === id) src.active = src.tabs[Math.min(old, src.tabs.length - 1)] ?? null;
    }
  }
  const dst = groups[to]!;
  const existing = dst.tabs.indexOf(id);
  if (existing >= 0) dst.tabs.splice(existing, 1);
  const at = index ?? (dst.active ? dst.tabs.indexOf(dst.active) + 1 : dst.tabs.length);
  dst.tabs.splice(Math.max(0, Math.min(at, dst.tabs.length)), 0, id);
  dst.active = id;
  groups = groups.map((g) => (g.active && !g.tabs.includes(g.active) ? { ...g, active: g.tabs[0] ?? null } : g));
  return dropEmptyGroups({ ...wb, groups, focused: to }, to);
}

/**
 * Put a flow in a new group to the left/right of group `at`.
 * `from` >= 0 moves the tab out of that group (drag); `from` = -1 opens a copy (split button).
 */
export function splitTo(wb: Workbench, id: string, from: number, at: number, side: 'left' | 'right'): Workbench {
  if (wb.groups.length >= MAX_GROUPS) return moveTab(wb, id, from, side === 'right' ? Math.min(at + 1, wb.groups.length - 1) : Math.max(at - 1, 0));
  // Dragging the only tab of a group next to itself changes nothing.
  if (from === at && wb.groups[from]?.tabs.length === 1) return wb;
  const insertAt = side === 'right' ? at + 1 : at;
  let groups = wb.groups.map((g) => ({ ...g, tabs: [...g.tabs] }));
  groups.splice(insertAt, 0, { tabs: [id], active: id });
  const src = from >= 0 ? (from >= insertAt ? from + 1 : from) : -1;
  if (src >= 0 && groups[src]) {
    const g = groups[src]!;
    const old = g.tabs.indexOf(id);
    if (old >= 0) g.tabs.splice(old, 1);
    if (g.active === id) g.active = g.tabs[Math.min(old, g.tabs.length - 1)] ?? null;
  }
  groups = groups.map((g) => ({ ...g }));
  return dropEmptyGroups({ ...wb, groups, focused: insertAt }, insertAt);
}

/** Drop tabs whose flow no longer exists; rename tabs of renamed flows. */
export function syncTabs(wb: Workbench, exists: (id: string) => boolean, renamed: Record<string, string> = {}): Workbench {
  let changed = false;
  const groups = wb.groups.map((g) => {
    const tabs = [...new Set(g.tabs.map((t) => renamed[t] ?? t).filter(exists))];
    let active = g.active ? (renamed[g.active] ?? g.active) : null;
    if (active && !tabs.includes(active)) active = tabs[0] ?? null;
    if (tabs.length !== g.tabs.length || tabs.some((t, i) => t !== g.tabs[i]) || active !== g.active) changed = true;
    return { tabs, active };
  });
  if (!changed) return wb;
  return dropEmptyGroups({ ...wb, groups }, wb.focused);
}
