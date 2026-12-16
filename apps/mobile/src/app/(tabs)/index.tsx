import { router, Tabs, useFocusEffect } from 'expo-router';
import { useCallback, useMemo, useState } from 'react';
import { Alert, FlatList, RefreshControl, StyleSheet, View } from 'react-native';

import { AddAndBell, StreamNote } from '@/components/HeaderButtons';
import { LoadError } from '@/components/LoadError';
import { QuoteRow } from '@/components/QuoteRow';
import { ActionSheet, type SheetMenu } from '@/components/Sheet';
import { Button, EmptyState } from '@/components/ui';
import { errorMessage } from '@/gateway/client';
import { useGateway } from '@/gateway/GatewayProvider';
import { usePositions } from '@/gateway/trade';
import type { WatchedSymbol } from '@/gateway/types';
import { settings, useSettings } from '@/lib/settings';

const headerRight = () => <AddAndBell label="Add symbol" onAdd={() => router.push('/symbols/add')} />;

export default function QuotesScreen() {
  const { ready, config, client, quotes, trade, setStreamSymbols } = useGateway();
  const { advancedQuotes } = useSettings();
  const positions = usePositions(trade);
  const [chosen, setChosen] = useState<WatchedSymbol | null>(null);
  const [symbols, setSymbols] = useState<WatchedSymbol[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!client) return;
    setLoading(true);
    try {
      const list = await client.watchedSymbols();
      quotes.seed(list);
      setSymbols(list);
      setStreamSymbols(list.map((s) => s.name));
      setError(null);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setLoading(false);
    }
  }, [client, quotes, setStreamSymbols]);

  // Reload whenever the tab gains focus, so symbols added elsewhere show up.
  useFocusEffect(
    useCallback(() => {
      load();
    }, [load]),
  );

  const profits = useMemo(() => {
    const map = new Map<string, number>();
    for (const p of positions ?? []) map.set(p.symbol, (map.get(p.symbol) ?? 0) + p.profit);
    return map;
  }, [positions]);

  const confirmRemove = useCallback(
    (s: WatchedSymbol) => {
      Alert.alert(s.name, 'Remove from Market Watch?', [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Remove',
          style: 'destructive',
          onPress: async () => {
            try {
              await client?.unwatch(s.name);
              await load();
            } catch (err) {
              // The terminal refuses while the symbol has open positions, orders or charts.
              Alert.alert('Could not remove', errorMessage(err));
            }
          },
        },
      ]);
    },
    [client, load],
  );

  // Tapping a quote offers what to do with the symbol, as trading terminals do.
  const menu = (s: WatchedSymbol): SheetMenu => ({
    title: s.name,
    subtitle: s.description,
    actions: [
      { label: 'New order', icon: 'document-text-outline', onPress: () => router.push({ pathname: '/trade/new', params: { symbol: s.name } }) },
      { label: 'Chart', icon: 'stats-chart-outline', onPress: () => router.navigate({ pathname: '/chart', params: { symbol: s.name } }) },
      { label: 'Properties', icon: 'information-circle-outline', onPress: () => router.push({ pathname: '/symbols/[name]', params: { name: s.name } }) },
      { label: 'Depth of Market', icon: 'layers-outline', onPress: () => router.push({ pathname: '/depth/[name]', params: { name: s.name } }) },
      {
        label: advancedQuotes ? 'Simple view mode' : 'Advanced view mode',
        icon: 'list-outline',
        onPress: () => settings.update({ advancedQuotes: !advancedQuotes }).catch(() => undefined),
      },
      { label: 'Hide', detail: 'Take it off this list', icon: 'eye-off-outline', destructive: true, onPress: () => confirmRemove(s) },
    ],
  });

  if (!ready) return null;

  if (!config) {
    return (
      <EmptyState
        title="Not connected"
        message="Connect to your gateway to see live quotes from your MT5 account."
        action={<Button title="Connect to gateway" onPress={() => router.push('/gateway')} />}
      />
    );
  }

  return (
    <View style={styles.flex}>
      <Tabs.Screen options={{ headerRight }} />
      <StreamNote />
      <LoadError message={error} onRetry={load} />
      <FlatList
        data={symbols}
        keyExtractor={(s) => s.name}
        renderItem={({ item }) => (
          <QuoteRow symbol={item} advanced={advancedQuotes} profit={profits.get(item.name)} onPress={setChosen} onLongPress={confirmRemove} />
        )}
        refreshControl={<RefreshControl refreshing={loading} onRefresh={load} />}
        ListEmptyComponent={
          loading || error ? undefined : (
            <EmptyState title="No symbols" message="Market Watch is empty. Add symbols with the + button." />
          )
        }
      />
      <ActionSheet menu={chosen ? menu(chosen) : null} onClose={() => setChosen(null)} />
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
});
