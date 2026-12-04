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
  // `astro preview` has no Pages Functions: answer like production does before GitHub sign-in is set up
  let signInConfigured = false;
  await page.route('**/api/account', (r) => r.fulfill({ json: { configured: signInConfigured, user: null } }));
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
  const visibleSteps = () => page.locator('.pips .pip').count(); // player timeline: one pip per step at this depth
  const total = await page.locator('ol.replay .step').count();
  const quick = await visibleSteps();
  check(quick > 0 && quick < total, `[${name}] quick depth shows key replay steps only (${quick}/${total})`);
  await page.getByRole('tab', { name: /Deep dive/ }).click();
  check(await page.locator('#panel-deep').isVisible(), `[${name}] deep dive tab shows deep panel`);
  check(!(await page.locator('#panel-quick').isVisible()), `[${name}] quick panel hidden after switching`);
  check((await visibleSteps()) === total, `[${name}] deep depth shows all replay steps`);
  await page.getByRole('tab', { name: /Engineer/ }).focus();
  await page.keyboard.press('ArrowLeft');
  check(await page.locator('#panel-quick').isVisible(), `[${name}] arrow keys move between depth tabs`);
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

  // ---------- Phase 2: game mechanics ----------
  await page.evaluate(() => { try { localStorage.clear(); } catch {} });
  await page.goto(`${base}/incidents/morris-worm-1988/`);
  check(await page.locator('.hud').isVisible(), `[${name}] HUD shows level and XP`);
  check(await page.locator('.player').isVisible(), `[${name}] replay player mounts (list hidden)`);
  check(!(await page.locator('ol.replay').isVisible()), `[${name}] fallback step list is hidden when the player runs`);
  const nodes = await page.locator('.diagram .node').count();
  check(nodes >= 3, `[${name}] diagram draws component nodes (${nodes})`);
  await page.getByRole('button', { name: 'Next step' }).click();
  check((await page.locator('.d-count').textContent())?.startsWith('Step 2'), `[${name}] next advances the replay`);
  await page.getByRole('button', { name: 'Previous step' }).click();
  check((await page.locator('.d-count').textContent())?.startsWith('Step 1'), `[${name}] previous goes back`);
  await page.locator('.player').focus();
  await page.keyboard.press('ArrowRight');
  check((await page.locator('.d-count').textContent())?.startsWith('Step 2'), `[${name}] arrow key steps the replay`);
  await page.getByRole('tab', { name: /Deep dive/ }).click(); // all steps, so there are breaking steps to predict
  await page.getByRole('button', { name: 'Restart' }).click();
  await page.locator('.predict-toggle input').check();
  let asked = false;
  const pipCount = await page.locator('.pips .pip').count();
  for (let k = 0; k < pipCount * 2 + 2; k++) {
    if (await page.locator('.predict').isVisible()) {
      asked = true;
      await page.locator('.p-opts .opt').first().click();
      check(await page.locator('.p-opts .opt.is-correct').count() === 1, `[${name}] predict reveals the right answer`);
      await page.locator('.p-continue').click();
      continue;
    }
    const n = page.getByRole('button', { name: 'Next step' });
    if (await n.isDisabled()) break;
    await n.click();
  }
  check(asked, `[${name}] predict mode asks "What breaks next?"`);
  check(await page.locator('#replay.replay-done').count() === 1, `[${name}] finishing the replay is recorded`);
  const quiz = page.locator('.quiz > li');
  const qn = await quiz.count();
  for (let k = 0; k < qn; k++) {
    const a = Number(await quiz.nth(k).getAttribute('data-answer'));
    await quiz.nth(k).locator('.opt').nth(a).click();
  }
  check(await page.locator('.quiz .answered-right').count() === qn, `[${name}] quiz gives instant feedback on every question`);
  await page.locator('#interview details summary').first().click();
  await page.locator('#interview .rate button[data-rating="got"]').first().click();
  check(await page.locator('#interview .rate.is-rated').count() === 1, `[${name}] interview self-rating records`);
  const xp = await page.evaluate(() => JSON.parse(localStorage.getItem('brokeprod:progress:v1') || '{}').xp || 0);
  check(xp > 0, `[${name}] XP is saved to localStorage (${xp})`);
  await page.reload();
  check(await page.locator('.quiz .answered-right').count() === qn, `[${name}] quiz answers persist after reload`);
  // reading XP: wait out the minimum time at the end of the quick panel
  await page.getByRole('tab', { name: /Quick/ }).click();
  await page.locator('#panel-quick .read-end').scrollIntoViewIfNeeded();
  const minS = Number(await page.locator('#panel-quick').getAttribute('data-min-seconds'));
  await page.waitForTimeout((minS + 2) * 1000);
  check(await page.locator('#panel-quick .read-end.is-read').count() === 1, `[${name}] reading to the end earns XP after ${minS}s`);
  await page.goto(`${base}/`);
  await page.waitForTimeout(400);
  check(await page.locator('.level.is-cleared').count() === 1, `[${name}] cleared incident gets a star on the world map`);
  check(await page.locator('#continue').isVisible(), `[${name}] home shows continue / up next`);
  check(/^\d+$/.test((await page.locator('.days-sign .days-num').textContent()) ?? ''), `[${name}] home shows the days-since sign`);
  check((await page.locator('#signup form[action="/api/subscribe"] input[type="email"]').count()) === 1, `[${name}] home has the email signup box`);
  for (const k of ['ArrowUp', 'ArrowUp', 'ArrowDown', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'ArrowLeft', 'ArrowRight', 'b', 'a']) await page.keyboard.press(k);
  check(await page.locator('.chaos-overlay').isVisible(), `[${name}] Konami code unleashes the chaos monkey`);
  await page.goto(`${base}/profile/`);
  await page.waitForTimeout(400);
  check(await page.locator('.award.earned').count() >= 1, `[${name}] profile shows an earned badge`);
  check(await page.locator('.award.earned', { hasText: 'Chaos Monkey' }).count() === 1, `[${name}] hidden Chaos Monkey badge is revealed once earned`);
  await noHScroll('profile');
  page.once('dialog', (d) => d.accept());
  await page.locator('#reset').click();
  await page.waitForTimeout(200);
  check((await page.locator('#xp').textContent()) === '0', `[${name}] reset clears progress`);

  // ---------- Phase 4: interview practice ----------
  await page.goto(`${base}/interview/`);
  await page.waitForTimeout(300);
  const ivTotal = await page.locator('.iv-q').count();
  check((await page.locator('.iv-q:visible').count()) === 1 && ivTotal >= 100, `[${name}] interview deck shows one card at a time (${ivTotal} questions)`);
  await page.selectOption('#f-qtype', 'security');
  const secPos = await page.locator('#iv-pos').textContent();
  const secTotal = Number(secPos?.match(/of (\d+)/)?.[1]);
  check(secTotal > 0 && secTotal < ivTotal && page.url().includes('qtype=security'), `[${name}] interview filter narrows the deck (${secTotal}) and is in the URL`);
  await page.keyboard.press('r');
  check(await page.locator('.iv-q:visible .iv-answer').evaluate((d) => d.open), `[${name}] R reveals the model answer`);
  await page.keyboard.press('1');
  await page.waitForTimeout(200);
  const ivXp = await page.evaluate(() => JSON.parse(localStorage.getItem('brokeprod:progress:v1') || '{}').xp);
  check(ivXp > 0 && (await page.locator('#iv-rated-n').textContent()) === '1', `[${name}] rating an interview answer earns XP (${ivXp})`);
  await page.keyboard.press('n');
  check((await page.locator('#iv-pos').textContent())?.startsWith('Question 2'), `[${name}] N moves to the next question`);
  await page.check('#f-new');
  const left = Number((await page.locator('#iv-pos').textContent())?.match(/of (\d+)/)?.[1]);
  check(left === secTotal - 1, `[${name}] "only unrated" hides answered questions (${left})`);
  await noHScroll('interview');
  await page.goto(`${base}/incidents/morris-worm-1988/`);
  const og = await page.locator('meta[property="og:image"]').getAttribute('content');
  const ogRes = await page.request.get(base + new URL(og).pathname);
  check(ogRes.status() === 200 && ogRes.headers()['content-type']?.includes('image/png') && (await ogRes.body()).length > 10000, `[${name}] incident share image exists (${new URL(og).pathname})`);
  await page.goto(`${base}/drafts/`);
  check((await page.locator('meta[name="robots"]').getAttribute('content'))?.includes('noindex') && (await page.locator('.sd-item').count()) === incidents.length, `[${name}] social drafts page lists every incident and is noindex`);
  await noHScroll('drafts');

  // ---------- Phase 5: streaks and daily habit ----------
  await page.evaluate(() => { try { localStorage.clear(); } catch {} });
  await page.goto(`${base}/daily/`);
  await page.waitForSelector('#dq:not([hidden])', { timeout: 5000 }).catch(() => {});
  check(await page.locator('#iotd-link').isVisible() && (await page.locator('#iotd-link').getAttribute('href'))?.startsWith('/incidents/'), `[${name}] daily page shows the incident of the day`);
  check((await page.locator('#week li').count()) === 7, `[${name}] daily page shows the last 7 days`);
  const dq = page.locator('#dq-list > li');
  const dqn = await dq.count();
  check(dqn === 3, `[${name}] daily quiz has 3 questions (${dqn})`);
  const firstQ = await dq.first().locator('.q').textContent();
  await page.reload();
  await page.waitForSelector('#dq:not([hidden])');
  check((await dq.first().locator('.q').textContent()) === firstQ, `[${name}] daily quiz questions are stable across reloads`);
  for (let k = 0; k < dqn; k++) await dq.nth(k).locator('.opt').first().click();
  check(await page.locator('#dq-done').isVisible(), `[${name}] finishing the daily quiz shows a summary`);
  const daily = await page.evaluate(() => JSON.parse(localStorage.getItem('brokeprod:progress:v1') || '{}'));
  check(daily.xp >= 20 && daily.days?.length === 1, `[${name}] daily quiz awards XP and marks today active (${daily.xp} XP)`);
  check((await page.locator('#streak-n').textContent()) === '1', `[${name}] streak shows 1 day`);
  check(await page.locator('.hud-streak').isVisible(), `[${name}] HUD shows the streak`);
  await page.reload();
  await page.waitForSelector('#dq:not([hidden])');
  check(await page.locator('#dq-list .opt:disabled').count() >= dqn && await page.locator('#dq-done').isVisible(), `[${name}] daily quiz answers persist`);
  await noHScroll('daily');
  // a 2-day streak built from yesterday's activity
  await page.evaluate(() => {
    const p = JSON.parse(localStorage.getItem('brokeprod:progress:v1'));
    const d = new Date(); d.setDate(d.getDate() - 1);
    const y = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    p.days = [y, ...p.days];
    localStorage.setItem('brokeprod:progress:v1', JSON.stringify(p));
  });
  await page.goto(`${base}/`);
  await page.waitForTimeout(300);
  check(await page.locator('#today').isVisible() && /2-day streak/.test(await page.locator('#today-meta').textContent()), `[${name}] home shows today's shift with the streak`);
  await page.goto(`${base}/profile/`);
  await page.waitForTimeout(300);
  check((await page.locator('#s-streak').textContent()) === '2 days' && (await page.locator('#cal .on').count()) === 2, `[${name}] profile shows streak and activity calendar`);
  await noHScroll('profile with streak');
  check(await page.locator('#account').isHidden(), `[${name}] profile hides the account box when sign-in isn't set up`);
  signInConfigured = true;
  await page.reload();
  await page.waitForTimeout(300);
  check(await page.locator('#acct-login').isVisible() && (await page.locator('#acct-login').getAttribute('href')) === '/api/auth/github/login?return=/profile/', `[${name}] profile offers "Sign in with GitHub" when it is set up`);
  await noHScroll('profile with account box');
  signInConfigured = false;
  await page.evaluate(() => { try { localStorage.clear(); } catch {} });

  check(errors.length === 0, `[${name}] no JavaScript errors${errors.length ? ': ' + errors.slice(0, 3).join(' | ') : ''}`);

  // 404 (checked after the error assertion: the browser logs the 404 itself)
  const res = await page.goto(`${base}/no-such-page/`);
  check(res?.status() === 404, `[${name}] unknown URL returns 404`);
  await page.close();
}
await browser.close();
console.log(failures.length ? `\n${failures.length} check(s) failed` : '\nAll smoke checks passed');
process.exit(failures.length ? 1 : 0);
