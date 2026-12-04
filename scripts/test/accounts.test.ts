// Tests for src/lib/accounts.ts: GitHub sign-in, sessions and progress sync, run against a real
// SQLite database (node:sqlite) wrapped to look like Cloudflare D1. GitHub itself is stubbed.
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import {
  handleLogin, handleCallback, handleLogout, handleAccount, handleDeleteAccount,
  handleGetProgress, handlePutProgress, safeReturn, sha256, MAX_PROGRESS_BYTES, _resetSchemaCache,
  type D1Like, type D1Stmt, type AuthEnv,
} from '../../src/lib/accounts.ts';

function d1(): D1Like & { raw: DatabaseSync } {
  const raw = new DatabaseSync(':memory:');
  const stmt = (sql: string, args: unknown[] = []): D1Stmt => ({
    bind: (...v) => stmt(sql, v),
    first: async <T>() => (raw.prepare(sql).get(...(args as never[])) as T) ?? null,
    run: async () => ({ meta: { changes: Number(raw.prepare(sql).run(...(args as never[])).changes) } }),
  });
  return {
    raw,
    prepare: (sql) => stmt(sql),
    batch: async (stmts) => { raw.exec('BEGIN'); try { for (const s of stmts) await s.run(); raw.exec('COMMIT'); } catch (e) { raw.exec('ROLLBACK'); throw e; } return []; },
  };
}

const ORIGIN = 'https://brokeprod.pages.dev';
let env: AuthEnv & { DB: ReturnType<typeof d1> };
beforeEach(() => {
  _resetSchemaCache();
  env = { DB: d1(), GITHUB_CLIENT_ID: 'cid', GITHUB_CLIENT_SECRET: 'secret' };
});

const setCookies = (r: Response) => r.headers.getSetCookie();
const cookieValue = (r: Response, name: string) => {
  const c = setCookies(r).find((x) => x.startsWith(`${name}=`));
  return c ? decodeURIComponent(c.slice(name.length + 1).split(';')[0]) : undefined;
};

function githubStub(user: Record<string, unknown> = { id: 42, login: 'octo', avatar_url: 'https://avatars.githubusercontent.com/u/42' }) {
  const calls: { url: string; init?: RequestInit }[] = [];
  const f = (async (url: string, init?: RequestInit) => {
    calls.push({ url, init });
    if (url.includes('access_token')) return Response.json({ access_token: 'gho_x' });
    if (url === 'https://api.github.com/user') return Response.json(user);
    return new Response('nope', { status: 404 });
  }) as typeof fetch;
  return { f, calls };
}

/** Run the whole sign-in flow and return the session cookie value. */
async function signIn(user?: Record<string, unknown>) {
  const login = await handleLogin(new Request(`${ORIGIN}/api/auth/github/login?return=/daily/`), env);
  const stateCookie = cookieValue(login, 'bp_oauth_state')!;
  const state = new URL(login.headers.get('location')!).searchParams.get('state')!;
  const cb = await handleCallback(
    new Request(`${ORIGIN}/api/auth/github/callback?code=abc&state=${state}`, { headers: { cookie: `bp_oauth_state=${encodeURIComponent(stateCookie)}` } }),
    env,
    githubStub(user).f,
  );
  return { cb, session: cookieValue(cb, 'bp_session') };
}

const authed = (session: string, path: string, init: RequestInit = {}) =>
  new Request(`${ORIGIN}${path}`, { ...init, headers: { cookie: `bp_session=${session}`, origin: ORIGIN, ...(init.headers as Record<string, string>) } });

const progress = (xp: number) => ({ v: 1, xp, incidents: {}, seenBadges: [] });
const put = (session: string, data: unknown, base: number) =>
  handlePutProgress(authed(session, '/api/progress', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ data, base }) }), env);

