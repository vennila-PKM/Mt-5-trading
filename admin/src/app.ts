/**
 * The admin panel's API (/api/*). Every request is signed in through Cloudflare Access; the person
 * must also be on the panel's list (or be an owner set in OWNER_EMAILS). Each route names the least
 * role allowed to use it, and only these routes reach the gateway: the panel cannot place orders.
 * Every change is recorded with who made it.
 */
import { AuthError, type Identity } from './auth.ts';
import { atLeast, ROLES, type Role, type Store } from './store.ts';

export interface Fetcher {
  fetch(request: Request): Promise<Response>;
}

export interface Deps {
  gateway: Fetcher;
  gatewayToken: string;
  store: Store;
  owners: string[];
  /** Verifies the Access JWT of the request; throws AuthError. */
  identify(request: Request): Promise<Identity>;
  now?: () => number;
}

interface Ctx {
  deps: Deps;
  me: { id: string; role: Role };
  params: Record<string, string>;
  url: URL;
  request: Request;
}

type Handler = (ctx: Ctx) => Promise<Response>;
interface Route {
  method: string;
  pattern: RegExp;
  keys: string[];
  role: Role;
  handler: Handler;
}

const GATEWAY_ORIGIN = 'http://127.0.0.1:8000';
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
  });
}

function fail(status: number, error: string, message: string): Response {
  return json({ error, message }, status);
}

async function callGateway(deps: Deps, method: string, path: string, body?: unknown): Promise<Response> {
  const headers: Record<string, string> = { Authorization: `Bearer ${deps.gatewayToken}` };
  if (body !== undefined) headers['content-type'] = 'application/json';
  try {
    const res = await deps.gateway.fetch(
      new Request(GATEWAY_ORIGIN + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) }),
    );
    const text = await res.text();
    return new Response(text || null, {
      status: res.status,
      headers: { 'content-type': res.headers.get('content-type') ?? 'application/json', 'cache-control': 'no-store' },
    });
  } catch {
    return fail(502, 'gateway_unreachable', 'The gateway PC or its tunnel is not connected.');
  }
}

/** Read-only gateway call: pass the response through. */
const read =
  (path: (ctx: Ctx) => string): Handler =>
  async (ctx) =>
    callGateway(ctx.deps, 'GET', path(ctx));

/** Gateway call that changes something: pass through and record who did it. */
const change =
  (action: string, target: (ctx: Ctx) => string, method: string, path: (ctx: Ctx) => string, body?: (ctx: Ctx) => Promise<unknown>): Handler =>
  async (ctx) => {
    const payload = body ? await body(ctx) : undefined;
    if (payload instanceof Response) return payload; // validation failed
    const res = await callGateway(ctx.deps, method, path(ctx), payload);
    let detail = String(res.status);
    if (!res.ok) {
      const text = await res.clone().text();
      detail += ` ${text.slice(0, 300)}`;
    }
    await audit(ctx, action, target(ctx), res.ok, detail);
    return res;
  };

async function audit(ctx: Ctx, action: string, target: string, ok: boolean, detail: string) {
  await ctx.deps.store.addAudit({ at: (ctx.deps.now ?? Date.now)(), actor: ctx.me.id, action, target, ok, detail });
}

async function readJson(request: Request): Promise<Record<string, unknown> | Response> {
  try {
    const text = await request.text();
    if (!text.trim()) return {};
    const body = JSON.parse(text);
    if (body && typeof body === 'object' && !Array.isArray(body)) return body as Record<string, unknown>;
  } catch {
    /* fall through */
  }
  return fail(400, 'bad_request', 'Expected a JSON object.');
}

function overview(raw: Record<string, any>) {
  // Only what the panel shows: the terminal status also carries this PC's folder paths.
  const t = raw.terminal ?? {};
  const a = raw.account ?? {};
  return {
    connected: !!raw.connected,
    server_time_offset_s: raw.server_time_offset_s ?? null,
    terminal: {
      build: t.build, name: t.name, company: t.company, connected: t.connected, trade_allowed: t.trade_allowed,
      tradeapi_disabled: t.tradeapi_disabled, ping_last: t.ping_last,
    },
    account: a.login
      ? {
          login: a.login, name: a.name, server: a.server, company: a.company, currency: a.currency,
          currency_digits: a.currency_digits, trade_mode: a.trade_mode, leverage: a.leverage, balance: a.balance,
          equity: a.equity, profit: a.profit, margin: a.margin, margin_free: a.margin_free, margin_level: a.margin_level,
          trade_allowed: a.trade_allowed, trade_expert: a.trade_expert,
        }
      : null,
    gateway: raw.gateway ?? null,
  };
}

