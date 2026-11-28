// Existing incidents on disk, and duplicate detection against them.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { load as yamlLoad } from 'js-yaml';

export const INCIDENT_DIR = 'src/content/incidents';

export interface Existing {
  id: string;
  title: string;
  date: string;
  type: string;
  companies: string[];
  technologies: string[];
  urls: string[];
  cves: string[];
}

const CVE = /CVE-\d{4}-\d{4,7}/gi;

export function loadExisting(dir = INCIDENT_DIR): Existing[] {
  return readdirSync(dir)
    .filter((f) => f.endsWith('.yaml'))
    .map((f) => {
      const d = yamlLoad(readFileSync(join(dir, f), 'utf8')) as Record<string, unknown>;
      const links = [...((d.sources as { url: string }[]) ?? []), ...((d.go_deeper as { url: string }[]) ?? [])];
      const blob = JSON.stringify(d);
      return {
        id: String(d.id),
        title: String(d.title),
        date: String(d.date instanceof Date ? d.date.toISOString().slice(0, 10) : d.date),
        type: String(d.type),
        companies: (d.companies as string[]) ?? [],
        technologies: (d.technologies as string[]) ?? [],
        urls: links.map((l) => normalizeUrl(l.url)),
        cves: [...new Set((blob.match(CVE) ?? []).map((c) => c.toUpperCase()))],
      };
    });
}

export function normalizeUrl(u: string): string {
  try {
    const x = new URL(u);
    x.hash = '';
    x.search = '';
    return (x.hostname.replace(/^www\./, '') + x.pathname.replace(/\/+$/, '')).toLowerCase();
  } catch {
    return u.toLowerCase();
  }
}

const STOP = new Set('the a an of on in to for and or with from by at is was are be via its it this that new how why what as into after over up down out global major'.split(' '));
export function tokens(s: string): Set<string> {
  return new Set(
    s.toLowerCase().replace(/[^a-z0-9 ]+/g, ' ').split(/\s+/).filter((w) => w.length > 2 && !STOP.has(w)),
  );
}
export function jaccard(a: Set<string>, b: Set<string>): number {
  if (!a.size || !b.size) return 0;
  let inter = 0;
  for (const t of a) if (b.has(t)) inter++;
  return inter / (a.size + b.size - inter);
}

/**
 * Returns the id of an existing incident this candidate most likely duplicates, or null.
 * Matches on: same source URL, same CVE, or similar title with a shared company and a nearby date.
 */
export function findDuplicate(
  cand: { title: string; url?: string; urls?: string[]; text?: string; date?: string | null },
  existing: Existing[],
): string | null {
  const urls = [cand.url, ...(cand.urls ?? [])].filter(Boolean).map((u) => normalizeUrl(u!));
  const cves = new Set(((cand.title + ' ' + (cand.text ?? '')).match(CVE) ?? []).map((c) => c.toUpperCase()));
  const tt = tokens(cand.title);
  const year = cand.date ? Number(cand.date.slice(0, 4)) : null;
  for (const e of existing) {
    if (urls.some((u) => e.urls.includes(u))) return e.id;
    if (e.cves.some((c) => cves.has(c)) && cves.size > 0 && cves.size <= 3) return e.id;
    const sim = jaccard(tt, tokens(`${e.title} ${e.companies.join(' ')}`));
    const sharesCompany = e.companies.some((c) => tt.has(c.toLowerCase().split(/\s+/)[0]));
    const nearDate = year === null || Math.abs(Number(e.date.slice(0, 4)) - year) <= 1;
    if (sim >= 0.5 || (sim >= 0.3 && sharesCompany && nearDate)) return e.id;
  }
  return null;
}

/** URL-safe id like "aws-us-east-1-2025" (spec section 11). */
export function slugify(title: string, date: string, taken: Set<string>): string {
  const year = date.slice(0, 4);
  const base = title
    .toLowerCase()
    .replace(/\(cve-\d{4}-\d+\)/g, '')
    .replace(/['’]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .split('-')
    .filter((w) => w && !['the', 'a', 'an', 'of'].includes(w))
    .slice(0, 7)
    .join('-');
  let id = `${base}-${year}`.replace(/-+/g, '-');
  let n = 2;
  while (taken.has(id)) id = `${base}-${year}-${n++}`;
  return id;
}
