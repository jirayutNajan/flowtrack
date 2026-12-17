// Drag-and-drop payload types shared by the Flows view, tabs and editor groups.
// (DataTransfer lowercases types, so keep these lowercase.)

/** A flow being dragged: JSON `{ id, group }`; group = -1 when it comes from the Flows view. */
export const MIME_TAB = 'application/x-flowtrack-tab';
/** A folder being dragged (its path). */
export const MIME_FOLDER = 'application/x-flowtrack-folder';

export interface TabDrag {
  id: string;
  group: number;
}

export function readTabDrag(dt: DataTransfer): TabDrag | null {
  try {
    const v = JSON.parse(dt.getData(MIME_TAB) || 'null') as TabDrag | null;
    return v && typeof v.id === 'string' ? v : null;
  } catch {
    return null;
  }
}

export const hasType = (dt: DataTransfer, type: string) => [...dt.types].includes(type);
