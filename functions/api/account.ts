// GET /api/account: current user (and whether sign-in is set up). DELETE: delete the account.
import { handleAccount, handleDeleteAccount, type AuthEnv } from '../../src/lib/accounts.ts';

type Ctx = { request: Request; env: AuthEnv };
export const onRequestGet = ({ request, env }: Ctx) => handleAccount(request, env);
export const onRequestDelete = ({ request, env }: Ctx) => handleDeleteAccount(request, env);
