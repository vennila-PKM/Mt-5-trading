/** Price alert rules, evaluated the same way as the gateway does (inclusive comparisons). */

import { formatPrice } from './quotes.ts';

export type AlertField = 'bid' | 'ask';
export type AlertCondition = 'above' | 'below';

export interface AlertRule {
  field: AlertField;
  condition: AlertCondition;
  price: number;
}

/** True when the rule holds for this quote: "above" means at or above, "below" at or below. */
export function alertMet(rule: AlertRule, bid: number, ask: number): boolean {
  const value = rule.field === 'bid' ? bid : ask;
  if (!(value > 0)) return false;
  return rule.condition === 'above' ? value >= rule.price : value <= rule.price;
}

/** "Bid ≥ 1.08500". */
export function describeAlert(rule: AlertRule, digits: number): string {
  const field = rule.field === 'bid' ? 'Bid' : 'Ask';
  return `${field} ${rule.condition === 'above' ? '≥' : '≤'} ${formatPrice(rule.price, digits)}`;
}

/**
 * How far the price still has to move for the rule to hold, in points (0 when it already holds).
 * Undefined without a quote.
 */
export function alertDistancePoints(rule: AlertRule, bid: number, ask: number, point: number): number | undefined {
  const value = rule.field === 'bid' ? bid : ask;
  if (!(value > 0) || !(point > 0)) return undefined;
  const gap = rule.condition === 'above' ? rule.price - value : value - rule.price;
  return Math.max(0, Math.round(gap / point));
}
