import type { BookLevel, ChartBar, Expiration, HistoryDeal, HistoryOrder, TimeframeId } from '@mt5/trading-core';

import type {
  Account,
  GatewayErrorBody,
  GatewayStatus,
  OrderCheckResult,
  AppNotification,
  OrderRequest,
  PendingOrder,
  Position,
  PriceAlert,
  PriceAlertInput,
  PushKinds,
  PushStatus,
  PushTicket,
  SymbolDetails,
  SymbolListItem,
  TradeRequestOutcome,
  TradeResult,
  WatchedSymbol,
} from './types';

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

/** Extra guidance for return codes whose server comment does not say what to do. */
const RETCODE_HINTS: Record<number, string> = {
  10027: 'Algo Trading is switched off in the MT5 terminal the gateway runs. Turn it on there (toolbar button or Ctrl+E).',
  10017: 'Trading is disabled for this account. Accounts opened with the investor (read-only) password cannot trade.',
  10018: 'The market for this symbol is closed now.',
};

/** The link to the terminal (-10001 to -10005), or the terminal's own to the trade server (10031), is down. */
const NO_TERMINAL_CODES = new Set([-10001, -10002, -10003, -10004, -10005, 10031]);

/** A message for the user. Network problems have status 0. */
function describe(status: number, body: GatewayErrorBody | null): string {
  if (status === 401) return 'The gateway rejected the access token.';
  switch (body?.error) {
    case 'login_failed':
      return 'Login failed. Check the account number, password and server.';
    case 'not_found':
      return body.message ?? 'Not found.';
    case 'terminal':
      if (body.code !== undefined && NO_TERMINAL_CODES.has(body.code)) {
        return 'The gateway has no connection to MT5 right now, so this was not done. It is reconnecting; try again in a few seconds.';
      }
      return `The MT5 terminal reported an error (${body.code}): ${body.message}`;
    case 'trade_rejected': {
      const where = body.stage === 'check' ? 'The order did not pass the terminal\'s check' : 'Rejected by the trade server';
      const hint = body.retcode !== undefined ? (RETCODE_HINTS[body.retcode] ?? '') : '';
      return `${where} (${body.retcode}): ${body.comment}${hint ? `. ${hint}` : ''}`;
    }
    case 'gateway_unreachable':
      return 'The gateway PC cannot be reached. It may be off, asleep or without internet.';
    case 'trade_unconfirmed':
      return 'MT5 did not say whether the order was executed.';
    case 'invalid_order':
      return body.message ?? 'Invalid order.';
  }
  return `Gateway error (HTTP ${status}).`;
}

