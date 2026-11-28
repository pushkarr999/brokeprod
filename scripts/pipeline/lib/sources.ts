// Source documents and link rules (spec sections 8-10).
// Every URL is fetched before use; nothing is written from a page that wasn't fetched.
import { fetchText, htmlToText, hostname } from './http.ts';
import { tokens, jaccard } from './existing.ts';
import type { SourceDoc } from './work.ts';

/** Vendors, status pages and authorities whose pages count as official postmortems/advisories. */
const OFFICIAL_HOSTS = [
  'cloudflare.com', 'aws.amazon.com', 'cloud.google.com', 'status.cloud.google.com', 'azure.microsoft.com', 'azure.status.microsoft',
  'learn.microsoft.com', 'msrc.microsoft.com', 'microsoft.com', 'github.blog', 'githubstatus.com', 'engineering.fb.com', 'about.fb.com',
  'slack.engineering', 'slack-status.com', 'fastly.com', 'atlassian.com', 'crowdstrike.com', 'okta.com', 'oracle.com', 'apple.com',
  'support.apple.com', 'blog.google', 'security.googleblog.com', 'googleprojectzero.blogspot.com', 'projectzero.google', 'openssl.org',
  'apache.org', 'kernel.org', 'openwall.com', 'cisa.gov', 'nvd.nist.gov', 'kb.cert.org', 'ncsc.gov.uk', 'sec.gov', 'ftc.gov', 'justice.gov',
  'nao.org.uk', 'gitlab.com', 'about.gitlab.com', 'discord.com', 'blog.x.com', 'heroku.com', 'stripe.com', 'shopify.engineering',
  'netflixtechblog.com', 'dropbox.tech', 'npmjs.com', 'blog.npmjs.org', 'pypi.org', 'blog.pypi.org', 'docker.com', 'kubernetes.io',
];
/** Established outlets whose reporting counts as solid (two independent ones are enough). */
const REPUTABLE_HOSTS = [
  'bleepingcomputer.com', 'therecord.media', 'krebsonsecurity.com', 'arstechnica.com', 'theregister.com', 'wired.com', 'reuters.com',
  'apnews.com', 'bbc.co.uk', 'bbc.com', 'techcrunch.com', 'securityweek.com', 'theverge.com', 'nytimes.com', 'washingtonpost.com',
  'ft.com', 'bloomberg.com', 'cnbc.com', 'zdnet.com', 'darkreading.com', 'thehackernews.com', 'wikipedia.org', 'en.wikipedia.org',
  'mandiant.com', 'unit42.paloaltonetworks.com', 'blog.talosintelligence.com', 'microsoft.com', 'socket.dev', 'stepsecurity.io',
  'wiz.io', 'sentinelone.com', 'rapid7.com', 'tenable.com', 'datadoghq.com', 'thousandeyes.com', 'kentik.com',
];
const hostIn = (host: string, list: string[]) => list.some((h) => host === h || host.endsWith(`.${h}`));
export const isOfficialUrl = (url: string, extra: string[] = []) => hostIn(hostname(url), [...OFFICIAL_HOSTS, ...extra]);
export const isReputableUrl = (url: string) => hostIn(hostname(url), REPUTABLE_HOSTS);

/** The original URL inside a Wayback Machine snapshot link, or the URL itself. */
export function unwrapArchive(url: string): string {
  const m = url.match(/^https?:\/\/web\.archive\.org\/web\/[^/]+\/(https?:\/\/.+)$/);
  return m ? m[1] : url;
}

/**
 * First-party check for curated postmortem lists: the page is on a known official host, or the
 * company's name appears in the host (e.g. allegro.tech for "Allegro"), including archived copies.
 */
export function isFirstParty(url: string, company: string): boolean {
  const orig = unwrapArchive(url);
  if (isOfficialUrl(orig)) return true;
  const host = hostname(orig).replace(/[^a-z0-9]/g, '');
  const word = company.toLowerCase().replace(/[^a-z0-9 ]/g, '').split(/\s+/).filter((w) => w.length >= 3)[0];
  return !!word && host.includes(word);
}

export function publisherFor(url: string, title = ''): string {
  const h = hostname(url);
  const fromTitle = title.split(/\s[|–—-]\s/).pop()?.trim();
  if (fromTitle && fromTitle.length <= 40 && fromTitle !== title) return fromTitle;
  return h;
}

const MAX_DOC_CHARS = Number(process.env.PIPELINE_MAX_DOC_CHARS || 40000);

/** Fetch a page and turn it into a source document, or null if it isn't usable. */
export async function fetchDoc(url: string, id: string, official: boolean, fallbackTitle = ''): Promise<SourceDoc | null> {
  const res = await fetchText(url);
  if (!res.ok || !/html|text|xml/i.test(res.contentType)) return null;
  const { title, text } = htmlToText(res.body);
  if (text.length < 600) return null;
  const truncated = text.length > MAX_DOC_CHARS;
  return {
    id,
    url: res.finalUrl,
    title: title || fallbackTitle || res.finalUrl,
    publisher: publisherFor(res.finalUrl, title),
    text: truncated ? `${text.slice(0, MAX_DOC_CHARS)}\n[... document truncated at ${MAX_DOC_CHARS} characters ...]` : text,
    official,
  };
}

/** Rule from spec section 10 step 3: at least one official source, or two independent reputable outlets. */
export function factsSufficient(docs: Pick<SourceDoc, 'url' | 'official'>[]): boolean {
  if (docs.some((d) => d.official)) return true;
  const outlets = new Set(docs.filter((d) => isReputableUrl(d.url)).map((d) => hostname(d.url)));
  return outlets.size >= 2;
}

/** Relevance: the result title must share real words with the incident name. */
export function relevant(name: string, title: string, min = 0.2): boolean {
  const a = tokens(name);
  const b = tokens(title);
  let shared = 0;
  for (const t of a) if (b.has(t)) shared++;
  return shared >= 2 || jaccard(a, b) >= min;
}
