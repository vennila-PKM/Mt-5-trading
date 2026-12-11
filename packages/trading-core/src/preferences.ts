import { normalizeVolume } from './calc.ts';
import type { SymbolSpec } from './types.ts';

/** Largest deviation (slippage) the settings accept, in points. */
export const MAX_DEVIATION_POINTS = 10_000;
/** Largest default order volume the settings accept, in lots. */
export const MAX_DEFAULT_VOLUME = 10_000;

/**
 * Volume a new order form starts with: the symbol's minimum, or the trader's default volume
 * fitted to the symbol (rounded down to its step, kept within its minimum and maximum).
 */
export function initialOrderVolume(
  defaultVolume: number | null,
  spec: Pick<SymbolSpec, 'volumeMin' | 'volumeMax' | 'volumeStep'>,
): number {
  if (defaultVolume === null || !Number.isFinite(defaultVolume) || defaultVolume <= 0) return spec.volumeMin;
  return normalizeVolume(defaultVolume, spec);
}

/**
 * A deviation typed in settings: blank means "use the gateway's default" (null), otherwise a whole
 * number of points from 0 to MAX_DEVIATION_POINTS. Anything else is invalid (undefined).
 */
export function parseDeviation(text: string): number | null | undefined {
  const t = text.trim();
  if (t === '') return null;
  if (!/^\d+$/.test(t)) return undefined;
  const value = Number(t);
  return value <= MAX_DEVIATION_POINTS ? value : undefined;
}

/**
 * A default order volume typed in settings: blank means "the symbol's minimum" (null), otherwise
 * a positive number of lots up to MAX_DEFAULT_VOLUME. Anything else is invalid (undefined).
 */
export function parseDefaultVolume(text: string): number | null | undefined {
  const t = text.trim().replace(',', '.');
  if (t === '') return null;
  if (!/^\d*\.?\d+$|^\d+\.$/.test(t)) return undefined;
  const value = Number(t);
  return value > 0 && value <= MAX_DEFAULT_VOLUME ? value : undefined;
}
