import { checkVolume, decimalsOf, normalizePrice } from './calc.ts';
import { checkPendingPrice, checkStops, type StopsIssue } from './stops.ts';
import { isPendingOrderType, sideOf, type OrderType, type Side, type SymbolSpec } from './types.ts';

/**
 * Order-form rules shared by the trade screens: labels, MT5 enum mapping, stepping and
 * validation. Validation warns before sending; the trade server always has the final word.
 */

export const ORDER_TYPE_LABELS: Record<OrderType, string> = {
  buy: 'Buy',
  sell: 'Sell',
  buy_limit: 'Buy limit',
  sell_limit: 'Sell limit',
  buy_stop: 'Buy stop',
  sell_stop: 'Sell stop',
  buy_stop_limit: 'Buy stop limit',
  sell_stop_limit: 'Sell stop limit',
};

/** MT5 ORDER_TYPE_* values in enum order (ORDER_TYPE_BUY = 0 … ORDER_TYPE_SELL_STOP_LIMIT = 7). */
const MT5_ORDER_TYPES: readonly OrderType[] = [
  'buy',
  'sell',
  'buy_limit',
  'sell_limit',
  'buy_stop',
  'sell_stop',
  'buy_stop_limit',
  'sell_stop_limit',
];

export function orderTypeFromMt5(value: number): OrderType | undefined {
  return MT5_ORDER_TYPES[value];
}

/** POSITION_TYPE_BUY = 0, POSITION_TYPE_SELL = 1. */
export function positionSide(type: number): Side {
  return type === 1 ? 'sell' : 'buy';
}

export function isStopLimit(type: OrderType): boolean {
  return type === 'buy_stop_limit' || type === 'sell_stop_limit';
}

/**
 * Parse a number typed by the user. Accepts a comma as the decimal separator.
 * Empty text is `undefined` ("not set"); anything unparseable is `NaN`.
 */
export function parseDecimal(text: string): number | undefined {
  const t = text.trim().replace(',', '.');
  if (t === '') return undefined;
  if (!/^\d*\.?\d*$/.test(t) || t === '.') return NaN;
  return Number(t);
}

type VolumeSpec = Pick<SymbolSpec, 'volumeMin' | 'volumeMax' | 'volumeStep'>;

export function formatVolume(volume: number, spec: Pick<SymbolSpec, 'volumeStep'>): string {
  return volume.toFixed(decimalsOf(spec.volumeStep));
}

/** One volume step up or down, kept on the step grid and inside [min, max]. Empty starts at the minimum. */
export function stepVolume(volume: number | undefined, direction: 1 | -1, spec: VolumeSpec): number {
  const decimals = decimalsOf(spec.volumeStep);
  if (volume === undefined || !Number.isFinite(volume)) return Number(spec.volumeMin.toFixed(decimals));
  const steps = Math.round(volume / spec.volumeStep) + direction;
  const next = Math.min(spec.volumeMax, Math.max(spec.volumeMin, steps * spec.volumeStep));
  return Number(next.toFixed(decimals));
}

/** One tick up or down. An empty field starts at `from` (normally the market price). */
export function stepPrice(
  price: number | undefined,
  direction: 1 | -1,
  from: number,
  spec: Pick<SymbolSpec, 'digits' | 'tickSize'>,
): number {
  if (price === undefined || !Number.isFinite(price)) return normalizePrice(from, spec);
  return Math.max(0, normalizePrice(price + direction * spec.tickSize, spec));
}

export type FormField = 'volume' | 'price' | 'stoplimit' | 'sl' | 'tp';

export interface FormIssue {
  field: FormField;
  message: string;
}

export interface OrderForm {
  type: OrderType;
  volume?: number;
  /** Pending orders: the order (activation) price. */
  price?: number;
  /** Stop-limit orders: the price of the limit order placed on activation. */
  stoplimit?: number;
  sl?: number;
  tp?: number;
}

export interface Market {
  bid: number;
  ask: number;
}

type FormSpec = Pick<
  SymbolSpec,
  'digits' | 'point' | 'stopsLevel' | 'volumeMin' | 'volumeMax' | 'volumeStep'
>;

function notANumber(field: FormField, value: number | undefined): FormIssue | null {
  return value !== undefined && !Number.isFinite(value) ? { field, message: 'Not a valid number.' } : null;
}

export function validateVolume(volume: number | undefined, spec: VolumeSpec): FormIssue[] {
  if (volume === undefined) return [{ field: 'volume', message: 'Enter a volume.' }];
  const result = checkVolume(volume, spec);
  if (result.ok) return [];
  const fmt = (v: number) => formatVolume(v, spec);
  const message = {
    invalid: 'Not a valid volume.',
    below_min: `The minimum volume is ${fmt(spec.volumeMin)}.`,
    above_max: `The maximum volume is ${fmt(spec.volumeMax)}.`,
    not_step_multiple: `The volume must be a multiple of ${fmt(spec.volumeStep)}.`,
  }[result.reason];
  return [{ field: 'volume', message }];
}

