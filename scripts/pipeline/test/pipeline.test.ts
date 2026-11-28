// Unit + integration tests for the pipeline. No network, token or AI needed: fetch is stubbed
// and the "draft" is a fixture standing in for what Claude Code writes.  Run: npm run test:pipeline
import { test, describe, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, mkdtempSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { load as yamlLoad, dump as yamlDump } from 'js-yaml';
import { parseRss, parseKev, parseGcp, parseGhsa, parseAwsPes, FEEDS, type FeedItem } from '../lib/feeds.ts';
import { scoreItem, prefilter } from '../lib/prefilter.ts';
import { loadExisting, findDuplicate, slugify } from '../lib/existing.ts';
import { parseDanluu, parseK8s } from '../backfill.ts';
import { factsSufficient, relevant, isFirstParty, unwrapArchive } from '../lib/sources.ts';
import { titleMatches } from '../lib/youtube.ts';
import { assemble, validateIncident, normalize } from '../lib/assemble.ts';
import { htmlToText } from '../lib/http.ts';
import { addSource, addLink } from '../source.ts';
import { finish } from '../finish.ts';
import { decide } from '../lib/decisions.ts';
import { backfillCandidates } from '../candidates.ts';
import { workDir, loadOutcomes, writeJson, type SourceDoc } from '../lib/work.ts';
import { emptyState, saveState, loadState } from '../lib/state.ts';
import type { GeneratedIncident } from '../lib/gen-schema.ts';
import { linkedinPost, xPost, xLength, incidentUrl, type SocialInput } from '../../../src/lib/social.ts';
import { readdirSync } from 'node:fs';
import { subscribe, normalizeEmail, safePath, type SignupDb } from '../../../src/lib/signup.ts';

const feed = (id: string) => FEEDS.find((f) => f.id === id)!;
const item = (over: Partial<FeedItem>): FeedItem => ({
  id: 'x:1', feed: 'bleepingcomputer', feedName: 'BleepingComputer', official: false, title: '', url: 'https://example.com/a',
  published: new Date().toISOString(), summary: '', meta: {}, ...over,
});

describe('feed parsers', () => {
  test('RSS 2.0', () => {
    const xml = `<?xml version="1.0"?><rss version="2.0"><channel><title>T</title>
      <item><title>Cloudflare outage on November 18, 2025</title><link>https://blog.cloudflare.com/18-november-2025-outage/</link>
      <guid>abc</guid><pubDate>Tue, 18 Nov 2025 23:00:00 GMT</pubDate><description>&lt;p&gt;Our &lt;b&gt;network&lt;/b&gt; failed&lt;/p&gt;</description></item>
    </channel></rss>`;
    const [i] = parseRss(xml, feed('cloudflare'));
    assert.equal(i.title, 'Cloudflare outage on November 18, 2025');
    assert.equal(i.url, 'https://blog.cloudflare.com/18-november-2025-outage/');
    assert.equal(i.published, '2025-11-18T23:00:00.000Z');
    assert.match(i.summary, /Our network failed/);
    assert.equal(i.official, true);
  });
  test('Atom', () => {
    const xml = `<feed xmlns="http://www.w3.org/2005/Atom"><entry><id>tag:1</id><title>Incident report</title>
      <link rel="alternate" href="https://status.example.com/i/1"/><updated>2026-01-02T03:04:05Z</updated><summary>Root cause found</summary></entry></feed>`;
    const [i] = parseRss(xml, feed('slack-status'));
    assert.equal(i.url, 'https://status.example.com/i/1');
    assert.equal(i.title, 'Incident report');
  });
  test('CISA KEV, GCP, GHSA, AWS PES', () => {
    const kev = parseKev(JSON.stringify({ vulnerabilities: [{ cveID: 'CVE-2021-44228', vendorProject: 'Apache', product: 'Log4j2', vulnerabilityName: 'Apache Log4j2 RCE', dateAdded: '2021-12-10', shortDescription: 'JNDI', knownRansomwareCampaignUse: 'Known' }] }), feed('cisa-kev'));
    assert.equal(kev[0].url, 'https://nvd.nist.gov/vuln/detail/cve-2021-44228');
    assert.equal(kev[0].meta.kev, true);
    const gcp = parseGcp(JSON.stringify([{ id: 'abc', begin: '2025-06-12T17:49:00+00:00', external_desc: 'Multiple GCP products are experiencing Service issues', severity: 'high', uri: 'incidents/abc' }]), feed('gcp'));
    assert.equal(gcp[0].url, 'https://status.cloud.google.com/incidents/abc');
    assert.equal(gcp[0].meta.severity, 'high');
    const ghsa = parseGhsa(JSON.stringify([{ ghsa_id: 'GHSA-1', cve_id: 'CVE-2026-1', summary: 'RCE in thing', html_url: 'https://github.com/advisories/GHSA-1', published_at: '2026-01-01T00:00:00Z', cvss: { score: 9.8 } }]), feed('ghsa'));
    assert.equal(ghsa[0].meta.cvss, 9.8);
    const aws = parseAwsPes('<a href="/message/101925/">x</a><a href="https://aws.amazon.com/message/41926/">y</a><a href="/message/101925/">dup</a>', feed('aws-pes'));
    assert.deepEqual(aws.map((a) => a.url), ['https://aws.amazon.com/message/101925/', 'https://aws.amazon.com/message/41926/']);
    assert.equal(aws[0].published, null);
  });
});

describe('prefilter', () => {
  test('keeps major incidents, drops noise', () => {
    const outage = item({ feed: 'cloudflare', official: true, title: 'Cloudflare outage on November 18, 2025', summary: 'root cause and post-incident details of the global outage' });
    const webinar = item({ title: 'Join our webinar on cloud security deals', summary: 'discount' });
    const kevNiche = item({ feed: 'cisa-kev', official: true, title: 'CVE-2026-1: TinyCMS RCE', meta: { kev: true } });
    const kevBig = item({ feed: 'cisa-kev', official: true, title: 'CVE-2026-2: Microsoft Exchange remote code execution', summary: 'actively exploited', meta: { kev: true } });
    assert.ok(scoreItem(outage).score >= 4);
    assert.ok(scoreItem(webinar).score < 4);
    const kept = prefilter([outage, webinar, kevNiche, kevBig]).map((s) => s.item.title);
    assert.ok(kept.includes(outage.title));
    assert.ok(kept.includes(kevBig.title));
    assert.ok(!kept.includes(kevNiche.title));
    assert.ok(!kept.includes(webinar.title));
  });
});

describe('duplicates and ids', () => {
  const existing = loadExisting();
  test('matches by CVE, by URL and by title', () => {
    assert.equal(findDuplicate({ title: 'New Heartbleed-style bug? CVE-2014-0160 revisited' }, existing), 'heartbleed-2014');
    assert.equal(findDuplicate({ title: 'Something', url: 'https://blog.cloudflare.com/18-november-2025-outage/' }, existing), 'cloudflare-bot-management-2025');
    assert.equal(findDuplicate({ title: 'CrowdStrike Falcon update crash', date: '2024-07-19' }, existing), 'crowdstrike-falcon-2024');
    assert.equal(findDuplicate({ title: 'Example Corp loses power in one rack', date: '2026-01-01' }, existing), null);
  });
  test('slugify', () => {
    assert.equal(slugify('AWS us-east-1 DynamoDB DNS Outage', '2025-10-20', new Set()), 'aws-us-east-1-dynamodb-dns-outage-2025');
    assert.equal(slugify("Knight Capital's $460 Million Deploy", '2012-08-01', new Set(['knight-capitals-460-million-deploy-2012'])), 'knight-capitals-460-million-deploy-2012-2');
    assert.equal(slugify('Log4Shell (CVE-2021-44228)', '2021-12-09', new Set()), 'log4shell-2021');
  });
});

describe('backfill list parsers', () => {
  test("Dan Luu's list", () => {
    const md = `# A List\n[Allegro](https://allegro.tech/2018/08/postmortem.html). E-commerce site went down after a traffic spike. More detail.\nnot a link line\n`;
    const [e] = parseDanluu(md);
    assert.equal(e.url, 'https://allegro.tech/2018/08/postmortem.html');
    assert.match(e.name, /^Allegro: E-commerce site went down/);
  });
  test('Kubernetes Failure Stories', () => {
    const md = `* [You Broke Reddit - Reddit - blog post 2023](https://www.reddit.com/r/RedditEng/comments/x/)\n    * involved: Calico CNI\n    * impact: global outage\n* [Other](https://example.com/o)\n`;
    const out = parseK8s(md);
    assert.equal(out.length, 2);
    assert.equal(out[0].hint, 'involved: Calico CNI; impact: global outage');
  });
});

describe('sources and links', () => {
  const doc = (url: string, official: boolean): SourceDoc => ({ id: 'S1', url, title: 't', publisher: 'p', text: 'x', official });
  test('facts rule: one official source or two reputable outlets', () => {
    assert.equal(factsSufficient([doc('https://blog.example.com/a', true)]), true);
    assert.equal(factsSufficient([doc('https://www.bleepingcomputer.com/a', false)]), false);
    assert.equal(factsSufficient([doc('https://www.bleepingcomputer.com/a', false), doc('https://therecord.media/b', false)]), true);
    assert.equal(factsSufficient([doc('https://randomblog.net/a', false), doc('https://another.net/b', false)]), false);
  });
  test('first-party detection for curated postmortem lists', () => {
    assert.ok(isFirstParty('https://allegro.tech/2018/08/postmortem.html', 'Allegro'));
    assert.ok(isFirstParty('https://web.archive.org/web/20211006135542/https://blog.cloudflare.com/todays-outage-post-mortem-82515/', 'Cloudflare'));
    assert.ok(!isFirstParty('https://medium.com/@someone/what-happened', 'Allegro'));
    assert.equal(unwrapArchive('https://web.archive.org/web/2021/https://a.com/x'), 'https://a.com/x');
  });
  test('relevance and video title matching', () => {
    assert.ok(relevant('Cloudflare November 2025 outage', 'Cloudflare outage on November 18, 2025 | Cloudflare'));
    assert.ok(!relevant('Cloudflare November 2025 outage', 'Best pizza in Lisbon'));
    assert.ok(titleMatches('CrowdStrike Falcon update crash', 'How the CrowdStrike update crashed 8.5M Windows PCs | Falcon explained', 'CrowdStrike'));
    assert.ok(!titleMatches('CrowdStrike Falcon update crash', 'Top 10 antivirus tools', 'CrowdStrike'));
  });
  test('html to text keeps article content and drops scripts', () => {
    const { title, text } = htmlToText('<html><head><title>Post &amp; mortem</title><script>evil()</script></head><body><nav>menu</nav><article><h2>What happened</h2><p>The &quot;DNS&quot; failed.</p><ul><li>one</li></ul></article></body></html>');
    assert.equal(title, 'Post & mortem');
    assert.match(text, /## What happened/);
    assert.match(text, /The "DNS" failed\./);
    assert.ok(!text.includes('evil'));
    assert.ok(!text.includes('menu'));
  });
});

// A generated incident built from a real seed file, renamed so it isn't a duplicate.
function fakeGenerated(): GeneratedIncident {
  const d = yamlLoad(readFileSync('src/content/incidents/knight-capital-2012.yaml', 'utf8')) as Record<string, any>;
  return {
    ...d,
    title: 'Example Corp Half-Finished Rollout',
    tagline: 'A test fixture incident used by the pipeline tests.',
    date: '2026-03-04',
    companies: ['Example Corp'],
    technologies: ['Feature flags', 'Deployment'],
    sources_used: ['S1'],
    reviewer_notes: ['Fixture: nothing to check.'],
  } as GeneratedIncident;
}

describe('assemble + strict validation', () => {
  const docs: SourceDoc[] = [{ id: 'S1', url: 'https://blog.example.com/postmortem', title: 'Postmortem of the rollout incident', publisher: 'Example Corp', text: '...', official: true }];
  test('a well-formed entry passes the site schema', () => {
    const obj = assemble('example-corp-rollout-2026', fakeGenerated(), docs, []);
    assert.deepEqual(validateIncident(obj), []);
    assert.equal((obj.sources as any[])[0].type, 'postmortem');
    assert.equal(obj.status, 'published');
    assert.equal(obj.reviewed_by_owner, false);
  });
  test('normalize drops unknown connections and renumbers steps', () => {
    const g = fakeGenerated();
    g.replay_steps[0].connections.push('Nonexistent part');
    g.replay_steps[1].order = 99;
    const n = normalize(g);
    assert.ok(!n.replay_steps[0].connections.includes('Nonexistent part'));
    assert.deepEqual(n.replay_steps.map((s) => s.order), n.replay_steps.map((_, i) => i + 1));
  });
  test('problems needing judgement are reported, not silently fixed', () => {
    const g = fakeGenerated();
    g.replay_steps.forEach((s) => (s.quick = false));
    g.quiz[0].answer = 9;
    const errors = validateIncident(assemble('x-2026', g, docs, []));
    assert.ok(errors.some((e) => e.includes('quick')));
    assert.ok(errors.some((e) => e.includes('answer')));
  });
});

describe('writing session end to end (stubbed fetch, fixture draft)', () => {
  const realFetch = globalThis.fetch;
  const page = (title: string) => `<html><head><title>${title}</title></head><body><article><p>${'The rollout reached seven of eight servers. '.repeat(40)}</p></article></body></html>`;
  let tmp: string;
  beforeEach(() => {
    tmp = mkdtempSync(join(tmpdir(), 'brokeprod-'));
    process.env.PIPELINE_WORK_DIR = join(tmp, 'work');
    process.env.PIPELINE_OUT_DIR = join(tmp, 'out');
    process.env.PIPELINE_PROGRESS_PATH = join(tmp, 'progress.json');
    globalThis.fetch = (async (url: string | URL) => {
      const u = String(url);
      if (u.includes('missing')) return new Response('nope', { status: 404 });
      if (u.includes('youtube.com/oembed')) return Response.json({ title: 'Example Corp rollout, explained', author_name: 'Talks Channel' });
      const title = u.includes('bleeping') ? 'Example Corp rollout outage | BleepingComputer' : u.includes('theregister') ? 'Example Corp rollout fail | The Register' : 'Postmortem: Example Corp rollout incident';
      return new Response(page(title), { status: 200, headers: { 'content-type': 'text/html' } });
    }) as typeof fetch;
  });
  afterEach(() => {
    globalThis.fetch = realFetch;
    delete process.env.PIPELINE_WORK_DIR;
    delete process.env.PIPELINE_OUT_DIR;
    delete process.env.PIPELINE_PROGRESS_PATH;
  });
  const writeDraft = (slug: string, g: GeneratedIncident) => writeFileSync(join(workDir(slug), 'draft.yaml'), yamlDump(g, { lineWidth: -1 }));

  test('sources: saves fetched text, detects official pages, applies the facts rule', async () => {
    const one = await addSource('ex', 'https://www.bleepingcomputer.com/news/example/');
    assert.ok(one.ok);
    assert.match(one.message, /NOT met/);
    const two = await addSource('ex', 'https://www.theregister.com/2026/03/04/example/');
    assert.match(two.message, /Facts rule: met/);
    assert.ok(existsSync(join(workDir('ex'), 'S2.md')));
    assert.equal((await addSource('ex', 'https://missing.example.com/x')).ok, false);
    const official = await addSource('ex2', 'https://blog.cloudflare.com/example-postmortem/');
    assert.match(official.message, /official, /);
  });

  test('go deeper links: only live pages from known hosts, YouTube checked via oEmbed', async () => {
    await addSource('ex', 'https://blog.cloudflare.com/example-postmortem/');
    assert.equal((await addLink('ex', 'https://random-blog.example.net/post')).ok, false);
    assert.equal((await addLink('ex', 'https://www.theregister.com/missing/page')).ok, false);
    assert.ok((await addLink('ex', 'https://www.bleepingcomputer.com/news/example/')).ok);
    const v = await addLink('ex', 'https://youtu.be/abcdefgh123');
    assert.ok(v.ok, v.message);
    assert.equal((await addLink('ex', 'https://blog.cloudflare.com/example-postmortem/')).ok, false, 'a source is not also a link');
  });

  test('finish: reports problems for a broken draft, then validates a fixed one (dry run)', async () => {
    await addSource('ex', 'https://blog.example.com/postmortem', true);
    const broken = fakeGenerated();
    broken.replay_steps.forEach((s) => (s.quick = false));
    broken.sources_used = ['S1', 'S9'];
    writeDraft('ex', broken);
    let r = await finish('ex', { dryRun: true });
    assert.equal(r.status, 'invalid');
    assert.ok(r.problems.some((p) => p.includes('S9')));
    broken.sources_used = ['S1'];
    writeDraft('ex', broken);
    r = await finish('ex', { dryRun: true });
    assert.ok(r.problems.some((p) => p.includes('quick')), r.problems.join('; '));
    writeDraft('ex', fakeGenerated());
    writeJson(join(workDir('ex'), 'links.json'), [{ title: 'Never Gonna Give You Up', url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ', type: 'video', source: 'YouTube', checked: '2026-01-01' }]);
    r = await finish('ex', { dryRun: true });
    assert.ok(r.problems.some((p) => p.includes('unrelated')), 'off-topic links are rejected');
    writeJson(join(workDir('ex'), 'links.json'), [{ title: 'Example Corp half-finished rollout explained', url: 'https://www.youtube.com/watch?v=abcdefgh123', type: 'video', source: 'YouTube', checked: '2026-01-01' }]);
    r = await finish('ex', { dryRun: true });
    assert.equal(r.status, 'written', r.problems.join('; '));
    assert.equal(r.id, 'example-corp-half-finished-rollout-2026');
  });

  test('finish: refuses to write without the facts rule, and catches duplicates', async () => {
    await addSource('thin', 'https://www.bleepingcomputer.com/news/example/');
    writeDraft('thin', fakeGenerated());
    assert.match((await finish('thin', { dryRun: true })).problems[0], /Facts rule/);
    await addSource('dup', 'https://blog.example.com/postmortem', true);
    const g = fakeGenerated();
    g.title = "Knight Capital's $460 Million Deploy";
    g.companies = ['Knight Capital'];
    g.date = '2012-08-01';
    writeDraft('dup', g);
    const r = await finish('dup', { dryRun: true });
    assert.equal(r.status, 'duplicate');
    assert.equal(r.id, 'knight-capital-2012');
  });

  test('decisions: watch carries the feed item forward, backfill entries are marked done', () => {
    const statePath = join(tmp, 'state.json');
    saveState(emptyState(), statePath);
    const news = item({ id: 'bc:1', title: 'Big Corp outage', url: 'https://www.bleepingcomputer.com/news/big/' });
    const queue = [{ key: 'example.com/pm', name: 'Example: thing broke', url: 'https://example.com/pm', hint: '', origin: "Dan Luu's post-mortems list" }];
    writeJson(join(tmp, 'out', 'candidates.json'), {
      max: 3,
      candidates: [{ key: 'bc:1', origin: 'news', name: news.title, url: news.url, official: false, hint: '', item: news }, ...backfillCandidates(queue, {}, 1)],
    });
    decide('bc:1', { status: 'watch', name: news.title, reason: 'No postmortem yet.' }, statePath);
    decide('bc:1', { status: 'watch', name: news.title, reason: 'Still nothing.' }, statePath);
    const st = loadState(statePath);
    assert.equal(st.watch.length, 1);
    assert.equal(st.watch[0].attempts, 2);
    decide('example.com/pm', { status: 'skipped', name: 'Example', reason: 'Trivial.' }, statePath);
    assert.equal(JSON.parse(readFileSync(join(tmp, 'progress.json'), 'utf8'))['example.com/pm'].status, 'skipped');
    assert.equal(loadOutcomes().length, 2, 'one summary row per candidate');
    assert.equal(backfillCandidates(queue, { 'example.com/pm': { status: 'skipped', at: '', reason: '' } }, 1).length, 0);
  });
});

describe('social drafts', () => {
  test('every incident gets an X post within 280 characters and a LinkedIn post with its link', () => {
    for (const f of readdirSync('src/content/incidents')) {
      const d = yamlLoad(readFileSync(`src/content/incidents/${f}`, 'utf8')) as SocialInput;
      const x = xPost(d);
      assert.ok(xLength(x) <= 280, `${d.id}: X post is ${xLength(x)} characters`);
      assert.ok(x.includes(incidentUrl(d.id)) && linkedinPost(d).includes(incidentUrl(d.id)), `${d.id}: link missing`);
    }
  });
});

describe('email signup', () => {
  // A fake D1: remembers emails, reports changes like D1's INSERT OR IGNORE.
  function fakeDb(fail = false) {
    const rows = new Map<string, unknown[]>();
    const db: SignupDb = {
      prepare: () => ({
        bind: (...v: unknown[]) => ({
          run: async () => {
            if (fail) throw new Error('db down');
            if (rows.has(v[0] as string)) return { meta: { changes: 0 } };
            rows.set(v[0] as string, v);
            return { meta: { changes: 1 } };
          },
        }),
      }),
    };
    return { db, rows };
  }
  test('adds, de-duplicates case-insensitively, and records the page', async () => {
    const { db, rows } = fakeDb();
    assert.equal((await subscribe(db, { email: ' Dev@Example.com ', source: '/incidents/x/' })).status, 'added');
    assert.equal((await subscribe(db, { email: 'dev@example.com' })).status, 'already');
    assert.deepEqual(rows.get('dev@example.com')?.[2], '/incidents/x/');
  });
  test('rejects bad input, swallows bots, survives a database error', async () => {
    const { db, rows } = fakeDb();
    assert.equal((await subscribe(db, { email: 'not-an-email' })).status, 'invalid');
    assert.equal((await subscribe(db, { email: 'bot@example.com', website: 'http://spam' })).ok, true);
    assert.equal(rows.size, 0, 'honeypot submissions are not stored');
    assert.equal((await subscribe(fakeDb(true).db, { email: 'a@example.com' })).status, 'error');
    assert.equal(normalizeEmail('a@b'), null);
    assert.equal(safePath('https://evil.example/'), '/');
    assert.equal(safePath('/explore/'), '/explore/');
  });
});
