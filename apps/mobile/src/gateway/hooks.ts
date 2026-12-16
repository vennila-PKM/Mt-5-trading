import { useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';

import { errorMessage } from './client';
import { useGateway } from './GatewayProvider';
import { submitTrade } from './submitTrade';
import type { SymbolDetails, TradeResult } from './types';

/** Connecting normally takes a moment; only say prices have stopped when it lasts. */
const NOT_LIVE_DELAY_MS = 2000;

/** True when live data has stopped arriving, so the prices on screen may be old. */
export function usePricesStopped(): boolean {
  const { config, streamState } = useGateway();
  const down = !!config && streamState !== 'open';
  const [lasting, setLasting] = useState(false);
  useEffect(() => {
    if (!down) return;
    const timer = setTimeout(() => setLasting(true), NOT_LIVE_DELAY_MS);
    return () => {
      clearTimeout(timer);
      setLasting(false);
    };
  }, [down]);
  return down && lasting;
}

/** Sends an order or a close for the current account; see `submitTrade`. `what` describes it fully. */
export function useSubmitTrade(): (what: object, send: (requestId: string) => Promise<TradeResult>) => Promise<TradeResult> {
  const { client, account } = useGateway();
  const accountKey = account ? `${account.login}@${account.server}` : '';
  return useCallback(
    (what, send) => {
      if (!client) return Promise.reject(new Error('Connect to a gateway first.'));
      return submitTrade(client, `${client.baseUrl}|${accountKey}|${JSON.stringify(what)}`, send);
    },
    [client, accountKey],
  );
}

/** Full properties of one symbol, loaded once per symbol and gateway; `retry` loads it again after an error. */
export function useSymbolDetails(name: string | undefined): { symbol: SymbolDetails | null; error: string | null; retry: () => void } {
  const { client } = useGateway();
  const [state, setState] = useState<{ key: string; symbol: SymbolDetails | null; error: string | null }>({
    key: '',
    symbol: null,
    error: null,
  });
  const key = name ?? '';
  const [attempt, setAttempt] = useState(0);
  const retry = useCallback(() => {
    setState({ key: '', symbol: null, error: null });
    setAttempt((n) => n + 1);
  }, []);

  useEffect(() => {
    if (!client || !name) return;
    let active = true;
    client
      .symbol(name)
      .then((symbol) => active && setState({ key: name, symbol, error: null }))
      .catch((err) => active && setState({ key: name, symbol: null, error: errorMessage(err) }));
    return () => {
      active = false;
    };
  }, [client, name, attempt]);

  // Never return the previous symbol's details while the next one loads.
  return state.key === key ? { symbol: state.symbol, error: state.error, retry } : { symbol: null, error: null, retry };
}

interface GatewayFeatures {
  closeBy: boolean;
  expiration: boolean;
  serverOffset: number | null;
}

/** The last answer of each connection, so a screen opened later shows its fields at once. */
const lastFeatures = new WeakMap<object, GatewayFeatures>();

/**
 * What the connected gateway supports, and the trade server's clock against the phone's, in seconds.
 * Null until it has answered.
 */
export function useGatewayFeatures(): GatewayFeatures | null {
  const { client } = useGateway();
  const [known, setKnown] = useState<{ client: object; features: GatewayFeatures } | null>(null);
  useEffect(() => {
    if (!client) return;
    let active = true;
    client
      .status()
      .then((s) => {
        const has = (f: string) => s.features?.includes(f) ?? false;
        const features = { closeBy: has('close_by'), expiration: has('expiration'), serverOffset: s.server_time_offset_s };
        lastFeatures.set(client, features);
        if (active) setKnown({ client, features });
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [client]);
  if (!client) return null;
  return known?.client === client ? known.features : (lastFeatures.get(client) ?? null);
}

export interface TradingPermission {
  /** null until known. */
  allowed: boolean | null;
  /** Why orders will be refused, for a banner. */
  reason: string | null;
}

/**
 * Whether the gateway can trade right now: the terminal's Algo Trading switch must be on, and
 * the account must allow trading (investor-password logins are read-only). Checked on focus.
 */
export function useTradingPermission(): TradingPermission {
  const { client } = useGateway();
  const [permission, setPermission] = useState<TradingPermission>({ allowed: null, reason: null });

  useFocusEffect(
    useCallback(() => {
      if (!client) return;
      let active = true;
      client
        .status()
        .then((status) => {
          if (!active) return;
          if (status.terminal && !status.terminal.trade_allowed) {
            setPermission({
              allowed: false,
              reason:
                'Algo Trading is switched off in the MT5 terminal the gateway runs, so orders will be refused. Turn it on in the terminal (toolbar button or Ctrl+E).',
            });
          } else if (status.account && !status.account.trade_allowed) {
            setPermission({
              allowed: false,
              reason: 'This account cannot trade. Accounts opened with the investor (read-only) password can only view.',
            });
          } else if (status.account && !status.account.trade_expert) {
            setPermission({
              allowed: false,
              reason: 'The broker does not allow automated trading on this account, which is how the gateway places orders.',
            });
          } else {
            setPermission({ allowed: true, reason: null });
          }
        })
        .catch(() => active && setPermission({ allowed: null, reason: null }));
      return () => {
        active = false;
      };
    }, [client]),
  );

  return permission;
}
