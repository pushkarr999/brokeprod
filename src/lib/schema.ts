import { z } from 'astro/zod';
import {
  INCIDENT_TYPES, ROOT_CAUSES, DIFFICULTIES, COMPONENT_KINDS, STATES, QUESTION_TYPES, LINK_TYPES,
} from './taxonomy.ts';

const nonEmpty = z.string().trim().min(1);
// Short labels like a year ("2016") or a quiz option ("97") may be parsed by YAML as numbers.
const label = z.preprocess((v) => (typeof v === 'number' ? String(v) : v), nonEmpty);
const isoDay = /^\d{4}-\d{2}-\d{2}$/;
// YAML parsers may turn unquoted 2024-01-31 into a Date; normalise back to a string.
const dateString = (re: RegExp) =>
  z.preprocess((v) => (v instanceof Date ? v.toISOString().slice(0, 10) : v), z.string().regex(re));

const link = z.object({
  title: nonEmpty,
  url: z.url({ protocol: /^https?$/ }),
  type: z.enum(LINK_TYPES),
  source: nonEmpty, // publication / site name
  checked: dateString(isoDay), // date the URL last returned HTTP 200
});

export const replayStep = z.object({
  order: z.number().int().min(1),
  time: label, // relative, e.g. "T+0", "T+12 min"
  component: nonEmpty,
  component_kind: z.enum(COMPONENT_KINDS),
  state: z.enum(STATES),
  caption: nonEmpty,
  connections: z.array(nonEmpty).default([]),
  quick: z.boolean().default(false), // shown at the "quick" reading depth
});

export const incidentSchema = z
  .object({
    id: z.string().regex(/^[a-z0-9]+(-[a-z0-9]+)*$/),
    title: nonEmpty,
    tagline: nonEmpty.max(140), // one-line hook for cards and social
    date: dateString(/^\d{4}-\d{2}(-\d{2})?$/),
    date_precision: z.enum(['day', 'month']),
    type: z.enum(INCIDENT_TYPES),
    companies: z.array(nonEmpty).min(1),
    technologies: z.array(nonEmpty).min(1),
    root_causes: z.array(z.enum(ROOT_CAUSES)).min(1),
    severity: z.number().int().min(1).max(5),
    difficulty: z.enum(DIFFICULTIES),
    depth_quick: nonEmpty,
    depth_engineer: nonEmpty,
    depth_deep: nonEmpty,
    replay_steps: z.array(replayStep).min(4).max(16),
    impact: z.object({
      affected: nonEmpty,
      duration: nonEmpty,
      cost: nonEmpty, // "not disclosed" when unknown
    }),
    lessons: z.array(nonEmpty).min(3).max(5),
    interview_questions: z
      .array(
        z.object({
          type: z.enum(QUESTION_TYPES),
          question: nonEmpty,
          model_answer: nonEmpty,
          key_points: z.array(nonEmpty).min(2),
        }),
      )
      .min(3)
      .max(5),
    quiz: z
      .array(
        z.object({
          question: nonEmpty,
          options: z.array(label).min(3).max(5),
          answer: z.number().int().min(0),
          explanation: nonEmpty,
        }),
      )
      .min(3)
      .max(5),
    go_deeper: z.array(link).default([]),
    sources: z.array(link).min(1),
    status: z.enum(['draft', 'published']),
    reviewed_by_owner: z.boolean().default(false),
  })
  .superRefine((d, ctx) => {
    if ((d.date_precision === 'day') !== isoDay.test(d.date)) {
      ctx.addIssue({ code: 'custom', path: ['date'], message: 'date format does not match date_precision' });
    }
    d.quiz.forEach((q, i) => {
      if (q.answer >= q.options.length) {
        ctx.addIssue({ code: 'custom', path: ['quiz', i, 'answer'], message: 'answer index out of range' });
      }
    });
    const orders = d.replay_steps.map((s) => s.order);
    if (orders.some((o, i) => o !== i + 1)) {
      ctx.addIssue({ code: 'custom', path: ['replay_steps'], message: 'replay step order must be 1..n in sequence' });
    }
    const components = new Set(d.replay_steps.map((s) => s.component));
    d.replay_steps.forEach((s, i) => {
      for (const c of s.connections) {
        if (!components.has(c)) {
          ctx.addIssue({ code: 'custom', path: ['replay_steps', i, 'connections'], message: `unknown component "${c}"` });
        }
      }
    });
    if (d.replay_steps.filter((s) => s.quick).length < 3) {
      ctx.addIssue({ code: 'custom', path: ['replay_steps'], message: 'mark at least 3 steps as quick' });
    }
  });

export type Incident = z.infer<typeof incidentSchema>;
