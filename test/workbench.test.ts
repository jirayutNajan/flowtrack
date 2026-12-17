import { describe, expect, it } from 'vitest';
import { DEFAULT_WORKBENCH, activeFlow, closeTab, moveTab, openTab, splitTo, syncTabs, type Workbench } from '../ui/src/workbench.js';

const wb = (groups: [string[], string | null][], focused = 0): Workbench => ({
  ...DEFAULT_WORKBENCH,
  groups: groups.map(([tabs, active]) => ({ tabs, active })),
  focused,
});

describe('workbench tabs', () => {
  it('opens tabs after the active one and focuses them', () => {
    let w = openTab(DEFAULT_WORKBENCH, 'a');
    w = openTab(w, 'b');
    w = openTab(openTab(w, 'a'), 'c');
    expect(w.groups[0]).toEqual({ tabs: ['a', 'c', 'b'], active: 'c' });
    expect(activeFlow(w)).toBe('c');
  });

  it('closing the active tab activates a neighbour; an empty extra group disappears', () => {
    let w = wb([[['a', 'b', 'c'], 'b'], [['d'], 'd']], 1);
    w = closeTab(w, 0, 'b');
    expect(w.groups[0]).toEqual({ tabs: ['a', 'c'], active: 'c' });
    w = closeTab(w, 1, 'd');
    expect(w.groups).toHaveLength(1);
    expect(w.focused).toBe(0);
    expect(closeTab(closeTab(w, 0, 'a'), 0, 'c').groups).toEqual([{ tabs: [], active: null }]);
  });

  it('reorders within a group and moves between groups', () => {
    let w = wb([[['a', 'b', 'c'], 'a'], [['d'], 'd']]);
    w = moveTab(w, 'a', 0, 0, 3);
    expect(w.groups[0]!.tabs).toEqual(['b', 'c', 'a']);
    w = moveTab(w, 'c', 0, 1, 0);
    expect(w.groups[1]).toEqual({ tabs: ['c', 'd'], active: 'c' });
    expect(w.groups[0]!.tabs).toEqual(['b', 'a']);
    expect(w.focused).toBe(1);
    // Moving the last tab out removes the group.
    w = moveTab(wb([[['a'], 'a'], [['b'], 'b']]), 'a', 0, 1);
    expect(w.groups).toEqual([{ tabs: ['b', 'a'], active: 'a' }]);
    expect(w.focused).toBe(0);
  });

  it('splits a tab into a new group on either side', () => {
    let w = splitTo(wb([[['a', 'b'], 'b']]), 'b', 0, 0, 'right');
    expect(w.groups).toEqual([
      { tabs: ['a'], active: 'a' },
      { tabs: ['b'], active: 'b' },
    ]);
    expect(w.focused).toBe(1);
    w = splitTo(w, 'a', 0, 0, 'left');
    // Dragging a group's only tab beside itself does nothing.
    expect(w.groups.map((g) => g.tabs)).toEqual([['a'], ['b']]);
    // The split button opens a copy and keeps the original.
    w = splitTo(w, 'b', -1, 1, 'right');
    expect(w.groups.map((g) => g.tabs)).toEqual([['a'], ['b'], ['b']]);
  });

  it('syncs tabs with renamed and deleted flows', () => {
    const w = syncTabs(wb([[['a', 'b'], 'b'], [['c'], 'c']], 1), (id) => id !== 'c', { b: 'b2' });
    expect(w.groups).toEqual([{ tabs: ['a', 'b2'], active: 'b2' }]);
    expect(w.focused).toBe(0);
  });
});
