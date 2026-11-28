// The work folder for one incident being written: pipeline/work/<slug>/
//
//   sources.json   fetched source documents (metadata), each saved as S1.md, S2.md ...
//   links.json     verified "Go deeper" links
//   draft.yaml     the entry Claude writes from the saved sources
//   result.json    what finish.ts produced last time (so re-runs replace, not duplicate)
//
// Everything here is plain files so the same flow works in GitHub Actions and locally.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import type { Link } from './assemble.ts';

export interface SourceDoc { id: string; url: string; title: string; publisher: string; text: string; official: boolean }
export type SourceMeta = Omit<SourceDoc, 'text'> & { fetched: string; chars: number };

export const workRoot = () => process.env.PIPELINE_WORK_DIR || 'pipeline/work';
export const outDir = () => process.env.PIPELINE_OUT_DIR || 'pipeline/out';

export function workDir(slug: string): string {
  if (!/^[a-z0-9][a-z0-9-]{1,80}$/.test(slug)) throw new Error(`Work slug must be lowercase letters, digits and dashes: "${slug}"`);
  const dir = join(workRoot(), slug);
  mkdirSync(dir, { recursive: true });
  return dir;
}

export function readJson<T>(path: string, fallback: T): T {
  if (!existsSync(path)) return fallback;
  try { return JSON.parse(readFileSync(path, 'utf8')) as T; } catch { return fallback; }
}
export function writeJson(path: string, data: unknown) {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, JSON.stringify(data, null, 2) + '\n');
}

export const loadSources = (slug: string) => readJson<SourceMeta[]>(join(workDir(slug), 'sources.json'), []);
export const loadLinks = (slug: string) => readJson<Link[]>(join(workDir(slug), 'links.json'), []);

/** Source docs with their saved text, for assembling and for tests. */
export function loadDocs(slug: string): SourceDoc[] {
  const dir = workDir(slug);
  return loadSources(slug).map((m) => {
    const p = join(dir, `${m.id}.md`);
    return { id: m.id, url: m.url, title: m.title, publisher: m.publisher, official: m.official, text: existsSync(p) ? readFileSync(p, 'utf8') : '' };
  });
}

// ---------- Run outcomes (feed the pull request summary) ----------
export interface Outcome {
  status: 'written' | 'watch' | 'duplicate' | 'skipped' | 'failed';
  name: string;
  reason: string;
  key?: string;
  slug?: string;
  id?: string;
  title?: string;
  type?: string;
  sources?: { title: string; url: string }[];
  goDeeper?: number;
  reviewerNotes?: string[];
}

const outcomesPath = () => join(outDir(), 'outcomes.json');
export const loadOutcomes = () => readJson<Outcome[]>(outcomesPath(), []);

/** Add or replace an outcome (by candidate key, else by work slug, else by name). */
export function recordOutcome(o: Outcome) {
  mkdirSync(outDir(), { recursive: true });
  const same = (x: Outcome) => (o.key && x.key === o.key) || (o.slug && x.slug === o.slug) || (!o.key && !o.slug && x.name === o.name);
  const list = loadOutcomes().filter((x) => !same(x));
  list.push(o);
  writeJson(outcomesPath(), list);
}
