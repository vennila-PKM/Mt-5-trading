import { describe, it } from 'node:test';
import { eq } from './assert.ts';
import { alertDistancePoints, alertMet, describeAlert } from '../src/index.ts';

describe('alertMet', () => {
  it('compares inclusively on the chosen side of the quote', () => {
    eq(alertMet({ field: 'bid', condition: 'above', price: 1.085 }, 1.085, 1.0851), true);
    eq(alertMet({ field: 'bid', condition: 'above', price: 1.085 }, 1.08499, 1.0851), false);
    eq(alertMet({ field: 'ask', condition: 'above', price: 1.085 }, 1.08499, 1.0851), true);
    eq(alertMet({ field: 'ask', condition: 'below', price: 1.085 }, 1.084, 1.08501), false);
    eq(alertMet({ field: 'ask', condition: 'below', price: 1.085 }, 1.084, 1.085), true);
  });

  it('never holds without a price', () => {
    eq(alertMet({ field: 'bid', condition: 'below', price: 1.085 }, 0, 0), false);
  });
});

describe('describeAlert', () => {
  it('reads like the rule', () => {
    eq(describeAlert({ field: 'bid', condition: 'above', price: 1.085 }, 5), 'Bid ≥ 1.08500');
    eq(describeAlert({ field: 'ask', condition: 'below', price: 161.2 }, 3), 'Ask ≤ 161.200');
  });
});

describe('alertDistancePoints', () => {
  it('counts the points still to go, and 0 once the rule holds', () => {
    eq(alertDistancePoints({ field: 'bid', condition: 'above', price: 1.085 }, 1.0845, 1.0846, 0.00001), 50);
    eq(alertDistancePoints({ field: 'ask', condition: 'below', price: 1.084 }, 1.0845, 1.0846, 0.00001), 60);
    eq(alertDistancePoints({ field: 'bid', condition: 'above', price: 1.084 }, 1.0845, 1.0846, 0.00001), 0);
    eq(alertDistancePoints({ field: 'bid', condition: 'above', price: 1.084 }, 0, 0, 0.00001), undefined);
  });
});
