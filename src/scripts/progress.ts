// Browser-side progress store: localStorage first (spec section 7), with an in-memory
// fallback so the game still works for the session when storage is blocked.
import {
  emptyProgress, emptyIncident, levelFor, readXp, XP, earnedBadges,
  type Progress, type IncidentProgress, type Depth, type Rating, type IndexEntry,
} from '../lib/game.ts';

const KEY = 'faultline:progress:v1';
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
  memory = emptyProgress();
  try { localStorage.removeItem(KEY); } catch {}
  window.dispatchEvent(new CustomEvent('fl:progress', { detail: memory }));
}

export function incident(id: string): IncidentProgress {
  const p = load();
  return { ...emptyIncident(), ...(p.incidents[id] ?? {}) };
}

export function getIndex(): Promise<IndexEntry[]> {
  return (indexPromise ??= fetch('/data/incidents.json').then((r) => r.json()).catch(() => []));
}

/** Apply a change to one incident and grant XP. Returns XP granted. */
function update(id: string, change: (ip: IncidentProgress) => number, label: string): number {
  const p = load();
  const ip = { ...emptyIncident(), ...(p.incidents[id] ?? {}) };
  const gained = change(ip);
  if (gained < 0) return 0; // no-op signalled by change()
  const before = levelFor(p.xp);
  const next: Progress = { ...p, xp: p.xp + gained, incidents: { ...p.incidents, [id]: ip } };
  save(next);
  if (gained > 0) {
    toast(`+${gained} XP`, label, 'xp');
    const after = levelFor(next.xp);
    if (after.index > before.index) toast(`Level up: ${after.name}`, `You reached level ${after.number}.`, 'level');
  }
  void announceBadges();
  return gained;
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
