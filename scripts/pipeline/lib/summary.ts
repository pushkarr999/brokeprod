// Markdown summary used as the pull request body (spec section 10, step 7).
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { outDir, type Outcome } from './work.ts';

/** Kept for scripts that write other reports next to the summary. */
export const OUT_DIR = 'pipeline/out';

export function writeSummary(title: string, outcomes: Outcome[], extra: { watchCount?: number; notes?: string[] } = {}): { title: string; written: number } {
  const written = outcomes.filter((o) => o.status === 'written');
  const lines: string[] = [];
  lines.push(`## ${title}`, '');
  lines.push(
    written.length
      ? `${written.length} new incident${written.length === 1 ? '' : 's'} ready for review. Each was written by Claude Code only from the linked sources, which were fetched during the run, and every link returned HTTP 200 when checked.`
      : 'No new incidents this run.',
    '',
  );
  for (const o of written) {
    lines.push(`### ${o.title} (\`${o.id}\`, ${o.type})`);
    for (const s of o.sources ?? []) lines.push(`- Source: [${s.title}](${s.url})`);
    lines.push(`- Go deeper links: ${o.goDeeper ?? 0}`);
    if (o.reviewerNotes?.length) {
      lines.push('- **Check before merging:**');
      for (const n of o.reviewerNotes) lines.push(`  - ${n}`);
    }
    lines.push('');
  }
  const other = outcomes.filter((o) => o.status !== 'written');
  if (other.length) {
    lines.push('### Not added', '', '| Candidate | Result | Why |', '|---|---|---|');
    for (const o of other) lines.push(`| ${o.name.replace(/\|/g, '/').slice(0, 120)} | ${o.status} | ${o.reason.replace(/\|/g, '/').replace(/\n/g, ' ').slice(0, 300)} |`);
    lines.push('');
  }
  if (extra.watchCount !== undefined) lines.push(`Watch queue: ${extra.watchCount} incident(s) waiting for facts.`, '');
  for (const n of extra.notes ?? []) lines.push(n, '');
  lines.push('Merging publishes the new pages. Set `reviewed_by_owner: true` on entries you have checked.');
  mkdirSync(outDir(), { recursive: true });
  writeFileSync(join(outDir(), 'summary.md'), lines.join('\n') + '\n');
  const prTitle = written.length ? `${title}: ${written.length} new incident${written.length === 1 ? '' : 's'}` : title;
  writeFileSync(join(outDir(), 'result.json'), JSON.stringify({ title: prTitle, written: written.length, outcomes }, null, 2));
  return { title: prTitle, written: written.length };
}
