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
};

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
  family: 'root' | 'era' | 'world' | 'skill' | 'secret';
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