test('without GitHub secrets, sign-in reports it is not set up', async () => {
  const bare = { DB: env.DB };
  assert.equal((await handleLogin(new Request(`${ORIGIN}/api/auth/github/login`), bare)).status, 503);
  assert.deepEqual(await (await handleAccount(new Request(`${ORIGIN}/api/account`), bare)).json(), { configured: false, user: null });
});

test('login redirects to GitHub with state, callback URL and a short-lived state cookie', async () => {
  const r = await handleLogin(new Request(`${ORIGIN}/api/auth/github/login?return=/daily/`), env);
  assert.equal(r.status, 302);
  const to = new URL(r.headers.get('location')!);
  assert.equal(to.origin + to.pathname, 'https://github.com/login/oauth/authorize');
  assert.equal(to.searchParams.get('client_id'), 'cid');
  assert.equal(to.searchParams.get('redirect_uri'), `${ORIGIN}/api/auth/github/callback`);
  const c = setCookies(r)[0];
  assert.match(c, /HttpOnly/);
  assert.match(c, /Secure/);
  assert.match(c, /Max-Age=600/);
  assert.equal(cookieValue(r, 'bp_oauth_state'), `${to.searchParams.get('state')}|/daily/`);
});

test('callback signs in, stores the user, and sends them back where they started', async () => {
  const { cb, session } = await signIn();
  assert.equal(cb.status, 302);
  assert.equal(cb.headers.get('location'), '/daily/?account=signed-in');
  assert.ok(session && session.length >= 40);
  const row = env.DB.raw.prepare('SELECT * FROM users').get() as Record<string, unknown>;
  assert.equal(row.github_id, 42);
  assert.equal(row.login, 'octo');
  const s = env.DB.raw.prepare('SELECT token_hash FROM sessions').get() as { token_hash: string };
  assert.equal(s.token_hash, await sha256(session!), 'only a hash of the token is stored');
  const me = await (await handleAccount(authed(session!, '/api/account'), env)).json();
  assert.deepEqual(me, { configured: true, user: { login: 'octo', avatar_url: 'https://avatars.githubusercontent.com/u/42' } });
});

test('signing in again updates the same user', async () => {
  await signIn();
  await signIn({ id: 42, login: 'octo-renamed', avatar_url: 'javascript:alert(1)' });
  const rows = env.DB.raw.prepare('SELECT login, avatar_url FROM users').all() as { login: string; avatar_url: string }[];
  assert.deepEqual(rows.map((r) => ({ ...r })), [{ login: 'octo-renamed', avatar_url: '' }]);
});

test('callback rejects a missing or mismatched state', async () => {
  const r = await handleCallback(new Request(`${ORIGIN}/api/auth/github/callback?code=abc&state=evil`, { headers: { cookie: 'bp_oauth_state=good%7C%2Fprofile%2F' } }), env, githubStub().f);
  assert.equal(r.headers.get('location'), '/profile/?account=error');
  assert.equal(cookieValue(r, 'bp_session'), undefined);
  const r2 = await handleCallback(new Request(`${ORIGIN}/api/auth/github/callback?code=abc&state=x`), env, githubStub().f);
  assert.equal(r2.headers.get('location'), '/profile/?account=error');
});

test('callback handles GitHub refusing the code', async () => {
  const f = (async () => Response.json({ error: 'bad_verification_code' })) as typeof fetch;
  const r = await handleCallback(new Request(`${ORIGIN}/api/auth/github/callback?code=abc&state=s`, { headers: { cookie: 'bp_oauth_state=s%7C%2Fprofile%2F' } }), env, f);
  assert.equal(r.headers.get('location'), '/profile/?account=error');
});

test('safeReturn only allows same-site paths', () => {
  assert.equal(safeReturn('/daily/'), '/daily/');
  for (const bad of ['https://evil.example/', '//evil.example/', '/\\evil', 'javascript:alert(1)', null, '/a b']) assert.equal(safeReturn(bad), '/profile/');
});

