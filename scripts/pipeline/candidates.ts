#!/usr/bin/env node
// Build the list of candidates for a writing session (spec section 10, steps 1-2). No AI here.
//
//   node scripts/pipeline/candidates.ts [--max 3] [--backfill 3] [--days 8] [--dry-run]
//
// Candidates, in priority order:
//   1. watch list: major incidents from earlier weeks still waiting for an official postmortem
//   2. news: fresh feed items (daily inbox + live feeds), minus duplicates, scored by prefilter
//   3. backfill: the next entries from pipeline/backfill-queue.json (curated postmortem lists)
// Writes pipeline/out/candidates.json and candidates.md, and updates pipeline/state.json
// (unless --dry-run). Claude Code then decides and writes at most --max incidents.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { FEEDS, readFeed, type FeedItem } from './lib/feeds.ts';
import { prefilter, withinDays } from './lib/prefilter.ts';
import { loadExisting, findDuplicate } from './lib/existing.ts';
import { loadState, saveState, MAX_WATCH_WEEKS } from './lib/state.ts';
import { isFirstParty } from './lib/sources.ts';
import { outDir, writeJson } from './lib/work.ts';
import { QUEUE_PATH, candidatesPath, loadProgress, type Candidate, type QueueEntry } from './lib/decisions.ts';
import { loadInbox } from './collect.ts';
import { todayISO } from './lib/http.ts';

const arg = (name: string, fallback: number) => {
  const i = process.argv.indexOf(`--${name}`);
  return i > -1 ? Number(process.argv[i + 1]) : fallback;
};

export function backfillCandidates(queue: QueueEntry[], progress: ReturnType<typeof loadProgress>, n: number): Candidate[] {
  return queue
    .filter((e) => !progress[e.key] || progress[e.key].status === 'watch')
    .slice(0, n)
    .map((e) => ({
      key: e.key,
      origin: 'backfill' as const,
      name: e.name,
      url: e.url,
      // curated lists link companies' own postmortems; count those as official sources
      official: isFirstParty(e.url, e.name.split(/[:-]/)[0]) || e.origin === 'AWS Post-Event Summaries',
      hint: e.hint,
      note: `from ${e.origin}`,
    }));
}

async function main() {
  const max = arg('max', 3);
  const nBackfill = arg('backfill', max);
  const days = arg('days', 8);
  const dry = process.argv.includes('--dry-run');
  const now = new Date();
  const state = loadState();
  const existing = loadExisting();
  const notes: string[] = [];

  // 1. Fetch: daily inbox + live feeds.
  const byId = new Map<string, FeedItem>();
  for (const it of loadInbox()) byId.set(it.id, it);
  const undatedNow: string[] = [];
  for (const feed of FEEDS) {
    const { items, error } = await readFeed(feed);
    if (error) notes.push(`Feed ${feed.name} failed: ${error}.`);
    for (const it of items) {
      if (it.published === null) undatedNow.push(it.id);
      byId.set(it.id, it);
    }
  }
  const bootstrap = state.undatedSeen.length === 0; // first run: historic undated items are not "new"
  const fresh = [...byId.values()].filter((it) =>
    it.published === null ? !bootstrap && !state.undatedSeen.includes(it.id) : withinDays(it, days, now),
  );

  // 2. Filter: drop recent decisions and known duplicates, then score.
  const recent = state.recentlyRejected.filter((r) => now.getTime() - Date.parse(r.at) < 14 * 86400000);
  const decided = new Set(recent.map((r) => r.id));
  const watch = state.watch.filter((w) => w.attempts < MAX_WATCH_WEEKS);
  if (state.watch.length > watch.length) notes.push(`${state.watch.length - watch.length} watch item(s) expired after ${MAX_WATCH_WEEKS} tries without solid facts.`);
  const watching = new Set(watch.map((w) => w.item.id));
  const notDup = fresh.filter((it) => !decided.has(it.id) && !watching.has(it.id) && !findDuplicate({ title: it.title, url: it.url, text: it.summary, date: it.published }, existing));
  const news = prefilter(notDup, 4, 12);

  const progress = loadProgress();
  const queue: QueueEntry[] = existsSync(QUEUE_PATH) ? JSON.parse(readFileSync(QUEUE_PATH, 'utf8')) : [];
  const candidates: Candidate[] = [
    ...watch.map((w) => ({
      key: w.item.id, origin: 'watch' as const, name: w.item.title, url: w.item.url, official: w.item.official,
      hint: w.item.summary.slice(0, 600), note: `on watch since ${w.firstSeen} (${w.attempts} tries): ${w.reason}`, item: w.item,
    })),
    ...news.map((s) => ({
      key: s.item.id, origin: 'news' as const, name: s.item.title, url: s.item.url, official: s.item.official,
      hint: s.item.summary.slice(0, 600), note: `${s.item.feedName}, ${s.item.published?.slice(0, 10) ?? 'undated'}; ${s.reasons.join('; ')}`, item: s.item,
    })),
    ...backfillCandidates(queue, progress, nBackfill),
  ];

  mkdirSync(outDir(), { recursive: true });
  writeJson(candidatesPath(), { generated: todayISO(now), max, candidates });
  const md = [
    `# Candidates ${todayISO(now)} (write at most ${max})`,
    '',
    ...candidates.map((c, i) =>
      [`## ${i + 1}. [${c.origin}] ${c.name}`, `- key: \`${c.key}\``, `- url: ${c.url}`, `- official source: ${c.official ? 'yes' : 'no'}`, c.note ? `- note: ${c.note}` : '', c.hint ? `- summary: ${c.hint.replace(/\s+/g, ' ')}` : '', ''].filter(Boolean).join('\n'),
    ),
    ...notes.map((n) => `> ${n}`),
    `Backfill queue: ${queue.filter((q) => !progress[q.key]).length} of ${queue.length} entries not yet processed.`,
  ].join('\n');
  writeFileSync(join(outDir(), 'candidates.md'), md + '\n');

  if (!dry) {
    saveState({ ...state, watch, recentlyRejected: recent, undatedSeen: [...new Set([...state.undatedSeen, ...undatedNow])] });
  }
  console.log(`${candidates.length} candidates (${watch.length} watch, ${news.length} news, ${candidates.length - watch.length - news.length} backfill) -> ${join(outDir(), 'candidates.md')}`);
  for (const n of notes) console.log(n);
  if (process.env.GITHUB_OUTPUT) writeFileSync(process.env.GITHUB_OUTPUT, `count=${candidates.length}\n`, { flag: 'a' });
}

if (import.meta.url === `file://${process.argv[1]}`) await main();
