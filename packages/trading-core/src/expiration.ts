import type { Market } from './orders.ts';
import type { OrderType, Side } from './types.ts';

/** How long a pending order stays (MT5 ORDER_TIME_*), in the order MT5 numbers them. */
export type Expiration = 'gtc' | 'day' | 'specified' | 'specified_day';

export const EXPIRATIONS: readonly Expiration[] = ['gtc', 'day', 'specified', 'specified_day'];

export const EXPIRATION_LABELS: Record<Expiration, string> = {
  gtc: 'Good till cancelled',
  day: 'Today',
  specified: 'Date and time',
  specified_day: 'Date',
};

export function expirationFromMt5(typeTime: number): Expiration {
  return EXPIRATIONS[typeTime] ?? 'gtc';
}

/** The expirations a symbol allows: bits of SYMBOL_EXPIRATION_MODE. Unknown means only the plain one. */
export function allowedExpirations(mode: number | undefined): Expiration[] {
  if (mode === undefined) return ['gtc'];
  return EXPIRATIONS.filter((_, bit) => mode & (1 << bit));
}

export function needsTime(expiration: Expiration): boolean {
  return expiration === 'specified' || expiration === 'specified_day';
}

/**
 * The date and time read off a picker, as MT5 stamps times: what the trade server's clock shows,
 * written as if it were UTC. "Date" expirations end at 00:00 of the chosen day.
 */
export function pickedToServerTime(picked: Date, expiration: Expiration): number {
  const [h, m] = expiration === 'specified_day' ? [0, 0] : [picked.getHours(), picked.getMinutes()];
  return Date.UTC(picked.getFullYear(), picked.getMonth(), picked.getDate(), h, m) / 1000;
}

/** The other way round: a Date whose local fields show the server's clock, for a picker. */
export function serverTimeToPicker(seconds: number): Date {
  const d = new Date(seconds * 1000);
  return new Date(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), d.getUTCHours(), d.getUTCMinutes());
}

/** Why an expiration cannot be used now, or null. `serverNow` is the trade server's clock, when known. */
export function expirationProblem(expiration: Expiration, time: number | undefined, serverNow: number | undefined): string | null {
  if (!needsTime(expiration)) return null;
  if (time === undefined) return 'Choose when the order expires.';
  if (serverNow !== undefined && time <= serverNow) {
    return expiration === 'specified_day' ? 'Choose a later day: the order expires at 00:00 of that day.' : 'Choose a time after the trade server’s clock.';
  }
  return null;
}

/** The pending order a price on the chart means: better than the market is a limit, worse is a stop. */
export function pendingTypeAt(side: Side, price: number, market: Market): OrderType {
  if (side === 'buy') return price < market.ask ? 'buy_limit' : 'buy_stop';
  return price > market.bid ? 'sell_limit' : 'sell_stop';
}
