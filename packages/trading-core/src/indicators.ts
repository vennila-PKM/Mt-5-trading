import type { ChartBar } from './chart.ts';

/**
 * Technical indicators, calculated on the device from the chart's bars. The formulas and default
 * parameters are those of the indicators that come with MT5, including where it differs from the
 * textbook: ATR is a simple average, the MACD signal line is a simple average, and ADX is smoothed
 * exponentially. Volumes are tick volumes.
 *
 * A value that does not exist (too few bars, nothing to draw) is NaN.
 */

export type MaMethod = 'sma' | 'ema' | 'smma' | 'lwma';
export type AppliedPrice = 'close' | 'open' | 'high' | 'low' | 'median' | 'typical' | 'weighted';

export const MA_METHOD_LABELS: Record<MaMethod, string> = {
  sma: 'Simple',
  ema: 'Exponential',
  smma: 'Smoothed',
  lwma: 'Linear weighted',
};

export const APPLIED_PRICE_LABELS: Record<AppliedPrice, string> = {
  close: 'Close',
  open: 'Open',
  high: 'High',
  low: 'Low',
  median: 'Median price (HL/2)',
  typical: 'Typical price (HLC/3)',
  weighted: 'Weighted close (HLCC/4)',
};

export type IndicatorGroup = 'trend' | 'oscillator' | 'volume' | 'williams';

export const INDICATOR_GROUP_LABELS: Record<IndicatorGroup, string> = {
  trend: 'Trend',
  oscillator: 'Oscillators',
  volume: 'Volumes',
  williams: 'Bill Williams',
};

export type IndicatorParam =
  | { key: string; label: string; kind: 'number'; default: number; min: number; max: number; integer: boolean }
  | { key: string; label: string; kind: 'method'; default: MaMethod }
  | { key: string; label: string; kind: 'price'; default: AppliedPrice };

export type ParamValues = Record<string, number | string>;

export type PlotStyle =
  /** A line through the values; gaps where there is none. */
  | 'line'
  /** Bars from zero. */
  | 'histogram'
  /** A dot at each value. */
  | 'dots'
  /** Small arrows above / below the value. */
  | 'arrow_up'
  | 'arrow_down'
  /** Straight lines from one value to the next, across bars without one. */
  | 'zigzag';

export interface IndicatorPlot {
  name: string;
  style: PlotStyle;
  values: number[];
  /** Bars the plot is moved to the right. */
  shift: number;
  /** Index into the indicator's colours. */
  color: number;
  /** Per bar, when the colour changes from bar to bar: index into the indicator's colours. */
  barColors?: number[];
  dashed?: boolean;
}

export interface IndicatorResult {
  plots: IndicatorPlot[];
  /** Pairs of plots (by index) with the area between them filled. */
  fills?: [number, number][];
}

export interface IndicatorDef {
  id: string;
  name: string;
  /** Name in the chart's label, followed by the parameters. */
  short: string;
  group: IndicatorGroup;
  /** Drawn over the prices, or in a window of its own below them. */
  window: 'main' | 'separate';
  params: IndicatorParam[];
  colors: { label: string; default: string }[];
  /** Horizontal lines in the indicator's window. */
  levels?: number[];
  /** Fixed scale of the window. */
  range?: { min: number; max: number };
  /** Decimals for the values; left out: those of the symbol's prices. */
  decimals?: number;
  compute(bars: readonly ChartBar[], params: ParamValues, point: number): IndicatorResult;
}

// -- building blocks -------------------------------------------------------------------------

const blank = (n: number): number[] => new Array<number>(n).fill(NaN);

export function appliedPrice(bars: readonly ChartBar[], price: AppliedPrice): number[] {
  switch (price) {
    case 'open':
      return bars.map((b) => b.open);
    case 'high':
      return bars.map((b) => b.high);
    case 'low':
      return bars.map((b) => b.low);
    case 'median':
      return bars.map((b) => (b.high + b.low) / 2);
    case 'typical':
      return bars.map((b) => (b.high + b.low + b.close) / 3);
    case 'weighted':
      return bars.map((b) => (b.high + b.low + 2 * b.close) / 4);
    default:
      return bars.map((b) => b.close);
  }
}

/**
 * Moving average. The input may start with NaN (an average of another indicator); the first value
 * comes with the `period`-th real one.
 */
export function movingAverage(values: readonly number[], period: number, method: MaMethod): number[] {
  const n = values.length;
  const out = blank(n);
  const first = values.findIndex((v) => !Number.isNaN(v));
  if (first < 0 || period < 1) return out;
  const ready = first + period - 1;
  if (method === 'ema') {
    const k = 2 / (period + 1);
    let prev = values[first]!;
    for (let i = first; i < n; i++) {
      if (i > first) prev = values[i]! * k + prev * (1 - k);
      if (i >= ready) out[i] = prev;
    }
    return out;
  }
  if (method === 'lwma') {
    const weight = (period * (period + 1)) / 2;
    for (let i = ready; i < n; i++) {
      let sum = 0;
      for (let j = 0; j < period; j++) sum += values[i - j]! * (period - j);
      out[i] = sum / weight;
    }
    return out;
  }
  let sum = 0;
  for (let i = first; i < n; i++) {
    if (method === 'smma' && i > ready) {
      out[i] = (out[i - 1]! * (period - 1) + values[i]!) / period;
      continue;
    }
    sum += values[i]!;
    if (i > ready) sum -= values[i - period]!;
    if (i >= ready) out[i] = sum / period;
  }
  return out;
}

