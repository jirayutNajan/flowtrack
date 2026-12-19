import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test, type Locator } from '@playwright/test';
import type { Layout } from '../src/core/schema.js';

const FIXTURE = join(import.meta.dirname, '.fixture');
const flowFile = (id: string, folder = '') => join(FIXTURE, '.flowtrack', 'flows', folder, `${id}.yaml`);
/** Bounding box once the canvas has stopped moving (initial fit-to-view runs a frame after load). */
async function stableBox(l: Locator) {
  let prev = await l.boundingBox();
  for (let i = 0; i < 20; i++) {
    await l.page().waitForTimeout(100);
    const cur = await l.boundingBox();
    if (prev && cur && prev.x === cur.x && prev.y === cur.y && prev.width === cur.width) return cur;
    prev = cur;
  }
  return prev!;
}
const layoutFile = (id: string) => join(FIXTURE, '.flowtrack', 'layout', `${id}.json`);
const savedLayout = (id = 'issue-receipt') => (existsSync(layoutFile(id)) ? (JSON.parse(readFileSync(layoutFile(id), 'utf8')) as Partial<Layout>) : {});

test('shows the open flow, its details and the Flows tree', async ({ page }) => {
  await page.goto('/#/issue-receipt');
  await expect(page.getByTestId('tab-issue-receipt')).toBeVisible();
  // Tabs are open flows only.
  await expect(page.getByTestId('tab-create-project')).toHaveCount(0);
  await expect(page.getByTestId('affected-tables')).toContainText('receipt_book');
  await expect(page.getByTestId('table-receipt_book')).toContainText('Reads next_number');
  await expect(page.getByTestId('node-check-expired')).toContainText('Project expired?');
  await expect(page.getByTestId('node-backend')).toContainText('Backend');

  // Section help moved into a "?" tooltip.
  await page.getByTestId('affected-tables').getByTestId('help').hover();
  await expect(page.getByRole('tooltip').filter({ hasText: 'Tables that might be affected' })).toBeVisible();

  await page.getByTestId('activity-explorer').click();
  await page.getByTestId('tree-flow-create-project').click();
  await expect(page.getByTestId('tab-create-project')).toBeVisible();
  await expect(page.getByTestId('tab-issue-receipt')).toBeVisible();
  await expect(page).toHaveURL(/#\/create-project$/);
  await expect(page.getByTestId('node-insert')).toBeVisible();
  await page.getByTestId('activity-details').click();
  await expect(page.getByTestId('affected-flows')).toContainText('Issue receipt');
});

test('clicking a block shows its code preview', async ({ page }) => {
  await page.goto('/#/issue-receipt');
  await page.getByTestId('node-check-expired').click();
  await expect(page.getByTestId('node-panel')).toBeVisible();
  const preview = page.getByTestId('code-preview');
  await expect(preview).toContainText('src/receipt/issueReceipt.ts');
  await expect(preview.locator('.line.hl')).toHaveCount(3);
  await expect(preview.locator('.line.hl').first()).toContainText('project.expires_at');
  await expect(page.getByTestId('ref-status')).toHaveText('ok');
});

test('editing a block label saves to the YAML file', async ({ page }) => {
  await page.goto('/#/issue-receipt');
  await page.getByTestId('node-reject').click();
  const label = page.getByTestId('node-label');
  await label.fill('Reject with 409');
  await label.press('Enter');
  await expect(page.getByTestId('node-reject')).toContainText('Reject with 409');
  await expect.poll(() => readFileSync(flowFile('issue-receipt'), 'utf8')).toContain('label: Reject with 409');
});

test('adding a table and a block, then deleting the block', async ({ page }) => {
  await page.goto('/#/create-project');
  await page.getByTestId('add-table').fill('audit_log');
  await page.getByTestId('add-table').press('Enter');
  await expect.poll(() => readFileSync(flowFile('create-project'), 'utf8')).toContain('audit_log');

  await page.getByTestId('toolbar').getByText('+ step').click();
  await expect(page.getByTestId('node-step-1')).toBeVisible();
  await expect(page.getByTestId('node-label')).toHaveValue('New step');
  await expect.poll(() => readFileSync(flowFile('create-project'), 'utf8')).toContain('id: step-1');

  await page.getByTestId('node-step-1').click();
  await page.keyboard.press('Delete');
  await expect(page.getByTestId('node-step-1')).toHaveCount(0);
  await expect.poll(() => readFileSync(flowFile('create-project'), 'utf8')).not.toContain('step-1');
});

test('attaching code from the inspector records a hash', async ({ page }) => {
  await page.goto('/#/issue-receipt');
  await page.getByTestId('node-reject').click();
  await page.getByTestId('add-code-spec').fill('src/receipt/issueReceipt.ts:16-18');
  await page.getByTestId('add-code-submit').click();
  await expect(page.getByTestId('code-preview')).toContainText('16-18');
  await expect.poll(() => readFileSync(flowFile('issue-receipt'), 'utf8')).toMatch(/lines: \[ 16, 18 \]\n\s+hash: [0-9a-f]{12}[\s\S]*id: insert-receipt/);
});

test('external edits (agent) show up live, and code edits mark links outdated', async ({ page }) => {
  await page.goto('/#/create-project');
  await expect(page.getByTestId('node-validate')).toBeVisible();

  const f = flowFile('create-project');
  writeFileSync(f, readFileSync(f, 'utf8').replace('Validate name and expiry date', 'Validate input (by agent)'));
  await expect(page.getByTestId('node-validate')).toContainText('Validate input (by agent)');

  const code = join(FIXTURE, 'src/project/createProject.ts');
  writeFileSync(code, readFileSync(code, 'utf8').replace('name is required', 'name required'));
  await expect(page.getByTestId('tab-create-project').getByTestId('tab-outdated')).toHaveText('1');
  await expect(page.getByTestId('node-validate').getByTestId('code-badge')).toHaveAttribute('data-status', 'changed');
});

test('creating a flow and a folder in the Flows view, then moving the flow into it', async ({ page }) => {
  await page.goto('/#/issue-receipt');
  await page.getByTestId('activity-explorer').click();
  await page.getByTestId('explorer-new-flow').click();
  await page.getByTestId('tree-input').fill('Login flow');
  await page.getByTestId('tree-input').press('Enter');
  await expect(page.getByTestId('tab-login-flow')).toBeVisible();
  await expect(page).toHaveURL(/#\/login-flow$/);
  await expect(page.getByTestId('node-start')).toBeVisible();

  await page.getByTestId('explorer-new-folder').click();
  await page.getByTestId('tree-input').fill('Auth งานหลัก');
  await page.getByTestId('tree-input').press('Enter');
  const folder = page.getByTestId('tree-folder-Auth งานหลัก');
  await expect(folder).toBeVisible();

  await page.getByTestId('tree-flow-login-flow').dragTo(folder);
  await expect.poll(() => existsSync(flowFile('login-flow', 'Auth งานหลัก'))).toBe(true);
  await expect(page.getByTestId('tree-flow-login-flow')).toBeVisible();

  // Change id from the right-click menu keeps the folder and the open tab.
  page.once('dialog', (d) => d.accept('login'));
  await page.getByTestId('tree-flow-login-flow').click({ button: 'right' });
  await page.getByTestId('menu-change-id').click();
  await expect(page.getByTestId('tab-login')).toBeVisible();
  await expect.poll(() => existsSync(flowFile('login', 'Auth งานหลัก'))).toBe(true);
});

test('tabs: drag a tab to the right half of the editor to split, close it again', async ({ page }) => {
  await page.goto('/#/issue-receipt');
  await page.getByTestId('activity-explorer').click();
  await page.getByTestId('tree-flow-create-project').click();
  await expect(page.getByTestId('group-1')).toHaveCount(0);
  const editor = page.getByTestId('group-0').getByTestId('canvas');
  const box = (await editor.boundingBox())!;
  await page.getByTestId('tab-create-project').dragTo(editor, { targetPosition: { x: box.width - 30, y: box.height / 2 } });
  await expect(page.getByTestId('group-1').getByTestId('tab-create-project')).toBeVisible();
  await expect(page.getByTestId('group-0').getByTestId('tab-issue-receipt')).toBeVisible();
  await expect(page.getByTestId('group-1').getByTestId('node-insert')).toBeVisible();
  await expect(page.getByTestId('group-0').getByTestId('node-check-expired')).toBeVisible();

  // Layout survives a reload.
  await page.reload();
  await expect(page.getByTestId('group-1').getByTestId('tab-create-project')).toBeVisible();

  await page.getByTestId('group-1').getByTestId('tab-close').click();
  await expect(page.getByTestId('group-1')).toHaveCount(0);
});

test('affected table: click the row for its note and code links, then find it in all flows', async ({ page }) => {
  await page.goto('/#/create-project');
  await page.getByTestId('table-project').getByTestId('table-row').click();
  await expect(page.getByTestId('table-panel')).toBeVisible();
  await page.getByTestId('table-note').fill('INSERT project');
  await page.getByTestId('table-note').blur();
  await expect.poll(() => readFileSync(flowFile('create-project'), 'utf8')).toContain('note: INSERT project');

  await page.getByTestId('browse-code').click();
  await page.getByTestId('file-search').fill('schema');
  await expect(page.getByTestId('file-option').first()).toContainText('schema.sql');
  await page.getByTestId('file-search').press('Enter');
  await page.getByTestId('pick-line-2').click();
  await page.getByTestId('pick-line-7').click({ modifiers: ['Shift'] });
  await page.getByTestId('pick-attach').click();
  await expect(page.getByTestId('code-preview')).toContainText('src/db/schema.sql');
  await expect(page.getByTestId('ref-status')).toHaveText('ok');
  await expect.poll(() => readFileSync(flowFile('create-project'), 'utf8')).toMatch(/name: project\n\s+note: INSERT project\n\s+code:\n\s+- file: src\/db\/schema.sql\n\s+lines: \[ 2, 7 \]\n\s+hash: [0-9a-f]{12}/);

  // "Type lines later": browse a file, the path lands in the box.
  await page.getByTestId('browse-code').click();
  await page.getByTestId('file-search').fill('createProject');
  await expect(page.getByTestId('file-option').first()).toContainText('createProject.ts');
  await page.getByTestId('file-search').press('Enter');
  await page.getByTestId('pick-file-only').click();
  await expect(page.getByTestId('add-code-spec')).toHaveValue('src/project/createProject.ts:');
  await expect(page.getByTestId('add-code-spec')).toBeFocused();

  // "Find in all flows" lists the flows, and the right panel shows the table itself.
  await page.getByRole('button', { name: 'Find in all flows' }).click();
  await expect(page.getByTestId('find-view')).toBeVisible();
  await expect(page.getByTestId('find-results')).toContainText('Create project');
  await expect(page.getByTestId('find-results')).toContainText('Issue receipt');
  await expect(page.getByTestId('db-note-create-project')).toHaveValue('INSERT project');
});

test('dropping a file from the editor fills in its repo path', async ({ page }) => {
  await page.goto('/#/issue-receipt');
  await page.getByTestId('node-reject').click();
  const dt = await page.evaluateHandle((uri) => {
    const d = new DataTransfer();
    d.setData('text/uri-list', uri);
    return d;
  }, `file://${FIXTURE}/src/receipt/issueReceipt.ts`);
  await page.getByTestId('code-drop').dispatchEvent('dragover', { dataTransfer: dt });
  await page.getByTestId('code-drop').dispatchEvent('drop', { dataTransfer: dt });
  await expect(page.getByTestId('add-code-spec')).toHaveValue('src/receipt/issueReceipt.ts:');
});

test('canvas: drag a block into a group, move arrows by any part', async ({ page }) => {
  await page.goto('/#/issue-receipt');
  const b = await stableBox(page.getByTestId('node-end'));
  const group = await stableBox(page.getByTestId('node-backend'));
  await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
  await page.mouse.down();
  await page.mouse.move(group.x + 60, group.y + group.height - 30, { steps: 8 });
  await page.mouse.up();
  await expect(page.getByTestId('node-group')).toHaveValue('backend');
  await expect.poll(() => readFileSync(flowFile('issue-receipt'), 'utf8')).toMatch(/id: end\n\s+kind: end\n\s+label: Done\n\s+parent: backend/);

  // Drag an arrow without selecting it first: start → load project, pulled sideways by its middle.
  const seg = await stableBox(page.getByTestId('edge-0-segment-0'));
  const [sx, sy] = [seg.x + seg.width / 2, seg.y + seg.height / 2];
  await page.mouse.move(sx, sy);
  await page.mouse.down();
  await page.mouse.move(sx - 80, sy, { steps: 6 });
  await page.mouse.up();
  await expect(page.getByTestId('edge-panel')).toBeVisible();
  await expect.poll(() => savedLayout().edges?.['start->load-project']?.route?.at?.length).toBe(3);

  // The "yes" / "no" arrows of a decision move the same way, by their label too.
  const yes = await stableBox(page.getByTestId('edge-handle-2'));
  await page.mouse.move(yes.x + yes.width / 2, yes.y + yes.height / 2);
  await page.mouse.down();
  await page.mouse.move(yes.x + yes.width / 2 - 12, yes.y + yes.height / 2 - 12, { steps: 4 });
  await page.mouse.up();
  await expect.poll(() => savedLayout().edges?.['check-expired->reject']?.route).toBeTruthy();

  await page.getByTestId('edge-side-from').selectOption('left');
  await expect.poll(() => savedLayout().edges?.['check-expired->reject']?.from).toBe('left');
  await page.getByTestId('edge-reset').click();
  await expect.poll(() => savedLayout().edges?.['check-expired->reject']).toBeUndefined();
});

test('canvas: blocks and groups stay under the cursor, also when the mouse jumps', async ({ page }) => {
  await page.goto('/#/create-project');
  for (const id of ['node-validate', 'node-end']) {
    const b = await stableBox(page.getByTestId(id));
    await page.mouse.move(b.x + 20, b.y + 10);
    await page.mouse.down();
    await page.mouse.move(b.x + 100, b.y + 40);
    const now = (await page.getByTestId(id).boundingBox())!;
    const stored = page.waitForResponse((r) => r.request().method() === 'PUT' && r.url().includes('layout'));
    await page.mouse.up();
    await stored;
    expect(Math.abs(now.x - b.x - 80)).toBeLessThan(2);
    expect(Math.abs(now.y - b.y - 30)).toBeLessThan(2);
  }
  // A plain click selects without moving or saving anything.
  const saved = readFileSync(layoutFile('create-project'), 'utf8');
  await page.getByTestId('node-start').click();
  await expect(page.getByTestId('node-label')).toHaveValue('POST /projects');
  expect(readFileSync(layoutFile('create-project'), 'utf8')).toBe(saved);
});

test('canvas: a dragged block or group snaps so its arrow is straight', async ({ page }) => {
  await page.goto('/#/issue-receipt');
  const centre = async (id: string) => {
    const b = await stableBox(page.getByTestId(id));
    return b.x + b.width / 2;
  };
  /** Drag by its top-left part until its centre is `off` pixels from the centre of `to`; returns the offset seen before release. */
  const dragNear = async (id: string, to: string, off: number) => {
    const b = await stableBox(page.getByTestId(id));
    const target = await centre(to);
    const [x, y] = [b.x + 24, b.y + 12];
    const dx = target + off - (b.x + b.width / 2);
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + dx + 60, y, { steps: 3 });
    await page.mouse.move(x + dx, y, { steps: 3 });
    const now = (await page.getByTestId(id).boundingBox())!;
    await page.mouse.up();
    return now.x + now.width / 2 - target;
  };
  const straight = () => expect(page.locator('[data-testid^="edge-0-segment-"]')).toHaveCount(1);

  // Earlier tests shaped this arrow by hand: start from a clean picture.
  await stableBox(page.getByTestId('node-start'));
  await page.getByTestId('auto-layout').click();
  await page.waitForTimeout(300);
  // Not close enough: it stays where the mouse put it, and the arrow has a step.
  expect(Math.abs((await dragNear('node-start', 'node-load-project', 30)) - 30)).toBeLessThan(2);
  await expect(page.locator('[data-testid^="edge-0-segment-"]')).toHaveCount(3);
  // Close: the block jumps in line, and stays there after release and reload.
  expect(Math.abs(await dragNear('node-start', 'node-load-project', 10))).toBeLessThan(1);
  await straight();
  expect(Math.abs((await centre('node-start')) - (await centre('node-load-project')))).toBeLessThan(1);
  await page.reload();
  await stableBox(page.getByTestId('node-start'));
  await straight();

  // Dragging the group lines up the arrow that enters it.
  const g = await stableBox(page.getByTestId('node-backend'));
  const [x, y] = [g.x + 20, g.y + 12];
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + 50, y, { steps: 3 });
  await expect(page.locator('[data-testid^="edge-0-segment-"]')).toHaveCount(3);
  await page.mouse.move(x - 5, y, { steps: 3 });
  const [a, b] = [(await page.getByTestId('node-start').boundingBox())!, (await page.getByTestId('node-load-project').boundingBox())!];
  expect(Math.abs(a.x + a.width / 2 - b.x - b.width / 2)).toBeLessThan(1);
  await page.mouse.up();
  await straight();
});

