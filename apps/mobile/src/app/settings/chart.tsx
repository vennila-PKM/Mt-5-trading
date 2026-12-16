import Ionicons from '@expo/vector-icons/Ionicons';
import { ScrollView, StyleSheet, Text } from 'react-native';

import { ListRow, SectionHeader, SwitchRow } from '@/components/ui';
import { settings, useSettings, type ChartDisplay } from '@/lib/settings';
import { CHART_SCHEME_LABELS, usePalette, type ChartScheme } from '@/theme/colors';

const OPTIONS: { key: keyof ChartDisplay; title: string; subtitle: string }[] = [
  { key: 'ohlc', title: 'OHLC line', subtitle: 'Open, high, low and close of the newest bar, or of the bar under the crosshair' },
  { key: 'grid', title: 'Grid', subtitle: 'Lines at the price and time labels' },
  { key: 'askLine', title: 'Ask line', subtitle: 'The ask price as a second line; bars are drawn from bid prices' },
  { key: 'tradeLevels', title: 'Trade levels', subtitle: 'Open positions with their stop loss and take profit, and pending orders' },
  { key: 'volumes', title: 'Volumes', subtitle: 'Tick volume of each bar, under the prices' },
  { key: 'separators', title: 'Period separators', subtitle: 'Lines where a new day begins, or a longer period on longer timeframes' },
];

export default function ChartSettings() {
  const c = usePalette();
  const { chart, chartScheme } = useSettings();
  return (
    <ScrollView>
      <SectionHeader title="Show on the chart" />
      {OPTIONS.map((o) => (
        <SwitchRow
          key={o.key}
          title={o.title}
          subtitle={o.subtitle}
          value={chart[o.key]}
          onChange={(on) => settings.update({ chart: { [o.key]: on } }).catch(() => undefined)}
        />
      ))}
      <SectionHeader title="Colours" />
      {(Object.keys(CHART_SCHEME_LABELS) as ChartScheme[]).map((id) => (
        <ListRow
          key={id}
          title={CHART_SCHEME_LABELS[id]}
          onPress={() => settings.update({ chartScheme: id }).catch(() => undefined)}
          right={id === chartScheme ? <Ionicons name="checkmark" size={20} color={c.accent} /> : undefined}
        />
      ))}
      <Text style={[styles.footnote, { color: c.textMuted }]}>
        Tick volume is the number of price changes in a bar, which is what MT5 shows for forex and CFDs. The chart symbol,
        timeframe, type, indicators and objects are remembered from the Chart tab.
      </Text>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  footnote: { fontSize: 13, padding: 16, lineHeight: 19 },
});
