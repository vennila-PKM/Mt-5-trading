/** Shapes of the gateway's JSON responses (see apps/gateway/README.md). Field names are MT5's. */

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
}

export interface GatewayStatus {
  connected: boolean;
  account: Account | null;
  server_time_offset_s: number | null;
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
