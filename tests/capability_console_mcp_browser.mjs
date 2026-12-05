import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const AxeBuilder = require('@axe-core/playwright').default;
const source = readFileSync(new URL('../server/capability_console.py', import.meta.url), 'utf8');
const match = source.match(/_PAGE = r'''([\s\S]*?)'''/);
assert.ok(match, 'the canonical Capability Console page should exist');
const browser = await chromium.launch({ headless: true, executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH || undefined });
const serverId = 'mcp_server:browser-fixture';
const toolId = 'mcp:read-forecast';
const secret = 'mcp-browser-secret-never-render';
let server = null, tool = null, discoveryBody = null, approvalBody = null, executionBody = null;
const errors = [], externalRequests = [];
const response = (route, status, body) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });

try {
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const page = await context.newPage();
  page.on('pageerror', error => errors.push(error.message));
  page.on('request', request => {
    const url = new URL(request.url());
    if (url.hostname !== 'vishnu.test') externalRequests.push(url.origin);
  });
  await page.route('**/*', async route => {
    const url = new URL(route.request().url());
    if (url.origin !== 'http://vishnu.test') { externalRequests.push(url.origin); return route.abort(); }
    if (url.pathname === '/capabilities/' || url.pathname === '/capabilities')
      return route.fulfill({ status: 200, contentType: 'text/html', body: match[1] });
    if (url.pathname === '/capabilities/api/status')
      return response(route, 200, { runtime_ready: true, phases: {}, qualification_notice: 'Qualification remains separate.' });

    const path = decodeURIComponent(url.pathname).replace(/^\/(?:web|iphone)\/api/, '');
    const request = route.request();
    if (path === '/apps-tools/capabilities' && url.searchParams.get('limit') === '100')
      return response(route, 200, { capabilities: [] });
    if (path === '/apps-tools/mcp/servers' && request.method() === 'GET')
      return response(route, 200, { servers: server ? [{ ...server, connection: server.connection, tools: tool ? [{ ...tool, connection: tool.connection }] : [] }] : [] });
    if (path === '/apps-tools/mcp/servers' && request.method() === 'POST') {
      const body = request.postDataJSON();
      assert.deepEqual(body, { name: 'Forecast MCP', url: 'https://mcp.example.test/mcp' });
      server = { id: serverId, type: 'mcp_server', name: body.name, url: body.url, lifecycle: 'discovered', executable: false, connection: null };
      return response(route, 200, { server: { ...server, tools: [] } });
    }
    if (path === `/apps-tools/mcp/servers/${serverId}/discover` && request.method() === 'POST') {
      discoveryBody = request.postDataJSON();
      server.connection = { status: 'connected', auth_type: 'bearer_token' };
      tool = { id: toolId, type: 'mcp_tool', server_id: serverId, name: 'read_forecast', description: 'Read the declared forecast.',
        risk: 'read', lifecycle: 'discovered', executable: false, approved_risk: null,
        annotations: { read_only: true, destructive: false, idempotent: true },
        input_schema: { type: 'object', required: ['city'], properties: { city: { type: 'string' } } }, connection: null };
      return response(route, 200, { server_id: serverId, connected: true, tools: [{ ...tool, connection: null }] });
    }
    if (path === `/apps-tools/mcp/capabilities/${toolId}/approve` && request.method() === 'POST') {
      approvalBody = request.postDataJSON();
      if (approvalBody.reviewed !== true || approvalBody.risk !== 'read' || approvalBody.read_only_attested !== true)
        return response(route, 422, { detail: 'Owner must attest the read-only classification.' });
      tool.approved_risk = 'read';
      tool.connection = { status: 'connected', auth_type: 'bearer_token' };
      return response(route, 200, { approved: true, capability_id: toolId, connection: tool.connection });
    }
    if (path === `/apps-tools/capabilities/${toolId}/execute` && request.method() === 'POST') {
      executionBody = request.postDataJSON();
      return response(route, 200, { verified: true, result: { content: [{ type: 'text', text: 'Sunny in Oslo.' }], isError: false } });
    }
    if (path === `/apps-tools/mcp/servers/${serverId}/disconnect` && request.method() === 'POST') {
      server.connection = null;
      tool.connection = null;
      tool.approved_risk = null;
      return response(route, 200, { disconnected: true, server_id: serverId });
    }
    return response(route, 404, { detail: `Unhandled fixture route: ${path}` });
  });

  await page.goto('http://vishnu.test/capabilities/', { waitUntil: 'domcontentloaded' });
  await page.getByRole('heading', { name: 'Capability Console' }).waitFor();
  const desktopA11y = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
  assert.deepEqual(desktopA11y.violations.map(item => item.id), [], 'the MCP Console must pass desktop WCAG 2.1 A/AA');
  await page.getByLabel('Server name').fill('Forecast MCP');
  await page.getByLabel('Streamable HTTP endpoint (HTTPS)').fill('https://mcp.example.test/mcp');
  await page.getByRole('button', { name: 'Add server' }).click();
  await page.getByText('MCP server saved. Connect to discover tools.').waitFor();

  const serverCard = page.locator('.cap').filter({ hasText: 'Forecast MCP' });
  await serverCard.getByLabel('Optional MCP bearer token').fill(secret);
  await serverCard.getByRole('button', { name: 'Connect and discover tools' }).click();
  await page.getByText('MCP tools discovered.').waitFor();
  assert.deepEqual(discoveryBody, { auth_type: 'bearer_token', api_key: secret });
  assert.equal(await page.locator('body').innerText().then(text => text.includes(secret)), false, 'credentials must not be rendered in the page');
  assert.equal(await serverCard.getByLabel('Optional MCP bearer token').inputValue(), '', 'the credential field must clear after connection');

  const toolCard = page.locator('.cap.tools').filter({ hasText: 'read_forecast' });
  await toolCard.getByLabel('MCP capability risk').selectOption('read');
  await toolCard.getByRole('button', { name: 'Approve MCP tool' }).click();
  await page.getByText('Review and confirm the classification first.').waitFor();
  assert.equal(approvalBody, null, 'classification must not be submitted until the owner attests');
  await toolCard.getByText('I reviewed this tool’s input and effects and approve this risk classification.').click();
  await toolCard.getByRole('button', { name: 'Approve MCP tool' }).click();
  await page.getByText('MCP capability approved.').waitFor();
  assert.deepEqual(approvalBody, { risk: 'read', reviewed: true, read_only_attested: true });

  const refreshedTool = page.locator('.cap.tools').filter({ hasText: 'read_forecast' });
  await refreshedTool.getByLabel('Arguments (JSON)').fill(JSON.stringify({ city: 'Oslo' }));
  await refreshedTool.getByRole('button', { name: 'Execute approved MCP tool' }).click();
  await page.getByText('MCP response: {"content":[{"type":"text","text":"Sunny in Oslo."}],"isError":false}').waitFor();
  assert.deepEqual(executionBody, { parameters: { city: 'Oslo' } });

  await page.setViewportSize({ width: 390, height: 844 });
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'MCP management should fit a phone width');
  const phoneA11y = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
  assert.deepEqual(phoneA11y.violations.map(item => item.id), [], 'the MCP Console must pass phone WCAG 2.1 A/AA');
  page.once('dialog', dialog => dialog.accept());
  await page.locator('.cap').filter({ hasText: 'Forecast MCP' }).getByRole('button', { name: 'Disconnect MCP server' }).click();
  await page.getByText('MCP server disconnected.').waitFor();
  assert.equal(await page.locator('.cap.tools').filter({ hasText: 'read_forecast' }).getByRole('button', { name: 'Execute approved MCP tool' }).count(), 0,
    'a disconnected MCP tool must no longer offer execution');
  assert.deepEqual(externalRequests, []);
  assert.deepEqual(errors, []);
  console.log('Capability Console MCP browser flow passed: server setup, credential masking/clearing, owner risk attestation, read-only execution, disconnect lockout, and phone-width layout.');
} finally {
  await browser.close();
}
