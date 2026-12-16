import Ionicons from '@expo/vector-icons/Ionicons';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { useGateway } from '@/gateway/GatewayProvider';
import { usePalette } from '@/theme/colors';

import { NotificationBell } from './NotificationBell';

/** A tab's header on the right: its "+" and the notification bell. */
export function AddAndBell({ label, onAdd }: { label: string; onAdd(): void }) {
  const c = usePalette();
  return (
    <View style={styles.row}>
      <Pressable accessibilityRole="button" accessibilityLabel={label} hitSlop={10} onPress={onAdd}>
        <Ionicons name="add" size={28} color={c.accent} />
      </Pressable>
      <NotificationBell />
    </View>
  );
}

/** Says when prices are not live; nothing while they are. */
export function StreamNote() {
  const c = usePalette();
  const { streamState } = useGateway();
  if (streamState === 'open') return null;
  return <Text style={[styles.note, { color: c.warning }]}>{streamState === 'unauthorized' ? 'Token rejected' : 'Connecting…'}</Text>;
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: 18 },
  note: { fontSize: 12, textAlign: 'center', paddingVertical: 4 },
});
