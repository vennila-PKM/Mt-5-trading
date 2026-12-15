import Ionicons from '@expo/vector-icons/Ionicons';
import { router, useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { Alert, FlatList, Pressable, RefreshControl, StyleSheet, Text, View } from 'react-native';

import { LoadError } from '@/components/LoadError';
import { QuoteRow } from '@/components/QuoteRow';
import { Button, EmptyState } from '@/components/ui';
import { errorMessage } from '@/gateway/client';
import { useGateway } from '@/gateway/GatewayProvider';
import type { WatchedSymbol } from '@/gateway/types';
import { usePalette } from '@/theme/colors';

export default function QuotesScreen() {
  const c = usePalette();
  const { ready, config, client, quotes, streamState, setStreamSymbols } = useGateway();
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

  // Tapping a quote offers what to do with the symbol, as trading terminals do.
  const openMenu = useCallback((s: WatchedSymbol) => {
    // Android shows at most three buttons; tapping outside the dialog cancels.
    Alert.alert(
      s.name,
      s.description,
      [
        { text: 'Details', onPress: () => router.push({ pathname: '/symbols/[name]', params: { name: s.name } }) },
        { text: 'Chart', onPress: () => router.navigate({ pathname: '/chart', params: { symbol: s.name } }) },
        { text: 'New order', onPress: () => router.push({ pathname: '/trade/new', params: { symbol: s.name } }) },
      ],
      { cancelable: true },
    );
  }, []);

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
      <View style={[styles.toolbar, { borderBottomColor: c.border }]}>
        <Text style={[styles.status, { color: streamState === 'open' ? c.textMuted : c.warning }]}>
          {streamState === 'open' ? 'Live' : streamState === 'unauthorized' ? 'Token rejected' : 'Connecting…'}
        </Text>
        <Pressable accessibilityLabel="Add symbol" hitSlop={10} onPress={() => router.push('/symbols/add')}>
          <Ionicons name="add" size={26} color={c.accent} />
        </Pressable>
      </View>
      <LoadError message={error} onRetry={load} />
      <FlatList
        data={symbols}
        keyExtractor={(s) => s.name}
        renderItem={({ item }) => <QuoteRow symbol={item} onPress={openMenu} onLongPress={confirmRemove} />}
        refreshControl={<RefreshControl refreshing={loading} onRefresh={load} />}
        ListEmptyComponent={
          loading || error ? undefined : (
            <EmptyState title="No symbols" message="Market Watch is empty. Add symbols with the + button." />
          )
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
});