/** Highest (`sign` 1) or lowest (-1) of the last `period` values, up to and including each bar. */
function extreme(values: readonly number[], period: number, sign: 1 | -1): number[] {
  const n = values.length;
  const out = blank(n);
  const queue: number[] = []; // indexes, best first
  let head = 0;
  for (let i = 0; i < n; i++) {
    while (queue.length > head && (values[queue[queue.length - 1]!]! - values[i]!) * sign <= 0) queue.pop();
    queue.push(i);
    if (queue[head]! <= i - period) head++;
    if (i >= period - 1) out[i] = values[queue[head]!]!;
  }
  return out;
}

const highs = (bars: readonly ChartBar[]) => bars.map((b) => b.high);
const lows = (bars: readonly ChartBar[]) => bars.map((b) => b.low);

const line = (name: string, values: number[], color: number, shift = 0, dashed = false): IndicatorPlot => ({
  name,
  style: 'line',
  values,
  shift,
  color,
  ...(dashed ? { dashed } : {}),
});

const histogram = (name: string, values: number[]): IndicatorPlot => ({ name, style: 'histogram', values, shift: 0, color: 0 });

/** A histogram coloured by whether each value is above (0) or below (1) the one before. */
const risingHistogram = (name: string, values: number[]): IndicatorPlot => {
  let last = 0;
  return {
    ...histogram(name, values),
    barColors: values.map((v, i) => {
      const before = values[i - 1];
      if (before !== undefined && !Number.isNaN(before)) last = v > before ? 0 : v < before ? 1 : last;
      return last;
    }),
  };
};

const num = (p: ParamValues, key: string): number => Number(p[key]);
const method = (p: ParamValues): MaMethod => p.method as MaMethod;
const price = (p: ParamValues): AppliedPrice => p.price as AppliedPrice;

const periodParam = (def: number, key = 'period', label = 'Period', min = 1): IndicatorParam => ({
  key,
  label,
  kind: 'number',
  default: def,
  min,
  max: 1000,
  integer: true,
});
const shiftParam = (def = 0, key = 'shift', label = 'Shift'): IndicatorParam => ({
  key,
  label,
  kind: 'number',
  default: def,
  min: -1000,
  max: 1000,
  integer: true,
});
const methodParam = (def: MaMethod): IndicatorParam => ({ key: 'method', label: 'Method', kind: 'method', default: def });
const priceParam = (def: AppliedPrice): IndicatorParam => ({ key: 'price', label: 'Apply to', kind: 'price', default: def });

const BLUE = '#2F7BEA';
const RED = '#E5393B';
const GREEN = '#1E9E57';
const ORANGE = '#E8850C';
const PURPLE = '#8E5BD6';
const TEAL = '#1797A6';
const GREY = '#8A8F98';
const BROWN = '#9A6233';
const PINK = '#E06AA8';

/** Colours offered for indicators and drawings. */
export const LINE_COLORS: readonly string[] = [RED, ORANGE, GREEN, TEAL, BLUE, PURPLE, PINK, BROWN, GREY];

const RISING_COLORS = [
  { label: 'Rising', default: GREEN },
  { label: 'Falling', default: RED },
];

// -- trend -----------------------------------------------------------------------------------

function parabolicSar(bars: readonly ChartBar[], step: number, maximum: number): number[] {
  const n = bars.length;
  const sar = blank(n);
  if (n < 3) return sar;
  let long = bars[1]!.close >= bars[0]!.close;
  let af = step;
  let ep = long ? Math.max(bars[0]!.high, bars[1]!.high) : Math.min(bars[0]!.low, bars[1]!.low);
  let value = long ? Math.min(bars[0]!.low, bars[1]!.low) : Math.max(bars[0]!.high, bars[1]!.high);
  sar[1] = value;
  for (let i = 2; i < n; i++) {
    const b = bars[i]!;
    value += af * (ep - value);
    // The stop never moves into the range of the two bars before.
    if (long) value = Math.min(value, bars[i - 1]!.low, bars[i - 2]!.low);
    else value = Math.max(value, bars[i - 1]!.high, bars[i - 2]!.high);
    if (long ? b.low < value : b.high > value) {
      long = !long;
      value = ep;
      ep = long ? b.high : b.low;
      af = step;
    } else if (long ? b.high > ep : b.low < ep) {
      ep = long ? b.high : b.low;
      af = Math.min(maximum, af + step);
    }
    sar[i] = value;
  }
  return sar;
}

