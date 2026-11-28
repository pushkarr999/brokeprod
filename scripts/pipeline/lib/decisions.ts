// Candidates for a writing session, and recording what happened to each one.
// News items live in pipeline/state.json (watch list, recent rejections); backfill entries in
// pipeline/backfill-progress.json. Both are committed, so the next run picks up where this left off.
import { join } from 'node:path';
import type { FeedItem } from './feeds.ts';
import { loadState, saveState, STATE_PATH } from './state.ts';
import { outDir, readJson, writeJson, recordOutcome, type Outcome } from './work.ts';
import { todayISO } from './http.ts';

export const QUEUE_PATH = 'pipeline/backfill-queue.json';
export const progressPath = () => process.env.PIPELINE_PROGRESS_PATH || 'pipeline/backfill-progress.json';

export interface QueueEntry { key: string; name: string; url: string; hint: string; origin: string }
export type Progress = Record<string, { status: Outcome['status']; at: string; id?: string; reason: string }>;

export interface Candidate {
  key: string;
  origin: 'watch' | 'news' | 'backfill';
  name: string;
  url: string;
  official: boolean;
  hint: string;
  note?: string;
  /** the feed item, kept so a "watch" decision can carry it to next week */
  item?: FeedItem;
}

export const candidatesPath = () => join(outDir(), 'candidates.json');
export const loadCandidates = () => readJson<{ max: number; candidates: Candidate[] }>(candidatesPath(), { max: 0, candidates: [] }).candidates;
export const loadProgress = () => readJson<Progress>(progressPath(), {});

/**
 * Record a decision for a candidate (by its key) and add it to the run summary.
 * Unknown keys (e.g. an incident the owner asked for by name) only go into the summary.
 */
export function decide(key: string | undefined, o: Omit<Outcome, 'key'>, statePath = STATE_PATH) {
  recordOutcome({ ...o, key });
  if (!key) return;
  const cand = loadCandidates().find((c) => c.key === key);
  if (!cand) return;
  const today = todayISO();

  if (cand.origin === 'backfill') {
    const progress = loadProgress();
    progress[key] = { status: o.status, at: today, id: o.id, reason: o.reason.slice(0, 300) };
    writeJson(progressPath(), progress);
    return;
  }

  const state = loadState(statePath);
  const prev = state.watch.find((w) => w.item.id === key);
  state.watch = state.watch.filter((w) => w.item.id !== key);
  if (o.status === 'watch' && cand.item) {
    state.watch.push({ item: cand.item, firstSeen: prev?.firstSeen ?? today, attempts: (prev?.attempts ?? 0) + 1, reason: o.reason });
  } else if (o.status !== 'watch') {
    state.recentlyRejected = state.recentlyRejected.filter((r) => r.id !== key);
    state.recentlyRejected.push({ id: key, at: today }); // written or dropped: don't offer it again
  }
  saveState(state, statePath);
}
