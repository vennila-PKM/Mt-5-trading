import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { closeTo, eq } from './assert.ts';
import {
  checkParam,
  heikinAshi,
  indicatorDef,
  indicatorLabel,
  INDICATORS,
  movingAverage,
  newIndicator,
  plotRange,
  sanitizeIndicators,
  type ChartBar,
} from '../src/index.ts';

const bar = (i: number, o: number, h: number, l: number, c: number, v = 10): ChartBar => ({
  time: i * 60,
  open: o,
  high: h,
  low: l,
  close: c,
  tick_volume: v,
});
const flat = (closes: number[], v = 10) => closes.map((c, i) => bar(i, c, c + 1, c - 1, c, v));
/** A repeatable price path that goes up and down. */
const wave = (n: number): ChartBar[] =>
  Array.from({ length: n }, (_, i) => {
    const mid = 100 + 10 * Math.sin(i / 7) + 3 * Math.sin(i / 2.3);
    const close = mid + Math.sin(i * 1.7);
    return bar(
      i,
      mid,
      Math.max(mid, close) + 0.5 + Math.abs(Math.sin(i)),
      Math.min(mid, close) - 0.5 - Math.abs(Math.cos(i)),
      close,
      50 + ((i * 37) % 60),
    );
  });
const run = (type: string, bars: ChartBar[], params: Record<string, number | string> = {}) =>
  indicatorDef(type)!.compute(bars, { ...newIndicator(type, 'x').params, ...params }, 0.01).plots;
const N = NaN;

describe('movingAverage', () => {
  const v = [1, 2, 3, 4, 5, 6];
  it('simple', () => eq(movingAverage(v, 3, 'sma'), [N, N, 2, 3, 4, 5]));
  it('exponential, seeded with the first price', () => eq(movingAverage(v, 3, 'ema'), [N, N, 2.25, 3.125, 4.0625, 5.03125]));
  it('smoothed, seeded with a simple average', () => {
    const r = movingAverage(v, 3, 'smma');
    eq(r[2], 2);
    closeTo(r[3]!, 8 / 3, 9);
    closeTo(r[4]!, ((8 / 3) * 2 + 5) / 3, 9);
  });
  it('linear weighted', () => closeTo(movingAverage(v, 3, 'lwma')[2]!, (1 * 1 + 2 * 2 + 3 * 3) / 6, 9));
  it('starts after leading gaps', () => eq(movingAverage([N, N, 2, 4, 6], 2, 'sma'), [N, N, N, 3, 5]));
  it('has no values with too few bars', () => eq(movingAverage([1, 2], 3, 'sma'), [N, N]));
});

describe('every indicator', () => {
  const bars = wave(200);
  for (const def of INDICATORS) {
    it(`${def.id}: one usable value per bar, inside its fixed scale, and never changed by later bars`, () => {
      const plots = run(def.id, bars);
      assert.ok(plots.length > 0);
      for (const p of plots) {
        eq(p.values.length, bars.length);
        assert.ok(p.color < def.colors.length);
        assert.ok(p.values.some(Number.isFinite), `${p.name} has no values`);
        for (const v of p.values) {
          if (Number.isNaN(v)) continue;
          assert.ok(Number.isFinite(v), `${p.name} is infinite`);
          if (def.range) assert.ok(v >= def.range.min - 1e-9 && v <= def.range.max + 1e-9, `${v} is off the scale`);
        }
        for (const c of p.barColors ?? []) assert.ok(c < def.colors.length);
      }
      if (def.id === 'fractals' || def.id === 'zigzag') return; // these need later bars by design
      run(def.id, bars.slice(0, 150)).forEach((p, k) =>
        p.values.forEach((v, i) => {
          const full = plots[k]!.values[i]!;
          if (Number.isNaN(v)) assert.ok(Number.isNaN(full));
          else closeTo(v, full, 6);
        }),
      );
    });
    it(`${def.id}: copes with no bars, one bar, and prices that stand still`, () => {
      for (const b of [[], flat([5]), flat(new Array<number>(80).fill(5), 0)]) {
        for (const p of run(def.id, b)) {
          eq(p.values.length, b.length);
          for (const v of p.values) assert.ok(Number.isNaN(v) || Number.isFinite(v));
        }
      }
    });
  }
});