function zigzag(bars: readonly ChartBar[], depth: number, deviation: number, backstep: number): number[] {
  const n = bars.length;
  const out = blank(n);
  if (n < depth) return out;
  const high = highs(bars);
  const low = lows(bars);
  const highest = extreme(high, depth, 1);
  const lowest = extreme(low, depth, -1);
  const peaks = new Array<boolean>(n).fill(false);
  const bottoms = new Array<boolean>(n).fill(false);

  // Candidates: extremes of the last `depth` bars; a better one within `backstep` bars replaces the last.
  let lastLow = NaN;
  let lastHigh = NaN;
  for (let i = depth - 1; i < n; i++) {
    const lo = lowest[i]!;
    if (lo !== lastLow) {
      lastLow = lo;
      if (low[i]! - lo <= deviation) {
        for (let k = 1; k <= backstep && i - k >= 0; k++) if (bottoms[i - k] && low[i - k]! > lo) bottoms[i - k] = false;
        if (low[i] === lo) bottoms[i] = true;
      }
    }
    const hi = highest[i]!;
    if (hi !== lastHigh) {
      lastHigh = hi;
      if (hi - high[i]! <= deviation) {
        for (let k = 1; k <= backstep && i - k >= 0; k++) if (peaks[i - k] && high[i - k]! < hi) peaks[i - k] = false;
        if (high[i] === hi) peaks[i] = true;
      }
    }
  }

  // Then peaks and bottoms in turn, moving the last one while the swing goes on.
  let looking: 'any' | 'peak' | 'bottom' = 'any';
  let at = -1;
  const mark = (i: number, value: number, next: 'peak' | 'bottom') => {
    out[i] = value;
    at = i;
    looking = next;
  };
  for (let i = depth - 1; i < n; i++) {
    const peak = peaks[i]!;
    const bottom = bottoms[i]!;
    if (looking === 'any') {
      if (peak) mark(i, high[i]!, 'bottom');
      else if (bottom) mark(i, low[i]!, 'peak');
    } else if (peak !== bottom) {
      const wanted = looking === 'peak' ? peak : bottom;
      if (wanted) {
        if (peak) mark(i, high[i]!, 'bottom');
        else mark(i, low[i]!, 'peak');
      } else if (looking === 'peak' ? low[i]! < low[at]! : high[i]! > high[at]!) {
        out[at] = NaN;
        mark(i, peak ? high[i]! : low[i]!, looking);
      }
    }
  }
  return out;
}

function adx(bars: readonly ChartBar[], period: number): { adx: number[]; plus: number[]; minus: number[] } {
  const n = bars.length;
  const out = { adx: blank(n), plus: blank(n), minus: blank(n) };
  const k = 2 / (period + 1);
  let p = 0;
  let m = 0;
  let a = 0;
  for (let i = 1; i < n; i++) {
    const b = bars[i]!;
    const prev = bars[i - 1]!;
    const up = Math.max(0, b.high - prev.high);
    const down = Math.max(0, prev.low - b.low);
    const tr = Math.max(b.high - b.low, Math.abs(b.high - prev.close), Math.abs(b.low - prev.close));
    p += k * ((tr > 0 && up > down ? (100 * up) / tr : 0) - p);
    m += k * ((tr > 0 && down > up ? (100 * down) / tr : 0) - m);
    a += k * ((p + m > 0 ? (100 * Math.abs(p - m)) / (p + m) : 0) - a);
    if (i >= period) {
      out.plus[i] = p;
      out.minus[i] = m;
    }
    if (i >= 2 * period - 1) out.adx[i] = a;
  }
  return out;
}

function standardDeviation(values: readonly number[], averages: readonly number[], period: number): number[] {
  return averages.map((avg, i) => {
    if (Number.isNaN(avg)) return NaN;
    let sum = 0;
    for (let j = 0; j < period; j++) sum += (values[i - j]! - avg) ** 2;
    return Math.sqrt(sum / period);
  });
}

const middle = (a: readonly number[], b: readonly number[]) => a.map((v, i) => (v + b[i]!) / 2);

