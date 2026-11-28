// Incident page interactions: depth tabs, reading XP, interactive quiz, interview self-rating.
// Everything here is progressive enhancement: without JS the page still shows all content.
import { incident, visit, markRead, recordQuiz, recordInterview } from './progress.ts';
import type { Depth, Rating } from '../lib/game.ts';
import { pick, QUIZ_RIGHT, QUIZ_WRONG } from '../lib/quips.ts';

const article = document.querySelector<HTMLElement>('article.incident');
if (article) init(article);

function init(article: HTMLElement) {
  const id = article.dataset.id!;
  const severity = Number(article.dataset.severity || 3);
  visit(id);
  initDepths(id, severity);
  initQuiz(id);
  initInterview(id);
}

// ---------- Depth tabs + reading XP ----------
function initDepths(id: string, severity: number) {
  const menu = document.querySelector<HTMLElement>('.depth-menu');
  const tabs = [...document.querySelectorAll<HTMLButtonElement>('.depth-menu [role="tab"]')];
  const panels = [...document.querySelectorAll<HTMLElement>('.depth-panel')];
  const steps = [...document.querySelectorAll<HTMLElement>('.replay .step')];
  const quickNote = document.querySelector<HTMLElement>('.replay-quick-note');
  const KEY = 'brokeprod:depth';
  if (!menu || !tabs.length) return;

  let current: Depth = 'quick';
  let activeSince = performance.now();
  let accumulated = 0; // ms the current panel has been visible while the page is visible

  const done = incident(id).read;
  const markDone = (depth: Depth) => {
    tabs.find((t) => t.dataset.depth === depth)?.classList.add('is-read');
    document.querySelector(`#panel-${depth} .read-end`)?.classList.add('is-read');
  };
  (Object.keys(done) as Depth[]).forEach(markDone);

  function select(depth: Depth, focus = false) {
    current = depth;
    accumulated = 0;
    activeSince = performance.now();
    tabs.forEach((t) => {
      const on = t.dataset.depth === depth;
      t.setAttribute('aria-selected', String(on));
      t.tabIndex = on ? 0 : -1;
      if (on && focus) t.focus();
    });
    panels.forEach((p) => (p.hidden = p.dataset.depth !== depth));
    steps.forEach((s) => (s.hidden = depth === 'quick' && s.dataset.quick !== 'true'));
    if (quickNote) quickNote.hidden = depth !== 'quick';
    try { localStorage.setItem(KEY, depth); } catch {}
    window.dispatchEvent(new CustomEvent('fl:depth', { detail: depth }));
  }

  menu.hidden = false;
  let start: Depth = 'quick';
  try { start = (localStorage.getItem(KEY) as Depth) || 'quick'; } catch {}
  if (!tabs.some((t) => t.dataset.depth === start)) start = 'quick';
  select(start);
  tabs.forEach((t, i) => {
    t.addEventListener('click', () => select(t.dataset.depth as Depth));
    t.addEventListener('keydown', (e) => {
      const dir = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
      if (!dir) return;
      e.preventDefault();
      select(tabs[(i + dir + tabs.length) % tabs.length].dataset.depth as Depth, true);
    });
  });

  // Reading XP: the end-of-panel marker must be on screen, and the panel must have been open
  // for a minimum time scaled to its length (so scrolling straight past doesn't count).
  const visibleEnds = new Set<Element>();
  const io = new IntersectionObserver((entries) => {
    entries.forEach((e) => (e.isIntersecting ? visibleEnds.add(e.target) : visibleEnds.delete(e.target)));
  });
  document.querySelectorAll('.read-end').forEach((el) => io.observe(el));
  setInterval(() => {
    if (document.hidden) { activeSince = performance.now(); return; }
    const now = performance.now();
    accumulated += now - activeSince;
    activeSince = now;
    const panel = document.getElementById(`panel-${current}`);
    const end = panel?.querySelector<HTMLElement>('.read-end');
    if (!panel || !end || end.classList.contains('is-read')) return;
    const min = Number(panel.dataset.minSeconds || 10) * 1000;
    if (visibleEnds.has(end) && accumulated >= min) {
      markRead(id, current, severity);
      markDone(current);
    }
  }, 1000);
}

// ---------- Quiz ----------
function initQuiz(id: string) {
  const saved = incident(id).quiz;
  document.querySelectorAll<HTMLElement>('.quiz > li[data-q]').forEach((li) => {
    const q = Number(li.dataset.q);
    const answer = Number(li.dataset.answer);
    const buttons = [...li.querySelectorAll<HTMLButtonElement>('.opt')];
    const feedback = li.querySelector<HTMLElement>('.feedback')!;
    li.classList.add('is-interactive');
    buttons.forEach((b) => (b.disabled = false));

    const show = (choice: number) => {
      const correct = choice === answer;
      buttons.forEach((b, i) => {
        b.disabled = true;
        b.classList.toggle('is-correct', i === answer);
        b.classList.toggle('is-wrong', i === choice && !correct);
        b.setAttribute('aria-pressed', String(i === choice));
      });
      li.classList.add(correct ? 'answered-right' : 'answered-wrong');
      feedback.querySelector('.verdict')!.textContent = correct ? pick(QUIZ_RIGHT) : pick(QUIZ_WRONG);
      feedback.hidden = false;
    };

    if (String(q) in saved) show(saved[q].choice);
    buttons.forEach((b, i) =>
      b.addEventListener('click', () => {
        show(i);
        recordQuiz(id, q, i, i === answer);
        feedback.focus();
      }),
    );
  });
}

// ---------- Interview self-rating ----------
function initInterview(id: string) {
  const saved = incident(id).interview;
  document.querySelectorAll<HTMLElement>('.interview > li[data-q]').forEach((li) => {
    const q = Number(li.dataset.q);
    const rate = li.querySelector<HTMLElement>('.rate')!;
    const details = li.querySelector('details')!;
    const buttons = [...rate.querySelectorAll<HTMLButtonElement>('button')];
    const mark = (r: Rating) => {
      buttons.forEach((b) => {
        b.disabled = true;
        b.setAttribute('aria-pressed', String(b.dataset.rating === r));
      });
      rate.classList.add('is-rated');
    };
    const reveal = () => (rate.hidden = !details.open && !(String(q) in saved));
    details.addEventListener('toggle', reveal);
    if (String(q) in saved) { rate.hidden = false; mark(saved[q]); }
    buttons.forEach((b) =>
      b.addEventListener('click', () => {
        const r = b.dataset.rating as Rating;
        mark(r);
        recordInterview(id, q, r);
      }),
    );
  });
}