test('canvas: a group follows the cursor while it is resized, its blocks stay put', async ({ page }) => {
  await page.goto('/#/issue-receipt');
  const group = page.getByTestId('node-backend');
  await stableBox(group);
  await group.click({ position: { x: 20, y: 12 } });
  const before = await stableBox(group);
  const child = (await page.getByTestId('node-load-project').boundingBox())!;

  // Bottom-right corner: the box is under the cursor before the button is released.
  await page.mouse.move(before.x + before.width, before.y + before.height);
  await page.mouse.down();
  await page.mouse.move(before.x + before.width + 90, before.y + before.height + 40, { steps: 5 });
  let box = (await group.boundingBox())!;
  expect(Math.abs(box.width - before.width - 90)).toBeLessThan(6);
  expect(Math.abs(box.height - before.height - 40)).toBeLessThan(6);
  await page.mouse.up();

  // Top-left corner: the group grows that way and the blocks inside don't move.
  await page.mouse.move(before.x, before.y);
  await page.mouse.down();
  await page.mouse.move(before.x - 60, before.y - 30, { steps: 5 });
  box = (await group.boundingBox())!;
  expect(Math.abs(box.x - before.x + 60)).toBeLessThan(6);
  const during = (await page.getByTestId('node-load-project').boundingBox())!;
  expect(Math.abs(during.x - child.x)).toBeLessThan(3);
  expect(Math.abs(during.y - child.y)).toBeLessThan(3);
  await page.mouse.up();
  const saved = await stableBox(group);
  await expect.poll(() => savedLayout().nodes?.backend?.width).toBeGreaterThan(0);
  await page.reload();
  const again = await stableBox(group);
  expect(again.width / again.height).toBeCloseTo(saved.width / saved.height, 1);
});