const TREND: IndicatorDef[] = [
  {
    id: 'adx',
    name: 'Average Directional Movement Index',
    short: 'ADX',
    group: 'trend',
    window: 'separate',
    params: [periodParam(14)],
    colors: [
      { label: 'ADX', default: TEAL },
      { label: '+DI', default: GREEN },
      { label: '−DI', default: RED },
    ],
    decimals: 2,
    compute(bars, p) {
      const r = adx(bars, num(p, 'period'));
      return { plots: [line('ADX', r.adx, 0), line('+DI', r.plus, 1, 0, true), line('−DI', r.minus, 2, 0, true)] };
    },
  },
  {
    id: 'bands',
    name: 'Bollinger Bands',
    short: 'Bands',
    group: 'trend',
    window: 'main',
    params: [
      periodParam(20, 'period', 'Period', 2),
      { key: 'deviations', label: 'Deviations', kind: 'number', default: 2, min: 0.1, max: 100, integer: false },
      shiftParam(),
      priceParam('close'),
    ],
    colors: [{ label: 'Bands', default: TEAL }],
    compute(bars, p) {
      const values = appliedPrice(bars, price(p));
      const mid = movingAverage(values, num(p, 'period'), 'sma');
      const dev = standardDeviation(values, mid, num(p, 'period'));
      const band = (sign: number) => mid.map((m, i) => m + sign * num(p, 'deviations') * dev[i]!);
      const s = num(p, 'shift');
      return { plots: [line('Middle', mid, 0, s), line('Upper', band(1), 0, s), line('Lower', band(-1), 0, s)] };
    },
  },
  {
    id: 'envelopes',
    name: 'Envelopes',
    short: 'Env',
    group: 'trend',
    window: 'main',
    params: [
      periodParam(14),
      { key: 'deviation', label: 'Deviation, %', kind: 'number', default: 0.1, min: 0.001, max: 100, integer: false },
      shiftParam(),
      methodParam('sma'),
      priceParam('close'),
    ],
    colors: [
      { label: 'Upper', default: BLUE },
      { label: 'Lower', default: RED },
    ],
    compute(bars, p) {
      const ma = movingAverage(appliedPrice(bars, price(p)), num(p, 'period'), method(p));
      const d = num(p, 'deviation') / 100;
      const s = num(p, 'shift');
      return { plots: [line('Upper', ma.map((v) => v * (1 + d)), 0, s), line('Lower', ma.map((v) => v * (1 - d)), 1, s)] };
    },
  },
  {
    id: 'ichimoku',
    name: 'Ichimoku Kinko Hyo',
    short: 'Ichimoku',
    group: 'trend',
    window: 'main',
    params: [periodParam(9, 'tenkan', 'Tenkan-sen'), periodParam(26, 'kijun', 'Kijun-sen'), periodParam(52, 'senkou', 'Senkou Span B')],
    colors: [
      { label: 'Tenkan-sen', default: RED },
      { label: 'Kijun-sen', default: BLUE },
      { label: 'Senkou Span A', default: ORANGE },
      { label: 'Senkou Span B', default: PURPLE },
      { label: 'Chikou Span', default: GREEN },
    ],
    compute(bars, p) {
      const hi = highs(bars);
      const lo = lows(bars);
      const mid = (period: number) => middle(extreme(hi, period, 1), extreme(lo, period, -1));
      const tenkan = mid(num(p, 'tenkan'));
      const kijun = mid(num(p, 'kijun'));
      const shift = num(p, 'kijun');
      return {
        plots: [
          line('Tenkan-sen', tenkan, 0),
          line('Kijun-sen', kijun, 1),
          line('Senkou Span A', middle(tenkan, kijun), 2, shift),
          line('Senkou Span B', mid(num(p, 'senkou')), 3, shift),
          line('Chikou Span', appliedPrice(bars, 'close'), 4, -shift),
        ],
        fills: [[2, 3]],
      };
    },
  },
  {
    id: 'ma',
    name: 'Moving Average',
    short: 'MA',
    group: 'trend',
    window: 'main',
    params: [periodParam(14), shiftParam(), methodParam('sma'), priceParam('close')],
    colors: [{ label: 'Line', default: RED }],
    compute: (bars, p) => ({
      plots: [line('MA', movingAverage(appliedPrice(bars, price(p)), num(p, 'period'), method(p)), 0, num(p, 'shift'))],
    }),
  },
  {
    id: 'sar',
    name: 'Parabolic SAR',
    short: 'SAR',
    group: 'trend',
    window: 'main',
    params: [
      { key: 'step', label: 'Step', kind: 'number', default: 0.02, min: 0.001, max: 1, integer: false },
      { key: 'maximum', label: 'Maximum', kind: 'number', default: 0.2, min: 0.001, max: 10, integer: false },
    ],
    colors: [{ label: 'Dots', default: GREEN }],
    compute: (bars, p) => ({
      plots: [{ name: 'SAR', style: 'dots', values: parabolicSar(bars, num(p, 'step'), num(p, 'maximum')), shift: 0, color: 0 }],
    }),
  },
  {
    id: 'stddev',
    name: 'Standard Deviation',
    short: 'StdDev',
    group: 'trend',
    window: 'separate',
    params: [periodParam(20, 'period', 'Period', 2), shiftParam(), methodParam('sma'), priceParam('close')],
    colors: [{ label: 'Line', default: BLUE }],
    compute(bars, p) {
      const values = appliedPrice(bars, price(p));
      const ma = movingAverage(values, num(p, 'period'), method(p));
      return { plots: [line('StdDev', standardDeviation(values, ma, num(p, 'period')), 0, num(p, 'shift'))] };
    },
  },
  {
    id: 'zigzag',
    name: 'ZigZag',
    short: 'ZigZag',
    group: 'trend',
    window: 'main',
    params: [
      periodParam(12, 'depth', 'Depth', 2),
      { key: 'deviation', label: 'Deviation, points', kind: 'number', default: 5, min: 0, max: 100_000, integer: true },
      { key: 'backstep', label: 'Backstep', kind: 'number', default: 3, min: 0, max: 1000, integer: true },
    ],
    colors: [{ label: 'Line', default: RED }],
    compute: (bars, p, point) => ({
      plots: [
        {
          name: 'ZigZag',
          style: 'zigzag',
          values: zigzag(bars, num(p, 'depth'), num(p, 'deviation') * point, num(p, 'backstep')),
          shift: 0,
          color: 0,
        },
      ],
    }),
  },
];

// -- oscillators -----------------------------------------------------------------------------

function rsi(values: readonly number[], period: number): number[] {
  const out = blank(values.length);
  let gain = 0;
  let loss = 0;
  for (let i = 1; i < values.length; i++) {
    const diff = values[i]! - values[i - 1]!;
    const up = Math.max(0, diff);
    const down = Math.max(0, -diff);
    if (i <= period) {
      gain += up / period;
      loss += down / period;
    } else {
      gain = (gain * (period - 1) + up) / period;
      loss = (loss * (period - 1) + down) / period;
    }
    if (i >= period) out[i] = loss > 0 ? 100 - 100 / (1 + gain / loss) : gain > 0 ? 100 : 50;
  }
  return out;
}

function trueRange(bars: readonly ChartBar[]): number[] {
  return bars.map((b, i) => (i === 0 ? NaN : Math.max(b.high, bars[i - 1]!.close) - Math.min(b.low, bars[i - 1]!.close)));
}

function macd(bars: readonly ChartBar[], p: ParamValues): { main: number[]; signal: number[] } {
  const values = appliedPrice(bars, price(p));
  const slow = movingAverage(values, num(p, 'slow'), 'ema');
  const main = movingAverage(values, num(p, 'fast'), 'ema').map((v, i) => v - slow[i]!);
  return { main, signal: movingAverage(main, num(p, 'signal'), 'sma') };
}

