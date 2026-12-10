import type { OrderType, Side, SymbolSpec } from './types.ts';

export type StopsIssue =
  | 'sl_wrong_side'
  | 'tp_wrong_side'
  | 'sl_too_close'
  | 'tp_too_close'
  | 'price_wrong_side'
  | 'price_too_close';

type Spec = Pick<SymbolSpec, 'point' | 'stopsLevel'>;

/**
 * Check SL/TP against the reference price, which for an open position is the price that
 * would close it (bid for buys, ask for sells) and for a pending order is its own price.
 * A value of 0 or undefined means "not set". Mirrors the server-side stops-level rule so the
 * form can warn before sending; the server still has the final word.
 */
export function checkStops(
  side: Side,
  reference: number,
  sl: number | undefined,
  tp: number | undefined,
  spec: Spec,
): StopsIssue[] {
  const issues: StopsIssue[] = [];
  const minDistance = spec.stopsLevel * spec.point;
  const dir = side === 'buy' ? 1 : -1;

  if (sl) {
    const distance = (reference - sl) * dir;
    if (distance <= 0) issues.push('sl_wrong_side');
    else if (distance < minDistance) issues.push('sl_too_close');
  }
  if (tp) {
    const distance = (tp - reference) * dir;
    if (distance <= 0) issues.push('tp_wrong_side');
    else if (distance < minDistance) issues.push('tp_too_close');
  }
  return issues;
}

/**
 * Check a pending order's price against the current market.
 * Limits sit on the favourable side of the market, stops on the unfavourable side.
 * Buy orders are compared to ask, sell orders to bid.
 */
export function checkPendingPrice(
  type: OrderType,
  price: number,
  bid: number,
  ask: number,
  spec: Spec,
): StopsIssue[] {
  const minDistance = spec.stopsLevel * spec.point;
  let distance: number;
  switch (type) {
    case 'buy_limit':
      distance = ask - price;
      break;
    case 'buy_stop':
    case 'buy_stop_limit':
      distance = price - ask;
      break;
    case 'sell_limit':
      distance = price - bid;
      break;
    case 'sell_stop':
    case 'sell_stop_limit':
      distance = bid - price;
      break;
    default:
      return [];
  }
  if (distance <= 0) return ['price_wrong_side'];
  if (distance < minDistance) return ['price_too_close'];
  return [];
}
