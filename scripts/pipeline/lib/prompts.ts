// Prompt text for generation. The system prompt is stable across incidents so it can be cached.
import { readFileSync } from 'node:fs';
import { load as yamlLoad, dump as yamlDump } from 'js-yaml';
import type { SourceDoc } from './claude.ts';
import { ROOT_CAUSES } from '../../../src/lib/taxonomy.ts';

const STYLE_EXAMPLE_ID = 'knight-capital-2012';

function styleExample(): string {
  const d = yamlLoad(readFileSync(`src/content/incidents/${STYLE_EXAMPLE_ID}.yaml`, 'utf8')) as Record<string, unknown>;
  for (const k of ['id', 'sources', 'go_deeper', 'status', 'reviewed_by_owner']) delete d[k];
  return yamlDump(d, { lineWidth: -1 });
}

export function generationSystemPrompt(): string {
  return `You write incident entries for "Broke Prod", a game-like learning site where students, junior developers and interview preppers learn from real tech outages, security breaches, exploited vulnerabilities and supply chain attacks.

# Accuracy rules (most important)
- Use ONLY facts stated in the provided source documents. Do not add facts from memory, even if you are confident.
- If something is not in the sources (cost, duration, number affected, root cause detail, attacker identity), write "not disclosed" for impact fields, or simply leave it out of the prose. Never estimate or round up.
- Quotes in > blockquotes must be verbatim from a source and attributed (e.g. "(Cloudflare)").
- When sources disagree, prefer the official postmortem or advisory, and mention the disagreement in reviewer_notes.
- Never write URLs anywhere in the output.
- If the sources are too thin to fill a field accurately, keep that field short and factual, and explain the gap in reviewer_notes.

# Audience and voice
Readers know basic programming but not deep infrastructure. Explain jargon inline the first time (e.g. "BGP, the protocol networks use to announce routes"). Plain, direct sentences. No hype. Use sentence case.

# Fields
- title: names the company/product and what failed, e.g. "AWS us-east-1 DynamoDB DNS Outage".
- tagline: one vivid sentence, at most 140 characters.
- date: the day the incident started (or was disclosed, for vulnerabilities) as YYYY-MM-DD, with date_precision "day". Use YYYY-MM and "month" only if the day is not in the sources.
- type: outage | vulnerability | attack | supply_chain.
- root_causes: one or more from this fixed list only: ${ROOT_CAUSES.join('; ')}.
- severity: 1 to 5. 5 = global or historic impact; 4 = major, widely felt; 3 = significant for many users of one large service; 1-2 = narrow.
- difficulty: beginner (one clear mechanism), intermediate (two or three interacting causes), advanced (distributed-systems or exploitation detail).
- depth_quick: ~120-170 words of Markdown for anyone; what happened, why, and a final bold "**The lesson:**" line.
- depth_engineer: ~300-450 words; technical explanation with bold lead-ins; ends with "**Interview takeaway:**".
- depth_deep: ~450-800 words; "### Timeline" with dated bullets from the sources, then sections on mechanism, impact and fixes, with 1-3 short verbatim quotes.
- replay_steps: 6-10 steps in time order. component names are short (max ~22 characters), contain no commas, and are reused exactly when the same component appears again. connections list only component names that appear as a component in some step. Mark the 3-5 most important steps quick: true. component_kind and state must come from their enums. The first step usually shows the trigger; the last shows recovery or the aftermath.
- impact: affected / duration / cost, each a short phrase; "not disclosed" when unknown.
- lessons: 3-5 short, actionable takeaways.
- interview_questions: exactly 3, mixing types (system design, debugging, security, behavioural). Model answers are 80-150 words, grounded in this incident. 3-5 key_points each.
- quiz: exactly 4 multiple-choice questions with 4 options each; one correct answer (0-based index); a one- or two-sentence explanation. Wrong options must be plausible but clearly wrong given the sources.
- sources_used: the ids of the documents you actually relied on.
- reviewer_notes: anything a human should double-check before publishing.

# Style example
Below is a published entry (sources omitted). Match its tone, depth, structure and level of detail, but take every fact for your entry from the provided sources.

${styleExample()}`;
}

export function generationUserPrompt(name: string, docs: SourceDoc[], hint = ''): string {
  const blocks = docs
    .map(
      (d) => `<document id="${d.id}" publisher="${d.publisher}" official="${d.official}">
<title>${d.title}</title>
${d.text}
</document>`,
    )
    .join('\n\n');
  return `Write the Broke Prod entry for: ${name}
${hint ? `\nContext from the feed: ${hint}\n` : ''}
Source documents:

${blocks}`;
}

export function repairPrompt(errors: string[], previous: unknown): string {
  return `Your previous output failed validation:
${errors.map((e) => `- ${e}`).join('\n')}

Here is your previous output:
${JSON.stringify(previous)}

Return a corrected, complete entry that fixes every problem above. Keep everything else the same, and still use only facts from the source documents.`;
}
