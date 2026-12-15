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
const MAX_RETRY_DELAY_MS = 10_000;
/**
 * The gateway sends the account about once a second. A connection can die without either end being
 * told (a lost signal, a stalled tunnel), so silence this long means it is gone.
 */
export const SILENCE_MS = 8_000;
/** Opening takes longer than receiving: DNS, TLS and the tunnel. */
const OPEN_TIMEOUT_MS = 12_000;
const WATCH_INTERVAL_MS = 1_000;

/**
 * Live connection to the gateway's /stream. Reconnects with exponential backoff, re-sends
 * the subscription after every reconnect, drops a connection that has gone silent, and stops
 * retrying if the token is rejected. "open" therefore means that data is arriving.
 */
export class GatewayStream {
  private ws: WebSocket | null = null;
  private symbols = new Set<string>();
  private retries = 0;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private stopped = true;
  private watch: ReturnType<typeof setInterval> | null = null;
  /** When the current connection was started, or last delivered something. */
  private lastSign = 0;
  private isOpen = false;

  constructor(
    private readonly url: string,
    private readonly token: string,
    private readonly handlers: Handlers,
  ) {}

  start(): void {
    this.stopped = false;
    this.watch ??= setInterval(() => this.checkAlive(), WATCH_INTERVAL_MS);
    this.open();
  }

  /** The app came back to the front: notice a dead connection, or retry, now rather than later. */
  wake(): void {
    if (this.stopped) return;
    if (this.ws) this.checkAlive();
    else if (this.timer) this.open();
  }

  stop(): void {
    this.stopped = true;
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    if (this.watch) clearInterval(this.watch);
    this.watch = null;
    const ws = this.ws;
    this.ws = null;
    ws?.close();
  }

  private checkAlive(): void {
    const ws = this.ws;
    if (!ws || Date.now() - this.lastSign < (this.isOpen ? SILENCE_MS : OPEN_TIMEOUT_MS)) return;
    this.ws = null; // its own close event, which can take minutes, no longer matters
    ws.close();
    this.lost();
  }

  private lost(): void {
    this.handlers.onState('closed');
    if (this.stopped) return;
    const delay = Math.min(MAX_RETRY_DELAY_MS, 1000 * 2 ** this.retries);
    this.retries += 1;
    this.timer = setTimeout(() => this.open(), delay);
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
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    this.isOpen = false;
    this.lastSign = Date.now();
    this.handlers.onState('connecting');
    const ws = new WebSocket(this.url);
    this.ws = ws;
    ws.onopen = () => {
      if (this.ws !== ws) return;
      this.isOpen = true;
      this.lastSign = Date.now();
      ws.send(JSON.stringify({ type: 'auth', token: this.token }));
      if (this.symbols.size) ws.send(JSON.stringify({ type: 'subscribe', symbols: [...this.symbols] }));
      this.handlers.onState('open');
    };
    ws.onmessage = (event) => {
      if (this.ws !== ws) return;
      this.lastSign = Date.now();
      this.retries = 0;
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
      this.lost();
    };
  }
}
