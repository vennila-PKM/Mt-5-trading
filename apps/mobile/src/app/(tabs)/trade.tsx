import { router, Tabs, useFocusEffect } from 'expo-router';
import { useCallback, useMemo, useState } from 'react';
import { RefreshControl, SectionList, StyleSheet, Text, View } from 'react-native';

import { AddAndBell, StreamNote } from '@/components/HeaderButtons';
import { LoadError } from '@/components/LoadError';
import { ActionSheet, type SheetAction, type SheetMenu } from '@/components/Sheet';
import { SortBar } from '@/components/SortBar';
import { OrderRow, PositionRow, profitColor, SummaryLine, TradingBlockedNote } from '@/components/trade';
import { Button, EmptyState } from '@/components/ui';
import { errorMessage } from '@/gateway/client';
import { useGateway } from '@/gateway/GatewayProvider';
import { useGatewayFeatures, useTradingPermission } from '@/gateway/hooks';
import { usePendingOrders, usePositions } from '@/gateway/trade';
import { oppositePositions, orderTitle, positionTitle, useTradeActions } from '@/gateway/tradeActions';
import type { PendingOrder, Position } from '@/gateway/types';
import { formatMoney, formatPercent, formatProfit } from '@/lib/format';
import { usePalette } from '@/theme/colors';

type Section =
  | { key: 'positions'; title: string; data: Position[] }
  | { key: 'orders'; title: string; data: PendingOrder[] };

type SortId = 'symbol' | 'ticket' | 'time' | 'profit';

const SORTS: { id: SortId; label: string }[] = [
  { id: 'symbol', label: 'Symbol' },
  { id: 'ticket', label: 'Ticket' },
  { id: 'time', label: 'Time' },
  { id: 'profit', label: 'Profit' },
];

const bySymbol = (a: { symbol: string }, b: { symbol: string }) => a.symbol.localeCompare(b.symbol);
const byTicket = (a: { ticket: number }, b: { ticket: number }) => b.ticket - a.ticket;
const SORT_POSITIONS: Record<SortId, (a: Position, b: Position) => number> = {
  symbol: bySymbol,
  ticket: byTicket,
  time: (a, b) => b.time - a.time,
  profit: (a, b) => b.profit - a.profit,
};
const byPlaced = (a: PendingOrder, b: PendingOrder) => b.time_setup - a.time_setup;
/** Orders have no result yet: sorted by profit, they are listed by the time they were placed. */
const SORT_ORDERS: Record<SortId, (a: PendingOrder, b: PendingOrder) => number> = { symbol: bySymbol, ticket: byTicket, time: byPlaced, profit: byPlaced };

/** What the open menu is about. */
type Chosen = { about: 'position' | 'close_by' | 'order'; ticket: number } | null;

const headerRight = () => <AddAndBell label="New order" onAdd={() => router.push('/trade/new')} />;

const toChart = (symbol: string): SheetAction => ({
  label: 'Chart',
  icon: 'stats-chart-outline',
  onPress: () => router.navigate({ pathname: '/chart', params: { symbol } }),
});

