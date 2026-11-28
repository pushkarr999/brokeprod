// Email signup logic (spec section 11): collect addresses only; sending starts at ~1,000 signups.
// Pure functions over a minimal D1-like interface, so the Cloudflare Pages Function stays a thin
// wrapper and this can be tested in Node.

/** The slice of Cloudflare D1's API that signups need. */
export interface SignupDb {
  prepare(sql: string): { bind(...values: unknown[]): { run(): Promise<{ meta?: { changes?: number } }> } };
}

export type SignupResult =
  | { ok: true; status: 'added' | 'already'; message: string }
  | { ok: false; status: 'invalid' | 'error'; message: string };

const EMAIL = /^[^\s@<>()[\]\\,;:"]+@[^\s@<>()[\]\\,;:"]+\.[a-z]{2,}$/i;

export function normalizeEmail(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const e = raw.trim().toLowerCase();
  return e.length <= 254 && EMAIL.test(e) ? e : null;
}

/** Same-site relative path only; anything else becomes "/". */
export function safePath(raw: unknown): string {
  return typeof raw === 'string' && /^\/[\w\-./]*$/.test(raw) && raw.length <= 200 ? raw : '/';
}

export async function subscribe(
  db: SignupDb,
  fields: { email?: unknown; website?: unknown; source?: unknown },
  now = new Date(),
): Promise<SignupResult> {
  // Honeypot: the "website" field is hidden from people; bots fill it in. Pretend it worked.
  if (typeof fields.website === 'string' && fields.website.trim() !== '') {
    return { ok: true, status: 'added', message: "You're on the list." };
  }
  const email = normalizeEmail(fields.email);
  if (!email) return { ok: false, status: 'invalid', message: "That doesn't look like an email address. Typo?" };
  try {
    const res = await db
      .prepare('INSERT OR IGNORE INTO signups (email, created_at, source) VALUES (?, ?, ?)')
      .bind(email, now.toISOString(), safePath(fields.source))
      .run();
    return res.meta?.changes === 0
      ? { ok: true, status: 'already', message: "You're already on the list. Nice consistency." }
      : { ok: true, status: 'added', message: "You're on the list. We'll email when the first issue ships." };
  } catch {
    return { ok: false, status: 'error', message: 'Something broke on our side (ironic, we know). Please try again later.' };
  }
}
