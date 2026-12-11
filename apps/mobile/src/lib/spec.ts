import { TRADE_MODE_FULL, type SymbolDetails } from '@/gateway/types';

/** Whether the symbol's trade mode lets this side open (SYMBOL_TRADE_MODE: 0 disabled, 1 long only, 2 short only, 3 close only, 4 full). */
export function sideAllowed(tradeMode: number, side: 'buy' | 'sell'): boolean {
  if (tradeMode === TRADE_MODE_FULL) return true;
  if (tradeMode === 1) return side === 'buy';
  if (tradeMode === 2) return side === 'sell';
  return false;
}

/** The symbol properties the order-form rules in trading-core need. */
export function formSpec(symbol: SymbolDetails) {
  return {
    digits: symbol.digits,
    point: symbol.point,
    // Some exchange symbols report a zero tick size; prices then move by points.
    tickSize: symbol.trade_tick_size > 0 ? symbol.trade_tick_size : symbol.point,
    stopsLevel: symbol.trade_stops_level,
    volumeMin: symbol.volume_min,
    volumeMax: symbol.volume_max,
    volumeStep: symbol.volume_step,
  };
}

export type FormSpec = ReturnType<typeof formSpec>;
