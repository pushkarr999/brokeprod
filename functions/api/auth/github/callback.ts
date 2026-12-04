// GET /api/auth/github/callback: GitHub sends the user back here after they approve.
import { handleCallback, type AuthEnv } from '../../../../src/lib/accounts.ts';

export const onRequestGet = ({ request, env }: { request: Request; env: AuthEnv }) => handleCallback(request, env);
