// POST /api/auth/logout: end this browser's session.
import { handleLogout, type AuthEnv } from '../../../src/lib/accounts.ts';

export const onRequestPost = ({ request, env }: { request: Request; env: AuthEnv }) => handleLogout(request, env);
