#!/usr/bin/env node
// Record a candidate that was NOT written, so the next run knows what to do with it.
//
//   node scripts/pipeline/decide.ts <candidate key> <watch|skipped|duplicate|failed> "<reason>"
//
//   watch      major incident, but no official postmortem / two solid outlets yet: retried next run
//   skipped    not a landmark incident (minor, niche, routine, opinion piece)
//   duplicate  already in the archive (say which id in the reason)
//   failed     tried, but could not produce a valid entry (say why)
import { decide, loadCandidates } from './lib/decisions.ts';

const STATUSES = ['watch', 'skipped', 'duplicate', 'failed'] as const;
type Status = (typeof STATUSES)[number];

if (import.meta.url === `file://${process.argv[1]}`) {
  const [key, status, reason] = process.argv.slice(2);
  if (!key || !STATUSES.includes(status as Status) || !reason) {
    console.log('usage: decide.ts <candidate key> <watch|skipped|duplicate|failed> "<reason>"');
    process.exit(2);
  }
  const cand = loadCandidates().find((c) => c.key === key);
  if (!cand) console.log(`Note: "${key}" is not in this run's candidates; recording it in the summary only.`);
  decide(key, { status: status as Status, name: cand?.name ?? key, reason });
  console.log(`Recorded ${status}: ${cand?.name ?? key}`);
}
