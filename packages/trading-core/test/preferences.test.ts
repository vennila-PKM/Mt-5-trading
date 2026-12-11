import { describe, it } from 'node:test';
import { eq } from './assert.ts';
import { initialOrderVolume, MAX_DEVIATION_POINTS, parseDefaultVolume, parseDeviation } from '../src/index.ts';

const forex = { volumeMin: 0.01, volumeMax: 500, volumeStep: 0.01 };
const stock = { volumeMin: 1, volumeMax: 100, volumeStep: 1 };

describe('initialOrderVolume', () => {
  it("starts at the symbol's minimum without a default", () => {
    eq(initialOrderVolume(null, forex), 0.01);
    eq(initialOrderVolume(null, stock), 1);
  });

  it('fits the default to the symbol', () => {
    eq(initialOrderVolume(0.1, forex), 0.1);
    eq(initialOrderVolume(0.1, stock), 1); // below the minimum
    eq(initialOrderVolume(2.5, stock), 2); // rounded down to the step, never up
    eq(initialOrderVolume(1000, forex), 500); // capped at the maximum
  });

  it('ignores a broken default', () => {
    eq(initialOrderVolume(0, forex), 0.01);
    eq(initialOrderVolume(Number.NaN, forex), 0.01);
  });
});

describe('parseDeviation', () => {
  it('reads blank as the gateway default', () => {
    eq(parseDeviation(''), null);
    eq(parseDeviation('  '), null);
  });

  it('accepts whole points within the limit', () => {
    eq(parseDeviation('0'), 0);
    eq(parseDeviation(' 20 '), 20);
    eq(parseDeviation(String(MAX_DEVIATION_POINTS)), MAX_DEVIATION_POINTS);
  });

  it('rejects anything else', () => {
    eq(parseDeviation('-1'), undefined);
    eq(parseDeviation('2.5'), undefined);
    eq(parseDeviation('abc'), undefined);
    eq(parseDeviation(String(MAX_DEVIATION_POINTS + 1)), undefined);
  });
});

describe('parseDefaultVolume', () => {
  it("reads blank as the symbol's minimum", () => {
    eq(parseDefaultVolume(''), null);
  });

  it('accepts positive lots, with a comma or a point', () => {
    eq(parseDefaultVolume('0.1'), 0.1);
    eq(parseDefaultVolume('0,25'), 0.25);
    eq(parseDefaultVolume('.5'), 0.5);
    eq(parseDefaultVolume('2'), 2);
  });

  it('rejects zero, negatives and text', () => {
    eq(parseDefaultVolume('0'), undefined);
    eq(parseDefaultVolume('-1'), undefined);
    eq(parseDefaultVolume('1.2.3'), undefined);
    eq(parseDefaultVolume('lots'), undefined);
    eq(parseDefaultVolume('20000'), undefined);
  });
});
