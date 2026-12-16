import { describe, it } from 'node:test';
import { eq } from './assert.ts';
import {
  balanceDealLabel,
  closedPositions,
  customRange,
  dealEntryLabel,
  dealTypeLabel,
  historySymbols,
  orderStateLabel,
  periodRange,
  sortClosedPositions,
  summarizeDeals,
  type HistoryDeal,
} from '../src/index.ts';

const deal = (d: Partial<HistoryDeal>): HistoryDeal => ({
  ticket: 1,
  order: 0,
  time: 1000,
  type: 0,
  entry: 0,
  position_id: 0,
  volume: 0,
  price: 0,
  commission: 0,
  swap: 0,
  profit: 0,
  fee: 0,
  symbol: '',
  comment: '',
  ...d,
});

// Shaped like the demo account's real history: a deposit, then a buy of 0.02 closed in two halves.
const deposit = deal({ ticket: 10, type: 2, profit: 100000, time: 900 });
const open = deal({ ticket: 11, order: 500, type: 0, entry: 0, position_id: 500, volume: 0.02, price: 1.087, symbol: 'EURUSD', time: 1000, commission: -0.1 });
const half1 = deal({ ticket: 12, type: 1, entry: 1, position_id: 500, volume: 0.01, price: 1.08694, profit: -0.06, symbol: 'EURUSD', time: 1100 });
const half2 = deal({ ticket: 13, type: 1, entry: 1, position_id: 500, volume: 0.01, price: 1.08681, profit: -0.19, symbol: 'EURUSD', time: 1200, swap: -0.05 });

describe('labels', () => {
  it('names deal types, entries and order states', () => {
    eq(dealTypeLabel(1), 'Sell');
    eq(dealTypeLabel(17), 'Tax');
    eq(dealTypeLabel(99), 'Deal type 99');
    eq(dealEntryLabel(0), 'in');
    eq(dealEntryLabel(3), 'out by');
    eq(orderStateLabel(2), 'Cancelled');
    eq(orderStateLabel(4), 'Filled');
  });
  it('tells deposits from withdrawals', () => {
    eq(balanceDealLabel(deposit), 'Deposit');
    eq(balanceDealLabel(deal({ type: 2, profit: -50 })), 'Withdrawal');
    eq(balanceDealLabel(deal({ type: 3, profit: 10 })), 'Credit');
  });
});

describe('summarizeDeals', () => {
  it('splits the period into deposits, trading result and costs', () => {
    eq(summarizeDeals([deposit, open, half1, half2, deal({ type: 2, profit: -1000 })]), {
      deposit: 100000,
      withdrawal: -1000,
      credit: 0,
      profit: -0.25,
      swap: -0.05,
      commission: -0.1,
      fee: 0,
      other: 0,
      balanceChange: 98999.6,
    });
  });
  it('keeps credit out of the balance change and counts commission deals as commission', () => {
    const s = summarizeDeals([deal({ type: 3, profit: 500 }), deal({ type: 8, profit: -2 }), deal({ type: 12, profit: 1.5 })]);
    eq([s.credit, s.commission, s.other, s.balanceChange], [500, -2, 1.5, -0.5]);
  });
  it('is all zeros for no deals', () => {
    eq(summarizeDeals([]).balanceChange, 0);
  });
});

