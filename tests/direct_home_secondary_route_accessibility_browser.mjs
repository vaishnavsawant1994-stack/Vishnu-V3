import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const AxeBuilder = require('@axe-core/playwright').default;
const base = (process.env.PWA_PREVIEW_URL || 'http://127.0.0.1:8771').replace(/\/$/, '');
const output = process.env.SECONDARY_ROUTE_INVENTORY_PATH;
const screenshotDirectory = process.env.SECONDARY_ROUTE_SCREENSHOT_DIR;
if (screenshotDirectory) await mkdir(screenshotDirectory, { recursive: true });
const browser = await chromium.launch({
  headless: true,
  ...(process.env.PLAYWRIGHT_EXECUTABLE_PATH ? { executablePath: process.env.PLAYWRIGHT_EXECUTABLE_PATH } : {}),
});

const routes = [
  { id: 'home', entry: 'home', selector: 'body', ready: 'Continue Chat' },
  { id: 'today', entry: 'module', selector: '#moduleBody', ready: 'Your day, in one place.' },
  { id: 'deep-link/settings/storage', entry: 'deep-link', path: '/web/#settings/storage', selector: '#moduleBody', ready: 'Data & Storage' },
  { id: 'command', entry: 'module', selector: '#moduleBody', ready: 'Command Center' },
  { id: 'search', entry: 'module', selector: '#moduleBody', ready: 'Global Search' },
  { id: 'notifications', entry: 'module', selector: '#moduleBody', ready: 'Notifications & Alerts' },
  { id: 'automations', entry: 'module', selector: '#moduleBody', ready: 'Automations' },
  { id: 'visualize', entry: 'labs-module', selector: '#visualizeWorkspace', ready: 'Visualize' },
  { id: 'memory-timeline', entry: 'module', selector: '#moduleBody', ready: 'Memory Timeline' },
  { id: 'voice-lab', entry: 'module', selector: '#moduleBody', ready: 'Voice Lab' },
  { id: 'skills-lab', entry: 'skills-lab', selector: '#moduleBody', ready: 'Skills Lab' },
  { id: 'agents', entry: 'page', path: '/iphone/agents.html', selector: '#agentsApp', ready: 'Agents' },
  { id: 'our-products', entry: 'page', path: '/iphone/our-products.html', selector: '.main', ready: 'Our Products' },
  ...Object.entries({
    appearance:'Appearance',accessibility:'Accessibility',notifications:'Notifications',chat:'Chat preferences',
    data:'Privacy & data',storage:'Data & Storage',about:'About Vishnu',personal:'Language & region',
    approvals:'Approvals', 'computer-control':'Computer & Browser Control',
    advanced:'Advanced',apps:'Apps & Tools',devices:'Trusted Devices',memory:'Memory',models:'Models & Intelligence',
    system:'System Status',voice:'Voice',
  }).map(([section,ready]) => ({ id: `settings/${section}`, entry: 'settings', section, selector: '#moduleBody', ready })),
];
const requestedRoutes = process.env.SECONDARY_ROUTE_IDS?.split(',').map(value => value.trim()).filter(Boolean);
const routesToScan = requestedRoutes?.length ? routes.filter(route => requestedRoutes.includes(route.id)) : routes;
if (requestedRoutes?.length) assert.equal(routesToScan.length, requestedRoutes.length, 'every requested route ID must exist');

