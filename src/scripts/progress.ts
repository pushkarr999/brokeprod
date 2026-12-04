// Browser-side progress store: localStorage first (spec section 7), with an in-memory
// fallback so the game still works for the session when storage is blocked.
import { pick, XP_QUIPS, LEVEL_UP_QUIPS } from '../lib/quips.ts';
import {
  emptyProgress, emptyIncident, levelFor, readXp, XP, earnedBadges, isCleared,
  dayKey, withDay, streakInfo, incidentOfTheDay,
  type Progress, type IncidentProgress, type Depth, type Rating, type IndexEntry, type DailyProgress,
} from '../lib/game.ts';

const KEY = 'brokeprod:progress:v1';
let memory: Progress | null = null;
let indexPromise: Promise<IndexEntry[]> | null = null;

export function load(): Progress {
  if (memory) return memory;
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && parsed.v === 1) memory = { ...emptyProgress(), ...parsed };
    }
  } catch {}
  return (memory ??= emptyProgress());
}

function save(p: Progress) {
  memory = p;
  try { localStorage.setItem(KEY, JSON.stringify(p)); } catch {}
  window.dispatchEvent(new CustomEvent('fl:progress', { detail: p }));
}

export function reset() {
  // resetAt lets a synced account know this reset is newer than copies on other devices
  save({ ...emptyProgress(), resetAt: Date.now() });
}

/** Replace progress wholesale (after merging with the account's copy). No XP toasts. */
export function replaceAll(p: Progress) {
  save(p);
  void announceBadges();
}

export function incident(id: string): IncidentProgress {
  const p = load();
  return { ...emptyIncident(), ...(p.incidents[id] ?? {}) };
}

export function getIndex(): Promise<IndexEntry[]> {
  return (indexPromise ??= fetch('/data/incidents.json').then((r) => r.json()).catch(() => []));
}

/**
 * Commit a new progress object that grants `gained` XP: marks today active for the
 * streak, saves, and shows XP / level-up / streak toasts.
 */
function commit(prev: Progress, next: Progress, gained: number, label: string) {
  const today = dayKey();
  // time-of-day secrets (any studying counts for Night Shift)
  if (new Date().getHours() < 5) next.secrets = [...new Set([...(next.secrets ?? []), 'night-shift'])];
  const wasActive = streakInfo(prev.days, today).activeToday;
  if (gained > 0) next.days = withDay(next.days, today);
  save(next);
  if (gained > 0) {
    toast(`+${gained} XP`, `${label}. ${pick(XP_QUIPS)}`, 'xp');
    const before = levelFor(prev.xp);
    const after = levelFor(next.xp);
    if (after.index > before.index) toast(`Level up: ${after.name}`, LEVEL_UP_QUIPS[after.name] ?? `You reached level ${after.number}.`, 'level');
    const streak = streakInfo(next.days, today).current;
    if (!wasActive && streak >= 2) toast(`Streak: ${streak} days`, 'Back on call. Come back tomorrow to keep it going.', 'level');
  }
}

/** Apply a change to one incident and grant XP. Returns XP granted. */
function update(id: string, change: (ip: IncidentProgress) => number, label: string): number {
  const p = load();
  const ip = { ...emptyIncident(), ...(p.incidents[id] ?? {}) };
  const gained = change(ip);
  if (gained < 0) return 0; // no-op signalled by change()
  commit(p, { ...p, xp: p.xp + gained, incidents: { ...p.incidents, [id]: ip } }, gained, label);
  void checkFriday(id).then(() => checkIncidentOfTheDay(id)).then(announceBadges);
  return gained;
}

/** Bonus XP for clearing today's incident of the day (once per day). */
async function checkIncidentOfTheDay(id: string) {
  const index = await getIndex();
  const today = dayKey();
  const entry = incidentOfTheDay(index, today);
  const p = load();
  if (!entry || entry.id !== id || p.daily?.[today]?.iotd || !isCleared(p.incidents[id], entry)) return;
  const day: DailyProgress = { ...(p.daily?.[today] ?? {}), iotd: true };
  commit(p, { ...p, xp: p.xp + XP.incidentOfTheDay, daily: { ...p.daily, [today]: day } }, XP.incidentOfTheDay, 'Cleared the incident of the day');
}

export function daily(key = dayKey()): DailyProgress {
  return load().daily?.[key] ?? {};
}

