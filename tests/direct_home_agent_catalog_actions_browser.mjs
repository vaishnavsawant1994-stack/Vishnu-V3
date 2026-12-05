import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const base = (process.env.PWA_PREVIEW_URL || 'http://127.0.0.1:8779').replace(/\/$/, '');
const browser = await chromium.launch({ headless: true, executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH || undefined });
try {
  const context = await browser.newContext({ viewport: { width: 1365, height: 900 } });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(`${base}/web/`, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => document.body.classList.contains('home-landing'));
  await page.waitForFunction(() => document.querySelector('#devicePill')?.textContent === 'Trusted device', { timeout: 20000 });
  await page.evaluate(() => window.openModule('labs-directory'));
  await page.getByRole('button', { name: 'Open Agents' }).click();
  await page.waitForURL(/\/web\/agents\.html$/);
  await page.getByRole('heading', { name: 'Agents' }).waitFor();

  await page.getByRole('button', { name: /Agent Marketplace/ }).click();
  assert.equal(await page.locator('#catalogTabs [data-filter="templates"]').getAttribute('class').then(value => value.includes('active')), true,
    'Agent Marketplace should switch to the available-template catalog');
  await page.locator('#catalogTabs [data-filter="all"]').click();

  const stamp = Date.now();
  const createdName = `Browser Created Agent ${stamp}`;
  await page.getByRole('button', { name: /Create Agent/ }).click();
  const createDialog = page.locator('#createAgentDialog');
  await createDialog.getByRole('heading', { name: 'Create Custom Agent' }).waitFor();
  await createDialog.locator('[name="name"]').fill(createdName);
  await createDialog.locator('[name="role"]').fill('browser_test');
  await createDialog.locator('[name="description"]').fill('Isolated test candidate');
  await createDialog.locator('[name="instructions"]').fill('Do not run work until selected and governed.');
  await createDialog.locator('[name="capabilities"]').fill('review, testing');
  await createDialog.locator('[name="tools"]').fill('files');
  let customAgentWrites = 0;
  page.on('request', request => {
    if (request.method() === 'POST' && new URL(request.url()).pathname.endsWith('/api/agents')) customAgentWrites++;
  });
  await createDialog.locator('[name="role"]').fill('   ');
  const invalidRolePromise = page.waitForResponse(response => response.request().method() === 'POST' && new URL(response.url()).pathname.endsWith('/api/agents'));
  await createDialog.getByRole('button', { name: 'Create Candidate' }).click();
  const invalidRoleResponse = await invalidRolePromise;
  assert.equal(invalidRoleResponse.status(), 400, 'a whitespace-only role should be rejected by canonical Agent validation');
  assert.match(String((await invalidRoleResponse.json()).detail), /agent role/i);
  await page.waitForFunction(() => document.querySelector('#toast')?.textContent.includes('agent role'));
  assert.equal(await page.locator('#toast').getAttribute('role'), 'alert', 'invalid Agent roles should be announced as errors');
  assert.equal(customAgentWrites, 1, 'the invalid form should reach the canonical API once');
  assert.equal(await page.evaluate(async name => {
    const response = await fetch('/iphone/api/agents', { credentials: 'same-origin' });
    const data = await response.json();
    const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 90);
    return (data.agents || []).filter(item => item.slug === slug).length;
  }, createdName), 0, 'a rejected custom Agent should not appear in the catalog');
  await createDialog.locator('[name="role"]').fill('browser_test');
  const createPromise = page.waitForResponse(response => response.request().method() === 'POST' && new URL(response.url()).pathname.endsWith('/api/agents'));
  await createDialog.getByRole('button', { name: 'Create Candidate' }).click();
  const createResponse = await createPromise;
  assert.equal(createResponse.status(), 201, 'creating a custom Agent should use the trusted Agent authority');
  const created = await createResponse.json();
  assert.equal(created.version.state, 'candidate', 'new Agent version must remain unpromoted');
  assert.equal(created.version.model_policy.authority, false, 'new Agent must not get execution authority');
  assert.equal(customAgentWrites, 2, 'only the rejected attempt and subsequent valid create should reach the API');
  await page.getByRole('heading', { name: createdName }).waitFor();
  await page.locator('[data-detail-tab="overview"].active').waitFor();

  const importedName = `Browser Imported Agent ${stamp}`;
  const chooser = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: /Import Agent/ }).click();
  const fileChooser = await chooser;
  const importPromise = page.waitForResponse(response => response.request().method() === 'POST' && new URL(response.url()).pathname.endsWith('/api/agents'));
  await fileChooser.setFiles({
    name: 'vishnu-agent.json', mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify({ name: importedName, role: 'research', description: 'Imported from a reviewed JSON definition', instructions: 'Use only owner-approved Project context.', capabilities: ['research'], tools: ['knowledge_read'], model_policy: { routing: 'auto', authority: true, execution_authority: true, tool_authority: true, completion_authority: true } })),
  });
  const importResponse = await importPromise;
  assert.equal(importResponse.status(), 201, 'valid Agent JSON should be imported through the same trusted creation authority');
  const imported = await importResponse.json();
  assert.equal(imported.template.name, importedName);
  assert.equal(imported.version.state, 'candidate', 'imported Agent must remain an unpromoted candidate');
  assert.equal(imported.version.model_policy.authority, false, 'import must not grant execution authority');
  assert.equal(imported.version.model_policy.execution_authority, false, 'an imported execution-authority flag must be forced off');
  assert.equal(imported.version.model_policy.tool_authority, false, 'an imported tool-authority flag must be forced off');
  assert.equal(imported.version.model_policy.completion_authority, false, 'an imported completion-authority flag must be forced off');
  await page.getByRole('heading', { name: importedName }).waitFor();
  await page.waitForFunction(() => document.querySelector('#toast')?.textContent === 'Agent imported as governed candidate');
  assert.equal(await page.locator('#toast').getAttribute('role'), 'status', 'successful Agent actions should use status semantics');
  assert.equal(await page.locator('#toast').getAttribute('aria-live'), 'polite', 'successful Agent actions should not interrupt current speech');
  let importWrites = 0;
  page.on('request', request => {
    if (request.method() === 'POST' && new URL(request.url()).pathname.endsWith('/api/agents')) importWrites++;
  });
  const malformedChooserPromise = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: /Import Agent/ }).click();
  const malformedChooser = await malformedChooserPromise;
  await malformedChooser.setFiles({ name: 'broken-agent.json', mimeType: 'application/json', buffer: Buffer.from('{ invalid json') });
  await page.waitForFunction(() => document.querySelector('#toast')?.textContent.startsWith('Import failed:'));
  assert.equal(importWrites, 0, 'malformed JSON must fail visibly before any Agent API write');
  assert.match(await page.locator('#toast').textContent(), /^Import failed:/, 'malformed JSON should produce a visible import error');
  assert.equal(await page.locator('#toast').getAttribute('role'), 'alert', 'malformed import errors should be announced assertively');
  assert.equal(await page.locator('#toast').getAttribute('aria-live'), 'assertive', 'malformed import errors should not wait behind routine status announcements');

  for (const [name, value, expected] of [
    ['empty-agent.json', {}, /Agent name is required/i],
    ['array-agent.json', [], /must contain an object/i],
    ['bad-capabilities.json', { name: 'Invalid Capabilities Agent', role: 'research', capabilities: 'research' }, /Capabilities must be a list/i],
    ['bad-model-policy.json', { name: 'Invalid Policy Agent', role: 'research', model_policy: 'unrestricted' }, /Model policy must be an object/i],
  ]) {
    const chooserPromise = page.waitForEvent('filechooser');
    await page.getByRole('button', { name: /Import Agent/ }).click();
    const chooser = await chooserPromise;
    await chooser.setFiles({ name, mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(value)) });
    await page.waitForFunction(() => document.querySelector('#toast')?.textContent.startsWith('Import failed:'));
    assert.match(await page.locator('#toast').textContent(), expected, `${name} should be rejected with a field-specific explanation`);
    assert.equal(importWrites, 0, `${name} must be rejected before any Agent API write`);
  }

  const duplicateChooserPromise = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: /Import Agent/ }).click();
  const duplicateChooser = await duplicateChooserPromise;
  const duplicateResponsePromise = page.waitForResponse(response => response.request().method() === 'POST' && new URL(response.url()).pathname.endsWith('/api/agents'));
  await duplicateChooser.setFiles({
    name: 'duplicate-agent.json', mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify({ name: importedName, role: 'research', description: 'Duplicate import must be rejected', instructions: 'No authority.', capabilities: ['research'], tools: [] })),
  });
  const duplicateResponse = await duplicateResponsePromise;
  assert.equal(duplicateResponse.status(), 400, 'duplicate normalized Agent names should be rejected by canonical validation');
  const duplicateBody = await duplicateResponse.json();
  assert.match(String(duplicateBody.detail), /already exists/i, 'the API should explain the duplicate-name failure');
  await page.waitForFunction(() => document.querySelector('#toast')?.textContent.includes('already exists'));
  assert.ok(await page.locator('#toast').evaluate(element => element.classList.contains('error')), 'the duplicate failure should be announced as an error');
  assert.equal(await page.locator('#toast').getAttribute('role'), 'alert', 'API import errors should retain alert semantics');
  assert.equal(await page.locator('#toast').getAttribute('aria-live'), 'assertive', 'API import errors should use assertive live announcements');
  assert.equal(importWrites, 1, 'only the duplicate attempt should reach the canonical API; malformed/invalid imports should not');
  const catalogAfterFailures = await page.evaluate(async slug => {
    const response = await fetch('/iphone/api/agents', { credentials: 'same-origin' });
    const data = await response.json();
    return (data.agents || []).filter(item => item.slug === slug).length;
  }, imported.template.slug);
  assert.equal(catalogAfterFailures, 1, 'failed import attempts must not create a second catalog entry');
  assert.deepEqual(errors, [], 'Agent create/import success and failure actions should not raise browser errors');
  console.log('Direct Home Agents catalog actions passed: marketplace filtering, whitespace-role rejection without persistence, custom candidate creation, valid schema import with authority flags stripped, malformed/schema-invalid import rejection without a write, and duplicate-name rejection without a duplicate catalog entry.');
  await context.close();
} finally {
  await browser.close();
}
