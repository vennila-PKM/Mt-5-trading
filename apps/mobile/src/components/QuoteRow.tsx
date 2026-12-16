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
  /** With spread, time, high and low; otherwise only bid and ask. */
  advanced: boolean;
  /** Floating result of the open positions in this symbol; left out when there are none. */
  profit?: number;
  onPress(symbol: WatchedSymbol): void;
  onLongPress(symbol: WatchedSymbol): void;
}

/**
 * One Market Watch line: live bid / ask and, in the advanced view, spread, last quote time, day range
 * and change. A triangle at the edge marks a symbol with open positions, in the colour of their result.
 */
function QuoteRowInner({ symbol, advanced, profit, onPress, onLongPress }: Props) {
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
      accessibilityHint={profit === undefined ? undefined : profit < 0 ? 'Open positions, at a loss' : 'Open positions, in profit'}
      style={({ pressed }) => [styles.row, advanced ? null : styles.simple, { borderBottomColor: c.border, backgroundColor: pressed ? c.surfaceAlt : c.background }]}
    >
      <View style={styles.left}>
        <Text style={[styles.name, { color: c.text }]} numberOfLines={1}>
          {symbol.name}
        </Text>
        {advanced ? (
          <>
            <Text style={[styles.small, { color: changeColor }]}>{formatChange(change)}</Text>
            <Text style={[styles.small, { color: c.textMuted }]}>
              {formatServerTime(time)} · {spread}
            </Text>
          </>
        ) : null}
        {restriction ? <Text style={[styles.small, { color: c.warning }]}>{restriction}</Text> : null}
      </View>
      <View style={styles.side}>
        <PriceText price={bid} digits={symbol.digits} direction={live?.bidDir ?? 'none'} />
        {advanced ? <Text style={[styles.small, { color: c.textMuted }]}>L {formatPrice(live?.low ?? symbol.bidlow, symbol.digits)}</Text> : null}
      </View>
      <View style={styles.side}>
        <PriceText price={ask} digits={symbol.digits} direction={live?.askDir ?? 'none'} />
        {advanced ? <Text style={[styles.small, { color: c.textMuted }]}>H {formatPrice(live?.high ?? symbol.bidhigh, symbol.digits)}</Text> : null}
      </View>
      {profit !== undefined ? <View style={[styles.triangle, { borderTopColor: profit < 0 ? c.down : c.up }]} /> : null}
    </Pressable>
  );
}

export const QuoteRow = memo(QuoteRowInner);

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 14, paddingVertical: 10, borderBottomWidth: StyleSheet.hairlineWidth, gap: 8 },
  simple: { paddingVertical: 7 },
  triangle: { position: 'absolute', top: 0, right: 0, width: 0, height: 0, borderTopWidth: 12, borderLeftWidth: 12, borderLeftColor: 'transparent' },
  left: { flex: 1.1, gap: 1 },
  side: { flex: 1, alignItems: 'flex-end', gap: 1 },
  name: { fontSize: 16, fontWeight: '700' },
  small: { fontSize: 12, fontVariant: ['tabular-nums'] },
});