test('sticky note: many lines, no note or group fields, edited on the canvas', async ({ page }) => {
  await page.goto('/#/issue-receipt');
  await page.getByTestId('toolbar').getByText('+ note').click();
  const note = page.getByTestId('node-note-1');
  await expect(note).toBeVisible();
  await expect(page.getByTestId('node-note')).toHaveCount(0);
  await expect(page.getByTestId('node-group')).toHaveCount(0);
  await page.getByTestId('node-label').fill('Remember\nask finance about refunds');
  await page.getByTestId('node-label').blur();
  await expect(note).toContainText('ask finance');
  await expect.poll(() => readFileSync(flowFile('issue-receipt'), 'utf8')).toMatch(/kind: note\n\s+label: \|-\n\s+Remember\n\s+ask finance/);

  await note.dblclick();
  await page.getByTestId('note-editor-note-1').fill('Line 1\nLine 2\nLine 3');
  await page.getByTestId('toolbar').click({ position: { x: 2, y: 2 } });
  await expect.poll(() => readFileSync(flowFile('issue-receipt'), 'utf8')).toContain('Line 3');
});

test('hovering a block shows its note and code, with Open in editor', async ({ page }) => {
  await page.goto('/#/issue-receipt');
  const block = page.getByTestId('node-insert-receipt');
  await stableBox(block);
  await block.hover();
  const card = page.getByTestId('hover-card');
  await expect(card).toContainText('locks the receipt_book row');
  await expect(card.getByTestId('code-preview')).toContainText('issueReceipt.ts');
  // The mouse can travel into the card.
  await card.getByTestId('open-editor').hover();
  await page.waitForTimeout(400);
  await expect(card).toBeVisible();
  await page.mouse.move(5, 5);
  await expect(card).toHaveCount(0);
});