const routes: Route[] = [];
function route(method: string, path: string, role: Role, handler: Handler) {
  const keys: string[] = [];
  const pattern = new RegExp(
    '^' + path.replace(/:(\w+)\(([^)]+)\)/g, (_, k: string, re: string) => (keys.push(k), `(${re})`)) + '$',
  );
  routes.push({ method, pattern, keys, role, handler });
}

route('GET', '/api/me', 'viewer', async (ctx) => json({ id: ctx.me.id, role: ctx.me.role }));

route('GET', '/api/overview', 'viewer', async (ctx) => {
  const res = await callGateway(ctx.deps, 'GET', '/admin/overview');
  if (!res.ok) return res;
  return json(overview((await res.json()) as Record<string, any>));
});
route('GET', '/api/positions', 'viewer', read(() => '/positions'));
route('GET', '/api/orders', 'viewer', read(() => '/orders'));
route('GET', '/api/history/deals', 'viewer', read((c) => {
  const q = new URLSearchParams();
  for (const k of ['from', 'to']) {
    const v = c.url.searchParams.get(k);
    if (v && /^\d{4}-\d{2}-\d{2}(T[\d:.]+Z?)?$/.test(v)) q.set(k, v);
  }
  const query = q.toString();
  return `/history/deals${query ? `?${query}` : ''}`;
}));
route('GET', '/api/alerts', 'viewer', read(() => '/alerts'));
route('GET', '/api/notifications', 'viewer', read(() => '/notifications?limit=200'));
route('GET', '/api/phones', 'viewer', read(() => '/push/devices'));
route('GET', '/api/logs', 'viewer', read((c) => {
  const source = c.url.searchParams.get('source') ?? 'gateway';
  const lines = Math.min(Math.max(Number(c.url.searchParams.get('lines')) || 200, 1), 1000);
  return `/admin/logs?source=${encodeURIComponent(source)}&lines=${lines}`;
}));
route('GET', '/api/activity', 'viewer', async (ctx) => {
  const limit = Math.min(Math.max(Number(ctx.url.searchParams.get('limit')) || 100, 1), 500);
  return json(await ctx.deps.store.listAudit(limit));
});

