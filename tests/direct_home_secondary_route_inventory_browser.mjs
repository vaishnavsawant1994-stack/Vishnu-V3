import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { writeFile } from 'node:fs/promises';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const base = (process.env.PWA_PREVIEW_URL || 'http://127.0.0.1:8771').replace(/\/$/, '');
const output = process.env.SECONDARY_ROUTE_INVENTORY_PATH;
const browser = await chromium.launch({
  headless: true,
  ...(process.env.PLAYWRIGHT_EXECUTABLE_PATH ? { executablePath: process.env.PLAYWRIGHT_EXECUTABLE_PATH } : {}),
});

const primaryModules = [
  ['home','Good Morning'],
  ['conversations','Conversations'],['today','Your focus'],['labs','Labs & modules'],['labs-directory','Open Projects'],
  ['projects','Projects'],['search','Global Search'],['ai-intelligence','AI Intelligence & Models'],['memory','Ambient memory'],
  ['file-preview','My Files & AI Analysis'],['knowledge','Knowledge & Notes'],['tools','Tools'],['devices','Trusted Devices'],
  ['activities','Activity'],['work','Live work'],['dashboard','Overview'],['settings','Settings'],['workflows','Workflows'],
  ['automations','Automations'],['system','System Status'],
];
const routes = [
  ...primaryModules.map(([module,ready]) => module === 'home'
    ? { id: 'primary/home', entry: 'home', module, selector: 'body', ready }
    : module === 'labs'
      ? { id: `primary/${module}`, entry: 'workspace-os', module, selector: '#vishnuOs1620', ready: 'Workspaces' }
      : { id: `primary/${module}`, entry: 'module', module, selector: '#moduleBody', ready }),
  { id: 'today', entry: 'module', selector: '#moduleBody', ready: 'Your day, in one place.' },
  { id: 'deep-link/settings/storage', entry: 'deep-link', path: '/web/#settings/storage', selector: '#moduleBody', ready: 'Data & Storage' },
  { id: 'command', entry: 'module', selector: '#moduleBody', ready: 'Command Center' },
  { id: 'search', entry: 'module', selector: '#moduleBody', ready: 'Global Search' },
  { id: 'notifications', entry: 'module', selector: '#moduleBody', ready: 'Notifications & Alerts' },
  { id: 'visualize', entry: 'labs-module', selector: '#visualizeWorkspace', ready: 'Visualize' },
  { id: 'memory-timeline', entry: 'module', selector: '#moduleBody', ready: 'Memory Timeline' },
  { id: 'voice-lab', entry: 'module', selector: '#moduleBody', ready: 'Voice Lab' },
  { id: 'skills-lab', entry: 'skills-lab', selector: '#moduleBody', ready: 'Skills Lab' },
  { id: 'agents', entry: 'page', path: '/iphone/agents.html', selector: '#agentsApp', ready: 'Agents' },
  { id: 'our-products', entry: 'page', path: '/iphone/our-products.html', selector: '.main', ready: 'Our Products' },
  ...Object.entries({
    profile:'Profile',appearance:'Appearance',accessibility:'Accessibility',notifications:'Notifications',chat:'Chat preferences',
    data:'Privacy & data',storage:'Data & Storage',about:'About Vishnu',personal:'Language & region',
    security:'Security & Sign-in',approvals:'Approvals', 'computer-control':'Computer & Browser Control',
    advanced:'Advanced',apps:'Apps & Tools',devices:'Trusted Devices',memory:'Memory',models:'Models & Intelligence',
    system:'System Status',voice:'Voice',
  }).filter(([section]) => !['security','profile'].includes(section)).map(([section,ready]) => ({ id: `settings/${section}`, entry: 'settings', section, selector: '#moduleBody', ready })),
];

