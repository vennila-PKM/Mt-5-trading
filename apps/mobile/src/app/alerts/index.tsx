import Ionicons from '@expo/vector-icons/Ionicons';
import { router, Stack, useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, FlatList, Pressable, StyleSheet, Switch, Text, View } from 'react-native';
import { alertDistancePoints, describeAlert } from '@mt5/trading-core';

import { Button, EmptyState } from '@/components/ui';
import { LoadError } from '@/components/LoadError';
import { errorMessage } from '@/gateway/client';
import { useGateway } from '@/gateway/GatewayProvider';
import { useQuote } from '@/gateway/ticks';
import type { PriceAlert, WatchedSymbol } from '@/gateway/types';
import { formatLocalMoment } from '@/lib/format';
import { usePalette } from '@/theme/colors';

export default function AlertsScreen() {
  const c = usePalette();
  const { client, addStreamSymbol, notifications } = useGateway();
  const [alerts, setAlerts] = useState<PriceAlert[] | null>(null);
  const [symbols, setSymbols] = useState<Record<string, WatchedSymbol>>({});
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!client) return;
    try {
      const [list, watched] = await Promise.all([client.alerts(), client.watchedSymbols()]);
      setAlerts([...list].sort((a, b) => Number(b.enabled) - Number(a.enabled) || a.symbol.localeCompare(b.symbol) || a.price - b.price));
      setSymbols(Object.fromEntries(watched.map((s) => [s.name, s])));
      setError(null);
    } catch (err) {
      setError(errorMessage(err));
    }
  }, [client]);

  // Reload when a notification arrives: a price alert that fired is switched off on the gateway.
  useFocusEffect(
    useCallback(() => {
      load();
      return notifications.subscribeArrivals(load);
    }, [load, notifications]),
  );

  // Live quotes for the distance to each alert.
  useEffect(() => {
    alerts?.forEach((a) => addStreamSymbol(a.symbol));
  }, [alerts, addStreamSymbol]);

  const setEnabled = async (alert: PriceAlert, enabled: boolean) => {
    setAlerts((list) => list?.map((a) => (a.id === alert.id ? { ...a, enabled, triggered: enabled ? null : a.triggered } : a)) ?? null);
    try {
      await client?.updateAlert(alert.id, { enabled });
    } catch (err) {
      setError(errorMessage(err));
      load();
    }
  };

  return (
    <View style={styles.flex}>
      <Stack.Screen
        options={{
          title: 'Price alerts',
          headerRight: () => (
            <Pressable accessibilityRole="button" accessibilityLabel="New price alert" hitSlop={8} onPress={() => router.push('/alerts/edit')}>
              <Ionicons name="add-circle-outline" size={26} color={c.accent} />
            </Pressable>
          ),
        }}
      />
      <LoadError message={error} onRetry={load} />
      {alerts === null && !error ? <ActivityIndicator style={styles.loading} /> : null}
      {alerts !== null ? (
        <FlatList
          data={alerts}
          keyExtractor={(a) => String(a.id)}
          contentContainerStyle={alerts.length === 0 ? styles.flexGrow : undefined}
          renderItem={({ item }) => (
            <AlertRow
              alert={item}
              digits={symbols[item.symbol]?.digits ?? 5}
              point={symbols[item.symbol]?.point ?? 0}
              onToggle={(on) => setEnabled(item, on)}
              onPress={() => router.push({ pathname: '/alerts/edit', params: { id: String(item.id) } })}
            />
          )}
          ListEmptyComponent={
            <EmptyState
              title="No price alerts"
              message="The gateway watches the price for you and notifies you once when it is reached, even while this app is closed."
              action={<Button title="New price alert" onPress={() => router.push('/alerts/edit')} />}
            />
          }
          ListFooterComponent={
            alerts.length ? (
              <Text style={[styles.footnote, { color: c.textMuted }]}>
                An alert fires once and then switches off. Switch it on again to re-arm it.
              </Text>
            ) : undefined
          }
        />
      ) : null}
    </View>
  );
}

function AlertRow(props: { alert: PriceAlert; digits: number; point: number; onToggle(on: boolean): void; onPress(): void }) {
  const { alert, digits, point } = props;
  const c = usePalette();
  const { quotes } = useGateway();
  const quote = useQuote(quotes, alert.symbol);
  const distance = quote ? alertDistancePoints(alert, quote.bid, quote.ask, point) : undefined;

  let status: string;
  if (alert.enabled) {
    status = distance === undefined ? 'Active' : distance === 0 ? 'Active · reached, firing' : `Active · ${distance} points to go`;
  } else {
    status = alert.triggered ? `Fired ${formatLocalMoment(alert.triggered)}` : 'Off';
  }

  return (
    <Pressable
      onPress={props.onPress}
      accessibilityLabel={`${alert.symbol} ${describeAlert(alert, digits)}. ${status}`}
      style={({ pressed }) => [styles.row, { borderBottomColor: c.border, backgroundColor: pressed ? c.surfaceAlt : 'transparent' }]}
    >
      <View style={styles.rowText}>
        <View style={styles.titleLine}>
          <Text style={[styles.symbol, { color: alert.enabled ? c.text : c.textMuted }]}>{alert.symbol}</Text>
          <Text style={[styles.rule, { color: alert.enabled ? c.text : c.textMuted }]}>{describeAlert(alert, digits)}</Text>
        </View>
        {alert.comment ? <Text style={[styles.comment, { color: c.textMuted }]}>{alert.comment}</Text> : null}
        <Text style={[styles.status, { color: alert.enabled ? c.accent : c.textMuted }]}>{status}</Text>
      </View>
      <Switch
        accessibilityLabel={`${alert.symbol} alert on`}
        value={alert.enabled}
        onValueChange={props.onToggle}
        trackColor={{ true: c.accent, false: c.border }}
      />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  flexGrow: { flexGrow: 1 },
  loading: { marginTop: 24 },
  row: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 16, paddingVertical: 12, borderBottomWidth: StyleSheet.hairlineWidth, gap: 12 },
  rowText: { flex: 1, gap: 3 },
  titleLine: { flexDirection: 'row', alignItems: 'baseline', gap: 10 },
  symbol: { fontSize: 16, fontWeight: '700' },
  rule: { fontSize: 15, fontVariant: ['tabular-nums'] },
  comment: { fontSize: 13 },
  status: { fontSize: 13 },
  footnote: { fontSize: 13, padding: 16 },
});
