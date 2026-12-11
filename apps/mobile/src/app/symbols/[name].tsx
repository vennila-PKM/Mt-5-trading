import { router, Stack, useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { ActivityIndicator, ScrollView, StyleSheet, Text, View } from 'react-native';
import { formatPrice, spreadPoints } from '@mt5/trading-core';

import { PriceText } from '@/components/PriceText';
import { Button, Card, ErrorText, KeyValue, SectionHeader } from '@/components/ui';
import { errorMessage } from '@/gateway/client';
import { useGateway } from '@/gateway/GatewayProvider';
import { useQuote } from '@/gateway/ticks';
import { TRADE_MODE_FULL, TRADE_MODE_LABELS, type SymbolDetails } from '@/gateway/types';
import { formatServerTime } from '@/lib/format';
import { usePalette } from '@/theme/colors';

const CALC_MODE_LABELS: Record<string, string> = {
  forex: 'Forex',
  forex_no_leverage: 'Forex (no leverage)',
  cfd: 'CFD',
  cfd_index: 'CFD index',
  cfd_leverage: 'CFD (leverage)',
  futures: 'Futures',
};

export default function SymbolDetailsScreen() {
  const { name } = useLocalSearchParams<{ name: string }>();
  const c = usePalette();
  const { client, quotes, setStreamSymbols } = useGateway();
  const live = useQuote(quotes, name);
  const [symbol, setSymbol] = useState<SymbolDetails | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    client
      ?.symbol(name)
      .then(setSymbol)
      .catch((err) => setError(errorMessage(err)));
  }, [client, name]);

  // Make sure this symbol streams even if it is not in Market Watch.
  useEffect(() => {
    if (!symbol || symbol.visible) return;
    setStreamSymbols([name]);
  }, [symbol, name, setStreamSymbols]);

  const bid = live?.bid ?? symbol?.bid;
  const ask = live?.ask ?? symbol?.ask;

  return (
    <ScrollView>
      <Stack.Screen options={{ title: name }} />
      <ErrorText message={error} />
      {!symbol && !error ? <ActivityIndicator style={styles.loading} /> : null}
      {symbol && bid !== undefined && ask !== undefined ? (
        <>
          <View style={styles.header}>
            <Text style={[styles.description, { color: c.textMuted }]}>{symbol.description}</Text>
            <View style={styles.prices}>
              <View style={styles.priceBox}>
                <Text style={[styles.label, { color: c.textMuted }]}>Bid</Text>
                <PriceText price={bid} digits={symbol.digits} direction={live?.bidDir ?? 'none'} size={30} />
              </View>
              <View style={styles.priceBox}>
                <Text style={[styles.label, { color: c.textMuted }]}>Ask</Text>
                <PriceText price={ask} digits={symbol.digits} direction={live?.askDir ?? 'none'} size={30} />
              </View>
            </View>
            <Text style={[styles.label, { color: c.textMuted }]}>
              Spread {spreadPoints(bid, ask, symbol.point)} · {formatServerTime(live?.time ?? symbol.time)} server time
            </Text>
            {symbol.visible ? (
              <Button title="New order" onPress={() => router.push({ pathname: '/trade/new', params: { symbol: name } })} />
            ) : null}
            <Button title="Market depth" variant="secondary" onPress={() => router.push({ pathname: '/depth/[name]', params: { name } })} />
            <Button title="Price alert" variant="secondary" onPress={() => router.push({ pathname: '/alerts/edit', params: { symbol: name } })} />
          </View>

          <SectionHeader title="Today" />
          <Card>
            <KeyValue label="Low (bid)" value={formatPrice(symbol.bidlow, symbol.digits)} />
            <KeyValue label="High (bid)" value={formatPrice(symbol.bidhigh, symbol.digits)} />
            <KeyValue label="Change" value={`${symbol.price_change.toFixed(2)}%`} />
            <KeyValue
              label="Trading"
              value={symbol.trade_mode === TRADE_MODE_FULL ? 'Full access' : (TRADE_MODE_LABELS[symbol.trade_mode] ?? 'Restricted')}
            />
          </Card>

          <SectionHeader title="Contract specification" />
          <Card>
            <KeyValue label="Digits" value={String(symbol.digits)} />
            <KeyValue label="Contract size" value={String(symbol.trade_contract_size)} />
            <KeyValue label="Calculation" value={symbol.spec.calcMode ? (CALC_MODE_LABELS[symbol.spec.calcMode] ?? symbol.spec.calcMode) : 'Exchange / other'} />
            <KeyValue label="Tick size" value={String(symbol.trade_tick_size)} />
            <KeyValue label="Tick value" value={`${symbol.trade_tick_value} ${symbol.currency_profit}`} />
            <KeyValue label="Stops level" value={`${symbol.trade_stops_level} points`} />
            <KeyValue label="Freeze level" value={`${symbol.trade_freeze_level} points`} />
            <KeyValue label="Minimum volume" value={String(symbol.volume_min)} />
            <KeyValue label="Maximum volume" value={String(symbol.volume_max)} />
            <KeyValue label="Volume step" value={String(symbol.volume_step)} />
            <KeyValue label="Margin currency" value={symbol.currency_margin} />
            <KeyValue label="Profit currency" value={symbol.currency_profit} />
            <KeyValue label="Swap long" value={String(symbol.swap_long)} />
            <KeyValue label="Swap short" value={String(symbol.swap_short)} />
          </Card>
          <Text style={[styles.path, { color: c.textMuted }]}>{symbol.path}</Text>
        </>
      ) : null}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  loading: { marginTop: 24 },
  header: { padding: 16, gap: 10 },
  description: { fontSize: 15 },
  prices: { flexDirection: 'row', gap: 12 },
  priceBox: { flex: 1, gap: 2 },
  label: { fontSize: 13 },
  path: { fontSize: 12, padding: 16 },
});
