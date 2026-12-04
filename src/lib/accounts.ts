// Accounts and progress sync (spec section 7, Phase 5): GitHub login, sessions and saved
// progress in Cloudflare D1. Handlers take a Request and return a Response, so the Pages
// Functions in functions/api/ are one-line wrappers and everything here runs in Node tests.
//
// Privacy: we keep the GitHub user id, username and avatar URL. No email, and the GitHub
// access token is used once to read the profile and then thrown away.

/** The slice of Cloudflare D1's API we use. */
export interface D1Like {
  prepare(sql: string): D1Stmt;
  batch(stmts: D1Stmt[]): Promise<unknown>;
}
export interface D1Stmt {
  bind(...values: unknown[]): D1Stmt;
  first<T = Record<string, unknown>>(): Promise<T | null>;
  run(): Promise<{ meta?: { changes?: number } }>;
}

export interface AuthEnv {
  DB: D1Like;
  GITHUB_CLIENT_ID?: string;
  GITHUB_CLIENT_SECRET?: string;
}

export interface User { id: number; login: string; avatar_url: string }

const SESSION_COOKIE = 'bp_session';
const STATE_COOKIE = 'bp_oauth_state';
const SESSION_DAYS = 90;
export const MAX_PROGRESS_BYTES = 256 * 1024;