const macdParams = [
  periodParam(12, 'fast', 'Fast EMA'),
  periodParam(26, 'slow', 'Slow EMA'),
  periodParam(9, 'signal', 'MACD SMA'),
  priceParam('close'),
];

/** Sum of the last `count` values. */
const rollingSum = (values: readonly number[], count: number) => movingAverage(values, count, 'sma').map((v) => v * count);

const OSCILLATORS: IndicatorDef[] = [
  {
    id: 'atr',
    name: 'Average True Range',
    short: 'ATR',
    group: 'oscillator',
    window: 'separate',
    params: [periodParam(14)],
    colors: [{ label: 'Line', default: BLUE }],
    compute: (bars, p) => ({ plots: [line('ATR', movingAverage(trueRange(bars), num(p, 'period'), 'sma'), 0)] }),
  },
  {
    id: 'bears',
    name: 'Bears Power',
    short: 'Bears',
    group: 'oscillator',
    window: 'separate',
    params: [periodParam(13)],
    colors: [{ label: 'Histogram', default: GREY }],
    compute(bars, p) {
      const ma = movingAverage(appliedPrice(bars, 'close'), num(p, 'period'), 'ema');
      return { plots: [histogram('Bears', bars.map((b, i) => b.low - ma[i]!))] };
    },
  },
  {
    id: 'bulls',
    name: 'Bulls Power',
    short: 'Bulls',
    group: 'oscillator',
    window: 'separate',
    params: [periodParam(13)],
    colors: [{ label: 'Histogram', default: GREY }],
    compute(bars, p) {
      const ma = movingAverage(appliedPrice(bars, 'close'), num(p, 'period'), 'ema');
      return { plots: [histogram('Bulls', bars.map((b, i) => b.high - ma[i]!))] };
    },
  },
  {
    id: 'cci',
    name: 'Commodity Channel Index',
    short: 'CCI',
    group: 'oscillator',
    window: 'separate',
    params: [periodParam(14, 'period', 'Period', 2), priceParam('typical')],
    colors: [{ label: 'Line', default: TEAL }],
    levels: [-100, 100],
    decimals: 2,
    compute(bars, p) {
      const period = num(p, 'period');
      const values = appliedPrice(bars, price(p));
      const out = movingAverage(values, period, 'sma').map((avg, i) => {
        if (Number.isNaN(avg)) return NaN;
        let dev = 0;
        for (let j = 0; j < period; j++) dev += Math.abs(values[i - j]! - avg);
        dev *= 0.015 / period;
        return dev > 1e-12 ? (values[i]! - avg) / dev : 0;
      });
      return { plots: [line('CCI', out, 0)] };
    },
  },
  {
    id: 'demarker',
    name: 'DeMarker',
    short: 'DeM',
    group: 'oscillator',
    window: 'separate',
    params: [periodParam(14)],
    colors: [{ label: 'Line', default: BLUE }],
    levels: [0.3, 0.7],
    range: { min: 0, max: 1 },
    decimals: 3,
    compute(bars, p) {
      const average = (f: (b: ChartBar, prev: ChartBar) => number) =>
        movingAverage(
          bars.map((b, i) => (i ? Math.max(0, f(b, bars[i - 1]!)) : NaN)),
          num(p, 'period'),
          'sma',
        );
      const up = average((b, prev) => b.high - prev.high);
      const down = average((b, prev) => prev.low - b.low);
      return { plots: [line('DeM', up.map((u, i) => (Number.isNaN(u) ? NaN : u + down[i]! > 1e-12 ? u / (u + down[i]!) : 0)), 0)] };
    },
  },
  {
    id: 'force',
    name: 'Force Index',
    short: 'Force',
    group: 'oscillator',
    window: 'separate',
    params: [periodParam(13), methodParam('sma'), priceParam('close')],
    colors: [{ label: 'Line', default: BLUE }],
    compute(bars, p) {
      const ma = movingAverage(appliedPrice(bars, price(p)), num(p, 'period'), method(p));
      return { plots: [line('Force', ma.map((v, i) => (i ? bars[i]!.tick_volume * (v - ma[i - 1]!) : NaN)), 0)] };
    },
  },
  {
    id: 'macd',
    name: 'MACD',
    short: 'MACD',
    group: 'oscillator',
    window: 'separate',
    params: macdParams,
    colors: [
      { label: 'Main', default: GREY },
      { label: 'Signal', default: RED },
    ],
    compute(bars, p) {
      const r = macd(bars, p);
      return { plots: [histogram('Main', r.main), line('Signal', r.signal, 1)] };
    },
  },
  {
    id: 'momentum',
    name: 'Momentum',
    short: 'Momentum',
    group: 'oscillator',
    window: 'separate',
    params: [periodParam(14), priceParam('close')],
    colors: [{ label: 'Line', default: BLUE }],
    levels: [100],
    decimals: 2,
    compute(bars, p) {
      const values = appliedPrice(bars, price(p));
      const period = num(p, 'period');
      return { plots: [line('Momentum', values.map((v, i) => (i >= period ? (v * 100) / values[i - period]! : NaN)), 0)] };
    },
  },
  {
    id: 'osma',
    name: 'Moving Average of Oscillator',
    short: 'OsMA',
    group: 'oscillator',
    window: 'separate',
    params: macdParams,
    colors: [{ label: 'Histogram', default: GREY }],
    compute(bars, p) {
      const r = macd(bars, p);
      return { plots: [histogram('OsMA', r.main.map((v, i) => v - r.signal[i]!))] };
    },
  },
  {
    id: 'rsi',
    name: 'Relative Strength Index',
    short: 'RSI',
    group: 'oscillator',
    window: 'separate',
    params: [periodParam(14), priceParam('close')],
    colors: [{ label: 'Line', default: BLUE }],
    levels: [30, 70],
    range: { min: 0, max: 100 },
    decimals: 2,
    compute: (bars, p) => ({ plots: [line('RSI', rsi(appliedPrice(bars, price(p)), num(p, 'period')), 0)] }),
  },
  {
    id: 'rvi',
    name: 'Relative Vigor Index',
    short: 'RVI',
    group: 'oscillator',
    window: 'separate',
    params: [periodParam(10)],
    colors: [
      { label: 'RVI', default: GREEN },
      { label: 'Signal', default: RED },
    ],
    decimals: 3,
    compute(bars, p) {
      const total = (f: (b: ChartBar) => number) =>
        rollingSum(
          bars.map((b, i) => (i >= 3 ? f(b) + 2 * f(bars[i - 1]!) + 2 * f(bars[i - 2]!) + f(bars[i - 3]!) : NaN)),
          num(p, 'period'),
        );
      const up = total((b) => b.close - b.open);
      const whole = total((b) => b.high - b.low);
      const main = up.map((u, i) => (Number.isNaN(u) ? NaN : Math.abs(whole[i]!) > 1e-12 ? u / whole[i]! : u));
      const signal = main.map((v, i) => (i >= 3 ? (v + 2 * main[i - 1]! + 2 * main[i - 2]! + main[i - 3]!) / 6 : NaN));
      return { plots: [line('RVI', main, 0), line('Signal', signal, 1)] };
    },
  },
  {
    id: 'stochastic',
    name: 'Stochastic Oscillator',
    short: 'Stoch',
    group: 'oscillator',
    window: 'separate',
    params: [periodParam(5, 'k', '%K period'), periodParam(3, 'd', '%D period'), periodParam(3, 'slowing', 'Slowing'), methodParam('sma')],
    colors: [
      { label: 'Main', default: TEAL },
      { label: 'Signal', default: RED },
    ],
    levels: [20, 80],
    range: { min: 0, max: 100 },
    decimals: 2,
    compute(bars, p) {
      const hi = extreme(highs(bars), num(p, 'k'), 1);
      const lo = extreme(lows(bars), num(p, 'k'), -1);
      const part = rollingSum(bars.map((b, i) => b.close - lo[i]!), num(p, 'slowing'));
      const whole = rollingSum(hi.map((h, i) => h - lo[i]!), num(p, 'slowing'));
      const main = part.map((v, i) =>
        Number.isNaN(v) ? NaN : whole[i]! > 1e-12 ? Math.min(100, Math.max(0, (100 * v) / whole[i]!)) : 100,
      );
      return { plots: [line('Main', main, 0), line('Signal', movingAverage(main, num(p, 'd'), method(p)), 1, 0, true)] };
    },
  },
  {
    id: 'wpr',
    name: "Williams' Percent Range",
    short: '%R',
    group: 'oscillator',
    window: 'separate',
    params: [periodParam(14)],
    colors: [{ label: 'Line', default: BLUE }],
    levels: [-80, -20],
    range: { min: -100, max: 0 },
    decimals: 2,
    compute(bars, p) {
      const hi = extreme(highs(bars), num(p, 'period'), 1);
      const lo = extreme(lows(bars), num(p, 'period'), -1);
      const out = bars.map((b, i) => {
        if (Number.isNaN(hi[i]!)) return NaN;
        return hi[i]! > lo[i]! ? (-100 * (hi[i]! - b.close)) / (hi[i]! - lo[i]!) : 0;
      });
      return { plots: [line('%R', out, 0)] };
    },
  },
];

