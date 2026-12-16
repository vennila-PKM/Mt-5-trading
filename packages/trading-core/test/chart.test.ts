import { describe, it } from 'node:test';
import { eq } from './assert.ts';
import {
  applyTick,
  barAtX,
  barPeriodEnd,
  barsToRefresh,
  barX,
  clampViewport,
  hasHoles,
  mergeBars,
  mergeNewest,
  niceTicks,
  pan,
  periodStarts,
  priceRange,
  priceToY,
  RIGHT_MARGIN_BARS,
  timeLabel,
  timeLabelIndexes,
  visibleRange,
  yToPrice,
  zoom,
  type ChartBar,
} from '../src/index.ts';

const bar = (time: number, o: number, h: number, l: number, c: number): ChartBar => ({ time, open: o, high: h, low: l, close: c, tick_volume: 1 });
const T = Date.UTC(2026, 11, 10, 12, 0) / 1000; // a server-clock time read as UTC

describe('barPeriodEnd', () => {
  it('adds the timeframe length', () => {
    eq(barPeriodEnd(T, 'M1'), T + 60);
    eq(barPeriodEnd(T, 'H4'), T + 4 * 3600);
    eq(barPeriodEnd(T, 'W1'), T + 7 * 86400);
  });
  it('ends monthly bars at the next calendar month', () => {
    eq(barPeriodEnd(Date.UTC(2026, 1, 1) / 1000, 'MN1'), Date.UTC(2026, 2, 1) / 1000);
    eq(barPeriodEnd(Date.UTC(2026, 11, 1) / 1000, 'MN1'), Date.UTC(2027, 0, 1) / 1000);
  });
});

describe('mergeBars', () => {
  it('sorts, de-duplicates and lets newer data win', () => {
    const merged = mergeBars([bar(120, 1, 1, 1, 1), bar(60, 1, 1, 1, 1)], [bar(120, 2, 2, 2, 2), bar(180, 3, 3, 3, 3)]);
    eq(merged.map((b) => [b.time, b.close]), [[60, 1], [120, 2], [180, 3]]);
  });
});

describe('applyTick', () => {
  const bars = [bar(T - 60, 1.1, 1.2, 1.0, 1.1), bar(T, 1.1, 1.15, 1.05, 1.1)];
  it('moves the close and extends high / low of the current bar', () => {
    const up = applyTick(bars, 1.2, T + 30, 'M1');
    eq([up.changed, up.needsRefresh], [true, false]);
    eq(up.bars[1], { ...bars[1]!, close: 1.2, high: 1.2 });
    eq(up.bars[0], bars[0]);
    eq(applyTick(bars, 1.0, T + 30, 'M1').bars[1]!.low, 1.0);
  });
  it('does not change the input', () => {
    applyTick(bars, 1.3, T + 30, 'M1');
    eq(bars[1]!.close, 1.1);
  });
  it('asks for a refresh when the tick is past the newest bar', () => {
    eq(applyTick(bars, 1.2, T + 60, 'M1').needsRefresh, true);
    eq(applyTick(bars, 1.2, T + 60, 'H1').needsRefresh, false);
    eq(applyTick([], 1.2, T, 'M1').needsRefresh, true);
  });
  it('ignores ticks older than the newest bar and repeats of the same price', () => {
    eq(applyTick(bars, 1.3, T - 1, 'M1').changed, false);
    eq(applyTick(bars, 1.1, T + 5, 'M1').changed, false);
  });
});

describe('viewport', () => {
  const v = { spacing: 10, offset: 0 };
  const width = 300;
  it('places the newest bar left of the right margin', () => {
    eq(barX(99, 100, v, width), width - (RIGHT_MARGIN_BARS + 0.5) * 10);
    eq(barX(98, 100, v, width), barX(99, 100, v, width) - 10);
  });
  it('finds the bar under a point', () => {
    eq(barAtX(barX(97, 100, v, width), 100, v, width), 97);
    eq(barAtX(width - 1, 100, v, width), -1); // the empty right margin
  });
  it('lists the bars on screen', () => {
    const { start, end } = visibleRange(100, v, width);
    eq(end, 100);
    eq(start <= 100 - 27 && start >= 100 - 30, true);
    eq(visibleRange(0, v, width), { start: 0, end: 0 });
    eq(visibleRange(5, v, width), { start: 0, end: 5 });
  });
  it('scrolls back in time when dragged right, never past the data', () => {
    eq(pan(v, 50, 100).offset, 5);
    eq(pan(v, -50, 100).offset, 0);
    eq(pan(v, 10_000, 100).offset, 95);
  });
  it('zooms within limits', () => {
    eq(zoom(v, 2, 100).spacing, 20);
    eq(zoom(v, 100, 100).spacing, 40);
    eq(zoom(v, 0.01, 100).spacing, 2);
    eq(clampViewport({ spacing: 10, offset: -3 }, 100).offset, 0);
  });
});

