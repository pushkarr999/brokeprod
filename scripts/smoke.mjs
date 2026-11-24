#!/usr/bin/env node
// Smoke test for the built site. Run `npm run build && npx astro preview` first.
// Usage: node scripts/smoke.mjs [baseUrl]   (CHROME_PATH=... to pick a browser)
import { chromium } from 'playwright-core';
import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { homedir } from 'node:os';

const base = process.argv[2] || 'http://127.0.0.1:4321';
function findChrome() {
  if (process.env.CHROME_PATH) return process.env.CHROME_PATH;
  const cache = join(homedir(), '.cache/ms-playwright');
  if (existsSync(cache)) {
    for (const d of readdirSync(cache).filter((d) => d.startsWith('chromium-')).sort().reverse()) {
      const p = join(cache, d, 'chrome-linux64/chrome');
      if (existsSync(p)) return p;
    }
  }
  return undefined; // let playwright try its default
}

const failures = [];
const check = (ok, msg) => { if (!ok) failures.push(msg); console.log(`${ok ? '✓' : '✗'} ${msg}`); };

const browser = await chromium.launch({ executablePath: findChrome() });
const viewports = { desktop: { width: 1280, height: 900 }, mobile: { width: 375, height: 740 } };
const incidents = readdirSync('src/content/incidents').filter((f) => f.endsWith('.yaml')).map((f) => f.replace('.yaml', ''));

for (const [name, viewport] of Object.entries(viewports)) {
  const page = await browser.newPage({ viewport });
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  const noHScroll = async (label) => {
    const over = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    check(over <= 1, `[${name}] ${label}: no horizontal scroll (overflow ${over}px)`);
  };

  // Home
  await page.goto(`${base}/`);
  check((await page.locator('.world').count()) === 4, `[${name}] home shows 4 worlds`);
  check((await page.locator('.level').count()) === incidents.length, `[${name}] home has a level tile per incident (${incidents.length})`);
  await noHScroll('home');

  // Every incident page renders, depth tabs work, quick depth filters replay steps
  for (const id of incidents) {
    await page.goto(`${base}/incidents/${id}/`);
    const h1 = await page.locator('h1').textContent();
    if (!h1?.trim()) check(false, `[${name}] ${id} has a title`);
  }
  check(true, `[${name}] all ${incidents.length} incident pages load with a title`);
  const sample = 'aws-us-east-1-2025';
  await page.goto(`${base}/incidents/${sample}/`);
  await page.evaluate(() => { try { localStorage.clear(); } catch {} });
  await page.reload();
  const visibleSteps = () => page.locator('.replay .step:visible').count();
  const total = await page.locator('.replay .step').count();
  const quick = await visibleSteps();
  check(quick > 0 && quick < total, `[${name}] quick depth shows key replay steps only (${quick}/${total})`);
  await page.getByRole('tab', { name: /Deep dive/ }).click();
  check(await page.locator('#panel-deep').isVisible(), `[${name}] deep dive tab shows deep panel`);
  check(!(await page.locator('#panel-quick').isVisible()), `[${name}] quick panel hidden after switching`);
  check((await visibleSteps()) === total, `[${name}] deep depth shows all replay steps`);
  await page.getByRole('tab', { name: /Engineer/ }).focus();
  await page.keyboard.press('ArrowLeft');
  check(await page.locator('#panel-quick').isVisible(), `[${name}] arrow keys move between depth tabs`);
  await page.locator('#quiz details summary').first().click();
  check(await page.locator('#quiz details').first().evaluate((d) => d.open), `[${name}] quiz answer reveals`);
  await noHScroll('incident page');

  // Explore: filters, search, empty state, URL state
  await page.goto(`${base}/explore/`);
  const all = await page.locator('.timeline .item:visible').count();
  check(all === incidents.length, `[${name}] explore lists all ${incidents.length} incidents`);
  await page.selectOption('#f-type', 'supply_chain');
  const sc = await page.locator('.timeline .item:visible').count();
  check(sc > 0 && sc < all, `[${name}] type filter narrows list (${sc})`);
  check(page.url().includes('type=supply_chain'), `[${name}] filter state is in the URL`);
  await page.locator('#clear').click();
  await page.waitForTimeout(50);
  check((await page.locator('.timeline .item:visible').count()) === all, `[${name}] clear filters restores list`);
  await page.fill('#q', 'backups');
  await page.waitForFunction(() => document.querySelectorAll('.timeline .item:not([hidden])').length < 53, null, { timeout: 15000 }).catch(() => {});
  const hits = await page.locator('.timeline .item:visible').count();
  check(hits > 0 && hits < all, `[${name}] full-text search "backups" narrows results (${hits})`);
  await page.fill('#q', 'qwertyuiop'); // a nonsense term Pagefind's prefix matching can't hit
  await page.waitForTimeout(800);
  check(await page.locator('#empty').isVisible(), `[${name}] empty state shows for no results`);
  await noHScroll('explore');

  check(errors.length === 0, `[${name}] no JavaScript errors${errors.length ? ': ' + errors.slice(0, 3).join(' | ') : ''}`);

  // 404 (checked after the error assertion: the browser logs the 404 itself)
  const res = await page.goto(`${base}/no-such-page/`);
  check(res?.status() === 404, `[${name}] unknown URL returns 404`);
  await page.close();
}
await browser.close();
console.log(failures.length ? `\n${failures.length} check(s) failed` : '\nAll smoke checks passed');
process.exit(failures.length ? 1 : 0);
