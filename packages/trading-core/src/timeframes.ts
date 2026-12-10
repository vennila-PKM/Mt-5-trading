/**
 * The 21 chart timeframes supported by MT5 trading servers.
 * `minutes` is the nominal bar length; MN1 is calendar-based and uses 43200 (30 days)
 * only as an approximation for sizing, never for bar alignment.
 */
export const TIMEFRAMES = [
  { id: 'M1', minutes: 1 },
  { id: 'M2', minutes: 2 },
  { id: 'M3', minutes: 3 },
  { id: 'M4', minutes: 4 },
  { id: 'M5', minutes: 5 },
  { id: 'M6', minutes: 6 },
  { id: 'M10', minutes: 10 },
  { id: 'M12', minutes: 12 },
  { id: 'M15', minutes: 15 },
  { id: 'M20', minutes: 20 },
  { id: 'M30', minutes: 30 },
  { id: 'H1', minutes: 60 },
  { id: 'H2', minutes: 120 },
  { id: 'H3', minutes: 180 },
  { id: 'H4', minutes: 240 },
  { id: 'H6', minutes: 360 },
  { id: 'H8', minutes: 480 },
  { id: 'H12', minutes: 720 },
  { id: 'D1', minutes: 1440 },
  { id: 'W1', minutes: 10080 },
  { id: 'MN1', minutes: 43200 },
] as const;

export type TimeframeId = (typeof TIMEFRAMES)[number]['id'];

/** Timeframes offered in the quick-switch bar of the chart screen. */
export const QUICK_TIMEFRAMES: readonly TimeframeId[] = ['M1', 'M5', 'M15', 'M30', 'H1', 'H4', 'D1', 'W1', 'MN1'];

export function isTimeframeId(value: string): value is TimeframeId {
  return TIMEFRAMES.some((tf) => tf.id === value);
}

export function timeframeMinutes(id: TimeframeId): number {
  const tf = TIMEFRAMES.find((t) => t.id === id);
  if (!tf) throw new Error(`Unknown timeframe: ${id}`);
  return tf.minutes;
}
