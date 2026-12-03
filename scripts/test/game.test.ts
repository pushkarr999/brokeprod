// Unit tests for the pure game rules in src/lib/game.ts (streaks and the daily habit).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  dayKey, dayNumber, addDays, withDay, streakInfo, incidentOfTheDay, dailyQuestions,
  dailyQuizzesDone, emptyProgress, type QuizItem,
} from '../../src/lib/game.ts';

test('dayKey uses the local calendar date', () => {
  assert.equal(dayKey(new Date(2026, 0, 5, 23, 59)), '2026-01-05');
  assert.equal(dayKey(new Date(2026, 11, 31, 0, 1)), '2026-12-31');
});

test('addDays and dayNumber cross month, year and leap-day boundaries', () => {
  assert.equal(addDays('2026-12-31', 1), '2027-01-01');
  assert.equal(addDays('2028-03-01', -1), '2028-02-29');
  assert.equal(dayNumber('2026-03-02') - dayNumber('2026-02-27'), 3);
  assert.equal(dayNumber('1970-01-01'), 0);
});

test('withDay keeps a sorted unique list', () => {
  assert.deepEqual(withDay(['2026-01-03', '2026-01-01'], '2026-01-02'), ['2026-01-01', '2026-01-02', '2026-01-03']);
  assert.deepEqual(withDay(['2026-01-01'], '2026-01-01'), ['2026-01-01']);
  assert.deepEqual(withDay(undefined, '2026-01-01'), ['2026-01-01']);
  assert.deepEqual(withDay(['2026-01-01', '2026-01-02', '2026-01-03'], '2026-01-04', 2), ['2026-01-03', '2026-01-04']);
});

test('streak counts consecutive days ending today', () => {
  const s = streakInfo(['2026-05-01', '2026-05-02', '2026-05-03'], '2026-05-03');
  assert.deepEqual(s, { current: 3, best: 3, activeToday: true, atRisk: false, totalDays: 3 });
});

test('streak is still alive (at risk) when the last active day was yesterday', () => {
  const s = streakInfo(['2026-05-01', '2026-05-02'], '2026-05-03');
  assert.equal(s.current, 2);
  assert.equal(s.atRisk, true);
  assert.equal(s.activeToday, false);
});

test('streak resets after a missed day, best is kept', () => {
  const s = streakInfo(['2026-04-01', '2026-04-02', '2026-04-03', '2026-04-04', '2026-05-01'], '2026-05-03');
  assert.equal(s.current, 0);
  assert.equal(s.best, 4);
  assert.equal(s.atRisk, false);
});

test('streak handles empty, unsorted and duplicate input', () => {
  assert.deepEqual(streakInfo(undefined, '2026-05-03'), { current: 0, best: 0, activeToday: false, atRisk: false, totalDays: 0 });
  const s = streakInfo(['2026-12-31', '2027-01-01', '2026-12-31', '2026-12-30'], '2027-01-01');
  assert.equal(s.current, 3);
  assert.equal(s.totalDays, 3);
});

const index = Array.from({ length: 7 }, (_, i) => ({ id: `inc-${i}` }));

test('incident of the day is stable, and cycles through every incident before repeating', () => {
  assert.equal(incidentOfTheDay(index, '2026-06-01')?.id, incidentOfTheDay([...index].reverse(), '2026-06-01')?.id);
  const seen = new Set(Array.from({ length: 7 }, (_, i) => incidentOfTheDay(index, addDays('2026-06-01', i))!.id));
  assert.equal(seen.size, 7);
  assert.equal(incidentOfTheDay(index, '2026-06-01')?.id, incidentOfTheDay(index, '2026-06-08')?.id);
  assert.equal(incidentOfTheDay([], '2026-06-01'), undefined);
});

const q = (incident: string, n: number): QuizItem => ({
  incident, title: incident, type: 'outage', question: `${incident} q${n}`, options: ['a', 'b'], answer: 0, explanation: '',
});
const pool = [[q('a', 0), q('a', 1)], [q('b', 0)], [], [q('c', 0), q('c', 1), q('c', 2)], [q('d', 0)]];

test('daily quiz picks questions from different incidents, the same all day', () => {
  const qs = dailyQuestions(pool, '2026-06-01', 3);
  assert.equal(qs.length, 3);
  assert.equal(new Set(qs.map((x) => x.incident)).size, 3);
  assert.deepEqual(dailyQuestions(pool, '2026-06-01', 3), qs);
  const days = new Set(Array.from({ length: 10 }, (_, i) => dailyQuestions(pool, addDays('2026-06-01', i), 3).map((x) => x.question).join('|')));
  assert.ok(days.size > 1, 'questions change from day to day');
  assert.equal(dailyQuestions([[], []], '2026-06-01', 3).length, 0);
});

test('dailyQuizzesDone counts finished days only', () => {
  const p = { ...emptyProgress(), daily: { '2026-06-01': { quizDone: true as const }, '2026-06-02': { quiz: {} }, '2026-06-03': { quizDone: true as const, iotd: true as const } } };
  assert.equal(dailyQuizzesDone(p), 2);
  assert.equal(dailyQuizzesDone(emptyProgress()), 0);
});
