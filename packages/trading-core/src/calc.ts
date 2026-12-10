import type { Side, SymbolSpec } from './types.ts';

/** Number of decimal places in a step such as 0.01 → 2. */
export function decimalsOf(step: number): number {
  if (!Number.isFinite(step) || step <= 0) throw new Error(`Invalid step: ${step}`);
  const text = step.toString();
  const exp = text.match(/e-(\d+)$/);
  if (exp) return Number(exp[1]);
  const dot = text.indexOf('.');
  return dot === -1 ? 0 : text.length - dot - 1;
}

function roundTo(value: number, decimals: number): number {
  return Number(value.toFixed(decimals));
}

/** Round a price to the symbol's tick size and digits. */
export function normalizePrice(price: number, spec: Pick<SymbolSpec, 'digits' | 'tickSize'>): number {
  const ticks = Math.round(price / spec.tickSize);
  return roundTo(ticks * spec.tickSize, spec.digits);
}

/** Spread expressed in points, as shown in the quotes list. */
export function spreadPoints(bid: number, ask: number, point: number): number {
  return Math.round((ask - bid) / point);
}

/** Percentage change from a reference price (e.g. the day's open). */
export function changePercent(current: number, reference: number): number {
  if (reference === 0) return 0;
  return ((current - reference) / reference) * 100;
}

export type VolumeCheck =
  | { ok: true; volume: number }
  | { ok: false; reason: 'below_min' | 'above_max' | 'not_step_multiple' | 'invalid' };

/** Validate a requested volume against the symbol's min/max/step without altering it. */
export function checkVolume(
  volume: number,
  spec: Pick<SymbolSpec, 'volumeMin' | 'volumeMax' | 'volumeStep'>,
): VolumeCheck {
  if (!Number.isFinite(volume) || volume <= 0) return { ok: false, reason: 'invalid' };
  const eps = spec.volumeStep * 1e-6;
  if (volume < spec.volumeMin - eps) return { ok: false, reason: 'below_min' };
  if (volume > spec.volumeMax + eps) return { ok: false, reason: 'above_max' };
  const steps = volume / spec.volumeStep;
  if (Math.abs(steps - Math.round(steps)) > 1e-6) return { ok: false, reason: 'not_step_multiple' };
  return { ok: true, volume: roundTo(volume, decimalsOf(spec.volumeStep)) };
}

/** Snap a volume down to the nearest valid step and clamp into [min, max]. */
export function normalizeVolume(
  volume: number,
  spec: Pick<SymbolSpec, 'volumeMin' | 'volumeMax' | 'volumeStep'>,
): number {
  const decimals = decimalsOf(spec.volumeStep);
  const snapped = Math.floor(volume / spec.volumeStep + 1e-9) * spec.volumeStep;
  const clamped = Math.min(spec.volumeMax, Math.max(spec.volumeMin, snapped));
  return roundTo(clamped, decimals);
}

/**
 * Floating profit of a position in the symbol's profit currency.
 * Conversion to the account currency is done by the caller with a rate from the gateway.
 *
 * @param closePrice price at which the position would close now: bid for buys, ask for sells.
 */
export function positionProfit(
  side: Side,
  volume: number,
  openPrice: number,
  closePrice: number,
  spec: Pick<SymbolSpec, 'calcMode' | 'contractSize' | 'tickSize' | 'tickValue'>,
): number {
  const diff = side === 'buy' ? closePrice - openPrice : openPrice - closePrice;
  if (spec.calcMode === 'futures') {
    return (diff / spec.tickSize) * spec.tickValue * volume;
  }
  return diff * spec.contractSize * volume;
}

/**
 * Required margin in the symbol's margin currency, per the MT5 calculation-mode formulas.
 * `marginRate` is the broker's initial-margin rate for the order direction (1 when not set).
 * The trade server remains authoritative; this is for display before order_check returns.
 */
export function requiredMargin(
  volume: number,
  price: number,
  leverage: number,
  spec: Pick<SymbolSpec, 'calcMode' | 'contractSize' | 'tickSize' | 'tickValue' | 'marginInitial'>,
  marginRate = 1,
): number {
  if (leverage <= 0) throw new Error(`Invalid leverage: ${leverage}`);
  switch (spec.calcMode) {
    case 'forex':
      return ((volume * spec.contractSize) / leverage) * marginRate;
    case 'forex_no_leverage':
      return volume * spec.contractSize * marginRate;
    case 'cfd':
      return volume * spec.contractSize * price * marginRate;
    case 'cfd_index':
      return volume * spec.contractSize * price * (spec.tickValue / spec.tickSize) * marginRate;
    case 'cfd_leverage':
      return ((volume * spec.contractSize * price) / leverage) * marginRate;
    case 'futures':
      if (spec.marginInitial === undefined) throw new Error('futures symbol requires marginInitial');
      return volume * spec.marginInitial * marginRate;
  }
}

/** Margin level in percent; undefined when no margin is used (MT5 shows it blank). */
export function marginLevel(equity: number, margin: number): number | undefined {
  if (margin <= 0) return undefined;
  return (equity / margin) * 100;
}
