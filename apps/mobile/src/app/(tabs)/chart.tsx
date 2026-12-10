import { StyleSheet, Text, View } from 'react-native';
import { TIMEFRAMES } from '@mt5/trading-core';

import { NotImplemented } from '@/components/NotImplemented';
import { usePalette } from '@/theme/colors';

export default function ChartScreen() {
  const c = usePalette();
  return (
    <NotImplemented
      title="Chart"
      blockedBy="the trading gateway (integration route not chosen yet)"
      planned={[
        'Candlestick, bar and line charts',
        'Pinch zoom, scroll and crosshair',
        'Indicators and chart settings',
        'Placing and modifying orders from the chart',
      ]}
    >
      <Text style={[styles.section, { color: c.text }]}>Timeframes ({TIMEFRAMES.length})</Text>
      <View style={styles.row}>
        {TIMEFRAMES.map((tf) => (
          <Text key={tf.id} style={[styles.chip, { color: c.textMuted, borderColor: c.border }]}>
            {tf.id}
          </Text>
        ))}
      </View>
    </NotImplemented>
  );
}

const styles = StyleSheet.create({
  section: { fontSize: 15, fontWeight: '600', marginTop: 16 },
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 6 },
  chip: { borderWidth: 1, borderRadius: 4, paddingHorizontal: 8, paddingVertical: 3, fontSize: 13 },
});
