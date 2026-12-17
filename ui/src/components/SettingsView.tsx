import type { AppState } from '../api';
import { CommitInput, Section } from './ui';

const EDITORS = ['', 'code', 'cursor', 'windsurf', 'zed', 'webstorm', 'idea', 'sublime', 'vim'];

interface Props {
  state: AppState;
  onSaveConfig: (cfg: { name?: string; editor?: string }) => void;
  sidebarRight: boolean;
  onSidebarRight: (right: boolean) => void;
  onResetLayout: () => void;
}

/** Project settings (written to .flowtrack/config.yaml) and window layout (kept in this browser). */
export function SettingsView({ state, onSaveConfig, sidebarRight, onSidebarRight, onResetLayout }: Props) {
  const editor = state.project.editor;
  return (
    <div data-testid="settings-view">
      <Section title="Project" help="Saved in .flowtrack/config.yaml, so it is shared with your team.">
        <label className="block text-xs text-zinc-500">
          Name
          <CommitInput value={state.project.name} onCommit={(name) => name.trim() && onSaveConfig({ name: name.trim() })} testId="settings-name" />
        </label>
        <label className="mt-2 block text-xs text-zinc-500">
          Editor for “Open in editor”
          <select
            className="w-full rounded border border-zinc-300 bg-white px-2 py-1 text-sm"
            value={EDITORS.includes(editor) ? editor : 'other'}
            onChange={(e) => e.target.value !== 'other' && onSaveConfig({ editor: e.target.value })}
            data-testid="settings-editor"
          >
            {EDITORS.map((e) => (
              <option key={e} value={e}>
                {e || 'auto-detect'}
              </option>
            ))}
            {!EDITORS.includes(editor) && <option value="other">{editor}</option>}
          </select>
        </label>
        <p className="mt-2 break-all font-mono text-[10px] text-zinc-400">{state.project.root}</p>
      </Section>
      <Section title="Layout" help="Only for this browser. Drag panel edges to resize; drag tabs to reorder or split.">
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={sidebarRight} onChange={(e) => onSidebarRight(e.target.checked)} data-testid="settings-sidebar-right" />
          Side bar on the right
        </label>
        <button className="mt-3 text-xs text-blue-700 hover:underline" onClick={onResetLayout}>
          Reset layout (panel sizes, open tabs)
        </button>
        <ul className="mt-3 space-y-0.5 text-[11px] text-zinc-500">
          <li>
            <kbd className="font-mono">⌘/Ctrl+B</kbd> toggle side bar
          </li>
          <li>
            <kbd className="font-mono">⌘/Ctrl+Alt+B</kbd> toggle details panel
          </li>
          <li>
            <kbd className="font-mono">⌘/Ctrl+P</kbd> quick open a flow
          </li>
          <li>
            <kbd className="font-mono">⌘/Ctrl+\</kbd> split editor
          </li>
        </ul>
      </Section>
    </div>
  );
}
