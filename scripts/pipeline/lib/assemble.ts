// Turn model output + fetched sources + verified links into an incident file, and validate it
// with the same strict schema the site uses (spec section 10, step 6).
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { dump as yamlDump } from 'js-yaml';
import { incidentSchema } from '../../../src/lib/schema.ts';
import type { GeneratedIncident } from './gen-schema.ts';
import type { SourceDoc } from './claude.ts';
import { checkUrl, todayISO } from './http.ts';
import { INCIDENT_DIR } from './existing.ts';

export interface Link { title: string; url: string; type: 'postmortem' | 'article' | 'video' | 'report' | 'advisory'; source: string; checked: string }

const clean = (s: string) => s.replace(/\s+$/g, '').replace(/^\s+/g, '');

/** Safe, meaning-preserving fixes. Anything that needs judgement goes back to the model instead. */
export function normalize(g: GeneratedIncident): GeneratedIncident {
  const steps = g.replay_steps.map((s, i) => ({
    ...s,
    order: i + 1,
    component: s.component.replace(/,/g, ' ').replace(/\s+/g, ' ').trim(),
    connections: s.connections.map((c) => c.replace(/,/g, ' ').replace(/\s+/g, ' ').trim()),
  }));
  const names = new Set(steps.map((s) => s.component));
  return {
    ...g,
    title: clean(g.title),
    tagline: clean(g.tagline),
    companies: [...new Set(g.companies.map(clean).filter(Boolean))],
    technologies: [...new Set(g.technologies.map(clean).filter(Boolean))],
    root_causes: [...new Set(g.root_causes)],
    replay_steps: steps.map((s) => ({ ...s, connections: [...new Set(s.connections.filter((c) => names.has(c) && c !== s.component))] })),
    lessons: g.lessons.map(clean).filter(Boolean),
  };
}

export function classifyLink(doc: SourceDoc): Link['type'] {
  if (/gov|cisa|nvd|cert/i.test(doc.publisher) || /advisory|security bulletin|cve-/i.test(doc.title)) return 'advisory';
  if (doc.official) return /report|summary|post-?mortem|incident|outage/i.test(doc.title) ? 'postmortem' : 'report';
  return 'article';
}

export function assemble(
  id: string,
  g: GeneratedIncident,
  docs: SourceDoc[],
  goDeeper: Link[],
  checked = todayISO(),
): Record<string, unknown> {
  const n = normalize(g);
  const usedIds = new Set(n.sources_used);
  const used = docs.filter((d) => usedIds.has(d.id));
  const sources: Link[] = (used.length ? used : docs).map((d) => ({
    title: d.title || d.url,
    url: d.url,
    type: classifyLink(d),
    source: d.publisher,
    checked,
  }));
  const sourceUrls = new Set(sources.map((s) => s.url));
  return {
    id,
    title: n.title,
    tagline: n.tagline,
    date: n.date,
    date_precision: n.date_precision,
    type: n.type,
    companies: n.companies,
    technologies: n.technologies,
    root_causes: n.root_causes,
    severity: n.severity,
    difficulty: n.difficulty,
    depth_quick: n.depth_quick,
    depth_engineer: n.depth_engineer,
    depth_deep: n.depth_deep,
    replay_steps: n.replay_steps.map(({ order, time, component, component_kind, state, caption, connections, quick }) => ({
      order, time, component, component_kind, state, caption, connections, quick,
    })),
    impact: n.impact,
    lessons: n.lessons,
    interview_questions: n.interview_questions,
    quiz: n.quiz,
    go_deeper: goDeeper.filter((l) => !sourceUrls.has(l.url)),
    sources,
    status: 'published',
    reviewed_by_owner: false,
  };
}

export function validateIncident(obj: unknown): string[] {
  const r = incidentSchema.safeParse(obj);
  if (r.success) return [];
  return r.error.issues.map((i) => `${i.path.join('.') || '(root)'}: ${i.message}`);
}

/** Every source and go-deeper link must return HTTP 200 right now. */
export async function deadLinks(obj: { sources: Link[]; go_deeper: Link[] }): Promise<string[]> {
  const all = [...obj.sources, ...obj.go_deeper];
  const statuses = await Promise.all(all.map((l) => checkUrl(l.url)));
  return all.flatMap((l, i) => (statuses[i] === 200 ? [] : [`${l.url} (HTTP ${statuses[i]})`]));
}

export function writeIncident(obj: Record<string, unknown>, dir = INCIDENT_DIR): string {
  const path = join(dir, `${obj.id}.yaml`);
  writeFileSync(path, yamlDump(obj, { lineWidth: -1, noRefs: true }));
  return path;
}
