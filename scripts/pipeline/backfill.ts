#!/usr/bin/env node
// Backfill queue (spec section 10): historic postmortems from curated lists. Entries are fed to
// writing sessions a few at a time by candidates.ts; progress lives in pipeline/backfill-progress.json.
//
//   node scripts/pipeline/backfill.ts build     # (re)build pipeline/backfill-queue.json
//   node scripts/pipeline/backfill.ts status    # how far through the queue we are
//
// Queue sources (spec section 9), each entry carrying a real postmortem URL from the list itself:
//   - Dan Luu's post-mortems list (GitHub)
//   - Kubernetes Failure Stories (k8s.af source list, now on Codeberg)
//   - AWS Post-Event Summaries index
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { fetchText, BOT_UA } from './lib/http.ts';
import { FEEDS, parseAwsPes } from './lib/feeds.ts';
import { loadExisting, findDuplicate, normalizeUrl } from './lib/existing.ts';
import { QUEUE_PATH, loadProgress, type QueueEntry } from './lib/decisions.ts';

export { QUEUE_PATH, type QueueEntry };

const LISTS = {
  danluu: 'https://raw.githubusercontent.com/danluu/post-mortems/master/README.md',
  k8s: 'https://codeberg.org/hjacobs/kubernetes-failure-stories/raw/branch/main/README.md',
};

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

function status() {
  const queue: QueueEntry[] = existsSync(QUEUE_PATH) ? JSON.parse(readFileSync(QUEUE_PATH, 'utf8')) : [];
  const progress = loadProgress();
  const counts: Record<string, number> = {};
  for (const p of Object.values(progress)) counts[p.status] = (counts[p.status] ?? 0) + 1;
  console.log(`Backfill: ${queue.filter((q) => !progress[q.key]).length} of ${queue.length} entries left.`, counts);
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const cmd = process.argv[2];
  if (cmd === 'build') await build();
  else if (cmd === 'status') status();
  else console.log('usage: backfill.ts build | status');
}
