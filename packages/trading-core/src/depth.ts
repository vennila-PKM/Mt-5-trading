/** Depth of market (the order book), as MT5 `market_book_get` reports it. */

/** MT5 `BOOK_TYPE_*` values. */
export const BOOK_TYPE_SELL = 1;
export const BOOK_TYPE_BUY = 2;
export const BOOK_TYPE_SELL_MARKET = 3;
export const BOOK_TYPE_BUY_MARKET = 4;

/** One entry of `market_book_get`. */
export interface BookLevel {
  type: number;
  price: number;
  volume: number;
  /** Volume with greater accuracy; preferred when present. */
  volume_dbl?: number;
}

export interface DepthRow {
  side: 'sell' | 'buy';
  /** True for a market order (no limit price) in the book. */
  market: boolean;
  price: number;
  volume: number;
  /** Volume of this row and every row closer to the spread on the same side. */
  cumulative: number;
}

export interface DepthBook {
  /** Sell side, highest price first: the best ask is the last row, next to the spread. */
  asks: DepthRow[];
  /** Buy side, best (highest) bid first. */
  bids: DepthRow[];
  bestAsk?: number;
  bestBid?: number;
  /** Total volume on each side. */
  askVolume: number;
  bidVolume: number;
  /** Largest single-row volume and largest cumulative volume, for scaling volume bars. */
  maxVolume: number;
  maxCumulative: number;
}

function levelVolume(level: BookLevel): number {
  const v = level.volume_dbl;
  return v !== undefined && Number.isFinite(v) && v > 0 ? v : level.volume;
}

/**
 * Arranges raw book entries into a ladder: asks above the spread, bids below it, each with a
 * running total from the spread outwards. Entries at the same side and price are combined;
 * market orders, which have no price, are placed next to the spread. Unknown types are ignored.
 */
export function buildDepth(levels: readonly BookLevel[]): DepthBook {
  const merged = new Map<string, DepthRow>();
  for (const level of levels) {
    const isSell = level.type === BOOK_TYPE_SELL || level.type === BOOK_TYPE_SELL_MARKET;
    const isBuy = level.type === BOOK_TYPE_BUY || level.type === BOOK_TYPE_BUY_MARKET;
    if (!isSell && !isBuy) continue;
    const volume = levelVolume(level);
    if (!(volume > 0)) continue;
    const market = level.type === BOOK_TYPE_SELL_MARKET || level.type === BOOK_TYPE_BUY_MARKET;
    const side = isSell ? 'sell' : 'buy';
    const key = `${side}|${market ? 'm' : level.price}`;
    const row = merged.get(key);
    if (row) row.volume += volume;
    else merged.set(key, { side, market, price: market ? 0 : level.price, volume, cumulative: 0 });
  }

  const rows = [...merged.values()];
  // Both sides ordered from the spread outwards: market first, then by price.
  const asks = rows.filter((r) => r.side === 'sell').sort((a, b) => Number(b.market) - Number(a.market) || a.price - b.price);
  const bids = rows.filter((r) => r.side === 'buy').sort((a, b) => Number(b.market) - Number(a.market) || b.price - a.price);

  const accumulate = (side: DepthRow[]) => {
    let total = 0;
    for (const row of side) {
      total += row.volume;
      row.cumulative = total;
    }
    return total;
  };
  const askVolume = accumulate(asks);
  const bidVolume = accumulate(bids);

  const all = [...asks, ...bids];
  const bestAsk = asks.find((r) => !r.market)?.price;
  const bestBid = bids.find((r) => !r.market)?.price;
  return {
    asks: [...asks].reverse(),
    bids,
    bestAsk,
    bestBid,
    askVolume,
    bidVolume,
    maxVolume: all.reduce((m, r) => Math.max(m, r.volume), 0),
    maxCumulative: Math.max(askVolume, bidVolume),
  };
}

/** Book volume with thousands separators and at most two decimals: 2500000 → "2,500,000". */
export function formatBookVolume(volume: number): string {
  const fixed = (Math.round(volume * 100) / 100).toFixed(2).replace(/\.?0+$/, '');
  const [whole = '0', frac] = fixed.split('.');
  const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return frac ? `${grouped}.${frac}` : grouped;
}
