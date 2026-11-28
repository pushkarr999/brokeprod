// Pipeline state committed to the repo (pipeline/state.json). Kept small so the weekly PR
// only changes it when something actually changed (new watch entries, new undated items).
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import type { FeedItem } from './feeds.ts';

export const STATE_PATH = 'pipeline/state.json';
export const MAX_WATCH_WEEKS = 6;

export interface WatchEntry {
  item: FeedItem;
  firstSeen: string; // ISO date
  attempts: number;
  reason: string;
  searchQuery?: string;
}

export interface State {
  version: 1;
  /** items waiting for an official postmortem or solid reporting (spec section 10, step 3) */
  watch: WatchEntry[];
  /** ids already seen for feeds without dates (e.g. AWS post-event summaries index) */
  undatedSeen: string[];
  /** items rejected by triage, kept for one window so a re-run doesn't pay to triage them again */
  recentlyRejected: { id: string; at: string }[];
}

export const emptyState = (): State => ({ version: 1, watch: [], undatedSeen: [], recentlyRejected: [] });

export function loadState(path = STATE_PATH): State {
  if (!existsSync(path)) return emptyState();
  try {
    return { ...emptyState(), ...JSON.parse(readFileSync(path, 'utf8')) };
  } catch {
    return emptyState();
  }
}

export function saveState(s: State, path = STATE_PATH) {
  // stable ordering keeps diffs small
  const out: State = {
    version: 1,
    watch: [...s.watch].sort((a, b) => a.item.id.localeCompare(b.item.id)),
    undatedSeen: [...new Set(s.undatedSeen)].sort(),
    recentlyRejected: [...s.recentlyRejected].sort((a, b) => a.id.localeCompare(b.id)),
  };
  writeFileSync(path, JSON.stringify(out, null, 2) + '\n');
}
