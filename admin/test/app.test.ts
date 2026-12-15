import assert from 'node:assert/strict';
import { test } from 'node:test';

import { AuthError } from '../src/auth.ts';
import { handleApi, type Deps } from '../src/app.ts';
import { MemoryStore } from '../src/store.ts';

const ORIGIN = 'https://trader-admin.example.workers.dev';
const OWNER = 'owner@example.com';

function setup(gatewayResponse: (req: Request) => Response | Promise<Response> = () => Response.json({ ok: true })) {
  const store = new MemoryStore();
  const calls: Request[] = [];
  const deps: Deps = {
    gateway: { fetch: async (req) => (calls.push(req), gatewayResponse(req)) },
    gatewayToken: 'gw-token',
    store,
    owners: [OWNER],
    identify: async (req) => {
      const who = req.headers.get('x-test-user');
      if (!who) throw new AuthError('no token');
      return { id: who, email: who };
    },
    now: () => 1_000,
  };
  async function call(user: string | null, method: string, path: string, body?: unknown, headers: Record<string, string> = {}) {
    const h: Record<string, string> = { ...headers };
    if (user) h['x-test-user'] = user;
    if (method !== 'GET' && !('x-trader-admin' in headers)) h['x-trader-admin'] = '1';
    if (body !== undefined) h['content-type'] = 'application/json';
    return handleApi(new Request(ORIGIN + path, { method, headers: h, body: body === undefined ? undefined : JSON.stringify(body) }), deps);
  }
  return { store, calls, call, deps };
}

test('not signed in → 401; signed in but not invited → 403', async () => {
  const { call } = setup();
  assert.equal((await call(null, 'GET', '/api/me')).status, 401);
  const res = await call('stranger@example.com', 'GET', '/api/me');
  assert.equal(res.status, 403);
  assert.equal((await res.json()).error, 'not_invited');
});

test('owners from OWNER_EMAILS and invited people get their role', async () => {
  const { call, store } = setup();
  assert.deepEqual(await (await call(OWNER, 'GET', '/api/me')).json(), { id: OWNER, role: 'owner' });
  await store.upsertPerson('viewer@example.com', 'viewer', OWNER);
  assert.deepEqual(await (await call('viewer@example.com', 'GET', '/api/me')).json(), { id: 'viewer@example.com', role: 'viewer' });
});

test('reads go to the gateway with the gateway token, which the browser never sees', async () => {
  const { call, calls, store } = setup(() => Response.json([{ ticket: 1 }]));
  await store.upsertPerson('v@example.com', 'viewer', OWNER);
  const res = await call('v@example.com', 'GET', '/api/positions');
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), [{ ticket: 1 }]);
  assert.equal(calls[0]!.url, 'http://127.0.0.1:8000/positions');
  assert.equal(calls[0]!.headers.get('authorization'), 'Bearer gw-token');
});

test('overview keeps only what the panel shows (no folder paths from the PC)', async () => {
  const raw = {
    connected: true, server_time_offset_s: 7200,
    terminal: { build: 6410, path: 'C:\\Users\\someone\\MT5', data_path: 'C:\\secret', trade_allowed: false },
    account: { login: 5, balance: 10, name: 'X', password_hint: 'no' },
    gateway: { version: '0.1.0' },
  };
  const { call } = setup(() => Response.json(raw));
  const body = await (await call(OWNER, 'GET', '/api/overview')).json();
  assert.equal(body.terminal.build, 6410);
  assert.equal(body.terminal.path, undefined);
  assert.equal(body.terminal.data_path, undefined);
  assert.equal(body.account.password_hint, undefined);
  assert.equal(body.account.balance, 10);
  assert.deepEqual(body.gateway, { version: '0.1.0' });
});

test('viewers cannot change anything; operators can, and it is recorded', async () => {
  const { call, calls, store } = setup((req) => (req.method === 'POST' ? Response.json({ retcode: 10009 }) : Response.json({})));
  await store.upsertPerson('v@example.com', 'viewer', OWNER);
  await store.upsertPerson('op@example.com', 'operator', OWNER);
  const denied = await call('v@example.com', 'POST', '/api/positions/123/close', {});
  assert.equal(denied.status, 403);
  assert.equal(calls.length, 0);

  const ok = await call('op@example.com', 'POST', '/api/positions/123/close', { volume: 0.05 });
  assert.equal(ok.status, 200);
  assert.equal(calls[0]!.url, 'http://127.0.0.1:8000/positions/123/close');
  assert.deepEqual(await calls[0]!.json(), { volume: 0.05 });
  assert.deepEqual(store.audit.map((a) => [a.actor, a.action, a.target, a.ok]), [['op@example.com', 'close position', '#123', true]]);
});

test('closing a whole position needs no body', async () => {
  const { call, calls } = setup();
  assert.equal((await call(OWNER, 'POST', '/api/positions/9/close')).status, 200);
  assert.deepEqual(await calls[0]!.json(), {});
});

test('a failed change is recorded with the gateway error', async () => {
  const { call, store } = setup(() => Response.json({ error: 'trade_rejected', retcode: 10027 }, { status: 422 }));
  const res = await call(OWNER, 'DELETE', '/api/orders/77');
  assert.equal(res.status, 422);
  const entry = store.audit[0]!;
  assert.equal(entry.ok, false);
  assert.match(entry.detail, /^422 .*10027/);
});

