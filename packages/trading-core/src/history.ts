import type { Side } from './types.ts';

/**
 * Account history from MT5 deals and orders: labels, the period summary, and closed positions
 * rebuilt from their deals. Field names are MT5's (TradeDeal / TradeOrder), so gateway payloads
 * are used as they are. Times are on the trade-server clock.
 */

export interface HistoryDeal {
  ticket: number;
  order: number;
  time: number;
  /** ENUM_DEAL_TYPE: 0 buy, 1 sell, 2 balance, 3 credit, … */
  type: number;
  /** ENUM_DEAL_ENTRY: 0 in, 1 out, 2 in/out (reversal), 3 out by an opposite position. */
  entry: number;
  position_id: number;
  volume: number;
  price: number;
  commission: number;
  swap: number;
  profit: number;
  fee: number;
  symbol: string;
  comment: string;
  /** ENUM_DEAL_REASON: 4 stop loss, 5 take profit, 6 stop out. */
  reason?: number;
}

export interface HistoryOrder {
  ticket: number;
  time_setup: number;
  time_done: number;
  /** ORDER_TYPE_* (0 buy … 7 sell stop limit). */
  type: number;
  /** ENUM_ORDER_STATE. */
  state: number;
  position_id: number;
  volume_initial: number;
  volume_current: number;
  price_open: number;
  price_stoplimit: number;
  sl: number;
  tp: number;
  symbol: string;
  comment: string;
}

export const DEAL_BUY = 0;
export const DEAL_SELL = 1;
export const DEAL_BALANCE = 2;
export const DEAL_CREDIT = 3;

const DEAL_TYPE_LABELS: Record<number, string> = {
  0: 'Buy',
  1: 'Sell',
  2: 'Balance',
  3: 'Credit',
  4: 'Charge',
  5: 'Correction',
  6: 'Bonus',
  7: 'Commission',
  8: 'Daily commission',
  9: 'Monthly commission',
  10: 'Daily agent commission',
  11: 'Monthly agent commission',
  12: 'Interest',
  13: 'Cancelled buy',
  14: 'Cancelled sell',
  15: 'Dividend',
  16: 'Franked dividend',
  17: 'Tax',
};

const COMMISSION_DEAL_TYPES = new Set([7, 8, 9, 10, 11]);

export function dealTypeLabel(type: number): string {
  return DEAL_TYPE_LABELS[type] ?? `Deal type ${type}`;
}

/** Deposits and withdrawals are balance deals; their sign tells which. */
export function balanceDealLabel(deal: Pick<HistoryDeal, 'type' | 'profit'>): string {
  if (deal.type === DEAL_BALANCE) return deal.profit >= 0 ? 'Deposit' : 'Withdrawal';
  return dealTypeLabel(deal.type);
}

const DEAL_ENTRY_LABELS: Record<number, string> = { 0: 'in', 1: 'out', 2: 'in/out', 3: 'out by' };

export function dealEntryLabel(entry: number): string {
  return DEAL_ENTRY_LABELS[entry] ?? `entry ${entry}`;
}

export function isTradeDeal(deal: Pick<HistoryDeal, 'type'>): boolean {
  return deal.type === DEAL_BUY || deal.type === DEAL_SELL;
}

const ORDER_STATE_LABELS: Record<number, string> = {
  0: 'Started',
  1: 'Placed',
  2: 'Cancelled',
  3: 'Partially filled',
  4: 'Filled',
  5: 'Rejected',
  6: 'Expired',
  7: 'Being placed',
  8: 'Being modified',
  9: 'Being cancelled',
};

export function orderStateLabel(state: number): string {
  return ORDER_STATE_LABELS[state] ?? `State ${state}`;
}

export interface HistorySummary {
  deposit: number;
  /** Negative or zero. */
  withdrawal: number;
  credit: number;
  /** Profit of buy / sell deals. */
  profit: number;
  swap: number;
  /** Commission charged on deals plus separate commission deals. */
  commission: number;
  fee: number;
  /** Charges, corrections, bonuses, interest, dividends, taxes. */
  other: number;
  /** Everything that moved the balance in the period (credit is not balance). */
  balanceChange: number;
}

const round2 = (v: number) => Math.round(v * 100) / 100;

export function summarizeDeals(deals: readonly HistoryDeal[]): HistorySummary {
  const s = { deposit: 0, withdrawal: 0, credit: 0, profit: 0, swap: 0, commission: 0, fee: 0, other: 0 };
  for (const d of deals) {
    s.swap += d.swap;
    s.commission += d.commission;
    s.fee += d.fee;
    if (isTradeDeal(d)) s.profit += d.profit;
    else if (d.type === DEAL_BALANCE) {
      if (d.profit >= 0) s.deposit += d.profit;
      else s.withdrawal += d.profit;
    } else if (d.type === DEAL_CREDIT) s.credit += d.profit;
    else if (COMMISSION_DEAL_TYPES.has(d.type)) s.commission += d.profit;
    else s.other += d.profit;
  }
  const balanceChange = s.deposit + s.withdrawal + s.profit + s.swap + s.commission + s.fee + s.other;
  return {
    deposit: round2(s.deposit),
    withdrawal: round2(s.withdrawal),
    credit: round2(s.credit),
    profit: round2(s.profit),
    swap: round2(s.swap),
    commission: round2(s.commission),
    fee: round2(s.fee),
    other: round2(s.other),
    balanceChange: round2(balanceChange),
  };
}

