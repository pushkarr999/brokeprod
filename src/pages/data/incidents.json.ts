import type { APIRoute } from 'astro';
import { getIncidents } from '../../lib/incidents.ts';
import type { IndexEntry } from '../../lib/game.ts';

// Slim metadata for client-side badge checks and progress views.
export const GET: APIRoute = async () => {
  const all = await getIncidents();
  const index: IndexEntry[] = all.map(({ id, data: d }) => ({
    id,
    title: d.title,
    type: d.type,
    date: d.date,
    severity: d.severity,
    difficulty: d.difficulty,
    root_causes: d.root_causes,
    technologies: d.technologies,
    quizCount: d.quiz.length,
    interviewCount: d.interview_questions.length,
  }));
  return new Response(JSON.stringify(index), { headers: { 'Content-Type': 'application/json' } });
};