test('changes without the panel header or from another site are refused (CSRF)', async () => {
  const { call, calls } = setup();
  assert.equal((await call(OWNER, 'DELETE', '/api/orders/1', undefined, { 'x-trader-admin': '0' })).status, 403);
  assert.equal((await call(OWNER, 'DELETE', '/api/orders/1', undefined, { 'x-trader-admin': '1', origin: 'https://evil.example' })).status, 403);
  assert.equal(calls.length, 0);
});

test('only listed routes reach the gateway: no placing orders, no odd paths', async () => {
  const { call, calls } = setup();
  assert.equal((await call(OWNER, 'POST', '/api/orders', { symbol: 'EURUSD' })).status, 405);
  assert.equal((await call(OWNER, 'GET', '/api/../session/login')).status, 404);
  assert.equal((await call(OWNER, 'POST', '/api/positions/abc/close', {})).status, 404);
  assert.equal((await call(OWNER, 'POST', '/api/phones/NOTHEX/remove')).status, 404);
  assert.equal(calls.length, 0);
});

test('alert input is checked before it reaches the gateway', async () => {
  const { call, calls } = setup();
  assert.equal((await call(OWNER, 'POST', '/api/alerts', { symbol: 'EURUSD', field: 'mid', condition: 'above', price: 1 })).status, 400);
  assert.equal((await call(OWNER, 'POST', '/api/alerts', { symbol: 'EURUSD', field: 'bid', condition: 'above', price: -1 })).status, 400);
  const ok = await call(OWNER, 'POST', '/api/alerts', { symbol: 'EURUSD', field: 'bid', condition: 'above', price: 1.1, extra: 'dropped' });
  assert.equal(ok.status, 200);
  assert.deepEqual(await calls[0]!.json(), { symbol: 'EURUSD', field: 'bid', condition: 'above', price: 1.1, comment: '' });
});

test('history passes only well-formed dates', async () => {
  const { call, calls } = setup(() => Response.json([]));
  await call(OWNER, 'GET', '/api/history/deals?from=2026-12-01&to=2026-12-15T23:59:59Z&evil=1');
  await call(OWNER, 'GET', '/api/history/deals?from=1;DROP');
  assert.equal(calls[0]!.url, 'http://127.0.0.1:8000/history/deals?from=2026-12-01&to=2026-12-15T23%3A59%3A59Z');
  assert.equal(calls[1]!.url, 'http://127.0.0.1:8000/history/deals');
});

test('logs: source is passed through, lines are clamped', async () => {
  const { call, calls } = setup();
  await call(OWNER, 'GET', '/api/logs?source=tunnel&lines=99999');
  assert.equal(calls[0]!.url, 'http://127.0.0.1:8000/admin/logs?source=tunnel&lines=1000');
});

test('people: only owners manage them; fixed owners and yourself cannot be removed', async () => {
  const { call, store } = setup();
  await store.upsertPerson('op@example.com', 'operator', OWNER);
  assert.equal((await call('op@example.com', 'GET', '/api/people')).status, 403);
  assert.equal((await call('op@example.com', 'PUT', '/api/people', { id: 'x@example.com', role: 'viewer' })).status, 403);

  assert.equal((await call(OWNER, 'PUT', '/api/people', { id: ' New@Example.com ', role: 'viewer' })).status, 200);
  assert.equal((await store.getPerson('new@example.com'))!.role, 'viewer');
  assert.equal((await call(OWNER, 'PUT', '/api/people', { id: 'not-an-email', role: 'viewer' })).status, 400);
  assert.equal((await call(OWNER, 'PUT', '/api/people', { id: 'a@example.com', role: 'god' })).status, 400);
  assert.equal((await call(OWNER, 'PUT', '/api/people', { id: OWNER, role: 'viewer' })).status, 409);
  assert.equal((await call(OWNER, 'DELETE', `/api/people/${encodeURIComponent(OWNER)}`)).status, 409);

  const list = await (await call(OWNER, 'GET', '/api/people')).json();
  assert.deepEqual(list.map((p: { id: string; role: string }) => [p.id, p.role]), [
    [OWNER, 'owner'], ['new@example.com', 'viewer'], ['op@example.com', 'operator'],
  ]);

  await store.upsertPerson('owner2@example.com', 'owner', OWNER);
  assert.equal((await call('owner2@example.com', 'DELETE', `/api/people/${encodeURIComponent('owner2@example.com')}`)).status, 409);
  assert.equal((await call('owner2@example.com', 'DELETE', `/api/people/${encodeURIComponent('op@example.com')}`)).status, 204);
  assert.equal(await store.getPerson('op@example.com'), null);
  assert.deepEqual(store.audit.map((a) => a.action), ['set role', 'remove person']);
});

test('an unreachable gateway gives 502 and the failed change is still recorded', async () => {
  const { call, store } = setup(() => {
    throw new Error('tunnel down');
  });
  const res = await call(OWNER, 'POST', '/api/phones/0123456789abcdef/remove');
  assert.equal(res.status, 502);
  assert.equal(store.audit[0]!.ok, false);
  assert.equal(store.audit[0]!.target, 'phone 0123456789abcdef');
});
