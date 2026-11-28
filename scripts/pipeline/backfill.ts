#!/usr/bin/env node
// Backfill job (spec section 10): run the same pipeline over archive lists in batches.
//
//   node scripts/pipeline/backfill.ts build                 # (re)build pipeline/backfill-queue.json
//   node scripts/pipeline/backfill.ts run [--batch 25] [--budget 40] [--no-search] [--dry-run]
//
// Queue sources (spec section 9), each entry carrying a real postmortem URL from the list itself:
//   - Dan Luu's post-mortems list (GitHub)
//   - Kubernetes Failure Stories (k8s.af source list, now on Codeberg)
//   - AWS Post-Event Summaries index
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { fetchText, BOT_UA } from './lib/http.ts';
import { isFirstParty } from './lib/sources.ts';
import { FEEDS, parseAwsPes } from './lib/feeds.ts';
import { loadExisting, findDuplicate, normalizeUrl } from './lib/existing.ts';
import { createClaude, BudgetExceeded } from './lib/claude.ts';
import { processCandidate, type Outcome } from './lib/process.ts';
import { writeSummary } from './lib/summary.ts';
import { todayISO } from './lib/http.ts';

export const QUEUE_PATH = 'pipeline/backfill-queue.json';
export const PROGRESS_PATH = 'pipeline/backfill-progress.json';

const LISTS = {
  danluu: 'https://raw.githubusercontent.com/danluu/post-mortems/master/README.md',
  k8s: 'https://codeberg.org/hjacobs/kubernetes-failure-stories/raw/branch/main/README.md',
};

export interface QueueEntry { key: string; name: string; url: string; hint: string; origin: string }

/** Dan Luu's list: lines like "[Company](url). Description." */
export function parseDanluu(md: string): QueueEntry[] {
  const out: QueueEntry[] = [];
  for (const line of md.split('\n')) {
    const m = line.match(/^\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)\.?\s*(.*)$/);
    if (!m) continue;
    const [, company, url, desc] = m;
    const first = desc.split(/(?<=\.)\s/)[0] ?? '';
    out.push({ key: normalizeUrl(url), name: `${company}: ${first}`.slice(0, 160), url, hint: desc.slice(0, 600), origin: "Dan Luu's post-mortems list" });
  }
  return out;
}

/** Kubernetes Failure Stories: "* [Title - Org - blog post 2021](url)" followed by indented detail bullets. */
export function parseK8s(md: string): QueueEntry[] {
  const out: QueueEntry[] = [];
  const lines = md.split('\n');
  for (let i = 0; i < lines.length; i++) {
    const m = lines[i].match(/^\* \[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/);
    if (!m) continue;
    const details: string[] = [];
    for (let j = i + 1; j < lines.length && /^\s{2,}\*/.test(lines[j]); j++) details.push(lines[j].replace(/^\s*\*\s*/, ''));
    out.push({ key: normalizeUrl(m[2]), name: m[1], url: m[2], hint: details.join('; ').slice(0, 600), origin: 'Kubernetes Failure Stories' });
  }
  return out;
}

async function build() {
  const entries: QueueEntry[] = [];
  const dl = await fetchText(LISTS.danluu);
  if (dl.ok) entries.push(...parseDanluu(dl.body)); else console.warn(`danluu list: HTTP ${dl.status}`);
  let k8 = await fetchText(LISTS.k8s);
  if (!k8.ok) k8 = await fetchText(LISTS.k8s, { ua: BOT_UA }); // Codeberg rejects browser-like bots
  if (k8.ok) entries.push(...parseK8s(k8.body)); else console.warn(`k8s list: HTTP ${k8.status}`);
  const awsFeed = FEEDS.find((f) => f.id === 'aws-pes')!;
  const aws = await fetchText(awsFeed.url);
  if (aws.ok) {
    for (const it of parseAwsPes(aws.body, awsFeed)) {
      entries.push({ key: normalizeUrl(it.url), name: `AWS Post-Event Summary ${it.url.split('/').filter(Boolean).pop()}`, url: it.url, hint: '', origin: 'AWS Post-Event Summaries' });
    }
  }
  const existing = loadExisting();
  const seen = new Set<string>();
  const queue = entries.filter((e) => {
    if (seen.has(e.key)) return false;
    seen.add(e.key);
    return !findDuplicate({ title: e.name, url: e.url }, existing);
  });
  writeFileSync(QUEUE_PATH, JSON.stringify(queue, null, 1) + '\n');
  console.log(`Backfill queue: ${queue.length} entries (${entries.length} listed, ${entries.length - queue.length} duplicates or already covered).`);
}

type Progress = Record<string, { status: Outcome['status'] | 'skipped'; at: string; id?: string; reason: string }>;
const loadProgress = (): Progress => (existsSync(PROGRESS_PATH) ? JSON.parse(readFileSync(PROGRESS_PATH, 'utf8')) : {});

async function run() {
  const arg = (n: string, d: number) => { const i = process.argv.indexOf(`--${n}`); return i > -1 ? Number(process.argv[i + 1]) : d; };
  const batch = arg('batch', 25);
  const budget = arg('budget', Number(process.env.PIPELINE_MAX_USD || 40));
  const noSearch = process.argv.includes('--no-search');
  const dry = process.argv.includes('--dry-run');
  if (!existsSync(QUEUE_PATH)) await build();
  const queue: QueueEntry[] = JSON.parse(readFileSync(QUEUE_PATH, 'utf8'));
  const progress = loadProgress();
  const todo = queue.filter((e) => !progress[e.key] || progress[e.key].status === 'watch').slice(0, batch);
  console.log(`Backfill: ${todo.length} entries this run (${Object.keys(progress).length} processed of ${queue.length}).`);
  if (dry) { todo.forEach((e) => console.log(`  ${e.name}\n    ${e.url}`)); return; }

  const claude = createClaude(budget);
  const existing = loadExisting();
  const outcomes: Outcome[] = [];
  const notes: string[] = [];
  for (const e of todo) {
    try {
      const o = await processCandidate(
        {
          name: e.name,
          seedUrl: e.url,
          // curated lists link companies' own postmortems; count those as official sources
          seedOfficial: isFirstParty(e.url, e.name.split(/[:-]/)[0]) || e.origin === 'AWS Post-Event Summaries',
          hint: `${e.hint} (from ${e.origin})`,
          searchQuery: `${e.name.split(':')[0]} outage postmortem`,
          noSearch,
        },
        claude,
        existing,
      );
      outcomes.push(o);
      progress[e.key] = { status: o.status, at: todayISO(), id: o.id, reason: o.reason.slice(0, 300) };
      console.log(`  ${o.status.padEnd(9)} ${e.name.slice(0, 80)}${o.id ? ` -> ${o.id}` : ''}`);
    } catch (err) {
      if (err instanceof BudgetExceeded) { notes.push(`Stopped early: ${err.message}`); break; }
      throw err;
    }
  }
  writeFileSync(PROGRESS_PATH, JSON.stringify(progress, null, 1) + '\n');
  const remaining = queue.filter((q) => !progress[q.key]).length;
  writeSummary(`Backfill batch ${todayISO()}`, outcomes, { spentUsd: claude.spentUsd(), notes: [...notes, `Backfill queue: ${remaining} entries left. Owner spot-checks rather than reviewing each (spec section 10).`] });
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const cmd = process.argv[2];
  if (cmd === 'build') await build();
  else if (cmd === 'run') await run();
  else console.log('usage: backfill.ts build | run [--batch 25] [--budget 40] [--no-search] [--dry-run]');
}
