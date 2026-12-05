import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const base = (process.env.PWA_PREVIEW_URL || 'http://127.0.0.1:8784').replace(/\/$/, '');
const dataDir = process.env.DIRECT_HOME_TEST_DATA_DIR;
const python = process.env.PYTHON_EXECUTABLE_PATH || '.venv\\Scripts\\python.exe';
assert.ok(dataDir, 'Set DIRECT_HOME_TEST_DATA_DIR to the isolated Direct Home data directory');
const packageId = `skill_package_browser_${Date.now()}`;
const seedCode = [
  'import sys',
  'from pathlib import Path',
  'from intelligence_lab.memory import LabMemory',
  'from intelligence_lab.skills import GovernedSkillLab, SkillBlueprint, SkillPackage, SkillStep',
  'memory=LabMemory(Path(sys.argv[1]) / "intelligence-lab" / "lab.sqlite3")',
  `blueprint=SkillBlueprint(name="Browser test skill",description="Fixture for version assignment verification.",input_schema={},steps=(SkillStep(action="read_status",parameters={},rationale="Inspect authorized current status.",risk="low"),),id="blueprint_browser_test")`,
  'evidence=("fixture:simulation-only",)',
  'package=SkillPackage(blueprint=blueprint,evidence=evidence,package_hash=GovernedSkillLab._hash(blueprint,evidence),status="verified",raw_code_present=False,id=sys.argv[2])',
  'memory.put(package.id,"skill_package",package.public_dict())',
  'memory.close()',
].join(';');
const seeded = spawnSync(python, ['-c', seedCode, dataDir, packageId], { encoding: 'utf8' });
assert.equal(seeded.status, 0, `Could not seed isolated verified package fixture: ${seeded.stderr || seeded.error || ''}`);
const browser = await chromium.launch({ headless: true, ...(process.env.PLAYWRIGHT_EXECUTABLE_PATH ? { executablePath: process.env.PLAYWRIGHT_EXECUTABLE_PATH } : {}) });

