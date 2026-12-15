/**
 * Cloudflare Access sign-in. Access sits in front of the whole admin hostname and adds a signed JWT
 * (RS256) in the Cf-Access-Jwt-Assertion header to every request it lets through. The Worker still
 * verifies it, as Cloudflare recommends, before trusting the email inside.
 */

export interface AccessConfig {
  /** https://<team>.cloudflareaccess.com */
  teamDomain: string;
  /** Application Audience (AUD) tag of the Access application. */
  audience: string;
}

export interface Identity {
  /** Lower-case email for people; "service:<client id>" for an Access service token. */
  id: string;
  email: string | null;
}

export class AuthError extends Error {}

type Jwk = JsonWebKey & { kid?: string };
export type KeySource = (refresh: boolean) => Promise<Jwk[]>;

const SKEW_S = 60;

function b64urlDecode(part: string): Uint8Array {
  const b64 = part.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (part.length % 4)) % 4);
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function decodeJson(part: string): Record<string, unknown> {
  try {
    return JSON.parse(new TextDecoder().decode(b64urlDecode(part)));
  } catch {
    throw new AuthError('malformed token');
  }
}

export function normalizeTeamDomain(value: string): string {
  const v = value.trim().replace(/\/+$/, '');
  return v.startsWith('https://') ? v : `https://${v}`;
}

export async function verifyAccessJwt(
  token: string,
  config: AccessConfig,
  keys: KeySource,
  nowS: number = Date.now() / 1000,
): Promise<Identity> {
  const parts = token.split('.');
  if (parts.length !== 3) throw new AuthError('malformed token');
  const [h, p, s] = parts as [string, string, string];
  const header = decodeJson(h);
  if (header.alg !== 'RS256') throw new AuthError('unexpected algorithm');

  let jwks = await keys(false);
  let jwk = jwks.find((k) => k.kid === header.kid);
  if (!jwk) {
    jwks = await keys(true); // Access rotates its signing keys
    jwk = jwks.find((k) => k.kid === header.kid);
  }
  if (!jwk) throw new AuthError('unknown signing key');

  const key = await crypto.subtle.importKey('jwk', jwk, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify']);
  const ok = await crypto.subtle.verify('RSASSA-PKCS1-v1_5', key, b64urlDecode(s), new TextEncoder().encode(`${h}.${p}`));
  if (!ok) throw new AuthError('bad signature');

  const claims = decodeJson(p);
  if (claims.iss !== normalizeTeamDomain(config.teamDomain)) throw new AuthError('wrong issuer');
  const aud = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
  if (!aud.includes(config.audience)) throw new AuthError('wrong audience');
  if (typeof claims.exp !== 'number' || claims.exp < nowS - SKEW_S) throw new AuthError('expired');
  if (typeof claims.nbf === 'number' && claims.nbf > nowS + SKEW_S) throw new AuthError('not yet valid');

  if (typeof claims.email === 'string' && claims.email.includes('@')) {
    const email = claims.email.trim().toLowerCase();
    return { id: email, email };
  }
  if (typeof claims.common_name === 'string' && claims.common_name) {
    return { id: `service:${claims.common_name}`, email: null };
  }
  throw new AuthError('no identity in token');
}

/** Keys from <team>/cdn-cgi/access/certs, cached for an hour and refetched (at most once a minute) on rotation. */
export function accessKeys(teamDomain: string, fetcher: typeof fetch = fetch): KeySource {
  let cached: Jwk[] = [];
  let fetchedAt = 0;
  return async (refresh) => {
    const age = Date.now() - fetchedAt;
    if (cached.length && age < 3_600_000 && !(refresh && age > 60_000)) return cached;
    const res = await fetcher(`${normalizeTeamDomain(teamDomain)}/cdn-cgi/access/certs`);
    if (!res.ok) throw new AuthError(`could not load Access keys (${res.status})`);
    const body = (await res.json()) as { keys?: Jwk[] };
    cached = body.keys ?? [];
    fetchedAt = Date.now();
    return cached;
  };
}
