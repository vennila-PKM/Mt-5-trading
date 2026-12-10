import { describe, it } from 'node:test';
import { eq } from './assert.ts';
import {
  formatVolume,
  orderTypeFromMt5,
  parseDecimal,
  positionSide,
  stepPrice,
  stepVolume,
  validateCloseVolume,
  validateOrder,
  validateStops,
  validateVolume,
} from '../src/index.ts';

// EURUSD-like: 5 digits, stops level 10 points (0.00010), volume 0.01..100 step 0.01.
const spec = {
  digits: 5,
  point: 0.00001,
  tickSize: 0.00001,
  stopsLevel: 10,
  volumeMin: 0.01,
  volumeMax: 100,
  volumeStep: 0.01,
};
const market = { bid: 1.1, ask: 1.10012 };
const fields = (issues: { field: string }[]) => issues.map((i) => i.field);

describe('MT5 enums', () => {
  it('maps ORDER_TYPE_* numbers', () => {
    eq(orderTypeFromMt5(0), 'buy');
    eq(orderTypeFromMt5(3), 'sell_limit');
    eq(orderTypeFromMt5(7), 'sell_stop_limit');
    eq(orderTypeFromMt5(8), undefined);
  });
  it('maps POSITION_TYPE_*', () => {
    eq(positionSide(0), 'buy');
    eq(positionSide(1), 'sell');
  });
});

describe('parseDecimal', () => {
  it('reads dot and comma decimals', () => {
    eq(parseDecimal('1.0845'), 1.0845);
    eq(parseDecimal(' 0,5 '), 0.5);
    eq(parseDecimal('2'), 2);
  });
  it('treats empty as not set and junk as NaN', () => {
    eq(parseDecimal(''), undefined);
    eq(parseDecimal('   '), undefined);
    eq(parseDecimal('abc'), NaN);
    eq(parseDecimal('1.2.3'), NaN);
    eq(parseDecimal('-1'), NaN);
    eq(parseDecimal('.'), NaN);
  });
});

describe('stepVolume', () => {
  it('steps on the volume grid without float drift', () => {
    eq(stepVolume(0.1, 1, spec), 0.11);
    eq(stepVolume(0.11, -1, spec), 0.1);
    eq(stepVolume(0.29, 1, spec), 0.3);
  });
  it('clamps to min and max and starts empty fields at the minimum', () => {
    eq(stepVolume(0.01, -1, spec), 0.01);
    eq(stepVolume(100, 1, spec), 100);
    eq(stepVolume(undefined, 1, spec), 0.01);
    eq(stepVolume(NaN, -1, spec), 0.01);
  });
  it('formats with the step decimals', () => {
    eq(formatVolume(1, spec), '1.00');
    eq(formatVolume(5, { volumeStep: 1 }), '5');
  });
});

describe('stepPrice', () => {
  it('moves one tick and normalises', () => {
    eq(stepPrice(1.1, 1, 0, spec), 1.10001);
    eq(stepPrice(1.1, -1, 0, spec), 1.09999);
  });
  it('starts an empty field at the reference price', () => {
    eq(stepPrice(undefined, 1, 1.100123, spec), 1.10012);
  });
  it('uses the tick size, not the point', () => {
    const index = { digits: 2, tickSize: 0.25 };
    eq(stepPrice(5000, 1, 0, index), 5000.25);
    eq(stepPrice(undefined, 1, 5000.1, index), 5000);
  });
});

describe('validateVolume', () => {
  it('accepts valid volumes', () => {
    eq(validateVolume(0.01, spec), []);
    eq(validateVolume(1.23, spec), []);
  });
  it('explains each problem', () => {
    eq(validateVolume(undefined, spec)[0]?.message, 'Enter a volume.');
    eq(validateVolume(0.001, spec)[0]?.message, 'The minimum volume is 0.01.');
    eq(validateVolume(101, spec)[0]?.message, 'The maximum volume is 100.00.');
    eq(validateVolume(0.015, spec)[0]?.message, 'The volume must be a multiple of 0.01.');
    eq(validateVolume(NaN, spec)[0]?.message, 'Not a valid volume.');
  });
});