/** Closing volume: a valid volume no larger than the position. */
export function validateCloseVolume(volume: number | undefined, positionVolume: number, spec: VolumeSpec): FormIssue[] {
  if (volume !== undefined && Number.isFinite(volume) && volume > positionVolume + spec.volumeStep * 1e-6) {
    return [{ field: 'volume', message: `The position is only ${formatVolume(positionVolume, spec)} lots.` }];
  }
  return validateVolume(volume, { ...spec, volumeMax: Math.max(spec.volumeMax, positionVolume) });
}

function stopsMessages(issues: StopsIssue[], side: Side, referenceName: string, spec: FormSpec): FormIssue[] {
  const below = side === 'buy';
  return issues.flatMap((issue): FormIssue[] => {
    switch (issue) {
      case 'sl_wrong_side':
        return [{ field: 'sl', message: `Stop loss must be ${below ? 'below' : 'above'} the ${referenceName}.` }];
      case 'tp_wrong_side':
        return [{ field: 'tp', message: `Take profit must be ${below ? 'above' : 'below'} the ${referenceName}.` }];
      case 'sl_too_close':
        return [{ field: 'sl', message: `Stop loss must be at least ${spec.stopsLevel} points from the ${referenceName}.` }];
      case 'tp_too_close':
        return [{ field: 'tp', message: `Take profit must be at least ${spec.stopsLevel} points from the ${referenceName}.` }];
      default:
        return [];
    }
  });
}

/**
 * Stop loss / take profit of an open position (or a market order about to open one).
 * The reference is the price the position would close at: bid for buys, ask for sells.
 */
export function validateStops(
  side: Side,
  market: Market,
  sl: number | undefined,
  tp: number | undefined,
  spec: FormSpec,
): FormIssue[] {
  const nan = [notANumber('sl', sl), notANumber('tp', tp)].filter((i): i is FormIssue => i !== null);
  if (nan.length) return nan;
  const reference = side === 'buy' ? market.bid : market.ask;
  const issues = checkStops(side, reference, sl, tp, spec);
  return stopsMessages(issues, side, side === 'buy' ? 'bid price' : 'ask price', spec);
}

const PENDING_PRICE_RULE: Partial<Record<OrderType, string>> = {
  buy_limit: 'A buy limit must be below the ask price.',
  sell_limit: 'A sell limit must be above the bid price.',
  buy_stop: 'A buy stop must be above the ask price.',
  sell_stop: 'A sell stop must be below the bid price.',
  buy_stop_limit: 'The stop price of a buy stop limit must be above the ask price.',
  sell_stop_limit: 'The stop price of a sell stop limit must be below the bid price.',
};

/** Validate a new order, or a pending order being modified, against the current market. */
export function validateOrder(form: OrderForm, market: Market, spec: FormSpec): FormIssue[] {
  const issues: FormIssue[] = [...validateVolume(form.volume, spec)];
  const side = sideOf(form.type);

  if (!isPendingOrderType(form.type)) {
    return [...issues, ...validateStops(side, market, form.sl, form.tp, spec)];
  }

  const nan = (['price', 'stoplimit', 'sl', 'tp'] as const)
    .map((f) => notANumber(f, form[f]))
    .filter((i): i is FormIssue => i !== null);
  if (nan.length) return [...issues, ...nan];

  if (form.price === undefined || form.price <= 0) {
    issues.push({ field: 'price', message: 'Enter a price.' });
    return issues;
  }
  const priceIssue = checkPendingPrice(form.type, form.price, market.bid, market.ask, spec)[0];
  if (priceIssue === 'price_wrong_side') issues.push({ field: 'price', message: PENDING_PRICE_RULE[form.type]! });
  if (priceIssue === 'price_too_close') {
    issues.push({ field: 'price', message: `The price must be at least ${spec.stopsLevel} points from the market.` });
  }

  // The position opens at the order price, or for a stop limit at its limit price.
  let reference = form.price;
  if (isStopLimit(form.type)) {
    if (form.stoplimit === undefined || form.stoplimit <= 0) {
      issues.push({ field: 'stoplimit', message: 'Enter the limit price.' });
      return issues;
    }
    const wrongSide = side === 'buy' ? form.stoplimit >= form.price : form.stoplimit <= form.price;
    if (wrongSide) {
      issues.push({
        field: 'stoplimit',
        message: `The limit price must be ${side === 'buy' ? 'below' : 'above'} the stop price.`,
      });
    }
    reference = form.stoplimit;
  }

  const stops = checkStops(side, reference, form.sl, form.tp, spec);
  return [...issues, ...stopsMessages(stops, side, isStopLimit(form.type) ? 'limit price' : 'order price', spec)];
}
