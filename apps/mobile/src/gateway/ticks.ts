import { useCallback, useSyncExternalStore } from 'react';
import { tickDirection, type Direction } from '@mt5/trading-core';

import type { Tick, WatchedSymbol } from './types';

export interface Quote {
  bid: number;
  ask: number;
  /** Trade-server clock, seconds. */
  time: number;
  bidDir: Direction;
  askDir: Direction;
  /** Highest and lowest bid today, and the change since the previous close in percent. */
  high?: number;
  low?: number;
  change?: number;
}

/**
 * Latest quote per symbol, outside React state so a tick re-renders only the rows that show
 * that symbol. A side keeps its last direction (colour) until its price moves again.
 */
export class QuoteStore {
  private quotes = new Map<string, Quote>();
  private listeners = new Map<string, Set<() => void>>();

  get(symbol: string): Quote | undefined {
    return this.quotes.get(symbol);
  }

  subscribe(symbol: string, listener: () => void): () => void {
    let set = this.listeners.get(symbol);
    if (!set) {
      set = new Set();
      this.listeners.set(symbol, set);
    }
    set.add(listener);
    return () => set.delete(listener);
  }

  /** Initial values from the symbol list; does not overwrite the prices of newer ticks. */
  seed(symbols: WatchedSymbol[]): void {
    for (const s of symbols) {
      const current = this.quotes.get(s.name);
      const day = { high: s.bidhigh, low: s.bidlow, change: s.price_change };
      const next: Quote =
        current && current.time >= s.time
          ? { ...current, ...day }
          : { bid: s.bid, ask: s.ask, time: s.time, bidDir: current?.bidDir ?? 'none', askDir: current?.askDir ?? 'none', ...day };
      this.quotes.set(s.name, next);
      this.notify(s.name);
    }
  }

  update(ticks: Record<string, Tick>): void {
    for (const [symbol, tick] of Object.entries(ticks)) {
      const prev = this.quotes.get(symbol);
      const bidMove = tickDirection(prev?.bid, tick.bid);
      const askMove = tickDirection(prev?.ask, tick.ask);
      this.quotes.set(symbol, {
        bid: tick.bid,
        ask: tick.ask,
        time: tick.time,
        bidDir: bidMove === 'none' ? (prev?.bidDir ?? 'none') : bidMove,
        askDir: askMove === 'none' ? (prev?.askDir ?? 'none') : askMove,
        high: tick.bidhigh ?? prev?.high,
        low: tick.bidlow ?? prev?.low,
        change: tick.price_change ?? prev?.change,
      });
      this.notify(symbol);
    }
  }

  clear(): void {
    const symbols = [...this.quotes.keys()];
    this.quotes.clear();
    symbols.forEach((s) => this.notify(s));
  }

  private notify(symbol: string): void {
    this.listeners.get(symbol)?.forEach((l) => l());
  }
}

export function useQuote(store: QuoteStore, symbol: string): Quote | undefined {
  const subscribe = useCallback((listener: () => void) => store.subscribe(symbol, listener), [store, symbol]);
  const get = useCallback(() => store.get(symbol), [store, symbol]);
  return useSyncExternalStore(subscribe, get, get);
}
