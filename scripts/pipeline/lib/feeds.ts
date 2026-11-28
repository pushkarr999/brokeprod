// Feed definitions (spec section 9) and readers. Every URL here was checked to return a
// machine-readable feed. Sources without a usable feed (e.g. Fastly, Atlassian) are left out
// rather than guessed; add them here when one is found.
import { XMLParser } from 'fast-xml-parser';
import { fetchText, htmlToText, decodeEntities } from './http.ts';

export type FeedKind = 'rss' | 'gcp-incidents' | 'cisa-kev' | 'aws-pes' | 'github-advisories';

export interface Feed {
  id: string;
  name: string;
  url: string;
  kind: FeedKind;
  /** official = the publisher is the affected vendor or a government authority */
  official: boolean;
  /** rough category hint for the filter */
  lean: 'outage' | 'security' | 'mixed';
}

export const FEEDS: Feed[] = [
  { id: 'cloudflare', name: 'Cloudflare Blog', url: 'https://blog.cloudflare.com/rss/', kind: 'rss', official: true, lean: 'mixed' },
  { id: 'gcp', name: 'Google Cloud Service Health', url: 'https://status.cloud.google.com/incidents.json', kind: 'gcp-incidents', official: true, lean: 'outage' },
  { id: 'aws-pes', name: 'AWS Post-Event Summaries', url: 'https://aws.amazon.com/premiumsupport/technology/pes/', kind: 'aws-pes', official: true, lean: 'outage' },
  { id: 'github-availability', name: 'GitHub Availability Reports', url: 'https://github.blog/tag/github-availability-report/feed/', kind: 'rss', official: true, lean: 'outage' },
  { id: 'meta-eng', name: 'Engineering at Meta', url: 'https://engineering.fb.com/feed/', kind: 'rss', official: true, lean: 'mixed' },
  { id: 'slack-status', name: 'Slack Status', url: 'https://slack-status.com/feed/rss', kind: 'rss', official: true, lean: 'outage' },
  { id: 'azure-status', name: 'Azure Status', url: 'https://azure.status.microsoft/en-us/status/feed/', kind: 'rss', official: true, lean: 'outage' },
  { id: 'cisa-kev', name: 'CISA Known Exploited Vulnerabilities', url: 'https://www.cisa.gov/sites/default/files/feeds/known_exploited_vulnerabilities.json', kind: 'cisa-kev', official: true, lean: 'security' },
  { id: 'ghsa', name: 'GitHub Security Advisories (critical)', url: 'https://api.github.com/advisories?type=reviewed&severity=critical&per_page=100', kind: 'github-advisories', official: true, lean: 'security' },
  { id: 'bleepingcomputer', name: 'BleepingComputer', url: 'https://www.bleepingcomputer.com/feed/', kind: 'rss', official: false, lean: 'security' },
  { id: 'therecord', name: 'The Record', url: 'https://therecord.media/feed/', kind: 'rss', official: false, lean: 'security' },
];

export interface FeedItem {
  /** stable id: feed id + guid/link */
  id: string;
  feed: string;
  feedName: string;
  official: boolean;
  title: string;
  url: string;
  /** ISO date-time, or null when the source has no dates */
  published: string | null;
  summary: string;
  /** extra structured hints, e.g. CVE ids or CVSS */
  meta: Record<string, string | number | boolean>;
}

const xml = new XMLParser({ ignoreAttributes: false, attributeNamePrefix: '@_', textNodeName: '#text' });
const text = (v: unknown): string => {
  if (v == null) return '';
  if (typeof v === 'string' || typeof v === 'number') return String(v);
  if (typeof v === 'object' && '#text' in (v as object)) return String((v as Record<string, unknown>)['#text']);
  return '';
};
const asArray = <T,>(v: T | T[] | undefined): T[] => (v == null ? [] : Array.isArray(v) ? v : [v]);
const clean = (s: string, max = 600) => htmlToText(`<div>${decodeEntities(s)}</div>`).text.slice(0, max);
const toISO = (d: string) => { const t = Date.parse(d); return Number.isNaN(t) ? null : new Date(t).toISOString(); };

