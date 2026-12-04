// Game rules shared by the browser (awarding, HUD) and the build (profile page copy).
// Pure functions only: no DOM, no storage.

export type Depth = 'quick' | 'engineer' | 'deep';
export type Rating = 'got' | 'partly' | 'missed';

/** Slim per-incident metadata, served at /data/incidents.json for client-side badge checks. */
export interface IndexEntry {
  id: string;
  title: string;
  type: 'outage' | 'vulnerability' | 'attack' | 'supply_chain';
  date: string;
  severity: number;
  difficulty: 'beginner' | 'intermediate' | 'advanced';
  root_causes: string[];
  technologies: string[];
  quizCount: number;
  interviewCount: number;
}

export interface IncidentProgress {
  read: Partial<Record<Depth, true>>;
  replayDone?: true;
  /** replay step order -> was the prediction correct */
  predictions: Record<string, boolean>;
  /** quiz question index -> chosen option index */
  quiz: Record<string, { choice: number; correct: boolean }>;
  /** interview question index -> self rating */
  interview: Record<string, Rating>;
  visitedAt?: number;
}

export interface Progress {
  v: 1;
  xp: number;
  incidents: Record<string, IncidentProgress>;
  lastVisited?: string;
  /** badges the player has already been told about */
  seenBadges: string[];
  /** hidden achievements unlocked by doing something (e.g. the Konami code) */
  secrets?: string[];
  /** local dates (YYYY-MM-DD) on which the player earned any XP, sorted, for streaks */
  days?: string[];
  /** per local date: daily quiz answers and bonuses */
  daily?: Record<string, DailyProgress>;
  /** when progress was last reset (ms); a newer reset wins over older copies when syncing */
  resetAt?: number;
}

export interface DailyProgress {
  /** daily quiz slot (0..n-1) -> answer */
  quiz?: Record<string, { choice: number; correct: boolean }>;
  quizDone?: true;
  /** cleared the incident of the day on its day */
  iotd?: true;
}

export const emptyProgress = (): Progress => ({ v: 1, xp: 0, incidents: {}, seenBadges: [] });
export const emptyIncident = (): IncidentProgress => ({ read: {}, predictions: {}, quiz: {}, interview: {} });

// ---------- XP ----------
export const XP = {
  read: { quick: 10, engineer: 20, deep: 30 } as Record<Depth, number>,
  replayDone: 15,
  prediction: 5,
  quizCorrect: 10,
  interview: { got: 10, partly: 6, missed: 3 } as Record<Rating, number>,
  dailyQuizCorrect: 10,
  dailyQuizDone: 20,
  incidentOfTheDay: 25,
};

