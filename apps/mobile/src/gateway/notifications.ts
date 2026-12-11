import { useSyncExternalStore } from 'react';

import type { AppNotification } from './types';

/**
 * Unread count and arrivals of gateway notifications. A list on screen reloads through
 * `subscribeArrivals`, not on every change of the count.
 */
export class NotificationStore {
  private unread = 0;
  private version = 0;
  private listeners = new Set<() => void>();

  getUnread = (): number => this.unread;

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  /** Calls `listener` only when notifications arrived, not when just the unread count changed. */
  subscribeArrivals = (listener: () => void): (() => void) => {
    let seen = this.version;
    return this.subscribe(() => {
      if (this.version === seen) return;
      seen = this.version;
      listener();
    });
  };

  /** A new notification came in on the stream. */
  arrive(_item: AppNotification): void {
    this.unread += 1;
    this.version += 1;
    this.notify();
  }

  /** The gateway's count. A rise means notifications came while the stream was down: lists reload. */
  setUnread(count: number): void {
    if (count === this.unread) return;
    if (count > this.unread) this.version += 1;
    this.unread = count;
    this.notify();
  }

  clear(): void {
    this.unread = 0;
    this.version += 1;
    this.notify();
  }

  private notify(): void {
    this.listeners.forEach((l) => l());
  }
}

export function useUnreadCount(store: NotificationStore): number {
  return useSyncExternalStore(store.subscribe, store.getUnread, store.getUnread);
}
