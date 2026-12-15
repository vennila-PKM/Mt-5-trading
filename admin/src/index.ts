/**
 * trader-admin Worker: the admin panel (static files in public/) and its API (src/app.ts).
 * Cloudflare Access protects the whole hostname; see admin/README.md.
 */
import { accessKeys, AuthError, verifyAccessJwt, type KeySource } from './auth.ts';
import { handleApi, type Fetcher } from './app.ts';
import type { Store } from './store.ts';

export { AdminStore } from './store-do.ts';

interface Env {
  ASSETS: Fetcher;
  GATEWAY: Fetcher;
  STORE: DurableObjectNamespace;
  /** Secrets (wrangler secret put): the gateway's GATEWAY_API_TOKEN, and comma-separated owner emails. */
  GATEWAY_TOKEN?: string;
  OWNER_EMAILS?: string;
  /** Vars: https://<team>.cloudflareaccess.com and the Access application's AUD tag. */
  TEAM_DOMAIN?: string;
  POLICY_AUD?: string;
}

let keys: { domain: string; source: KeySource } | null = null;

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    if (!url.pathname.startsWith('/api/')) return env.ASSETS.fetch(request);

    if (!env.TEAM_DOMAIN || !env.POLICY_AUD || !env.GATEWAY_TOKEN || !env.OWNER_EMAILS) {
      // Fail closed until sign-in and the gateway token are configured.
      return Response.json({ error: 'not_configured', message: 'The admin panel is not set up yet (see admin/README.md).' }, { status: 503 });
    }
    if (!keys || keys.domain !== env.TEAM_DOMAIN) keys = { domain: env.TEAM_DOMAIN, source: accessKeys(env.TEAM_DOMAIN) };
    const source = keys.source;
    const access = { teamDomain: env.TEAM_DOMAIN, audience: env.POLICY_AUD };
    const store = env.STORE.get(env.STORE.idFromName('main')) as unknown as Store;

    return handleApi(request, {
      gateway: env.GATEWAY,
      gatewayToken: env.GATEWAY_TOKEN,
      store,
      owners: env.OWNER_EMAILS.split(',').map((e) => e.trim().toLowerCase()).filter(Boolean),
      identify: async (req) => {
        const token = req.headers.get('cf-access-jwt-assertion');
        if (!token) throw new AuthError('no Access token');
        return verifyAccessJwt(token, access, source);
      },
    });
  },
};
