import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';

import { AppState } from 'react-native';

import { attachPushGateway, detachPushGateway, initPhoneNotifications, presentOnPhone, syncRemotePush } from '@/lib/phoneNotifications';

import { GatewayClient } from './client';
import { NotificationStore } from './notifications';
import * as storage from './storage';
import type { GatewayConfig, KnownAccount } from './storage';
import { GatewayStream, type StreamState } from './stream';
import { QuoteStore } from './ticks';
import { TradeStore } from './trade';
import type { Account } from './types';

interface GatewayContextValue {
  /** False until saved settings have been read from secure storage. */
  ready: boolean;
  config: GatewayConfig | null;
  client: GatewayClient | null;
  streamState: StreamState | 'off';
  account: Account | null;
  knownAccounts: KnownAccount[];
  quotes: QuoteStore;
  /** Open positions and pending orders, kept live by the stream. */
  trade: TradeStore;
  /** Unread count and arrivals of price alerts and trade notifications. */
  notifications: NotificationStore;
  /** Re-read the unread count from the gateway (after reading or clearing). */
  refreshUnread(): Promise<void>;
  saveConfig(config: GatewayConfig): Promise<void>;
  clearConfig(): Promise<void>;
  /** Log the gateway's terminal into an account and remember it (without the password). */
  login(login: number, password: string, server: string): Promise<Account>;
  forgetAccount(account: KnownAccount): Promise<void>;
  refreshAccount(): Promise<void>;
  /** Reload account, positions and pending orders now (after a trade action). */
  refreshTrade(): Promise<void>;
  /** Symbols whose live ticks the app needs. */
  setStreamSymbols(names: string[]): void;
  /** Stream one more symbol without dropping the current list. */
  addStreamSymbol(name: string): void;
}

const GatewayContext = createContext<GatewayContextValue | null>(null);

