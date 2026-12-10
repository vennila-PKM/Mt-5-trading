import { describe, it } from 'node:test';
import { eq } from './assert.ts';
import { checkPendingPrice, checkStops, isPendingOrderType, isTimeframeId, sideOf, TIMEFRAMES, timeframeMinutes } from '../src/index.ts';

const spec = { point: 0.00001, stopsLevel: 10 }; // min distance 0.0001

describe('checkStops', () => {
  it('accepts valid buy stops', () => {
    eq(checkStops('buy', 1.1, 1.09, 1.11, spec), []);
  });
  it('flags wrong-side stops for a buy', () => {
    eq(checkStops('buy', 1.1, 1.11, 1.09, spec), ['sl_wrong_side', 'tp_wrong_side']);
  });
  it('flags stops inside the stops level', () => {
    eq(checkStops('buy', 1.1, 1.09995, 1.10005, spec), ['sl_too_close', 'tp_too_close']);
  });
  it('mirrors the rules for sells', () => {
    eq(checkStops('sell', 1.1, 1.11, 1.09, spec), []);
    eq(checkStops('sell', 1.1, 1.09, 1.11, spec), ['sl_wrong_side', 'tp_wrong_side']);
  });
  it('ignores unset values', () => {
    eq(checkStops('buy', 1.1, 0, undefined, spec), []);
  });
  it('treats a zero stops level as "any non-crossing price"', () => {
    eq(checkStops('buy', 1.1, 1.09999, 1.10001, { point: 0.00001, stopsLevel: 0 }), []);
  });
});

describe('checkPendingPrice', () => {
  const bid = 1.1;
  const ask = 1.1002;
  it('limits sit on the favourable side', () => {
    eq(checkPendingPrice('buy_limit', 1.09, bid, ask, spec), []);
    eq(checkPendingPrice('buy_limit', 1.11, bid, ask, spec), ['price_wrong_side']);
    eq(checkPendingPrice('sell_limit', 1.11, bid, ask, spec), []);
    eq(checkPendingPrice('sell_limit', 1.09, bid, ask, spec), ['price_wrong_side']);
  });
  it('stops sit on the unfavourable side', () => {
    eq(checkPendingPrice('buy_stop', 1.11, bid, ask, spec), []);
    eq(checkPendingPrice('sell_stop', 1.09, bid, ask, spec), []);
    eq(checkPendingPrice('buy_stop_limit', 1.09, bid, ask, spec), ['price_wrong_side']);
  });
  it('enforces the stops level', () => {
    eq(checkPendingPrice('buy_stop', 1.10025, bid, ask, spec), ['price_too_close']);
  });
  it('does not apply to market orders', () => {
    eq(checkPendingPrice('buy', 1.5, bid, ask, spec), []);
  });
});

describe('order types and timeframes', () => {
  it('classifies order types', () => {
    eq(isPendingOrderType('buy'), false);
    eq(isPendingOrderType('sell_stop_limit'), true);
    eq(sideOf('sell_limit'), 'sell');
    eq(sideOf('buy_stop'), 'buy');
  });
  it('lists all 21 MT5 timeframes', () => {
    eq(TIMEFRAMES.length, 21);
    eq(timeframeMinutes('H4'), 240);
    eq(isTimeframeId('M12'), true);
    eq(isTimeframeId('M7'), false);
  });
});
