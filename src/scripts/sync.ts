// Sync progress with the signed-in account (Phase 5). localStorage stays the source the game
// reads; this keeps it merged with the copy in D1. Loaded on every page via the HUD.
//
// Flow: on load, GET /api/progress, merge with local (mergeProgress), save locally, and PUT the
// merged copy if it differs from the server's. After that, every local change is pushed after a
// short pause. Writes are versioned: a 409 means another device saved first, so fetch, merge, retry.
import { load, replaceAll, getIndex } from './progress.ts';
import { mergeProgress, type Progress } from '../lib/game.ts';

const ACCOUNT_KEY = 'brokeprod:account';
export interface Account {
  login: string;
  avatar_url: string;
  /** just signed in on this browser and not merged yet: local progress joins the account */
  joining?: true;
}
export type SyncState = 'off' | 'syncing' | 'synced' | 'offline';

let version = 0;
let lastSynced = '';
let state: SyncState = 'off';
let timer: ReturnType<typeof setTimeout> | undefined;
let running: Promise<void> | null = null;

export function account(): Account | null {
  try { return JSON.parse(localStorage.getItem(ACCOUNT_KEY) || 'null'); } catch { return null; }
}
function setAccount(a: Account | null) {
  try { a ? localStorage.setItem(ACCOUNT_KEY, JSON.stringify(a)) : localStorage.removeItem(ACCOUNT_KEY); } catch {}
  window.dispatchEvent(new CustomEvent('fl:account', { detail: a }));
}
export const syncState = () => state;
function setState(s: SyncState) {
  state = s;
  window.dispatchEvent(new CustomEvent('fl:sync', { detail: s }));
}

const signedOut = () => { setAccount(null); setState('off'); };

/** Full sync: fetch, merge, save locally, push if needed. */
export function syncNow(): Promise<void> {
  return (running ??= (async () => {
    if (!account()) return;
    setState('syncing');
    try {
      const index = await getIndex();
      for (let attempt = 0; attempt < 4; attempt++) {
        const res = await fetch('/api/progress', { headers: { Accept: 'application/json' }, credentials: 'same-origin' });
        if (res.status === 401) return signedOut();
        if (!res.ok) throw new Error(String(res.status));
        const remote = (await res.json()) as { data: Progress | null; version: number };
        version = remote.version;
        // A browser joining the account brings its progress along, even if the account was
        // reset on another device. Only browsers already linked lose out to a newer reset.
        let mine = load();
        if (account()?.joining && remote.data) mine = { ...mine, resetAt: remote.data.resetAt };
        if (!mine.resetAt) delete mine.resetAt;
        const merged = mergeProgress(remote.data, mine, index);
        const mergedJson = JSON.stringify(merged);
        if (mergedJson !== JSON.stringify(load())) {
          lastSynced = mergedJson; // set first so the fl:progress from replaceAll doesn't schedule a push
          replaceAll(merged);
        }
        if (remote.data && mergedJson === JSON.stringify(remote.data)) { lastSynced = mergedJson; break; }
        const put = await push(merged);
        if (put === 'ok') break;
        if (put === 'signed-out') return;
        // 'conflict': loop to fetch the newer copy and merge again
      }
      const a = account();
      if (a?.joining) { delete a.joining; setAccount(a); }
      setState('synced');
    } catch {
      setState('offline');
    }
  })().finally(() => { running = null; }));
}

async function push(p: Progress, keepalive = false): Promise<'ok' | 'conflict' | 'signed-out'> {
  const body = JSON.stringify({ data: p, base: version });
  const res = await fetch('/api/progress', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    credentials: 'same-origin',
    body,
    keepalive,
  });
  if (res.status === 401) { signedOut(); return 'signed-out'; }
  if (res.status === 409) return 'conflict';
  if (!res.ok) throw new Error(String(res.status));
  version = ((await res.json()) as { version: number }).version;
  lastSynced = JSON.stringify(p);
  return 'ok';
}

/** Push local changes after a short pause; fall back to a full sync on conflict. */
function schedule() {
  if (!account()) return;
  clearTimeout(timer);
  timer = setTimeout(async () => {
    timer = undefined;
    if (running) await running;
    const p = load();
    if (JSON.stringify(p) === lastSynced) return;
    setState('syncing');
    try {
      const r = await push(p);
      if (r === 'conflict') await syncNow();
      else if (r === 'ok') setState('synced');
    } catch {
      setState('offline');
    }
  }, 1500);
}

export async function signOut() {
  try {
    await fetch('/api/auth/logout', { method: 'POST', headers: { 'Content-Type': 'application/json' }, credentials: 'same-origin' });
  } catch {}
  signedOut();
}

export async function deleteAccount() {
  const res = await fetch('/api/account', { method: 'DELETE', headers: { 'Content-Type': 'application/json' }, credentials: 'same-origin' });
  if (!res.ok && res.status !== 401) throw new Error(String(res.status));
  signedOut();
}

/** Ask the server who we are. Returns null when sign-in isn't available (e.g. `astro dev`). */
export async function fetchAccount(): Promise<{ configured: boolean; user: Account | null } | null> {
  try {
    const res = await fetch('/api/account', { headers: { Accept: 'application/json' }, credentials: 'same-origin' });
    if (!res.ok || !(res.headers.get('content-type') ?? '').includes('application/json')) return null;
    return await res.json();
  } catch {
    return null;
  }
}

let started = false;
let status: string | null = null;
/** The ?account=... result GitHub sign-in sent us back with, if any (signed-in, error, unavailable). */
export const accountStatus = () => status;

export function startSync() {
  if (started) return;
  started = true;
  const url = new URL(location.href);
  status = url.searchParams.get('account');
  if (status) {
    // back from GitHub: drop the flag from the address bar
    url.searchParams.delete('account');
    history.replaceState(history.state, '', url.pathname + url.search + url.hash);
  }
  if (status === 'signed-in') {
    void fetchAccount().then((r) => {
      if (r?.user) { setAccount({ ...r.user, joining: true }); void syncNow(); }
    });
  } else if (account()) {
    void syncNow();
  }
  window.addEventListener('fl:progress', () => { if (JSON.stringify(load()) !== lastSynced) schedule(); });
  // flush a pending push when the tab is hidden or closed
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden' && timer && account()) {
      clearTimeout(timer);
      timer = undefined;
      void push(load(), true).catch(() => {});
    }
  });
  // another tab signed in or out
  window.addEventListener('storage', (e) => { if (e.key === ACCOUNT_KEY) window.dispatchEvent(new CustomEvent('fl:account', { detail: account() })); });
}
