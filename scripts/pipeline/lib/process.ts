// One candidate -> one validated incident file (or a reason it wasn't made).
// Shared by the weekly run and the backfill job.
import type { ClaudeApi, SourceDoc } from './claude.ts';
import { BudgetExceeded } from './claude.ts';
import { generationSystemPrompt, generationUserPrompt, repairPrompt } from './prompts.ts';
import { fetchDoc, gatherDocs, factsSufficient, pickGoDeeper, isOfficialUrl } from './sources.ts';
import { findVideos } from './youtube.ts';
import { assemble, validateIncident, deadLinks, writeIncident, type Link } from './assemble.ts';
import { findDuplicate, slugify, type Existing } from './existing.ts';
import type { GeneratedIncident } from './gen-schema.ts';

export interface Candidate {
  name: string;
  /** feed item or postmortem URL to start from */
  seedUrl?: string;
  seedOfficial?: boolean;
  hint?: string;
  searchQuery?: string;
  /** skip the web search for extra sources/links (cheaper backfill) */
  noSearch?: boolean;
}

export interface Outcome {
  status: 'written' | 'watch' | 'duplicate' | 'failed';
  name: string;
  reason: string;
  id?: string;
  path?: string;
  title?: string;
  type?: string;
  sources?: { title: string; url: string }[];
  goDeeper?: number;
  reviewerNotes?: string[];
}

let cachedSystem: string | null = null;

export async function processCandidate(
  cand: Candidate,
  claude: ClaudeApi,
  existing: Existing[],
  opts: { dryRun?: boolean; maxDocs?: number } = {},
): Promise<Outcome> {
  const name = cand.name;
  try {
    // 1. Sources: the seed page, plus official/reputable pages from a real web search.
    const seed: SourceDoc[] = [];
    if (cand.seedUrl) {
      const official = cand.seedOfficial ?? isOfficialUrl(cand.seedUrl);
      const doc = await fetchDoc(cand.seedUrl, 'S1', official);
      if (doc) seed.push(doc);
    }
    const results = cand.noSearch ? [] : await claude.search(cand.searchQuery || `${name} postmortem root cause`);
    const docs = await gatherDocs(name, seed, results, [], opts.maxDocs ?? 3);
    if (!docs.length) return { status: 'watch', name, reason: 'No fetchable source documents yet.' };

    // 2. Wait for facts (spec section 10, step 3).
    if (!factsSufficient(docs)) {
      return { status: 'watch', name, reason: 'No official postmortem/advisory and fewer than two established outlets yet.' };
    }
    const dupByUrl = findDuplicate({ title: name, urls: docs.map((d) => d.url) }, existing);
    if (dupByUrl) return { status: 'duplicate', name, reason: `Already covered by ${dupByUrl}.`, id: dupByUrl };

    // 3. Generate from the sources only, with one repair round if the strict schema rejects it.
    cachedSystem ??= generationSystemPrompt();
    const user = generationUserPrompt(name, docs, cand.hint);
    let gen = await claude.generate(cachedSystem, user);
    if (!gen.data) return { status: 'failed', name, reason: `Model returned no parsable entry (stop reason: ${gen.stop}).` };
    const taken = new Set(existing.map((e) => e.id));
    const tryAssemble = (g: GeneratedIncident) => {
      const id = slugify(g.title, g.date, taken);
      const obj = assemble(id, g, docs, []);
      return { id, obj, errors: validateIncident(obj) };
    };
    let built = tryAssemble(gen.data);
    if (built.errors.length) {
      gen = await claude.generate(cachedSystem, user, repairPrompt(built.errors, gen.data));
      if (!gen.data) return { status: 'failed', name, reason: `Repair returned no parsable entry (stop reason: ${gen.stop}).` };
      built = tryAssemble(gen.data);
      if (built.errors.length) return { status: 'failed', name, reason: `Still invalid after repair: ${built.errors.slice(0, 5).join('; ')}` };
    }
    const g = gen.data;
    const dup = findDuplicate({ title: `${g.title} ${g.companies.join(' ')}`, date: g.date }, existing);
    if (dup) return { status: 'duplicate', name, reason: `Generated entry matches existing ${dup}.`, id: dup };

    // 4. Go deeper: verified articles from the same search, plus matching YouTube videos.
    const used = (built.obj.sources as Link[]).map((s) => s.url);
    const articles = await pickGoDeeper(g.title, results, used);
    const videos = await findVideos(g.title, g.companies[0] ?? g.title.split(' ')[0]);
    const finalObj = assemble(built.id, g, docs, [...articles, ...videos]);

    // 5. Validate again, including live links.
    const errors = validateIncident(finalObj);
    if (errors.length) return { status: 'failed', name, reason: `Invalid after adding links: ${errors.slice(0, 5).join('; ')}` };
    const dead = await deadLinks(finalObj as { sources: Link[]; go_deeper: Link[] });
    if (dead.length) return { status: 'failed', name, reason: `Dead links: ${dead.join(', ')}` };

    const path = opts.dryRun ? undefined : writeIncident(finalObj);
    existing.push({ id: built.id, title: g.title, date: g.date, type: g.type, companies: g.companies, technologies: g.technologies, urls: [], cves: [] });
    return {
      status: 'written',
      name,
      reason: 'Generated and validated.',
      id: built.id,
      path,
      title: g.title,
      type: g.type,
      sources: (finalObj.sources as Link[]).map((s) => ({ title: s.title, url: s.url })),
      goDeeper: (finalObj.go_deeper as Link[]).length,
      reviewerNotes: g.reviewer_notes,
    };
  } catch (e) {
    if (e instanceof BudgetExceeded) throw e;
    return { status: 'failed', name, reason: `Error: ${(e as Error).message}` };
  }
}
