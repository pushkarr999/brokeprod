// Replay player (spec section 6): one reusable player animates any incident's replay_steps.
// Diagram of components + step timeline + controls (next, previous, play, speed, restart),
// keyboard and swipe, and Predict mode ("What breaks next?").
// If anything fails, the server-rendered <ol> list stays visible as the fallback.
import { incident, markReplayDone, recordPrediction } from './progress.ts';
import { ICONS } from './pixel-icons.ts';
import { pick, PREDICT_RIGHT, PREDICT_WRONG } from '../lib/quips.ts';

interface Step {
  order: number; time: string; component: string; kind: string; state: string;
  caption: string; connections: string[]; quick: boolean;
}
interface ReplayData { id: string; steps: Step[]; predictions: Record<string, string[]> }

const SVGNS = 'http://www.w3.org/2000/svg';
const BREAKING = new Set(['degraded', 'failing', 'down', 'compromised']);
const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

const root = document.getElementById('replay');
const dataEl = document.getElementById('replay-data');
if (root && dataEl) {
  try {
    mount(root, JSON.parse(dataEl.textContent || '{}') as ReplayData);
  } catch (err) {
    console.warn('Replay player failed; showing the step list instead.', err);
  }
}

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string, text?: string) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
}
function svg<K extends keyof SVGElementTagNameMap>(tag: K, attrs: Record<string, string | number> = {}) {
  const e = document.createElementNS(SVGNS, tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, String(v));
  return e;
}

