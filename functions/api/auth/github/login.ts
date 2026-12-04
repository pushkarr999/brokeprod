// GET /api/auth/github/login: start GitHub sign-in (see src/lib/accounts.ts).
import { handleLogin, type AuthEnv } from '../../../../src/lib/accounts.ts';

export const onRequestGet = ({ request, env }: { request: Request; env: AuthEnv }) => handleLogin(request, env);