function rangeQuery(from: Date, to: Date): string {
  return `from=${encodeURIComponent(from.toISOString())}&to=${encodeURIComponent(to.toISOString())}`;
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

  positions(): Promise<Position[]> {
    return this.request('GET', '/positions');
  }

  orders(): Promise<PendingOrder[]> {
    return this.request('GET', '/orders');
  }

  /** Margin and validity from the terminal, without placing the order. */
  checkOrder(order: OrderRequest): Promise<OrderCheckResult> {
    return this.request('POST', '/orders/check', order);
  }

  /** Send through `submitTrade`, which chooses `requestId`: repeating an id never places a second order. */
  placeOrder(order: OrderRequest, requestId: string): Promise<TradeResult> {
    return this.request('POST', '/orders', { ...order, request_id: requestId });
  }

  /** What became of an order or close whose answer was lost. */
  tradeRequest(requestId: string, timeoutMs: number): Promise<TradeRequestOutcome> {
    return this.request('GET', `/trade-requests/${encodeURIComponent(requestId)}`, undefined, timeoutMs);
  }

  /** Set a position's stop loss and take profit; 0 removes a level. */
  modifyPosition(ticket: number, sl: number, tp: number): Promise<TradeResult> {
    return this.request('PATCH', `/positions/${ticket}`, { sl, tp });
  }

  /** Close a position in full, or in part when `volume` is given; `deviation` caps slippage in points. */
  closePosition(ticket: number, requestId: string, volume?: number, deviation?: number): Promise<TradeResult> {
    return this.request('POST', `/positions/${ticket}/close`, {
      request_id: requestId,
      ...(volume !== undefined ? { volume } : {}),
      ...(deviation !== undefined ? { deviation } : {}),
    });
  }

  /** Close a position by an opposite one in the same symbol; what is left of the larger stays open. */
  closePositionBy(ticket: number, opposite: number, requestId: string): Promise<TradeResult> {
    return this.request('POST', `/positions/${ticket}/close-by`, { opposite, request_id: requestId });
  }

  /** Without `expiration` the order keeps the one it has. */
  modifyOrder(
    ticket: number,
    change: { price: number; sl: number; tp: number; stoplimit?: number; expiration?: Expiration; expiration_time?: number },
  ): Promise<TradeResult> {
    return this.request('PATCH', `/orders/${ticket}`, change);
  }

  pushStatus(): Promise<PushStatus> {
    return this.request('GET', '/push/devices');
  }

  /** Register this phone's Expo push token for the current account. */
  registerPushDevice(token: string, kinds: PushKinds): Promise<void> {
    return this.request('POST', '/push/devices', { token, kinds });
  }

  removePushDevice(token: string): Promise<void> {
    return this.request('POST', '/push/devices/remove', { token });
  }

  /** Ask the gateway to push a test message to this phone; returns the push service's answer. */
  testPush(token: string): Promise<PushTicket> {
    return this.request('POST', '/push/test', { token });
  }

  cancelOrder(ticket: number): Promise<TradeResult> {
    return this.request('DELETE', `/orders/${ticket}`);
  }

  /**
   * Bars of a symbol, oldest first. `start` counts bars back from the newest (0 = up to the
   * current bar), so older pages are fetched with start = bars already loaded.
   */
  rates(name: string, timeframe: TimeframeId, count: number, start = 0): Promise<ChartBar[]> {
    return this.request('GET', `/symbols/${encodeURIComponent(name)}/rates?timeframe=${timeframe}&count=${count}&start=${start}`);
  }

  /**
   * Depth of market. The first request subscribes the terminal, so the levels can be empty for
   * a moment; `available` is false when the broker publishes no depth for the symbol.
   */
  marketBook(name: string): Promise<{ available: boolean; levels: BookLevel[] }> {
    return this.request('GET', `/symbols/${encodeURIComponent(name)}/book`);
  }

  /** Stop the terminal receiving depth for a symbol. */
  releaseMarketBook(name: string): Promise<void> {
    return this.request('DELETE', `/symbols/${encodeURIComponent(name)}/book`);
  }

  /** Price alerts of the account the gateway's terminal is logged into. */
  alerts(): Promise<PriceAlert[]> {
    return this.request('GET', '/alerts');
  }

  addAlert(alert: PriceAlertInput): Promise<PriceAlert> {
    return this.request('POST', '/alerts', alert);
  }

  /** Change an alert. Switching it on again re-arms it after it has fired. */
  updateAlert(id: number, changes: Partial<PriceAlertInput> & { enabled?: boolean }): Promise<PriceAlert> {
    return this.request('PATCH', `/alerts/${id}`, changes);
  }

  deleteAlert(id: number): Promise<void> {
    return this.request('DELETE', `/alerts/${id}`);
  }

  /** Newest first, with the number not yet read. */
  notifications(limit = 100): Promise<{ unread: number; items: AppNotification[] }> {
    return this.request('GET', `/notifications?limit=${limit}`);
  }

  /** Mark these notifications read, or all of them when `ids` is left out. */
  markNotificationsRead(ids?: number[]): Promise<void> {
    return this.request('POST', '/notifications/read', ids ? { ids } : undefined);
  }

  clearNotifications(): Promise<void> {
    return this.request('DELETE', '/notifications');
  }

  /** Deals in a period. The gateway moves the range onto the trade server's clock. */
  historyDeals(from: Date, to: Date): Promise<HistoryDeal[]> {
    return this.request('GET', `/history/deals?${rangeQuery(from, to)}`);
  }

  /** Orders that left the pending state (filled, cancelled, expired, rejected) in a period. */
  historyOrders(from: Date, to: Date): Promise<HistoryOrder[]> {
    return this.request('GET', `/history/orders?${rangeQuery(from, to)}`);
  }

  streamUrl(): string {
    return `${this.baseUrl.replace(/^http/, 'ws')}/stream`;
  }
}

/** The gateway's own error, for one reported inside another answer. */
export function gatewayError(status: number, body: GatewayErrorBody): GatewayError {
  return new GatewayError(status, body, describe(status, body));
}

export function errorMessage(err: unknown): string {
  if (err instanceof GatewayError) return err.message;
  if (err instanceof Error) return err.message;
  return String(err);
}
