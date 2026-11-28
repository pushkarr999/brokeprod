// Cloudflare Pages Function: POST /api/subscribe
// Saves an email to the D1 database bound as DB (see db/schema.sql). Works for the plain HTML form
// (redirects back with ?signup=<status>) and for fetch() from the page (returns JSON).
import { subscribe, safePath, type SignupDb } from '../../src/lib/signup.ts';

interface Env { DB: SignupDb }
interface Ctx { request: Request; env: Env }

export const onRequestPost = async ({ request, env }: Ctx): Promise<Response> => {
  const type = request.headers.get('content-type') ?? '';
  let fields: Record<string, unknown> = {};
  try {
    if (type.includes('application/json')) fields = await request.json();
    else fields = Object.fromEntries((await request.formData()).entries());
  } catch {
    fields = {};
  }
  const result = await subscribe(env.DB, fields);
  const wantsJson = (request.headers.get('accept') ?? '').includes('application/json');
  if (wantsJson) {
    return Response.json(result, { status: result.ok ? 200 : result.status === 'invalid' ? 400 : 500 });
  }
  const back = new URL(safePath(fields.source), request.url);
  back.searchParams.set('signup', result.status);
  back.hash = 'signup';
  return Response.redirect(back.toString(), 303);
};

export const onRequestGet = async (): Promise<Response> =>
  new Response('Use the signup form on brokeprod.pages.dev.', { status: 405, headers: { Allow: 'POST' } });
