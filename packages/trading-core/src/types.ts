/** Shared trading domain types. Field names follow MT5 terminology so gateway payloads map 1:1. */

export type Side = 'buy' | 'sell';

export type OrderType =
  | 'buy'
  | 'sell'
  | 'buy_limit'
  | 'sell_limit'
  | 'buy_stop'
  | 'sell_stop'
  | 'buy_stop_limit'
  | 'sell_stop_limit';

export const PENDING_ORDER_TYPES: readonly OrderType[] = [
  'buy_limit',
  'sell_limit',
  'buy_stop',
  'sell_stop',
  'buy_stop_limit',
  'sell_stop_limit',
];

export function isPendingOrderType(type: OrderType): boolean {
  return PENDING_ORDER_TYPES.includes(type);
}

export function sideOf(type: OrderType): Side {
  return type.startsWith('buy') ? 'buy' : 'sell';
}

/** How the trade server computes margin and profit for a symbol (MT5 "calculation mode"). */
export type CalcMode =
  | 'forex'
  | 'forex_no_leverage'
  | 'cfd'
  | 'cfd_index'
  | 'cfd_leverage'
  | 'futures';

export interface SymbolSpec {
  name: string;
  description?: string;
  digits: number;
  /** Smallest price change, e.g. 0.00001 for a 5-digit FX pair. */
  point: number;
  tickSize: number;
  /** Value of one tick for one lot, in the profit currency. */
  tickValue: number;
  contractSize: number;
  calcMode: CalcMode;
  volumeMin: number;
  volumeMax: number;
  volumeStep: number;
  /** Minimum distance, in points, between the market and SL/TP or pending prices. 0 = no minimum. */
  stopsLevel: number;
  /** Per-lot initial margin, used by the futures calc mode. */
  marginInitial?: number;
  currencyBase: string;
  currencyProfit: string;
  currencyMargin: string;
}

export interface Tick {
  symbol: string;
  bid: number;
  ask: number;
  /** Unix milliseconds. */
  time: number;
}

export interface Bar {
  /** Bar open time, unix seconds (as returned by the trade server). */
  time: number;
  open: number;
  high: number;
  low: number;
  close: number;
  tickVolume: number;
}