describe('price axis', () => {
  it('covers the bars and extra levels with a margin', () => {
    const r = priceRange([bar(0, 1.1, 1.2, 1.0, 1.1)], [1.3])!;
    eq([Number(r.min.toFixed(4)), Number(r.max.toFixed(4))], [0.976, 1.324]);
    eq(priceRange([]), null);
    eq(priceRange([bar(0, 5, 5, 5, 5)])!.max > 5, true);
  });
  it('maps prices to y and back', () => {
    const r = { min: 1, max: 2 };
    eq(priceToY(2, r, 100), 0);
    eq(priceToY(1, r, 100), 100);
    eq(yToPrice(25, r, 100), 1.75);
  });
  it('makes round grid levels', () => {
    eq(niceTicks(1.0812, 1.0897, 5), [1.082, 1.084, 1.086, 1.088]);
    eq(niceTicks(0, 100, 4), [0, 50, 100]);
    eq(niceTicks(5, 5, 4), []);
  });
});

describe('time axis', () => {
  it('labels by timeframe', () => {
    eq(timeLabel(T, 'M5'), '12:00');
    eq(timeLabel(T, 'H1'), '10 Dec 12:00');
    eq(timeLabel(T, 'D1'), '10 Dec 26');
    eq(timeLabel(T, 'MN1'), 'Dec 2026');
  });
  it('spaces labels evenly and keeps them fixed to bars', () => {
    eq(timeLabelIndexes(0, 50, 10, 80), [0, 8, 16, 24, 32, 40, 48]);
    eq(timeLabelIndexes(3, 20, 10, 80), [8, 16]);
  });
});

describe('catching up after a pause', () => {
  const series = (from: number, count: number, step = 60) => Array.from({ length: count }, (_, i) => bar(from + i * step, 1, 2, 0, 1));

  it('asks for every bar missed, within the maximum', () => {
    eq(barsToRefresh(T, T + 61, 'M1', 1000), 4);
    eq(barsToRefresh(T, T + 20 * 60 + 5, 'M1', 1000), 23);
    eq(barsToRefresh(T, T + 3 * 86400, 'M1', 1000), 1000);
    eq(barsToRefresh(T, T - 5, 'M1', 1000), 2);
  });

  it('leaves no hole after 20 minutes away', () => {
    const server = series(T, 40);
    const had = server.slice(0, 20);
    const count = barsToRefresh(had.at(-1)!.time, server.at(-1)!.time + 5, 'M1', 1000);
    const merged = mergeNewest(had, server.slice(-count));
    eq(merged.length, 40);
    eq(hasHoles(merged, 'M1'), false);
  });

  it('drops old bars the new ones do not reach', () => {
    const newest = series(T + 5000 * 60, 10);
    eq(mergeNewest(series(T, 20), newest), newest);
    eq(mergeNewest([], newest), newest);
    eq(mergeNewest(newest, []), newest);
  });
});

describe('hasHoles', () => {
  const at = (...times: number[]) => times.map((t) => bar(t, 1, 2, 0, 1));
  it('finds missing hours but accepts a weekend', () => {
    eq(hasHoles(at(T, T + 3600, T + 7200), 'H1'), false);
    eq(hasHoles(at(T, T + 11 * 3600), 'H1'), true);
    const friday = Date.UTC(2026, 11, 11, 23, 0) / 1000;
    eq(hasHoles(at(friday, friday + 49 * 3600), 'H1'), false);
    eq(hasHoles(at(friday, friday + 5 * 86400), 'H1'), true);
  });
  it('knows calendar months', () => {
    eq(hasHoles(at(Date.UTC(2026, 0, 1) / 1000, Date.UTC(2026, 1, 1) / 1000, Date.UTC(2026, 2, 1) / 1000), 'MN1'), false);
  });
  it('has none in an empty list', () => eq(hasHoles([], 'M1'), false));
});

describe('scrolling past the newest bar', () => {
  it('is possible only as far as asked for', () => {
    eq(pan({ spacing: 10, offset: 0 }, -500, 100).offset, 0);
    eq(pan({ spacing: 10, offset: 0 }, -500, 100, 26).offset, -26);
    eq(pan({ spacing: 10, offset: 0 }, -50, 100, 26).offset, -5);
  });
});

describe('periodStarts', () => {
  const series = (times: number[]) => times.map((t) => bar(t, 1, 1, 1, 1));
  it('marks new days on intraday charts', () => {
    const day = Date.UTC(2026, 11, 10) / 1000;
    eq(periodStarts(series([day - 7200, day - 3600, day, day + 3600]), 0, 4, 'H1'), [2]);
    eq(periodStarts(series([day - 7200, day - 3600, day, day + 3600]), 3, 4, 'H1'), []);
  });
  it('marks months on daily charts and years on longer ones', () => {
    const days = [Date.UTC(2026, 10, 30), Date.UTC(2026, 11, 1), Date.UTC(2026, 11, 2), Date.UTC(2027, 0, 1)].map((t) => t / 1000);
    eq(periodStarts(series(days), 0, 4, 'D1'), [1, 3]);
    eq(periodStarts(series(days), 0, 4, 'W1'), [3]);
  });
});