export const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS users (
    id            INTEGER PRIMARY KEY AUTOINCREMENT,
    github_id     INTEGER NOT NULL UNIQUE,
    login         TEXT NOT NULL,
    avatar_url    TEXT NOT NULL DEFAULT '',
    created_at    TEXT NOT NULL,
    last_login_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS sessions (
    token_hash TEXT PRIMARY KEY,
    user_id    INTEGER NOT NULL,
    created_at TEXT NOT NULL,
    expires_at TEXT NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS sessions_user ON sessions (user_id)`,
  `CREATE TABLE IF NOT EXISTS progress (
    user_id    INTEGER PRIMARY KEY,
    data       TEXT NOT NULL,
    version    INTEGER NOT NULL,
    updated_at TEXT NOT NULL
  )`,
];

let schemaReady: WeakSet<object> = new WeakSet();
/** Create the tables on first use, so deploying needs no manual migration. */
export async function ensureSchema(db: D1Like) {
  if (schemaReady.has(db)) return;
  await db.batch(SCHEMA.map((s) => db.prepare(s)));
  schemaReady.add(db);
}

// ---------- helpers ----------
export const configured = (env: AuthEnv) => !!(env.GITHUB_CLIENT_ID && env.GITHUB_CLIENT_SECRET && env.DB);

export function cookies(req: Request): Record<string, string> {
  const out: Record<string, string> = {};
  for (const part of (req.headers.get('cookie') ?? '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}

function cookie(name: string, value: string, maxAge: number) {
  return `${name}=${encodeURIComponent(value)}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${maxAge}`;
}

function randomToken(bytes = 32) {
  const b = crypto.getRandomValues(new Uint8Array(bytes));
  return btoa(String.fromCharCode(...b)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export async function sha256(s: string) {
  const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s));
  return [...new Uint8Array(d)].map((x) => x.toString(16).padStart(2, '0')).join('');
}

/** Same-site relative path only; anything else becomes "/profile/". */
export function safeReturn(raw: unknown) {
  return typeof raw === 'string' && /^\/[\w\-./]*$/.test(raw) && !raw.startsWith('//') && raw.length <= 200 ? raw : '/profile/';
}

const json = (body: unknown, status = 200, headers?: HeadersInit) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...headers } });

function redirect(to: string, setCookies: string[] = []) {
  const h = new Headers({ Location: to, 'Cache-Control': 'no-store' });
  setCookies.forEach((c) => h.append('Set-Cookie', c));
  return new Response(null, { status: 302, headers: h });
}

/** Block cross-site writes: a browser always sends Origin on fetch POST/PUT/DELETE. */
function sameOrigin(req: Request) {
  const origin = req.headers.get('origin');
  return origin === new URL(req.url).origin;
}

export async function sessionUser(env: AuthEnv, req: Request, now = new Date()): Promise<User | null> {
  const token = cookies(req)[SESSION_COOKIE];
  if (!token || !env.DB) return null;
  await ensureSchema(env.DB);
  return env.DB
    .prepare(
      `SELECT u.id, u.login, u.avatar_url FROM sessions s JOIN users u ON u.id = s.user_id
       WHERE s.token_hash = ? AND s.expires_at > ?`,
    )
    .bind(await sha256(token), now.toISOString())
    .first<User>();
}

// ---------- GitHub OAuth ----------
/** GET /api/auth/github/login?return=/profile/ */
export async function handleLogin(req: Request, env: AuthEnv) {
  if (!configured(env)) return json({ error: 'GitHub sign-in is not set up yet.' }, 503);
  const url = new URL(req.url);
  const state = randomToken(16);
  const ret = safeReturn(url.searchParams.get('return'));
  const gh = new URL('https://github.com/login/oauth/authorize');
  gh.searchParams.set('client_id', env.GITHUB_CLIENT_ID!);
  gh.searchParams.set('redirect_uri', `${url.origin}/api/auth/github/callback`);
  gh.searchParams.set('state', state);
  gh.searchParams.set('allow_signup', 'true');
  return redirect(gh.toString(), [cookie(STATE_COOKIE, `${state}|${ret}`, 600)]);
}

/** GET /api/auth/github/callback?code=...&state=... */
export async function handleCallback(req: Request, env: AuthEnv, fetchImpl: typeof fetch = fetch, now = new Date()) {
  const url = new URL(req.url);
  const [expected, ret = '/profile/'] = (cookies(req)[STATE_COOKIE] ?? '').split('|');
  const back = (status: string) => {
    const to = new URL(safeReturn(ret), url.origin);
    to.searchParams.set('account', status);
    return to.pathname + to.search;
  };
  const clearState = cookie(STATE_COOKIE, '', 0);
  if (!configured(env)) return redirect(back('unavailable'), [clearState]);
  const code = url.searchParams.get('code');
  const state = url.searchParams.get('state');
  if (!code || !state || !expected || state !== expected) return redirect(back('error'), [clearState]);

  try {
    const tokenRes = await fetchImpl('https://github.com/login/oauth/access_token', {
      method: 'POST',
      headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
      body: JSON.stringify({
        client_id: env.GITHUB_CLIENT_ID,
        client_secret: env.GITHUB_CLIENT_SECRET,
        code,
        redirect_uri: `${url.origin}/api/auth/github/callback`,
      }),
    });
    const token = (await tokenRes.json()) as { access_token?: string };
    if (!token.access_token) return redirect(back('error'), [clearState]);
    const userRes = await fetchImpl('https://api.github.com/user', {
      headers: { Authorization: `Bearer ${token.access_token}`, Accept: 'application/vnd.github+json', 'User-Agent': 'brokeprod' },
    });
    if (!userRes.ok) return redirect(back('error'), [clearState]);
    const gh = (await userRes.json()) as { id?: number; login?: string; avatar_url?: string };
    if (typeof gh.id !== 'number' || typeof gh.login !== 'string') return redirect(back('error'), [clearState]);

    await ensureSchema(env.DB);
    const iso = now.toISOString();
    const avatar = typeof gh.avatar_url === 'string' && gh.avatar_url.startsWith('https://') ? gh.avatar_url : '';
    await env.DB
      .prepare(
        `INSERT INTO users (github_id, login, avatar_url, created_at, last_login_at) VALUES (?, ?, ?, ?, ?)
         ON CONFLICT (github_id) DO UPDATE SET login = excluded.login, avatar_url = excluded.avatar_url, last_login_at = excluded.last_login_at`,
      )
      .bind(gh.id, gh.login, avatar, iso, iso)
      .run();
    const user = await env.DB.prepare('SELECT id FROM users WHERE github_id = ?').bind(gh.id).first<{ id: number }>();
    if (!user) return redirect(back('error'), [clearState]);
    const session = randomToken();
    const expires = new Date(now.getTime() + SESSION_DAYS * 86400000).toISOString();
    await env.DB.batch([
      env.DB.prepare('DELETE FROM sessions WHERE user_id = ? AND expires_at <= ?').bind(user.id, iso),
      env.DB.prepare('INSERT INTO sessions (token_hash, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)').bind(await sha256(session), user.id, iso, expires),
    ]);
    return redirect(back('signed-in'), [clearState, cookie(SESSION_COOKIE, session, SESSION_DAYS * 86400)]);
  } catch {
    return redirect(back('error'), [clearState]);
  }
}

/** POST /api/auth/logout */
export async function handleLogout(req: Request, env: AuthEnv) {
  if (!sameOrigin(req)) return json({ error: 'Bad origin.' }, 403);
  const token = cookies(req)[SESSION_COOKIE];
  if (token && env.DB) {
    await ensureSchema(env.DB);
    await env.DB.prepare('DELETE FROM sessions WHERE token_hash = ?').bind(await sha256(token)).run();
  }
  return json({ ok: true }, 200, { 'Set-Cookie': cookie(SESSION_COOKIE, '', 0) });
}

// ---------- account ----------
/** GET /api/account: who am I (and is sign-in available at all) */
export async function handleAccount(req: Request, env: AuthEnv) {
  if (!configured(env)) return json({ configured: false, user: null });
  const user = await sessionUser(env, req);
  return json({ configured: true, user: user && { login: user.login, avatar_url: user.avatar_url } });
}

/** DELETE /api/account: remove the user, their sessions and saved progress */
export async function handleDeleteAccount(req: Request, env: AuthEnv) {
  if (!sameOrigin(req)) return json({ error: 'Bad origin.' }, 403);
  const user = await sessionUser(env, req);
  if (!user) return json({ error: 'Not signed in.' }, 401);
  await env.DB.batch([
    env.DB.prepare('DELETE FROM progress WHERE user_id = ?').bind(user.id),
    env.DB.prepare('DELETE FROM sessions WHERE user_id = ?').bind(user.id),
    env.DB.prepare('DELETE FROM users WHERE id = ?').bind(user.id),
  ]);
  return json({ ok: true }, 200, { 'Set-Cookie': cookie(SESSION_COOKIE, '', 0) });
}

// ---------- progress ----------
/** GET /api/progress -> { data: Progress | null, version: number } */
export async function handleGetProgress(req: Request, env: AuthEnv) {
  const user = await sessionUser(env, req);
  if (!user) return json({ error: 'Not signed in.' }, 401);
  const row = await env.DB.prepare('SELECT data, version FROM progress WHERE user_id = ?').bind(user.id).first<{ data: string; version: number }>();
  return json({ data: row ? JSON.parse(row.data) : null, version: row?.version ?? 0 });
}

function looksLikeProgress(d: unknown): d is { v: 1; xp: number; incidents: object } {
  if (!d || typeof d !== 'object' || Array.isArray(d)) return false;
  const p = d as Record<string, unknown>;
  return p.v === 1 && typeof p.xp === 'number' && Number.isFinite(p.xp) && p.xp >= 0 &&
    !!p.incidents && typeof p.incidents === 'object' && !Array.isArray(p.incidents);
}

/**
 * PUT /api/progress { data, base } — saves if `base` matches the stored version (optimistic
 * concurrency). On a mismatch it returns 409 with the stored copy so the browser can merge and retry.
 */
export async function handlePutProgress(req: Request, env: AuthEnv, now = new Date()) {
  if (!sameOrigin(req)) return json({ error: 'Bad origin.' }, 403);
  if (!(req.headers.get('content-type') ?? '').includes('application/json')) return json({ error: 'Send JSON.' }, 415);
  const user = await sessionUser(env, req);
  if (!user) return json({ error: 'Not signed in.' }, 401);
  const text = await req.text();
  if (new TextEncoder().encode(text).length > MAX_PROGRESS_BYTES) return json({ error: 'Progress is too large.' }, 413);
  let body: { data?: unknown; base?: unknown };
  try { body = JSON.parse(text); } catch { return json({ error: 'Bad JSON.' }, 400); }
  if (!looksLikeProgress(body.data)) return json({ error: 'That is not progress data.' }, 400);
  const base = typeof body.base === 'number' ? body.base : -1;
  const data = JSON.stringify(body.data);

  const res = base === 0
    ? await env.DB.prepare('INSERT OR IGNORE INTO progress (user_id, data, version, updated_at) VALUES (?, ?, 1, ?)').bind(user.id, data, now.toISOString()).run()
    : await env.DB.prepare('UPDATE progress SET data = ?, version = version + 1, updated_at = ? WHERE user_id = ? AND version = ?').bind(data, now.toISOString(), user.id, base).run();
  if ((res.meta?.changes ?? 0) === 1) return json({ ok: true, version: base + 1 });
  const row = await env.DB.prepare('SELECT data, version FROM progress WHERE user_id = ?').bind(user.id).first<{ data: string; version: number }>();
  return json({ error: 'conflict', data: row ? JSON.parse(row.data) : null, version: row?.version ?? 0 }, 409);
}

/** For tests: forget which databases already have the schema. */
export function _resetSchemaCache() { schemaReady = new WeakSet(); }
