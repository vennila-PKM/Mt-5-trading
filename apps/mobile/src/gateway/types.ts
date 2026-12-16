/** Shapes of the gateway's JSON responses (see apps/gateway/README.md). Field names are MT5's. */

import type { AlertCondition, AlertField, Expiration, OrderType } from '@mt5/trading-core';

/** MT5 account trade modes. */
export const ACCOUNT_DEMO = 0;
export const ACCOUNT_CONTEST = 1;
export const ACCOUNT_REAL = 2;

export interface Account {
  login: number;
  name: string;
  server: string;
  company: string;
  currency: string;
  leverage: number;
  balance: number;
  equity: number;
  profit: number;
  margin: number;
  margin_free: number;
  margin_level: number;
  trade_mode: number;
  /** False when logged in with the investor (read-only) password, or trading is disabled for the account. */
  trade_allowed: boolean;
  /** False when the broker does not allow automated trading on this account. */
  trade_expert: boolean;
  /** ACCOUNT_MARGIN_MODE_*: 2 is hedging, where opposite positions in a symbol can exist side by side. */
  margin_mode?: number;
}

export const MARGIN_MODE_HEDGING = 2;

export interface TerminalInfo {
  connected: boolean;
  /** The terminal's Algo Trading switch. Off means the trade server refuses orders from the gateway. */
  trade_allowed: boolean;
  name: string;
  /** Terminal build number. */
  build: number;
  company: string;
  /** Last ping to the trade server, microseconds. */
  ping_last: number;
}

export interface GatewayStatus {
  terminal: TerminalInfo | null;
  connected: boolean;
  account: Account | null;
  server_time_offset_s: number | null;
  /** What the gateway can do beyond its first version. Missing from older gateways. */
  features?: string[];
}

/** SYMBOL_TRADE_MODE_* values. */
export const TRADE_MODE_LABELS: Record<number, string> = {
  0: 'Trading disabled',
  1: 'Long only',
  2: 'Short only',
  3: 'Close only',
};
export const TRADE_MODE_FULL = 4;

export interface SymbolListItem {
  name: string;
  description: string;
  path: string;
  digits: number;
  visible: boolean;
  select: boolean;
}

export interface WatchedSymbol extends SymbolListItem {
  point: number;
  bid: number;
  ask: number;
  bidhigh: number;
  bidlow: number;
  /** Change since the previous session's close, in percent. */
  price_change: number;
  spread: number;
  /** Last quote time, trade-server clock, seconds. */
  time: number;
  trade_mode: number;
}

export interface Tick {
  /** Trade-server clock, seconds. */
  time: number;
  time_msc: number;
  bid: number;
  ask: number;
  last: number;
  /** Today's range and change, on ticks from the stream. Missing from older gateways. */
  bidhigh?: number;
  bidlow?: number;
  price_change?: number;
}

export interface SymbolDetails extends WatchedSymbol {
  currency_base: string;
  currency_profit: string;
  currency_margin: string;
  trade_contract_size: number;
  trade_tick_size: number;
  trade_tick_value: number;
  trade_stops_level: number;
  trade_freeze_level: number;
  volume_min: number;
  volume_max: number;
  volume_step: number;
  swap_long: number;
  swap_short: number;
  /** SYMBOL_EXPIRATION_MODE bits: 1 until cancelled, 2 today, 4 a time, 8 a day. */
  expiration_mode?: number;
  spec: { calcMode: string | null };
}

export interface GatewayErrorBody {
  error?: string;
  message?: string;
  code?: number;
  retcode?: number;
  comment?: string;
  stage?: string;
  detail?: unknown;
}

/** An open position (MT5 TradePosition). Times are on the trade-server clock, seconds. */
export interface Position {
  ticket: number;
  time: number;
  /** POSITION_TYPE_BUY = 0, POSITION_TYPE_SELL = 1. */
  type: number;
  magic: number;
  identifier: number;
  volume: number;
  price_open: number;
  sl: number;
  tp: number;
  price_current: number;
  swap: number;
  /** Floating profit in the account currency, as computed by the terminal. */
  profit: number;
  symbol: string;
  comment: string;
}