export interface ClosedPosition {
  positionId: number;
  symbol: string;
  side: Side;
  /** Volume closed in the period. */
  volume: number;
  /** Undefined when the position was opened before the period. */
  openTime?: number;
  openPrice?: number;
  closeTime: number;
  /** Volume-weighted average of the closing deals. */
  closePrice: number;
  profit: number;
  swap: number;
  commission: number;
  fee: number;
  /** profit + swap + commission + fee. */
  net: number;
  /** What the last closing deal was made by, when it was one of these. */
  closedBy?: 'sl' | 'tp' | 'so';
  deals: HistoryDeal[];
}

const CLOSE_REASONS: Record<number, 'sl' | 'tp' | 'so'> = { 4: 'sl', 5: 'tp', 6: 'so' };

export type HistorySort = 'time' | 'symbol' | 'profit' | 'ticket';

/** Closed positions in another order; choosing the same order again turns it round. */
export function sortClosedPositions(list: readonly ClosedPosition[], by: HistorySort, reversed: boolean): ClosedPosition[] {
  const compare = {
    time: (a: ClosedPosition, b: ClosedPosition) => b.closeTime - a.closeTime,
    symbol: (a: ClosedPosition, b: ClosedPosition) => a.symbol.localeCompare(b.symbol) || b.closeTime - a.closeTime,
    profit: (a: ClosedPosition, b: ClosedPosition) => b.net - a.net,
    ticket: (a: ClosedPosition, b: ClosedPosition) => b.positionId - a.positionId,
  }[by];
  const sorted = [...list].sort(compare);
  return reversed ? sorted.reverse() : sorted;
}

function weightedPrice(deals: readonly HistoryDeal[]): number {
  const volume = deals.reduce((a, d) => a + d.volume, 0);
  return volume > 0 ? deals.reduce((a, d) => a + d.price * d.volume, 0) / volume : 0;
}

/**
 * Positions closed within the deals' period, rebuilt from their deals (MT5's "Positions" history).
 * A position still partly open is left out: it is on the Trade tab. If its opening deal is before
 * the period, the open time and price are unknown. Newest close first.
 */
export function closedPositions(deals: readonly HistoryDeal[]): ClosedPosition[] {
  const byPosition = new Map<number, HistoryDeal[]>();
  for (const d of deals) {
    if (!isTradeDeal(d) || !d.position_id) continue;
    const list = byPosition.get(d.position_id);
    if (list) list.push(d);
    else byPosition.set(d.position_id, [d]);
  }

  const result: ClosedPosition[] = [];
  for (const [positionId, list] of byPosition) {
    const ins = list.filter((d) => d.entry === 0);
    const outs = list.filter((d) => d.entry !== 0);
    if (outs.length === 0) continue;
    const inVolume = ins.reduce((a, d) => a + d.volume, 0);
    const outVolume = outs.reduce((a, d) => a + d.volume, 0);
    if (ins.length > 0 && outVolume < inVolume - 1e-9) continue;

    // The opening deal's direction is the position's side; a closing deal goes the other way.
    const side: Side = ins.length > 0 ? (ins[0]!.type === DEAL_BUY ? 'buy' : 'sell') : outs[0]!.type === DEAL_SELL ? 'buy' : 'sell';
    const sum = (field: 'profit' | 'swap' | 'commission' | 'fee', from: readonly HistoryDeal[]) =>
      round2(from.reduce((a, d) => a + d[field], 0));
    const profit = sum('profit', outs);
    const swap = sum('swap', list);
    const commission = sum('commission', list);
    const fee = sum('fee', list);
    const closedBy = CLOSE_REASONS[outs.reduce((a, d) => (d.time >= a.time ? d : a)).reason ?? -1];
    result.push({
      positionId,
      symbol: list[0]!.symbol,
      side,
      volume: Number(outVolume.toFixed(8)),
      ...(ins.length > 0 ? { openTime: Math.min(...ins.map((d) => d.time)), openPrice: weightedPrice(ins) } : {}),
      closeTime: Math.max(...outs.map((d) => d.time)),
      closePrice: weightedPrice(outs),
      profit,
      swap,
      commission,
      fee,
      net: round2(profit + swap + commission + fee),
      ...(closedBy ? { closedBy } : {}),
      deals: [...list].sort((a, b) => a.time - b.time),
    });
  }
  return result.sort((a, b) => b.closeTime - a.closeTime);
}

/** Symbols that appear in the deals, sorted, without the empty symbol of balance operations. */
export function historySymbols(deals: readonly Pick<HistoryDeal, 'symbol'>[]): string[] {
  return [...new Set(deals.map((d) => d.symbol).filter(Boolean))].sort();
}

export type PeriodId = 'today' | 'week' | 'month' | 'quarter' | 'custom';

export const PERIOD_LABELS: Record<PeriodId, string> = {
  today: 'Today',
  week: 'Last week',
  month: 'Last month',
  quarter: 'Last 3 months',
  custom: 'Custom',
};

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * A preset period ending now. "Today" starts at the device's local midnight; the others are the
 * last 7, 30 and 90 days. The gateway moves the range onto the trade server's clock.
 */
export function periodRange(period: Exclude<PeriodId, 'custom'>, now: Date): { from: Date; to: Date } {
  const to = new Date(now.getTime());
  if (period === 'today') {
    const from = new Date(now.getTime());
    from.setHours(0, 0, 0, 0);
    return { from, to };
  }
  const days = period === 'week' ? 7 : period === 'month' ? 30 : 90;
  return { from: new Date(now.getTime() - days * DAY_MS), to };
}

/** A custom range of whole local days, from the start of `from` to the end of `to`. */
export function customRange(from: Date, to: Date): { from: Date; to: Date } {
  if (from.getTime() > to.getTime()) return customRange(to, from);
  const start = new Date(from.getTime());
  start.setHours(0, 0, 0, 0);
  const end = new Date(to.getTime());
  end.setHours(23, 59, 59, 999);
  return { from: start, to: end };
}
