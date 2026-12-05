import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFile } from 'node:fs/promises';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const base = (process.env.PWA_PREVIEW_URL || 'http://127.0.0.1:8771').replace(/\/$/, '');
assert.match(base, /^http:\/\/(?:127\.0\.0\.1|localhost|\[::1\])(?::\d+)?$/, 'Visualize qualification must use loopback only');
const browser = await chromium.launch({ headless: true, ...(process.env.PLAYWRIGHT_EXECUTABLE_PATH ? { executablePath: process.env.PLAYWRIGHT_EXECUTABLE_PATH } : {}) });

async function applyEdit(page, visualId, instruction) {
  await page.locator('#vzMore').click();
  await page.locator('[data-vza-menu-entry]').click();
  await page.locator('[data-vza-action="edit"]').click();
  await page.locator('[data-vza-edit-form] textarea').fill(instruction);
  const responsePromise = page.waitForResponse(response =>
    new URL(response.url()).pathname.endsWith(`/visualizations/${visualId}/edit`) && response.request().method() === 'POST', { timeout: 10000 });
  await page.getByRole('button', { name: 'Apply edit' }).click();
  const response = await responsePromise;
  assert.equal(response.status(), 200, `${instruction} should be accepted by the canonical edit API`);
  const result = await response.json();
  await page.locator('#vzViewer').waitFor();
  assert.equal(result.receipt?.operations?.length, 1, `${instruction} should report exactly one edit operation`);
  return result;
}

