import Ionicons from '@expo/vector-icons/Ionicons';
import { router, Stack, useFocusEffect } from 'expo-router';
import { useCallback, useState, type ComponentProps } from 'react';
import { ActivityIndicator, Alert, FlatList, Pressable, RefreshControl, StyleSheet, Text, View } from 'react-native';

import { Button, EmptyState } from '@/components/ui';
import { LoadError } from '@/components/LoadError';
import { errorMessage } from '@/gateway/client';
import { useGateway } from '@/gateway/GatewayProvider';
import type { AppNotification, NotificationKind } from '@/gateway/types';
import { formatLocalMoment } from '@/lib/format';
import { getPhonePrefs } from '@/lib/phoneNotifications';
import { usePalette, type Palette } from '@/theme/colors';

type IconName = ComponentProps<typeof Ionicons>['name'];

const KIND_ICONS: Record<NotificationKind, IconName> = {
  price_alert: 'alarm-outline',
  deal: 'swap-horizontal',
  order: 'document-text-outline',
  balance: 'wallet-outline',
};

export default function NotificationsScreen() {
  const c = usePalette();
  const { client, notifications, refreshUnread } = useGateway();
  const [items, setItems] = useState<AppNotification[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);

  const load = useCallback(async () => {
    if (!client) return;
    try {
      const res = await client.notifications(200);
      setItems(res.items);
      setError(null);
      // Seen now: mark them read on the gateway, but keep this list's dots until the next visit.
      if (res.unread > 0) {
        await client.markNotificationsRead();
        await refreshUnread();
      }
    } catch (err) {
      setError(errorMessage(err));
    }
  }, [client, refreshUnread]);

  // Load on focus, and again whenever one arrives on the stream while the list is open.
  useFocusEffect(
    useCallback(() => {
      load();
      return notifications.subscribeArrivals(load);
    }, [load, notifications]),
  );

  const refresh = async () => {
    setRefreshing(true);
    await load();
    setRefreshing(false);
  };

  const clearAll = () =>
    Alert.alert('Clear notifications', 'Delete every notification of this account? Price alerts are kept.', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Clear',
        style: 'destructive',
        onPress: async () => {
          try {
            await client?.clearNotifications();
            setItems([]);
            await refreshUnread();
          } catch (err) {
            setError(errorMessage(err));
          }
        },
      },
    ]);

  const open = (item: AppNotification) => {
    if (item.symbol) router.navigate({ pathname: '/chart', params: { symbol: item.symbol } });
  };

  const phoneOff = !getPhonePrefs().enabled;

  return (
    <View style={styles.flex}>
      <Stack.Screen
        options={{
          title: 'Notifications',
          headerRight: () => (
            <View style={styles.headerButtons}>
              <Pressable accessibilityRole="button" accessibilityLabel="Price alerts" hitSlop={8} onPress={() => router.push('/alerts')}>
                <Ionicons name="alarm-outline" size={24} color={c.accent} />
              </Pressable>
              {items?.length ? (
                <Pressable accessibilityRole="button" accessibilityLabel="Clear notifications" hitSlop={8} onPress={clearAll}>
                  <Ionicons name="trash-outline" size={22} color={c.textMuted} />
                </Pressable>
              ) : null}
            </View>
          ),
        }}
      />
      <LoadError message={error} onRetry={load} />
      {phoneOff ? (
        <Pressable onPress={() => router.push('/notifications/settings')} style={[styles.hint, { borderColor: c.border }]}>
          <Ionicons name="phone-portrait-outline" size={18} color={c.textMuted} />
          <Text style={[styles.hintText, { color: c.textMuted }]}>Phone notifications are off. Tap to choose which ones to show.</Text>
        </Pressable>
      ) : null}
      {items === null && !error ? <ActivityIndicator style={styles.loading} /> : null}
      {items !== null ? (
        <FlatList
          data={items}
          keyExtractor={(n) => String(n.id)}
          renderItem={({ item }) => <NotificationRow item={item} c={c} onPress={() => open(item)} />}
          refreshControl={<RefreshControl refreshing={refreshing} onRefresh={refresh} />}
          contentContainerStyle={items.length === 0 ? styles.flexGrow : undefined}
          ListEmptyComponent={
            <EmptyState
              title="No notifications"
              message="Triggered price alerts and trade events (fills, stop loss and take profit, orders, deposits) appear here."
              action={<Button title="Price alerts" variant="secondary" onPress={() => router.push('/alerts')} />}
            />
          }
        />
      ) : null}
    </View>
  );
}

function NotificationRow({ item, c, onPress }: { item: AppNotification; c: Palette; onPress: () => void }) {
  const tone = item.kind === 'price_alert' ? c.accent : item.title.includes('Stop') ? c.down : c.textMuted;
  return (
    <Pressable
      onPress={onPress}
      disabled={!item.symbol}
      accessibilityLabel={`${item.read ? '' : 'Unread. '}${item.title}. ${item.body}`}
      style={({ pressed }) => [styles.row, { borderBottomColor: c.border, backgroundColor: pressed ? c.surfaceAlt : 'transparent' }]}
    >
      <Ionicons name={KIND_ICONS[item.kind] ?? 'notifications-outline'} size={22} color={tone} style={styles.icon} />
      <View style={styles.rowText}>
        <View style={styles.titleLine}>
          <Text style={[styles.title, { color: c.text }]} numberOfLines={1}>
            {item.title}
          </Text>
          <Text style={[styles.time, { color: c.textMuted }]}>{formatLocalMoment(item.time)}</Text>
        </View>
        <Text style={[styles.body, { color: c.textMuted }]}>{item.body}</Text>
      </View>
      {item.read ? <View style={styles.dot} /> : <View style={[styles.dot, { backgroundColor: c.accent }]} />}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  flexGrow: { flexGrow: 1 },
  loading: { marginTop: 24 },
  headerButtons: { flexDirection: 'row', alignItems: 'center', gap: 20 },
  hint: { flexDirection: 'row', alignItems: 'center', gap: 10, margin: 12, padding: 12, borderWidth: 1, borderRadius: 8 },
  hintText: { flex: 1, fontSize: 13 },
  row: { flexDirection: 'row', alignItems: 'flex-start', paddingHorizontal: 16, paddingVertical: 12, borderBottomWidth: StyleSheet.hairlineWidth },
  icon: { marginTop: 1, marginRight: 12 },
  rowText: { flex: 1, gap: 3 },
  titleLine: { flexDirection: 'row', justifyContent: 'space-between', gap: 8 },
  title: { flex: 1, fontSize: 15, fontWeight: '600' },
  time: { fontSize: 12, fontVariant: ['tabular-nums'] },
  body: { fontSize: 14, fontVariant: ['tabular-nums'] },
  dot: { width: 8, height: 8, borderRadius: 4, marginLeft: 10, marginTop: 6 },
});
