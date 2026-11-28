// Unit + integration tests for the pipeline. No network or API key needed:
// Claude is a fake and fetch is stubbed.  Run: npm run test:pipeline
import { test, describe, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { load as yamlLoad } from 'js-yaml';
import { parseRss, parseKev, parseGcp, parseGhsa, parseAwsPes, FEEDS, type FeedItem } from '../lib/feeds.ts';
import { scoreItem, prefilter } from '../lib/prefilter.ts';
import { loadExisting, findDuplicate, slugify } from '../lib/existing.ts';
import { parseDanluu, parseK8s } from '../backfill.ts';
import { factsSufficient, relevant, isFirstParty, unwrapArchive } from '../lib/sources.ts';
import { titleMatches } from '../lib/youtube.ts';
import { assemble, validateIncident, normalize } from '../lib/assemble.ts';
import { processCandidate } from '../lib/process.ts';
import { htmlToText } from '../lib/http.ts';
import type { ClaudeApi, SearchResult, SourceDoc } from '../lib/claude.ts';
import type { GeneratedIncident } from '../lib/gen-schema.ts';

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

describe('processCandidate end to end (fake Claude, stubbed fetch)', () => {
  const realFetch = globalThis.fetch;
  const page = (title: string) => `<html><head><title>${title}</title></head><body><article><p>${'The rollout reached seven of eight servers. '.repeat(40)}</p></article></body></html>`;
  beforeEach(() => {
    globalThis.fetch = (async (url: string | URL) => {
      const u = String(url);
      if (u.includes('missing')) return new Response('nope', { status: 404 });
      return new Response(page(u.includes('bleeping') ? 'Example Corp rollout outage | BleepingComputer' : 'Postmortem: Example Corp rollout incident'), { status: 200, headers: { 'content-type': 'text/html' } });
    }) as typeof fetch;
  });
  afterEach(() => { globalThis.fetch = realFetch; });

  function fakeClaude(results: SearchResult[], outputs: (GeneratedIncident | null)[]): ClaudeApi & { generateCalls: number } {
    const api = {
      generateCalls: 0,
      spentUsd: () => 0,
      triage: async () => ({ decisions: [] }),
      search: async () => results,
      generate: async () => ({ data: outputs[Math.min(api.generateCalls++, outputs.length - 1)], stop: 'end_turn' }),
    };
    return api;
  }

  test('writes (dry run) after one repair round, with sources and verified go-deeper links', async () => {
    const broken = fakeGenerated();
    broken.replay_steps.forEach((s) => (s.quick = false)); // fails the strict schema -> repair
    const claude = fakeClaude(
      [{ url: 'https://www.bleepingcomputer.com/news/example-corp-rollout-outage/', title: 'Example Corp rollout outage explained', pageAge: null }],
      [broken, fakeGenerated()],
    );
    const o = await processCandidate({ name: 'Example Corp rollout incident', seedUrl: 'https://blog.example.com/postmortem', seedOfficial: true }, claude, loadExisting(), { dryRun: true });
    assert.equal(o.status, 'written', o.reason);
    assert.equal(claude.generateCalls, 2);
    assert.equal(o.id, 'example-corp-half-finished-rollout-2026');
    assert.ok(o.sources!.some((s) => s.url === 'https://blog.example.com/postmortem'));
  });

  test('waits (watch) when there is no official source and only one outlet', async () => {
    const claude = fakeClaude([], [fakeGenerated()]);
    const o = await processCandidate({ name: 'Example Corp rollout incident', seedUrl: 'https://www.bleepingcomputer.com/news/x/', seedOfficial: false }, claude, loadExisting(), { dryRun: true });
    assert.equal(o.status, 'watch');
    assert.equal(claude.generateCalls, 0);
  });

  test('reports a duplicate instead of writing a second copy', async () => {
    const g = fakeGenerated();
    g.title = "Knight Capital's $460 Million Deploy";
    g.companies = ['Knight Capital'];
    g.date = '2012-08-01';
    const claude = fakeClaude([], [g]);
    const o = await processCandidate({ name: 'Knight Capital trading loss', seedUrl: 'https://blog.example.com/postmortem', seedOfficial: true }, claude, loadExisting(), { dryRun: true });
    assert.equal(o.status, 'duplicate');
  });
});