describe('known values', () => {
  it('RSI uses Wilder smoothing', () => {
    const { values } = run('rsi', flat([10, 11, 10, 12, 11]), { period: 2 })[0]!;
    eq(values.slice(0, 2), [N, N]);
    closeTo(values[2]!, 50, 6);
    closeTo(values[3]!, 100 - 100 / (1 + 1.25 / 0.25), 6);
    closeTo(values[4]!, 50, 6);
  });
  it('RSI is 100 in a pure rise and 0 in a pure fall', () => {
    eq(run('rsi', flat([1, 2, 3, 4]), { period: 2 })[0]!.values[3], 100);
    eq(run('rsi', flat([4, 3, 2, 1]), { period: 2 })[0]!.values[3], 0);
  });
  it('ATR is a simple average of true ranges, gaps included', () => {
    const bars = [bar(0, 10, 11, 9, 10), bar(1, 14, 15, 13, 14), bar(2, 14, 15, 13, 14)];
    eq(run('atr', bars, { period: 2 })[0]!.values, [N, N, (5 + 2) / 2]);
  });
  it('MACD is the difference of two EMAs, with a simple signal line; OsMA is what lies between', () => {
    const closes = wave(60).map((b) => b.close);
    const [main, signal] = run('macd', wave(60));
    closeTo(main!.values[50]!, movingAverage(closes, 12, 'ema')[50]! - movingAverage(closes, 26, 'ema')[50]!, 9);
    closeTo(signal!.values[50]!, main!.values.slice(42, 51).reduce((a, b) => a + b, 0) / 9, 9);
    closeTo(run('osma', wave(60))[0]!.values[50]!, main!.values[50]! - signal!.values[50]!, 9);
  });
  it('Bollinger bands lie the given deviations from the average', () => {
    const [mid, upper, lower] = run('bands', flat([1, 2, 3, 4]), { period: 4 });
    eq(mid!.values[3], 2.5);
    closeTo(upper!.values[3]!, 2.5 + 2 * Math.sqrt(1.25), 9);
    closeTo(lower!.values[3]!, 2.5 - 2 * Math.sqrt(1.25), 9);
  });
  it('stochastic and %R place the close in the range', () => {
    const bars = [bar(0, 5, 10, 0, 5), bar(1, 5, 10, 0, 7.5)];
    eq(run('stochastic', bars, { k: 2, d: 1, slowing: 1 })[0]!.values[1], 75);
    eq(run('wpr', bars, { period: 2 })[0]!.values[1], -25);
  });
  it('CCI, momentum, DeMarker', () => {
    closeTo(run('cci', flat([1, 2, 3]), { period: 3, price: 'close' })[0]!.values[2]!, 100, 6);
    eq(run('momentum', flat([50, 60, 75]), { period: 2 })[0]!.values[2], 150);
    eq(run('demarker', flat([1, 2, 1]), { period: 2 })[0]!.values[2], 0.5);
  });
  it('OBV and accumulation / distribution add up; the volume histogram knows rising bars', () => {
    eq(run('obv', flat([1, 2, 1, 1]))[0]!.values, [10, 20, 10, 10]);
    eq(run('ad', [bar(0, 1, 2, 0, 2, 10), bar(1, 1, 2, 0, 0, 4)])[0]!.values, [10, 6]);
    eq(run('volumes', [5, 8, 3].map((v, i) => bar(i, 1, 1, 1, 1, v)))[0]!.barColors, [0, 0, 1]);
  });
  it('fractals mark a bar above (below) two on each side', () => {
    const [up, down] = run('fractals', [3, 4, 9, 4, 3].map((h, i) => bar(i, 2, h, h === 9 ? 1 : 0, 2)));
    eq(up!.values, [N, N, 9, N, N]);
    eq(down!.values, [N, N, N, N, N]);
  });
  it('parabolic SAR stays under a rise and flips above when it breaks', () => {
    const bars = flat([10, 11, 12, 13, 14, 15, 16, 8, 7, 6]);
    const sar = run('sar', bars)[0]!.values;
    for (let i = 1; i <= 6; i++) assert.ok(sar[i]! <= bars[i]!.low, `bar ${i}`);
    for (let i = 7; i <= 9; i++) assert.ok(sar[i]! >= bars[i]!.high, `bar ${i}`);
    eq(sar[7], 17); // the highest high of the rise
  });
  it('zigzag goes from swing high to swing low in turn', () => {
    const bars = wave(200);
    const points = run('zigzag', bars)[0]!.values.flatMap((v, i) => (Number.isNaN(v) ? [] : [{ v, i }]));
    assert.ok(points.length > 4);
    const isHigh = points.map((p) => p.v === bars[p.i]!.high);
    for (let k = 1; k < points.length; k++) assert.notEqual(isHigh[k], isHigh[k - 1]);
  });
  it('ADX: a steady rise is all +DI', () => {
    const [main, plus, minus] = run('adx', flat(Array.from({ length: 60 }, (_, i) => i + 1)), { period: 5 });
    closeTo(plus!.values[59]!, 50, 1); // moves of 1 in true ranges of 2
    closeTo(minus!.values[59]!, 0, 6);
    closeTo(main!.values[59]!, 100, 1);
  });
});

