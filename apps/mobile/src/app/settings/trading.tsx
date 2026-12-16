import { useState } from 'react';
import { Alert, ScrollView, StyleSheet, Text, View } from 'react-native';
import { MAX_DEFAULT_VOLUME, MAX_DEVIATION_POINTS, parseDefaultVolume, parseDeviation } from '@mt5/trading-core';

import { ErrorText, Field, SectionHeader, SwitchRow } from '@/components/ui';
import { useGateway } from '@/gateway/GatewayProvider';
import { ACCOUNT_DEMO } from '@/gateway/types';
import { settings, useSettings } from '@/lib/settings';
import { usePalette } from '@/theme/colors';

export default function TradingSettings() {
  const c = usePalette();
  const { account } = useGateway();
  const { trading } = useSettings();
  const [volumeText, setVolumeText] = useState(trading.defaultVolume === null ? '' : String(trading.defaultVolume));
  const [deviationText, setDeviationText] = useState(trading.deviation === null ? '' : String(trading.deviation));

  const volume = parseDefaultVolume(volumeText);
  const deviation = parseDeviation(deviationText);

  const changeVolume = (text: string) => {
    setVolumeText(text);
    const value = parseDefaultVolume(text);
    if (value !== undefined) settings.update({ trading: { defaultVolume: value } }).catch(() => undefined);
  };

  const changeDeviation = (text: string) => {
    setDeviationText(text);
    const value = parseDeviation(text);
    if (value !== undefined) settings.update({ trading: { deviation: value } }).catch(() => undefined);
  };

  const changeOneTap = (on: boolean) => {
    if (!on) {
      settings.update({ trading: { oneTap: false } }).catch(() => undefined);
      return;
    }
    const realMoney = account && account.trade_mode !== ACCOUNT_DEMO;
    Alert.alert(
      'Turn on one-tap trading?',
      [
        'Orders go to the trade server the moment you tap Sell, Buy or Place, without a confirmation step. A mistaken tap opens a position at market.',
        'The chart also shows Sell and Buy buttons.',
        realMoney ? '\nThe current account is not a demo account: these orders use real money.' : null,
      ]
        .filter(Boolean)
        .join('\n\n'),
      [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Turn on', style: 'destructive', onPress: () => settings.update({ trading: { oneTap: true } }).catch(() => undefined) },
      ],
    );
  };

  return (
    <ScrollView keyboardShouldPersistTaps="handled">
      <SectionHeader title="New orders" />
      <View style={styles.fields}>
        <Field
          label="Default volume (lots)"
          value={volumeText}
          onChangeText={changeVolume}
          placeholder="Symbol's minimum"
          keyboardType="decimal-pad"
        />
        {volume === undefined ? (
          <ErrorText message={`Enter a volume above 0 and up to ${MAX_DEFAULT_VOLUME} lots, or leave it empty.`} />
        ) : (
          <Text style={[styles.hint, { color: c.textMuted }]}>
            {volume === null
              ? 'Orders start at each symbol’s minimum volume.'
              : 'Each symbol rounds this down to its volume step and keeps it within its minimum and maximum.'}
          </Text>
        )}

        <Field
          label="Maximum deviation (points)"
          value={deviationText}
          onChangeText={changeDeviation}
          placeholder="Gateway setting"
          keyboardType="number-pad"
        />
        {deviation === undefined ? (
          <ErrorText message={`Enter a whole number of points from 0 to ${MAX_DEVIATION_POINTS}, or leave it empty.`} />
        ) : (
          <Text style={[styles.hint, { color: c.textMuted }]}>
            How far the price may move from the one you saw before a market order or close is refused. Applies to symbols
            with instant or request execution; with market or exchange execution the trade server fills at the current price
            whatever this says.{deviation === null ? ' Empty uses the gateway’s GATEWAY_DEVIATION_POINTS.' : ''}
          </Text>
        )}
      </View>

      <SectionHeader title="Confirmation" />
      <SwitchRow
        title="One-tap trading"
        subtitle="Send orders without a confirmation step, and show Sell / Buy buttons on the chart"
        value={trading.oneTap}
        onChange={changeOneTap}
      />
      <Text style={[styles.footnote, { color: c.textMuted }]}>
        Closing a position and cancelling an order still ask for confirmation; changed prices are sent when you press
        Modify. The trade server checks every order either way and its answer is shown.
      </Text>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  fields: { padding: 16, gap: 8 },
  hint: { fontSize: 13, lineHeight: 18, marginBottom: 8 },
  footnote: { fontSize: 13, padding: 16, lineHeight: 19 },
});
