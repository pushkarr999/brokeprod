#!/usr/bin/env node
// Turn a draft into a published incident file. No AI here: it validates the draft against the
// strict site schema, checks for duplicates, attaches the saved sources and verified links,
// re-checks every link for HTTP 200, then writes src/content/incidents/<id>.yaml.
//
//   node scripts/pipeline/finish.ts <slug> [--key <candidate key>] [--dry-run]
//
// Exit 0: written (or a duplicate was recorded). Exit 1: problems listed; fix draft.yaml and re-run.
import { existsSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { load as yamlLoad } from 'js-yaml';
import { GeneratedIncident } from './lib/gen-schema.ts';
import { assemble, validateIncident, deadLinks, writeIncident, type Link } from './lib/assemble.ts';
import { loadExisting, findDuplicate, slugify, INCIDENT_DIR } from './lib/existing.ts';
import { factsSufficient, relevant } from './lib/sources.ts';
import { findVideos } from './lib/youtube.ts';
import { workDir, loadDocs, loadLinks, readJson, writeJson } from './lib/work.ts';
import { decide } from './lib/decisions.ts';

export interface FinishResult { ok: boolean; status: 'written' | 'duplicate' | 'invalid'; id?: string; path?: string; problems: string[] }

/** YAML turns unquoted dates into Date objects; the schema wants strings. */
function datesToStrings(v: unknown): unknown {
  if (v instanceof Date) return v.toISOString().slice(0, 10);
  if (Array.isArray(v)) return v.map(datesToStrings);
  if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, datesToStrings(x)]));
  return v;
}

export async function finish(slug: string, opts: { key?: string; dryRun?: boolean; checkLinks?: boolean } = {}): Promise<FinishResult> {
  const dir = workDir(slug);
  const draftPath = join(dir, 'draft.yaml');
  const fail = (problems: string[]): FinishResult => ({ ok: false, status: 'invalid', problems });
  if (!existsSync(draftPath)) return fail([`No draft at ${draftPath}.`]);

  let raw: unknown;
  try { raw = datesToStrings(yamlLoad(readFileSync(draftPath, 'utf8'))); } catch (e) {
    return fail([`draft.yaml is not valid YAML: ${(e as Error).message.split('\n')[0]}`]);
  }
  const parsed = GeneratedIncident.safeParse(raw);
  if (!parsed.success) return fail(parsed.error.issues.map((i) => `${i.path.join('.') || '(root)'}: ${i.message}`));
  const g = parsed.data;

  const docs = loadDocs(slug);
  if (!docs.length) return fail(['No sources saved. Use: node scripts/pipeline/source.ts add <slug> <url>']);
  if (!factsSufficient(docs)) return fail(['Facts rule not met (needs one official source or two established outlets). Record it as "watch" instead.']);
  const unknown = g.sources_used.filter((id) => !docs.some((d) => d.id === id));
  if (unknown.length) return fail([`sources_used lists ids that were not saved: ${unknown.join(', ')}`]);

  // A re-run replaces the file this slug produced last time instead of colliding with it.
  const previous = readJson<{ id?: string }>(join(dir, 'result.json'), {}).id;
  const existing = loadExisting().filter((e) => e.id !== previous);
  const dup = findDuplicate({ title: `${g.title} ${g.companies.join(' ')}`, date: g.date, urls: docs.map((d) => d.url) }, existing);
  if (dup) {
    if (!opts.dryRun) decide(opts.key, { status: 'duplicate', name: g.title, slug, reason: `Already covered by ${dup}.`, id: dup });
    return { ok: true, status: 'duplicate', id: dup, problems: [`Duplicate of existing incident ${dup}; nothing written.`] };
  }
  const id = slugify(g.title, g.date, new Set(existing.map((e) => e.id)));

  const links: Link[] = loadLinks(slug);
  if (!links.some((l) => l.type === 'video')) links.push(...(await findVideos(g.title, g.companies[0] ?? g.title.split(' ')[0])));
  // Live isn't enough: a link must also be about this incident (its title shares real words with it).
  const about = `${g.title} ${g.companies.join(' ')}`;
  const offTopic = links.filter((l) => !relevant(about, l.title, 0.15));
  const obj = assemble(id, g, docs, links);
  const problems = [
    ...validateIncident(obj),
    ...offTopic.map((l) => `Go deeper link looks unrelated to this incident, remove it from links.json: "${l.title}" (${l.url})`),
  ];
  if (problems.length) return fail(problems);
  if (opts.checkLinks !== false) {
    const dead = await deadLinks(obj as { sources: Link[]; go_deeper: Link[] });
    if (dead.length) return fail(dead.map((d) => `Dead link (remove it from links.json or replace the source): ${d}`));
  }

  if (opts.dryRun) return { ok: true, status: 'written', id, problems: [] };
  if (previous && previous !== id && existsSync(join(INCIDENT_DIR, `${previous}.yaml`))) rmSync(join(INCIDENT_DIR, `${previous}.yaml`));
  const path = writeIncident(obj);
  writeJson(join(dir, 'result.json'), { id, path });
  decide(opts.key, {
    status: 'written',
    name: g.title,
    slug,
    reason: 'Written from the saved sources and validated.',
    id,
    title: g.title,
    type: g.type,
    sources: (obj.sources as Link[]).map((s) => ({ title: s.title, url: s.url })),
    goDeeper: (obj.go_deeper as Link[]).length,
    reviewerNotes: g.reviewer_notes,
  });
  return { ok: true, status: 'written', id, path, problems: [] };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const slug = process.argv[2];
  const ki = process.argv.indexOf('--key');
  if (!slug || slug.startsWith('--')) { console.log('usage: finish.ts <slug> [--key <candidate key>] [--dry-run]'); process.exit(2); }
  const r = await finish(slug, { key: ki > -1 ? process.argv[ki + 1] : undefined, dryRun: process.argv.includes('--dry-run') });
  if (r.status === 'written') console.log(`OK: ${r.path ?? '(dry run)'} (id ${r.id})`);
  else if (r.status === 'duplicate') console.log(r.problems[0]);
  else { console.log(`Not written. Fix these in ${join(workDir(slug), 'draft.yaml')} and run finish again:`); r.problems.forEach((p) => console.log(`  - ${p}`)); }
  process.exit(r.ok ? 0 : 1);
}