test('progress: empty at first, then saved with versions', async () => {
  const { session } = await signIn();
  assert.deepEqual(await (await handleGetProgress(authed(session!, '/api/progress'), env)).json(), { data: null, version: 0 });
  const r1 = await put(session!, progress(10), 0);
  assert.deepEqual(await r1.json(), { ok: true, version: 1 });
  const r2 = await put(session!, progress(20), 1);
  assert.deepEqual(await r2.json(), { ok: true, version: 2 });
  assert.deepEqual(await (await handleGetProgress(authed(session!, '/api/progress'), env)).json(), { data: progress(20), version: 2 });
});

test('progress: a stale write gets 409 with the newer copy', async () => {
  const { session } = await signIn();
  await put(session!, progress(10), 0);
  const stale = await put(session!, progress(5), 0);
  assert.equal(stale.status, 409);
  assert.deepEqual(await stale.json(), { error: 'conflict', data: progress(10), version: 1 });
  const stale2 = await put(session!, progress(5), 7);
  assert.equal(stale2.status, 409);
});

test('progress: rejects bad data, wrong content type, cross-site writes and oversized bodies', async () => {
  const { session } = await signIn();
  assert.equal((await put(session!, { v: 2, xp: 1, incidents: {} }, 0)).status, 400);
  assert.equal((await put(session!, { v: 1, xp: -1, incidents: {} }, 0)).status, 400);
  assert.equal((await put(session!, [1, 2], 0)).status, 400);
  const text = await handlePutProgress(authed(session!, '/api/progress', { method: 'PUT', headers: { 'content-type': 'text/plain' }, body: '{}' }), env);
  assert.equal(text.status, 415);
  const cross = await handlePutProgress(authed(session!, '/api/progress', { method: 'PUT', headers: { 'content-type': 'application/json', origin: 'https://evil.example' }, body: JSON.stringify({ data: progress(1), base: 0 }) }), env);
  assert.equal(cross.status, 403);
  const huge = { ...progress(1), seenBadges: ['x'.repeat(MAX_PROGRESS_BYTES)] };
  assert.equal((await put(session!, huge, 0)).status, 413);
});

test('progress endpoints need a valid session', async () => {
  assert.equal((await handleGetProgress(new Request(`${ORIGIN}/api/progress`), env)).status, 401);
  assert.equal((await handleGetProgress(authed('forged', '/api/progress'), env)).status, 401);
  assert.equal((await put('forged', progress(1), 0)).status, 401);
});

test('expired sessions are refused', async () => {
  const { session } = await signIn();
  env.DB.raw.prepare("UPDATE sessions SET expires_at = '2000-01-01T00:00:00.000Z'").run();
  assert.equal((await handleGetProgress(authed(session!, '/api/progress'), env)).status, 401);
});

test('logout ends the session', async () => {
  const { session } = await signIn();
  const r = await handleLogout(authed(session!, '/api/auth/logout', { method: 'POST' }), env);
  assert.equal(r.status, 200);
  assert.match(setCookies(r)[0], /^bp_session=;.*Max-Age=0/);
  assert.equal((await handleGetProgress(authed(session!, '/api/progress'), env)).status, 401);
});

test('users are isolated, and deleting an account removes its data', async () => {
  const a = (await signIn({ id: 1, login: 'a', avatar_url: '' })).session!;
  const b = (await signIn({ id: 2, login: 'b', avatar_url: '' })).session!;
  await put(a, progress(100), 0);
  assert.deepEqual(await (await handleGetProgress(authed(b, '/api/progress'), env)).json(), { data: null, version: 0 });
  const del = await handleDeleteAccount(authed(a, '/api/account', { method: 'DELETE' }), env);
  assert.equal(del.status, 200);
  const count = (t: string) => (env.DB.raw.prepare(`SELECT COUNT(*) AS n FROM ${t}`).get() as { n: number }).n;
  assert.equal(count('users'), 1);
  assert.equal(count('progress'), 0);
  assert.equal(count('sessions'), 1);
  assert.equal((await handleGetProgress(authed(a, '/api/progress'), env)).status, 401);
});
