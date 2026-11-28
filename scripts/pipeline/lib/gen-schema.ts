// Schemas for model output (structured outputs). Deliberately plain (no min/max/regex) because
// structured outputs support only a subset of JSON Schema; the strict site schema in
// src/lib/schema.ts validates the assembled file afterwards.
import { z } from 'zod';
import { INCIDENT_TYPES, ROOT_CAUSES, DIFFICULTIES, COMPONENT_KINDS, STATES, QUESTION_TYPES } from '../../../src/lib/taxonomy.ts';

export const GeneratedIncident = z.object({
  title: z.string().describe('Short, specific headline naming the company and what failed.'),
  tagline: z.string().describe('One sentence hook, at most 140 characters.'),
  date: z.string().describe('YYYY-MM-DD when the day is known from the sources, otherwise YYYY-MM.'),
  date_precision: z.enum(['day', 'month']),
  type: z.enum(INCIDENT_TYPES),
  companies: z.array(z.string()),
  technologies: z.array(z.string()),
  root_causes: z.array(z.enum(ROOT_CAUSES)),
  severity: z.number().int().describe('1 (minor, narrow) to 5 (global, historic).'),
  difficulty: z.enum(DIFFICULTIES),
  depth_quick: z.string().describe('Markdown, about 120-170 words, plain language, ends with a bold "The lesson:" line.'),
  depth_engineer: z.string().describe('Markdown, about 300-450 words, technical, bold lead-ins per paragraph, ends with an "Interview takeaway:" line.'),
  depth_deep: z.string().describe('Markdown, about 450-800 words: "### Timeline" with dated bullets, mechanism, impact, and short verbatim quotes from the sources in > blockquotes.'),
  replay_steps: z.array(
    z.object({
      order: z.number().int(),
      time: z.string().describe('Relative or absolute time label, e.g. "T+0", "09:37 UTC", "Day 2".'),
      component: z.string().describe('Short component name, max ~22 characters, no commas.'),
      component_kind: z.enum(COMPONENT_KINDS),
      state: z.enum(STATES),
      caption: z.string().describe('One or two plain sentences.'),
      connections: z.array(z.string()).describe('Exact component names (from other steps) that this step affects.'),
      quick: z.boolean().describe('true for the 3-5 key steps shown at the quick depth.'),
    }),
  ),
  impact: z.object({ affected: z.string(), duration: z.string(), cost: z.string() }),
  lessons: z.array(z.string()),
  interview_questions: z.array(
    z.object({
      type: z.enum(QUESTION_TYPES),
      question: z.string(),
      model_answer: z.string(),
      key_points: z.array(z.string()),
    }),
  ),
  quiz: z.array(
    z.object({
      question: z.string(),
      options: z.array(z.string()),
      answer: z.number().int().describe('0-based index of the correct option.'),
      explanation: z.string(),
    }),
  ),
  sources_used: z.array(z.string()).describe('Ids of the source documents you relied on, e.g. ["S1","S3"].'),
  reviewer_notes: z.array(z.string()).describe('Anything the human reviewer should double-check: conflicting figures, inferences, gaps.'),
});
export type GeneratedIncident = z.infer<typeof GeneratedIncident>;

export const TriageResult = z.object({
  decisions: z.array(
    z.object({
      id: z.string().describe('The candidate id exactly as given.'),
      decision: z.enum(['generate', 'watch', 'skip']),
      reason: z.string(),
      incident_name: z.string().describe('Short name of the underlying incident, e.g. "Cloudflare 18 November 2025 outage".'),
      duplicate_of: z.string().describe('Id of an existing incident this duplicates, or "" if none.'),
      search_query: z.string().describe('Web search query to find the official postmortem or advisory.'),
      group: z.string().describe('Same value for candidates describing the same incident.'),
    }),
  ),
});
export type TriageResult = z.infer<typeof TriageResult>;
