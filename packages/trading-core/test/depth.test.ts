import { describe, it } from 'node:test';
import { eq } from './assert.ts';
import {
  BOOK_TYPE_BUY,
  BOOK_TYPE_BUY_MARKET,
  BOOK_TYPE_SELL,
  BOOK_TYPE_SELL_MARKET,
  buildDepth,
  formatBookVolume,
  type BookLevel,
} from '../src/index.ts';

const sell = (price: number, volume: number): BookLevel => ({ type: BOOK_TYPE_SELL, price, volume, volume_dbl: volume });
const buy = (price: number, volume: number): BookLevel => ({ type: BOOK_TYPE_BUY, price, volume, volume_dbl: volume });

describe('buildDepth', () => {
  it('puts asks above the spread (highest first) and bids below (best first)', () => {
    // MT5 order: sells high to low, then buys high to low. Shuffle it to show order does not matter.
    const book = buildDepth([buy(1.0851, 5), sell(1.0853, 3), buy(1.0852, 2), sell(1.0854, 1)]);
    eq(book.asks.map((r) => r.price), [1.0854, 1.0853]);
    eq(book.bids.map((r) => r.price), [1.0852, 1.0851]);
    eq(book.bestAsk, 1.0853);
    eq(book.bestBid, 1.0852);
  });

  it('accumulates volume from the spread outwards on each side', () => {
    const book = buildDepth([sell(1.0854, 1), sell(1.0853, 3), buy(1.0852, 2), buy(1.0851, 5)]);
    eq(book.asks.map((r) => r.cumulative), [4, 3]);
    eq(book.bids.map((r) => r.cumulative), [2, 7]);
    eq([book.askVolume, book.bidVolume, book.maxVolume, book.maxCumulative], [4, 7, 5, 7]);
  });

  it('combines entries at the same side and price', () => {
    const book = buildDepth([sell(1.0853, 3), sell(1.0853, 2), buy(1.0853, 1)]);
    eq(book.asks.map((r) => [r.price, r.volume]), [[1.0853, 5]]);
    eq(book.bids.map((r) => [r.price, r.volume]), [[1.0853, 1]]);
  });

  it('places market orders next to the spread and leaves them out of the best prices', () => {
    const book = buildDepth([
      sell(1.0854, 1),
      { type: BOOK_TYPE_SELL_MARKET, price: 0, volume: 4 },
      buy(1.0852, 2),
      { type: BOOK_TYPE_BUY_MARKET, price: 0, volume: 6 },
    ]);
    eq(book.asks.map((r) => [r.market, r.cumulative]), [[false, 5], [true, 4]]);
    eq(book.bids.map((r) => [r.market, r.cumulative]), [[true, 6], [false, 8]]);
    eq(book.bestAsk, 1.0854);
    eq(book.bestBid, 1.0852);
  });

  it('prefers the precise volume and skips unknown types and empty volume', () => {
    const book = buildDepth([
      { type: BOOK_TYPE_SELL, price: 1.1, volume: 0, volume_dbl: 0.5 },
      { type: 9, price: 1.2, volume: 1 },
      buy(1.05, 0),
    ]);
    eq(book.asks.map((r) => r.volume), [0.5]);
    eq(book.bids, []);
  });

  it('handles an empty book', () => {
    const book = buildDepth([]);
    eq([book.asks, book.bids, book.bestAsk, book.bestBid, book.maxVolume], [[], [], undefined, undefined, 0]);
  });
});

describe('formatBookVolume', () => {
  it('groups thousands and keeps up to two decimals', () => {
    eq(formatBookVolume(2500000), '2,500,000');
    eq(formatBookVolume(999), '999');
    eq(formatBookVolume(1000), '1,000');
    eq(formatBookVolume(12.5), '12.5');
    eq(formatBookVolume(1234.567), '1,234.57');
    eq(formatBookVolume(0.1), '0.1');
    eq(formatBookVolume(10), '10');
  });
});
