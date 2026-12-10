import { describe, it } from 'node:test';
import { closeTo, eq, throws } from './assert.ts';
import {
  changePercent,
  checkVolume,
  decimalsOf,
  marginLevel,
  normalizePrice,
  normalizeVolume,
  positionProfit,
  requiredMargin,
  spreadPoints,
  type SymbolSpec,
} from '../src/index.ts';

const EURUSD: SymbolSpec = {
  name: 'EURUSD',
  digits: 5,
  point: 0.00001,
  tickSize: 0.00001,
  tickValue: 1,
  contractSize: 100_000,
  calcMode: 'forex',
  volumeMin: 0.01,
  volumeMax: 100,
  volumeStep: 0.01,
  stopsLevel: 10,
  currencyBase: 'EUR',
  currencyProfit: 'USD',
  currencyMargin: 'EUR',
};

const ES: SymbolSpec = {
  ...EURUSD,
  name: 'ES',
  digits: 2,
  point: 0.01,
  tickSize: 0.25,
  tickValue: 12.5,
  contractSize: 50,
  calcMode: 'futures',
  volumeMin: 1,
  volumeStep: 1,
  marginInitial: 12_000,
};

describe('decimalsOf', () => {
  it('handles plain and exponent notation', () => {
    eq(decimalsOf(0.01), 2);
    eq(decimalsOf(1), 0);
    eq(decimalsOf(0.00001), 5);
    eq(decimalsOf(1e-7), 7);
  });
  it('rejects non-positive steps', () => {
    throws(() => decimalsOf(0));
  });
});

describe('prices', () => {
  it('normalizes to tick size and digits', () => {
    eq(normalizePrice(1.084567, EURUSD), 1.08457);
    eq(normalizePrice(5012.37, ES), 5012.25);
    eq(normalizePrice(5012.38, ES), 5012.5);
  });
  it('computes spread in points', () => {
    eq(spreadPoints(1.08451, 1.08463, EURUSD.point), 12);
  });
  it('computes percentage change', () => {
    closeTo(changePercent(110, 100), 10);
    eq(changePercent(5, 0), 0);
  });
});

describe('volume', () => {
  it('accepts valid volumes', () => {
    eq(checkVolume(0.1, EURUSD), { ok: true, volume: 0.1 });
    eq(checkVolume(0.07, EURUSD), { ok: true, volume: 0.07 });
  });
  it('rejects out-of-range and off-step volumes', () => {
    eq(checkVolume(0.001, EURUSD), { ok: false, reason: 'below_min' });
    eq(checkVolume(101, EURUSD), { ok: false, reason: 'above_max' });
    eq(checkVolume(0.015, EURUSD), { ok: false, reason: 'not_step_multiple' });
    eq(checkVolume(-1, EURUSD), { ok: false, reason: 'invalid' });
    eq(checkVolume(Number.NaN, EURUSD), { ok: false, reason: 'invalid' });
  });
  it('normalizes down to step and clamps', () => {
    eq(normalizeVolume(0.019, EURUSD), 0.01);
    eq(normalizeVolume(0.07, EURUSD), 0.07);
    eq(normalizeVolume(0.001, EURUSD), 0.01);
    eq(normalizeVolume(250, EURUSD), 100);
  });
});

describe('profit', () => {
  it('forex buy and sell', () => {
    closeTo(positionProfit('buy', 1, 1.08, 1.081, EURUSD), 100);
    closeTo(positionProfit('sell', 0.5, 1.08, 1.081, EURUSD), -50);
  });
  it('futures uses tick value', () => {
    // 4 ticks * 12.5 * 2 contracts
    closeTo(positionProfit('buy', 2, 5000, 5001, ES), 100);
  });
  it('cfd index uses contract size', () => {
    const idx = { ...ES, calcMode: 'cfd_index' as const, contractSize: 1 };
    closeTo(positionProfit('buy', 2, 5000, 5010, idx), 20);
  });
});

describe('margin', () => {
  it('follows each calculation mode', () => {
    closeTo(requiredMargin(1, 1.08, 100, EURUSD), 1000);
    closeTo(requiredMargin(1, 1.08, 100, { ...EURUSD, calcMode: 'forex_no_leverage' }), 100_000);
    const cfd = { ...EURUSD, contractSize: 1 };
    closeTo(requiredMargin(2, 150, 100, { ...cfd, calcMode: 'cfd' }), 300);
    closeTo(requiredMargin(2, 150, 100, { ...cfd, calcMode: 'cfd_leverage' }), 3);
    closeTo(requiredMargin(2, 150, 100, { ...cfd, calcMode: 'cfd_index', tickValue: 0.5, tickSize: 0.25 }), 600);
    closeTo(requiredMargin(2, 5000, 100, ES), 24_000);
  });
  it('applies the margin rate', () => {
    closeTo(requiredMargin(1, 1.08, 100, EURUSD, 0.5), 500);
  });
  it('rejects bad input', () => {
    throws(() => requiredMargin(1, 1, 0, EURUSD));
    throws(() => requiredMargin(1, 1, 100, { ...ES, marginInitial: undefined }));
  });
  it('margin level is blank without margin', () => {
    eq(marginLevel(1000, 0), undefined);
    closeTo(marginLevel(1500, 1000) ?? Number.NaN, 150);
  });
});