try {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, serviceWorkers: 'block' });
  const page = await context.newPage();
  const errors = [], external = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', message => { if (message.type() === 'error') errors.push(message.text()); });
  page.on('request', request => { if (!new URL(request.url()).hostname.match(/^(127\.0\.0\.1|localhost|\[::1\])$/)) external.push(request.url()); });
  await page.route('**/*', route => ['127.0.0.1', 'localhost', '[::1]'].includes(new URL(route.request().url()).hostname) ? route.continue() : route.abort());
  await page.goto(`${base}/web/`, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => document.querySelector('#devicePill')?.textContent === 'Trusted device', { timeout: 30000 });
  await page.evaluate(() => window.openModule('labs-directory'));
  await page.locator('[data-lab-module="visualize"]').click();
  await page.locator('#visualizeWorkspace:not(.vz-hidden)').waitFor();
  await page.locator('[data-vz-source="files"]').click();
  const sourceName = `direct-home-${Date.now()}.md`;
  await page.locator('#vzFileInput').setInputFiles({
    name: sourceName,
    mimeType: 'text/markdown',
    buffer: Buffer.from('# Source Map\nOwner supplied path: browser -> Vishnu -> saved visual.\n', 'utf8'),
  });
  await page.locator('#vzFileForm button[type="submit"]').click();
  await page.locator('#vzViewer').waitFor();
  const sourceVisual = await page.evaluate(async source => {
    const rows = (await (await fetch('/iphone/api/visualizations')).json()).visualizations;
    return rows.find(item => item.source_kind === 'files' && item.source_ref === source) || null;
  }, sourceName);
  assert.ok(sourceVisual, 'The visible file source flow must create a canonical file-backed visualization');
  assert.match(sourceVisual.description, /Owner supplied path: browser -> Vishnu -> saved visual/);
  await page.locator('#vzViewerBack').click();
  await page.locator('#visualizeWorkspace:not(.vz-hidden)').waitFor();
  await page.locator('[data-vz-source="description"]').click();
  const title = `MVP flow ${Date.now()}`;
  await page.locator('#vzDescription').fill(`${title}: Browser -> API -> Database.`);
  await page.locator('#vzDescribeForm button[type="submit"]').click();
  await page.locator('#vzViewer').waitFor();
  await page.locator('#vzViewer .vz-viewer-title strong').getByText(title, { exact: true }).waitFor();
  const visuals = await page.evaluate(async () => (await (await fetch('/iphone/api/visualizations')).json()).visualizations);
  const visualId = visuals.find(item => item.title === title)?.id;
  assert.ok(visualId, 'New visual should be present in canonical owner storage');

  const moreGeometry = await page.locator('#vzMore').evaluate(button => { const rect = button.getBoundingClientRect(); return { left: rect.left, right: rect.right, viewport: innerWidth }; });
  assert.ok(moreGeometry.left >= 0 && moreGeometry.right <= moreGeometry.viewport + 2, `More actions must stay reachable on the phone: ${JSON.stringify(moreGeometry)}`);

  const highlighted = await applyEdit(page, visualId, 'Highlight API');
  const editToast = await page.locator('#vzToast').innerText();
  assert.match(editToast, /1 visual edit operation\(s\) applied\./, `Visual edit should report success. Toast: ${editToast}; errors: ${errors.join(' | ')}`);
  assert.equal(highlighted.receipt.operations[0].op, 'highlight');
  await page.locator('#vzCanvas .vv-authored-highlight').waitFor();
  const editedVisuals = await page.evaluate(async () => (await (await fetch('/iphone/api/visualizations')).json()).visualizations);
  assert.ok(editedVisuals.find(item => item.id === visualId)?.svg.includes('vv-authored-highlight'), 'Edit must persist into the canonical visual');

  const beforeMove = highlighted.visualization.graph.nodes.find(node => node.label === 'API');
  const moved = await applyEdit(page, visualId, 'Move API right 180');
  assert.equal(moved.receipt.operations[0].op, 'move');
  const afterMove = moved.visualization.graph.nodes.find(node => node.label === 'API');
  assert.equal(afterMove.x, beforeMove.x + 180, 'Move edits must persist the requested coordinate change');

  const renamed = await applyEdit(page, visualId, 'Rename API to Request Gateway');
  assert.equal(renamed.receipt.operations[0].op, 'rename');
  assert.ok(renamed.visualization.graph.nodes.some(node => node.label === 'Request Gateway'), 'Rename edits must persist the new label');

  const grouped = await applyEdit(page, visualId, 'Group Browser and Request Gateway as Web Layer');
  assert.equal(grouped.receipt.operations[0].op, 'group');
  assert.ok(grouped.visualization.graph.nodes.some(node => node.label === 'Web Layer'), 'Group edits must add an owner-defined visual group');

  const focused = await applyEdit(page, visualId, 'Show only Browser and Request Gateway');
  assert.equal(focused.receipt.operations[0].op, 'preferred_focus');
  assert.equal(focused.visualization.graph.metadata.preferred_focus.length, 2, 'Show only must persist the selected canonical node IDs');

  const simplified = await applyEdit(page, visualId, 'Simplify');
  assert.equal(simplified.receipt.operations[0].op, 'presentation_filter');
  assert.equal(simplified.visualization.graph.metadata.presentation_filter.preserve_canonical_graph, true);

  const unhighlighted = await applyEdit(page, visualId, 'Unhighlight Request Gateway');
  assert.equal(unhighlighted.receipt.operations[0].op, 'highlight');
  assert.equal(unhighlighted.visualization.graph.nodes.find(node => node.label === 'Request Gateway').metadata.highlight, false);

  const relaid = await applyEdit(page, visualId, 'Reset layout');
  assert.equal(relaid.receipt.operations[0].op, 'reset_layout');
  assert.equal(relaid.visualization.graph.metadata.preferred_focus, undefined, 'Reset layout must clear the old preferred-focus edit');

  await page.locator('#vzMore').click();
  await page.locator('[data-vza-menu-entry]').click();
  await page.locator('[data-vza-action="present"]').click();
  await page.locator('.vza-presentation').waitFor();
  assert.match(await page.locator('[data-vza-count]').innerText(), /^1 \/ \d+$/);
  await page.locator('.vza-overlay [data-vza-close]').click();

  await page.locator('#vzMore').click();
  await page.locator('[data-vza-menu-entry]').click();
  await page.locator('[data-vza-action="3d"]').click();
  await page.locator('.vza-scene3d').waitFor();
  assert.match(await page.locator('.vza-scene3d footer').innerText(), /canonical IDs · projection only/i);
  await page.locator('.vza-overlay [data-vza-close]').click();

  for (const format of ['html', 'svg', 'png', 'webp', 'pdf', 'json']) {
    await page.locator('#vzMore').click();
    await page.locator('[data-vza-menu-entry]').click();
    await page.locator('[data-vza-action="export"]').click();
    const downloadEvent = page.waitForEvent('download');
    await page.locator(`[data-vza-export="${format}"]`).click();
    const downloaded = await downloadEvent;
    assert.match(downloaded.suggestedFilename(), new RegExp(`\\.${format}$`, 'i'), `${format} export needs the correct filename`);
    const artifact = await readFile(await downloaded.path());
    assert.ok(artifact.length > 24, `${format} export must contain a non-empty artifact`);
    if (format === 'html') assert.match(artifact.toString('utf8').toLowerCase(), /<!doctype html/);
    if (format === 'svg') assert.match(artifact.toString('utf8'), /<svg[\s>]/);
    if (format === 'png') assert.deepEqual([...artifact.subarray(0, 8)], [137, 80, 78, 71, 13, 10, 26, 10]);
    if (format === 'webp') assert.equal(artifact.toString('ascii', 8, 12), 'WEBP');
    if (format === 'pdf') assert.equal(artifact.toString('ascii', 0, 5), '%PDF-');
    if (format === 'json') {
      const exported = JSON.parse(artifact.toString('utf8'));
      assert.equal(exported.title, title);
      assert.ok(Array.isArray(exported.nodes) && exported.nodes.length >= 2, 'JSON export should contain the canonical graph');
    }
  }

  await page.locator('#vzMore').click();
  await page.locator('[data-vza-menu-entry]').click();
  await page.locator('[data-vza-action="delete"]').click();
  await page.getByRole('heading', { name: 'Delete saved visual' }).waitFor();
  assert.match(await page.locator('.vza-delete-actions').innerText(), /Cancel[\s\S]*Delete visual/);
  assert.match(await page.locator('.vza-form').innerText(), new RegExp(title.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
  await page.getByRole('button', { name: 'Cancel' }).click();
  await page.locator('.vza-overlay').waitFor({ state: 'detached' });
  await page.locator('#vzViewer').waitFor();
  const retained = await page.evaluate(async () => (await (await fetch('/iphone/api/visualizations')).json()).visualizations);
  assert.ok(retained.some(item => item.id === visualId), 'Cancel must preserve the saved visual');

  await page.locator('#vzMore').click();
  await page.locator('[data-vza-menu-entry]').click();
  await page.locator('[data-vza-action="delete"]').click();
  await page.getByRole('button', { name: 'Delete visual' }).click();
  await page.getByText('Visual deleted.', { exact: true }).waitFor();
  await page.locator('#vzViewer').waitFor({ state: 'detached' });
  await page.locator('#visualizeWorkspace:not(.vz-hidden)').waitFor();
  assert.equal(await page.locator(`#vzRecentGrid [data-vz-open="${visualId}"]`).count(), 0, 'Deleted visual must leave the recent list');
  const list = await page.evaluate(async () => (await (await fetch('/iphone/api/visualizations')).json()).visualizations);
  assert.equal(list.some(item => item.id === visualId), false, 'Deleted visual must be absent from canonical storage');
  assert.deepEqual(errors, [], errors.join(' | '));
  assert.deepEqual(external, [], `Visualize must not contact external services: ${JSON.stringify(external)}`);
  await context.close();
  console.log('Direct Home Visualize phone workflow passed: Markdown file-source map, description create, highlight/move/rename/group/focus/simplify/unhighlight/reset edits, presentation, 3D projection, HTML/SVG/PNG/WebP/PDF/JSON exports, cancel, delete, persisted removal, no public traffic.');
} finally {
  await browser.close();
}