try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
  const errors = [];
  const labResponses = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('response', response => { if (response.url().includes('/api/owner/intelligence-lab/skills')) labResponses.push(response.status()); });
  await page.goto(`${base}/web/`, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => document.body.classList.contains('home-landing'));
  await page.waitForFunction(() => document.querySelector('#devicePill')?.textContent === 'Trusted device');
  await page.goto(`${base}/web/agents.html`, { waitUntil: 'domcontentloaded' });
  await page.getByRole('heading', { name: 'Agents' }).waitFor();
  let skillsCatalogFailures = 2;
  await page.route('**/api/owner/intelligence-lab/skills', async route => {
    if (route.request().method() === 'GET' && skillsCatalogFailures > 0) {
      skillsCatalogFailures--;
      await route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ detail: 'Temporary Skills Lab catalog outage.' }) });
      return;
    }
    await route.continue();
  });
  const agentCard = page.locator('.aw-agent-card').filter({ hasText: 'Coding Agent' }).first();
  if (!(await agentCard.getAttribute('class')).split(/\s+/).includes('active')) await agentCard.click();
  const agentId = await agentCard.getAttribute('data-agent-id');
  const skillsLoad = page.waitForResponse(response => response.url().includes('/api/owner/intelligence-lab/skills') && response.status() === 503);
  await page.locator('[data-detail-tab="skills"]').click();
  await skillsLoad;
  await page.locator('#assignedSkillPackages [role="alert"] button[data-retry-skill-packages]').waitFor();
  await page.getByRole('button', { name: 'Assign in candidate version' }).click();
  await page.waitForFunction(() => document.querySelector('#toast')?.getAttribute('role') === 'alert' && document.querySelector('#toast')?.textContent.includes('Skills Lab packages could not be loaded'));
  assert.equal(await page.locator('#versionDialog').evaluate(dialog => dialog.open), false, 'catalog failure must not open a misleading empty package picker');
  const retrySkillsLoad = page.waitForResponse(response => response.url().includes('/api/owner/intelligence-lab/skills') && response.status() === 200);
  await page.locator('[data-retry-skill-packages]').click();
  await retrySkillsLoad;
  await page.locator('#assignedSkillPackages [role="alert"] button[data-retry-skill-packages]').waitFor({ state: 'detached' });
  assert.ok(labResponses.includes(200), `Skills Lab package catalog should load after retry; status=${JSON.stringify(labResponses)}`);
  await page.getByRole('button', { name: 'Assign in candidate version' }).click();
  const dialog = page.locator('#versionDialog');
  await dialog.getByRole('heading', { name: 'Create Agent Version' }).waitFor();
  await dialog.locator('input[name="version"]').fill(`skill-link-${Date.now()}`);
  const packageSelect = dialog.locator('select[name="skill_package_ids"]');
  await packageSelect.selectOption(packageId);
  const responsePromise = page.waitForResponse(response => response.request().method() === 'POST' && new URL(response.url()).pathname.includes('/api/agents/') && new URL(response.url()).pathname.endsWith('/versions'));
  let candidateCreateRequests = 0;
  const candidateRoute = `**/api/agents/${agentId}/versions`;
  page.on('request', request => { if (request.method() === 'POST' && new URL(request.url()).pathname.endsWith(`/api/agents/${agentId}/versions`)) candidateCreateRequests++; });
  await page.route(candidateRoute, async route => { if (route.request().method() === 'POST') await new Promise(resolve => setTimeout(resolve, 500)); await route.continue(); });
  await dialog.getByRole('button', { name: 'Create Candidate' }).click();
  await dialog.locator('#versionForm').evaluate(form => form.dispatchEvent(new SubmitEvent('submit', { bubbles: true, cancelable: true, submitter: form.querySelector('[type="submit"]') })));
  const response = await responsePromise;
  await page.unroute(candidateRoute);
  assert.equal(candidateCreateRequests, 1, 'a repeated candidate submit while the first request is pending must create only one version');
  const version = await response.json();
  assert.equal(response.status(), 201, `candidate with a verified package should be accepted: ${JSON.stringify(version)}`);
  assert.ok(version.skill_package_ids.includes(packageId), 'the candidate must persist the chosen skill package ID');
  assert.equal(version.state, 'candidate', 'package assignment must not promote the new version');
  const candidateSkillsLoad = page.waitForResponse(response => response.url().includes('/api/owner/intelligence-lab/skills'));
  await page.locator('[data-detail-tab="skills"]').click();
  await candidateSkillsLoad;
  await page.getByText(new RegExp(`v${version.version} · candidate`)).waitFor();
  const assigned = await page.locator('#assignedSkillPackages').innerText();
  assert.match(assigned, /Browser test skill/, `candidate assignment should appear in Skills tab: ${assigned}; response=${JSON.stringify(version)}`);
  await page.goto(`${base}/web/`, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => document.body.classList.contains('home-landing'));
  await page.evaluate(() => window.openModule('labs-directory'));
  await page.locator('[data-skills-lab-entry] button').click();
  await page.getByRole('heading', { name: 'Skills Lab', exact: true }).waitFor();
  const simulate = page.locator(`[data-sl-run="${packageId}"]`);
  await simulate.waitFor();
  const simulationResponse = page.waitForResponse(response => response.request().method() === 'POST' && response.url().includes(`/skills/${packageId}/simulate`));
  await simulate.click();
  const simulation = await (await simulationResponse).json();
  assert.equal(simulation.executed, false, 'Skills Lab browser simulation must never execute real actions');
  assert.ok(simulation.steps.length > 0);
  await page.getByText('Simulation complete · no actions executed').waitFor();
  assert.deepEqual(errors, [], 'Agent package assignment should not cause uncaught browser errors');
  console.log('Direct Home Agent skill flow passed: a verified code-free package is pinned to an unpromoted candidate and can be tried in simulation without executing actions.');
} finally {
  await browser.close();
}
