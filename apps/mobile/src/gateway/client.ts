import type { Account, GatewayErrorBody, GatewayStatus, SymbolDetails, SymbolListItem, WatchedSymbol } from './types';

const DEFAULT_TIMEOUT_MS = 15_000;
/** Logging in can take a while: the terminal has to reach the broker's server. */
const LOGIN_TIMEOUT_MS = 70_000;

export class GatewayError extends Error {
  constructor(
    readonly status: number,
    readonly body: GatewayErrorBody | null,
    message: string,
  ) {
    super(message);
    this.name = 'GatewayError';
  }
}

/** A message for the user. Network problems have status 0. */
function describe(status: number, body: GatewayErrorBody | null): string {
  if (status === 401) return 'The gateway rejected the access token.';
  switch (body?.error) {
    case 'login_failed':
      return 'Login failed. Check the account number, password and server.';
    case 'not_found':
      return body.message ?? 'Not found.';
    case 'terminal':
      return `The MT5 terminal reported an error (${body.code}): ${body.message}`;
    case 'trade_rejected':
      return `Rejected by the trade server (${body.retcode}): ${body.comment}`;
    case 'invalid_order':
      return body.message ?? 'Invalid order.';
  }
  return `Gateway error (HTTP ${status}).`;
}

export function normalizeBaseUrl(url: string): string {
  return url.trim().replace(/\/+$/, '');
}

export class GatewayClient {
  readonly baseUrl: string;

  constructor(
    baseUrl: string,
    private readonly token: string,
  ) {
    this.baseUrl = normalizeBaseUrl(baseUrl);
  }

  private async request<T>(method: string, path: string, body?: unknown, timeoutMs = DEFAULT_TIMEOUT_MS): Promise<T> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    let res: Response;
    try {
      res = await fetch(`${this.baseUrl}${path}`, {
        method,
        headers: {
          Authorization: `Bearer ${this.token}`,
          Accept: 'application/json',
          ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
        },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: controller.signal,
      });
    } catch {
      throw new GatewayError(
        0,
        null,
        controller.signal.aborted ? 'The gateway did not respond in time.' : 'Cannot reach the gateway. Check the address and your connection.',
      );
    } finally {
      clearTimeout(timer);
    }
    if (res.status === 204) return undefined as T;
    const text = await res.text();
    let data: unknown = null;
    try {
      data = text ? JSON.parse(text) : null;
    } catch {
      data = null;
    }
    if (!res.ok) {
      const errorBody = (data && typeof data === 'object' ? data : null) as GatewayErrorBody | null;
      throw new GatewayError(res.status, errorBody, describe(res.status, errorBody));
    }
    return data as T;
  }

  status(): Promise<GatewayStatus> {
    return this.request('GET', '/status');
  }

  account(): Promise<Account> {
    return this.request('GET', '/account');
  }

  login(login: number, password: string, server: string): Promise<Account> {
    return this.request('POST', '/session/login', { login, password, server }, LOGIN_TIMEOUT_MS);
  }

  /** Search the broker's symbols by name or description; ranked and limited by the gateway. */
  searchSymbols(query: string, limit = 100): Promise<SymbolListItem[]> {
    return this.request('GET', `/symbols?q=${encodeURIComponent(query)}&limit=${limit}`);
  }

  watchedSymbols(): Promise<WatchedSymbol[]> {
    return this.request('GET', '/symbols?watched=true');
  }

  symbol(name: string): Promise<SymbolDetails> {
    return this.request('GET', `/symbols/${encodeURIComponent(name)}`);
  }

  watch(name: string): Promise<void> {
    return this.request('PUT', `/symbols/${encodeURIComponent(name)}/watch`);
  }

  unwatch(name: string): Promise<void> {
    return this.request('DELETE', `/symbols/${encodeURIComponent(name)}/watch`);
  }

  streamUrl(): string {
    return `${this.baseUrl.replace(/^http/, 'ws')}/stream`;
  }
}

export function errorMessage(err: unknown): string {
  if (err instanceof GatewayError) return err.message;
  if (err instanceof Error) return err.message;
  return String(err);
}
