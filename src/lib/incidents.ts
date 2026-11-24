import { getCollection, type CollectionEntry } from 'astro:content';
import { marked } from 'marked';
import { ERAS, eraOf, TYPE_META, type IncidentType } from './taxonomy.ts';

export type IncidentEntry = CollectionEntry<'incidents'>;

/** Published incidents, oldest first. */
export async function getIncidents(): Promise<IncidentEntry[]> {
  const all = await getCollection('incidents', (e) => e.data.status === 'published');
  return all.sort((a, b) => a.data.date.localeCompare(b.data.date));
}

export function md(src: string): string {
  return marked.parse(src, { async: false }) as string;
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
export function formatDate(date: string, precision: 'day' | 'month'): string {
  const [y, m, d] = date.split('-');
  const month = MONTHS[Number(m) - 1];
  return precision === 'day' ? `${Number(d)} ${month} ${y}` : `${month} ${y}`;
}

export function year(date: string) {
  return Number(date.slice(0, 4));
}

/** Rough reading time in minutes for a block of markdown. */
export function minutes(text: string): number {
  return Math.max(1, Math.ceil(text.split(/\s+/).length / 200));
}

/** Incidents sharing the most root causes (then technologies) with this one. */
export function related(entry: IncidentEntry, all: IncidentEntry[], n = 3): IncidentEntry[] {
  const rc = new Set(entry.data.root_causes);
  const tech = new Set(entry.data.technologies.map((t) => t.toLowerCase()));
  return all
    .filter((e) => e.id !== entry.id)
    .map((e) => ({
      e,
      score:
        e.data.root_causes.filter((r) => rc.has(r)).length * 3 +
        e.data.technologies.filter((t) => tech.has(t.toLowerCase())).length +
        (e.data.type === entry.data.type ? 1 : 0),
    }))
    .filter((x) => x.score >= 3)
    .sort((a, b) => b.score - a.score || b.e.data.severity - a.e.data.severity)
    .slice(0, n)
    .map((x) => x.e);
}

export function typeMeta(t: IncidentType) {
  return TYPE_META[t];
}

export { ERAS, eraOf, TYPE_META };
