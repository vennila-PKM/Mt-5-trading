import { describe, it } from 'node:test';
import { eq } from './assert.ts';
import {
  allowedExpirations,
  distanceToDrawing,
  DRAWING_KINDS,
  drawingSegments,
  expirationFromMt5,
  expirationProblem,
  fiboLines,
  indexToTime,
  pendingTypeAt,
  pickedToServerTime,
  sanitizeDrawings,
  serverTimeToPicker,
  snapToBar,
  timeToIndex,
  type ChartBar,
  type Drawing,
} from '../src/index.ts';

const at = (time: number): ChartBar => ({ time, open: 1.2, high: 1.5, low: 1, close: 1.3, tick_volume: 1 });
const H = 3600;

describe('time and bar index', () => {
  // A gap between the second and third bar, as over a weekend.
  const bars = [at(10 * H), at(11 * H), at(50 * H), at(51 * H)];
  it('finds the bar a time belongs to, also inside a gap', () => {
    eq([10 * H, 10.5 * H, 11 * H, 30 * H, 50 * H, 51.9 * H].map((t) => timeToIndex(t, bars, 'H1')), [0, 0, 1, 1, 2, 3]);
  });
  it('counts on before and after the history, and back again', () => {
    eq([8 * H, 52 * H, 55 * H].map((t) => timeToIndex(t, bars, 'H1')), [-2, 4, 7]);
    for (const i of [-3, 0, 2, 3, 4, 9]) eq(timeToIndex(indexToTime(i, bars, 'H1'), bars, 'H1'), i);
  });
  it('a drawing made on M30 lands in the right H1 bar', () => eq(timeToIndex(50.5 * H, bars, 'H1'), 2));
  it('copes with no bars', () => eq([timeToIndex(5, [], 'H1'), indexToTime(5, [], 'H1')], [0, 0]));
});

describe('drawingSegments', () => {
  const a = { x: 10, y: 20 };
  const b = { x: 20, y: 30 };
  it('lines reach across the chart', () => {
    eq(drawingSegments('hline', [a], 100, 50), [[{ x: 0, y: 20 }, { x: 100, y: 20 }]]);
    eq(drawingSegments('vline', [a], 100, 50), [[{ x: 10, y: 0 }, { x: 10, y: 50 }]]);
    eq(drawingSegments('trend', [a, b], 100, 50), [[a, b]]);
  });
  it('a ray goes on past its second point, in its direction', () => {
    eq(drawingSegments('ray', [a, b], 100, 50), [[a, { x: 100, y: 110 }]]);
    eq(drawingSegments('ray', [b, a], 100, 50), [[b, { x: 0, y: 10 }]]);
    eq(drawingSegments('ray', [a, { x: 10, y: 5 }], 100, 50), [[a, { x: 10, y: 0 }]]);
    eq(drawingSegments('ray', [a, a], 100, 50), [[a, a]]);
  });
  it('a channel is two parallel lines, the second through the third point', () => {
    eq(drawingSegments('channel', [a, b, { x: 15, y: 35 }], 100, 50)[1], [{ x: 10, y: 30 }, { x: 20, y: 40 }]);
  });
  it('a rectangle has four sides', () => eq(drawingSegments('rect', [a, b], 100, 50).length, 4));
  it('a drawing still being made has no lines yet', () => eq(drawingSegments('trend', [a], 100, 50), []));
  it('Fibonacci: 0 at the end of the move, 100% at the start', () => {
    const lines = fiboLines({ x: 10, y: 100 }, { x: 50, y: 0 }, 200);
    eq(lines.filter((l) => [0, 0.5, 1].includes(l.level)).map((l) => l.from.y), [0, 50, 100]);
  });
  it('measures how far a touch is off', () => {
    eq(distanceToDrawing({ x: 15, y: 8 }, [[{ x: 10, y: 5 }, { x: 20, y: 5 }]]), 3);
    eq(distanceToDrawing({ x: 24, y: 8 }, [[{ x: 10, y: 5 }, { x: 20, y: 5 }]]), 5);
    eq(distanceToDrawing({ x: 1, y: 1 }, []), Infinity);
  });
});

describe('sanitizeDrawings', () => {
  const good: Drawing = { uid: 'a', type: 'trend', color: '#112233', points: [{ time: 1, price: 2 }, { time: 3, price: 4 }] };
  it('keeps what can be drawn and drops the rest', () => {
    eq(
      sanitizeDrawings([good, good, { ...good, uid: 'b', type: 'circle' }, { ...good, uid: 'c', points: [good.points[0]] }, { ...good, uid: 'd', color: 'x' }, null]),
      [good],
    );
    eq(sanitizeDrawings(undefined), []);
  });
  it('every kind asks for at least one point', () => eq(DRAWING_KINDS.every((k) => k.steps.length > 0), true));
});

describe('snapToBar', () => {
  it('takes the nearest price of the bar, when near enough', () => {
    eq(snapToBar(1.49, at(0), 0.05), 1.5);
    eq(snapToBar(1.26, at(0), 0.05), 1.3);
    eq(snapToBar(1.4, at(0), 0.05), 1.4);
    eq(snapToBar(1.4, undefined, 0.05), 1.4);
  });
});

describe('expiration', () => {
  it('reads the symbolâ€™s allowed kinds from its bits', () => {
    eq(allowedExpirations(15), ['gtc', 'day', 'specified', 'specified_day']);
    eq(allowedExpirations(5), ['gtc', 'specified']);
    eq(allowedExpirations(undefined), ['gtc']);
    eq([0, 1, 2, 3, 9].map(expirationFromMt5), ['gtc', 'day', 'specified', 'specified_day', 'gtc']);
  });
  it('writes the picked clock time as server time, whatever the phoneâ€™s time zone', () => {
    const picked = new Date(2026, 11, 24, 15, 30);
    eq(pickedToServerTime(picked, 'specified'), Date.UTC(2026, 11, 24, 15, 30) / 1000);
    eq(pickedToServerTime(picked, 'specified_day'), Date.UTC(2026, 11, 24) / 1000);
    eq(serverTimeToPicker(pickedToServerTime(picked, 'specified')), picked);
  });
  it('wants a time that is still to come', () => {
    eq(expirationProblem('gtc', undefined, 100), null);
    eq(expirationProblem('specified', 101, 100), null);
    eq(expirationProblem('specified', 101, undefined), null);
    eq([expirationProblem('specified', 100, 100), expirationProblem('specified_day', undefined, 100)].every((p) => typeof p === 'string'), true);
  });
});

describe('pendingTypeAt', () => {
  const market = { bid: 1.1, ask: 1.2 };
  it('is a limit on the better side of the market and a stop on the worse', () => {
    eq([pendingTypeAt('buy', 1.15, market), pendingTypeAt('buy', 1.2, market)], ['buy_limit', 'buy_stop']);
    eq([pendingTypeAt('sell', 1.15, market), pendingTypeAt('sell', 1.1, market)], ['sell_limit', 'sell_stop']);
  });
});
