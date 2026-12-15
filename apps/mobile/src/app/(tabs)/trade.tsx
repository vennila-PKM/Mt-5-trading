import Ionicons from '@expo/vector-icons/Ionicons';
import { router, useFocusEffect } from 'expo-router';
import { useCallback, useMemo, useState } from 'react';
import { Pressable, RefreshControl, SectionList, StyleSheet, Text, View } from 'react-native';

import { LoadError } from '@/components/LoadError';
import { OrderRow, PositionRow, profitColor, TradingBlockedNote } from '@/components/trade';
import { Button, EmptyState, KeyValue } from '@/components/ui';
import { errorMessage } from '@/gateway/client';
import { useGateway } from '@/gateway/GatewayProvider';
import { useTradingPermission } from '@/gateway/hooks';
import { usePendingOrders, usePositions } from '@/gateway/trade';
import type { PendingOrder, Position } from '@/gateway/types';
import { formatMoney, formatPercent, formatProfit } from '@/lib/format';
import { usePalette } from '@/theme/colors';

type Section =
  | { key: 'positions'; title: string; data: Position[] }
  | { key: 'orders'; title: string; data: PendingOrder[] };

export default function TradeScreen() {
  const c = usePalette();
  const { ready, config, client, account, trade, streamState, refreshTrade } = useGateway();
  const positions = usePositions(trade);
  const orders = usePendingOrders(trade);
  const permission = useTradingPermission();
  const [digits, setDigits] = useState<Record<string, number>>({});
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);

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

  const openPosition = useCallback(
    (p: Position) => router.push({ pathname: '/trade/position/[ticket]', params: { ticket: String(p.ticket) } }),
    [],
  );
  const openOrder = useCallback(
    (o: PendingOrder) => router.push({ pathname: '/trade/order/[ticket]', params: { ticket: String(o.ticket) } }),
    [],
  );

  const sections = useMemo<Section[]>(() => {
    const list: Section[] = [];
    if (positions?.length) list.push({ key: 'positions', title: `Positions (${positions.length})`, data: positions });
    if (orders?.length) list.push({ key: 'orders', title: `Orders (${orders.length})`, data: orders });
    return list;
  }, [positions, orders]);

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

  return (
    <View style={styles.flex}>
      <View style={[styles.toolbar, { borderBottomColor: c.border }]}>
        <Text style={[styles.status, { color: streamState === 'open' ? c.textMuted : c.warning }]}>
          {streamState === 'open' ? 'Live' : streamState === 'unauthorized' ? 'Token rejected' : 'Connecting…'}
        </Text>
        <Pressable accessibilityLabel="New order" hitSlop={10} onPress={() => router.push('/trade/new')}>
          <Ionicons name="add" size={26} color={c.accent} />
        </Pressable>
      </View>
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
                <Text style={[styles.profitLabel, { color: c.textMuted }]}>Floating profit</Text>
                <Text style={[styles.profit, { color: profitColor(c, account.profit) }]}>
                  {formatProfit(account.profit)} {account.currency}
                </Text>
                <KeyValue label="Balance" value={formatMoney(account.balance)} />
                <KeyValue label="Equity" value={formatMoney(account.equity)} />
                <KeyValue label="Margin" value={formatMoney(account.margin)} />
                <KeyValue label="Free margin" value={formatMoney(account.margin_free)} />
                <KeyValue label="Margin level" value={account.margin > 0 ? formatPercent(account.margin_level) : '—'} />
              </View>
            ) : null}
          </>
        }
        renderSectionHeader={({ section }) => (
          <Text style={[styles.sectionHeader, { color: c.textMuted, backgroundColor: c.background }]}>
            {section.title.toUpperCase()}
          </Text>
        )}
        renderItem={({ item, section }) =>
          section.key === 'positions' ? (
            <PositionRow position={item as Position} digits={digits[item.symbol]} onPress={openPosition} />
          ) : (
            <OrderRow order={item as PendingOrder} digits={digits[item.symbol]} onPress={openOrder} />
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
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  toolbar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 14,
    paddingVertical: 6,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  status: { fontSize: 12 },
  summary: { paddingHorizontal: 16, paddingVertical: 12, gap: 2, borderBottomWidth: StyleSheet.hairlineWidth },
  profitLabel: { fontSize: 13 },
  profit: { fontSize: 26, fontWeight: '600', fontVariant: ['tabular-nums'], marginBottom: 6 },
  sectionHeader: { fontSize: 12, fontWeight: '600', letterSpacing: 0.6, paddingHorizontal: 16, paddingTop: 16, paddingBottom: 6 },
});