// -- volumes ---------------------------------------------------------------------------------

const VOLUMES: IndicatorDef[] = [
  {
    id: 'ad',
    name: 'Accumulation/Distribution',
    short: 'A/D',
    group: 'volume',
    window: 'separate',
    params: [],
    colors: [{ label: 'Line', default: GREEN }],
    decimals: 0,
    compute(bars) {
      let sum = 0;
      const out = bars.map((b) => {
        if (b.high > b.low) sum += ((2 * b.close - b.low - b.high) / (b.high - b.low)) * b.tick_volume;
        return sum;
      });
      return { plots: [line('A/D', out, 0)] };
    },
  },
  {
    id: 'mfi',
    name: 'Money Flow Index',
    short: 'MFI',
    group: 'volume',
    window: 'separate',
    params: [periodParam(14)],
    colors: [{ label: 'Line', default: BLUE }],
    levels: [20, 80],
    range: { min: 0, max: 100 },
    decimals: 2,
    compute(bars, p) {
      const tp = appliedPrice(bars, 'typical');
      const flow = (sign: 1 | -1) =>
        movingAverage(
          tp.map((v, i) => (i ? ((v - tp[i - 1]!) * sign > 0 ? v * bars[i]!.tick_volume : 0) : NaN)),
          num(p, 'period'),
          'sma',
        );
      const down = flow(-1);
      const out = flow(1).map((v, i) => (Number.isNaN(v) ? NaN : down[i]! > 1e-9 ? 100 - 100 / (1 + v / down[i]!) : 100));
      return { plots: [line('MFI', out, 0)] };
    },
  },
  {
    id: 'obv',
    name: 'On Balance Volume',
    short: 'OBV',
    group: 'volume',
    window: 'separate',
    params: [priceParam('close')],
    colors: [{ label: 'Line', default: BLUE }],
    decimals: 0,
    compute(bars, p) {
      const values = appliedPrice(bars, price(p));
      let sum = 0;
      const out = values.map((v, i) => {
        sum += (i ? Math.sign(v - values[i - 1]!) : 1) * bars[i]!.tick_volume;
        return sum;
      });
      return { plots: [line('OBV', out, 0)] };
    },
  },
  {
    id: 'volumes',
    name: 'Volumes',
    short: 'Volumes',
    group: 'volume',
    window: 'separate',
    params: [],
    colors: RISING_COLORS,
    decimals: 0,
    compute: (bars) => ({ plots: [risingHistogram('Volumes', bars.map((b) => b.tick_volume))] }),
  },
];

