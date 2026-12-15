import Ionicons from '@expo/vector-icons/Ionicons';
import { useEffect, useMemo, useState } from 'react';
import { Alert, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import {
  formatPrice,
  formatVolume,
  initialOrderVolume,
  ORDER_TYPE_LABELS,
  parseDecimal,
  stepVolume,
  UnconfirmedTradeError,
  validateVolume,
} from '@mt5/trading-core';

import { TradeButton } from '@/components/trade';
import { errorMessage } from '@/gateway/client';
import { useGateway } from '@/gateway/GatewayProvider';
import { useSubmitTrade, useTradingPermission } from '@/gateway/hooks';
import { TRADE_MODE_FULL, TRADE_MODE_LABELS, type OrderRequest, type SymbolDetails } from '@/gateway/types';
import { useSettings } from '@/lib/settings';
import { formSpec, sideAllowed } from '@/lib/spec';
import { usePalette } from '@/theme/colors';

const RESULT_MS = 5000;

/**
 * One-tap Sell / Buy at market, shown on the chart while one-tap trading is switched on in
 * Settings. Orders go out at once, without a confirmation step; the trade server's answer is
 * shown under the buttons.
 */
export function QuickTradePanel({ symbol, bid, ask }: { symbol: SymbolDetails; bid?: number; ask?: number }) {
  const c = usePalette();
  const { client, refreshTrade } = useGateway();
  const { trading } = useSettings();
  const permission = useTradingPermission();
  const submit = useSubmitTrade();
  const spec = useMemo(() => formSpec(symbol), [symbol]);
  const [volumeText, setVolumeText] = useState(() => formatVolume(initialOrderVolume(trading.defaultVolume, spec), spec));
  const [busy, setBusy] = useState<'buy' | 'sell' | null>(null);
  const [result, setResult] = useState<string | null>(null);

  useEffect(() => {
    if (!result) return;
    const timer = setTimeout(() => setResult(null), RESULT_MS);
    return () => clearTimeout(timer);
  }, [result]);

  const volume = parseDecimal(volumeText);
  const volumeOk = validateVolume(volume, spec).length === 0;
  const canSend = (side: 'buy' | 'sell') =>
    !!client && permission.allowed !== false && volumeOk && sideAllowed(symbol.trade_mode, side) && busy === null && (side === 'buy' ? ask : bid) !== undefined;

  const send = async (side: 'buy' | 'sell') => {
    if (!client || volume === undefined) return;
    setBusy(side);
    setResult(null);
    try {
      const order: OrderRequest = {
        symbol: symbol.name,
        type: side,
        volume,
        ...(trading.deviation !== null ? { deviation: trading.deviation } : {}),
      };
      const res = await submit({ order }, (requestId) => client.placeOrder(order, requestId));
      setResult(`${res.duplicate ? 'Already sent, not repeated: ' : ''}${ORDER_TYPE_LABELS[side]} ${formatVolume(res.volume, spec)} ${symbol.name} at ${formatPrice(res.price, symbol.digits)} · deal #${res.deal}`);
    } catch (err) {
      const what = err instanceof UnconfirmedTradeError ? 'not confirmed' : 'not filled';
      Alert.alert(`${ORDER_TYPE_LABELS[side]} ${what}`, errorMessage(err));
    } finally {
      setBusy(null);
      refreshTrade().catch(() => undefined);
    }
  };

  const restriction =
    symbol.trade_mode !== TRADE_MODE_FULL ? `${symbol.name} is restricted: ${TRADE_MODE_LABELS[symbol.trade_mode] ?? 'restricted'}.` : null;
  const blocked = permission.reason ?? restriction;

  const step = (dir: 1 | -1) => setVolumeText(formatVolume(stepVolume(volume, dir, spec), spec));

  return (
    <View style={[styles.panel, { borderTopColor: c.border }]}>
      <View style={styles.row}>
        <TradeButton
          title="Sell"
          subtitle={bid !== undefined ? formatPrice(bid, symbol.digits) : undefined}
          side="sell"
          onPress={() => send('sell')}
          disabled={!canSend('sell')}
          busy={busy === 'sell'}
        />
        <View style={[styles.volume, { borderColor: volumeOk ? c.border : c.down }]}>
          <Pressable accessibilityRole="button" accessibilityLabel="Less volume" hitSlop={6} onPress={() => step(-1)}>
            <Ionicons name="remove" size={20} color={c.text} />
          </Pressable>
          <TextInput
            accessibilityLabel="Volume in lots"
            value={volumeText}
            onChangeText={setVolumeText}
            keyboardType="decimal-pad"
            selectTextOnFocus
            style={[styles.volumeInput, { color: c.text }]}
          />
          <Pressable accessibilityRole="button" accessibilityLabel="More volume" hitSlop={6} onPress={() => step(1)}>
            <Ionicons name="add" size={20} color={c.text} />
          </Pressable>
        </View>
        <TradeButton
          title="Buy"
          subtitle={ask !== undefined ? formatPrice(ask, symbol.digits) : undefined}
          side="buy"
          onPress={() => send('buy')}
          disabled={!canSend('buy')}
          busy={busy === 'buy'}
        />
      </View>
      <Text style={[styles.status, { color: blocked ? c.warning : c.textMuted }]} numberOfLines={2}>
        {blocked ?? result ?? 'One-tap trading: orders are sent at market as soon as you tap.'}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  panel: { borderTopWidth: StyleSheet.hairlineWidth, paddingHorizontal: 12, paddingTop: 8, paddingBottom: 6, gap: 6 },
  row: { flexDirection: 'row', alignItems: 'stretch', gap: 8 },
  volume: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    borderWidth: 1,
    borderRadius: 8,
    paddingHorizontal: 8,
  },
  volumeInput: { minWidth: 52, textAlign: 'center', fontSize: 16, fontWeight: '600', fontVariant: ['tabular-nums'], paddingVertical: 4 },
  status: { fontSize: 12, textAlign: 'center' },
});