function mount(section: HTMLElement, data: ReplayData) {
  const allSteps = data.steps;
  // Stable node order: first appearance as a component, then any connection-only targets.
  const nodeNames: string[] = [];
  allSteps.forEach((s) => { if (!nodeNames.includes(s.component)) nodeNames.push(s.component); });
  allSteps.forEach((s) => s.connections.forEach((c) => { if (!nodeNames.includes(c)) nodeNames.push(c); }));
  const kindOf = new Map<string, string>();
  allSteps.forEach((s) => { if (!kindOf.has(s.component)) kindOf.set(s.component, s.kind); });

  // ---------- DOM ----------
  const player = el('div', 'player');
  player.tabIndex = 0;
  player.setAttribute('role', 'group');
  player.setAttribute('aria-label', 'Failure replay player. Use left and right arrow keys to step, space to play or pause.');

  const stage = el('div', 'stage');
  const diagram = svg('svg', { class: 'diagram', role: 'img' });
  stage.append(diagram);

  const dialog = el('div', 'dialog');
  dialog.setAttribute('aria-live', 'polite');
  const dTime = el('span', 'd-time');
  const dCount = el('span', 'd-count');
  const dComp = el('span', 'd-comp');
  const dState = el('span', 'state');
  const dCaption = el('p', 'd-caption');
  const dHead = el('div', 'd-head');
  const dMeta = el('div', 'd-meta');
  dMeta.append(dTime, dCount);
  dHead.append(dComp, dState);
  dialog.append(dMeta, dHead, dCaption);

  const predict = el('div', 'predict');
  predict.hidden = true;
  const pTitle = el('p', 'p-title', 'What breaks next?');
  const pOpts = el('div', 'p-opts');
  const pFeedback = el('p', 'p-feedback');
  pFeedback.setAttribute('aria-live', 'polite');
  const pContinue = el('button', 'btn p-continue', 'Show what happened');
  pContinue.type = 'button';
  pContinue.hidden = true;
  predict.append(pTitle, pOpts, pFeedback, pContinue);

  const pips = el('div', 'pips');
  pips.setAttribute('aria-label', 'Replay timeline');

  const controls = el('div', 'controls');
  const mk = (label: string, glyph: string, cls = '') => {
    const b = el('button', `ctl ${cls}`.trim(), glyph);
    b.type = 'button';
    b.setAttribute('aria-label', label);
    b.title = label;
    return b;
  };
  const bRestart = mk('Restart', '⏮');
  const bPrev = mk('Previous step', '◀');
  const bPlay = mk('Play', '▶', 'ctl-play');
  const bNext = mk('Next step', '▶▶');
  const speed = el('select', 'speed') as HTMLSelectElement;
  speed.setAttribute('aria-label', 'Playback speed');
  [['0.5', '0.5×'], ['1', '1×'], ['2', '2×']].forEach(([v, l]) => {
    const o = el('option', '', l) as HTMLOptionElement;
    o.value = v;
    if (v === '1') o.selected = true;
    speed.append(o);
  });
  const predictLabel = el('label', 'predict-toggle');
  const predictBox = el('input') as HTMLInputElement;
  predictBox.type = 'checkbox';
  predictLabel.append(predictBox, document.createTextNode(' Predict mode'));
  controls.append(bRestart, bPrev, bPlay, bNext, speed, predictLabel);

  player.append(stage, dialog, predict, pips, controls);
  const list = section.querySelector('ol.replay');
  section.querySelector('.replay-note')?.after(player);
  section.classList.add('has-player');
  list?.setAttribute('aria-hidden', 'true');

  // ---------- State ----------
  let depth = 'quick';
  try { depth = localStorage.getItem('brokeprod:depth') || 'quick'; } catch {}
  let steps = filterSteps();
  let i = 0;
  let playing = false;
  let timer: number | undefined;
  let pendingPredictFor: number | null = null; // index in `steps` awaiting a guess
  const answeredThisSession = new Set<number>(); // step orders
  const savedPreds = incident(data.id).predictions;
  try { predictBox.checked = localStorage.getItem('brokeprod:predict') === '1'; } catch {}

  function filterSteps() {
    return depth === 'quick' ? allSteps.filter((s) => s.quick) : allSteps;
  }

  // ---------- Diagram layout ----------
  // Metrics shrink on narrow screens so labels render at a readable size after scaling.
  let CELL_W = 180, CELL_H = 110, BOX_W = 150, BOX_H = 72, LABEL_X = 44, LABEL_MAX = 14;
  let cols = 4;
  const pos = new Map<string, { x: number; y: number }>();
  const nodeEls = new Map<string, SVGGElement>();
  const edgeLayer = svg('g', { class: 'edges' });
  const nodeLayer = svg('g', { class: 'nodes' });

  function layout() {
    const w = stage.clientWidth || 600;
    cols = w < 420 ? 2 : w < 640 ? 3 : 4;
    cols = Math.min(cols, nodeNames.length);
    const narrow = w < 420;
    [CELL_W, CELL_H, BOX_W, BOX_H, LABEL_X, LABEL_MAX] = narrow ? [140, 96, 128, 70, 34, 11] : [180, 110, 150, 72, 44, 14];
    diagram.classList.toggle('narrow', narrow);
    const rows = Math.ceil(nodeNames.length / cols);
    nodeNames.forEach((name, idx) => {
      const r = Math.floor(idx / cols);
      // snake order so consecutive nodes stay adjacent
      const c = r % 2 === 0 ? idx % cols : cols - 1 - (idx % cols);
      pos.set(name, { x: c * CELL_W + CELL_W / 2, y: r * CELL_H + CELL_H / 2 });
    });
    diagram.setAttribute('viewBox', `0 0 ${cols * CELL_W} ${rows * CELL_H}`);
    diagram.replaceChildren(defs(), edgeLayer, nodeLayer);
    nodeLayer.replaceChildren();
    nodeEls.clear();
    nodeNames.forEach((name) => nodeLayer.append(node(name)));
  }

  function defs() {
    const d = svg('defs');
    const m = svg('marker', { id: 'arrow', viewBox: '0 0 10 10', refX: 9, refY: 5, markerWidth: 7, markerHeight: 7, orient: 'auto-start-reverse' });
    m.append(svg('path', { d: 'M0,0 L10,5 L0,10 z', fill: 'currentColor' }));
    d.append(m);
    return d;
  }

  function wrap(text: string, max = LABEL_MAX): string[] {
    const words = text.split(/\s+/);
    const lines: string[] = [];
    let line = '';
    for (const w of words) {
      if ((line + ' ' + w).trim().length > max && line) { lines.push(line); line = w; }
      else line = (line + ' ' + w).trim();
    }
    if (line) lines.push(line);
    if (lines.length > 2) return [lines[0], lines[1].slice(0, max - 1) + '…'];
    return lines;
  }

  function node(name: string) {
    const { x, y } = pos.get(name)!;
    const g = svg('g', { class: 'node', transform: `translate(${x - BOX_W / 2},${y - BOX_H / 2})` });
    const title = svg('title');
    title.textContent = name;
    g.append(title);
    g.append(svg('rect', { class: 'node-box', width: BOX_W, height: BOX_H, rx: 6 }));
    const icon = ICONS[kindOf.get(name) || 'server'] || ICONS.server;
    const ig = svg('g', { class: 'node-icon', transform: `translate(${LABEL_X === 34 ? 6 : 10},${BOX_H / 2 - 12})` });
    icon.forEach((row, ry) => [...row].forEach((ch, rx) => {
      if (ch === '#') ig.append(svg('rect', { x: rx * 3, y: ry * 3, width: 3, height: 3 }));
    }));
    g.append(ig);
    const lines = wrap(name);
    lines.forEach((ln, li) => {
      const t = svg('text', { class: 'node-label', x: LABEL_X, y: BOX_H / 2 + (li - (lines.length - 1) / 2) * 16 + 5 });
      t.textContent = ln;
      g.append(t);
    });
    nodeEls.set(name, g);
    return g;
  }

  function edgePoint(from: { x: number; y: number }, to: { x: number; y: number }) {
    // where the line from box centre `from` towards `to` exits the box
    const dx = to.x - from.x, dy = to.y - from.y;
    const sx = dx === 0 ? Infinity : (BOX_W / 2 + 4) / Math.abs(dx);
    const sy = dy === 0 ? Infinity : (BOX_H / 2 + 4) / Math.abs(dy);
    const s = Math.min(sx, sy);
    return { x: from.x + dx * s, y: from.y + dy * s };
  }

  // ---------- Render ----------
  function stateAt(name: string, upto: number): string | null {
    let st: string | null = null;
    for (let k = 0; k <= upto; k++) if (steps[k].component === name) st = steps[k].state;
    return st;
  }

  function render() {
    const s = steps[i];
    // nodes
    nodeNames.forEach((name) => {
      const g = nodeEls.get(name)!;
      const st = stateAt(name, i);
      g.setAttribute('class', `node ${st ? 's-' + st : 'unseen'}${name === s.component ? ' current' : ''}${s.connections.includes(name) ? ' target' : ''}`);
    });
    // edges from the current component to what it affects
    edgeLayer.replaceChildren();
    const from = pos.get(s.component)!;
    s.connections.forEach((c) => {
      const to = pos.get(c);
      if (!to || c === s.component) return;
      const a = edgePoint(from, to), b = edgePoint(to, from);
      edgeLayer.append(svg('line', { class: `edge s-${s.state}`, x1: a.x, y1: a.y, x2: b.x, y2: b.y, 'marker-end': 'url(#arrow)' }));
    });
    diagram.setAttribute('aria-label', `Step ${i + 1} of ${steps.length}: ${s.component} is ${s.state}. ${s.caption}`);
    // dialog
    dTime.textContent = s.time;
    dCount.textContent = `Step ${i + 1} / ${steps.length}`;
    dComp.textContent = s.component;
    dState.textContent = s.state;
    dState.className = `state s-${s.state}`;
    dCaption.textContent = s.caption;
    // pips
    [...pips.children].forEach((p, k) => {
      const b = p as HTMLButtonElement;
      b.className = `pip ${k <= i ? 's-' + steps[k].state : ''} ${k === i ? 'current' : ''}`;
      b.setAttribute('aria-current', k === i ? 'step' : 'false');
    });
    bPrev.disabled = i === 0;
    bNext.disabled = i === steps.length - 1;
    if (i === steps.length - 1) {
      stop();
      if (markReplayDone(data.id)) section.classList.add('replay-done');
    }
  }

  function buildPips() {
    pips.replaceChildren();
    steps.forEach((s, k) => {
      const b = el('button', 'pip') as HTMLButtonElement;
      b.type = 'button';
      b.setAttribute('aria-label', `Step ${k + 1}: ${s.time}, ${s.component}`);
      b.addEventListener('click', () => { stop(); go(k, false); });
      pips.append(b);
    });
  }

  // ---------- Navigation + predict ----------
  function needsPrediction(k: number) {
    if (!predictBox.checked || k <= 0 || k >= steps.length) return false;
    const s = steps[k];
    if (!BREAKING.has(s.state)) return false;
    if (answeredThisSession.has(s.order)) return false;
    return (data.predictions[s.order] ?? []).length >= 3;
  }

  function go(k: number, viaNext = true) {
    if (k < 0 || k >= steps.length) return;
    if (viaNext && k === i + 1 && needsPrediction(k)) { askPrediction(k); return; }
    hidePredict();
    i = k;
    render();
  }

  function askPrediction(k: number) {
    stopTimerOnly();
    pendingPredictFor = k;
    const s = steps[k];
    const opts = data.predictions[s.order];
    pOpts.replaceChildren();
    pFeedback.textContent = '';
    pContinue.hidden = true;
    opts.forEach((o) => {
      const b = el('button', 'opt', o) as HTMLButtonElement;
      b.type = 'button';
      b.addEventListener('click', () => answer(o, b));
      pOpts.append(b);
    });
    predict.hidden = false;
    player.classList.add('predicting'); // hide arrows/targets so they don't give the answer away
    (pOpts.firstElementChild as HTMLElement)?.focus();
  }

  function answer(choice: string, btn: HTMLButtonElement) {
    if (pendingPredictFor === null) return;
    const s = steps[pendingPredictFor];
    const correct = choice === s.component;
    answeredThisSession.add(s.order);
    [...pOpts.children].forEach((c) => {
      const b = c as HTMLButtonElement;
      b.disabled = true;
      if (b.textContent === s.component) b.classList.add('is-correct');
    });
    if (!correct) btn.classList.add('is-wrong');
    const already = String(s.order) in savedPreds;
    const gained = recordPrediction(data.id, s.order, correct);
    savedPreds[s.order] = correct;
    pFeedback.textContent = correct
      ? `Correct: ${s.component} is next. ${pick(PREDICT_RIGHT)}${gained ? '' : already ? ' (Already counted earlier.)' : ''}`
      : `${pick(PREDICT_WRONG)} It was ${s.component}.`;
    player.classList.remove('predicting');
    pContinue.hidden = false;
    pContinue.focus();
  }

  pContinue.addEventListener('click', () => {
    if (pendingPredictFor === null) return;
    const k = pendingPredictFor;
    pendingPredictFor = null;
    hidePredict();
    i = k;
    render();
    if (playing) schedule();
    player.focus();
  });

  function hidePredict() {
    predict.hidden = true;
    player.classList.remove('predicting');
    pendingPredictFor = null;
  }

  // ---------- Playback ----------
  const interval = () => (reduceMotion ? 5000 : 3600) / Number(speed.value);
  function schedule() {
    clearTimeout(timer);
    timer = window.setTimeout(() => {
      if (i < steps.length - 1) { go(i + 1); if (pendingPredictFor === null) schedule(); }
      else stop();
    }, interval());
  }
  function play() {
    if (i === steps.length - 1) { i = 0; render(); }
    playing = true;
    bPlay.textContent = '❚❚';
    bPlay.setAttribute('aria-label', 'Pause');
    bPlay.title = 'Pause';
    schedule();
  }
  function stopTimerOnly() { clearTimeout(timer); }
  function stop() {
    playing = false;
    clearTimeout(timer);
    bPlay.textContent = '▶';
    bPlay.setAttribute('aria-label', 'Play');
    bPlay.title = 'Play';
  }

  bPlay.addEventListener('click', () => (playing ? stop() : play()));
  bNext.addEventListener('click', () => { stop(); go(i + 1); });
  bPrev.addEventListener('click', () => { stop(); go(i - 1, false); });
  bRestart.addEventListener('click', () => { stop(); answeredThisSession.clear(); go(0, false); });
  speed.addEventListener('change', () => { if (playing) schedule(); });
  predictBox.addEventListener('change', () => {
    try { localStorage.setItem('brokeprod:predict', predictBox.checked ? '1' : '0'); } catch {}
    if (!predictBox.checked) hidePredict();
  });

  player.addEventListener('keydown', (e) => {
    if ((e.target as HTMLElement).closest('select, input, .predict')) return;
    if (e.key === 'ArrowRight') { e.preventDefault(); stop(); go(i + 1); }
    else if (e.key === 'ArrowLeft') { e.preventDefault(); stop(); go(i - 1, false); }
    else if (e.key === ' ' && (e.target === player || (e.target as HTMLElement).classList.contains('pip'))) {
      e.preventDefault(); playing ? stop() : play();
    } else if (e.key === 'Home') { e.preventDefault(); stop(); go(0, false); }
  });

  // swipe on the diagram
  let touchX: number | null = null;
  stage.addEventListener('touchstart', (e) => { touchX = e.touches[0].clientX; }, { passive: true });
  stage.addEventListener('touchend', (e) => {
    if (touchX === null) return;
    const dx = e.changedTouches[0].clientX - touchX;
    touchX = null;
    if (Math.abs(dx) < 40) return;
    stop();
    dx < 0 ? go(i + 1) : go(i - 1, false);
  });

  // depth changes swap the step list (quick = key steps only)
  window.addEventListener('fl:depth', (e) => {
    const order = steps[i]?.order;
    depth = (e as CustomEvent<string>).detail;
    steps = filterSteps();
    const keep = steps.findIndex((s) => s.order >= (order ?? 0));
    i = Math.max(0, keep === -1 ? steps.length - 1 : keep);
    stop();
    hidePredict();
    buildPips();
    render();
  });

  let lastCols = 0;
  const ro = new ResizeObserver(() => {
    const w = stage.clientWidth;
    const want = Math.min(w < 420 ? 2 : w < 640 ? 3 : 4, nodeNames.length);
    if (want !== lastCols) { lastCols = want; layout(); render(); }
  });

  layout();
  lastCols = cols;
  buildPips();
  render();
  ro.observe(stage);
}
