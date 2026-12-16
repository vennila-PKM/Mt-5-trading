import { barPeriodEnd, type ChartBar } from './chart.ts';
import { isColor } from './indicators.ts';
import { timeframeMinutes, type TimeframeId } from './timeframes.ts';

/**
 * Lines and shapes the trader draws on a chart. Their points are a time and a price, not a place on
 * the screen, so a drawing stays where it belongs while scrolling, zooming and changing timeframe.
 */

export type DrawingType = 'hline' | 'vline' | 'trend' | 'ray' | 'channel' | 'fibo' | 'rect';

export interface DrawingKind {
  type: DrawingType;
  name: string;
  group: 'Lines' | 'Channels' | 'Fibonacci tools' | 'Shapes';
  /** Points the trader places, with what each one is for. */
  steps: string[];
}

export const DRAWING_KINDS: readonly DrawingKind[] = [
  { type: 'hline', name: 'Horizontal line', group: 'Lines', steps: ['Tap the price'] },
  { type: 'vline', name: 'Vertical line', group: 'Lines', steps: ['Tap the time'] },
  { type: 'trend', name: 'Trendline', group: 'Lines', steps: ['Tap the first point', 'Tap the second point'] },
  { type: 'ray', name: 'Ray', group: 'Lines', steps: ['Tap where it starts', 'Tap a point it passes through'] },
  { type: 'channel', name: 'Equidistant channel', group: 'Channels', steps: ['Tap the first point', 'Tap the second point', 'Tap the other side'] },
  { type: 'fibo', name: 'Fibonacci retracement', group: 'Fibonacci tools', steps: ['Tap where the move started', 'Tap where it ended'] },
  { type: 'rect', name: 'Rectangle', group: 'Shapes', steps: ['Tap one corner', 'Tap the opposite corner'] },
];

export function drawingKind(type: DrawingType): DrawingKind {
  return DRAWING_KINDS.find((k) => k.type === type)!;
}

export interface DrawingPoint {
  /** Trade-server clock, seconds. Can lie after the newest bar. */
  time: number;
  price: number;
}

export interface Drawing {
  uid: string;
  type: DrawingType;
  points: DrawingPoint[];
  color: string;
}

/** Most drawings kept for one symbol. */
export const MAX_DRAWINGS = 100;

export const FIBO_LEVELS: readonly number[] = [0, 0.236, 0.382, 0.5, 0.618, 1, 1.618, 2.618, 4.236];

/** Drawings as stored, without anything that could not be drawn. */
export function sanitizeDrawings(raw: unknown): Drawing[] {
  if (!Array.isArray(raw)) return [];
  const out: Drawing[] = [];
  const seen = new Set<string>();
  for (const item of raw as (Partial<Drawing> | null)[]) {
    const kind = item && DRAWING_KINDS.find((k) => k.type === item.type);
    if (!item || !kind || typeof item.uid !== 'string' || seen.has(item.uid) || !isColor(item.color)) continue;
    const points = Array.isArray(item.points) ? item.points : [];
    if (points.length !== kind.steps.length || !points.every((p) => Number.isFinite(p?.time) && Number.isFinite(p?.price))) continue;
    seen.add(item.uid);
    out.push({ uid: item.uid, type: kind.type, points: points.map((p) => ({ time: p.time, price: p.price })), color: item.color });
  }
  return out.slice(-MAX_DRAWINGS);
}

/**
 * Where a time lies among the bars, as a bar index. Inside the history that is the bar the time
 * belongs to; before and after it, whole timeframe lengths are counted on.
 */
export function timeToIndex(time: number, bars: readonly ChartBar[], tf: TimeframeId): number {
  const n = bars.length;
  if (n === 0) return 0;
  const length = timeframeMinutes(tf) * 60;
  if (time < bars[0]!.time) return -Math.ceil((bars[0]!.time - time) / length);
  const last = bars[n - 1]!;
  if (time >= barPeriodEnd(last.time, tf)) return n - 1 + Math.floor((time - last.time) / length);
  let lo = 0;
  let hi = n - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (bars[mid]!.time <= time) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}