test('Find and Database: picking a table shows it on the right at once; schema edits show up live', async ({ page }) => {
  await page.goto('/#/issue-receipt');
  await page.getByTestId('activity-find').click();
  await page.getByTestId('find-table-receipt_book').click();
  const panel = page.getByTestId('db-panel');
  await expect(panel.getByTestId('db-columns')).toContainText('next_number');
  await expect(panel.getByTestId('db-note-issue-receipt')).toHaveValue(/Reads next_number/);
  await expect(panel.getByTestId('db-referenced-by')).toContainText('receipt');

  await page.getByTestId('activity-database').click();
  await expect(page.getByTestId('db-sources')).toContainText('src/db/schema.sql');
  await page.getByTestId('db-search').fill('payer');
  await expect(page.getByTestId('db-tables').getByRole('listitem')).toHaveCount(1);
  await page.getByTestId('db-search').fill('');
  await page.getByTestId('db-table-receipt').click();
  await expect(panel.getByTestId('db-columns')).toContainText('payer_name');

  const sql = join(FIXTURE, 'src/db/schema.sql');
  writeFileSync(sql, readFileSync(sql, 'utf8') + '\nCREATE TABLE refund (id SERIAL PRIMARY KEY, receipt_id INT REFERENCES receipt(id));\n');
  await page.getByTestId('db-table-refund').click();
  await expect(panel).toContainText('No flow lists this table yet');
  await page.getByTestId('db-add-to-flow').click();
  await expect.poll(() => readFileSync(flowFile('issue-receipt'), 'utf8')).toContain('- refund');
});
