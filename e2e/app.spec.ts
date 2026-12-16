import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';

const FIXTURE = join(import.meta.dirname, '.fixture');
const flowFile = (id: string) => join(FIXTURE, '.flowtrack', 'flows', `${id}.yaml`);

test('shows tabs, sidebar affects and the flow canvas', async ({ page }) => {
  await page.goto('/#/issue-receipt');
  await expect(page.getByTestId('tab-issue-receipt')).toBeVisible();
  await expect(page.getByTestId('tab-create-project')).toBeVisible();
  await expect(page.getByTestId('affected-tables')).toContainText('receipt_book');
  await expect(page.getByTestId('node-check-expired')).toContainText('Project expired?');
  await expect(page.getByTestId('node-backend')).toContainText('Backend');

  await page.getByTestId('tab-create-project').click();
  await expect(page.getByTestId('affected-flows')).toContainText('Issue receipt');
  await expect(page.getByTestId('node-insert')).toBeVisible();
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

test('creating a new flow adds a tab', async ({ page }) => {
  await page.goto('/');
  page.once('dialog', (d) => d.accept('Login flow'));
  await page.getByTestId('new-flow').click();
  await expect(page.getByTestId('tab-login-flow')).toBeVisible();
  await expect(page).toHaveURL(/#\/login-flow$/);
  await expect(page.getByTestId('node-start')).toBeVisible();
});
