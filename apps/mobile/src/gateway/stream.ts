import type { Account, AppNotification, PendingOrder, Position, Tick } from './types';

export type StreamEvent =
  | { type: 'ticks'; data: Record<string, Tick> }
  | { type: 'account'; data: Account | null }
  | { type: 'positions'; data: Position[] }
  | { type: 'orders'; data: PendingOrder[] }
  | { type: 'notification'; data: AppNotification }
  | { type: 'error'; code: number; message: string };

export type StreamState = 'connecting' | 'open' | 'closed' | 'unauthorized';

interface Handlers {
  onEvent(event: StreamEvent): void;
  onState(state: StreamState): void;
}

const WS_UNAUTHORIZED = 4401;
const MAX_RETRY_DELAY_MS = 30_000;

/**
 * Live connection to the gateway's /stream. Reconnects with exponential backoff, re-sends
 * the subscription after every reconnect, and stops retrying if the token is rejected.
 */
export class GatewayStream {
  private ws: WebSocket | null = null;
  private symbols = new Set<string>();
  private retries = 0;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private stopped = true;

  constructor(
    private readonly url: string,
    private readonly token: string,
    private readonly handlers: Handlers,
  ) {}

  start(): void {
    this.stopped = false;
    this.open();
  }

  stop(): void {
    this.stopped = true;
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    const ws = this.ws;
    this.ws = null;
    ws?.close();
  }

  setSymbols(names: string[]): void {
    const next = new Set(names);
    const added = names.filter((n) => !this.symbols.has(n));
    const removed = [...this.symbols].filter((n) => !next.has(n));
    this.symbols = next;
    if (added.length) this.send({ type: 'subscribe', symbols: added });
    if (removed.length) this.send({ type: 'unsubscribe', symbols: removed });
  }

  private send(message: object): void {
    if (this.ws?.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify(message));
  }

  private open(): void {
    this.handlers.onState('connecting');
    const ws = new WebSocket(this.url);
    this.ws = ws;
    ws.onopen = () => {
      if (this.ws !== ws) return;
      this.retries = 0;
      ws.send(JSON.stringify({ type: 'auth', token: this.token }));
      if (this.symbols.size) ws.send(JSON.stringify({ type: 'subscribe', symbols: [...this.symbols] }));
      this.handlers.onState('open');
    };
    ws.onmessage = (event) => {
      if (this.ws !== ws) return;
      try {
        this.handlers.onEvent(JSON.parse(String(event.data)) as StreamEvent);
      } catch {
        // Ignore malformed messages.
      }
    };
    ws.onclose = (event) => {
      if (this.ws !== ws) return;
      this.ws = null;
      if (event.code === WS_UNAUTHORIZED) {
        this.handlers.onState('unauthorized');
        return;
      }
      this.handlers.onState('closed');
      if (!this.stopped) {
        const delay = Math.min(MAX_RETRY_DELAY_MS, 1000 * 2 ** this.retries);
        this.retries += 1;
        this.timer = setTimeout(() => this.open(), delay);
      }
    };
  }
}
