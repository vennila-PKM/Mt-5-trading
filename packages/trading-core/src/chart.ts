import { timeframeMinutes, type TimeframeId } from './timeframes.ts';

/**
 * Chart maths shared by the chart screen: keeping bars up to date, the zoom / scroll viewport,
 * the price and time axes. Bars come from the trade server (MT5 charts are built on bid prices);
 * times are on the server's clock, so calendar fields are read in UTC.
 */

export interface ChartBar {
  /** Bar open time, trade-server clock, seconds. */
  time: number;
  open: number;
  high: number;
  low: number;
  close: number;
  tick_volume: number;
}

/** When a bar that opened at `barTime` closes. Months are calendar months, the rest fixed lengths. */
export function barPeriodEnd(barTime: number, tf: TimeframeId): number {
  if (tf === 'MN1') {
    const d = new Date(barTime * 1000);
    return Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1) / 1000;
  }
  return barTime + timeframeMinutes(tf) * 60;
}

/** Combine two lists of bars; `incoming` wins for the same time. Sorted oldest first. */
export function mergeBars(existing: readonly ChartBar[], incoming: readonly ChartBar[]): ChartBar[] {
  const byTime = new Map<number, ChartBar>();
  for (const b of existing) byTime.set(b.time, b);
  for (const b of incoming) byTime.set(b.time, b);
  return [...byTime.values()].sort((a, b) => a.time - b.time);
}

export interface TickResult {
  bars: ChartBar[];
  /** The last bar changed. */
  changed: boolean;
  /** The tick belongs to a bar the app does not have yet: fetch the newest bars from the server. */
  needsRefresh: boolean;
}

/**
 * Apply a bid tick to the newest bar. New bars are not made up on the device: the server decides
 * where a bar starts (sessions, gaps), so a tick past the newest bar asks for a refresh instead.
 */
export function applyTick(bars: readonly ChartBar[], bid: number, time: number, tf: TimeframeId): TickResult {
  const last = bars[bars.length - 1];
  if (!last) return { bars: [...bars], changed: false, needsRefresh: true };
  if (time < last.time) return { bars: [...bars], changed: false, needsRefresh: false };
  if (time >= barPeriodEnd(last.time, tf)) return { bars: [...bars], changed: false, needsRefresh: true };
  const high = Math.max(last.high, bid);
  const low = Math.min(last.low, bid);
  if (bid === last.close && high === last.high && low === last.low) {
    return { bars: [...bars], changed: false, needsRefresh: false };
  }
  const next = [...bars];
  next[next.length - 1] = { ...last, close: bid, high, low };
  return { bars: next, changed: true, needsRefresh: false };
}

// -- viewport --------------------------------------------------------------------------------

export const MIN_BAR_SPACING = 2;
export const MAX_BAR_SPACING = 40;
/** Empty bars kept to the right of the newest bar, as terminals do ("chart shift"). */
export const RIGHT_MARGIN_BARS = 3;

export interface Viewport {
  /** Pixels per bar. */
  spacing: number;
  /** How many bars the view is scrolled back from the newest; 0 shows the newest bar. */
  offset: number;
}

export function clampViewport(v: Viewport, barCount: number): Viewport {
  const spacing = Math.min(MAX_BAR_SPACING, Math.max(MIN_BAR_SPACING, v.spacing));
  const maxOffset = Math.max(0, barCount - 5);
  return { spacing, offset: Math.min(maxOffset, Math.max(0, v.offset)) };
}

/** Centre x of bar `index` (0 = oldest) in a chart area `width` pixels wide. */
export function barX(index: number, barCount: number, v: Viewport, width: number): number {
  const fromRight = barCount - 1 - index - v.offset + RIGHT_MARGIN_BARS;
  return width - (fromRight + 0.5) * v.spacing;
}

/** The bar under x, or -1. */
export function barAtX(x: number, barCount: number, v: Viewport, width: number): number {
  const fromRight = (width - x) / v.spacing - 0.5;
  const index = Math.round(barCount - 1 - v.offset + RIGHT_MARGIN_BARS - fromRight);
  return index >= 0 && index < barCount ? index : -1;
}