describe('closedPositions', () => {
  it('rebuilds a position closed in two parts', () => {
    const [p, ...rest] = closedPositions([deposit, open, half1, half2]);
    eq(rest, []);
    eq(p!.positionId, 500);
    eq(p!.side, 'buy');
    eq(p!.volume, 0.02);
    eq(p!.openTime, 1000);
    eq(p!.openPrice, 1.087);
    eq(p!.closeTime, 1200);
    eq(Number(p!.closePrice.toFixed(6)), 1.086875);
    eq([p!.profit, p!.swap, p!.commission, p!.net], [-0.25, -0.05, -0.1, -0.4]);
    eq(p!.deals.map((d) => d.ticket), [11, 12, 13]);
  });
  it('leaves out positions that are still partly open', () => {
    eq(closedPositions([open, half1]), []);
    eq(closedPositions([open]), []);
  });
  it('keeps positions opened before the period, without open details', () => {
    const [p] = closedPositions([half1, half2]);
    eq(p!.side, 'buy');
    eq(p!.openTime, undefined);
    eq(p!.volume, 0.02);
  });
  it('reads the side of a sell position', () => {
    const sellOpen = deal({ type: 1, entry: 0, position_id: 7, volume: 1, price: 2, symbol: 'X', time: 1 });
    const buyClose = deal({ type: 0, entry: 1, position_id: 7, volume: 1, price: 1.5, profit: 50, symbol: 'X', time: 2 });
    eq(closedPositions([sellOpen, buyClose])[0]!.side, 'sell');
    eq(closedPositions([buyClose])[0]!.side, 'sell');
  });
  it('sorts newest close first', () => {
    const a = [deal({ type: 0, entry: 0, position_id: 1, volume: 1, time: 1 }), deal({ type: 1, entry: 1, position_id: 1, volume: 1, time: 5 })];
    const b = [deal({ type: 0, entry: 0, position_id: 2, volume: 1, time: 2 }), deal({ type: 1, entry: 1, position_id: 2, volume: 1, time: 9 })];
    eq(closedPositions([...a, ...b]).map((p) => p.positionId), [2, 1]);
  });
});

describe('historySymbols', () => {
  it('lists traded symbols once, sorted', () => {
    eq(historySymbols([deposit, half1, deal({ symbol: 'AUDUSD' }), half2]), ['AUDUSD', 'EURUSD']);
  });
});

describe('periods', () => {
  const now = new Date(2026, 11, 10, 15, 30); // local time
  it('starts today at local midnight', () => {
    const { from, to } = periodRange('today', now);
    eq([from.getHours(), from.getMinutes(), from.getDate()], [0, 0, 10]);
    eq(to.getTime(), now.getTime());
  });
  it('counts back 7, 30 and 90 days', () => {
    const day = 24 * 60 * 60 * 1000;
    eq(now.getTime() - periodRange('week', now).from.getTime(), 7 * day);
    eq(now.getTime() - periodRange('month', now).from.getTime(), 30 * day);
    eq(now.getTime() - periodRange('quarter', now).from.getTime(), 90 * day);
  });
  it('makes custom ranges whole days, in either order', () => {
    const a = new Date(2026, 10, 1, 13);
    const b = new Date(2026, 10, 3, 9);
    for (const { from, to } of [customRange(a, b), customRange(b, a)]) {
      eq([from.getDate(), from.getHours()], [1, 0]);
      eq([to.getDate(), to.getHours(), to.getMinutes()], [3, 23, 59]);
    }
  });
});

describe('how positions were closed, and sorting them', () => {
  const closed = (id: number, symbol: string, time: number, profit: number, reason?: number) => [
    deal({ ticket: id * 10, type: 0, entry: 0, position_id: id, volume: 0.1, price: 1, symbol, time: time - 50 }),
    deal({ ticket: id * 10 + 1, type: 1, entry: 1, position_id: id, volume: 0.1, price: 1.1, symbol, time, profit, ...(reason === undefined ? {} : { reason }) }),
  ];

  it('says whether stop loss, take profit or a stop out closed it', () => {
    const by = (reason?: number) => closedPositions(closed(1, 'EURUSD', 100, 1, reason))[0]?.closedBy;
    eq(by(4), 'sl');
    eq(by(5), 'tp');
    eq(by(6), 'so');
    eq(by(0), undefined);
    eq(by(), undefined); // a gateway that does not report reasons
  });

  it('sorts by time, symbol, profit and ticket, and turns the order round', () => {
    const list = closedPositions([...closed(1, 'USDJPY', 300, -5), ...closed(2, 'EURUSD', 100, 20), ...closed(3, 'EURUSD', 200, 0)]);
    const ids = (by: 'time' | 'symbol' | 'profit' | 'ticket', reversed = false) => sortClosedPositions(list, by, reversed).map((p) => p.positionId);
    eq(ids('time'), [1, 3, 2]);
    eq(ids('symbol'), [3, 2, 1]);
    eq(ids('profit'), [2, 3, 1]);
    eq(ids('ticket'), [3, 2, 1]);
    eq(ids('profit', true), [1, 3, 2]);
    eq(list.map((p) => p.positionId), [1, 3, 2]); // the list itself is left alone
  });
});
