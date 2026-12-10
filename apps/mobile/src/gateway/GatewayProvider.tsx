import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';

import { GatewayClient } from './client';
import * as storage from './storage';
import type { GatewayConfig, KnownAccount } from './storage';
import { GatewayStream, type StreamState } from './stream';
import { QuoteStore } from './ticks';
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
  saveConfig(config: GatewayConfig): Promise<void>;
  clearConfig(): Promise<void>;
  /** Log the gateway's terminal into an account and remember it (without the password). */
  login(login: number, password: string, server: string): Promise<Account>;
  forgetAccount(account: KnownAccount): Promise<void>;
  refreshAccount(): Promise<void>;
  /** Symbols whose live ticks the app needs. */
  setStreamSymbols(names: string[]): void;
}

const GatewayContext = createContext<GatewayContextValue | null>(null);

export function GatewayProvider({ children }: { children: ReactNode }) {
  const [ready, setReady] = useState(false);
  const [config, setConfig] = useState<GatewayConfig | null>(null);
  const [account, setAccount] = useState<Account | null>(null);
  const [knownAccounts, setKnownAccounts] = useState<KnownAccount[]>([]);
  const [streamState, setStreamState] = useState<StreamState | 'off'>('off');
  const quotes = useMemo(() => new QuoteStore(), []);
  const streamRef = useRef<GatewayStream | null>(null);
  const symbolsRef = useRef<string[]>([]);
  const knownRef = useRef<KnownAccount[]>([]);

  const setKnown = useCallback((list: KnownAccount[]) => {
    knownRef.current = list;
    setKnownAccounts(list);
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

  const remember = useCallback(
    async (acc: Account) => {
      const next = storage.upsertAccount(knownRef.current, { login: acc.login, server: acc.server, name: acc.name });
      setKnown(next);
      await storage.saveKnownAccounts(next);
    },
    [setKnown],
  );

  const refreshAccount = useCallback(async () => {
    if (!client) return;
    try {
      const acc = await client.account();
      setAccount(acc);
    } catch {
      setAccount(null);
    }
  }, [client]);

  // One live stream per configured gateway. State from a previous gateway is reset where
  // the configuration changes (saveConfig / clearConfig), not here.
  useEffect(() => {
    if (!client || !config) return;
    let active = true;
    client
      .account()
      .then((acc) => active && setAccount(acc))
      .catch(() => active && setAccount(null));
    const stream = new GatewayStream(client.streamUrl(), config.token, {
      onState: setStreamState,
      onEvent: (event) => {
        if (event.type === 'ticks') quotes.update(event.data);
        else if (event.type === 'account') setAccount(event.data);
      },
    });
    streamRef.current = stream;
    stream.setSymbols(symbolsRef.current);
    stream.start();
    return () => {
      active = false;
      stream.stop();
      streamRef.current = null;
    };
  }, [client, config, quotes]);

  // Remember whichever account the terminal is on, so it appears in the account list.
  const accountKey = account ? `${account.login}@${account.server}` : null;
  useEffect(() => {
    if (account) remember(account).catch(() => undefined);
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
      async saveConfig(next) {
        await storage.saveConfig(next);
        setAccount(null);
        quotes.clear();
        setConfig(next);
      },
      async clearConfig() {
        await storage.clearConfig();
        setAccount(null);
        quotes.clear();
        setStreamState('off');
        setConfig(null);
      },
      async login(login, password, server) {
        if (!client) throw new Error('Connect to a gateway first.');
        const acc = await client.login(login, password, server);
        setAccount(acc);
        quotes.clear();
        return acc;
      },
      async forgetAccount(target) {
        const next = knownRef.current.filter((a) => !(a.login === target.login && a.server === target.server));
        setKnown(next);
        await storage.saveKnownAccounts(next);
      },
      refreshAccount,
      setStreamSymbols(names) {
        symbolsRef.current = names;
        streamRef.current?.setSymbols(names);
      },
    }),
    [ready, config, client, streamState, account, knownAccounts, quotes, refreshAccount, setKnown],
  );

  return <GatewayContext.Provider value={value}>{children}</GatewayContext.Provider>;
}

export function useGateway(): GatewayContextValue {
  const ctx = useContext(GatewayContext);
  if (!ctx) throw new Error('useGateway must be used inside <GatewayProvider>');
  return ctx;
}