/** Daily quiz answer for slot `slot` of `total`. Awards XP once per slot, plus a bonus for finishing. */
export function recordDailyQuiz(slot: number, total: number, choice: number, correct: boolean) {
  const today = dayKey();
  const p = load();
  const day: DailyProgress = { ...(p.daily?.[today] ?? {}) };
  if (day.quiz && String(slot) in day.quiz) return 0;
  day.quiz = { ...day.quiz, [slot]: { choice, correct } };
  let gained = correct ? XP.dailyQuizCorrect : 0;
  let label = 'Daily quiz';
  if (Object.keys(day.quiz).length >= total && !day.quizDone) {
    day.quizDone = true;
    gained += XP.dailyQuizDone;
    label = 'Finished the daily quiz';
  }
  commit(p, { ...p, xp: p.xp + gained, daily: { ...p.daily, [today]: day } }, gained, label);
  void announceBadges();
  return gained;
}

/** Friday Deployer: clear an incident on a Friday. */
async function checkFriday(id: string) {
  if (new Date().getDay() !== 5) return;
  const entry = (await getIndex()).find((e) => e.id === id);
  const p = load();
  if (entry && isCleared(p.incidents[id], entry) && !p.secrets?.includes('friday-deployer')) {
    save({ ...p, secrets: [...(p.secrets ?? []), 'friday-deployer'] });
  }
}

/** Unlock a hidden achievement (e.g. from the Konami code). */
export function unlockSecret(id: string) {
  const p = load();
  if (p.secrets?.includes(id)) return false;
  save({ ...p, secrets: [...(p.secrets ?? []), id] });
  void announceBadges();
  return true;
}

async function announceBadges() {
  const index = await getIndex();
  if (!index.length) return;
  const p = load();
  const fresh = earnedBadges(p, index).filter((b) => !p.seenBadges.includes(b.id));
  if (!fresh.length) return;
  fresh.forEach((b) => toast(`Badge: ${b.name}`, b.how, 'badge'));
  save({ ...p, seenBadges: [...p.seenBadges, ...fresh.map((b) => b.id)] });
}

export function visit(id: string) {
  const p = load();
  const ip = { ...emptyIncident(), ...(p.incidents[id] ?? {}), visitedAt: Date.now() };
  save({ ...p, lastVisited: id, incidents: { ...p.incidents, [id]: ip } });
}

export const markRead = (id: string, depth: Depth, severity: number) =>
  update(id, (ip) => {
    if (ip.read[depth]) return -1;
    ip.read = { ...ip.read, [depth]: true };
    return readXp(depth, severity);
  }, `Finished the ${depth === 'deep' ? 'deep dive' : depth + ' read'}`);

export const markReplayDone = (id: string) =>
  update(id, (ip) => {
    if (ip.replayDone) return -1;
    ip.replayDone = true;
    return XP.replayDone;
  }, 'Watched the whole replay');

export const recordPrediction = (id: string, step: number, correct: boolean) =>
  update(id, (ip) => {
    if (String(step) in ip.predictions) return -1;
    ip.predictions = { ...ip.predictions, [step]: correct };
    return correct ? XP.prediction : 0;
  }, 'Correct prediction');

export const recordQuiz = (id: string, q: number, choice: number, correct: boolean) =>
  update(id, (ip) => {
    if (String(q) in ip.quiz) return -1;
    ip.quiz = { ...ip.quiz, [q]: { choice, correct } };
    return correct ? XP.quizCorrect : 0;
  }, 'Correct answer');

export const recordInterview = (id: string, q: number, rating: Rating) =>
  update(id, (ip) => {
    if (String(q) in ip.interview) return -1;
    ip.interview = { ...ip.interview, [q]: rating };
    return XP.interview[rating];
  }, 'Interview practice');

// ---------- Toasts ----------
let region: HTMLElement | null = null;
function toast(title: string, body: string, kind: 'xp' | 'level' | 'badge') {
  if (!region) {
    region = document.createElement('div');
    region.className = 'toasts';
    region.setAttribute('role', 'status');
    region.setAttribute('aria-live', 'polite');
    document.body.append(region);
  }
  const el = document.createElement('div');
  el.className = `toast toast-${kind}`;
  const strong = document.createElement('strong');
  strong.textContent = title;
  const span = document.createElement('span');
  span.textContent = body;
  el.append(strong, span);
  region.append(el);
  const ttl = kind === 'xp' ? 2200 : 4500;
  setTimeout(() => { el.classList.add('out'); setTimeout(() => el.remove(), 300); }, ttl);
}
