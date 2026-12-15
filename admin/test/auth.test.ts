import assert from 'node:assert/strict';
import { test } from 'node:test';

import { accessKeys, AuthError, verifyAccessJwt } from '../src/auth.ts';
import { AUD, claims, makeSigner, TEAM } from './helpers.ts';

const config = { teamDomain: TEAM, audience: AUD };

test('a valid Access token gives the lower-case email', async () => {
  const s = await makeSigner();
  const id = await verifyAccessJwt(await s.sign(claims()), config, async () => [s.jwk]);
  assert.deepEqual(id, { id: 'owner@example.com', email: 'owner@example.com' });
});

test('a service token is identified by its client id', async () => {
  const s = await makeSigner();
  const token = await s.sign(claims({ email: undefined, common_name: 'abc123.access', sub: '' }));
  assert.deepEqual(await verifyAccessJwt(token, config, async () => [s.jwk]), { id: 'service:abc123.access', email: null });
});

test('tampered, foreign, expired and misdirected tokens are refused', async () => {
  const s = await makeSigner();
  const other = await makeSigner();
  const keys = async () => [s.jwk];
  const good = await s.sign(claims());
  const [h, , sig] = good.split('.');
  const forged = `${h}.${Buffer.from(JSON.stringify(claims({ email: 'attacker@example.com' }))).toString('base64url')}.${sig}`;
  const cases: [string, string][] = [
    [forged, 'bad signature'],
    [await other.sign(claims()), 'bad signature'],
    [await s.sign(claims({ exp: Math.floor(Date.now() / 1000) - 3600 })), 'expired'],
    [await s.sign(claims({ aud: ['someone-else'] })), 'wrong audience'],
    [await s.sign(claims({ iss: 'https://evil.cloudflareaccess.com' })), 'wrong issuer'],
    [await s.sign(claims({ nbf: Math.floor(Date.now() / 1000) + 3600 })), 'not yet valid'],
    [await s.sign(claims(), { alg: 'HS256' }), 'unexpected algorithm'],
    [await s.sign(claims({ email: undefined })), 'no identity in token'],
    ['not.a.jwt', 'malformed token'],
    ['abc', 'malformed token'],
  ];
  for (const [token, message] of cases) {
    await assert.rejects(verifyAccessJwt(token, config, keys), (e: unknown) => e instanceof AuthError && e.message === message, message);
  }
});

test('an unknown key id triggers one refresh of the keys (rotation)', async () => {
  const oldKey = await makeSigner('old');
  const newKey = await makeSigner('new');
  const calls: boolean[] = [];
  const keys = async (refresh: boolean) => (calls.push(refresh), refresh ? [oldKey.jwk, newKey.jwk] : [oldKey.jwk]);
  await verifyAccessJwt(await newKey.sign(claims()), config, keys);
  assert.deepEqual(calls, [false, true]);
});

test('accessKeys loads the certs URL once and caches', async () => {
  const s = await makeSigner();
  const urls: string[] = [];
  const fetcher = (async (url: string) => (urls.push(url), Response.json({ keys: [s.jwk] }))) as unknown as typeof fetch;
  const source = accessKeys('example-team.cloudflareaccess.com/', fetcher);
  await source(false);
  await source(false);
  await source(true); // a refresh right after loading is ignored (at most once a minute)
  assert.deepEqual(urls, [`${TEAM}/cdn-cgi/access/certs`]);
});