async function scan(page, route) {
  if (route.entry === 'deep-link') {
    await page.goto(`${base}${route.path}`, { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => document.body.classList.contains('home-landing'));
    await page.waitForFunction(() => document.querySelector('#devicePill')?.textContent === 'Trusted device', { timeout: 20000 });
  } else if (route.entry === 'page') {
    await page.goto(`${base}${route.path}`, { waitUntil: 'domcontentloaded' });
  } else if (route.entry === 'home') {
    await page.evaluate(() => window.enterHomeLanding());
  } else if (route.entry === 'skills-lab') {
    await page.evaluate(() => window.vishnuOpenSkillsLab());
  } else if (route.entry === 'workspace-os') {
    await page.evaluate(() => window.openModule('labs'));
  } else if (route.entry === 'labs-module') {
    if (new URL(page.url()).pathname !== '/web/') {
      await page.goto(`${base}/web/`, { waitUntil: 'domcontentloaded' });
      await page.waitForFunction(() => document.body.classList.contains('home-landing'));
      await page.waitForFunction(() => document.querySelector('#devicePill')?.textContent === 'Trusted device', { timeout: 20000 });
    }
    await page.evaluate(() => window.openModule('labs-directory'));
    await page.locator('#moduleBody [data-lab-module="visualize"]').click();
    await page.locator('#visualizeWorkspace:not(.vz-hidden)').waitFor({ state: 'visible', timeout: 20000 });
  } else if (route.entry === 'settings') {
    if (new URL(page.url()).pathname !== '/web/') {
      await page.goto(`${base}/web/`, { waitUntil: 'domcontentloaded' });
      await page.waitForFunction(() => document.body.classList.contains('home-landing'));
      await page.waitForFunction(() => document.querySelector('#devicePill')?.textContent === 'Trusted device', { timeout: 20000 });
    }
    await page.evaluate(() => window.openModule('settings'));
    await page.locator('#moduleBody .settings-hub').waitFor({ state: 'visible', timeout: 20000 });
    await page.locator(`#moduleBody [data-settings-section="${route.section}"]`).first().click();
  } else if (route.entry === 'owner-controls') {
    if (new URL(page.url()).pathname !== '/web/') {
      await page.goto(`${base}/web/`, { waitUntil: 'domcontentloaded' });
      await page.waitForFunction(() => document.body.classList.contains('home-landing'));
      await page.waitForFunction(() => document.querySelector('#devicePill')?.textContent === 'Trusted device', { timeout: 20000 });
    }
    await page.evaluate(() => window.openModule('owner'));
    await page.waitForFunction(() => document.body.classList.contains('owner-controls-mode'));
    await page.locator('[data-oc-section="recovery"]').click();
  } else {
    await page.evaluate(name => window.openModule(name), route.module || route.id);
  }
  const scope = page.locator(route.selector);
  if (route.entry === 'home') {
    await page.locator('.p2-hero').waitFor({ state: 'visible', timeout: 20000 });
  } else {
    await scope.getByText(route.ready, { exact: false }).filter({ visible: true }).first().waitFor({ state: 'visible', timeout: 20000 });
  }
  if (route.entry === 'deep-link') assert.equal(new URL(page.url()).hash, '#settings/storage', 'cold authenticated deep link should retain its exact settings destination');
  await page.waitForTimeout(200);
  const result = await scope.evaluate(root => {
    const visible = node => {
      const style = getComputedStyle(node);
      const rect = node.getBoundingClientRect();
      return style.display !== 'none' && style.visibility !== 'hidden' && rect.width > 0 && rect.height > 0;
    };
    const controls = [...root.querySelectorAll('button,[role="button"],a[href],input:not([type="hidden"]),textarea,select')]
      .filter(visible).map(node => {
        const labels = [...(node.labels || [])].map(label => label.innerText).join(' ');
        const labelledby = (node.getAttribute('aria-labelledby') || '').split(/\s+/)
          .map(id => document.getElementById(id)?.innerText || '').join(' ');
        const name = node.getAttribute('aria-label') || labelledby || labels || node.innerText || node.textContent ||
          node.getAttribute('title') || node.getAttribute('placeholder') || node.getAttribute('name') || '';
        const dataAttributes = Object.fromEntries([...node.attributes]
          .filter(attribute => attribute.name.startsWith('data-')).map(attribute => [attribute.name, attribute.value]));
        const handlerEvidence = window.__uiAuditHandlerEvidence(node);
        const hasDirect = handlerEvidence.some(item => item.scope === 'self');
        const hasDelegated = handlerEvidence.some(item => item.scope !== 'self' && ['click','submit'].includes(item.event));
        const handlerStatus = node.tagName === 'A' && node.href ? 'native-navigation' : hasDirect ? 'direct-handler' :
          hasDelegated ? 'ancestor-delegated-handler' : node.form && node.type === 'submit' ? 'native-form-submit' : 'no-handler-observed';
        return {
          tag: node.tagName.toLowerCase(), role: node.getAttribute('role') || '',
          type: node.getAttribute('type') || '', name: name.trim().replace(/\s+/g, ' '),
          disabled: Boolean(node.disabled), target: node.getAttribute('href') || '', dataAttributes,
          handlerStatus, handlerEvidence,
        };
      });
    const unique = [...new Map(controls.map(control =>
      [`${control.tag}|${control.role}|${control.name}|${control.target}`, control])).values()];
    return {
      title: root.querySelector('.oc-page-heading h1,.settings-feature-page h1,.settings-feature-page h2,.settings-section-heading h1,.settings-section-heading h2,.section-page > h1,.section-page > h2,h1,h2')?.innerText || document.title,
      visibleControls: unique.length,
      buttons: unique.filter(control => control.tag === 'button' || control.role === 'button').length,
      buttonsWithHandlerEvidence: unique.filter(control => (control.tag === 'button' || control.role === 'button') && control.handlerStatus !== 'no-handler-observed').length,
      enabledButtonsWithoutHandlerEvidence: unique.filter(control => (control.tag === 'button' || control.role === 'button') && !control.disabled && control.handlerStatus === 'no-handler-observed').length,
      unlabeled: unique.filter(control => !control.name).length,
      disabled: unique.filter(control => control.disabled).length,
      controls: unique,
      excerpt: root.innerText.trim().slice(0, 260).replace(/\s+/g, ' '),
    };
  });
  assert.ok(result.visibleControls > 0, `${route.id} rendered no visible controls`);
  assert.equal(result.unlabeled, 0,
    `${route.id} has visible controls without accessible names: ${JSON.stringify(result.controls.filter(control => !control.name))}`);
  assert.equal(result.enabledButtonsWithoutHandlerEvidence, 0,
    `${route.id} has enabled visible buttons without observed event-handler evidence: ${JSON.stringify(result.controls.filter(control => (control.tag === 'button' || control.role === 'button') && !control.disabled && control.handlerStatus === 'no-handler-observed'))}`);
  assert.ok(!result.excerpt.includes('Loading…'), `${route.id} remained in a loading state`);
  return { id: route.id, entry: route.entry, ...result, ...(route.entry === 'settings' ? { title: route.ready } : {}) };
}

try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
  await page.addInitScript(() => {
    const listenerRegistry = new WeakMap();
    const nativeAdd = EventTarget.prototype.addEventListener;
    EventTarget.prototype.addEventListener = function auditAddEventListener(type, listener, options) {
      if (listener && (typeof listener === 'function' || typeof listener.handleEvent === 'function')) {
        const records = listenerRegistry.get(this) || [];
        records.push({ type: String(type), name: listener.name || listener.handleEvent?.name || 'anonymous' });
        listenerRegistry.set(this, records);
      }
      return nativeAdd.call(this, type, listener, options);
    };
    globalThis.__uiAuditHandlerEvidence = node => {
      const evidence = [];
      const relevantEvents = ['click', 'submit', 'change', 'input', 'keydown', 'pointerdown', 'pointerup'];
      let current = node;
      while (current) {
        const scope = current === node ? 'self' : current === document ? 'document' : current === window ? 'window' :
          `${current.tagName?.toLowerCase() || 'node'}${current.id ? '#'+current.id : ''}`;
        for (const record of listenerRegistry.get(current) || []) {
          if (relevantEvents.includes(record.type)) evidence.push({ event: record.type, name: record.name, scope });
        }
        for (const event of relevantEvents) {
          if (typeof current[`on${event}`] === 'function') evidence.push({ event, name: current[`on${event}`].name || 'property-handler', scope });
        }
        if (current === window) break;
        current = current.parentElement || (current.parentNode === document ? document : current === document ? window : null);
      }
      return evidence;
    };
  });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(`${base}/web/`, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => document.body.classList.contains('home-landing'));
  await page.waitForFunction(() => document.querySelector('#devicePill')?.textContent === 'Trusted device', { timeout: 20000 });
  const surfaces = [];
  for (const route of routes) surfaces.push(await scan(page, route));
  const lockedPage = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  await lockedPage.route('**/web/api/status', route => route.fulfill({
    status: 401, contentType: 'application/json', body: JSON.stringify({ detail: 'Owner authentication required' }),
  }));
  await lockedPage.goto(`${base}/iphone/#settings/storage`, { waitUntil: 'domcontentloaded' });
  await lockedPage.waitForFunction(() => document.querySelector('#devicePill')?.textContent === 'Locked', { timeout: 20000 });
  assert.equal(await lockedPage.locator('#modulePanel').isVisible(), false,
    'a cold settings deep link must not open its destination after the owner session is rejected');
  assert.equal(await lockedPage.locator('#moduleBody .settings-feature-page').count(), 0,
    'unauthenticated requests must not render the protected Data & Storage settings page');
  await lockedPage.close();
  assert.deepEqual(errors, [], 'secondary route inventory navigation should not produce browser errors');
  const report = {
    generated_at: new Date().toISOString(),
    application: 'Main Vishnu PWA',
    mode: 'loopback Direct Home development',
    source_commit: process.env.VISHNU_SOURCE_COMMIT || null,
    source_worktree_state: process.env.VISHNU_SOURCE_WORKTREE_STATE || 'unknown',
    scope: `Visible controls on ${routes.length} primary and secondary PWA route entries at desktop size, including Home, all ${primaryModules.length - 1} reachable primary modules, all Direct Home-available Settings sections (Profile and Security & Sign-in stay hidden and profile/security deep links are redirected), the authenticated Data & Storage cold deep link, Owner Controls → Recovery, standalone Agents and Our Products pages, contextual Today/Command/Search/Notifications/Memory Timeline/Voice Lab, and the dedicated Skills Lab entry. Protected Owner Controls recovery is intentionally excluded because Direct Home must skip recovery screens. Records direct and ancestor event-listener/property evidence, native navigation, and enabled buttons without observed handler binding. A rejected-session check confirms the deep link stays locked after HTTP 401. Binding evidence is not proof of successful action outcomes. Does not include every modal, hidden state, mobile layout, or native surface.`,
    routes: surfaces,
  };
  if (output) await writeFile(output, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
  console.log('Direct Home secondary route inventory: ' + JSON.stringify(surfaces.map(({ id, title, visibleControls, buttons, buttonsWithHandlerEvidence, enabledButtonsWithoutHandlerEvidence, unlabeled, disabled }) =>
    ({ id, title, visibleControls, buttons, buttonsWithHandlerEvidence, enabledButtonsWithoutHandlerEvidence, unlabeled, disabled }))));
} finally {
  await browser.close();
}