export default function TradeScreen() {
  const c = usePalette();
  const { ready, config, client, account, trade, refreshTrade } = useGateway();
  const positions = usePositions(trade);
  const orders = usePendingOrders(trade);
  const permission = useTradingPermission();
  const features = useGatewayFeatures();
  const actions = useTradeActions();
  const [digits, setDigits] = useState<Record<string, number>>({});
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sort, setSort] = useState<{ by: SortId; reversed: boolean }>({ by: 'time', reversed: true });
  const [chosen, setChosen] = useState<Chosen>(null);

  const load = useCallback(async () => {
    if (!client) return;
    try {
      // Symbols with positions or orders are always in Market Watch, so this covers every row.
      const [, symbols] = await Promise.all([refreshTrade(), client.watchedSymbols()]);
      setDigits(Object.fromEntries(symbols.map((s) => [s.name, s.digits])));
      setError(null);
    } catch (err) {
      setError(errorMessage(err));
    }
  }, [client, refreshTrade]);

  useFocusEffect(
    useCallback(() => {
      load();
    }, [load]),
  );

  const onRefresh = useCallback(async () => {
    setRefreshing(true);
    await load();
    setRefreshing(false);
  }, [load]);

  const positionMenu = useCallback((p: Position) => setChosen({ about: 'position', ticket: p.ticket }), []);
  const orderMenu = useCallback((o: PendingOrder) => setChosen({ about: 'order', ticket: o.ticket }), []);

  const sections = useMemo<Section[]>(() => {
    const openPositions = [...(positions ?? [])].sort(SORT_POSITIONS[sort.by]);
    const pending = [...(orders ?? [])].sort(SORT_ORDERS[sort.by]);
    if (sort.reversed) {
      openPositions.reverse();
      pending.reverse();
    }
    const list: Section[] = [];
    if (openPositions.length) list.push({ key: 'positions', title: 'Positions', data: openPositions });
    if (pending.length) list.push({ key: 'orders', title: 'Orders', data: pending });
    return list;
  }, [positions, orders, sort]);

  if (!ready) return null;

  if (!config) {
    return (
      <EmptyState
        title="Not connected"
        message="Connect to your gateway to see your positions and place orders."
        action={<Button title="Connect to gateway" onPress={() => router.push('/gateway')} />}
      />
    );
  }

  const loaded = positions !== null && orders !== null;
  const blocked = permission.allowed === false || actions.busy;

  const menuFor = (): SheetMenu | null => {
    if (!chosen) return null;
    if (chosen.about === 'order') {
      const o = orders?.find((x) => x.ticket === chosen.ticket);
      if (!o) return null;
      return {
        title: orderTitle(o),
        subtitle: `#${o.ticket}`,
        actions: [
          { label: 'Modify', icon: 'create-outline', onPress: () => router.push({ pathname: '/trade/order/[ticket]', params: { ticket: String(o.ticket) } }) },
          { label: 'Delete', icon: 'trash-outline', destructive: true, disabled: blocked, onPress: () => actions.cancelOrder(o, digits[o.symbol]) },
          toChart(o.symbol),
        ],
      };
    }
    const p = positions?.find((x) => x.ticket === chosen.ticket);
    if (!p) return null;
    const opposite = features?.closeBy ? oppositePositions(p, positions, account?.margin_mode) : [];
    if (chosen.about === 'close_by') {
      return {
        title: `Close ${positionTitle(p)} by`,
        subtitle: 'What is left of the larger position stays open',
        actions: opposite.map((o) => ({
          label: `#${o.ticket}: ${positionTitle(o)}`,
          detail: `Profit ${formatProfit(o.profit)}`,
          disabled: blocked,
          onPress: () => actions.closeBy(p, o),
        })),
      };
    }
    const closeBy: SheetAction = {
      label: 'Close by',
      detail: 'Against an opposite position',
      icon: 'git-compare-outline',
      onPress: () => setChosen({ about: 'close_by', ticket: p.ticket }),
    };
    return {
      title: positionTitle(p),
      subtitle: `#${p.ticket} · ${formatProfit(p.profit)} ${account?.currency ?? ''}`,
      actions: [
        { label: 'Close position', icon: 'close-circle-outline', destructive: true, disabled: blocked, onPress: () => actions.closePosition(p, digits[p.symbol]) },
        { label: 'New order', icon: 'document-text-outline', onPress: () => router.push({ pathname: '/trade/new', params: { symbol: p.symbol } }) },
        {
          label: 'Modify position',
          detail: 'Stop loss, take profit, or close a part',
          icon: 'create-outline',
          onPress: () => router.push({ pathname: '/trade/position/[ticket]', params: { ticket: String(p.ticket) } }),
        },
        ...(opposite.length ? [closeBy] : []),
        toChart(p.symbol),
      ],
    };
  };

  return (
    <View style={styles.flex}>
      <Tabs.Screen
        options={{
          headerRight,
          headerTitle: account ? `${formatProfit(account.profit)} ${account.currency}` : 'Trade',
          headerTitleStyle: { color: account ? profitColor(c, account.profit) : c.text, fontVariant: ['tabular-nums'] },
        }}
      />
      <StreamNote />
      <SectionList<Position | PendingOrder, Section>
        sections={sections}
        keyExtractor={(item) => String(item.ticket)}
        stickySectionHeadersEnabled={false}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} />}
        ListHeaderComponent={
          <>
            <LoadError message={error} onRetry={load} />
            <TradingBlockedNote reason={permission.reason} />
            {account ? (
              <View style={[styles.summary, { borderBottomColor: c.border }]}>
                <SummaryLine label="Balance" value={formatMoney(account.balance)} />
                <SummaryLine label="Equity" value={formatMoney(account.equity)} />
                <SummaryLine label="Margin" value={formatMoney(account.margin)} />
                <SummaryLine label="Free margin" value={formatMoney(account.margin_free)} />
                <SummaryLine label="Margin level" value={account.margin > 0 ? formatPercent(account.margin_level) : '—'} />
              </View>
            ) : null}
            {(positions?.length ?? 0) > 1 || (orders?.length ?? 0) > 1 ? <SortBar options={SORTS} value={sort} onChange={setSort} /> : null}
          </>
        }
        renderSectionHeader={({ section }) => (
          <Text style={[styles.sectionHeader, { color: c.textMuted, backgroundColor: c.surface }]}>
            {section.title} ({section.data.length})
          </Text>
        )}
        renderItem={({ item, section }) =>
          section.key === 'positions' ? (
            <PositionRow position={item as Position} digits={digits[item.symbol]} onMenu={positionMenu} />
          ) : (
            <OrderRow order={item as PendingOrder} digits={digits[item.symbol]} onMenu={orderMenu} />
          )
        }
        ListEmptyComponent={
          loaded ? (
            <EmptyState
              title="No positions or orders"
              message="Open a position or place a pending order with the + button."
              action={<Button title="New order" onPress={() => router.push('/trade/new')} />}
            />
          ) : undefined
        }
      />
      <ActionSheet menu={menuFor()} onClose={() => setChosen(null)} />
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  summary: { paddingHorizontal: 16, paddingVertical: 10, gap: 3, borderBottomWidth: StyleSheet.hairlineWidth },
  sectionHeader: { fontSize: 13, fontWeight: '600', paddingHorizontal: 16, paddingVertical: 5 },
});
