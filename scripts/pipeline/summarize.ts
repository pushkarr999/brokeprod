#!/usr/bin/env node
// Write the pull request summary from this session's recorded outcomes.
//
//   node scripts/pipeline/summarize.ts [title]
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { load as yamlLoad } from 'js-yaml';
import { linkedinPost, xPost, type SocialInput } from '../../src/lib/social.ts';
import { INCIDENT_DIR } from './lib/existing.ts';
import { writeSummary } from './lib/summary.ts';
import { loadOutcomes } from './lib/work.ts';
import { loadState } from './lib/state.ts';
import { QUEUE_PATH, loadProgress } from './lib/decisions.ts';
import { todayISO } from './lib/http.ts';

if (import.meta.url === `file://${process.argv[1]}`) {
  const title = process.argv[2] || `Incident update ${todayISO()}`;
  const queue: { key: string }[] = existsSync(QUEUE_PATH) ? JSON.parse(readFileSync(QUEUE_PATH, 'utf8')) : [];
  const progress = loadProgress();
  const left = queue.filter((q) => !progress[q.key]).length;
  const outcomes = loadOutcomes();
  // Ready-to-paste social posts for each new incident (spec section 13).
  const drafts = outcomes
    .filter((o) => o.status === 'written' && o.id && existsSync(join(INCIDENT_DIR, `${o.id}.yaml`)))
    .map((o) => {
      const d = yamlLoad(readFileSync(join(INCIDENT_DIR, `${o.id}.yaml`), 'utf8')) as SocialInput;
      return `<details><summary>Social drafts: ${d.title}</summary>\n\n**LinkedIn**\n\n\`\`\`text\n${linkedinPost(d)}\n\`\`\`\n\n**X**\n\n\`\`\`text\n${xPost(d)}\n\`\`\`\n</details>`;
    });
  const s = writeSummary(title, outcomes, {
    watchCount: loadState().watch.length,
    notes: [`Backfill queue: ${left} of ${queue.length} entries left.`, ...drafts],
  });
  console.log(`${s.title}. Summary written to pipeline/out/summary.md`);
}
