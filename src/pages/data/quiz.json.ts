import type { APIRoute } from 'astro';
import { getIncidents } from '../../lib/incidents.ts';
import type { QuizItem } from '../../lib/game.ts';

// Every quiz question, grouped by incident, for the daily quiz (picked in the browser by date).
export const GET: APIRoute = async () => {
  const all = await getIncidents();
  const pool: QuizItem[][] = all.map(({ id, data: d }) =>
    d.quiz.map((q) => ({
      incident: id,
      title: d.title,
      type: d.type,
      question: q.question,
      options: q.options,
      answer: q.answer,
      explanation: q.explanation,
    })),
  );
  return new Response(JSON.stringify(pool), { headers: { 'Content-Type': 'application/json' } });
};
