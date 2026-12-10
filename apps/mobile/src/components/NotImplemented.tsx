import type { ReactNode } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';

import { usePalette } from '@/theme/colors';

interface Props {
  title: string;
  /** What this screen will do once its module is built. */
  planned: string[];
  /** What the module is waiting on (e.g. the trading gateway). */
  blockedBy?: string;
  children?: ReactNode;
}

/**
 * Shown on screens whose module has not been built yet. It states plainly that the
 * feature is missing so an unfinished screen is never mistaken for a working one.
 */
export function NotImplemented({ title, planned, blockedBy, children }: Props) {
  const c = usePalette();
  return (
    <ScrollView style={{ backgroundColor: c.background }} contentContainerStyle={styles.container}>
      <View style={[styles.badge, { borderColor: c.warning }]}>
        <Text style={[styles.badgeText, { color: c.warning }]}>NOT IMPLEMENTED YET</Text>
      </View>
      <Text style={[styles.title, { color: c.text }]}>{title}</Text>
      {blockedBy ? <Text style={[styles.muted, { color: c.textMuted }]}>Waiting on: {blockedBy}</Text> : null}
      <Text style={[styles.section, { color: c.text }]}>Planned</Text>
      {planned.map((item) => (
        <Text key={item} style={[styles.item, { color: c.textMuted }]}>
          {'•'} {item}
        </Text>
      ))}
      {children}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { padding: 20, gap: 6 },
  badge: { alignSelf: 'flex-start', borderWidth: 1, borderRadius: 4, paddingHorizontal: 6, paddingVertical: 2 },
  badgeText: { fontSize: 11, fontWeight: '700', letterSpacing: 0.5 },
  title: { fontSize: 22, fontWeight: '600', marginTop: 8 },
  muted: { fontSize: 14 },
  section: { fontSize: 15, fontWeight: '600', marginTop: 16 },
  item: { fontSize: 14, lineHeight: 22 },
});
