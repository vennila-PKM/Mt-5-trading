import { describe, it } from 'node:test';
import { eq } from './assert.ts';
import { formatChange, formatPrice, splitPrice, tickDirection } from '../src/index.ts';

describe('formatPrice', () => {
  it('uses the symbol digits', () => {
    eq(formatPrice(1.0865, 5), '1.08650');
    eq(formatPrice(157.4, 3), '157.400');
    eq(formatPrice(5012, 2), '5012.00');
    eq(formatPrice(98765.4, 0), '98765');
  });
});

describe('splitPrice', () => {
  it('splits 5-digit quotes around the pip', () => {
    eq(splitPrice(1.08652, 5), { head: '1.08', big: '65', tail: '2' });
  });
  it('splits 3-digit quotes around the pip', () => {
    eq(splitPrice(157.453, 3), { head: '157.', big: '45', tail: '3' });
  });
  it('emphasises the last two digits otherwise', () => {
    eq(splitPrice(5012.25, 2), { head: '5012.', big: '25', tail: '' });
    eq(splitPrice(1.2345, 4), { head: '1.23', big: '45', tail: '' });
    eq(splitPrice(98765, 0), { head: '987', big: '65', tail: '' });
  });
  it('skips over the decimal point when counting digits', () => {
    eq(splitPrice(1.5, 1), { head: '', big: '1.5', tail: '' });
  });
  it('always reassembles to the formatted price', () => {
    for (const [price, digits] of [[0.65778, 5], [1.30321, 5], [157.453, 3], [2650.1, 2], [7, 0]] as const) {
      const p = splitPrice(price, digits);
      eq(p.head + p.big + p.tail, formatPrice(price, digits));
    }
  });
});

describe('tickDirection', () => {
  it('compares with the previous price', () => {
    eq(tickDirection(undefined, 1), 'none');
    eq(tickDirection(1, 1), 'none');
    eq(tickDirection(1, 1.1), 'up');
    eq(tickDirection(1.1, 1), 'down');
  });
});

describe('formatChange', () => {
  it('formats a signed percentage', () => {
    eq(formatChange(0.3556), '+0.36%');
    eq(formatChange(-0.076), '-0.08%');
    eq(formatChange(0.001), '0.00%');
    eq(formatChange(-0.004), '0.00%');
  });
});