export function GatewayProvider({ children }: { children: ReactNode }) {
  const [ready, setReady] = useState(false);
  const [config, setConfig] = useState<GatewayConfig | null>(null);
  const [account, setAccount] = useState<Account | null>(null);
  const [knownAccounts, setKnownAccounts] = useState<KnownAccount[]>([]);
  const [streamState, setStreamState] = useState<StreamState | 'off'>('off');
  const quotes = useMemo(() => new QuoteStore(), []);
  const trade = useMemo(() => new TradeStore(), []);
  const notifications = useMemo(() => new NotificationStore(), []);
  const accountJsonRef = useRef('');
  const streamRef = useRef<GatewayStream | null>(null);
  const symbolsRef = useRef<string[]>([]);
  const knownRef = useRef<KnownAccount[]>([]);

  const setKnown = useCallback((list: KnownAccount[]) => {
    knownRef.current = list;
    setKnownAccounts(list);
  }, []);

  useEffect(() => {
    initPhoneNotifications().catch(() => undefined);
  }, []);

  useEffect(() => {
    Promise.all([storage.loadConfig(), storage.loadKnownAccounts()])
      .then(([cfg, accounts]) => {
        setConfig(cfg);
        setKnown(accounts);
      })
      .finally(() => setReady(true));
  }, [setKnown]);

  const client = useMemo(() => (config ? new GatewayClient(config.url, config.token) : null), [config]);

  // This phone's remote push registration follows the configured gateway.
  useEffect(() => {
    attachPushGateway(client).catch(() => undefined);
  }, [client]);

  const remember = useCallback(
    async (acc: Account) => {
      const next = storage.upsertAccount(knownRef.current, { login: acc.login, server: acc.server, name: acc.name });
      setKnown(next);
      await storage.saveKnownAccounts(next);
    },
    [setKnown],
  );

  // The stream repeats the account every second; only a real change should re-render.
  const applyAccount = useCallback((acc: Account | null) => {
    const json = JSON.stringify(acc);
    if (json === accountJsonRef.current) return;
    accountJsonRef.current = json;
    setAccount(acc);
  }, []);

  const refreshAccount = useCallback(async () => {
    if (!client) return;
    try {
      applyAccount(await client.account());
    } catch {
      applyAccount(null);
    }
  }, [client, applyAccount]);

  const refreshUnread = useCallback(async () => {
    if (!client) return;
    try {
      notifications.setUnread((await client.notifications(1)).unread);
    } catch {
      // Keep the last count; the next stream connection retries.
    }
  }, [client, notifications]);

  const refreshTrade = useCallback(async () => {
    if (!client) return;
    const [positions, orders, acc] = await Promise.all([client.positions(), client.orders(), client.account()]);
    trade.setPositions(positions);
    trade.setOrders(orders);
    applyAccount(acc);
  }, [client, trade, applyAccount]);

  // One live stream per configured gateway. State from a previous gateway is reset where
  // the configuration changes (saveConfig / clearConfig), not here.
  useEffect(() => {
    if (!client || !config) return;
    let active = true;
    client
      .account()
      .then((acc) => active && applyAccount(acc))
      .catch(() => active && applyAccount(null));
    const stream = new GatewayStream(client.streamUrl(), config.token, {
      onState: (state) => {
        setStreamState(state);
        // Notifications raised while disconnected are only in the gateway's list: recount.
        if (state === 'open') refreshUnread().catch(() => undefined);
      },
      onEvent: (event) => {
        if (event.type === 'ticks') quotes.update(event.data);
        else if (event.type === 'account') applyAccount(event.data);
        else if (event.type === 'positions') trade.setPositions(event.data);
        else if (event.type === 'orders') trade.setOrders(event.data);
        else if (event.type === 'notification') {
          notifications.arrive(event.data);
          presentOnPhone(event.data).catch(() => undefined);
        }
      },
    });
    streamRef.current = stream;
    stream.setSymbols(symbolsRef.current);
    stream.start();
    // Timers stand still in the background, so check the connection as soon as the app is back.
    const appState = AppState.addEventListener('change', (state) => {
      if (state === 'active') stream.wake();
    });
    return () => {
      active = false;
      appState.remove();
      stream.stop();
      streamRef.current = null;
    };
  }, [client, config, quotes, trade, notifications, applyAccount, refreshUnread]);

  // Remember whichever account the terminal is on, so it appears in the account list.
  const accountKey = account ? `${account.login}@${account.server}` : null;
  useEffect(() => {
    if (account) remember(account).catch(() => undefined);
    // Alerts, notifications and push registrations belong to the account.
    if (account) refreshUnread().catch(() => undefined);
    if (account) syncRemotePush().catch(() => undefined);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [accountKey, remember]);

  const value = useMemo<GatewayContextValue>(
    () => ({
      ready,
      config,
      client,
      streamState,
      account,
      knownAccounts,
      quotes,
      trade,
      notifications,
      refreshUnread,
      async saveConfig(next) {
        await detachPushGateway();
        await storage.saveConfig(next);
        applyAccount(null);
        quotes.clear();
        trade.clear();
        notifications.clear();
        setConfig(next);
      },
      async clearConfig() {
        await detachPushGateway();
        await storage.clearConfig();
        applyAccount(null);
        quotes.clear();
        trade.clear();
        notifications.clear();
        setStreamState('off');
        setConfig(null);
      },
      async login(login, password, server) {
        if (!client) throw new Error('Connect to a gateway first.');
        const acc = await client.login(login, password, server);
        applyAccount(acc);
        quotes.clear();
        trade.clear();
        notifications.clear();
        return acc;
      },
      async forgetAccount(target) {
        const next = knownRef.current.filter((a) => !(a.login === target.login && a.server === target.server));
        setKnown(next);
        await storage.saveKnownAccounts(next);
      },
      refreshAccount,
      refreshTrade,
      setStreamSymbols(names) {
        symbolsRef.current = names;
        streamRef.current?.setSymbols(names);
      },
      addStreamSymbol(name) {
        if (symbolsRef.current.includes(name)) return;
        symbolsRef.current = [...symbolsRef.current, name];
        streamRef.current?.setSymbols(symbolsRef.current);
      },
    }),
    [
      ready,
      config,
      client,
      streamState,
      account,
      knownAccounts,
      quotes,
      trade,
      notifications,
      refreshUnread,
      refreshAccount,
      refreshTrade,
      applyAccount,
      setKnown,
    ],
  );

  return <GatewayContext.Provider value={value}>{children}</GatewayContext.Provider>;
}

export function useGateway(): GatewayContextValue {
  const ctx = useContext(GatewayContext);
  if (!ctx) throw new Error('useGateway must be used inside <GatewayProvider>');
  return ctx;
}
