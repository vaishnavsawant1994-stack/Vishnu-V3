import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const base = (process.env.PWA_PREVIEW_URL || '').replace(/\/$/, '');
if (!base) throw new Error('Set PWA_PREVIEW_URL to a fresh isolated Direct Home runtime.');
const apiPath = url => new URL(url).pathname.replace(/^\/web\/api/, '/iphone/api');

const browser = await chromium.launch({ headless: true });
try {
  const context = await browser.newContext({
    viewport: { width: 1365, height: 900 },
    serviceWorkers: 'block',
  });
  const page = await context.newPage();
  const errors = [];
  const externalRequests = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('request', request => {
    const url = new URL(request.url());
    const local = url.protocol === 'http:' && ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname);
    if (url.protocol !== 'data:' && !local) externalRequests.push(`${url.origin}${url.pathname}`);
  });
  await page.route('**/*', route => {
    const url = new URL(route.request().url());
    if (url.protocol === 'http:' && ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname)) return route.continue();
    if (url.protocol === 'data:') return route.continue();
    return route.abort();
  });

  await page.goto(`${base}/web/`, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => document.body.classList.contains('home-landing'));
  await page.waitForFunction(() => document.querySelector('#devicePill')?.textContent === 'Trusted device');
  const status = await page.evaluate(async () => {
    const response = await fetch('/iphone/api/status', { credentials: 'same-origin' });
    if (!response.ok) throw new Error(`Runtime status failed (${response.status})`);
    return response.json();
  });
  assert.equal(status.direct_home_dev, true, 'the fixture must use the explicit local Direct Home mode');
  assert.equal(status.model?.primary_provider, 'self_hosted');
  assert.equal(status.model?.provider?.private, true, 'the live preview must use the configured local provider');

  await page.goto(`${base}/iphone/our-products.html`, { waitUntil: 'networkidle' });
  await page.getByRole('heading', { name: 'Our Products' }).waitFor();
  await page.locator('#createButton').click();
  await page.locator('#productDialog[open]').waitFor();
  const suffix = Date.now();
  await page.locator('#productForm [name="name"]').fill(`Local preview acceptance ${suffix}`);
  await page.locator('#productForm [name="description"]').fill('Disposable product used to qualify the local component preview.');
  const createResponse = page.waitForResponse(response =>
    response.request().method() === 'POST' && apiPath(response.url()) === '/iphone/api/products');
  await page.locator('#productForm button[type="submit"]').click();
  const created = await createResponse;
  assert.equal(created.status(), 201, `product creation failed (${created.status()})`);
  const product = (await created.json()).product;
  assert.ok(product?.id, 'the canonical Product authority should return a stable ID');
  const card = page.locator(`.product-card[data-product-id="${product.id}"]`);
  await card.waitFor();
  await card.locator('[data-action="open"]').click();
  await page.locator('#detailDialog[open]').waitFor();

  await page.locator('#detailTabs [data-tab="ai"]').click();
  await page.locator('#aiMode').selectOption('local');
  await page.locator('#aiEndpointRef').fill('runtime://local/default');
  await page.locator('#aiLocalModel').fill('auto');
  const policyResponse = page.waitForResponse(response =>
    response.request().method() === 'PUT' && apiPath(response.url()) === `/iphone/api/products/${product.id}/ai-policy`);
  const policyReadback = page.waitForResponse(response =>
    response.request().method() === 'GET' && apiPath(response.url()) === `/iphone/api/products/${product.id}`);
  await page.locator('#saveAI').click();
  assert.equal((await policyResponse).status(), 200, 'the visible Local AI policy should save to the canonical authority');
  await policyReadback;

  await page.locator('#detailTabs [data-tab="components"]').click();
  const declaration = page.locator('#detailBody details').filter({ hasText: 'Add a custom component declaration' });
  const declarationSummary = declaration.locator('summary');
  if (!await declaration.evaluate(element => element.open)) await declarationSummary.click();
  await declaration.locator('#componentName').waitFor({ state: 'visible' });
  await page.locator('#componentType').fill('agent');
  await page.locator('#componentName').fill('Local research drafter');
  await page.locator('#componentInstructions').fill('Summarize the supplied notes in two concise sentences. Do not claim to perform actions.');
  const componentResponse = page.waitForResponse(response =>
    response.request().method() === 'POST' && apiPath(response.url()) === `/iphone/api/products/${product.id}/components`);
  await page.locator('#addComponent').click();
  assert.equal((await componentResponse).status(), 201, 'the visible declaration should save before it can be previewed');
  const prompt = page.locator('[data-preview-prompt]').first();
  await prompt.waitFor();
  await prompt.fill('Notes: Acme opened a second local office. The team hired three support specialists.');

  const previewResponsePromise = page.waitForResponse(response =>
    response.request().method() === 'POST' && apiPath(response.url()) === `/iphone/api/products/${product.id}/runtime-preview`,
  { timeout: 180000 });
  await page.locator('[data-preview-component]').click();
  const previewResponse = await previewResponsePromise;
  const preview = await previewResponse.json();
  assert.equal(previewResponse.status(), 200, `local model preview failed: ${JSON.stringify(preview)}`);
  assert.equal(preview.provider, 'local');
  assert.ok(preview.model, 'the response should identify the selected local model');
  assert.ok(preview.preview?.trim(), 'the actual local model should return a nonempty draft');
  assert.equal(preview.saved, false, 'preview content must remain an unsaved draft');
  assert.equal(preview.authority, 'none', 'preview must not receive action authority');
  const renderedPreview = await page.locator('[data-preview-result]').textContent();
  assert.ok(renderedPreview.includes(preview.preview.trim()), 'the actual local-model response should render in the visible preview');

  const readback = await page.evaluate(async id => {
    const response = await fetch(`/iphone/api/products/${encodeURIComponent(id)}`, { credentials: 'same-origin', cache: 'no-store' });
    if (!response.ok) throw new Error(`Product readback failed (${response.status})`);
    return response.json();
  }, product.id);
  assert.ok(readback.components.some(component => component.id === preview.component_id), 'the canonical declaration should persist');
  assert.ok(readback.components.every(component => !Object.hasOwn(component, 'preview')), 'model draft output must not be persisted in component records');
  assert.deepEqual(errors, [], 'the real Product preview journey should complete without browser errors');
  assert.deepEqual(externalRequests, [], 'the Product preview journey must not contact an external provider');
  console.log(`Direct Home Product component preview passed with the configured private local model (${preview.model}); the visible draft returned successfully, remained unpersisted, and made no external browser requests.`);
} finally {
  await browser.close();
}
