#!/usr/bin/env node
// Daily: read every feed and add recent items to pipeline/out/inbox.json.
// News feeds only list their latest few stories, so collecting daily means the weekly run
// sees the whole week. The inbox lives in the GitHub Actions cache, not in git.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { FEEDS, readFeed, type FeedItem } from './lib/feeds.ts';
import { withinDays } from './lib/prefilter.ts';
import { OUT_DIR } from './lib/summary.ts';

export const INBOX = `${OUT_DIR}/inbox.json`;

export function loadInbox(): FeedItem[] {
  if (!existsSync(INBOX)) return [];
  try { return JSON.parse(readFileSync(INBOX, 'utf8')); } catch { return []; }
}

export async function collect(): Promise<{ added: number; total: number; errors: string[] }> {
  const inbox = new Map(loadInbox().map((i) => [i.id, i]));
  const before = inbox.size;
  const errors: string[] = [];
  for (const feed of FEEDS) {
    const { items, error } = await readFeed(feed);
    if (error) errors.push(`${feed.id}: ${error}`);
    // undated feeds are handled by the weekly run's state, KEV has its own date field
    for (const it of items) if (it.published && withinDays(it, 10)) inbox.set(it.id, it);
  }
  for (const [id, it] of inbox) if (!withinDays(it, 10)) inbox.delete(id);
  mkdirSync(OUT_DIR, { recursive: true });
  writeFileSync(INBOX, JSON.stringify([...inbox.values()], null, 1));
  return { added: inbox.size - before, total: inbox.size, errors };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const r = await collect();
  console.log(`inbox: ${r.total} items (${r.added >= 0 ? '+' : ''}${r.added})`);
  for (const e of r.errors) console.warn(`feed error: ${e}`);
}
