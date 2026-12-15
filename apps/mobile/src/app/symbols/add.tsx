import Ionicons from '@expo/vector-icons/Ionicons';
import { useEffect, useState } from 'react';
import { ActivityIndicator, FlatList, Pressable, StyleSheet, TextInput, View } from 'react-native';

import { LoadError } from '@/components/LoadError';
import { EmptyState, ListRow } from '@/components/ui';
import { errorMessage } from '@/gateway/client';
import { useGateway } from '@/gateway/GatewayProvider';
import type { SymbolListItem } from '@/gateway/types';
import { usePalette } from '@/theme/colors';

const SEARCH_DELAY_MS = 250;

export default function AddSymbolScreen() {
  const c = usePalette();
  const { client } = useGateway();
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<SymbolListItem[] | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);

  // Search on the gateway (brokers can list tens of thousands of symbols), after a short pause in typing.
  useEffect(() => {
    if (!client) return;
    let cancelled = false;
    const timer = setTimeout(() => {
      client
        .searchSymbols(query.trim())
        .then((list) => {
          if (!cancelled) {
            setResults(list);
            setError(null);
          }
        })
        .catch((err) => !cancelled && setError(errorMessage(err)));
    }, SEARCH_DELAY_MS);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [client, query, attempt]);

  async function toggle(s: SymbolListItem) {
    if (!client) return;
    setBusy(s.name);
    setError(null);
    try {
      if (s.visible) await client.unwatch(s.name);
      else await client.watch(s.name);
      setResults((list) => list?.map((x) => (x.name === s.name ? { ...x, visible: !s.visible, select: !s.visible } : x)) ?? null);
    } catch (err) {
      // The terminal refuses to hide a symbol with open positions, orders or charts.
      setError(errorMessage(err));
    } finally {
      setBusy(null);
    }
  }

  return (
    <View style={styles.flex}>
      <View style={[styles.searchBar, { borderColor: c.border, backgroundColor: c.surface }]}>
        <Ionicons name="search" size={18} color={c.textMuted} />
        <TextInput
          value={query}
          onChangeText={setQuery}
          placeholder="Search symbols, e.g. EUR or Gold"
          placeholderTextColor={c.textMuted}
          autoCapitalize="characters"
          autoCorrect={false}
          autoFocus
          style={[styles.search, { color: c.text }]}
        />
      </View>
      <LoadError message={error} onRetry={() => setAttempt((n) => n + 1)} />
      {results === null && !error ? <ActivityIndicator style={styles.loading} /> : null}
      <FlatList
        data={results ?? []}
        keyExtractor={(s) => s.name}
        keyboardShouldPersistTaps="handled"
        renderItem={({ item }) => (
          <ListRow
            title={item.name}
            subtitle={[item.description, item.path].filter(Boolean).join(' · ')}
            onPress={() => toggle(item)}
            right={
              busy === item.name ? (
                <ActivityIndicator />
              ) : (
                <Pressable accessibilityLabel={item.visible ? `Remove ${item.name}` : `Add ${item.name}`} onPress={() => toggle(item)}>
                  <Ionicons
                    name={item.visible ? 'checkmark-circle' : 'add-circle-outline'}
                    size={24}
                    color={item.visible ? c.up : c.accent}
                  />
                </Pressable>
              )
            }
          />
        )}
        ListEmptyComponent={results ? <EmptyState title="No matches" message={`No symbol matches “${query}”.`} /> : undefined}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  searchBar: { flexDirection: 'row', alignItems: 'center', gap: 8, margin: 12, paddingHorizontal: 12, borderWidth: 1, borderRadius: 8 },
  search: { flex: 1, paddingVertical: 10, fontSize: 16 },
  loading: { marginTop: 24 },
});