describe('plotRange', () => {
  const plot = (values: number[], shift = 0, style: 'line' | 'histogram' = 'line') => [{ name: '', style, values, shift, color: 0 }];
  it('reads the bars on screen, through the shift, and keeps zero in a histogram', () => {
    eq(plotRange(plot([1, 2, 3, 4]), 1, 3), { min: 2, max: 3 });
    eq(plotRange(plot([1, 2, 3, 4], 2), 2, 4), { min: 1, max: 2 });
    eq(plotRange(plot([1, 2, 3, 4], 0, 'histogram'), 1, 3), { min: 0, max: 3 });
    eq(plotRange(plot([N, N]), 0, 2), null);
  });
});

describe('indicators on the chart', () => {
  it('labels show the numbers but not shifts', () => {
    eq(indicatorLabel(newIndicator('macd', 'a')), 'MACD(12,26,9)');
    eq(indicatorLabel(newIndicator('ma', 'a')), 'MA(14)');
    eq(indicatorLabel(newIndicator('ao', 'a')), 'AO');
  });
  it('checks parameters', () => {
    const [period, , maMethod] = indicatorDef('ma')!.params;
    eq([5, 0, 2.5, '5', NaN].map((v) => checkParam(period!, v)), [5, null, null, null, null]);
    eq(['ema', 'toString'].map((v) => checkParam(maMethod!, v)), ['ema', null]);
  });
  it('repairs what was stored', () => {
    const good = newIndicator('ma', 'a');
    eq(sanitizeIndicators('nonsense'), []);
    eq(sanitizeIndicators([good, { ...good }, { uid: 'b', type: 'gone' }, null]), [good]);
    eq(sanitizeIndicators([{ uid: 'c', type: 'ma', params: { period: -4, method: 'ema' }, colors: ['red'] }]), [
      { ...good, uid: 'c', params: { ...good.params, method: 'ema' } },
    ]);
  });
  it('kinds have unique ids', () => eq(new Set(INDICATORS.map((d) => d.id)).size, INDICATORS.length));
});

describe('heikinAshi', () => {
  it('averages each bar and carries the body on', () => {
    const [a, b] = heikinAshi([bar(0, 10, 14, 8, 12), bar(1, 12, 13, 11, 12)]);
    eq([a!.open, a!.close, a!.high, a!.low], [11, 11, 14, 8]);
    eq([b!.open, b!.close, b!.high, b!.low], [11, 12, 14 - 1, 11]);
  });
});
