#!/usr/bin/env node
// Weekly pipeline (spec section 10): fetch -> filter -> wait for facts -> generate -> links ->
// validate -> write files + PR summary. The GitHub workflow turns the output into a pull request.
//
//   node scripts/pipeline/run.ts [--dry-run] [--max 5] [--budget 5] [--days 8]
//
// --dry-run reads feeds and shows the shortlist without calling the Claude API or writing files.
import { FEEDS, readFeed, type FeedItem } from './lib/feeds.ts';
import { prefilter, withinDays, scoreItem } from './lib/prefilter.ts';
import { loadExisting, findDuplicate } from './lib/existing.ts';
import { loadState, saveState, MAX_WATCH_WEEKS, type State } from './lib/state.ts';
import { createClaude, BudgetExceeded, type ClaudeApi } from './lib/claude.ts';
import { processCandidate, type Outcome } from './lib/process.ts';
import { writeSummary } from './lib/summary.ts';
import { loadInbox } from './collect.ts';
import { todayISO } from './lib/http.ts';

function arg(name: string, fallback: number): number {
  const i = process.argv.indexOf(`--${name}`);
  return i > -1 ? Number(process.argv[i + 1]) : fallback;
}
const DRY = process.argv.includes('--dry-run');
const MAX_NEW = arg('max', 5);
const BUDGET = arg('budget', Number(process.env.PIPELINE_MAX_USD || 5));
const DAYS = arg('days', 8);

export function triagePrompt(cands: { id: string; item: FeedItem; note?: string }[], existing: { id: string; title: string; date: string }[]) {
  const list = cands
    .map((c) => `<candidate id="${c.id}" feed="${c.item.feedName}" official="${c.item.official}" published="${c.item.published ?? 'unknown'}">
title: ${c.item.title}
url: ${c.item.url}
summary: ${c.item.summary.slice(0, 500)}${c.note ? `\nnote: ${c.note}` : ''}
</candidate>`)
    .join('\n');
  const archive = existing.map((e) => `${e.id} | ${e.title} | ${e.date}`).join('\n');
  return `Existing archive entries (id | title | date):\n${archive}\n\nCandidates:\n${list}`;
}

export async function runWeekly(claude: ClaudeApi | null, state: State, now = new Date()) {
  const existing = loadExisting();
  const notes: string[] = [];

  // 1. Fetch: live feeds + the daily inbox.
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
  const bootstrap = state.undatedSeen.length === 0; // first run: don't treat every historic undated item as new
  const fresh = [...byId.values()].filter((it) =>
    it.published === null ? !bootstrap && !state.undatedSeen.includes(it.id) : withinDays(it, DAYS, now),
  );

  // 2. Filter: skip known duplicates and recent rejections, then score.
  const rejected = new Set(state.recentlyRejected.map((r) => r.id));
  const notDup = fresh.filter((it) => !rejected.has(it.id) && !findDuplicate({ title: it.title, url: it.url, text: it.summary, date: it.published }, existing));
  const shortlist = prefilter(notDup);
  // watch-queue items come back every week until they have facts or expire
  const watch = state.watch.filter((w) => w.attempts < MAX_WATCH_WEEKS);
  const expired = state.watch.length - watch.length;
  if (expired) notes.push(`${expired} watch item(s) expired after ${MAX_WATCH_WEEKS} weeks without solid facts.`);

  const cands = [
    ...watch.map((w) => ({ id: w.item.id, item: w.item, note: `on watch since ${w.firstSeen}: ${w.reason}` })),
    ...shortlist.filter((s) => !watch.some((w) => w.item.id === s.item.id)).map((s) => ({ id: s.item.id, item: s.item, note: s.reasons.join('; ') })),
  ];

  if (DRY || !claude) {
    console.log(`Fetched ${byId.size} items, ${fresh.length} fresh, ${notDup.length} not duplicates, shortlist ${shortlist.length}, watch ${watch.length}.`);
    for (const c of cands) console.log(`  [${scoreItem(c.item).score}] ${c.item.feedName}: ${c.item.title}\n      ${c.item.url}`);
    return { outcomes: [] as Outcome[], state, notes };
  }

  const outcomes: Outcome[] = [];
  const nextState: State = {
    ...state,
    watch: [],
    undatedSeen: [...new Set([...state.undatedSeen, ...undatedNow])],
    recentlyRejected: state.recentlyRejected.filter((r) => now.getTime() - Date.parse(r.at) < 14 * 86400000),
  };
  if (!cands.length) return { outcomes, state: nextState, notes };

  try {
    // 3. Triage with Claude: generate / watch / skip, one per incident group.
    const triage = await claude.triage(triagePrompt(cands, existing));
    const seenGroups = new Set<string>();
    let made = 0;
    for (const d of triage.decisions) {
      const c = cands.find((x) => x.id === d.id);
      if (!c) continue;
      const prevWatch = state.watch.find((w) => w.item.id === d.id);
      if (d.decision === 'skip' || d.duplicate_of) {
        nextState.recentlyRejected.push({ id: d.id, at: todayISO(now) });
        continue;
      }
      if (seenGroups.has(d.group)) continue;
      seenGroups.add(d.group);
      if (d.decision === 'watch' || made >= MAX_NEW) {
        nextState.watch.push({
          item: c.item,
          firstSeen: prevWatch?.firstSeen ?? todayISO(now),
          attempts: (prevWatch?.attempts ?? 0) + 1,
          reason: d.decision === 'watch' ? d.reason : 'Deferred: weekly limit reached.',
          searchQuery: d.search_query,
        });
        continue;
      }
      // 4-6. Sources, facts check, generation, links, validation.
      const o = await processCandidate(
        { name: d.incident_name, seedUrl: c.item.url, seedOfficial: c.item.official, hint: c.item.summary, searchQuery: d.search_query },
        claude,
        existing,
      );
      outcomes.push(o);
      if (o.status === 'written') made++;
      if (o.status === 'watch') {
        nextState.watch.push({ item: c.item, firstSeen: prevWatch?.firstSeen ?? todayISO(now), attempts: (prevWatch?.attempts ?? 0) + 1, reason: o.reason, searchQuery: d.search_query });
      }
      if (o.status === 'duplicate' || o.status === 'failed') nextState.recentlyRejected.push({ id: d.id, at: todayISO(now) });
    }
    // watch items the triage didn't mention stay on watch (one more attempt used)
    const decided = new Set(triage.decisions.map((d) => d.id));
    for (const w of watch) {
      if (!decided.has(w.item.id)) nextState.watch.push({ ...w, attempts: w.attempts + 1 });
    }
  } catch (e) {
    if (!(e instanceof BudgetExceeded)) throw e;
    notes.push(`Stopped early: ${e.message}`);
    // keep unprocessed watch items for next week
    for (const w of watch) if (!nextState.watch.some((x) => x.item.id === w.item.id)) nextState.watch.push(w);
  }
  return { outcomes, state: nextState, notes };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const state = loadState();
  const claude = DRY ? null : createClaude(BUDGET);
  const { outcomes, state: next, notes } = await runWeekly(claude, state);
  if (!DRY) {
    saveState(next);
    const s = writeSummary(`Weekly incident update ${todayISO()}`, outcomes, { watchCount: next.watch.length, spentUsd: claude?.spentUsd(), notes });
    console.log(`${s.title}. Summary written to pipeline/out/summary.md`);
  } else {
    for (const n of notes) console.log(n);
  }
}
