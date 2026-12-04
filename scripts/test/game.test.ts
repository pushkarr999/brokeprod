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

// ---------- sync merge ----------
import { mergeProgress, computeXp, readXp, XP, type Progress } from '../../src/lib/game.ts';

const sev = [{ id: 'a', severity: 5 }, { id: 'b', severity: 1 }];
const base = (): Progress => ({ v: 1, xp: 0, incidents: {}, seenBadges: [] });

test('computeXp rebuilds XP from every kind of record', () => {
  const p: Progress = {
    ...base(),
    incidents: {
      a: { read: { quick: true, deep: true }, replayDone: true, predictions: { 1: true, 2: false }, quiz: { 0: { choice: 1, correct: true }, 1: { choice: 0, correct: false } }, interview: { 0: 'got', 1: 'missed' } },
    },
    daily: { '2026-06-01': { quiz: { 0: { choice: 0, correct: true } }, quizDone: true, iotd: true } },
  };
  const want = readXp('quick', 5) + readXp('deep', 5) + XP.replayDone + XP.prediction + XP.quizCorrect + XP.interview.got + XP.interview.missed
    + XP.dailyQuizCorrect + XP.dailyQuizDone + XP.incidentOfTheDay;
  assert.equal(computeXp(p, sev), want);
});

test('merge keeps everything earned on either device and recomputes XP', () => {
  const phone: Progress = { ...base(), xp: readXp('quick', 5), incidents: { a: { read: { quick: true }, predictions: {}, quiz: {}, interview: {}, visitedAt: 10 } }, lastVisited: 'a', days: ['2026-06-01'], seenBadges: ['x'] };
  const laptop: Progress = { ...base(), xp: readXp('engineer', 1) + XP.quizCorrect, incidents: { b: { read: { engineer: true }, predictions: {}, quiz: { 0: { choice: 2, correct: true } }, interview: {}, visitedAt: 20 } }, lastVisited: 'b', days: ['2026-06-02'], secrets: ['night-shift'], seenBadges: ['y'] };
  const m = mergeProgress(phone, laptop, sev);
  assert.deepEqual(Object.keys(m.incidents).sort(), ['a', 'b']);
  assert.equal(m.xp, phone.xp + laptop.xp);
  assert.deepEqual(m.days, ['2026-06-01', '2026-06-02']);
  assert.deepEqual(m.seenBadges.sort(), ['x', 'y']);
  assert.deepEqual(m.secrets, ['night-shift']);
  assert.equal(m.lastVisited, 'b', 'most recently visited incident wins');
  assert.deepEqual(mergeProgress(laptop, phone, sev).incidents, m.incidents);
});

test('merge: the first side wins when both answered the same question, and is idempotent', () => {
  const a: Progress = { ...base(), incidents: { a: { read: {}, predictions: {}, quiz: { 0: { choice: 1, correct: true } }, interview: { 0: 'got' } } } };
  const b: Progress = { ...base(), incidents: { a: { read: {}, predictions: {}, quiz: { 0: { choice: 2, correct: false }, 1: { choice: 0, correct: true } }, interview: { 0: 'missed' } } } };
  const m = mergeProgress(a, b, sev);
  assert.deepEqual(m.incidents.a.quiz, { 0: { choice: 1, correct: true }, 1: { choice: 0, correct: true } });
  assert.equal(m.incidents.a.interview[0], 'got');
  assert.equal(m.xp, 2 * XP.quizCorrect + XP.interview.got);
  assert.deepEqual(mergeProgress(m, m, sev), m);
  assert.deepEqual(mergeProgress(m, b, sev), m);
});

test('merge never lowers XP below either copy', () => {
  const a: Progress = { ...base(), xp: 999 };
  assert.equal(mergeProgress(a, base(), sev).xp, 999);
});

test('merge: the newer reset replaces the older copy wholesale', () => {
  const old: Progress = { ...base(), xp: 50, incidents: { a: { read: { quick: true }, predictions: {}, quiz: {}, interview: {} } } };
  const wiped: Progress = { ...base(), resetAt: 1000 };
  assert.deepEqual(mergeProgress(old, wiped, sev), { ...base(), resetAt: 1000 });
  assert.deepEqual(mergeProgress(wiped, old, sev), { ...base(), resetAt: 1000 });
  const after: Progress = { ...base(), resetAt: 1000, xp: 5, incidents: { b: { read: {}, predictions: { 1: true }, quiz: {}, interview: {} } } };
  assert.equal(mergeProgress(wiped, after, sev).xp, 5, 'same reset: normal merge');
});

test('merge with nothing on one side', () => {
  const a: Progress = { ...base(), xp: 3 };
  assert.deepEqual(mergeProgress(null, a, sev), a);
  assert.deepEqual(mergeProgress(a, undefined, sev), a);
});
