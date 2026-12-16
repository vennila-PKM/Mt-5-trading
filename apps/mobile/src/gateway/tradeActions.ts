import { useCallback, useState } from 'react';
import { Alert } from 'react-native';
import { formatPrice, ORDER_TYPE_LABELS, orderTypeFromMt5, positionSide, UnconfirmedTradeError } from '@mt5/trading-core';

import { formatProfit } from '@/lib/format';
import { settings } from '@/lib/settings';

import { errorMessage } from './client';
import { useGateway } from './GatewayProvider';
import { useSubmitTrade } from './hooks';
import { MARGIN_MODE_HEDGING, type PendingOrder, type Position } from './types';

const money = (digits: number | undefined, p: number) => (digits === undefined ? String(p) : formatPrice(p, digits));

/** "EURUSD, buy 0.1" */
export function positionTitle(p: Position): string {
  return `${p.symbol}, ${positionSide(p.type)} ${p.volume}`;
}

/** "EURUSD, buy limit 0.1" */
export function orderTitle(o: PendingOrder): string {
  const type = orderTypeFromMt5(o.type);
  return `${o.symbol}, ${type ? ORDER_TYPE_LABELS[type].toLowerCase() : 'order'} ${o.volume_current}`;
}

/** Positions that can close this one: the same symbol, the other side. Only hedging accounts have them. */
export function oppositePositions(p: Position, all: readonly Position[] | null, marginMode: number | undefined): Position[] {
  if (marginMode !== MARGIN_MODE_HEDGING) return [];
  return (all ?? []).filter((o) => o.symbol === p.symbol && o.type !== p.type);
}

/**
 * Closing, cancelling and modifying from lists and the chart. Each asks before it does something
 * that cannot be undone, reports a refusal in a dialog, and reloads positions and orders after.
 */
export function useTradeActions() {
  const { client, account, refreshTrade } = useGateway();
  const submit = useSubmitTrade();
  const [busy, setBusy] = useState(false);

  /** True when it was done. */
  const run = useCallback(
    async (failure: string, action: () => Promise<unknown>): Promise<boolean> => {
      setBusy(true);
      try {
        await action();
        return true;
      } catch (err) {
        Alert.alert(err instanceof UnconfirmedTradeError ? 'Not confirmed' : failure, errorMessage(err));
        return false;
      } finally {
        setBusy(false);
        refreshTrade().catch(() => undefined);
      }
    },
    [refreshTrade],
  );

  const closePosition = useCallback(
    (p: Position, digits?: number) => {
      if (!client) return;
      Alert.alert(
        `Close ${positionTitle(p)}?`,
        `At market, about ${money(digits, p.price_current)}. Current profit ${formatProfit(p.profit)} ${account?.currency ?? ''}.\nThe trade server decides the fill price.`,
        [
          { text: 'Cancel', style: 'cancel' },
          {
            text: 'Close',
            style: 'destructive',
            onPress: () =>
              run('Position not closed', () =>
                // The volume is part of the key: closing what is left after a partial close is a new close.
                submit({ close: p.ticket, of: p.volume, volume: null }, (requestId) =>
                  client.closePosition(p.ticket, requestId, undefined, settings.get().trading.deviation ?? undefined),
                ),
              ),
          },
        ],
      );
    },
    [client, account?.currency, run, submit],
  );

  const closeBy = useCallback(
    (p: Position, opposite: Position) => {
      if (!client) return;
      const left = Math.abs(p.volume - opposite.volume);
      const larger = p.volume > opposite.volume ? p : opposite;
      Alert.alert(
        `Close ${positionTitle(p)} by ${positionSide(opposite.type)} ${opposite.volume}?`,
        `Position #${p.ticket} is closed by position #${opposite.ticket}. ${
          left > 1e-9 ? `${Number(left.toFixed(8))} lots of the ${positionSide(larger.type)} position stay open.` : 'Nothing stays open.'
        }`,
        [
          { text: 'Cancel', style: 'cancel' },
          {
            text: 'Close',
            style: 'destructive',
            onPress: () =>
              run('Positions not closed', () =>
                submit({ closeBy: [p.ticket, opposite.ticket], of: [p.volume, opposite.volume] }, (requestId) =>
                  client.closePositionBy(p.ticket, opposite.ticket, requestId),
                ),
              ),
          },
        ],
      );
    },
    [client, run, submit],
  );

  const cancelOrder = useCallback(
    (o: PendingOrder, digits?: number) => {
      if (!client) return;
      Alert.alert(`Delete order #${o.ticket}?`, `${orderTitle(o)} at ${money(digits, o.price_open)}`, [
        { text: 'Keep', style: 'cancel' },
        { text: 'Delete', style: 'destructive', onPress: () => run('Order not deleted', () => client.cancelOrder(o.ticket)) },
      ]);
    },
    [client, run],
  );

  const modifyPosition = useCallback(
    async (p: Position, sl: number, tp: number) => !!client && run('Position not modified', () => client.modifyPosition(p.ticket, sl, tp)),
    [client, run],
  );

  /** The order keeps its expiration. */
  const modifyOrder = useCallback(
    async (o: PendingOrder, change: { price: number; sl: number; tp: number; stoplimit?: number }) =>
      !!client && run('Order not modified', () => client.modifyOrder(o.ticket, change)),
    [client, run],
  );

  return { busy, closePosition, closeBy, cancelOrder, modifyPosition, modifyOrder };
}