describe('validateCloseVolume', () => {
  it('allows full and partial closes', () => {
    eq(validateCloseVolume(0.5, 0.5, spec), []);
    eq(validateCloseVolume(0.2, 0.5, spec), []);
  });
  it('refuses more than the position', () => {
    eq(validateCloseVolume(0.6, 0.5, spec)[0]?.message, 'The position is only 0.50 lots.');
  });
});

describe('validateStops (positions and market orders)', () => {
  it('checks a buy against the bid', () => {
    eq(validateStops('buy', market, 1.099, 1.101, spec), []);
    eq(fields(validateStops('buy', market, 1.101, 1.099, spec)), ['sl', 'tp']);
    eq(validateStops('buy', market, 1.101, undefined, spec)[0]?.message, 'Stop loss must be below the bid price.');
  });
  it('checks a sell against the ask', () => {
    eq(validateStops('sell', market, 1.102, 1.099, spec), []);
    eq(validateStops('sell', market, 1.1002, undefined, spec)[0]?.message, 'Stop loss must be at least 10 points from the ask price.');
  });
  it('reports unparseable input', () => {
    eq(validateStops('buy', market, NaN, undefined, spec)[0]?.message, 'Not a valid number.');
  });
});

describe('validateOrder', () => {
  it('accepts a market buy with no stops', () => {
    eq(validateOrder({ type: 'buy', volume: 0.1 }, market, spec), []);
  });
  it('requires a price for pending orders', () => {
    eq(validateOrder({ type: 'buy_limit', volume: 0.1 }, market, spec), [{ field: 'price', message: 'Enter a price.' }]);
  });
  it('checks pending prices against the market', () => {
    eq(validateOrder({ type: 'buy_limit', volume: 0.1, price: 1.099 }, market, spec), []);
    eq(validateOrder({ type: 'buy_limit', volume: 0.1, price: 1.101 }, market, spec)[0]?.message, 'A buy limit must be below the ask price.');
    eq(validateOrder({ type: 'sell_stop', volume: 0.1, price: 1.101 }, market, spec)[0]?.message, 'A sell stop must be below the bid price.');
    eq(
      validateOrder({ type: 'buy_stop', volume: 0.1, price: 1.10015 }, market, spec)[0]?.message,
      'The price must be at least 10 points from the market.',
    );
  });
  it('checks stops against the order price for pending orders', () => {
    eq(validateOrder({ type: 'sell_limit', volume: 0.1, price: 1.102, sl: 1.103, tp: 1.101 }, market, spec), []);
    eq(
      validateOrder({ type: 'sell_limit', volume: 0.1, price: 1.102, sl: 1.101 }, market, spec)[0]?.message,
      'Stop loss must be above the order price.',
    );
  });
  it('checks stop-limit orders: limit price on the right side, stops against the limit price', () => {
    const base = { type: 'buy_stop_limit' as const, volume: 0.1, price: 1.102 };
    eq(validateOrder(base, market, spec), [{ field: 'stoplimit', message: 'Enter the limit price.' }]);
    eq(validateOrder({ ...base, stoplimit: 1.101 }, market, spec), []);
    eq(validateOrder({ ...base, stoplimit: 1.103 }, market, spec)[0]?.message, 'The limit price must be below the stop price.');
    eq(
      validateOrder({ ...base, stoplimit: 1.101, sl: 1.1015 }, market, spec)[0]?.message,
      'Stop loss must be below the limit price.',
    );
  });
  it('collects volume and price problems together', () => {
    eq(fields(validateOrder({ type: 'sell_limit', volume: 0, price: 1.09 }, market, spec)), ['volume', 'price']);
  });
});
