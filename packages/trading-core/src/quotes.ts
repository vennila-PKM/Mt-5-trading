/** Formatting helpers for quote displays. */

export type Direction = 'up' | 'down' | 'none';

/** Fixed-decimal price string using the symbol's digits. */
export function formatPrice(price: number, digits: number): string {
  return price.toFixed(Math.max(0, digits));
}

export interface PriceParts {
  /** Leading part, shown in normal size. */
  head: string;
  /** The pip digits, shown large. */
  big: string;
  /** Fractional pip (5- and 3-digit symbols), shown small and raised. Empty otherwise. */
  tail: string;
}

/**
 * Split a price for display with emphasised pip digits.
 * 5- and 3-digit quotes (fractional pips): 1.08652 → 1.08 | 65 | 2.
 * Other quotes: the last two digits are emphasised: 5012.25 → 5012. | 25 | (none).
 */
export function splitPrice(price: number, digits: number): PriceParts {
  const text = formatPrice(price, digits);
  const fractionalPip = digits === 3 || digits === 5;
  const tail = fractionalPip ? text.slice(-1) : '';
  const rest = fractionalPip ? text.slice(0, -1) : text;
  let bigStart = rest.length;
  let taken = 0;
  while (bigStart > 0 && taken < 2) {
    bigStart -= 1;
    if (rest[bigStart] !== '.') taken += 1;
  }
  // Keep the decimal point with the head ("1.08" | "65"), never at the start of the big digits.
  if (rest[bigStart] === '.') bigStart += 1;
  return { head: rest.slice(0, bigStart), big: rest.slice(bigStart), tail };
}

/** Direction of the latest move, used to colour a quote. */
export function tickDirection(previous: number | undefined, next: number): Direction {
  if (previous === undefined || previous === next) return 'none';
  return next > previous ? 'up' : 'down';
}

/** Signed percentage with two decimals: +0.36%, -0.08%, 0.00%. */
export function formatChange(percent: number): string {
  const rounded = Math.round(percent * 100) / 100;
  if (rounded === 0) return '0.00%';
  return `${rounded > 0 ? '+' : ''}${rounded.toFixed(2)}%`;
}
