import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test, type Locator } from '@playwright/test';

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

test('affected table: note and code links via Browse, click name to find flows', async ({ page }) => {
  await page.goto('/#/create-project');
  await page.getByTestId('table-project').getByTestId('edit-table').click();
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

  // Clicking a table name opens the Find view on that table.
  await page.getByTestId('table-project').getByRole('button', { name: 'project', exact: true }).click();
  await expect(page.getByTestId('find-view')).toBeVisible();
  await expect(page.getByTestId('find-results')).toContainText('Create project');
  await expect(page.getByTestId('find-results')).toContainText('Issue receipt');
  await expect(page.getByTestId('find-results')).toContainText('INSERT project');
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

test('canvas: drag a block into a group, bend an arrow', async ({ page }) => {
  await page.goto('/#/issue-receipt');
  const b = await stableBox(page.getByTestId('node-end'));
  const group = await stableBox(page.getByTestId('node-backend'));
  await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
  await page.mouse.down();
  await page.mouse.move(group.x + 60, group.y + group.height - 30, { steps: 8 });
  await page.mouse.up();
  await expect(page.getByTestId('node-group')).toHaveValue('backend');
  await expect.poll(() => readFileSync(flowFile('issue-receipt'), 'utf8')).toMatch(/id: end\n\s+kind: end\n\s+label: Done\n\s+parent: backend/);

  // Select the "yes" arrow, then drag its label (the arrow's middle) sideways.
  const yes = page.getByTestId('edge-handle-2');
  await yes.click();
  await expect(page.getByTestId('edge-panel')).toBeVisible();
  const h = await stableBox(yes);
  await page.mouse.move(h.x + h.width / 2, h.y + h.height / 2);
  await page.mouse.down();
  await page.mouse.move(h.x + h.width / 2 - 80, h.y + h.height / 2, { steps: 6 });
  await page.mouse.up();
  await expect.poll(() => (existsSync(layoutFile('issue-receipt')) ? readFileSync(layoutFile('issue-receipt'), 'utf8') : '')).toMatch(/"check-expired->reject": \{\s+"dx": -\d+/);

  await page.getByTestId('edge-side-from').selectOption('left');
  await expect.poll(() => readFileSync(layoutFile('issue-receipt'), 'utf8')).toContain('"from": "left"');
  await page.getByTestId('edge-reset').click();
  await expect.poll(() => readFileSync(layoutFile('issue-receipt'), 'utf8')).not.toContain('check-expired->reject');
});
