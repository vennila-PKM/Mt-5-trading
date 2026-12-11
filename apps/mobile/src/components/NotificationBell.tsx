import Ionicons from '@expo/vector-icons/Ionicons';
import { router } from 'expo-router';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { useGateway } from '@/gateway/GatewayProvider';
import { useUnreadCount } from '@/gateway/notifications';
import { usePalette } from '@/theme/colors';

/** Header button to the notification list, with the number not yet read. */
export function NotificationBell() {
  const c = usePalette();
  const { config, notifications } = useGateway();
  const unread = useUnreadCount(notifications);
  if (!config) return null;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={unread ? `Notifications, ${unread} unread` : 'Notifications'}
      hitSlop={8}
      onPress={() => router.push('/notifications')}
      style={styles.button}
    >
      <Ionicons name={unread ? 'notifications' : 'notifications-outline'} size={24} color={c.text} />
      {unread ? (
        <View style={[styles.badge, { backgroundColor: c.down, borderColor: c.tabBar }]}>
          <Text style={styles.badgeText}>{unread > 99 ? '99+' : unread}</Text>
        </View>
      ) : null}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  button: { marginRight: 16 },
  badge: {
    position: 'absolute',
    top: -6,
    right: -9,
    minWidth: 18,
    height: 18,
    borderRadius: 9,
    borderWidth: 2,
    paddingHorizontal: 3,
    alignItems: 'center',
    justifyContent: 'center',
  },
  badgeText: { color: '#FFFFFF', fontSize: 10, fontWeight: '700' },
});
