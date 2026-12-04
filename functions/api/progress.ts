// GET /api/progress: the signed-in user's saved progress. PUT: save it (versioned).
import { handleGetProgress, handlePutProgress, type AuthEnv } from '../../src/lib/accounts.ts';

type Ctx = { request: Request; env: AuthEnv };
export const onRequestGet = ({ request, env }: Ctx) => handleGetProgress(request, env);
export const onRequestPut = ({ request, env }: Ctx) => handlePutProgress(request, env);
