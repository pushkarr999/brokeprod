// Social post drafts (spec section 13): every incident becomes a LinkedIn post and an X post,
// hooked on its interview question. Built only from the incident's own (sourced) fields, so a
// draft never says anything the page doesn't. No AI involved.

export interface SocialInput {
  id: string;
  title: string;
  tagline: string;
  type: 'outage' | 'vulnerability' | 'attack' | 'supply_chain';
  depth_quick: string;
  lessons: string[];
  interview_questions: { type: string; question: string }[];
}

export const SITE_URL = 'https://brokeprod.pages.dev';
const X_LIMIT = 280;
const X_URL_LEN = 23; // X counts every link as 23 characters

const TAGS: Record<SocialInput['type'], string[]> = {
  outage: ['#SRE', '#DevOps', '#SystemDesign', '#Postmortem'],
  vulnerability: ['#CyberSecurity', '#AppSec', '#SoftwareEngineering', '#Postmortem'],
  attack: ['#CyberSecurity', '#InfoSec', '#IncidentResponse', '#Postmortem'],
  supply_chain: ['#SupplyChainSecurity', '#CyberSecurity', '#DevSecOps', '#OpenSource'],
};

/** The "**The lesson:** ..." line from the quick read, as plain text. */
export function lessonLine(depthQuick: string): string | null {
  const m = depthQuick.match(/\*\*The lesson:\*\*\s*(.+)/);
  return m ? stripMd(m[1]) : null;
}

export const stripMd = (s: string) =>
  s.replace(/\*\*(.+?)\*\*/g, '$1').replace(/\*(.+?)\*/g, '$1').replace(/`(.+?)`/g, '$1').replace(/\[(.+?)\]\([^)]*\)/g, '$1').trim();

/** The hook: prefer a short system design or debugging question, since that's what people practise. */
export function hookQuestion(i: SocialInput): string {
  const rank = (t: string) => (t === 'system design' ? 0 : t === 'debugging' ? 1 : t === 'security' ? 2 : 3);
  return [...i.interview_questions].sort((a, b) => rank(a.type) - rank(b.type) || a.question.length - b.question.length)[0]?.question ?? i.title;
}

export const incidentUrl = (id: string) => `${SITE_URL}/incidents/${id}/`;

export function linkedinPost(i: SocialInput): string {
  const lesson = lessonLine(i.depth_quick);
  return [
    `Interview question: ${hookQuestion(i)}`,
    '',
    `It comes from a real incident: ${i.title}. ${i.tagline}`,
    '',
    ...(lesson ? [`The lesson: ${lesson}`, ''] : []),
    'Takeaways:',
    ...i.lessons.slice(0, 3).map((l) => `• ${stripMd(l)}`),
    '',
    `Replay how it broke, step by step, and practise the answer: ${incidentUrl(i.id)}`,
    '',
    TAGS[i.type].join(' '),
  ].join('\n');
}

/** Length as X counts it (links are 23 characters). */
export const xLength = (text: string) => text.replace(/https?:\/\/\S+/g, 'x'.repeat(X_URL_LEN)).length;

export function xPost(i: SocialInput): string {
  const url = incidentUrl(i.id);
  const tag = TAGS[i.type][0];
  const options = [
    `Interview question: ${hookQuestion(i)}\n\nThe real incident behind it: ${i.tagline}\n\n${url} ${tag}`,
    `Interview question: ${hookQuestion(i)}\n\n${url} ${tag}`,
    `${i.title}: ${i.tagline}\n\n${url} ${tag}`,
    `${i.title}\n\n${url}`,
  ];
  return options.find((t) => xLength(t) <= X_LIMIT) ?? options.at(-1)!;
}