route('POST', '/api/positions/:ticket(\\d{1,20})/close', 'operator', change(
  'close position', (c) => `#${c.params.ticket}`, 'POST', (c) => `/positions/${c.params.ticket}/close`,
  async (c) => {
    const body = await readJson(c.request);
    if (body instanceof Response) return body;
    if (body.volume === undefined || body.volume === null) return {};
    const volume = Number(body.volume);
    if (!(volume > 0)) return fail(400, 'bad_request', 'Volume must be a positive number.');
    return { volume };
  },
));
route('DELETE', '/api/orders/:ticket(\\d{1,20})', 'operator', change(
  'cancel order', (c) => `#${c.params.ticket}`, 'DELETE', (c) => `/orders/${c.params.ticket}`,
));
route('POST', '/api/alerts', 'operator', change(
  'add alert', () => 'alert', 'POST', () => '/alerts',
  async (c) => {
    const b = await readJson(c.request);
    if (b instanceof Response) return b;
    const price = Number(b.price);
    if (typeof b.symbol !== 'string' || !/^[\w.#\-+]{1,32}$/.test(b.symbol)) return fail(400, 'bad_request', 'Symbol is missing.');
    if (b.field !== 'bid' && b.field !== 'ask') return fail(400, 'bad_request', 'Field must be bid or ask.');
    if (b.condition !== 'above' && b.condition !== 'below') return fail(400, 'bad_request', 'Condition must be above or below.');
    if (!(price > 0)) return fail(400, 'bad_request', 'Price must be a positive number.');
    const comment = typeof b.comment === 'string' ? b.comment.slice(0, 200) : '';
    return { symbol: b.symbol, field: b.field, condition: b.condition, price, comment };
  },
));
route('DELETE', '/api/alerts/:id(\\d{1,12})', 'operator', change(
  'delete alert', (c) => `alert ${c.params.id}`, 'DELETE', (c) => `/alerts/${c.params.id}`,
));
route('POST', '/api/phones/:id([0-9a-f]{16})/remove', 'operator', change(
  'remove phone', (c) => `phone ${c.params.id}`, 'POST', (c) => `/push/devices/${c.params.id}/remove`,
));

route('GET', '/api/people', 'owner', async (ctx) => {
  const people = await ctx.deps.store.listPeople();
  const owners = ctx.deps.owners.map((id) => ({ id, role: 'owner' as Role, added_by: 'OWNER_EMAILS', added_at: 0, fixed: true }));
  return json([...owners, ...people.filter((p) => !ctx.deps.owners.includes(p.id))]);
});
route('PUT', '/api/people', 'owner', async (ctx) => {
  const b = await readJson(ctx.request);
  if (b instanceof Response) return b;
  const id = typeof b.id === 'string' ? b.id.trim().toLowerCase() : '';
  const role = b.role as Role;
  if (!EMAIL.test(id) && !/^service:[\w.\-]{8,100}$/.test(id)) return fail(400, 'bad_request', 'Enter an email address.');
  if (!ROLES.includes(role)) return fail(400, 'bad_request', 'Role must be viewer, operator or owner.');
  if (ctx.deps.owners.includes(id)) return fail(409, 'fixed_owner', 'This owner is set in OWNER_EMAILS and cannot be changed here.');
  const person = await ctx.deps.store.upsertPerson(id, role, ctx.me.id);
  await audit(ctx, 'set role', id, true, role);
  return json(person);
});
route('DELETE', '/api/people/:id([^/]{3,120})', 'owner', async (ctx) => {
  const id = decodeURIComponent(ctx.params.id!).toLowerCase();
  if (ctx.deps.owners.includes(id)) return fail(409, 'fixed_owner', 'This owner is set in OWNER_EMAILS and cannot be removed here.');
  if (id === ctx.me.id) return fail(409, 'self', 'You cannot remove yourself.');
  const removed = await ctx.deps.store.removePerson(id);
  if (!removed) return fail(404, 'not_found', 'No such person.');
  await audit(ctx, 'remove person', id, true, '');
  return new Response(null, { status: 204 });
});

export async function handleApi(request: Request, deps: Deps): Promise<Response> {
  const url = new URL(request.url);
  let identity: Identity;
  try {
    identity = await deps.identify(request);
  } catch (err) {
    if (err instanceof AuthError) return fail(401, 'not_signed_in', 'Sign in through Cloudflare Access.');
    throw err;
  }

  const ownerSet = deps.owners.includes(identity.id);
  const person = ownerSet ? null : await deps.store.getPerson(identity.id);
  const role: Role | null = ownerSet ? 'owner' : (person?.role ?? null);
  if (!role) return fail(403, 'not_invited', `${identity.email ?? identity.id} has not been added to the panel. Ask an owner.`);

  if (request.method !== 'GET') {
    // A page on another site cannot send this header without our consent (no CORS is allowed).
    if (request.headers.get('x-trader-admin') !== '1') return fail(403, 'csrf', 'Missing request header.');
    const origin = request.headers.get('origin');
    if (origin && origin !== url.origin) return fail(403, 'csrf', 'Cross-site request refused.');
  }

  let pathMatched = false;
  for (const r of routes) {
    const m = r.pattern.exec(url.pathname);
    if (!m) continue;
    pathMatched = true;
    if (r.method !== request.method) continue;
    if (!atLeast(role, r.role)) return fail(403, 'forbidden', `This needs the ${r.role} role; you are ${role}.`);
    const params = Object.fromEntries(r.keys.map((k, i) => [k, m[i + 1]!]));
    return r.handler({ deps, me: { id: identity.id, role }, params, url, request });
  }
  return pathMatched ? fail(405, 'method_not_allowed', 'Method not allowed.') : fail(404, 'not_found', 'No such API.');
}
