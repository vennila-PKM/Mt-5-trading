import { useCallback, useSyncExternalStore } from 'react';

import type { PendingOrder, Position } from './types';

/**
 * Open positions and pending orders, as last reported by the gateway (stream: about once a
 * second; REST after every trade action). `null` means "not loaded yet", which screens show
 * differently from an empty list. Unchanged updates do not notify, so idle screens stay idle.
 */
export class TradeStore {
  private positions: Position[] | null = null;
  private orders: PendingOrder[] | null = null;
  private positionsKey = '';
  private ordersKey = '';
  private listeners = new Set<() => void>();

  getPositions = (): Position[] | null => this.positions;
  getOrders = (): PendingOrder[] | null => this.orders;

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  setPositions(list: Position[]): void {
    const key = JSON.stringify(list);
    if (this.positions && key === this.positionsKey) return;
    this.positions = list;
    this.positionsKey = key;
    this.notify();
  }

  setOrders(list: PendingOrder[]): void {
    const key = JSON.stringify(list);
    if (this.orders && key === this.ordersKey) return;
    this.orders = list;
    this.ordersKey = key;
    this.notify();
  }

  clear(): void {
    this.positions = null;
    this.orders = null;
    this.positionsKey = '';
    this.ordersKey = '';
    this.notify();
  }

  private notify(): void {
    this.listeners.forEach((l) => l());
  }
}

export function usePositions(store: TradeStore): Position[] | null {
  return useSyncExternalStore(store.subscribe, store.getPositions, store.getPositions);
}

export function usePendingOrders(store: TradeStore): PendingOrder[] | null {
  return useSyncExternalStore(store.subscribe, store.getOrders, store.getOrders);
}

export function usePosition(store: TradeStore, ticket: number): Position | null | undefined {
  const get = useCallback(() => {
    const list = store.getPositions();
    return list === null ? undefined : (list.find((p) => p.ticket === ticket) ?? null);
  }, [store, ticket]);
  return useSyncExternalStore(store.subscribe, get, get);
}

export function usePendingOrder(store: TradeStore, ticket: number): PendingOrder | null | undefined {
  const get = useCallback(() => {
    const list = store.getOrders();
    return list === null ? undefined : (list.find((o) => o.ticket === ticket) ?? null);
  }, [store, ticket]);
  return useSyncExternalStore(store.subscribe, get, get);
}