export function indexToTime(index: number, bars: readonly ChartBar[], tf: TimeframeId): number {
  const n = bars.length;
  if (n === 0) return 0;
  const length = timeframeMinutes(tf) * 60;
  if (index < 0) return bars[0]!.time + index * length;
  if (index >= n) return bars[n - 1]!.time + (index - n + 1) * length;
  return bars[index]!.time;
}

export interface Px {
  x: number;
  y: number;
}
export type Segment = [Px, Px];

/** The line from a through b, carried on to the edge of the chart after b. */
function extended(a: Px, b: Px, width: number, height: number): Segment {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  if (dx === 0 && dy === 0) return [a, b];
  if (dx === 0) return [a, { x: b.x, y: dy > 0 ? Math.max(height, b.y) : Math.min(0, b.y) }];
  const edge = dx > 0 ? Math.max(width, b.x) : Math.min(0, b.x);
  return [a, { x: edge, y: a.y + (dy / dx) * (edge - a.x) }];
}

/** The lines a drawing consists of, from its points on the screen. */
export function drawingSegments(type: DrawingType, p: readonly Px[], width: number, height: number): Segment[] {
  const [a, b, c] = p;
  if (!a) return [];
  if (type === 'hline') return [[{ x: 0, y: a.y }, { x: width, y: a.y }]];
  if (type === 'vline') return [[{ x: a.x, y: 0 }, { x: a.x, y: height }]];
  if (!b) return [];
  switch (type) {
    case 'ray':
      return [extended(a, b, width, height)];
    case 'rect':
      return [
        [a, { x: b.x, y: a.y }],
        [{ x: b.x, y: a.y }, b],
        [b, { x: a.x, y: b.y }],
        [{ x: a.x, y: b.y }, a],
      ];
    case 'channel': {
      if (!c) return [[a, b]];
      const onLine = b.x === a.x ? a.y : a.y + ((b.y - a.y) / (b.x - a.x)) * (c.x - a.x);
      const shift = c.y - onLine;
      return [
        [a, b],
        [{ x: a.x, y: a.y + shift }, { x: b.x, y: b.y + shift }],
      ];
    }
    case 'fibo':
      return [[a, b], ...fiboLines(a, b, width).map((l): Segment => [l.from, l.to])];
    default:
      return [[a, b]];
  }
}

/** Retracement lines: 0 at the end of the move, 100% at its start, from the earlier point to the right. */
export function fiboLines(a: Px, b: Px, width: number): { level: number; from: Px; to: Px }[] {
  const left = Math.min(a.x, b.x);
  return FIBO_LEVELS.map((level) => {
    const y = b.y + (a.y - b.y) * level;
    return { level, from: { x: left, y }, to: { x: Math.max(width, left), y } };
  });
}

function distanceToSegment(p: Px, [a, b]: Segment): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const length = dx * dx + dy * dy;
  const t = length === 0 ? 0 : Math.min(1, Math.max(0, ((p.x - a.x) * dx + (p.y - a.y) * dy) / length));
  return Math.hypot(p.x - a.x - t * dx, p.y - a.y - t * dy);
}

/** How far a touch is from a drawing's lines, in pixels. */
export function distanceToDrawing(touch: Px, segments: readonly Segment[]): number {
  return segments.reduce((best, s) => Math.min(best, distanceToSegment(touch, s)), Infinity);
}

/** The open, high, low or close of a bar that lies within `tolerance` of a price, else the price itself. */
export function snapToBar(price: number, bar: ChartBar | undefined, tolerance: number): number {
  if (!bar) return price;
  let best = price;
  let distance = tolerance;
  for (const p of [bar.open, bar.high, bar.low, bar.close]) {
    if (Math.abs(p - price) <= distance) {
      best = p;
      distance = Math.abs(p - price);
    }
  }
  return best;
}
