import { memo } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { formatChange, formatPrice, spreadPoints } from '@mt5/trading-core';

import { useGateway } from '@/gateway/GatewayProvider';
import { useQuote } from '@/gateway/ticks';
import { TRADE_MODE_FULL, TRADE_MODE_LABELS, type WatchedSymbol } from '@/gateway/types';
import { formatServerTime } from '@/lib/format';
import { usePalette } from '@/theme/colors';

import { PriceText } from './PriceText';

interface Props {
  symbol: WatchedSymbol;
  onPress(symbol: WatchedSymbol): void;
  onLongPress(symbol: WatchedSymbol): void;
}

/** One Market Watch line: live bid / ask, spread, last quote time, day range and change. */
function QuoteRowInner({ symbol, onPress, onLongPress }: Props) {
  const c = usePalette();
  const { quotes } = useGateway();
  const live = useQuote(quotes, symbol.name);
  const bid = live?.bid ?? symbol.bid;
  const ask = live?.ask ?? symbol.ask;
  const time = live?.time ?? symbol.time;
  const spread = spreadPoints(bid, ask, symbol.point);
  const change = live?.change ?? symbol.price_change;
  const changeColor = change > 0 ? c.up : change < 0 ? c.down : c.textMuted;
  const restriction = symbol.trade_mode === TRADE_MODE_FULL ? null : (TRADE_MODE_LABELS[symbol.trade_mode] ?? 'Restricted');

  return (
    <Pressable
      onPress={() => onPress(symbol)}
      onLongPress={() => onLongPress(symbol)}
      style={({ pressed }) => [styles.row, { borderBottomColor: c.border, backgroundColor: pressed ? c.surfaceAlt : c.background }]}
    >
      <View style={styles.left}>
        <Text style={[styles.name, { color: c.text }]} numberOfLines={1}>
          {symbol.name}
        </Text>
        <Text style={[styles.small, { color: changeColor }]}>{formatChange(change)}</Text>
        <Text style={[styles.small, { color: c.textMuted }]}>
          {formatServerTime(time)} · {spread}
        </Text>
        {restriction ? <Text style={[styles.small, { color: c.warning }]}>{restriction}</Text> : null}
      </View>
      <View style={styles.side}>
        <PriceText price={bid} digits={symbol.digits} direction={live?.bidDir ?? 'none'} />
        <Text style={[styles.small, { color: c.textMuted }]}>L {formatPrice(live?.low ?? symbol.bidlow, symbol.digits)}</Text>
      </View>
      <View style={styles.side}>
        <PriceText price={ask} digits={symbol.digits} direction={live?.askDir ?? 'none'} />
        <Text style={[styles.small, { color: c.textMuted }]}>H {formatPrice(live?.high ?? symbol.bidhigh, symbol.digits)}</Text>
      </View>
    </Pressable>
  );
}

export const QuoteRow = memo(QuoteRowInner);

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 14, paddingVertical: 10, borderBottomWidth: StyleSheet.hairlineWidth, gap: 8 },
  left: { flex: 1.1, gap: 1 },
  side: { flex: 1, alignItems: 'flex-end', gap: 1 },
  name: { fontSize: 16, fontWeight: '700' },
  small: { fontSize: 12, fontVariant: ['tabular-nums'] },
});
