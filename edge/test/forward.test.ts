import assert from 'node:assert/strict';
import { test } from 'node:test';

import { forward, type Env } from '../src/index.ts';

function capture(response: Response = new Response('ok')) {
  const seen: Request[] = [];
  const env: Env = { GATEWAY: { fetch: async (req) => (seen.push(req), response) } };
  return { env, seen };
}

test('path and query go to the gateway origin, the public host is dropped', async () => {
  const { env, seen } = capture();
  await forward(new Request('https://trader-gateway.example.workers.dev/symbols/EURUSD/rates?timeframe=H1&count=3'), env);
  assert.equal(seen[0]?.url, 'http://127.0.0.1:8000/symbols/EURUSD/rates?timeframe=H1&count=3');
});

test('method, Authorization and body are passed unchanged', async () => {
  const { env, seen } = capture();
  const body = JSON.stringify({ symbol: 'EURUSD', volume: 0.01 });
  await forward(
    new Request('https://x.workers.dev/orders', {
      method: 'POST',
      headers: { Authorization: 'Bearer abc', 'Content-Type': 'application/json' },
      body,
    }),
    env,
  );
  const req = seen[0]!;
  assert.equal(req.method, 'POST');
  assert.equal(req.headers.get('authorization'), 'Bearer abc');
  assert.equal(await req.text(), body);
});

test('a WebSocket upgrade keeps its Upgrade header and the gateway response is returned as is', async () => {
  const upstream = new Response(null, { status: 401 });
  const { env, seen } = capture(upstream);
  const res = await forward(
    new Request('https://x.workers.dev/stream', { headers: { Upgrade: 'websocket', Connection: 'Upgrade' } }),
    env,
  );
  assert.equal(seen[0]?.headers.get('upgrade'), 'websocket');
  assert.equal(seen[0]?.url, 'http://127.0.0.1:8000/stream');
  assert.equal(res, upstream);
});

test('an unreachable gateway gives a clear 502', async () => {
  const env: Env = { GATEWAY: { fetch: async () => { throw new Error('tunnel down'); } } };
  const res = await forward(new Request('https://x.workers.dev/health'), env);
  assert.equal(res.status, 502);
  assert.equal((await res.json()).error, 'gateway_unreachable');
});