// -- Bill Williams ---------------------------------------------------------------------------

function awesome(bars: readonly ChartBar[]): number[] {
  const median = appliedPrice(bars, 'median');
  const slow = movingAverage(median, 34, 'sma');
  return movingAverage(median, 5, 'sma').map((v, i) => v - slow[i]!);
}

const alligatorParams = [
  periodParam(13, 'jaw', "Jaw's period"),
  shiftParam(8, 'jawShift', "Jaw's shift"),
  periodParam(8, 'teeth', "Teeth's period"),
  shiftParam(5, 'teethShift', "Teeth's shift"),
  periodParam(5, 'lips', "Lips' period"),
  shiftParam(3, 'lipsShift', "Lips' shift"),
  methodParam('smma'),
  priceParam('median'),
];

const WILLIAMS: IndicatorDef[] = [
  {
    id: 'ac',
    name: 'Accelerator Oscillator',
    short: 'AC',
    group: 'williams',
    window: 'separate',
    params: [],
    colors: RISING_COLORS,
    compute(bars) {
      const ao = awesome(bars);
      const avg = movingAverage(ao, 5, 'sma');
      return { plots: [risingHistogram('AC', ao.map((v, i) => v - avg[i]!))] };
    },
  },
  {
    id: 'alligator',
    name: 'Alligator',
    short: 'Alligator',
    group: 'williams',
    window: 'main',
    params: alligatorParams,
    colors: [
      { label: 'Jaw', default: BLUE },
      { label: 'Teeth', default: RED },
      { label: 'Lips', default: GREEN },
    ],
    compute(bars, p) {
      const values = appliedPrice(bars, price(p));
      const plot = (name: string, key: string, color: number) =>
        line(name, movingAverage(values, num(p, key), method(p)), color, num(p, `${key}Shift`));
      return { plots: [plot('Jaw', 'jaw', 0), plot('Teeth', 'teeth', 1), plot('Lips', 'lips', 2)] };
    },
  },
  {
    id: 'ao',
    name: 'Awesome Oscillator',
    short: 'AO',
    group: 'williams',
    window: 'separate',
    params: [],
    colors: RISING_COLORS,
    compute: (bars) => ({ plots: [risingHistogram('AO', awesome(bars))] }),
  },
  {
    id: 'fractals',
    name: 'Fractals',
    short: 'Fractals',
    group: 'williams',
    window: 'main',
    params: [],
    colors: [{ label: 'Arrows', default: GREY }],
    compute(bars) {
      const up = blank(bars.length);
      const down = blank(bars.length);
      for (let i = 2; i < bars.length - 2; i++) {
        const [a, b, m, d, e] = [bars[i - 2]!, bars[i - 1]!, bars[i]!, bars[i + 1]!, bars[i + 2]!];
        if (m.high > d.high && m.high > e.high && m.high >= b.high && m.high >= a.high) up[i] = m.high;
        if (m.low < d.low && m.low < e.low && m.low <= b.low && m.low <= a.low) down[i] = m.low;
      }
      return {
        plots: [
          { name: 'Up', style: 'arrow_up', values: up, shift: 0, color: 0 },
          { name: 'Down', style: 'arrow_down', values: down, shift: 0, color: 0 },
        ],
      };
    },
  },
  {
    id: 'gator',
    name: 'Gator Oscillator',
    short: 'Gator',
    group: 'williams',
    window: 'separate',
    params: alligatorParams,
    colors: [
      { label: 'Growing', default: GREEN },
      { label: 'Shrinking', default: RED },
    ],
    compute(bars, p) {
      const values = appliedPrice(bars, price(p));
      const moved = (key: string) => {
        const ma = movingAverage(values, num(p, key), method(p));
        return bars.map((_, i) => ma[i - num(p, `${key}Shift`)] ?? NaN);
      };
      const teeth = moved('teeth');
      const distance = (key: string) => moved(key).map((v, i) => Math.abs(v - teeth[i]!));
      const lower = risingHistogram('Lower', distance('lips'));
      return { plots: [risingHistogram('Upper', distance('jaw')), { ...lower, values: lower.values.map((v) => -v) }] };
    },
  },
  {
    id: 'bwmfi',
    name: 'Market Facilitation Index',
    short: 'BW MFI',
    group: 'williams',
    window: 'separate',
    params: [],
    colors: [
      { label: 'Green: index up, volume up', default: GREEN },
      { label: 'Fade: index down, volume down', default: BROWN },
      { label: 'Fake: index up, volume down', default: BLUE },
      { label: 'Squat: index down, volume up', default: PINK },
    ],
    decimals: 2,
    compute(bars, _, point) {
      const values = bars.map((b) => (b.tick_volume > 0 && point > 0 ? (b.high - b.low) / point / b.tick_volume : 0));
      let up = true;
      let busier = true;
      const barColors = values.map((v, i) => {
        if (i) {
          if (v !== values[i - 1]) up = v > values[i - 1]!;
          if (bars[i]!.tick_volume !== bars[i - 1]!.tick_volume) busier = bars[i]!.tick_volume > bars[i - 1]!.tick_volume;
        }
        return up ? (busier ? 0 : 2) : busier ? 3 : 1;
      });
      return { plots: [{ ...histogram('BW MFI', values), barColors }] };
    },
  },
];

