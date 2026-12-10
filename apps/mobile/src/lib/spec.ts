import type { SymbolDetails } from '@/gateway/types';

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