async function scan(page, route) {
  if (route.entry === 'home') {
    if (new URL(page.url()).pathname !== '/web/') await page.goto(`${base}/web/`, { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => document.body.classList.contains('home-landing'));
    await page.waitForFunction(() => document.querySelector('#devicePill')?.textContent === 'Trusted device', { timeout: 20000 });
    await page.locator('.v-shortcuts .p2-tile').first().waitFor({ state: 'visible', timeout: 20000 });
    assert.equal(await page.locator('.v-shortcuts .p2-tile').count(), 8, 'Home should show all eight primary actions');
    await page.waitForFunction(() => !document.querySelector('.p2-work-content')?.textContent.includes('Loading Work summary'));
    const projectList = page.locator('#homeProjectsSection .v-project-list');
    await projectList.waitFor({ state: 'visible' });
    const columns = await projectList.evaluate(element => getComputedStyle(element).gridTemplateColumns.split(' ').length);
    assert.equal(columns, 1, 'Home projects must use the full panel width instead of the four-column recent-project layout');
  } else if (route.entry === 'deep-link') {
    await page.goto(`${base}${route.path}`, { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => document.body.classList.contains('home-landing'));
    await page.waitForFunction(() => document.querySelector('#devicePill')?.textContent === 'Trusted device', { timeout: 20000 });
  } else if (route.entry === 'page') {
    await page.goto(`${base}${route.path}`, { waitUntil: 'domcontentloaded' });
  } else if (route.entry === 'skills-lab') {
    await page.evaluate(() => window.vishnuOpenSkillsLab());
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
  } else {
    await page.evaluate(name => window.openModule(name), route.id);
  }
  const scope = page.locator(route.selector);
  await scope.getByText(route.ready, { exact: false }).filter({ visible: true }).first().waitFor({ state: 'visible', timeout: 20000 });
  if (route.id === 'skills-lab' || route.id === 'voice-lab') {
    await page.locator('#visualizeWorkspace').waitFor({ state: 'hidden' });
    assert.equal(await page.locator('#moduleTitle').innerText(), route.ready,
      `${route.id} must be the foreground module after leaving Visualize`);
    if (route.id === 'skills-lab') {
      assert.equal(await scope.locator('.sl-page header button').evaluate(button => getComputedStyle(button).whiteSpace), 'nowrap',
        'Skills Lab Refresh must remain on one line at phone width');
    } else {
      assert.equal(await scope.locator('.vhl-header button').evaluate(button => getComputedStyle(button).whiteSpace), 'nowrap',
        'Voice Lab Refresh must remain on one line at phone width');
      const sectionTabs = scope.locator('[data-vhl-section]');
      assert.equal(await sectionTabs.count(), 16, 'Voice Lab should expose every named section');
      for (const tab of await sectionTabs.all()) {
        assert.equal(await tab.isVisible(), true, 'Every Voice Lab section must be visible without horizontal scrolling');
        assert.ok(await tab.evaluate(button => button.scrollWidth <= button.clientWidth + 1),
          'Voice Lab section labels should fit their wrapped buttons');
      }
    }
  }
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
        const name = node.getAttribute('aria-label') || labelledby || node.innerText || node.textContent ||
          node.getAttribute('title') || labels || node.getAttribute('placeholder') || node.getAttribute('name') || '';
        const dataAttributes = Object.fromEntries([...node.attributes]
          .filter(attribute => attribute.name.startsWith('data-')).map(attribute => [attribute.name, attribute.value]));
        return {
          tag: node.tagName.toLowerCase(), role: node.getAttribute('role') || '',
          type: node.getAttribute('type') || '', name: name.trim().replace(/\s+/g, ' '),
          disabled: Boolean(node.disabled), target: node.getAttribute('href') || '', dataAttributes,
        };
      });
    const unique = [...new Map(controls.map(control =>
      [`${control.tag}|${control.role}|${control.name}|${control.target}`, control])).values()];
    return {
      title: root.querySelector('.oc-page-heading h1,.settings-feature-page h1,.settings-feature-page h2,.settings-section-heading h1,.settings-section-heading h2,.section-page > h1,.section-page > h2,h1,h2')?.innerText || document.title,
      visibleControls: unique.length,
      buttons: unique.filter(control => control.tag === 'button' || control.role === 'button').length,
      unlabeled: unique.filter(control => !control.name).length,
      disabled: unique.filter(control => control.disabled).length,
      controls: unique,
      excerpt: root.innerText.trim().slice(0, 260).replace(/\s+/g, ' '),
    };
  });
  assert.ok(result.visibleControls > 0, `${route.id} rendered no visible controls`);
  assert.equal(result.unlabeled, 0,
    `${route.id} has visible controls without accessible names: ${JSON.stringify(result.controls.filter(control => !control.name))}`);
  assert.ok(!result.excerpt.includes('Loading…'), `${route.id} remained in a loading state`);
  if (screenshotDirectory) {
    const filename = `${page.viewportSize().width}-${route.id.replace(/[^a-z0-9_-]+/gi, '_')}.png`;
    await page.screenshot({ path: join(screenshotDirectory, filename), fullPage: true, animations: 'disabled' });
  }
  const axe = await new AxeBuilder({ page }).withTags(['wcag2a','wcag2aa','wcag21a','wcag21aa']).analyze();
  const geometry = await page.evaluate(() => ({ width: innerWidth, scrollWidth: document.documentElement.scrollWidth }));
  return { id: route.id, entry: route.entry, viewport: geometry.width, horizontalOverflow: geometry.scrollWidth > geometry.width + 2,
    accessibilityViolations: axe.violations.map(item => ({ id:item.id,impact:item.impact,help:item.help,targets:item.nodes.slice(0,5).map(node=>node.target) })),
    ...result, ...(route.entry === 'settings' ? { title: route.ready } : {}) };
}

try {
  const surfaces = [];
  for (const viewport of [{width:1440,height:1000},{width:390,height:844}]) {
    const context = await browser.newContext({ viewport, isMobile: viewport.width < 500, hasTouch: viewport.width < 500 });
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.goto(`${base}/web/`, { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => document.body.classList.contains('home-landing'));
    await page.waitForFunction(() => document.querySelector('#devicePill')?.textContent === 'Trusted device', { timeout: 20000 });
    for (const route of routesToScan) {
      const surface = await scan(page, route);
      surfaces.push(surface);
      console.log(`${viewport.width}px ${route.id}: ${surface.visibleControls} visible controls, ${surface.accessibilityViolations.length} accessibility violations, overflow=${surface.horizontalOverflow}`);
    }
    assert.deepEqual(errors, [], `${viewport.width}px secondary route navigation should not produce browser errors`);
    await context.close();
  }
  const failures = surfaces.filter(surface => surface.horizontalOverflow || surface.accessibilityViolations.length);
  const report = {
    generated_at: new Date().toISOString(), application: 'Main Vishnu PWA', mode: 'loopback Direct Home development',
    scope: 'All 28 secondary route families opened through their real in-app entry at 1440x1000 and 390x844. Includes standalone/contextual routes and all 17 Direct Home-available Settings sections; Profile, Owner Controls recovery, and Security & Sign-in stay hidden in this mode. Each rendered page was checked with axe WCAG 2.1 A/AA and horizontal overflow. Does not qualify every dialog/action, native surface, assistive technology, or live provider integration.',
    route_count: routesToScan.length, viewport_count: 2, failure_count: failures.length, routes: surfaces,
  };
  if (output) await writeFile(output, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
  console.log('Direct Home secondary route accessibility: ' + JSON.stringify({route_count:routesToScan.length,viewport_count:2,failed_surfaces:failures.map(({id,viewport,horizontalOverflow,accessibilityViolations})=>({id,viewport,horizontalOverflow,violations:accessibilityViolations}))}));
  assert.deepEqual(failures, [], 'all secondary routes should pass WCAG 2.1 A/AA and overflow checks at desktop and phone widths');
} finally {
  await browser.close();
}
