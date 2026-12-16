import { router, useFocusEffect } from 'expo-router';
import { useCallback, useMemo, useRef, useState } from 'react';
import { FlatList, RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native';
import {
  closedPositions,
  customRange,
  historySymbols,
  isTradeDeal,
  PERIOD_LABELS,
  periodRange,
  sortClosedPositions,
  summarizeDeals,
  type ClosedPosition,
  type HistoryDeal,
  type HistoryOrder,
  type HistorySort,
  type PeriodId,
} from '@mt5/trading-core';

import { SortBar } from '@/components/SortBar';
import { DateField } from '@/components/DateField';
import { ClosedPositionRow, DealRow, HistoryOrderRow, HistorySummaryCard, type DigitsMap } from '@/components/history';
import { Button, Chip, EmptyState, Note, SectionHeader, Segmented } from '@/components/ui';
import { LoadError } from '@/components/LoadError';
import { errorMessage } from '@/gateway/client';
import { useGateway } from '@/gateway/GatewayProvider';
import { usePalette } from '@/theme/colors';

type ViewId = 'positions' | 'orders' | 'deals';

const VIEWS: { id: ViewId; label: string }[] = [
  { id: 'positions', label: 'Positions' },
  { id: 'orders', label: 'Orders' },
  { id: 'deals', label: 'Deals' },
];

const SORTS: { id: HistorySort; label: string }[] = [
  { id: 'time', label: 'Time' },
  { id: 'symbol', label: 'Symbol' },
  { id: 'profit', label: 'Profit' },
  { id: 'ticket', label: 'Ticket' },
];

const PERIODS: PeriodId[] = ['today', 'week', 'month', 'quarter', 'custom'];

const EMPTY_TEXT: Record<ViewId, string> = {
  positions: 'No positions were closed in this period.',
  orders: 'No orders were filled, cancelled or expired in this period.',
  deals: 'No deals in this period.',
};

type Item =
  | { key: string; kind: 'position'; value: ClosedPosition }
  | { key: string; kind: 'order'; value: HistoryOrder }
  | { key: string; kind: 'deal'; value: HistoryDeal };

const DAY_MS = 24 * 60 * 60 * 1000;

export default function HistoryScreen() {
  const c = usePalette();
  const { ready, config, client, account } = useGateway();
  const [view, setView] = useState<ViewId>('positions');
  const [period, setPeriod] = useState<PeriodId>('week');
  const [customFrom, setCustomFrom] = useState(() => new Date(Date.now() - 30 * DAY_MS));
  const [customTo, setCustomTo] = useState(() => new Date());
  const [symbol, setSymbol] = useState<string | null>(null);
  const [sort, setSort] = useState<{ by: HistorySort; reversed: boolean }>({ by: 'time', reversed: false });
  const [data, setData] = useState<{ deals: HistoryDeal[]; orders: HistoryOrder[] } | null>(null);
  const [digits, setDigits] = useState<DigitsMap>({});
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const requestRef = useRef(0);
  const digitsRef = useRef<DigitsMap>({});

  // Prices are shown with each symbol's digits; look up the ones not seen yet.
  const loadDigits = useCallback(
    async (symbols: string[]) => {
      if (!client) return;
      const missing = symbols.filter((s) => !(s in digitsRef.current));
      if (missing.length === 0) return;
      const found = await Promise.allSettled(missing.map((s) => client.symbol(s)));
      const next = { ...digitsRef.current };
      found.forEach((r, i) => {
        if (r.status === 'fulfilled') next[missing[i]!] = r.value.digits;
      });
      digitsRef.current = next;
      setDigits(next);
    },
    [client],
  );

  const load = useCallback(async () => {
    if (!client) return;
    const id = ++requestRef.current;
    const range = period === 'custom' ? customRange(customFrom, customTo) : periodRange(period, new Date());
    setLoading(true);
    try {
      const [deals, orders] = await Promise.all([client.historyDeals(range.from, range.to), client.historyOrders(range.from, range.to)]);
      if (id !== requestRef.current) return; // a newer request replaced this one
      setData({
        deals: [...deals].sort((a, b) => b.time - a.time),
        orders: [...orders].sort((a, b) => b.time_done - a.time_done),
      });
      setError(null);
      loadDigits(historySymbols([...deals, ...orders])).catch(() => undefined);
    } catch (err) {
      if (id === requestRef.current) setError(errorMessage(err));
    } finally {
      if (id === requestRef.current) setLoading(false);
    }
  }, [client, period, customFrom, customTo, loadDigits]);

  // Reload on focus, and whenever the period changes (load changes with it).
  useFocusEffect(
    useCallback(() => {
      load();
    }, [load]),
  );

  const symbols = useMemo(() => (data ? historySymbols([...data.deals, ...data.orders]) : []), [data]);
  const activeSymbol = symbol && symbols.includes(symbol) ? symbol : null;

  const { items, summary } = useMemo(() => {
    if (!data) return { items: [] as Item[], summary: null };
    const deals = activeSymbol ? data.deals.filter((d) => d.symbol === activeSymbol) : data.deals;
    const orders = activeSymbol ? data.orders.filter((o) => o.symbol === activeSymbol) : data.orders;
    let list: Item[];
    if (view === 'positions') {
      list = sortClosedPositions(closedPositions(deals), sort.by, sort.reversed).map((p) => ({ key: `p${p.positionId}`, kind: 'position', value: p }));
    } else if (view === 'orders') {
      list = orders.map((o) => ({ key: `o${o.ticket}`, kind: 'order', value: o }));
    } else {
      list = deals.map((d) => ({ key: `d${d.ticket}`, kind: 'deal', value: d }));
    }
    return { items: list, summary: summarizeDeals(deals) };
  }, [data, view, activeSymbol, sort]);

  // Market orders carry no price; their deal has the fill price.
  const fillPrices = useMemo(() => {
    const map = new Map<number, number>();
    data?.deals.forEach((d) => {
      if (isTradeDeal(d) && d.order && !map.has(d.order)) map.set(d.order, d.price);
    });
    return map;
  }, [data]);

  if (!ready) return null;

  if (!config) {
    return (
      <EmptyState
        title="Not connected"
        message="Connect to your gateway to see your account history."
        action={<Button title="Connect to gateway" onPress={() => router.push('/gateway')} />}
      />
    );
  }

  const header = (
    <View style={styles.header}>
      <Segmented options={VIEWS} value={view} onChange={setView} />
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chips}>
        {PERIODS.map((p) => (
          <Chip key={p} label={PERIOD_LABELS[p]} selected={p === period} onPress={() => setPeriod(p)} />
        ))}
      </ScrollView>
      {period === 'custom' ? (
        <View style={styles.dates}>
          <DateField label="From" value={customFrom} onChange={setCustomFrom} maximumDate={new Date()} />
          <DateField label="To" value={customTo} onChange={setCustomTo} maximumDate={new Date()} />
        </View>
      ) : null}
      {symbols.length > 0 ? (
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chips}>
          <Chip label="All symbols" selected={activeSymbol === null} onPress={() => setSymbol(null)} />
          {symbols.map((s) => (
            <Chip key={s} label={s} selected={s === activeSymbol} onPress={() => setSymbol(s)} />
          ))}
        </ScrollView>
      ) : null}
      {view === 'positions' && items.length > 1 ? (
        <SortBar options={SORTS} value={sort} onChange={setSort} />
      ) : null}
      <LoadError message={error} onRetry={load} />
    </View>
  );

  return (
    <FlatList
      data={items}
      keyExtractor={(item) => item.key}
      renderItem={({ item }) =>
        item.kind === 'position' ? (
          <ClosedPositionRow position={item.value} digits={digits} />
        ) : item.kind === 'order' ? (
          <HistoryOrderRow order={item.value} digits={digits} fillPrice={fillPrices.get(item.value.ticket)} />
        ) : (
          <DealRow deal={item.value} digits={digits} />
        )
      }
      ListHeaderComponent={header}
      ListEmptyComponent={data && !loading ? <Text style={[styles.empty, { color: c.textMuted }]}>{EMPTY_TEXT[view]}</Text> : undefined}
      ListFooterComponent={
        data && summary ? (
          <View style={styles.footer}>
            <SectionHeader title={activeSymbol ? `Results · ${activeSymbol}` : 'Results for the period'} />
            <HistorySummaryCard summary={summary} currency={account?.currency} symbolFiltered={activeSymbol !== null} />
            <View style={styles.pad}>
              <Note>Times are the trade server&apos;s clock. Open positions and pending orders are on the Trade tab.</Note>
            </View>
          </View>
        ) : undefined
      }
      refreshControl={<RefreshControl refreshing={loading} onRefresh={load} />}
    />
  );
}

const styles = StyleSheet.create({
  header: { gap: 12, paddingTop: 12, paddingBottom: 12 },
  chips: { gap: 8, paddingHorizontal: 16 },
  dates: { flexDirection: 'row', gap: 12, paddingHorizontal: 16 },
  pad: { paddingHorizontal: 16 },
  empty: { textAlign: 'center', padding: 24, fontSize: 14 },
  footer: { gap: 12, paddingBottom: 24 },
});