export function parseRss(body: string, feed: Feed): FeedItem[] {
  const doc = xml.parse(body);
  if (doc.rss?.channel) {
    return asArray(doc.rss.channel.item).map((it: Record<string, unknown>) => {
      const link = text(it.link) || text(it.guid);
      return {
        id: `${feed.id}:${text(it.guid) || link}`,
        feed: feed.id, feedName: feed.name, official: feed.official,
        title: decodeEntities(text(it.title)).trim(),
        url: link.trim(),
        published: toISO(text(it.pubDate) || text(it['dc:date'])),
        summary: clean(text(it.description) || text(it['content:encoded'])),
        meta: {},
      };
    });
  }
  if (doc.feed?.entry) {
    return asArray(doc.feed.entry).map((e: Record<string, unknown>) => {
      const links = asArray(e.link as Record<string, string> | Record<string, string>[]);
      const href = (links.find((l) => !l['@_rel'] || l['@_rel'] === 'alternate') ?? links[0])?.['@_href'] ?? '';
      return {
        id: `${feed.id}:${text(e.id) || href}`,
        feed: feed.id, feedName: feed.name, official: feed.official,
        title: decodeEntities(text(e.title)).trim(),
        url: href,
        published: toISO(text(e.published) || text(e.updated)),
        summary: clean(text(e.summary) || text(e.content)),
        meta: {},
      };
    });
  }
  return [];
}

export function parseGcp(body: string, feed: Feed): FeedItem[] {
  const list = JSON.parse(body) as Array<Record<string, unknown>>;
  return list.map((i) => ({
    id: `${feed.id}:${i.id}`,
    feed: feed.id, feedName: feed.name, official: true,
    title: `Google Cloud: ${String(i.external_desc ?? '').trim()}`,
    url: `https://status.cloud.google.com/${String(i.uri ?? `incidents/${i.id}`)}`,
    published: toISO(String(i.begin ?? i.created ?? '')),
    summary: `${i.service_name ?? ''}; severity ${i.severity ?? 'unknown'}; impact ${i.status_impact ?? ''}; began ${i.begin ?? ''}; ended ${i.end ?? 'ongoing'}`,
    meta: { severity: String(i.severity ?? ''), ended: Boolean(i.end) },
  }));
}

export function parseKev(body: string, feed: Feed): FeedItem[] {
  const doc = JSON.parse(body) as { vulnerabilities: Array<Record<string, string>> };
  return doc.vulnerabilities.map((v) => ({
    id: `${feed.id}:${v.cveID}`,
    feed: feed.id, feedName: feed.name, official: true,
    title: `${v.cveID}: ${v.vulnerabilityName}`,
    url: `https://nvd.nist.gov/vuln/detail/${v.cveID.toLowerCase()}`,
    published: toISO(v.dateAdded),
    summary: v.shortDescription,
    meta: { cve: v.cveID, vendor: v.vendorProject, product: v.product, kev: true, ransomware: v.knownRansomwareCampaignUse === 'Known' },
  }));
}

export function parseAwsPes(body: string, feed: Feed): FeedItem[] {
  const ids = [...new Set([...body.matchAll(/href="(?:https:\/\/aws\.amazon\.com)?\/message\/([0-9a-z-]+)\/?"/gi)].map((m) => m[1]))];
  return ids.map((id) => ({
    id: `${feed.id}:${id}`,
    feed: feed.id, feedName: feed.name, official: true,
    title: `AWS Post-Event Summary ${id}`,
    url: `https://aws.amazon.com/message/${id}/`,
    published: null, // the index page has no dates; new ids are detected via state.undatedSeen
    summary: '',
    meta: {},
  }));
}

export function parseGhsa(body: string, feed: Feed): FeedItem[] {
  const list = JSON.parse(body) as Array<Record<string, unknown>>;
  return list.map((a) => {
    const cvss = (a.cvss as { score?: number } | null)?.score ?? 0;
    return {
      id: `${feed.id}:${a.ghsa_id}`,
      feed: feed.id, feedName: feed.name, official: true,
      title: `${a.cve_id ?? a.ghsa_id}: ${String(a.summary ?? '').trim()}`,
      url: String(a.html_url),
      published: toISO(String(a.published_at ?? '')),
      summary: String(a.description ?? a.summary ?? '').slice(0, 600),
      meta: { cve: String(a.cve_id ?? ''), cvss },
    };
  });
}

const PARSERS: Record<FeedKind, (body: string, feed: Feed) => FeedItem[]> = {
  rss: parseRss, 'gcp-incidents': parseGcp, 'cisa-kev': parseKev, 'aws-pes': parseAwsPes, 'github-advisories': parseGhsa,
};

export async function readFeed(feed: Feed): Promise<{ items: FeedItem[]; error?: string }> {
  const accept = feed.kind === 'github-advisories' ? 'application/vnd.github+json' : undefined;
  const res = await fetchText(feed.url, { accept });
  if (!res.ok) return { items: [], error: `HTTP ${res.status}` };
  try {
    return { items: PARSERS[feed.kind](res.body, feed).filter((i) => i.url && i.title) };
  } catch (e) {
    return { items: [], error: `parse failed: ${(e as Error).message}` };
  }
}