/** Indexes [start, end) of the bars that are at least partly on screen. */
export function visibleRange(barCount: number, v: Viewport, width: number): { start: number; end: number } {
  if (barCount === 0) return { start: 0, end: 0 };
  const start = Math.min(barCount, Math.max(0, barAtXUnclamped(-v.spacing, barCount, v, width)));
  const end = Math.min(barCount, barAtXUnclamped(width + v.spacing, barCount, v, width) + 1);
  return { start, end: Math.max(start, end) };
}

function barAtXUnclamped(x: number, barCount: number, v: Viewport, width: number): number {
  return Math.round(barCount - 1 - v.offset + RIGHT_MARGIN_BARS - ((width - x) / v.spacing - 0.5));
}

/** Zoom around the right edge, keeping the newest visible bar in place. */
export function zoom(v: Viewport, factor: number, barCount: number): Viewport {
  return clampViewport({ spacing: v.spacing * factor, offset: v.offset }, barCount);
}

/** Scroll by a finger movement of dx pixels (right = back in time). */
export function pan(v: Viewport, dx: number, barCount: number): Viewport {
  return clampViewport({ spacing: v.spacing, offset: v.offset + dx / v.spacing }, barCount);
}

// -- price axis ------------------------------------------------------------------------------

export interface PriceRange {
  min: number;
  max: number;
}

/** Low / high of the visible bars plus any extra levels to keep in view, with a margin. */
export function priceRange(bars: readonly ChartBar[], extra: readonly number[] = []): PriceRange | null {
  let min = Infinity;
  let max = -Infinity;
  for (const b of bars) {
    if (b.low < min) min = b.low;
    if (b.high > max) max = b.high;
  }
  for (const p of extra) {
    if (p < min) min = p;
    if (p > max) max = p;
  }
  if (!Number.isFinite(min) || !Number.isFinite(max)) return null;
  if (min === max) {
    const pad = Math.abs(min) * 0.001 || 1;
    return { min: min - pad, max: max + pad };
  }
  const pad = (max - min) * 0.08;
  return { min: min - pad, max: max + pad };
}

export function priceToY(price: number, range: PriceRange, height: number): number {
  return ((range.max - price) / (range.max - range.min)) * height;
}

export function yToPrice(y: number, range: PriceRange, height: number): number {
  return range.max - (y / height) * (range.max - range.min);
}

/** Round grid levels (steps of 1, 2 or 5 × 10^n) between min and max, at most about `maxTicks`. */
export function niceTicks(min: number, max: number, maxTicks: number): number[] {
  if (!(max > min) || maxTicks < 1) return [];
  const rough = (max - min) / maxTicks;
  const magnitude = 10 ** Math.floor(Math.log10(rough));
  const step = [1, 2, 5, 10].map((m) => m * magnitude).find((s) => s >= rough) ?? 10 * magnitude;
  const decimals = Math.max(0, -Math.floor(Math.log10(step)) + 1);
  const ticks: number[] = [];
  for (let v = Math.ceil(min / step) * step; v <= max + step * 1e-9; v += step) {
    ticks.push(Number(v.toFixed(decimals)));
  }
  return ticks;
}

// -- time axis -------------------------------------------------------------------------------

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** A short time-axis label suited to the timeframe. */
export function timeLabel(time: number, tf: TimeframeId): string {
  const d = new Date(time * 1000);
  const pad = (n: number) => String(n).padStart(2, '0');
  const day = `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}`;
  const hm = `${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`;
  if (tf === 'MN1') return `${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
  if (tf === 'W1' || tf === 'D1') return `${day} ${String(d.getUTCFullYear()).slice(2)}`;
  if (timeframeMinutes(tf) >= 60) return `${day} ${hm}`;
  return hm;
}

/**
 * Which bars get a time label: every k-th bar so labels are at least `minGap` pixels apart.
 * Using multiples of k (not "every k from the left edge") keeps labels still while scrolling.
 */
export function timeLabelIndexes(start: number, end: number, spacing: number, minGap: number): number[] {
  const every = Math.max(1, Math.ceil(minGap / spacing));
  const out: number[] = [];
  for (let i = Math.ceil(start / every) * every; i < end; i += every) out.push(i);
  return out;
}