export const INDICATORS: readonly IndicatorDef[] = [...TREND, ...OSCILLATORS, ...VOLUMES, ...WILLIAMS];

/** Most indicators on the chart at once, as in MT5's mobile apps. */
export const MAX_INDICATORS = 32;

export function indicatorDef(id: string): IndicatorDef | undefined {
  return INDICATORS.find((d) => d.id === id);
}

// -- indicators on the chart -----------------------------------------------------------------

/** One indicator the trader has put on the chart. */
export interface IndicatorInstance {
  /** Identifies it among the others; two of the same kind can be on the chart. */
  uid: string;
  type: string;
  params: ParamValues;
  colors: string[];
  hidden?: boolean;
}

export function newIndicator(type: string, uid: string): IndicatorInstance {
  const def = indicatorDef(type);
  if (!def) throw new Error(`Unknown indicator: ${type}`);
  return { uid, type, params: Object.fromEntries(def.params.map((p) => [p.key, p.default])), colors: def.colors.map((c) => c.default) };
}

/** A parameter value as stored or typed, or null when it is not a valid one. */
export function checkParam(param: IndicatorParam, value: unknown): number | string | null {
  if (param.kind !== 'number') {
    const labels = param.kind === 'method' ? MA_METHOD_LABELS : APPLIED_PRICE_LABELS;
    return typeof value === 'string' && Object.hasOwn(labels, value) ? value : null;
  }
  if (typeof value !== 'number' || !Number.isFinite(value) || value < param.min || value > param.max) return null;
  return param.integer && !Number.isInteger(value) ? null : value;
}

const COLOR = /^#[0-9A-Fa-f]{6}$/;

export function isColor(value: unknown): value is string {
  return typeof value === 'string' && COLOR.test(value);
}

/** Indicators as stored: unknown kinds are dropped, bad parameters and colours go back to their defaults. */
export function sanitizeIndicators(raw: unknown): IndicatorInstance[] {
  if (!Array.isArray(raw)) return [];
  const out: IndicatorInstance[] = [];
  const seen = new Set<string>();
  for (const item of raw as (Partial<IndicatorInstance> | null)[]) {
    const def = item && typeof item === 'object' && typeof item.type === 'string' ? indicatorDef(item.type) : undefined;
    if (!item || !def || typeof item.uid !== 'string' || seen.has(item.uid) || out.length >= MAX_INDICATORS) continue;
    seen.add(item.uid);
    const params = (item.params && typeof item.params === 'object' ? item.params : {}) as ParamValues;
    const colors: unknown[] = Array.isArray(item.colors) ? item.colors : [];
    out.push({
      uid: item.uid,
      type: def.id,
      params: Object.fromEntries(def.params.map((p) => [p.key, checkParam(p, params[p.key]) ?? p.default])),
      colors: def.colors.map((c, i) => {
        const stored = colors[i];
        return isColor(stored) ? stored : c.default;
      }),
      ...(item.hidden === true ? { hidden: true } : {}),
    });
  }
  return out;
}

/** "MACD(12,26,9)": the short name with its numbers. */
export function indicatorLabel(instance: IndicatorInstance): string {
  const def = indicatorDef(instance.type);
  if (!def) return instance.type;
  const numbers = def.params
    .filter((p) => p.kind === 'number' && !p.key.toLowerCase().includes('shift'))
    .map((p) => instance.params[p.key]);
  return numbers.length ? `${def.short}(${numbers.join(',')})` : def.short;
}

/** Lowest and highest value of the plots between two bars, for the window's scale; null when there is none. */
export function plotRange(plots: readonly IndicatorPlot[], start: number, end: number): { min: number; max: number } | null {
  let min = Infinity;
  let max = -Infinity;
  for (const plot of plots) {
    for (let i = Math.max(0, start - plot.shift); i < Math.min(plot.values.length, end - plot.shift); i++) {
      const v = plot.values[i]!;
      if (Number.isNaN(v)) continue;
      if (v < min) min = v;
      if (v > max) max = v;
    }
    if (plot.style === 'histogram' && min <= max) {
      min = Math.min(min, 0);
      max = Math.max(max, 0);
    }
  }
  return min <= max ? { min, max } : null;
}

/** Bars redrawn as Heikin Ashi candles: averaged, so trends stand out; the prices are not traded ones. */
export function heikinAshi(bars: readonly ChartBar[]): ChartBar[] {
  const out: ChartBar[] = [];
  for (const b of bars) {
    const prev = out[out.length - 1];
    const close = (b.open + b.high + b.low + b.close) / 4;
    const open = prev ? (prev.open + prev.close) / 2 : (b.open + b.close) / 2;
    out.push({ ...b, open, close, high: Math.max(b.high, open, close), low: Math.min(b.low, open, close) });
  }
  return out;
}