/** A pending order (MT5 TradeOrder). */
export interface PendingOrder {
  ticket: number;
  time_setup: number;
  /** ORDER_TYPE_* (0 buy … 7 sell stop limit). */
  type: number;
  /** ORDER_TIME_GTC = 0, DAY = 1, SPECIFIED = 2, SPECIFIED_DAY = 3. */
  type_time: number;
  time_expiration: number;
  volume_initial: number;
  volume_current: number;
  price_open: number;
  sl: number;
  tp: number;
  price_current: number;
  price_stoplimit: number;
  symbol: string;
  comment: string;
}

/** Body of POST /orders and /orders/check. Omitted SL / TP mean "not set". */
export interface OrderRequest {
  symbol: string;
  type: OrderType;
  volume: number;
  price?: number;
  stoplimit?: number;
  sl?: number;
  tp?: number;
  /** Maximum slippage in points for market orders; omitted uses the gateway's setting. */
  deviation?: number;
  comment?: string;
  /** Pending orders. Only for gateways with the `expiration` feature: others ignore it. */
  expiration?: Expiration;
  /** For a time or a day: seconds on the trade server's clock. */
  expiration_time?: number;
}

/** MT5 MqlTradeCheckResult: the account as it would be after the order. */
export interface OrderCheckResult {
  retcode: number;
  balance: number;
  equity: number;
  profit: number;
  /** Margin of the whole account after the order, with every open position. */
  margin: number;
  /** The part of it this order adds: 0 for a pending order, or one that hedges an open position. Missing from older gateways. */
  margin_added?: number;
  /** What the order needs on its own; null when MT5 cannot say. Missing from older gateways. */
  margin_order?: number | null;
  margin_free: number;
  margin_level: number;
  comment: string;
}

/** MT5 MqlTradeResult of a successful order_send. */
export interface TradeResult {
  retcode: number;
  deal: number;
  order: number;
  volume: number;
  price: number;
  bid: number;
  ask: number;
  comment: string;
  /** This order had already been sent; the result is that of the first time. */
  duplicate?: boolean;
}

/** GET /trade-requests/{id}. */
export interface TradeRequestOutcome {
  /** `unknown`: the gateway has not seen it, and MT5 has no such order. `unconfirmed`: MT5 gave no answer. */
  state: 'pending' | 'done' | 'refused' | 'unconfirmed' | 'unknown';
  result: TradeResult | null;
  error: (GatewayErrorBody & { status: number }) | null;
}

/** What a gateway notification is about. */
export type NotificationKind = 'price_alert' | 'deal' | 'order' | 'balance';

/** A notification raised by the gateway: a triggered price alert or a trade event. */
export interface AppNotification {
  id: number;
  /** When the gateway noticed it, in milliseconds since 1970 UTC (not the trade server's clock). */
  time: number;
  kind: NotificationKind;
  title: string;
  body: string;
  read: boolean;
  symbol?: string;
  ticket?: number;
  position?: number;
  alert?: number;
}

/** A price alert kept and checked by the gateway. It fires once, then switches itself off. */
export interface PriceAlert {
  id: number;
  symbol: string;
  field: AlertField;
  condition: AlertCondition;
  price: number;
  comment: string;
  enabled: boolean;
  /** Milliseconds since 1970 UTC. */
  created: number;
  triggered: number | null;
}

/** Which notification kinds a phone wants as remote push. */
export interface PushKinds {
  priceAlerts: boolean;
  trades: boolean;
  orders: boolean;
  balance: boolean;
}

/** GET /push/devices: the gateway's push setup and this account's phones (tokens shortened). */
export interface PushStatus {
  enabled: boolean;
  /** 'generic' keeps symbols, prices and results out of push messages. */
  content: 'full' | 'generic';
  devices: { token: string; kinds: PushKinds; registered: number }[];
}

/** Expo's answer for one push message. */
export interface PushTicket {
  status: 'ok' | 'error';
  id?: string;
  message?: string;
  details?: { error?: string };
}

export interface PriceAlertInput {
  symbol: string;
  field: AlertField;
  condition: AlertCondition;
  price: number;
  comment: string;
}