// ---------- Days, streaks and the daily habit (spec section 7, Phase 5) ----------
/** Local calendar date as YYYY-MM-DD, so "today" flips at the player's own midnight. */
export function dayKey(d: Date = new Date()) {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

/** Whole days since 1970-01-01 for a YYYY-MM-DD key (timezone independent). */
export function dayNumber(key: string) {
  return Math.round(Date.parse(`${key}T00:00:00Z`) / 86400000);
}

export function addDays(key: string, n: number) {
  return new Date((dayNumber(key) + n) * 86400000).toISOString().slice(0, 10);
}

/** Add a day to a sorted, unique list of day keys (about 11 bytes a day, so ten years is cheap). */
export function withDay(days: string[] | undefined, key: string, keep = 3660) {
  const set = new Set(days ?? []);
  set.add(key);
  return [...set].sort().slice(-keep);
}

/**
 * Current streak = consecutive active days ending today, or ending yesterday if today
 * has no activity yet (the streak is still alive until the day is over).
 */
export function streakInfo(days: string[] | undefined, today: string) {
  const list = [...new Set(days ?? [])].sort();
  const nums = list.map(dayNumber);
  let best = 0;
  let run = 0;
  for (let i = 0; i < nums.length; i++) {
    run = i > 0 && nums[i] === nums[i - 1] + 1 ? run + 1 : 1;
    best = Math.max(best, run);
  }
  const t = dayNumber(today);
  const have = new Set(nums);
  const activeToday = have.has(t);
  let current = 0;
  for (let d = activeToday ? t : t - 1; have.has(d); d--) current++;
  return { current, best, activeToday, atRisk: !activeToday && current > 0, totalDays: list.length };
}

/** Small deterministic PRNG (mulberry32) seeded from a string. */
export function seeded(seed: string) {
  let h = 1779033703 ^ seed.length;
  for (let i = 0; i < seed.length; i++) {
    h = Math.imul(h ^ seed.charCodeAt(i), 3432918353);
    h = (h << 13) | (h >>> 19);
  }
  let a = h >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function shuffled<T>(items: T[], rand: () => number) {
  const out = [...items];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

/**
 * Incident of the day: walk a fixed shuffle of the archive one incident per day,
 * so nothing repeats until every incident has had its turn.
 */
export function incidentOfTheDay<T extends { id: string }>(index: T[], key: string): T | undefined {
  if (!index.length) return undefined;
  const order = shuffled([...index].sort((a, b) => a.id.localeCompare(b.id)), seeded('brokeprod:iotd'));
  const n = order.length;
  return order[((dayNumber(key) % n) + n) % n];
}

export interface QuizItem {
  incident: string;
  title: string;
  type: IndexEntry['type'];
  question: string;
  options: string[];
  answer: number;
  explanation: string;
}

/** Daily quiz: `count` questions from different incidents, the same for everyone on a given day. */
export function dailyQuestions(pool: QuizItem[][], key: string, count = 3): QuizItem[] {
  const rand = seeded(`brokeprod:daily:${key}`);
  return shuffled(pool.filter((qs) => qs.length > 0), rand)
    .slice(0, count)
    .map((qs) => qs[Math.floor(rand() * qs.length)]);
}

export function dailyQuizzesDone(progress: Progress) {
  return Object.values(progress.daily ?? {}).filter((d) => d.quizDone).length;
}

/** Reading XP scales with severity: severity 1 -> 0.8x, 3 -> 1.2x, 5 -> 1.6x. */
export function readXp(depth: Depth, severity: number) {
  return Math.round(XP.read[depth] * (0.6 + 0.2 * severity));
}

// ---------- Levels (spec section 7) ----------
export const LEVELS = [
  { name: 'Intern', xp: 0 },
  { name: 'Junior Engineer', xp: 150 },
  { name: 'On-Call Engineer', xp: 450 },
  { name: 'SRE', xp: 1000 },
  { name: 'Senior SRE', xp: 1900 },
  { name: 'Incident Commander', xp: 3200 },
  { name: 'Principal', xp: 5000 },
] as const;

export function levelFor(xp: number) {
  let i = 0;
  while (i + 1 < LEVELS.length && xp >= LEVELS[i + 1].xp) i++;
  const current = LEVELS[i];
  const next = LEVELS[i + 1];
  const into = xp - current.xp;
  const span = next ? next.xp - current.xp : 1;
  return {
    index: i,
    number: i + 1,
    name: current.name,
    next: next?.name,
    toNext: next ? next.xp - xp : 0,
    fraction: next ? Math.min(1, into / span) : 1,
  };
}

// ---------- Completion ----------
/** An incident is "cleared" once you've read at least one depth and answered every quiz question. */
export function isCleared(p: IncidentProgress | undefined, entry: IndexEntry) {
  if (!p) return false;
  const anyRead = Object.keys(p.read).length > 0;
  return anyRead && Object.keys(p.quiz).length >= entry.quizCount;
}

export function isStarted(p: IncidentProgress | undefined) {
  if (!p) return false;
  return (
    Object.keys(p.read).length > 0 ||
    Object.keys(p.quiz).length > 0 ||
    Object.keys(p.predictions).length > 0 ||
    Object.keys(p.interview).length > 0 ||
    !!p.replayDone
  );
}

export function stats(progress: Progress, index: IndexEntry[]) {
  const all = Object.values(progress.incidents);
  const quizAnswers = all.flatMap((p) => Object.values(p.quiz));
  const preds = all.flatMap((p) => Object.values(p.predictions));
  const ratings = all.flatMap((p) => Object.values(p.interview));
  return {
    cleared: index.filter((e) => isCleared(progress.incidents[e.id], e)).length,
    started: index.filter((e) => isStarted(progress.incidents[e.id])).length,
    quizCorrect: quizAnswers.filter((a) => a.correct).length,
    quizAnswered: quizAnswers.length,
    predictionsCorrect: preds.filter(Boolean).length,
    predictionsMade: preds.length,
    interviewGot: ratings.filter((r) => r === 'got').length,
    interviewRated: ratings.length,
    deepReads: all.filter((p) => p.read.deep).length,
    replaysDone: all.filter((p) => p.replayDone).length,
  };
}

// ---------- Badges (spec section 7) ----------
export interface Badge {
  id: string;
  name: string;
  how: string;
  family: 'root' | 'era' | 'world' | 'skill' | 'streak' | 'secret';
  /** hidden badges show as ??? until earned */
  hidden?: boolean;
  /** returns [have, goal] */
  measure: (progress: Progress, index: IndexEntry[]) => [number, number];
}

const clearedWhere = (pred: (e: IndexEntry) => boolean, goal: number) =>
  (progress: Progress, index: IndexEntry[]): [number, number] => {
    const pool = index.filter(pred);
    const have = pool.filter((e) => isCleared(progress.incidents[e.id], e)).length;
    return [have, Math.min(goal, pool.length)];
  };
const secret = (id: string) => (progress: Progress): [number, number] => [progress.secrets?.includes(id) ? 1 : 0, 1];
const rc = (...causes: string[]) => (e: IndexEntry) => e.root_causes.some((c) => causes.includes(c));
const allIn = (type: IndexEntry['type']) => (progress: Progress, index: IndexEntry[]): [number, number] => {
  const pool = index.filter((e) => e.type === type);
  return [pool.filter((e) => isCleared(progress.incidents[e.id], e)).length, pool.length];
};

export const BADGES: Badge[] = [
  { id: 'first-responder', name: 'First Responder', family: 'skill', how: 'Clear your first incident.', measure: clearedWhere(() => true, 1) },
  { id: 'dns-detective', name: 'DNS Detective', family: 'root', how: 'Clear 3 incidents involving DNS.', measure: clearedWhere((e) => e.technologies.some((t) => /\bDNS\b/i.test(t)), 3) },
  { id: 'config-survivor', name: 'Config Survivor', family: 'root', how: 'Clear 3 incidents caused by a config pushed globally.', measure: clearedWhere(rc('config pushed globally'), 3) },
  { id: 'supply-chain-sleuth', name: 'Supply Chain Sleuth', family: 'root', how: 'Clear 4 supply chain incidents.', measure: clearedWhere((e) => e.type === 'supply_chain', 4) },
  { id: 'memory-guardian', name: 'Memory Guardian', family: 'root', how: 'Clear 3 memory-safety incidents.', measure: clearedWhere(rc('memory safety'), 3) },
  { id: 'patch-pilot', name: 'Patch Pilot', family: 'root', how: 'Clear 3 incidents caused by unpatched flaws.', measure: clearedWhere(rc('unpatched flaw'), 3) },
  { id: 'social-shield', name: 'Social Shield', family: 'root', how: 'Clear 3 social engineering incidents.', measure: clearedWhere(rc('social engineering'), 3) },
  { id: 'key-keeper', name: 'Key Keeper', family: 'root', how: 'Clear 3 incidents involving stolen credentials or missing MFA.', measure: clearedWhere(rc('stolen credentials', 'missing MFA'), 3) },
  { id: 'cascade-catcher', name: 'Cascade Catcher', family: 'root', how: 'Clear 3 dependency cascade incidents.', measure: clearedWhere(rc('dependency cascade'), 3) },
  { id: 'route-ranger', name: 'Route Ranger', family: 'root', how: 'Clear 3 network control plane incidents.', measure: clearedWhere(rc('network control plane'), 3) },
  { id: 'clock-watcher', name: 'Clock Watcher', family: 'root', how: 'Clear 2 incidents caused by dates, time or certificates.', measure: clearedWhere(rc('dates/time/certificates'), 2) },
  { id: 'human-factor', name: 'Human Factor', family: 'root', how: 'Clear 3 incidents caused by operator mistakes.', measure: clearedWhere(rc('operator mistake'), 3) },
  { id: 'internet-archaeologist', name: 'Internet Archaeologist', family: 'era', how: 'Clear every incident from before 2000.', measure: clearedWhere((e) => Number(e.date.slice(0, 4)) < 2000, 99) },
  { id: 'world-outage', name: 'Outage Veteran', family: 'world', how: 'Clear every Cloud Outages incident.', measure: allIn('outage') },
  { id: 'world-vulnerability', name: 'Exploit Expert', family: 'world', how: 'Clear every Exploits incident.', measure: allIn('vulnerability') },
  { id: 'world-attack', name: 'Breach Buster', family: 'world', how: 'Clear every Security Breaches incident.', measure: allIn('attack') },
  { id: 'world-supply_chain', name: 'Chain Breaker', family: 'world', how: 'Clear every Supply Chain incident.', measure: allIn('supply_chain') },
  { id: 'oracle', name: 'Oracle', family: 'skill', how: 'Predict 10 replay steps correctly.', measure: (p, i) => [stats(p, i).predictionsCorrect, 10] },
  { id: 'quiz-whiz', name: 'Quiz Whiz', family: 'skill', how: 'Answer 25 quiz questions correctly.', measure: (p, i) => [stats(p, i).quizCorrect, 25] },
  { id: 'interview-ready', name: 'Interview Ready', family: 'skill', how: 'Rate 10 interview answers as "got it".', measure: (p, i) => [stats(p, i).interviewGot, 10] },
  { id: 'deep-diver', name: 'Deep Diver', family: 'skill', how: 'Finish 10 deep dives.', measure: (p, i) => [stats(p, i).deepReads, 10] },
  { id: 'on-call-rotation', name: 'On-Call Rotation', family: 'streak', how: 'Keep a 3-day streak.', measure: (p) => [streakInfo(p.days, dayKey()).best, 3] },
  { id: 'week-on-call', name: 'Week On Call', family: 'streak', how: 'Keep a 7-day streak.', measure: (p) => [streakInfo(p.days, dayKey()).best, 7] },
  { id: 'pager-veteran', name: 'Pager Veteran', family: 'streak', how: 'Keep a 30-day streak.', measure: (p) => [streakInfo(p.days, dayKey()).best, 30] },
  { id: 'daily-standup', name: 'Daily Standup', family: 'streak', how: 'Finish 10 daily quizzes.', measure: (p) => [dailyQuizzesDone(p), 10] },
  { id: 'chaos-monkey', name: 'Chaos Monkey', family: 'secret', hidden: true, how: 'Entered the Konami code. Netflix would be proud.', measure: secret('chaos-monkey') },
  { id: 'friday-deployer', name: 'Friday Deployer', family: 'secret', hidden: true, how: 'Cleared an incident on a Friday. Bold.', measure: secret('friday-deployer') },
  { id: 'night-shift', name: 'Night Shift', family: 'secret', hidden: true, how: 'Studied an incident between midnight and 5am. Go to bed.', measure: secret('night-shift') },
];

export function earnedBadges(progress: Progress, index: IndexEntry[]) {
  return BADGES.filter((b) => {
    const [have, goal] = b.measure(progress, index);
    return goal > 0 && have >= goal;
  });
}

// ---------- Sync across devices (Phase 5 accounts) ----------
/** XP rebuilt from what is recorded; every award in the game leaves a record. */
export function computeXp(p: Progress, index: Pick<IndexEntry, 'id' | 'severity'>[]) {
  const severity = new Map(index.map((e) => [e.id, e.severity]));
  let xp = 0;
  for (const [id, ip] of Object.entries(p.incidents ?? {})) {
    for (const depth of Object.keys(ip.read ?? {}) as Depth[]) if (depth in XP.read) xp += readXp(depth, severity.get(id) ?? 3);
    if (ip.replayDone) xp += XP.replayDone;
    xp += Object.values(ip.predictions ?? {}).filter(Boolean).length * XP.prediction;
    xp += Object.values(ip.quiz ?? {}).filter((a) => a.correct).length * XP.quizCorrect;
    for (const r of Object.values(ip.interview ?? {})) xp += XP.interview[r] ?? 0;
  }
  for (const d of Object.values(p.daily ?? {})) {
    xp += Object.values(d.quiz ?? {}).filter((a) => a.correct).length * XP.dailyQuizCorrect;
    if (d.quizDone) xp += XP.dailyQuizDone;
    if (d.iotd) xp += XP.incidentOfTheDay;
  }
  return xp;
}

const union = (a?: string[], b?: string[]) => [...new Set([...(a ?? []), ...(b ?? [])])];
/** Answers recorded on `a` win over `b` (an answer, once given, is final). */
const keepFirst = <T>(a?: Record<string, T>, b?: Record<string, T>) => ({ ...(b ?? {}), ...(a ?? {}) });

function mergeIncident(a: IncidentProgress | undefined, b: IncidentProgress | undefined): IncidentProgress {
  const x = { ...emptyIncident(), ...(a ?? {}) };
  const y = { ...emptyIncident(), ...(b ?? {}) };
  const out: IncidentProgress = {
    read: { ...y.read, ...x.read },
    predictions: keepFirst(x.predictions, y.predictions),
    quiz: keepFirst(x.quiz, y.quiz),
    interview: keepFirst(x.interview, y.interview),
  };
  if (x.replayDone || y.replayDone) out.replayDone = true;
  const visited = Math.max(x.visitedAt ?? 0, y.visitedAt ?? 0);
  if (visited) out.visitedAt = visited;
  return out;
}

/**
 * Merge two copies of progress (e.g. the account's and this browser's). Everything earned on
 * either side is kept; if both answered the same question, `a`'s answer wins. A reset is the
 * exception: the copy with the newer `resetAt` replaces the other wholesale.
 */
export function mergeProgress(a: Progress | null | undefined, b: Progress | null | undefined, index: Pick<IndexEntry, 'id' | 'severity'>[]): Progress {
  if (!a) return b ? { ...emptyProgress(), ...b } : emptyProgress();
  if (!b) return { ...emptyProgress(), ...a };
  if ((a.resetAt ?? 0) !== (b.resetAt ?? 0)) return { ...emptyProgress(), ...((a.resetAt ?? 0) > (b.resetAt ?? 0) ? a : b) };
  const incidents: Record<string, IncidentProgress> = {};
  for (const id of union(Object.keys(a.incidents ?? {}), Object.keys(b.incidents ?? {}))) {
    incidents[id] = mergeIncident(a.incidents?.[id], b.incidents?.[id]);
  }
  const daily: Record<string, DailyProgress> = {};
  for (const key of union(Object.keys(a.daily ?? {}), Object.keys(b.daily ?? {}))) {
    const x = a.daily?.[key] ?? {};
    const y = b.daily?.[key] ?? {};
    const d: DailyProgress = {};
    if (x.quiz || y.quiz) d.quiz = keepFirst(x.quiz, y.quiz);
    if (x.quizDone || y.quizDone) d.quizDone = true;
    if (x.iotd || y.iotd) d.iotd = true;
    daily[key] = d;
  }
  const lastA = a.lastVisited ? incidents[a.lastVisited]?.visitedAt ?? 0 : -1;
  const lastB = b.lastVisited ? incidents[b.lastVisited]?.visitedAt ?? 0 : -1;
  const out: Progress = {
    v: 1,
    xp: 0,
    incidents,
    seenBadges: union(a.seenBadges, b.seenBadges),
  };
  const lastVisited = lastB > lastA ? b.lastVisited : a.lastVisited ?? b.lastVisited;
  if (lastVisited) out.lastVisited = lastVisited;
  const secrets = union(a.secrets, b.secrets);
  if (secrets.length) out.secrets = secrets;
  const days = union(a.days, b.days).sort();
  if (days.length) out.days = days;
  if (Object.keys(daily).length) out.daily = daily;
  if (a.resetAt) out.resetAt = a.resetAt;
  out.xp = Math.max(a.xp ?? 0, b.xp ?? 0, computeXp(out, index));
  return out;
}
