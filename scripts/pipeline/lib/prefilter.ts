// Cheap heuristic filter (spec section 10, step 2) that runs before any paid model call.
// It keeps items that look like major incidents: big company, wide impact, CVSS 9+, on CISA KEV,
// or an official postmortem.
import type { FeedItem } from './feeds.ts';

const BIG = [
  'aws', 'amazon', 'google', 'gcp', 'microsoft', 'azure', 'cloudflare', 'github', 'meta', 'facebook', 'instagram', 'whatsapp',
  'apple', 'icloud', 'slack', 'fastly', 'akamai', 'crowdstrike', 'okta', 'atlassian', 'oracle', 'ibm', 'cisco', 'fortinet',
  'palo alto', 'ivanti', 'citrix', 'vmware', 'broadcom', 'salesforce', 'openai', 'anthropic', 'zoom', 'discord', 'x.com',
  'twitter', 'linkedin', 'netflix', 'spotify', 'paypal', 'stripe', 'shopify', 'npm', 'pypi', 'docker', 'kubernetes',
  'linux', 'windows', 'chrome', 'android', 'ios', 'openssl', 'openssh', 'apache', 'nginx', 'exchange', 'sharepoint',
  'ticketmaster', 'at&t', 'verizon', 't-mobile', 'unitedhealth', 'change healthcare', 'snowflake', 'moveit', 'solarwinds',
];
const INCIDENT_WORDS = [
  'outage', 'post-incident', 'postmortem', 'post-mortem', 'root cause', 'incident report', 'disruption', 'went down',
  'downtime', 'degraded', 'breach', 'ransomware', 'hacked', 'compromise', 'compromised', 'zero-day', '0-day', 'exploited',
  'actively exploited', 'backdoor', 'supply chain', 'supply-chain', 'malicious package', 'worm', 'data leak', 'stolen',
  'extortion', 'wiper', 'remote code execution', 'rce',
];
const NOISE = ['webinar', 'how to', 'deal', 'sale', 'discount', 'podcast', 'week in review', 'roundup', 'hiring', 'announces', 'launch', 'introducing', 'now available'];

export interface Scored { item: FeedItem; score: number; reasons: string[] }

export function scoreItem(item: FeedItem): Scored {
  const t = `${item.title} ${item.summary}`.toLowerCase();
  const reasons: string[] = [];
  let score = 0;
  if (item.meta.kev) { score += 3; reasons.push('on CISA KEV'); }
  if (Number(item.meta.cvss) >= 9) { score += 2; reasons.push(`CVSS ${item.meta.cvss}`); }
  if (item.feed === 'gcp') {
    if (item.meta.severity === 'high') { score += 3; reasons.push('GCP high severity'); }
    else if (item.meta.severity === 'medium') { score += 1; reasons.push('GCP medium severity'); }
  }
  if (item.feed === 'aws-pes') { score += 4; reasons.push('new AWS post-event summary'); }
  if (item.feed === 'github-availability') { score += 1; reasons.push('GitHub availability report'); }
  const big = BIG.filter((b) => new RegExp(`(^|[^a-z])${b.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}([^a-z]|$)`).test(t));
  if (big.length) { score += Math.min(2, big.length); reasons.push(`big name: ${big.slice(0, 3).join(', ')}`); }
  const words = INCIDENT_WORDS.filter((w) => t.includes(w));
  if (words.length) { score += Math.min(3, words.length); reasons.push(`incident words: ${words.slice(0, 3).join(', ')}`); }
  if (item.official && words.length) { score += 1; reasons.push('official source'); }
  if (NOISE.some((n) => t.includes(n))) { score -= 2; reasons.push('looks like non-incident content'); }
  return { item, score, reasons };
}

/** Keep the strongest candidates. KEV and advisory items need a big name too, or there would be dozens a week. */
export function prefilter(items: FeedItem[], minScore = 4, cap = 40): Scored[] {
  return items
    .map(scoreItem)
    .filter((s) => s.score >= minScore)
    .filter((s) => !(['cisa-kev', 'ghsa'].includes(s.item.feed) && !s.reasons.some((r) => r.startsWith('big name'))))
    .sort((a, b) => b.score - a.score)
    .slice(0, cap);
}

export function withinDays(item: FeedItem, days: number, now = new Date()): boolean {
  if (!item.published) return true;
  return now.getTime() - Date.parse(item.published) <= days * 86400000;
}
