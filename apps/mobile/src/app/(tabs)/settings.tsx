import Constants from 'expo-constants';
import { router, useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';

import { AccountCard } from '@/components/AccountCard';
import { KeyValue, ListRow, SectionHeader, Segmented, SwitchRow } from '@/components/ui';
import { useGateway } from '@/gateway/GatewayProvider';
import type { GatewayStatus } from '@/gateway/types';
import { settings, useSettings, type AppSettings, type ThemeChoice } from '@/lib/settings';

const STREAM_LABELS = {
  off: 'Not configured',
  connecting: 'Connecting…',
  open: 'Connected',
  closed: 'Disconnected, retrying',
  unauthorized: 'Token rejected',
} as const;

const THEMES: { id: ThemeChoice; label: string }[] = [
  { id: 'system', label: 'System' },
  { id: 'light', label: 'Light' },
  { id: 'dark', label: 'Dark' },
];

function chartSummary(chart: AppSettings['chart']): string {
  const shown = [chart.ohlc && 'OHLC', chart.grid && 'grid', chart.askLine && 'ask line', chart.tradeLevels && 'trade levels', chart.volumes && 'volumes'].filter(Boolean);
  return shown.length ? `Showing ${shown.join(', ')}` : 'Bars and bid line only';
}

function tradingSummary(trading: AppSettings['trading']): string {
  return [
    trading.defaultVolume === null ? 'Minimum volume' : `${trading.defaultVolume} lots`,
    trading.deviation === null ? 'gateway deviation' : `deviation ${trading.deviation} points`,
    trading.oneTap ? 'one-tap trading on' : 'orders confirmed',
  ].join(' · ');
}

function utcOffset(seconds: number): string {
  const sign = seconds < 0 ? '−' : '+';
  const minutes = Math.round(Math.abs(seconds) / 60);
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return `UTC${sign}${h}${m ? `:${String(m).padStart(2, '0')}` : ''}`;
}

export default function SettingsScreen() {
  const { config, client, streamState, account } = useGateway();
  const { theme, chart, trading, advancedQuotes } = useSettings();
  const [status, setStatus] = useState<GatewayStatus | null>(null);

  useFocusEffect(
    useCallback(() => {
      let active = true;
      client
        ?.status()
        .then((s) => active && setStatus(s))
        .catch(() => active && setStatus(null));
      return () => {
        active = false;
      };
    }, [client]),
  );

  const terminal = status?.terminal;

  return (
    <ScrollView>
      <SectionHeader title="Account" />
      {account ? <AccountCard account={account} /> : null}
      <ListRow
        title="Accounts"
        subtitle={account ? 'Switch account or log in to another' : 'Log in to a trading account'}
        onPress={() => router.push('/accounts')}
        disabled={!config}
      />

      <SectionHeader title="Gateway" />
      <ListRow
        title="Gateway connection"
        subtitle={config ? config.url : 'Not configured'}
        value={STREAM_LABELS[streamState]}
        onPress={() => router.push('/gateway')}
      />

      <SectionHeader title="Appearance" />
      <View style={styles.segmented}>
        <Segmented options={THEMES} value={theme} onChange={(id) => settings.update({ theme: id }).catch(() => undefined)} />
      </View>

      <SectionHeader title="Quotes, charts and trading" />
      <SwitchRow
        title="Advanced quotes"
        subtitle="Spread, time, high and low next to the bid and ask"
        value={advancedQuotes}
        onChange={(on) => settings.update({ advancedQuotes: on }).catch(() => undefined)}
      />
      <ListRow title="Charts" subtitle={chartSummary(chart)} onPress={() => router.push('/settings/chart')} />
      <ListRow title="Trading" subtitle={tradingSummary(trading)} onPress={() => router.push('/settings/trading')} />

      <SectionHeader title="Notifications" />
      <ListRow title="Notifications" subtitle="Triggered alerts and trade events" onPress={() => router.push('/notifications')} disabled={!config} />
      <ListRow title="Price alerts" subtitle="Checked by the gateway, also while the app is closed" onPress={() => router.push('/alerts')} disabled={!config} />
      <ListRow title="Phone notifications" subtitle="Which notifications this phone shows" onPress={() => router.push('/notifications/settings')} />

      <SectionHeader title="About" />
      <View style={styles.about}>
        <KeyValue label="App version" value={Constants.expoConfig?.version ?? 'unknown'} />
        {terminal ? (
          <>
            <KeyValue label="MT5 terminal" value={`build ${terminal.build}${terminal.connected ? '' : ' · not connected'}`} />
            <KeyValue label="Algo Trading" value={terminal.trade_allowed ? 'On' : 'Off: orders are refused'} />
            {terminal.connected && terminal.ping_last > 0 ? (
              <KeyValue label="Ping to trade server" value={`${Math.round(terminal.ping_last / 1000)} ms`} />
            ) : null}
          </>
        ) : null}
        {status?.server_time_offset_s != null ? <KeyValue label="Trade server clock" value={utcOffset(status.server_time_offset_s)} /> : null}
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  segmented: { paddingHorizontal: 16, paddingVertical: 8 },
  about: { paddingHorizontal: 16, paddingBottom: 24, gap: 2 },
});
